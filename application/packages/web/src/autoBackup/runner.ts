/**
 * Automatic backups, the runner: decides when a backup may start, builds it
 * with the same builders the manual export uses, checks it, places it, and
 * then lets old copies go. One instance per page; NotesView connects it to
 * the vault through `useAutoBackupRunner` and the Automatic tab drives it.
 *
 * The order of a run is the safety argument, so it is kept in one function:
 * gates, "no changes", build, open the seal again, place, read back, list
 * the file, shrink guard, prune. A step that fails ends the run before any
 * old copy is touched.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { decodeBackup, decodeZipBackup } from '@notes/shared';
import type { LocalNote } from '../db';
import type { ImageStore } from '../imageStore';
import type { AttachmentStore } from '../attachmentStore';
import type { UserSettings } from '../userSettings';
import type { ExportStep } from '../export';
import { sha256Hex } from '../sha256Hex';
import { sameBytes } from '../blobUploadRecovery';
import { backupSettingsKey, carriedSettings } from '../backupRestore';
import { PUBKEY_OWNER_KEY, currentOwner, ownsLocalData } from '../authStorage';
import { isDemoMode } from '../demo';
import { backupGateOpen, resetPulledClean } from '../pullState';
import {
  backupConfirmed, backupExists, clearDestination, connectionIsMetered, DestinationError, destinationKind, destinationStatus,
  isPhone, placeBackup, removeBackup, type Placed,
} from './destination';
import { backupName, deviceSlug, editsText, fingerprint, isDue, isOverdue, isShrunk, mayRetry, pruneList, shrinkBaseline, SNOOZE_MS, stillThere, type BackupType, type PlacedFile } from './plan';
import { withBackupLock } from './runLock';
import { addLog, AUTO_BACKUP_CONFIG_KEY, clearAutoBackup, getAutoBackup, patchConfig, setFiles, setPhoneDefaults, type AutoBackupConfig, type FailureCause, type RunLogEntry } from './store';

/** What the runner reads from the vault. Functions, so a run always sees
 *  the state of the moment it starts, not of the render that connected it. */
export interface AutoBackupDeps {
  flush?: () => Promise<boolean>;
  notes: (onSnapshot?: (rows: LocalNote[]) => void) => LocalNote[] | Promise<LocalNote[]>;
  revision?: () => number;
  /** False until the local read finished without an error. */
  loaded: () => boolean;
  encryptionKey: () => Uint8Array | null;
  /** Optional account pubkey of the mounted vault for cross-tab fencing. */
  pubkey?: () => string;
  imageStore: () => ImageStore | null;
  attachmentStore: () => AttachmentStore | null;
  settings: () => UserSettings;
  deviceName: () => string;
  /** Independent of the device label, which can change or collide. */
  deviceId: () => string;
  /** A manual export has the progress window open. */
  exporting: () => boolean;
}

/** What the runner wants said outside the tab; the toast owns the wording. */
type BackupMessage =
  | { kind: 'failed'; cause: FailureCause; setup?: boolean }
  | { kind: 'overdue'; days: number }
  | { kind: 'due' }
  | { kind: 'permission'; folder: string }
  | { kind: 'shrunk'; items: number; previous: number };

export interface LiveState {
  running: boolean;
  step?: ExportStep;
  message?: BackupMessage;
}

const FIRST_CHECK_MS = 60_000;
const FIRST_CHECK_PHONE_MS = 10_000;
const CHECK_EVERY_MS = 30 * 60_000;
const DAY_MS = 24 * 3_600_000;
const LOCK_NAME = 'privacynotes-auto-backup';

const IDLE_LIVE: LiveState = { running: false };

let deps: AutoBackupDeps | null = null;
let live: LiveState = { running: false };
const liveListeners = new Set<() => void>();
let abort: AbortController | null = null;
let picking = false;
// A wall clock correction or a full store must not shorten the wait in this session.
let localFailure: { since: number; savedAt?: number } | undefined;
let unlockedRun: Promise<boolean> | null = null;
/** Raised by every Stop, so a run that waits for the lock sees one (`runBackup`). */
let stops = 0;
/** Raised when another account arrives (`forgetAutoBackup` or cross-tab owner
 *  switch), so an in-flight run or check from the prior account writes nothing
 *  back to storage or UI. */
let accountEpoch = 0;
let activeOwner: string | null = null;
const startedAt = Date.now();
/** One message per cause per day, and one overdue message per start. */
const told = new Map<string, number>();

type RunOwner = {
  readonly pubkey: string | null;
  readonly storedOwner: string | null;
};

function setLive(patch: Partial<LiveState>): void {
  const next: LiveState = { ...live, ...patch };
  if (next.running === live.running && next.step === live.step && next.message === live.message) {
    return;
  }
  live = next;
  liveListeners.forEach((cb) => cb());
}

function resetForAccountChange(nextOwner: string | null = currentOwner()): void {
  accountEpoch++;
  localFailure = undefined;
  activeOwner = nextOwner;
  stopBackup();
  told.clear();
  setLive({ running: false, step: undefined, message: undefined });
}

function syncActiveOwner(explicitOwner?: string | null): void {
  if (isDemoMode()) return;
  const next = explicitOwner ?? currentOwner();
  if (activeOwner !== null && next !== activeOwner) {
    resetForAccountChange(next);
    return;
  }
  if (next !== null) {
    activeOwner = next;
  }
}

function captureRunOwner(d: AutoBackupDeps | null): RunOwner {
  const explicit = isDemoMode() ? null : (d?.pubkey?.() ?? null);
  syncActiveOwner(explicit);
  return {
    pubkey: explicit,
    storedOwner: currentOwner(),
  };
}

function stillSameAccount(epoch: number, owner: RunOwner): boolean {
  if (epoch !== accountEpoch) return false;
  if (isDemoMode()) return true;
  const nowStored = currentOwner();
  if (owner.storedOwner !== null && nowStored !== owner.storedOwner) return false;
  if (owner.storedOwner === null && nowStored !== null && nowStored !== owner.pubkey) return false;
  if (owner.pubkey !== null && !ownsLocalData(owner.pubkey)) return false;
  return true;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === null) {
      resetForAccountChange(null);
      return;
    }
    if (!isDemoMode() && e.key === PUBKEY_OWNER_KEY) {
      if (e.newValue !== activeOwner) {
        resetForAccountChange(e.newValue);
      }
      return;
    }
    if (e.key === AUTO_BACKUP_CONFIG_KEY() && e.newValue === null) {
      resetForAccountChange(currentOwner());
    }
  });
}

function tell(message: BackupMessage, key: string): void {
  const last = told.get(key);
  if (last !== undefined && Date.now() - last < DAY_MS) return;
  told.set(key, Date.now());
  setLive({ message });
}

export function dismissBackupMessage(): void {
  setLive({ message: undefined });
}

export function useBackupLive(): LiveState {
  return useSyncExternalStore(
    (cb) => {
      liveListeners.add(cb);
      return () => {
        liveListeners.delete(cb);
      };
    },
    () => {
      if (!isDemoMode() && activeOwner !== null && currentOwner() !== activeOwner) {
        return IDLE_LIVE;
      }
      return live;
    },
    () => IDLE_LIVE,
  );
}

class RunFailure extends Error {
  constructor(override readonly cause: FailureCause) {
    super(cause);
  }
}

/** A typed array the engine could not make is how "too large" shows itself. */
function causeOf(err: unknown): FailureCause {
  if (err instanceof RunFailure || err instanceof DestinationError) return err.cause;
  if (err instanceof RangeError) return 'tooLarge';
  const text = String((err as Error | null)?.message ?? '');
  if (/allocation|out of memory|array buffer/i.test(text)) return 'tooLarge';
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 'offline';
  return 'unknown';
}

const liveRows = (rows: LocalNote[]) => rows.filter((n) => n.deleted !== 1);

const HASH_BATCH = 128;

// Hash bounded groups so large vaults need no second vault-sized string.
async function contentHash(rows: LocalNote[]): Promise<string> {
  const sorted = rows.length > HASH_BATCH ? [...rows].sort((a, b) => a.id.localeCompare(b.id)) : rows;
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i += HASH_BATCH) {
    parts.push(await sha256Hex(editsText(sorted.slice(i, i + HASH_BATCH))));
  }
  return sha256Hex(parts.join(''));
}

/** Build the file and open it again. Returns the bytes to place. */
async function buildChecked(
  d: AutoBackupDeps,
  rows: LocalNote[],
  type: BackupType,
  s: UserSettings,
  key: Uint8Array,
  signal: AbortSignal,
  epoch: number,
  owner: RunOwner,
): Promise<{ bytes: Uint8Array; missing: { reason: string }[] }> {
  const ex = await import('../export');
  if (type === 'text') {
    const bytes = ex.buildEncryptedTextBackup(rows, key, s.folders, s.itemStyles, s.customThemes, s.factors, s.customHabits, s.customIcons, s.spaceSlots, s.themeIcons);
    if (decodeBackup(bytes, key).notes.length !== rows.length) throw new RunFailure('seal');
    return { bytes, missing: [] };
  }
  const { sealed, zip, missing } = await ex.buildEncryptedFullBackup(
    rows, d.imageStore(), d.attachmentStore(), key, (step) => { if (stillSameAccount(epoch, owner)) setLive({ step }); }, s.folders,
    { ...carriedSettings(s), protectedViews: s.protectedViews },
    signal,
  );
  signal.throwIfAborted();
  // The seal opened again with the key must be the zip that went in, and
  // the zip must list every item. A file that fails either is never placed.
  const opened = decodeZipBackup(sealed, key);
  if (!sameBytes(opened, zip)) throw new RunFailure('seal');
  const { inspectZip } = await import('../import/zipOpen');
  const rawManifest = await (await inspectZip(opened, 64 * 1024 * 1024)).text('manifest.json');
  const listed = rawManifest ? (JSON.parse(rawManifest) as { noteCount?: number }).noteCount : undefined;
  if (listed !== rows.length) throw new RunFailure('seal');
  return { bytes: sealed, missing };
}

/**
 * True when the run ended well: a placed file, or "no changes". False when it did not start.
 *
 * A run seals with a copy of the key that is its own. The array the app hands
 * out is the account's live one, which a sign-out clears in place; a run can
 * be between its first await and its seal at that moment, and the file's own
 * check opens it with whatever sealed it. So the run copies the key while it
 * is whole, never starts on one that is all zero, and clears its copy when it
 * ends.
 */
async function runOnce(d: AutoBackupDeps, manual: boolean | 'setup', signal: AbortSignal, epoch: number, owner: RunOwner): Promise<boolean> {
  if (!stillSameAccount(epoch, owner)) return false;
  const live = d.encryptionKey();
  if (!live || live.every((byte) => byte === 0)) return false;
  const key = Uint8Array.from(live);
  try {
    return await runWithKey(d, manual, signal, key, epoch, owner);
  } finally {
    key.fill(0);
  }
}

async function runWithKey(
  d: AutoBackupDeps,
  manual: boolean | 'setup',
  signal: AbortSignal,
  key: Uint8Array,
  epoch: number,
  owner: RunOwner,
): Promise<boolean> {
  const { config, files: savedFiles } = getAutoBackup();
  let expectedFiles = savedFiles;
  // Older windows can write a separate list without taking our lock.
  const currentCheckpoint = () => getAutoBackup().files === expectedFiles;
  if (config.changingFolder) throw new RunFailure('gone');
  const kind = destinationKind();
  const device = d.deviceId();
  const slug = deviceSlug(d.deviceName(), kind === 'native' ? (isPhone() ? 'phone' : 'desktop') : 'web', device);
  const active = () => stillSameAccount(epoch, owner) && !signal.aborted && d.deviceId() === device
    && backupReady(d) && currentCheckpoint();
  const status = kind === 'download' ? null : await destinationStatus();
  const destination = JSON.stringify([kind, status?.path ?? status?.label]);
  const moved = config.destination !== undefined && config.destination !== destination;
  const files = moved ? [] : savedFiles;
  const sameDestination = async () => {
    if (!active() || destinationKind() !== kind) return false;
    if (kind === 'download') return true;
    const current = await destinationStatus();
    if (!current?.reachable || current.path !== status?.path || current.label !== status?.label) return false;
    if (status?.handle && (!current.handle || !(await status.handle.isSameEntry(current.handle)))) return false;
    return active();
  };
  if (!active()) return false;
  if (kind !== 'download') {
    if (!status || !status.reachable) throw new RunFailure('gone');
    // The browser took the write permission back; only a click returns it.
    if (status.needsPermission) {
      if (manual) throw new RunFailure('permission');
      tell({ kind: 'permission', folder: status.label }, 'permission');
      return false;
    }
  }
  if (!manual && config.wifiOnly && (await connectionIsMetered())) return false;
  if (!active()) return false;

  if (d.flush && !(await d.flush())) throw new RunFailure('unknown');
  if (!active()) return false;
  const revision = d.revision?.();
  const rows = liveRows(await d.notes());
  if (!active()) return false;
  const settings = d.settings();
  const settingsKey = backupSettingsKey(settings);
  const checkpoint = (patch: Partial<AutoBackupConfig>, entry?: RunLogEntry, kept?: PlacedFile[]) => {
    if (!patchConfig({ ...(moved && kept ? resetFolder : {}), destination, ...patch }, kept, entry, expectedFiles)) {
      throw new RunFailure('full');
    }
    if (kept) expectedFiles = kept;
  };
  // A tab may not have received another writer's notification. Compare the
  // committed rows again inside the final read, with no async gap before save.
  const advance = async (patch: Partial<AutoBackupConfig>, entry?: RunLogEntry) => {
    let visited = false;
    let current = false;
    const check = (snapshot: LocalNote[]) => {
      visited = true;
      if (!active() || revision !== d.revision?.() || settingsKey !== backupSettingsKey(d.settings())) return;
      const fresh = liveRows(snapshot);
      if (fresh.length !== rows.length) return;
      for (let i = 0; i < rows.length; i += HASH_BATCH) {
        if (editsText(fresh.slice(i, i + HASH_BATCH)) !== editsText(rows.slice(i, i + HASH_BATCH))) return;
      }
      checkpoint(manual === 'setup' ? { ...patch, on: true } : patch, entry);
      localFailure = undefined;
      current = true;
    };
    const fresh = await d.notes(check);
    if (!visited) check(fresh);
    return current;
  };
  const items = rows.filter((n) => n.trashed !== 1).length;
  const print = fingerprint({
    type: config.type,
    destination: status?.path ?? status?.label ?? kind,
    live: items,
    trashed: rows.length - items,
    edits: await contentHash(rows),
    settings: await sha256Hex(settingsKey),
  });
  if (!active()) return false;
  // The list is in placement order even if the clock moves backwards.
  const latest = files.at(-1);
  const newest = files.filter((file) => !file.partial).at(-1);
  let uncertain = false;
  const markUnknown = () => { uncertain = true; };
  if (print === config.lastFingerprint && latest?.ref === config.lastRef && latest?.owner === device && !latest.partial && (await backupConfirmed(latest.ref, markUnknown))) {
    if (!(await sameDestination())) return false;
    return advance({ lastGood: Date.now(), lastFailure: undefined }, { at: Date.now(), result: 'unchanged' });
  }
  if (!active()) return false;

  setLive({ running: true, step: undefined });
  const { bytes, missing } = await buildChecked(d, rows, config.type, settings, key, signal, epoch, owner);
  if (!stillSameAccount(epoch, owner)) return false;
  signal.throwIfAborted();
  if (!(await sameDestination())) return false;
  // Rebuild before comparing omissions: a missing file may return without a note edit.
  const partialFingerprint = missing.length ? print + '|' + await sha256Hex(new TextEncoder().encode(JSON.stringify(missing))) : undefined;
  if (partialFingerprint && partialFingerprint === config.partialFingerprint && latest?.partial && latest.ref === config.partialRef && latest.owner === device && await backupConfirmed(latest.ref)) {
    if (!(await sameDestination())) return false;
    return advance({ lastFailure: Date.now() }, { at: Date.now(), result: 'unchanged', missing: missing.length });
  }
  if (!active()) return false;
  const at = new Date();
  const name = backupName(at, slug, config.type);
  const listed = files.some((file) => file.ref === name);
  const occupied = listed && await backupConfirmed(name, markUnknown);
  if (listed && !occupied && !(await sameDestination())) return false;
  let placed: Placed | undefined;
  try {
    if (!active()) return false;
    if (!occupied) placed = await placeBackup(name, bytes, signal, status?.handle);
  } catch (err) {
    if (!(err instanceof DestinationError && err.occupied)) throw err;
  }
  if (!placed) {
    if (!(await sameDestination())) return false;
    const suffix = crypto.randomUUID().replace(/-/g, '').slice(-16);
    placed = await placeBackup(backupName(at, slug, config.type, suffix), bytes, signal, status?.handle);
  }
  const stillPlacing = async () => {
    if (await sameDestination() && active()) return true;
    await placed.discard?.();
    signal.throwIfAborted();
    return false;
  };
  if (!(await stillPlacing())) return false;
  // A deleted file may leave a stale list entry under a freshly reserved name.
  const prior = listed && !occupied && placed.ref === name ? files.filter((f) => f.ref !== name) : files;
  if (kind !== 'download' && (!placed.checked || prior.some((f) => f.ref === placed.ref))) throw new RunFailure('mismatch');
  const now = Date.now();
  const file: PlacedFile = { ref: placed.ref, name: placed.name, at: now, bytes: placed.bytes, items, owner: device, partial: !!missing.length };
  if (missing.length) {
    checkpoint({ partialFingerprint, partialRef: file.ref },
      { at: now, result: 'ok', bytes: placed.bytes, checked: placed.checked, missing: missing.length },
      kind === 'download' ? [] : [...prior, file]);
    return advance({ lastFailure: now });
  }

  // Keep an uncertain reference on the list, but never use it to justify deletion.
  const older = await stillThere(prior, async (ref) => {
    if (await backupConfirmed(ref, markUnknown) || uncertain) return true;
    if (!(await backupExists(ref))) return false;
    uncertain = true;
    return true;
  });
  if (!(await stillPlacing())) return false;
  let kept = kind === 'download' ? [] : [...older, file];
  const before = shrinkBaseline(newest?.items, moved ? undefined : getAutoBackup().config.shrunk?.previous);
  const shrunk = isShrunk(items, before) ? { items, previous: before! } : undefined;
  // A checked archive belongs on the list even if a later edit keeps the run due.
  checkpoint({
    shrunk, lastFingerprint: print, lastRef: file.ref, partialFingerprint: undefined, partialRef: undefined,
  }, { at: now, result: 'ok', bytes: placed.bytes, checked: placed.checked }, kept);
  if (!(await advance({ lastGood: now, lastFailure: undefined, snoozedUntil: undefined }))) return false;
  if (shrunk) {
    tell({ kind: 'shrunk', ...shrunk }, 'shrunk');
  } else if (!uncertain) {
    const owned = kept.filter((f) => f.owner === device);
    const count = kept.length;
    for (const old of pruneList(owned, config.keep, placed.ref)) {
      if (!(await sameDestination())) return false;
      if (getAutoBackup().config.keep !== config.keep) break;
      if (await removeBackup(old.ref, signal, status?.handle)) kept = kept.filter((f) => f.ref !== old.ref);
      else break;
    }
    if (kept.length !== count) {
      if (!(await sameDestination())) return false;
      if (!setFiles(kept, expectedFiles)) throw new RunFailure('full');
    }
  }
  return true;
}

/** One run, with the page-wide lock and the failure handling. `manual` is a
 *  click on Back up now: it skips Wi-Fi and the retry wait, and an unchanged
 *  vault still writes nothing. */
export async function runBackup(manual: boolean | 'setup' = false): Promise<boolean> {
  const d = deps;
  if (!d) return false;
  const owner = captureRunOwner(d);
  if (live.running || picking || abort || unlockedRun) return false;
  // The lock is granted a task later, when no controller exists yet: a Stop
  // in that gap moves this count, and the run ends as stopped (beta #200).
  const asked = stops;
  const epoch = accountEpoch;
  const body = async (): Promise<boolean> => {
    if (!stillSameAccount(epoch, owner) || (picking && !unlockedRun) || abort) return false;
    // Made after the lock, so a run that waits for no lock never replaces the
    // controller of the run that holds it (beta #171).
    const own = new AbortController();
    abort = own;
    const { signal } = own;
    try {
      if (stops !== asked) {
        if (stillSameAccount(epoch, owner)) addLog({ at: Date.now(), result: 'stopped' });
        return false;
      }
      if (!manual && !mayStart(d, Date.now())) return false;
      if (manual && live.message?.kind === 'failed') dismissBackupMessage();
      if (!backupReady(d)) throw new RunFailure('unknown');
      return await runOnce(d, manual, signal, epoch, owner);
    } catch (err) {
      if (!stillSameAccount(epoch, owner)) return false;
      if ((err as Error | null)?.name === 'AbortError') {
        addLog({ at: Date.now(), result: 'stopped' });
        return false;
      }
      const cause = causeOf(err);
      console.warn('[autoBackup] backup run failed:', cause, err instanceof Error ? `${err.name}: ${err.message}` : String(err));
      const at = Date.now();
      const saved = patchConfig({ lastFailure: at }, undefined, { at, result: 'failed', cause });
      localFailure = { since: performance.now(), savedAt: saved ? at : undefined };
      if (manual) setLive({ message: { kind: 'failed', cause, setup: manual === 'setup' } });
      else tell({ kind: 'failed', cause }, `failed:${cause}`);
      return false;
    } finally {
      if (stillSameAccount(epoch, owner)) setLive({ running: false, step: undefined });
      if (abort === own) abort = null;
    }
  };
  // One tab at a time: two tabs of one browser share the folder and the list.
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) {
    unlockedRun = withBackupLock(body).then((result) => result ?? false);
    try {
      return await unlockedRun;
    } finally {
      unlockedRun = null;
    }
  }
  return locks.request(LOCK_NAME, { ifAvailable: true }, (lock) => (lock ? body() : false));
}

export function stopBackup(): void {
  stops++;
  abort?.abort();
}

// A pull in this start or an earlier one, no wipe since (pullState.ts).
function backupReady(d: AutoBackupDeps): boolean {
  return d.loaded() && backupGateOpen();
}

/** Whether a run may start by itself right now. */
function mayStart(d: AutoBackupDeps, now: number): boolean {
  const { config } = getAutoBackup();
  return config.on
    && !live.running
    && backupReady(d)
    && d.encryptionKey() !== null
    && !d.exporting()
    && isDue(config.lastGood, config.period, now)
    && (localFailure && (localFailure.savedAt === undefined || localFailure.savedAt === config.lastFailure)
      ? mayRetry(localFailure.since, 0, performance.now())
      : mayRetry(config.lastFailure, startedAt, now));
}

/** The periodic check. Never throws. */
export async function checkBackup(): Promise<void> {
  const d = deps;
  if (!d) return;
  const owner = captureRunOwner(d);
  const epoch = accountEpoch;
  const now = Date.now();
  const { config } = getAutoBackup();
  if (!config.on) return;
  if (destinationKind() === 'download') {
    // No folder to write to: say so once a backup is due, and let a click save it.
    if (d.loaded() && isDue(config.lastGood, config.period, now) && (config.snoozedUntil ?? 0) <= now) tell({ kind: 'due' }, 'due');
    return;
  }
  if (mayStart(d, now)) {
    await runBackup(false);
    if (live.message?.kind === 'failed') return;
  }
  if (!stillSameAccount(epoch, owner)) return;
  const after = getAutoBackup().config;
  if (!live.running && isOverdue(after.lastGood, after.period, Date.now())) {
    tell({ kind: 'overdue', days: Math.floor((Date.now() - (after.lastGood ?? 0)) / DAY_MS) }, 'overdue');
  }
}

/** Tier 3 "Not today". */
export function snoozeBackup(): void {
  patchConfig({ snoozedUntil: Date.now() + SNOOZE_MS });
  dismissBackupMessage();
}

/** The first backup decides whether the feature turns on: a folder that
 *  cannot take a file never holds a promise. */
export async function turnOnWithFirstBackup(): Promise<boolean> {
  const completed = await runBackup('setup');
  return completed && getAutoBackup().config.on;
}

export function turnOffBackups(): void {
  stopBackup();
  patchConfig({ on: false });
  dismissBackupMessage();
}

/** "That is expected": old copies may go again. */
export function confirmShrunk(warning = getAutoBackup().config.shrunk): void {
  if (!warning || warning !== getAutoBackup().config.shrunk) return;
  patchConfig({ shrunk: undefined });
  told.delete('shrunk');
  dismissBackupMessage();
}

/** Native commands resolve the current pick at execution time. Keep the picker
 *  and its list reset under the same lock as placement and deletion. */
export async function changeBackupFolder(choose: () => Promise<void | false>): Promise<void> {
  if (picking) return;
  const owner = captureRunOwner(deps);
  const epoch = accountEpoch;
  const pick = async () => {
    if (!stillSameAccount(epoch, owner)) return;
    // Phone providers expose only a label. Fence the list before a pick can
    // replace its folder, even if clearing that pick later fails or the app exits.
    const { changingFolder } = getAutoBackup().config;
    if (!patchConfig({ changingFolder: true })) {
      setLive({ message: { kind: 'failed', cause: 'full' } });
      return;
    }
    try {
      if (await choose() !== false) return;
    } catch (err) {
      // Only the native picker rejects with DestinationError before selection.
      // A later failure may already have replaced the folder.
      if (!(err instanceof DestinationError)) throw err;
    }
    if (stillSameAccount(epoch, owner) && getAutoBackup().config.changingFolder && !patchConfig({ changingFolder })) {
      setLive({ message: { kind: 'failed', cause: 'full' } });
    }
  };
  picking = true;
  try {
    if (navigator.locks) await navigator.locks.request(LOCK_NAME, pick);
    else {
      if (unlockedRun) await unlockedRun;
      await withBackupLock(pick, true);
    }
  } finally {
    picking = false;
  }
}

const resetFolder = {
  destination: undefined, lastFingerprint: undefined, lastRef: undefined,
  partialFingerprint: undefined, partialRef: undefined, shrunk: undefined,
};

export async function destinationChanged(): Promise<void> {
  stopBackup();
  if (!patchConfig({ ...resetFolder, changingFolder: undefined }, [])) {
    // The picker already switched folders. Never use the old list there.
    setLive({ message: { kind: 'failed', cause: 'full' } });
    await clearDestination();
  }
}

/** A different account arrived on this device (auth.tsx). */
export async function forgetAutoBackup(): Promise<void> {
  const clearSavedState = () => {
    clearAutoBackup();
    resetPulledClean();
  };
  resetForAccountChange(null);
  clearSavedState();
  await clearDestination();
  clearSavedState();
}

/** Connects the runner to the vault for as long as NotesView is mounted. */
export function useAutoBackupRunner(d: AutoBackupDeps): void {
  const ref = useRef(d);
  ref.current = d;
  useEffect(() => {
    syncActiveOwner(ref.current.pubkey?.());
    setPhoneDefaults(isPhone());
    deps = {
      flush: () => ref.current.flush?.() ?? Promise.resolve(true),
      notes: (onSnapshot) => ref.current.notes(onSnapshot),
      revision: () => ref.current.revision?.() ?? 0,
      loaded: () => ref.current.loaded(),
      encryptionKey: () => ref.current.encryptionKey(),
      ...(ref.current.pubkey ? { pubkey: () => ref.current.pubkey!() } : {}),
      imageStore: () => ref.current.imageStore(),
      attachmentStore: () => ref.current.attachmentStore(),
      settings: () => ref.current.settings(),
      deviceName: () => ref.current.deviceName(),
      deviceId: () => ref.current.deviceId(),
      exporting: () => ref.current.exporting(),
    };
    const first = window.setTimeout(() => void checkBackup(), isPhone() ? FIRST_CHECK_PHONE_MS : FIRST_CHECK_MS);
    const every = window.setInterval(() => void checkBackup(), CHECK_EVERY_MS);
    // A phone app that comes back to the front is the phone's "start".
    const onVisible = () => {
      if (isPhone() && document.visibilityState === 'visible') window.setTimeout(() => void checkBackup(), FIRST_CHECK_PHONE_MS);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
      document.removeEventListener('visibilitychange', onVisible);
      stopBackup();
      deps = null;
    };
  }, []);
}
