// The local settings cache (localStorage), its writers, and the module state
// of the settings sync. Part of the settings sync; userSettings.ts is the
// public entry point.
import { credentialKey, isDemoMode } from '../demo';
import { folderLookKey } from '../itemStyles';
import { settingsLocalKey } from '../settingsLocalKey';
import { settleStoredSession } from '../sessionSeal';
import { isTrustedDevice, tabSecrets } from '../trustStorage';
import { hasPinWrap, PIN_CHANGE_LOST_KEY } from '../pin';
import { logAuthEvent } from '../authDiag';
import { mayWriteUnstamped, signedOutSince, type SignInStamp } from '../liveSignIn';
import { changedCredentials, defaultSettings, type UserSettings } from '../userSettingsShape';
import type { TrackerSettings } from '../trackerTypes';
import { fromLockedRead, pickSealed, readableBase, readSealedSettings, removeSealedSettings, settingsSealOn, splitVersionHere, stripSealed, withPlaceholders, writeSealedSettings } from '../settingsSeal';
import { currentKeyEpoch, epochOf, holdsEpoch, noteAccountEpoch } from '../keyRing';
import { reportPhraseReplaced } from '../phraseReplaced';
import { localDataKeyCopy, onLocalDataKeyCleared, onLocalDataKeyReplaced } from '../localKey';
import { type LocalCache, epochField, type SplitMeta, type OpenedEnvelope } from './cacheShape';
import { hydrate, olderStamp, DEVICE_SETTINGS, PIN_GROUP_KEY, OWN_RULE_KEYS } from './hydrate';
import { fingerprint, canonicalJson, type PinWrapFields, NULL_WRAP, pickWrap, pickHash, mergeSettings, mergeTrackerPrefs, mergeWritingDays } from './merge';
import { syncedRowRevOf, readSplitCacheMeta, nextSplitCacheMeta, clearPinDirtyMeta } from './splitStorage';

/**
 * The module state of the settings sync, one object that the modules of
 * settings/ share. A `vi.resetModules()` gives each import a fresh one.
 */
export const settingsState: {
  trashPolicyPending: boolean;
  sealedUnreadableLogged: boolean;
  /** Module-memory nonce of the last clean server settings read/write for this account. */
  lastSyncedSettings: { pubkey: string; nonce: string | null; trashDays: number } | null;
  /** One-shot hint passed from sync_tick into the next syncUserSettings() call. */
  pendingSettingsTick: { pubkey: string; nonce: string | null; keyEpoch: number | null } | null;
  /** The settings rows of this tab's passes have named only key epochs this
   *  device holds; set once a row of another one was logged. */
  epochUnknownLogged: boolean;
} = {
  trashPolicyPending: false,
  sealedUnreadableLogged: false,
  lastSyncedSettings: null,
  pendingSettingsTick: null,
  epochUnknownLogged: false,
};

// ------------------------------------------------------------------
// Local cache (localStorage)
// ------------------------------------------------------------------

// The key (and its demo twin) lives in settingsLocalKey.ts so the
// light notesCreated.ts module can share it - see the comment there.
const localKey = settingsLocalKey;

// Set when a PIN change made on this device lost to one made on another;
// the PIN tab says so once (takePinChangeLost). Not a secret; the key is
// bucketed and cleared with the PIN cache (pin.ts).
export function markPinChangeLost(): void {
  try {
    localStorage.setItem(PIN_CHANGE_LOST_KEY, '1');
  } catch {
    /* the message is lost with it, the PIN is not */
  }
}

/** Whether a PIN change made here lost to another device's since the PIN tab
 *  last said so; reading it clears it. */
export function takePinChangeLost(): boolean {
  try {
    const lost = localStorage.getItem(PIN_CHANGE_LOST_KEY) === '1';
    localStorage.removeItem(PIN_CHANGE_LOST_KEY);
    return lost;
  } catch {
    return false;
  }
}

// Credential-bucketed like the wrap keys biometric.ts writes, so a demo
// session's copy is swept with the rest of the `.demo` bucket.
const wrapSideKey = () => credentialKey('privacynotes.settings.pinWrap');
// The PIN group's base marker on an untrusted device: in the tab, with the
// wrap it describes, never on the disk.
const pinMarkerSideKey = () => credentialKey('privacynotes.settings.pinMarker');

function readWrapSideKey(): PinWrapFields | null {
  try {
    const raw = tabSecrets.getItem(wrapSideKey());
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<PinWrapFields>;
    return {
      pinSalt: typeof p.pinSalt === 'string' ? p.pinSalt : null,
      pinHash: typeof p.pinHash === 'string' ? p.pinHash : null,
      pinIterations: typeof p.pinIterations === 'number' ? p.pinIterations : null,
      pinWrapSalt: typeof p.pinWrapSalt === 'string' ? p.pinWrapSalt : null,
      pinWrapIV: typeof p.pinWrapIV === 'string' ? p.pinWrapIV : null,
      pinWrapCiphertext: typeof p.pinWrapCiphertext === 'string' ? p.pinWrapCiphertext : null,
      pinWrapIterations: typeof p.pinWrapIterations === 'number' ? p.pinWrapIterations : null,
    };
  } catch {
    return null;
  }
}

/**
 * The untrusted view of a parsed envelope. An envelope that still carries a
 * wrap was written before the cache withheld it: keep the values and rewrite
 * it once, so the ciphertext leaves the disk on the first read. Otherwise the
 * side key says what this tab knows, present or known absent, and no side
 * key means unknown.
 *
 * An envelope can also predate the withheld PIN hash, with the wrap already
 * nulled beside it and a side key that holds the wrap only. Its hash is the
 * account's as this device last knew it, so it fills in what the side key
 * lacks, and the rewrite takes it off the disk. The wrap stays as the side
 * key says: present, known absent, or unknown.
 */
function untrustedView(cache: LocalCache): LocalCache {
  if (hasPinWrap(cache.settings)) {
    const known = { ...cache, wrapWithheld: false };
    writeLocal(known);
    return known;
  }
  const legacyHash = cache.settings.pinHash ? pickHash(cache.settings) : null;
  const side = readWrapSideKey();
  const marker = side ? readRaw(tabSecrets, pinMarkerSideKey()) : null;
  const syncedKeys = cache.syncedKeys && marker ? { ...cache.syncedKeys, [PIN_GROUP_KEY]: marker } : cache.syncedKeys;
  const view: LocalCache = side
    ? { ...cache, settings: { ...cache.settings, ...side, ...(side.pinHash ? {} : legacyHash) }, wrapWithheld: false, ...(syncedKeys ? { syncedKeys } : {}) }
    : { ...cache, settings: { ...cache.settings, ...NULL_WRAP }, wrapWithheld: withholdsWrap(false) };
  if (legacyHash) writeLocal(view);
  return view;
}

/**
 * Whether a tab with no side key withholds the PIN fields as unknown. The
 * demo never pulls a row that could fill them in, so there its nulls are
 * known absent: otherwise every save writes a new PIN hash as null and the
 * demo can never set a PIN.
 */
function withholdsWrap(trusted: boolean): boolean {
  return !trusted && !isDemoMode();
}

const EPOCH = '1970-01-01T00:00:00.000Z';
// The sealed part of this cache (settingsSeal.ts), which in the apps holds
// the PIN wrap: a credential save that did not land puts it back too.
const SEALED_SETTINGS_KEY = 'privacynotes.settings.sealed';

/** The base as an untrusted envelope keeps it: no marker of the PIN group. */
function withoutPinMarker(keys: Record<string, string>): Record<string, string> {
  const { [PIN_GROUP_KEY]: _pin, ...rest } = keys;
  return rest;
}

/** The per-key base: the readable envelope's, and the sealed settings' own,
 *  which a split envelope keeps only in the sealed part. */
function readSyncedKeys(raw: unknown, sealedBase?: Record<string, string>): { syncedKeys?: Record<string, string> } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'string') out[k] = v;
  return { syncedKeys: sealedBase ? { ...out, ...sealedBase } : out };
}

export function readLocal(): LocalCache {
  const trusted = isTrustedDevice();
  try {
    const raw = localStorage.getItem(localKey());
    if (!raw) {
      // A fresh cache holds no earlier epoch's data; tag it with the current
      // epoch so saves made before the first pull (e.g. extension pairing on
      // an epoch >= 2 account) are not mistaken for an old-epoch adoption.
      return { settings: defaultSettings(), updatedAt: EPOCH, dirty: false, everPulled: false, wrapWithheld: withholdsWrap(trusted), syncedRev: 0, ...epochField(currentKeyEpoch()) };
    }
    const parsed = JSON.parse(raw) as Partial<LocalCache>;
    const opened = openSealedPart(parsed);
    const hydrated = hydrate(opened.settings);
    const settings = opened.locked
      ? withPlaceholders(hydrated)
      : opened.absorbed
        ? { ...hydrated, settingsRev: hydrated.settingsRev + 1 }
        : hydrated;
    const everPulled = everPulledOf(opened.everPulled, parsed.dirty);
    const cache: LocalCache = {
      settings,
      updatedAt: opened.absorbed ? new Date().toISOString() : typeof opened.updatedAt === 'string' ? opened.updatedAt : EPOCH,
      dirty: parsed.dirty === true || opened.absorbed,
      // Legacy caches (no field): a CLEAN one belongs to a device whose
      // last pass completed, so it has pulled; a DIRTY one is ambiguous -
      // it can be a healthy device with a pending offline edit, or a
      // pre-fix fresh sign-in whose default blob never pushed (the wipe,
      // one pass from completing). Treat dirty-legacy as never-pulled:
      // the worst case for the healthy device is one server-base merge
      // that reverts its pending scalar edit, while the worst case of
      // the opposite guess is the full account wipe. One completed pass
      // writes the field explicitly and retires this heuristic.
      everPulled,
      ...(opened.deviceSettingsOwned && !everPulled ? { deviceSettingsOwned: true } : {}),
      wrapWithheld: false,
      // An envelope without the field predates it (a trusted one wrote none
      // at first). A clean one holds what it last synced, so its own
      // counter is the synced one. A dirty one also counts its unsent saves,
      // and read as synced that counter made every newer row look like a
      // rollback: the push then skipped the merge and put back what other
      // devices changed. No counter is known there, so none is refused.
      syncedRev:
        typeof parsed.syncedRev === 'number' && Number.isFinite(parsed.syncedRev) && parsed.syncedRev >= 0
          ? Math.floor(parsed.syncedRev)
          : parsed.dirty === true ? 0 : hydrated.settingsRev,
      ...(readSyncedKeys(parsed.syncedKeys, opened.base)),
      ...(opened.locked ? { sealedLocked: true } : {}),
      ...(opened.wrapUnknown ? { wrapUnknown: true } : {}),
      ...epochField(parsed.keyEpoch),
      ...(readSplitCacheMeta(parsed, opened.absorbed)),
    };
    const view = viewFor(cache, parsed, trusted);
    // A cache that still holds the sealed settings in the clear, or that
    // took the sealed part back in, goes to the disk split on this read.
    if (opened.rewrite && localDataKeyCopy() !== null && mayWriteUnstamped()) writeLocal(view);
    return view;
  } catch {
    return { settings: defaultSettings(), updatedAt: EPOCH, dirty: false, everPulled: false, wrapWithheld: withholdsWrap(trusted), syncedRev: 0, ...epochField(currentKeyEpoch()) };
  }
}

function everPulledOf(value: unknown, dirty: unknown): boolean {
  return value === undefined ? dirty !== true : value === true;
}

/** The parsed envelope as this tab may see it: the PIN fields an untrusted
 *  device withholds, and the nulls a trusted reader must not believe. */
function viewFor(cache: LocalCache, parsed: Partial<LocalCache>, trusted: boolean): LocalCache {
  if (!trusted) return untrustedView(cache);
  // A trusted reader of an envelope an untrusted session wrote: the four
  // nulls are that session's withholding, not the account's state, and
  // the side key it kept them in belongs to a tab that is gone. Unknown,
  // until a pass reads the row and writes the trusted shape back.
  if (parsed.wrapWithheld === true) {
    return { ...cache, settings: { ...cache.settings, ...NULL_WRAP }, wrapWithheld: true };
  }
  return cache;
}

function readSplitMeta(raw: unknown): SplitMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Partial<SplitMeta>;
  if ((m.v !== 1 && m.v !== 2 && m.v !== 3) || typeof m.updatedAt !== 'string' || typeof m.everPulled !== 'boolean') return null;
  return { v: m.v, updatedAt: m.updatedAt, everPulled: m.everPulled };
}

/**
 * Join the readable envelope and the sealed part. Four cases:
 * - A split envelope and a sealed part that opens: one cache.
 * - A split envelope and no key: the readable part, the sealed one locked.
 * - A split envelope and a sealed part that is gone or does not open: the
 *   readable part as a device that never pulled, so the next pass takes the
 *   server copy. Only an unsynced sealed change is lost, and only here.
 * - A readable envelope: from before the split, or written since by an older
 *   bundle on this device (a downgrade, an old tab). A sealed part beside it
 *   merges in as a second device would, so a change that waited in it
 *   survives the older bundle.
 */
function openSealedPart(parsed: Partial<LocalCache> & { split?: unknown }): OpenedEnvelope {
  const split = readSplitMeta(parsed.split);
  const ownedOnDisk = parsed.deviceSettingsOwned === true;
  const plain: OpenedEnvelope = {
    settings: parsed.settings,
    updatedAt: parsed.updatedAt,
    everPulled: parsed.everPulled,
    locked: false,
    absorbed: false,
    rewrite: false,
    ...(ownedOnDisk ? { deviceSettingsOwned: true } : {}),
  };
  if (!split && !settingsSealOn()) return plain;
  const sealed = readSealedSettings();
  if (split) {
    const meta = { updatedAt: split.updatedAt, everPulled: split.everPulled };
    // Version 3 keeps the PIN wrap in the sealed part only (settingsSeal.ts).
    const wrapUnknown = split.v === 3 && (sealed.state !== 'open' || !('pinWrapCiphertext' in sealed.fields));
    if (sealed.state === 'open') {
      return { ...plain, ...meta, settings: { ...(parsed.settings as object), ...sealed.fields }, base: sealed.base, rewrite: split.v !== splitVersionHere(), wrapUnknown };
    }
    if (sealed.state === 'locked') return { ...plain, ...meta, locked: true, wrapUnknown };
    if (!settingsState.sealedUnreadableLogged) {
      settingsState.sealedUnreadableLogged = true;
      logAuthEvent('settings:sealed-unreadable', { state: sealed.state });
    }
    // The sealed part is gone/unreadable so sealed lists must re-pull from the
    // server (`everPulled: false`), but DEVICE_SETTINGS live in the readable
    // envelope and survived intact. Remember ownership when this device had
    // already pulled (or already owned them) so the recovery pull never resets
    // appLockEnabled to the server row's copy (GitHub #1186).
    const deviceSettingsOwned = split.everPulled || ownedOnDisk;
    return {
      ...plain,
      updatedAt: EPOCH,
      everPulled: false,
      rewrite: true,
      wrapUnknown,
      ...(deviceSettingsOwned ? { deviceSettingsOwned: true } : {}),
    };
  }
  if (sealed.state === 'locked') return plain;
  if (sealed.state !== 'open') return { ...plain, rewrite: true };
  const plainPulled = everPulledOf(parsed.everPulled, parsed.dirty);
  // A sealed part with nothing unsynced holds only what the server has, and
  // the older bundle has read the server since: its copy stands whole, so a
  // removal made there (a favorite, a template) is not undone by a union.
  if (!sealed.dirty && plainPulled) return { ...plain, rewrite: true };
  const settings = absorbSealedPart(parsed.settings, sealed.fields, sealed.base, sealed.dirty, plainPulled);
  const absorbed = canonicalJson(pickSealed(hydrate(settings))) !== canonicalJson(pickSealed(hydrate(parsed.settings)));
  return { ...plain, settings, absorbed, rewrite: true };
}

/**
 * The readable cache an older bundle wrote, and the sealed part this bundle
 * left beside it: two copies of one device, merged as two devices merge, so
 * neither side's folder, template or pick is dropped. A plain sealed setting
 * this bundle changed and never pushed stands: its value differs from the
 * base sealed with it, or, with no base for it, the sealed part held an
 * unpushed change. Any other follows the older bundle once it has read the
 * server row; before that the older bundle holds the defaults it hydrated,
 * and the sealed part's stand.
 */
function absorbSealedPart(
  plainRaw: unknown,
  sealedFields: Record<string, unknown>,
  sealedBase: Record<string, string>,
  sealedDirty: boolean,
  plainPulled: boolean,
): UserSettings {
  const plain = hydrate(plainRaw);
  const sealed = hydrate({ ...(plainRaw as object), ...sealedFields });
  const merged = plainPulled ? mergeSettings(sealed, plain) : mergeSettings(plain, sealed);
  const out = { ...plain, ...pickSealed(merged) } as Record<string, unknown>;
  const sealedRec = sealed as unknown as Record<string, unknown>;
  for (const k of Object.keys(sealedFields)) {
    if (OWN_RULE_KEYS.has(k)) continue;
    const was = sealedBase[k];
    if (was === undefined ? sealedDirty : fingerprint(sealedRec[k]) !== was) out[k] = sealedRec[k];
  }
  if (plainPulled && 'trackerSettings' in sealedFields) {
    out.trackerSettings = mergeTrackerPrefs(
      sealed.trackerSettings,
      out.trackerSettings as TrackerSettings,
      plain.trackerSettings,
      sealedBase,
      sealedDirty,
    );
  }
  return out as unknown as UserSettings;
}

/**
 * Whether a save landed after `seen` was read. A pass that waited on the
 * network must not write over it. Both fields, because every save steps the
 * counter, and two saves in one millisecond carry the same stamp.
 */
export function savedSince(seen: LocalCache): boolean {
  const now = readLocal();
  return now.updatedAt !== seen.updatedAt || now.settings.settingsRev !== seen.settings.settingsRev;
}

export function writeLocal(cache: LocalCache): boolean {
  // The stored session follows the lock from the same place (sessionSeal.ts),
  // in a microtask, once the writes below have landed.
  queueMicrotask(settleStoredSession);
  const { wrapWithheld, syncedRev, sealedLocked: _locked, wrapUnknown: _unknown, deviceSettingsOwned, ...stored } = cache;
  const ownedField = deviceSettingsOwned && !cache.everPulled ? { deviceSettingsOwned: true as const } : {};
  const trusted = isTrustedDevice();
  // In the apps the PIN wrap is a sealed setting (settingsSeal.ts), so the
  // sealed part of a write that withholds it (an untrusted device) carries
  // it as null too: no wrap lands in the sealed part of a device that must
  // hold none. A kept cache after a forced sign-out is written with no local
  // key, so its sealed part stays as it was: the wrap in it opens only with
  // the phrase, and every reader takes the cache as withheld.
  const toDisk = trusted && !wrapWithheld ? diskShape(cache) : diskShape({ ...cache, settings: { ...cache.settings, ...NULL_WRAP } }, false);
  if (!toDisk) return false;
  // A trusted device that knows its wrap writes the shape it always had,
  // plus the synced counter: without it the next read takes the counter of
  // the unsent saves for the synced one (readLocal). Every other write
  // carries the four fields as null plus a marker saying so, because the
  // trust flag can change under the same envelope: a sign-in that ticks
  // "trust this device" after an untrusted session must not read that
  // session's nulls as the account having no wrap. The marker outlives the
  // flag; a pass that reads the row clears it.
  if (trusted && !wrapWithheld) {
    try {
      localStorage.setItem(localKey(), JSON.stringify(toDisk({ ...stored, ...ownedField, syncedRev })));
    } catch {
      return false;
    }
    return true;
  }
  try {
    localStorage.setItem(
      localKey(),
      JSON.stringify(toDisk({
        ...stored,
        ...ownedField,
        settings: { ...stored.settings, ...NULL_WRAP },
        ...(stored.syncedKeys ? { syncedKeys: withoutPinMarker(stored.syncedKeys) } : {}),
        syncedRev,
        wrapWithheld: true,
      })),
    );
  } catch {
    return false;
  }
  // The side key belongs to an untrusted tab that knows the wrap. An absent
  // side key is the record that the fields are unknown here, and writing
  // four nulls over it would turn "not read yet" into "removed".
  if (trusted || wrapWithheld) return true;
  try {
    tabSecrets.setItem(wrapSideKey(), JSON.stringify(pickWrap(cache.settings)));
    const marker = cache.syncedKeys?.[PIN_GROUP_KEY];
    if (marker) tabSecrets.setItem(pinMarkerSideKey(), marker);
    else tabSecrets.removeItem(pinMarkerSideKey());
  } catch {
    // A dropped side key reads as unknown on the next read, which is the
    // safe side: the device then sends nothing for these fields until a
    // pass has read them from the server.
  }
  return true;
}

/**
 * How an envelope goes to the disk: whole, or split, with the sealed settings
 * sealed first beside it and the fence for older bundles on the envelope
 * (SplitMeta). Whole when the seal is off, and when no key is registered for
 * a cache read in the clear: a sealed part already there stays as it is, and
 * the next read with a key merges it back. A locked cache never seals: its
 * sealed settings are placeholders, so the sealed part on the disk stands.
 */
function diskShape(cache: LocalCache, holdsWrap = true): null | (<T extends { settings: UserSettings; updatedAt: string; everPulled: boolean }>(env: T) => T) {
  if (!settingsSealOn()) return (env) => env;
  if (!cache.sealedLocked && !writeSealedSettings(cache.settings, cache.syncedKeys, cache.dirty, cache.wrapUnknown === true)) {
    // A failed seal must not turn a split cache into a plaintext write.
    const key = localDataKeyCopy();
    if (!key) return (env) => env;
    key.fill(0);
    return null;
  }
  // A write from a locked read keeps the sealed part as it is, so it keeps
  // what the readable part held beside it too: a version 2 envelope's
  // readable PIN wrap, and its version, which says where the wrap is. A
  // version 3 stamp beside a sealed part that never held the wrap would read
  // it as removed.
  // Only for a write that holds the wrap at all: a withheld write carries it
  // as null.
  const kept = cache.sealedLocked && holdsWrap ? readableWrapOnDisk() : null;
  return (env) => ({
    ...env,
    settings: kept ? { ...stripSealed(env.settings), ...kept.wrap } : stripSealed(env.settings),
    ...('syncedKeys' in env && env.syncedKeys ? { syncedKeys: readableBase(env.syncedKeys as Record<string, string>) } : {}),
    updatedAt: EPOCH,
    everPulled: false,
    split: { v: kept?.v ?? splitVersionHere(), updatedAt: env.updatedAt, everPulled: env.everPulled } satisfies SplitMeta,
  });
}

/** The PIN wrap fields the readable envelope on the disk holds, and its split
 *  version, for a write from a locked read (diskShape). */
function readableWrapOnDisk(): { wrap: Partial<UserSettings>; v: SplitMeta['v'] | null } {
  try {
    const parsed = JSON.parse(localStorage.getItem(localKey()) ?? 'null') as { settings?: Record<string, unknown>; split?: unknown } | null;
    const s = parsed?.settings ?? {};
    const wrap: Record<string, unknown> = {};
    for (const k of ['pinWrapSalt', 'pinWrapIV', 'pinWrapCiphertext', 'pinWrapIterations']) if (k in s) wrap[k] = s[k];
    return { wrap: wrap as Partial<UserSettings>, v: readSplitMeta(parsed?.split)?.v ?? null };
  } catch {
    return { wrap: {}, v: null };
  }
}

/**
 * Load the locally-cached settings. Returns defaults if nothing is
 * cached. Does NOT hit the network - use `syncUserSettings` for that.
 */
export function loadLocalSettings(): UserSettings {
  return readLocal().settings;
}

/** A null nonce means no settings row. Undefined withholds permission to purge. */
export function trashPolicyNonce(days?: number): string | null | undefined {
  const current = readLocal();
  const accepted = settingsState.lastSyncedSettings;
  const localDays = current.settings.autoDeleteTrashDays;
  if (settingsState.trashPolicyPending || current.sealedLocked || !localDays ||
      (days !== undefined && days !== localDays) || (accepted && accepted.trashDays !== localDays)) return undefined;
  return accepted?.nonce ?? null;
}

/**
 * Whether a settings write may land. A sign-out clears this cache, and a
 * write after it would put the account's settings back on a signed-out
 * device, PIN wrap included when the caller hands over a whole object it
 * read before. So the writers ask, not the paths that reach them: a caller
 * with the stamp of a sign-in that is not live yet is refused after a
 * sign-out since that stamp, and any other caller needs a live sign-in or a
 * tab that has seen no sign-out (liveSignIn.ts). The demo keeps its own
 * bucket and its own sign-out, so it is never refused.
 */
function settingsWriteAllowed(since?: SignInStamp): boolean {
  if (isDemoMode()) return true;
  return since ? !signedOutSince(since) : mayWriteUnstamped();
}

/**
 * Write a new settings blob locally and mark it dirty. The caller
 * should then schedule a sync (debounced in practice). Returns the
 * updated settings so the caller can use them as the next React
 * state value. A write after a sign-out (settingsWriteAllowed) writes
 * nothing and returns `next` as it came.
 */
export function saveLocalSettings(next: UserSettings, since?: SignInStamp): UserSettings {
  return persistSettings(next, since);
}

function persistSettings(next: UserSettings, since?: SignInStamp, fallback?: UserSettings): UserSettings {
  if (!settingsWriteAllowed(since)) return fallback ?? next;
  // These fields are write-once-forward and must survive a stale save:
  // callers hand us whole settings objects out of React state, and that
  // state can predate a write another code path made in the meantime
  // (createNote bumps the counter outside React entirely). Roll-back
  // here would re-arm a spent milestone, so each merges rather than
  // overwrites - exactly the rules syncUserSettings applies remotely.
  const current = readLocal();
  const stored = current.settings;
  // Built from a read while the sealed part was locked: its sealed settings
  // are placeholders, never the person's, so the ones this device holds stand.
  if (fromLockedRead(next)) next = { ...next, ...pickSealed(stored) };
  if (stored.notesCreated > next.notesCreated) {
    next = { ...next, notesCreated: stored.notesCreated };
  }
  const writingDays = mergeWritingDays(next.writingDays, stored.writingDays);
  if (writingDays !== next.writingDays) next = { ...next, writingDays };
  if (stored.milestonesSeen.some((k) => !next.milestonesSeen.includes(k))) {
    next = {
      ...next,
      milestonesSeen: [...new Set([...stored.milestonesSeen, ...next.milestonesSeen])],
    };
  }
  const firstSeen = olderStamp(stored.firstSeenAt, next.firstSeenAt);
  if (firstSeen !== next.firstSeenAt) {
    next = { ...next, firstSeenAt: firstSeen };
  }
  const launchFirstSeen = olderStamp(stored.launchFirstSeenAt, next.launchFirstSeenAt);
  if (launchFirstSeen !== next.launchFirstSeenAt) {
    next = { ...next, launchFirstSeenAt: launchFirstSeen };
  }
  if (stored.ratingDone && !next.ratingDone) {
    next = { ...next, ratingDone: true };
  }
  if (stored.importPromptDismissed && !next.importPromptDismissed) {
    next = { ...next, importPromptDismissed: true };
  }
  if (stored.clipperHintDismissed && !next.clipperHintDismissed) {
    next = { ...next, clipperHintDismissed: true };
  }
  // The freshness counter is derived here rather than trusted from the caller,
  // which hands us whole settings objects out of React state that can predate
  // another write. It only ever moves up.
  next = { ...next, settingsRev: Math.max(stored.settingsRev, next.settingsRev) + 1 };
  const deviceChanged = DEVICE_SETTINGS.some((k) => next[k] !== stored[k]);
  const cache: LocalCache = {
    settings: next,
    updatedAt: new Date().toISOString(),
    dirty: true,
    everPulled: current.everPulled,
    ...(!current.everPulled && (current.deviceSettingsOwned || deviceChanged) ? { deviceSettingsOwned: true } : {}),
    // A save that carries a wrap can only have come from a tab that knows
    // it. One that leaves the fields alone leaves them as unknown as they
    // were, and clearPin's nulls over a known wrap are known absent, which
    // is what lets the removal travel.
    wrapWithheld: current.wrapWithheld && !hasPinWrap(next),
    // Keep `wrapUnknown` across saves until a sync pass reads the server row
    // or this save writes a wrap: dropping it writes `pinWrapCiphertext: null`
    // into the sealed part, flipping `isPinWrapWithheld()` false and letting
    // `syncPinWrap` delete this device's local PIN wrap (GitHub #1186).
    ...(current.wrapUnknown && !hasPinWrap(next) ? { wrapUnknown: true } : {}),
    syncedRev: current.syncedRev,
    // A save changes values, never the base they are measured against.
    ...(current.syncedKeys ? { syncedKeys: current.syncedKeys } : {}),
    ...(current.sealedLocked ? { sealedLocked: true } : {}),
    ...epochField(current.keyEpoch),
    ...(nextSplitCacheMeta(current, stored, next)),
  };
  // The sealed tree can land before the envelope runs out of room. A retry
  // must not create another folder beside a partially written first one.
  let prior: string | null | undefined;
  if (fallback && settingsSealOn()) {
    try {
      prior = localStorage.getItem(SEALED_SETTINGS_KEY);
    } catch {
      return fallback;
    }
  }
  const saved = writeLocal(cache);
  if (!saved) {
    if (prior !== undefined && settingsWriteAllowed(since)) putRaw(localStorage, SEALED_SETTINGS_KEY, prior);
    settingsState.trashPolicyPending = true;
    settingsState.lastSyncedSettings = null;
  }
  // Asked again once written: another tab's sign-out can fall between the
  // check and the write, and its own clear at the end takes this one too.
  if (!settingsWriteAllowed(since)) {
    clearLocalSettings();
    return fallback ?? next;
  }
  return saved ? next : fallback ?? next;
}

/**
 * Apply a change to the settings the cache holds right now, then save.
 *
 * Every settings write from the UI comes through here rather than through a
 * whole object taken out of React state. That copy can predate the first
 * pull: on a fresh device the state starts as defaults, the pull lands in
 * the cache first, and a change built from the defaults would put an empty
 * folder tree back over the account's real one, which the pulled cache then
 * pushes as its own. The cache is the freshest local truth, so the updater
 * runs against it and the caller's copy is never trusted for the fields it
 * did not change. The stale-pass guard in useSyncOrchestrator stays with the
 * caller.
 *
 * An updater that returns its input unchanged saves nothing: no dirty flag,
 * no counter step, no push.
 */
export function updateLocalSettings(
  updater: (prev: UserSettings) => UserSettings,
  since?: SignInStamp,
): UserSettings {
  const prev = readLocal().settings;
  const next = updater(prev);
  if (next === prev) return prev;
  // An id returned to a picker can immediately become a note's destination.
  const tree = next.folders !== prev.folders || next.spaceSlots !== prev.spaceSlots ||
    (next.itemStyles !== prev.itemStyles && prev.folders.some((f) => {
      const key = folderLookKey(f.id);
      return !f.parentId && next.itemStyles[key]?.space !== prev.itemStyles[key]?.space;
    }));
  if (tree && fromLockedRead(prev)) return prev;
  return persistSettings(next, since, tree ? prev : undefined);
}

/** Whether this device holds a settings change the server has not seen. */
export function hasUnpushedSettings(): boolean {
  return readLocal().dirty;
}

/**
 * Whether this device's settings cache has ever seen the server row
 * (see the everPulled field doc on LocalCache). useSyncOrchestrator
 * gates the one-time firstSeenAt stamp on it, so the stamp can never
 * be the write that arms a defaults-over-server push.
 */
export function hasSettingsPulled(): boolean {
  return readLocal().everPulled;
}

export function localSettingsCleanupMeta() {
  const cache = readLocal();
  return {
    settingsObjNonce: cache.settingsObjNonce,
    rowFloor: cache.everPulled || cache.syncedRowRev !== undefined || cache.settingsObjNonce ? syncedRowRevOf(cache) : 0,
  };
}

function clearSyncedSettingsCache(): void {
  settingsState.lastSyncedSettings = null;
  settingsState.pendingSettingsTick = null;
}
onLocalDataKeyCleared(clearSyncedSettingsCache);
onLocalDataKeyReplaced(clearSyncedSettingsCache);

/** Provide the latest validated sync_tick settings watermark for the immediately following syncUserSettings() call. */
export function setPendingSettingsTick(
  tick: { pubkey: string; nonce: string | null; keyEpoch: number | null } | null,
): void {
  settingsState.pendingSettingsTick = tick;
}

/** Clear any locally cached settings. Called on sign-out, and on a
 *  fresh demo session (where it clears only the demo bucket).
 *
 *  `keepUnsent`: a forced sign-out keeps a cache that holds a change the
 *  server has not seen (folders, trackers, lists exist nowhere else). It
 *  stays without the PIN fields: on a signed-out device the wrap is a copy
 *  of the phrase under a short secret, and the salt and hash beside it give
 *  that secret up to an offline search. They go in the shape an untrusted
 *  device writes (`wrapWithheld`), which every reader takes as unknown, never
 *  as removed, so the next pass takes them from the server row again. */
export function clearLocalSettings(keepUnsent = false): void {
  clearSyncedSettingsCache();
  const kept = keepUnsent ? readLocal() : null;
  if (kept?.dirty) {
    // When only PIN was dirty and PIN is stripped on forced sign-out, drop the
    // local cache instead of leaving a hollow dirty envelope that blocks S5.
    const pinOnlyDirty =
      (kept.dirtyRow !== undefined || kept.dirtyObj !== undefined) &&
      !kept.dirtyObj;
    if (!pinOnlyDirty) {
      // The synced counter readLocal gives: the recorded one, or none on a
      // dirty envelope that recorded none, so the next pass takes the fields
      // from the row it reads and an honest row never reads as a rollback.
      writeLocal({ ...kept, wrapWithheld: true, ...(clearPinDirtyMeta(kept)) });
      clearTabPinWrapCopy();
      return;
    }
  }
  try {
    localStorage.removeItem(localKey());
  } catch {
    /* ignore */
  }
  removeSealedSettings();
  clearTabPinWrapCopy();
}

/** The keys of the PIN wrap copy an untrusted tab keeps beside the cache, for
 *  the start purge of what an older version kept in sessionStorage. */
export function tabPinWrapKeys(): string[] {
  return [wrapSideKey(), pinMarkerSideKey()];
}

/** The PIN wrap an untrusted tab keeps beside the cache, in its own memory
 *  (tabSecrets), where a sign-out in another tab cannot reach it. */
export function clearTabPinWrapCopy(): void {
  try {
    tabSecrets.removeItem(wrapSideKey());
    tabSecrets.removeItem(pinMarkerSideKey());
  } catch {
    /* ignore */
  }
}

/**
 * True while this tab does not know the account's PIN wrap: the cache
 * withholds it on an untrusted device and no pass has read it yet. The
 * settings then carry four nulls that mean "not read", never "removed", and
 * syncPinWrap must not act on them.
 */
export function isPinWrapWithheld(): boolean {
  const cache = readLocal();
  // The wrap is a sealed setting: a locked sealed part holds placeholders
  // for it, which say nothing about the account's wrap.
  return cache.wrapWithheld || cache.wrapUnknown === true || cache.sealedLocked === true;
}

/** The key epoch of the server row the settings cache was last read from;
 *  1 for an account that never changed its phrase. */
export function settingsKeyEpoch(): number {
  return readLocal().keyEpoch ?? 1;
}

/**
 * Save a change of the account's secret through a security surface's own
 * settings save, and answer whether every credential field it changes landed.
 * That save swallows a refused write (writeLocal), and an untrusted device
 * keeps the wrap in a side key that can be refused on its own, so a surface
 * asks before it caches the hash, strips the phrase or says the change worked.
 * A save that did not land whole puts the cache back byte for byte, its dirty
 * flag and stamp included, so the hash and the wrap stay on the secret they
 * had and the undone change reaches no push, and the surface's copy follows.
 * `replacing` is the hash the surface proved the current secret
 * against: a cache that holds another one, a secret changed since by another
 * device or tab, saves nothing.
 */
export function saveCredential(
  next: UserSettings,
  base: UserSettings,
  onSettingsChange: (next: UserSettings, base: UserSettings) => void,
  replacing?: Pick<UserSettings, 'pinSalt' | 'pinHash'>,
): boolean {
  const before = readLocal().settings;
  if (replacing && (before.pinSalt !== replacing.pinSalt || before.pinHash !== replacing.pinHash)) return false;
  const changed = changedCredentials(base, next);
  const priorEnvelope = readRaw(localStorage, localKey());
  const priorSealed = readRaw(localStorage, SEALED_SETTINGS_KEY);
  const priorSide = readRaw(tabSecrets, wrapSideKey());
  const priorMarker = readRaw(tabSecrets, pinMarkerSideKey());
  onSettingsChange(next, base);
  const saved = readLocal().settings;
  if (changed.every((k) => saved[k] === next[k])) return true;
  // The surface's copy takes the cache's own values from before, not its
  // own, which can be older than a change another device made meanwhile.
  // That save marks the cache dirty with a fresh stamp, and a dirty cache
  // skips the pull and pushes, so the cache itself goes back to the exact
  // envelope and side key it had. A sign-out since leaves both to its wipe.
  onSettingsChange(before, next);
  if (settingsWriteAllowed()) {
    putRaw(localStorage, localKey(), priorEnvelope);
    putRaw(localStorage, SEALED_SETTINGS_KEY, priorSealed);
    putRaw(tabSecrets, wrapSideKey(), priorSide);
    putRaw(tabSecrets, pinMarkerSideKey(), priorMarker);
  }
  return false;
}

function readRaw(store: Storage, key: string): string | null {
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

function putRaw(store: Storage, key: string, value: string | null): void {
  try {
    if (value === null) store.removeItem(key);
    else store.setItem(key, value);
  } catch {
    /* the value it puts back is one this store already held */
  }
}

/**
 * Whether a settings row is under a key epoch this device holds no key for.
 * A row of a higher epoch is the sign that the account changed its phrase
 * (section 7), not a damaged row: no pass may log it as a decrypt failure,
 * refuse it as a rollback, or push this device's blob over it. The pass
 * that reads one stops before any write.
 */
export function rowEpochUnknown(row: { key_epoch?: number }): boolean {
  return ptrEpochUnknown(epochOf(row.key_epoch));
}

export function ptrEpochUnknown(epoch: number): boolean {
  if (holdsEpoch(epoch)) return false;
  noteAccountEpoch(epoch);
  // Above this device's own keys: the account changed its phrase after this
  // device took them. auth.tsx asks for the new one (phraseReplaced.ts).
  if (epoch > currentKeyEpoch()) reportPhraseReplaced('settings');
  if (!settingsState.epochUnknownLogged) {
    settingsState.epochUnknownLogged = true;
    logAuthEvent('settings:epoch-unknown', { epoch: Number.isFinite(epoch) ? epoch : null });
  }
  return true;
}
