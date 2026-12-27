import { resetSyncProgress } from '../syncingStore';
import type { SupabaseClient } from '@notes/shared';
import type { LocalNote } from '../db';
import { localDataLocks } from '../localDataLock';
import { readJson, writeJson } from '../localStore';
import type { SignInStamp } from '../liveSignIn';
import { localDataKeyCopy, onLocalDataKeyCleared, onLocalDataKeyReplaced } from '../localKey';
import { readSideField } from '../localSeal';
import { BASE_BODY_MAX_CHARS, buildSyncBase, compareStamps, trustedBase, type SyncBase } from '../noteMerge';
import { isTextMergeableType } from '../noteTypes';
import type { ObjectStore } from '../ownStorageObjects';
import type { NotesStore } from '../ownStorageUse';
import type { SealVerdict } from '../tombstoneSeal';
import { SENT_UPLOADS_KEY } from '../lockReloadKeys';
import { CLIENT_BIND, localSide, type NoteConflict, type PushHalt } from './types';

export const LAST_SYNC_KEY = 'privacynotes.lastSync';
/** `db.kv` key of the rows a pull could not decrypt, as a JSON list of ids.
 *  In IndexedDB, so the sign-out wipe takes it with the notes (GitHub #655). */
export const PULL_RETRY_KEY = 'pullRetryIds';
/** Ids per request when the failed rows are fetched again, and the most kept. */
export const RETRY_CHUNK = 100;
export const RETRY_MAX = 1000;

/**
 * `db.kv` key of the key epoch the cursor and the retry list were built
 * under. Absent is epoch 1, so an account that never changed its phrase
 * stores nothing new. A device whose current key epoch differs (it took a
 * new phrase) resets both and pulls everything again: an older pass may have
 * moved the cursor past rows it could not open, and the retry list holds at
 * most RETRY_MAX of them. Dirty rows stay, as on every pull.
 */
export const CURSOR_EPOCH_KEY = 'pullCursorEpoch';

export function readRetryIds(raw: unknown): string[] {
  try {
    const list: unknown = typeof raw === 'string' ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list.filter((id): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)).slice(0, RETRY_MAX);
  } catch {
    return [];
  }
}

/**
 * Set once per device after the one-time full pull that recovers notes
 * stranded behind the cursor by a backdated import. Presence means the
 * heal already ran; absence on an existing install means it has not.
 * Never cleared. Do not reuse this key for a future forced resync - add
 * a new one, or devices that already healed will skip it.
 * Spec: packages/supabase/migrations/history/0063_note_ingested_at.sql
 */
export const INGESTED_HEAL_KEY = 'privacynotes.ingestedHeal';
/** One-time full re-pull after migration 0065. See the heal block below. */
export const KEYSET_HEAL_KEY = 'privacynotes.keysetHeal';
/** One-time full re-pull that records every row's server generation and
 *  base. See the heal block below. */
export const BASE_HEAL_KEY = 'privacynotes.baseHeal';
/** Set once the cursor-in-the-future check has run on this device. See the
 *  safety valve below. */
export const FUTURE_CURSOR_CHECK_KEY = 'privacynotes.futureCursorChecked';

/**
 * The generation each note's last push sent, kept while its answer is not
 * known. A push whose reply was lost had landed, but this device never
 * recorded it, so the next pass read the server row as another device's
 * version and offered this device's own earlier text back as "the other
 * version" (external report, 2026-10-24, bug report 12). The conflict read
 * checks the server nonce against this map. Per tab: a reload forgets it,
 * and the conflict then reaches the dialog as before, except a lock's
 * reload, which hands the plain pushes to the next page (`keepSentForReload`).
 *
 * Each entry also names the base an echo of it merges against. A plain push
 * sends this row's content, so the landed version itself is the base. A
 * merge write and a "use mine" answer send content the row may never get: an
 * edit made while one was in flight sits on the row as it was when the write
 * was computed, so that row is the base, and only the other side's part of
 * the landed version reads as theirs. For a text note that base also keeps
 * the row's body (`SyncBase.b`), so typing done while the write was in flight
 * merges line by line over the landed version. That body is note text in
 * memory: the map empties when sync is suspended and with the local key.
 */
export const sentNonces = new Map<string, Array<{ nonce: string; base?: SyncBase }>>();
onLocalDataKeyCleared(() => sentNonces.clear());
onLocalDataKeyReplaced(() => sentNonces.clear());

/** Whether note text may be held in memory now: sync not suspended (a
 *  sign-out began) and the local key present. A write that outlives the
 *  sign-out remembers its generation without the body. */
function mayHoldText(): boolean {
  if (syncState.syncSuspended) return false;
  const key = localDataKeyCopy();
  if (!key) return false;
  key.fill(0);
  return true;
}

/** Remember a generation this tab is about to send for a note: the last few,
 *  because the next push sends a new one before it learns the old one landed.
 *  `grewFrom`: the row the write was computed from, when its content is not
 *  that row's (a merge write, a "use mine" answer). */
export function rememberSent(noteId: string, nonce: string, grewFrom?: LocalNote): void {
  const plain = grewFrom ? buildSyncBase(localSide(grewFrom).fields, nonce) : undefined;
  const base = plain && grewFrom && mayHoldText() ? withBody(plain, grewFrom) : plain;
  sentNonces.set(noteId, [...(sentNonces.get(noteId) ?? []).slice(-4), { nonce, base }]);
}

/**
 * A lock's reload (lockReload.ts) may end the page while a push is in flight:
 * the push can land with its answer unread, the case this map exists for. So
 * the lock hands this tab's plain pushes to the next page in sessionStorage,
 * and its first pass takes them back (`adoptKeptSent`). Note ids and nonces
 * only: an entry with a base is left out, since the base may hold note text,
 * and an echo merged without its base would read the other side's part of a
 * merge write as this device's. Such a write meets the conflict path as
 * before.
 */
export function keepSentForReload(): void {
  const sent: Record<string, string[]> = {};
  for (const [id, entries] of sentNonces) {
    const plain = entries.filter((e) => !e.base).map((e) => e.nonce);
    if (plain.length > 0) sent[id] = plain;
  }
  try {
    if (Object.keys(sent).length > 0) sessionStorage.setItem(SENT_UPLOADS_KEY, JSON.stringify(sent));
  } catch {
    /* the next pass meets a cut push as the conflict path did before */
  }
}

let keptSentTaken = false;

/** The plain pushes a lock's reload kept, back into the map once per page,
 *  at the first pass. Anything malformed is dropped. */
export function adoptKeptSent(): void {
  if (keptSentTaken) return;
  keptSentTaken = true;
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(SENT_UPLOADS_KEY);
    sessionStorage.removeItem(SENT_UPLOADS_KEY);
  } catch {
    return;
  }
  if (!raw) return;
  let sent: unknown;
  try {
    sent = JSON.parse(raw);
  } catch {
    return;
  }
  if (!sent || typeof sent !== 'object' || Array.isArray(sent)) return;
  for (const [id, nonces] of Object.entries(sent as Record<string, unknown>)) {
    if (!Array.isArray(nonces)) continue;
    const kept = nonces.filter((n): n is string => typeof n === 'string' && n.length > 0).map((nonce) => ({ nonce }));
    if (kept.length > 0) sentNonces.set(id, [...kept, ...(sentNonces.get(id) ?? [])].slice(-5));
  }
}

/** `base` with the row's body as `b`, for a text note under the cap. */
export function withBody(base: SyncBase, row: Pick<LocalNote, 'type' | 'body'>): SyncBase {
  return isTextMergeableType(row.type) && row.body.length <= BASE_BODY_MAX_CHARS ? { ...base, b: row.body } : base;
}

/**
 * A row's sync base, when the conflict path may merge against it: the
 * base must describe the generation the row records as synced
 * (noteMerge.ts trustedBase). At rest the base sits sealed beside the row,
 * so this is the one way to read it.
 */
export function noteBaseOf(note: LocalNote): SyncBase | undefined {
  return trustedBase(readSideField('notes', note), note.syncedNonce);
}

/**
 * One sync pass, handed to each part of it by reference. `inputs` stay as
 * the pass set them up; `state` is what the parts of the pass share and
 * change, read through `ctx.state` every time.
 */
export interface PassCtx {
  readonly inputs: Readonly<PassInputs>;
  readonly state: PassState;
}

/** What a pass is given or sets up before the pull, unchanged after. */
interface PassInputs {
  supabase: SupabaseClient;
  pubkey: string;
  /** The pass's private copy of the key (sync()). */
  encryptionKey: Uint8Array;
  deviceId: string;
  onBatch?: () => unknown;
  onPushError?: (noteId: string, message: string) => void;
  onConflict?: (conflict: NoteConflict) => void;
  /** False while an editor may still change the note's body (typing not
   *  saved yet, or the note open in another tab): a line merge of it waits
   *  for a later pass. Absent: every note may merge. */
  mayMergeBody?: (noteId: string) => boolean;
  /** Called once a line merge landed on the note's row (the app shows it in
   *  an idle editor and tells its other tabs). */
  onBodyMerged?: (noteId: string) => void;
  opts?: { flushOnly?: boolean; stillCurrent?: () => boolean; wantCustodial?: boolean; forceHeartbeat?: boolean; mayMergeBody?: (noteId: string) => boolean; onBodyMerged?: (noteId: string) => void };
  // Flush-only mode (sign-out rescue): no heartbeat, no pull, no cursor
  // advance - jump straight to the push phase. See sync() docs.
  flushOnly: boolean;
  // Captured before any server work: if sign-out begins mid-pass
  // (suspendSync bumps the generation), this pass may finish its writes
  // but must not persist cursor or heal state afterwards.
  generation: number;
  signedInAt: SignInStamp;
  reportFault: typeof import('../syncFaults').recordSyncFault;
  /** The stored cursor as the pass read it, after the heals reset it. */
  lastSync: string;
  // The key epoch this pass reads under. A cursor built under another one is
  // reset with its retry list before the pull, and a pass whose epoch
  // changed before it ended keeps neither.
  passEpoch: number;
  cursorEpochMoved: boolean;
  // Step 3 (sync-protocol.md section 9): where this account's notes are,
  // read once a pass.
  notesAt: NotesStore;
  objects: ObjectStore | null;
  step3: typeof import('../ownStorageNotes') | null;
  healBases: boolean;
}

/** What the parts of one pass share and change. */
interface PassState {
  // The keyset cursor: the (changed_at, id) of the last row this device
  // has applied. Both halves are server-assigned, never the client
  // clock, which is what closes the skew gap where a client running
  // ahead of the server permanently skipped rows whose timestamp fell
  // in between. GitHub #127.
  cursorAt: string;
  cursorId: string | null;
  /** Notes this pass could not save in the person's storage, for the footer. */
  notSaved: number;
  /** Names this pass leaves for removal (own-storage.md 8.6), queued in one write when the push ends. */
  unnamed: Set<string>;
  /** Step 3: rows the sweep of this pass met, which its refetch of waiting versions leaves alone. */
  sweptIds: Set<string>;
  /** Step 3: a storage that fails three calls in a row is down for the rest
   *  of the pass: no call goes to it any more, and its rows pause (pull step 4). */
  storageFails: number;
  storageDown: boolean;
  /** Step 3 (m4): re-check the record at most once per pass when a 'server'-mode pass meets a stored row. */
  serverMismatch: { current: NotesStore | null };
  stragglerHeals: Map<string, { id: string; nonce: string; updatedAt: string }>;
  serverWaitingAdded: boolean;
  /** Step 3: the notes waiting when the pass began; a straggler met again is not a new one. */
  waitingAtStart: Set<string>;
  pullSweepClean: boolean;
  leftStorageScanDone: boolean;
  leftStorageScanFailed: boolean;
  scannedNullStoredIds: Set<string>;
  healedStragglerIds: Set<string>;
  /** Step 3 (C1): stragglers this device holds and tried to heal this pass, whose write did not land: the scan runs again. */
  healMissedIds: Set<string>;
  // Heal flags are only committed after a clean sweep (see the persist
  // block after the pull). Setting them up front consumed the one-time
  // full re-read even when the healing pull failed or was aborted.
  healFlagsPending: string[];
  // Track whether the pull succeeded so we only advance the lastSync
  // cursor when we're sure nothing was missed. Advancing after a failed
  // pull causes all skipped rows to become invisible until lastSync is
  // reset (the root cause of "empty app after sign-in").
  pullOk: boolean;
  // True once this pass actually moved data in either direction. Callers
  // use it to skip the post-pass refresh() on no-op poll ticks, which at
  // a few thousand notes costs a few hundred ms of main-thread work
  // every 30 s while idle (backlog #130).
  changed: boolean;
  // Committed transactions that only updated pending body fingerprints.
  attemptWrites: number;
  // Pass counters for the sync activity log (syncLog.ts). Pushed counts the
  // rows the server accepted, added where each acceptance is recorded, so a
  // row refused, handed to the conflict dialog or never sent is never in
  // it; pulled counts rows plus tombstones actually applied.
  pushedCount: number;
  pulledCount: number;
  // Every tombstone this pull read, settled together once the sweep is
  // clean, so the mass delete guard sees the whole delete at once.
  passTombstones: string[];
  passTombstoneStamps: Map<string, string>;
  // What each pulled tombstone's seal says, read in processBatch.
  passSeals: Map<string, SealVerdict>;
  // Rows that did not decrypt in this pass. The cursor still moves past them
  // (a row that can never decrypt must not stall the sweep), so they are kept
  // by id and fetched again on the next pass (GitHub #655).
  decryptFailed: Set<string>;
  // Set when the pull met a row of a key epoch this device holds no key for,
  // in the sweep or on the retry list, so the pass reports no full pull. In
  // the sweep the cursor stops before that row and the sweep ends there, so
  // the row is read again until the keys arrive: such a row is not damaged,
  // and no retry list may be the only thing that remembers it.
  sweepHeld: boolean;
  batchHadError: boolean;
  /** Set when the release floor or the user's pause stopped the push (pushOwnershipLost). */
  blockedMidPass: boolean;
  importDeferred?: boolean;
  pushEnded: boolean;
  // What the stop left behind, for SyncResult.halted: the first stop names
  // the reason, and every stop adds the rows it leaves unsent.
  haltReason: PushHalt['reason'];
  unreachedIds: Set<string>;
  /** The server refused a note write on the account quota (pushPass). */
  quotaRefused: boolean;
  /** Which quota refused the write ('storage' takes precedence over 'noteCount'). */
  quotaRefusedReason?: 'storage' | 'noteCount';
  /** Bounded set of note ids written locally this pass (for incremental UI delta patch). */
  touchedIds: Set<string>;
  /** True once touchedIds passed the delta cap or a path that creates copy ids ran. */
  touchedOverflow: boolean;
}

const TOUCHED_DELTA_CAP = 500;

/** Record note ids written locally this pass up to TOUCHED_DELTA_CAP; overflow triggers a full refresh. */
export function recordTouched(ctx: PassCtx, ids: Iterable<string>): void {
  if (ctx.state.touchedOverflow) return;
  for (const id of ids) {
    ctx.state.touchedIds.add(id);
    if (ctx.state.touchedIds.size > TOUCHED_DELTA_CAP) {
      ctx.state.touchedOverflow = true;
      ctx.state.touchedIds.clear();
      return;
    }
  }
}

/** The module state sync keeps between passes, in one holder the parts of
 *  sync share. */
export const syncState = {
  /** Mutex - prevents overlapping sync calls from racing on dirty-flag clears. */
  syncInFlight: false,
  /** Bumped by suspendSync(). A pass captures the value at start and
   * refuses to persist its cursor or consume heal flags if it changed:
   * a pass that outlives sign-out used to re-create
   * `privacynotes.lastSync` AFTER the wipe removed it, leaving the
   * locally wiped rows behind the resurrected cursor - invisible forever
   * on the next same-user sign-in. */
  syncGeneration: 0,
  /** While set, sync() refuses to start new passes. */
  syncSuspended: false,
  /** When the current run of claim mismatches began; 0 when the claim is
   * healthy. Reset by a passing gate and by resumeSync(). */
  claimGateBrokenSince: 0,
  /** One breadcrumb per broken episode, not one per failing pass - the
   * poll would otherwise flood the ring buffer while the modal is up. */
  claimGateExpiredLogged: false,
  /** Set to true when account deletion starts. Subsequent `sync()` calls
   * become no-ops so an in-flight client can't repopulate notes seconds
   * after the server-side delete completes. Reset is implicit: the page
   * reloads at the end of deletion. See gap #3. */
  deletingAccount: false,
  /** Set while a session re-mint is known to be refused on quota. See
   * RateLimitedError and the claim gate in syncInner. */
  remintBlockedUntil: 0,
  /** The server has no `client_bind` yet (0173 not applied): this tab writes
   *  without it, so notes still sync. The gate is off on such a server. */
  clientBindMissing: false,
  /** The server has no `probe_my_note_ids` RPC yet (0206 not applied): fall back to GET `.in()`. */
  probeRpcMissing: false,
  /** The last bulk push hit a server quota refusal; probe a small window first on the
   *  next pass so over-quota retry ticks cost 2 requests instead of 500, while still
   *  resuming immediately if the user upgraded or freed space. */
  lastPushQuotaRefused: false,
};

/** Whether a pass runs now: a lock that reloads the page waits for it
 *  (lockReload.ts). */
export function syncPassRunning(): boolean {
  return syncState.syncInFlight;
}

/** Called by auth when the sign-out wipe begins (after its own rescue
 * flush). The in-flight pass, if any, finishes its writes but loses
 * the right to persist cursor/heal state; new passes no-op until
 * resumeSync(). Also called on the stale-tab bailout, where a pass
 * from the OLD account must not persist its cursor into storage that
 * now belongs to a different account. */
export function suspendSync(): void {
  syncState.syncGeneration++;
  syncState.syncSuspended = true;
  resetSyncProgress();
  syncState.lastPushQuotaRefused = false;
  // The sent bases may hold note text (SyncBase.b): none outlives a sign-out.
  sentNonces.clear();
}

/** Re-enables sync. Called at the end of sign-out and at the start of
 * authentication, so a failed sign-out can never leave sync dead. */
export function resumeSync(): void {
  syncState.syncSuspended = false;
  syncState.claimGateBrokenSince = 0;
  syncState.lastPushQuotaRefused = false;
}

/** How long the session claim may stay broken before it escalates to
 * SessionExpiredError. Measured in wall-clock time, never in passes:
 * `runSync()` is event-driven (mount, visibilitychange, online, and
 * ~25 user-action call sites) on top of the 30 s poll, and a
 * claim-mismatch pass returns after a single local storage read. A
 * strike budget was therefore spendable in milliseconds - alt-tabbing
 * twice during boot burned all three and popped the re-auth modal long
 * before a re-mint that legitimately takes seconds could finish.
 * Sized to match AUTH_TIMEOUT_MS in auth.tsx, the point at which the
 * blocking sign-in path gives up on the network. */
export const CLAIM_GATE_GRACE_MS = 15_000;

/** Flip the deletion flag. DangerZone calls this with `true` immediately
 * before invoking delete-account. */
export function setDeletingAccount(value: boolean): void {
  // Invalidate old passes even when deletion fails and new syncs can resume.
  if (value && !syncState.deletingAccount) syncState.syncGeneration++;
  syncState.deletingAccount = value;
}

/** Called by auth when a re-mint is refused on quota (`ms` > 0, the
 * length of the planned backoff) and again when one finally lands
 * (`ms` === 0). Keeps the claim gate from escalating a session that is
 * unminted rather than expired. */
export function setRemintBlocked(ms: number): void {
  syncState.remintBlockedUntil = ms > 0 ? Date.now() + ms : 0;
}

/** The flag a note write carries: CLIENT_BIND, or nothing on a server
 *  without the column. */
export function clientBindColumn(): { client_bind?: 1 } {
  return syncState.clientBindMissing ? {} : CLIENT_BIND;
}

/** A write refused because the server has no `client_bind` column (PostgREST
 *  PGRST204, Postgres 42703). Later writes of this tab leave it out; the
 *  refused write goes again, at once or on the next pass. */
export function isClientBindMissing(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  // The gate refused a write without the flag: the column is there after all
  // (a schema cache that was stale), so the flag goes back on.
  if ((err.message ?? '').includes('note_bind_required')) {
    syncState.clientBindMissing = false;
    return true;
  }
  if ((err.code !== 'PGRST204' && err.code !== '42703') || !(err.message ?? '').includes('client_bind')) return false;
  syncState.clientBindMissing = true;
  return true;
}

/** Whether a server row is older than the generation this device last
 *  synced: a rollback (payload-row-binding.md, section 4.2). Needs a base
 *  that knows its stamp. */
export function olderThanSynced(base: SyncBase | undefined, rowUpdatedAt: string): boolean {
  return base?.a !== undefined && compareStamps(base.a, rowUpdatedAt) > 0;
}

/** Notes this tab is sending back over a rollback, so the fault is recorded
 *  only once the push lands (recordPushed, the merge write); every other end
 *  of that push forgets it (pushOne). */
export const sentBack = new Set<string>();

/** Step 3: notes whose last write on this device matched no row (a conflict, a
 *  dialog not answered yet, a version not in the storage yet). Their next save
 *  reads the row first and puts nothing unless the write can land, so a note
 *  that keeps missing does not upload a version and queue its name every pass. */
export const missedRows = new Set<string>();
/** Step 3: new notes our server refused on the note count, and when; each is
 *  tried again (a version uploaded) at most once in COUNT_HOLD_MS. */
export const countHeldAt = new Map<string, number>();
const COUNT_HOLD_MS = 15 * 60_000;
export const heldForCount = (id: string): boolean => Date.now() - (countHeldAt.get(id) ?? -Infinity) < COUNT_HOLD_MS;

// A push only needs the shared lock while reading its snapshot. Never make an
// import wait on the network. Without Web Locks a short lease covers other tabs.
const IMPORT_LOCK = 'privacynotes.importWrite';
const LEASE_MS = 30_000;
let activeImportWrites = 0;
type ImportWrite = { release: () => void; renew: () => void };

function importLeases(): Record<string, number> {
  const leases = readJson<Record<string, number> | null>(IMPORT_LOCK, null);
  if (!leases) return {};
  const now = Date.now();
  return Object.fromEntries(Object.entries(leases).filter(([, until]) =>
    typeof until === 'number' && until > now && until <= now + LEASE_MS));
}

export async function beginImportWrite(): Promise<ImportWrite> {
  const token = crypto.randomUUID();
  activeImportWrites++;
  const manager = localDataLocks();
  let unlock: (() => void) | null = null;
  if (manager) {
    unlock = await new Promise<(() => void) | null>((resolve) => {
      void manager.request(IMPORT_LOCK, { mode: 'exclusive' }, () =>
        new Promise<void>((done) => resolve(done))).catch(() => resolve(null));
    }).catch(() => null);
  }
  const renew = () => writeJson(IMPORT_LOCK, { ...importLeases(), [token]: Date.now() + LEASE_MS });
  renew();
  const release = () => {
    unlock?.();
    const leases = importLeases();
    delete leases[token];
    if (Object.keys(leases).length) writeJson(IMPORT_LOCK, leases);
    else {
      try { localStorage.removeItem(IMPORT_LOCK); } catch { /* lease expires */ }
    }
  };
  return { renew, release };
}

export function endImportWrite({ release }: ImportWrite): void {
  activeImportWrites--;
  release();
}

export function isImportWriting(): boolean {
  return activeImportWrites > 0 || Object.keys(importLeases()).length > 0;
}

export async function pushSnapshot<T>(read: () => Promise<T>): Promise<T | null> {
  const manager = localDataLocks();
  if (isImportWriting()) return null;
  if (!manager) return read();
  let started = false;
  try {
    return await manager.request(IMPORT_LOCK, { mode: 'shared', ifAvailable: true }, (lock) => {
      if (!lock || isImportWriting()) return null;
      started = true;
      return read();
    });
  } catch (err) {
    if (started) throw err;
    return isImportWriting() ? null : read();
  }
}
