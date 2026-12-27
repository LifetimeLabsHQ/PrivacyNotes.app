// Restore reads only from the user's storage and leaves sync off until sign-in.
// Only lists bound to this account and opened by the current phrase can
// choose versions. An old key may open a version only for its own epoch,
// so a replaced phrase cannot substitute a current note or settings object.
import {
  base64ToBytes,
  bytesToHex,
  checkNoteBind,
  decryptBlob,
  decryptJson,
  decryptNote,
  HEX32_KEY,
  deriveEncryptionKey,
  deriveLocalDataKey,
  deriveSigningKey,
  phraseToSeed,
  UUID_SHAPE,
  type DecryptedPayload,
} from '@notes/shared';
import { clearPanelCache } from './accountPanelCache';
import { unpackAttachment, type AttachmentMeta } from './attachmentStore';
import {
  clearAccountScopedUiState,
  clearCachedAccountFlags,
  discardStoredChange,
  clearPriorAccountChoices,
  clearReplacedAccount,
  hasLocalAccountState,
  hasPendingPhraseChange,
  PUBKEY_OWNER_KEY,
  readOwnerMirror,
} from './authStorage';
import { hasBiometricCredential, hasPinWrappedPhrase, hasStoredPhrase, removeBiometricCredential, removePinWrappedPhrase } from './biometric';
import { attachmentHeaderFits, openedImageBytes } from './blobBind';
import { db, type LocalNote } from './db';
import { extractImageIds } from './imageProcessing';
import { clearFaviconCache } from './faviconQueue';
import { signInStamp } from './liveSignIn';
import { beginLocalDataUse, LOCAL_DATA_LOCK, localDataLocks, markLeftoverWiped, retainLocalDataLock, waitForLocalDataLock } from './localDataLock';
import { clearLocalDataKey, registerLocalDataKey } from './localKey';
import { clearLocalOnlyFlagsSync, LOCAL_ONLY_OWNER_KEY, NEVER_SYNCED_OWNER_KEY, setLocalOnlyFlags } from './localOnly';
import { clearMassDeleteState } from './massDelete';
import { extractAttachmentIds } from './mediaRefs';
import { buildSyncBase, fieldsOfPayload } from './noteMerge';
import { clearLocalDatabase } from './notesRepo';
import { nonceHex, runBounded } from './ownStorageNotes';
import { clearRestoreRecord, readRestoreRecord, writeRestoreRecord } from './ownStorageRestoreState';
import { RestoreReadError, type RestoreStore } from './ownStorageRestoreStore';
import { mergeVersionLists, openVersionListWithKey, type VersionListPayload } from './ownStorageVersionList';
import { clearPinCache, hasPin } from './pin';
import { clearPhoneShareInbox } from './signOutFinish';
import { setSyncPaused } from './syncPause';
import { resetAppearance } from './theme';
import { clearLocalSettings, saveLocalSettings, settingsFromRestoredObject } from './userSettings';

/** What a recovery phrase gives a restore, with no call to anyone. */
export interface RestoreKeys {
  /** The account this phrase alone would name: its public key, 64 lowercase hex. The folder of an account that changed its phrase carries another id. */
  pubkey: string;
  /** The phrase's sync key: it opens the lists written since the phrase was set. */
  syncKey: Uint8Array;
  /** The phrase's key for this device's own copy. */
  localKey: Uint8Array;
}

/** The keys of a recovery phrase, as sign-in derives them. */
export async function restoreKeysOf(phrase: string): Promise<RestoreKeys> {
  const seed = phraseToSeed(phrase);
  const { publicKey } = await deriveSigningKey(seed);
  return { pubkey: bytesToHex(publicKey), syncKey: deriveEncryptionKey(seed), localKey: deriveLocalDataKey(seed) };
}

/** How many of a folder's newest lists the search tries with the phrase's key. */
export const SEARCH_LISTS = 3;
/** Reads of the storage in flight at once. */
const READS = 4;
/** How often one read is asked again when the storage does not answer. */
const TRIES = 3;
const WRITE_CHUNK = 200;
/** How long a restore waits for a wipe that runs in another tab, as a sign-in does (auth.tsx). */
const LOCK_WAIT_MS = 20_000;
/** An account's folder name: its public key, 64 lowercase hex. */
const ACCOUNT = HEX32_KEY;
/**
 * Set before a restore's first write and taken away once its vault has opened
 * (`restoreOpened`), or when it took back what it wrote. Its value is the
 * restore's random token, which the database holds too
 * (ownStorageRestoreState.ts): while both are there and match, everything
 * local was written by a restore that has not ended.
 */
export const RESTORE_UNFINISHED_KEY = 'privacynotes.restoreUnfinished';

/** Why a restore did not build a vault. `code` is the storage's or the app's short code when there is one. */
export class RestoreError extends Error {
  constructor(
    readonly reason: 'not-empty' | 'no-list' | 'stopped' | 'storage' | 'refused' | 'device',
    readonly code?: string,
  ) {
    super(code ? `${reason}: ${code}` : reason);
    this.name = 'RestoreError';
  }
}

export type FoundAccount =
  | { account: string }
  /**
   * No folder holds a list this phrase opens. `folders`: how many account
   * folders were tried. `noFolder`: the storage holds no folder for the typed
   * Account ID at all.
   */
  | { account: null; folders: number; noFolder?: true };

export interface RestoreProgress {
  phase: 'lists' | 'notes' | 'files';
  done: number;
  total: number;
}

export interface RestoreResult {
  /** Notes written to this device. */
  notes: number;
  /** Pictures and files of those notes now in this device's caches. */
  files: number;
  /** Whether the settings object was opened and taken. */
  settings: boolean;
  /** Note versions a list names and the storage does not hold. */
  missing: number;
  /** Note versions that did not open, or are bound to another note. */
  unopened: number;
  /** Pictures and files the notes name that the storage does not hold, that did not open, or that are over the app's read cap. */
  filesMissing: number;
  /**
   * The account changed its phrase at some time: a list hands on an older key, or the folder is not the phrase's
   * own. A device that has not synced since the change may hold notes no list of this phrase names.
   */
  phraseChanged: boolean;
}

/**
 * A secret the storage refuses, a session the app no longer holds, or an object over the app's read cap
 * (`too-large`, `MAX_OBJECT_BYTES` in send.rs): asking again changes nothing.
 */
function final(err: RestoreReadError): boolean {
  return err.code === 'SignatureDoesNotMatch' || err.code === 'InvalidAccessKeyId' || err.code === 'AccessDenied'
    || err.status === 401 || err.status === 403
    || ['no-session', 'time-up', 'no-folder', 'bad-account', 'bad-name', 'wrong-kind', 'bad-request', 'bad-answer', 'refused-address', 'certificate', 'too-large'].includes(err.code);
}

/** One read, asked again when the storage did not answer; a failure that stays ends the restore. */
async function read<T>(ask: () => Promise<T>, stopped?: () => boolean): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      if (stopped?.()) throw new RestoreError('stopped');
      const result = await ask();
      if (stopped?.()) throw new RestoreError('stopped');
      return result;
    } catch (err) {
      if (stopped?.()) throw new RestoreError('stopped');
      if (!(err instanceof RestoreReadError)) throw err;
      if (final(err)) throw new RestoreError(err.status === 401 || err.code === 'SignatureDoesNotMatch' ? 'refused' : 'storage', err.code);
      if (attempt >= TRIES) throw new RestoreError('storage', err.code);
    }
  }
}

function sameKey(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * Whether one of `account`'s newest lists opens with `key`: at most `limit`
 * are fetched. `no-folder`: the storage holds no folder of that account.
 */
async function someListOpens(store: RestoreStore, account: string, key: Uint8Array, limit: number, stopped: () => boolean): Promise<boolean | 'no-folder'> {
  if (stopped()) throw new RestoreError('stopped');
  let lists: Awaited<ReturnType<RestoreStore['listLists']>>;
  try {
    lists = await read(() => store.listLists(account, stopped), stopped);
  } catch (err) {
    if (err instanceof RestoreError && err.code === 'no-folder') return 'no-folder';
    throw err;
  }
  for (const entry of lists.slice(0, limit)) {
    if (stopped()) throw new RestoreError('stopped');
    const bytes = await read(() => store.getList(account, entry.nonce), stopped);
    if (!bytes) continue;
    try {
      openVersionListWithKey(bytes, entry.nonce, account, key);
      return true;
    } catch {
      /* not this phrase's, or not this folder's */
    }
  }
  return false;
}

/**
 * The account folder a phrase restores from (D4). Changes nothing anywhere.
 * A typed Account ID is the only folder tried; otherwise the phrase's own
 * account first, then the storage's top level.
 */
export async function findRestoreAccount(store: RestoreStore, keys: RestoreKeys, typedAccount?: string, stopped = () => false): Promise<FoundAccount> {
  const typed = typedAccount?.trim().toLowerCase();
  if (typed) {
    if (!ACCOUNT.test(typed)) return { account: null, folders: 0 };
    const opens = await someListOpens(store, typed, keys.syncKey, Number.POSITIVE_INFINITY, stopped);
    if (opens === 'no-folder') return { account: null, folders: 0, noFolder: true };
    return opens ? { account: typed } : { account: null, folders: 1 };
  }
  // A folder that is not there is only a folder with no list of this phrase: the search goes on.
  if ((await someListOpens(store, keys.pubkey, keys.syncKey, Number.POSITIVE_INFINITY, stopped)) === true) return { account: keys.pubkey };
  // The folder keeps the first phrase's key through a phrase change (S6): look at each folder there is.
  if (stopped()) throw new RestoreError('stopped');
  const others = (await read(() => store.listAccounts(stopped), stopped)).filter((account) => account !== keys.pubkey);
  for (const account of others) {
    if ((await someListOpens(store, account, keys.syncKey, SEARCH_LISTS, stopped)) === true) return { account };
  }
  return { account: null, folders: others.length + 1 };
}

/** The keys a restore opens with: the phrase's, and each earlier epoch's as the opened lists hand them on. */
interface KeyPool {
  current: Uint8Array;
  ring: Map<number, Uint8Array>;
}

/**
 * The keys to try for a record. One whose list entry names an epoch opens with
 * that epoch's key alone: the key the lists hand on for an earlier epoch, the
 * phrase's own for every other. So the key of a replaced phrase opens nothing
 * a list names at the current epoch, whatever bytes lie under its name, as in
 * the app itself (keyRing.ts). A record that names no epoch (a file) is tried
 * with the phrase's key, then each handed-on key, the newest first.
 */
function keysFor(pool: KeyPool, epoch: number | undefined): Uint8Array[] {
  if (epoch !== undefined) return [pool.ring.get(epoch) ?? pool.current];
  const out: Uint8Array[] = [pool.current];
  for (const [, key] of [...pool.ring].sort((a, b) => b[0] - a[0])) if (!out.some((k) => sameKey(k, key))) out.push(key);
  return out;
}

/** A file in the chunked format (format 2, chunkedBlob.ts), opened whole with the checks the app's ranged reader makes; null when it is none or does not open. */
async function openFormat2(sealed: Uint8Array, uuid: string, keys: Uint8Array[]): Promise<Uint8Array | null> {
  const { CHUNKED_TRAILER_BYTES, openChunkedBlob, tryParseChunkedTrailer } = await import('@notes/shared/chunked-blob');
  if (!tryParseChunkedTrailer(sealed.subarray(Math.max(0, sealed.length - CHUNKED_TRAILER_BYTES)), sealed.length)) return null;
  return openWith(keys, (key) => openChunkedBlob(sealed, key, uuid));
}

function openWith<T>(keys: Uint8Array[], open: (key: Uint8Array) => T): T | null {
  for (const key of keys) {
    try {
      return open(key);
    } catch {
      /* the next key */
    }
  }
  return null;
}

/**
 * Every list of the folder that opens with the phrase's own key (D5), and the
 * keys those lists hand on. A list that opens only with a handed-on key is
 * left out: its writer may hold a phrase the account replaced.
 */
async function openLists(
  store: RestoreStore,
  account: string,
  keys: RestoreKeys,
  onProgress: (p: RestoreProgress) => void,
  stopped: () => boolean,
): Promise<{ lists: VersionListPayload[]; pool: KeyPool }> {
  const entries = await read(() => store.listLists(account, stopped), stopped);
  const lists: VersionListPayload[] = [];
  let fetched = 0;
  await runBounded(entries, READS, async (entry) => {
    if (stopped()) throw new RestoreError('stopped');
    const bytes = await read(() => store.getList(account, entry.nonce), stopped);
    if (bytes) {
      const payload = openWith([keys.syncKey], (key) => openVersionListWithKey(bytes, entry.nonce, account, key));
      if (payload) lists.push(payload);
    }
    onProgress({ phase: 'lists', done: ++fetched, total: entries.length });
  });
  // The newest list's word on an epoch's key stands.
  lists.sort((a, b) => (a.writtenAt < b.writtenAt ? 1 : a.writtenAt > b.writtenAt ? -1 : 0));
  const pool: KeyPool = { current: keys.syncKey, ring: new Map() };
  for (const payload of lists) {
    for (const entry of payload.keyRing) {
      if (pool.ring.has(entry.epoch)) continue;
      try {
        const key = base64ToBytes(entry.syncKeyB64);
        if (key.length === 32) pool.ring.set(entry.epoch, key);
      } catch {
        /* not a key */
      }
    }
  }
  return { lists, pool };
}

/** A note version as a pull would write it: clean, and known to match the version its entry names. */
function rowOf(id: string, nonce: string, changedAt: string, payload: DecryptedPayload): LocalNote | null {
  const bound = payload.bind !== null && typeof payload.bind === 'object' ? (payload.bind as { at?: unknown }).at : undefined;
  const stamp = typeof bound === 'string' ? bound : undefined;
  // The id and the table are held to the entry; the stamp is the payload's own, since no row is read here.
  if (checkNoteBind(payload.bind, { id, kind: 'note', updatedAt: stamp }, changedAt) === 'moved') return null;
  // The storage holds no creation date: the version's own stamp stands in for it.
  const updatedAt = stamp ?? payload.editedAt ?? changedAt;
  const fields = fieldsOfPayload(payload, false);
  return {
    id,
    title: payload.title,
    body: payload.body,
    tags: payload.tags,
    createdAt: updatedAt,
    updatedAt,
    dirty: 0,
    deleted: 0,
    trashed: payload.trashed ? 1 : 0,
    starred: payload.starred ? 1 : 0,
    locked: payload.locked ? 1 : 0,
    pinProtected: payload.pinProtected ? 1 : 0,
    type: payload.type ?? 'note',
    trackers: payload.trackers,
    folderId: payload.folderId ?? null,
    archived: fields.archived ? 1 : 0,
    ...(payload.archived === undefined && !fields.archived ? { archivedUnknown: 1 as const } : {}),
    ...(payload.editedAt ? { editedAt: payload.editedAt } : {}),
    syncedNonce: nonce,
    syncBase: buildSyncBase(fields, nonce, updatedAt),
  };
}

/** What a restore wrote so far, so one that does not end takes it back. */
interface Written {
  notes: string[];
  images: string[];
  attachments: string[];
  /** The mark is set, with `token`. */
  began: boolean;
  /** The device was wiped for this restore and the database holds its record: from here its rows are the restore's. */
  recorded: boolean;
  token: string;
}

/** A way back into a vault on this device: a PIN, a phrase under the PIN, or a kept phrase. A restore's own device has none until its vault opens. */
function wayBackIn(): boolean {
  return hasPin() || hasPinWrappedPhrase() || hasStoredPhrase() || hasPendingPhraseChange() || hasBiometricCredential();
}

/** The account the device says it holds: its owner marker, or the marker's mirror in the database. */
async function deviceOwner(): Promise<string | null> {
  let owner: string | null = null;
  try {
    owner = localStorage.getItem(PUBKEY_OWNER_KEY);
  } catch {
    /* the mirror answers */
  }
  return owner ?? (await readOwnerMirror());
}

/**
 * Whether the device is still as the restore of `token` left it after its
 * wipe: its mark and its record in place, nobody's owner marker or mirror,
 * and no way back in. Without Web Locks, another tab can sign in. Its wipe
 * takes the record, and it writes the owner marker and keeps its phrase.
 */
async function stillOurs(token: string): Promise<boolean> {
  if (markToken() !== token || wayBackIn()) return false;
  try {
    return (await readRestoreRecord()) === token && !(await db.kv.get('ownerPubkey')) &&
      markToken() === token && !wayBackIn() && !localStorage.getItem(PUBKEY_OWNER_KEY);
  } catch {
    return false;
  }
}

/**
 * Take back what the restore wrote, by id. Answers true when someone took the
 * device meanwhile: then nothing is deleted and nothing written, since the
 * rows under those ids may be theirs by now.
 */
async function takeBack(written: Written): Promise<boolean> {
  if (!written.began) return false;
  if (!written.recorded) {
    // It ended inside its wipe: nothing of it is in the database yet.
    if (markToken() === written.token) unmark();
    return false;
  }
  if (!(await stillOurs(written.token))) {
    clearLocalDataKey();
    // Someone took the device: its rows stay, and so must nothing of the restore that would let the next start
    // take them for the restore's own (a matching mark and record).
    if (markToken() === written.token) {
      try {
        if ((await readRestoreRecord()) === written.token) await clearRestoreRecord();
      } catch {
        /* a record that does not read is no match: the next start removes the mark alone */
      }
      unmark();
    }
    return true;
  }
  try {
    await db.transaction('rw', [db.kv, db.notes, db.imageCache, db.attachmentCache], async () => {
      if (!(await stillOurs(written.token))) throw new RestoreError('device', 'changed');
      await db.notes.bulkDelete(written.notes);
      await db.imageCache.bulkDelete(written.images);
      await db.attachmentCache.bulkDelete(written.attachments);
      await clearRestoreRecord();
    });
  } catch {
    /* what stays is taken by the start screen's own check (clearUnfinishedRestore) */
    return false;
  } finally {
    clearLocalDataKey();
  }
  unmark();
  return false;
}

// Pending shares from another account must stay out of the restored vault.
// Sign-out already forgets the pinned storage. Calling native remove here
// would end the session this restore still needs.
async function wipeDevice(other: boolean, inbox: 'must' | 'try', expected: { owner: string | null; token: string }): Promise<boolean> {
  const inboxClean = await clearPhoneShareInbox('device').catch(() => false);
  if (!inboxClean && inbox === 'must') return false;
  if (inbox === 'must' && (await hasLocalAccountState() || await deviceOwner() !== expected.owner || markToken() !== expected.token)) {
    throw new RestoreError('device', 'changed');
  }
  // The favicon database is separate. Await it outside the transaction that clears vault tables.
  await clearFaviconCache();
  const original = localStorage.getItem(PUBKEY_OWNER_KEY);
  const unfinished = inbox === 'try';
  const checkOwner = () => {
    if (markToken() !== expected.token || wayBackIn() ||
      localStorage.getItem(PUBKEY_OWNER_KEY) !== original || (original && original !== expected.owner)) {
      throw new RestoreError('device', 'changed');
    }
  };
  if (!unfinished) {
    checkOwner();
    await clearAccountScopedUiState();
  }
  await db.transaction('rw', db.tables, async () => {
    const mirror = (await db.kv.get('ownerPubkey'))?.value;
    if ((mirror && mirror !== expected.owner) || (original ?? mirror ?? null) !== expected.owner ||
        (unfinished ? await readRestoreRecord() !== expected.token || await db.notes.where('dirty').anyOf(1, 2).count() > 0
          : await db.notes.count() !== 0)) throw new RestoreError('device', 'changed');
    checkOwner();
    await clearLocalDatabase({ deferFavicons: true });
    await db.kv.delete('ownerPubkey');
    checkOwner();
    if (!unfinished) await writeRestoreRecord(expected.token);
  });
  checkOwner();
  try {
    localStorage.removeItem(PUBKEY_OWNER_KEY);
  } catch {
    /* unreadable storage holds no marker to trust either */
  }
  clearLocalSettings();
  clearCachedAccountFlags();
  clearReplacedAccount();
  clearLocalOnlyFlagsSync();
  clearPanelCache();
  clearPinCache();
  discardStoredChange();
  removeBiometricCredential('account-switch');
  removePinWrappedPhrase();
  if (unfinished) await clearAccountScopedUiState();
  clearMassDeleteState();
  for (const store of [() => localStorage, () => sessionStorage]) {
    try {
      store().removeItem('privacynotes.lastSync');
    } catch {
      /* ignore */
    }
  }
  // The restored rows can still take the returning account's drafts, even after an interrupted restore.
  if (!other) return true;
  clearPriorAccountChoices();
  resetAppearance();
  await Promise.all([
    import('./autoBackup/runner').then((m) => m.forgetAutoBackup()).catch(() => {}),
    import('./markdownFolder/folderMemory').then((m) => m.forgetFolder()).catch(() => {}),
  ]);
  return true;
}

/** The mark's value: the token of the restore that set it, or null with no mark. */
function markToken(): string | null {
  try {
    return localStorage.getItem(RESTORE_UNFINISHED_KEY);
  } catch {
    return null;
  }
}

function unmark(): void {
  try {
    localStorage.removeItem(RESTORE_UNFINISHED_KEY);
  } catch {
    /* ignore */
  }
}

/** The restore's vault has opened on this device (the local vault's own call kept its phrase): it is no half state any more. */
export async function restoreOpened(): Promise<void> {
  unmark();
  // A record with no mark vouches for nothing; it goes with the next wipe at the latest.
  await clearRestoreRecord().catch(() => {});
}

// A stale mark can outlive a restore or a change of account. Only a matching
// database token permits cleanup, and a way back in or unsent edits protect
// the vault even then. Another tab may still hold the restore lock.
export async function clearUnfinishedRestore(): Promise<boolean> {
  if (markToken() === null) return false;
  const clear = async (): Promise<boolean> => {
    const mark = markToken();
    if (mark === null) return false;
    // A database that does not read throws here: nothing is touched, and the next start asks again.
    const owner = await deviceOwner();
    if (HEX32_KEY.test(mark) && (await readRestoreRecord()) === mark) {
      const unsent = (await db.notes.where('dirty').anyOf(1, 2).count()) > 0;
      if (!wayBackIn() && !unsent) {
        try {
          await wipeDevice(false, 'try', { owner, token: mark });
        } catch (err) {
          if (err instanceof RestoreError && err.code === 'changed') return false;
          throw err;
        }
        markLeftoverWiped();
      } else {
        await db.transaction('rw', db.kv, async () => {
          if (await readRestoreRecord() === mark && markToken() === mark) await clearRestoreRecord();
        });
      }
    }
    if (markToken() !== mark) return false;
    unmark();
    return true;
  };
  const manager = localDataLocks();
  if (!manager) return clear();
  let cleared = false;
  await manager.request(LOCAL_DATA_LOCK, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
    if (lock) cleared = await clear();
  });
  return cleared;
}

// The caller must open the local vault before calling restoreOpened so
// an interrupted restore can still be rolled back.
export async function restoreVault(
  store: RestoreStore,
  account: string,
  keys: RestoreKeys,
  onProgress: (p: RestoreProgress) => void = () => {},
  stopped: () => boolean = () => false,
): Promise<RestoreResult> {
  let finishRead: (() => void) | undefined = beginLocalDataUse();
  try {
    if (!(await waitForLocalDataLock(LOCK_WAIT_MS))) throw new RestoreError('device', 'busy');
    return await restoreUnderLock(store, account, keys, onProgress, stopped, () => {
      finishRead?.();
      finishRead = undefined;
    });
  } finally {
    finishRead?.();
  }
}

// Release the shared read lease before queuing a writer. A timed-out writer must leave the queue.
async function restoreWriteLock(): Promise<() => void> {
  const manager = localDataLocks();
  if (!manager) return () => {};
  const controller = new AbortController();
  let release!: () => void;
  const done = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<boolean>((resolve, reject) => {
    void manager.request(LOCAL_DATA_LOCK, { mode: 'exclusive', signal: controller.signal }, lock => {
      if (!lock || controller.signal.aborted) return resolve(false);
      resolve(true);
      return done;
    }).catch(reject);
  }).catch(() => false);
  const acquired = await waitForLocalDataLock(LOCK_WAIT_MS, { ready, release: () => controller.abort() });
  if (!acquired) throw new RestoreError('device', 'busy');
  return release;
}

async function restoreUnderLock(
  store: RestoreStore,
  account: string,
  keys: RestoreKeys,
  onProgress: (p: RestoreProgress) => void,
  stopped: () => boolean,
  finishRead: () => void,
): Promise<RestoreResult> {
  // A device that holds a vault is never written to (the start screen does not offer the restore there).
  if (await hasLocalAccountState()) throw new RestoreError('not-empty');
  // Whose the device says it is before anything is read: an account that signed out here, or nobody.
  const ownerAtStart = await deviceOwner();
  const since = signInStamp();
  const { lists, pool } = await openLists(store, account, keys, onProgress, stopped);
  if (lists.length === 0) throw new RestoreError('no-list');
  const merged = mergeVersionLists(lists);
  const live = [...merged.notes.values()].filter((e): e is Extract<typeof e, { nonce: string }> => !('deleted' in e && e.deleted));

  const written: Written = { notes: [], images: [], attachments: [], began: false, recorded: false, token: '' };
  const result: RestoreResult = {
    notes: 0, files: 0, settings: false, missing: 0, unopened: 0, filesMissing: 0,
    phraseChanged: pool.ring.size > 0 || account !== keys.pubkey,
  };
  const halt = () => {
    if (stopped()) throw new RestoreError('stopped');
  };
  // False from the moment this restore ends, however it ends: nothing is written after it.
  let running = true;
  let releaseWrite: (() => void) | undefined;
  try {
    // Notes: each version by the name its entry gives.
    const rows: LocalNote[] = [];
    let done = 0;
    await runBounded(live, READS, async (entry) => {
      halt();
      const nonce = nonceHex(entry.nonce);
      // An entry whose id is no note id names no object of the storage: counted and skipped, the rest restored.
      const named = UUID_SHAPE.test(entry.id);
      const bytes = nonce === null || !named ? null : await read(() => store.getNote(account, entry.id, nonce));
      if (!named) result.unopened++;
      else if (!bytes) result.missing++;
      else {
        const payload = openWith(keysFor(pool, entry.keyEpoch), (key) => decryptNote(bytes, base64ToBytes(entry.nonce), key));
        const row = payload && rowOf(entry.id, entry.nonce, entry.changedAt, payload);
        if (row) rows.push(row);
        else result.unopened++;
      }
      onProgress({ phase: 'notes', done: ++done, total: live.length });
    });
    halt();
    finishRead();
    releaseWrite = await restoreWriteLock();
    halt();
    // One more look before the first write: nothing of an account came to this device meanwhile.
    if (await hasLocalAccountState()) throw new RestoreError('not-empty');
    // Nor did an account take the device: a sign-in in another tab that has written nothing yet shows only in the
    // owner marker, and must not be wiped below as an account that left.
    const prior = await deviceOwner();
    if (prior !== ownerAtStart) throw new RestoreError('device', 'changed');
    const token = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    try {
      localStorage.setItem(RESTORE_UNFINISHED_KEY, token);
    } catch {
      throw new RestoreError('device');
    }
    written.token = token;
    written.began = true;
    // What an account that signed out left here, its owner marker included, goes before anything of this vault is
    // written: nothing of another account stays under the restored one.
    if (!(await wipeDevice(prior !== null && prior !== account, 'must', { owner: prior, token }))) throw new RestoreError('device', 'share-inbox');
    written.recorded = true;
    registerLocalDataKey(new Uint8Array(keys.localKey));
    for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
      halt();
      const chunk = rows.slice(i, i + WRITE_CHUNK);
      await db.transaction('rw', [db.kv, db.notes, db.imageCache, db.attachmentCache], async () => {
        if (!(await stillOurs(token))) throw new RestoreError('device', 'changed');
        halt();
        await db.notes.bulkPut(chunk);
      });
      written.notes.push(...chunk.map((r) => r.id));
    }
    result.notes = rows.length;

    // Files: the pictures and files those notes name, into the caches a note reads them from.
    const images = new Set<string>();
    const attachments = new Set<string>();
    for (const row of rows) {
      for (const id of extractImageIds(row.body)) images.add(id);
      for (const id of extractAttachmentIds(row.body)) attachments.add(id);
    }
    const files = [...[...images].map((uuid) => ({ uuid, image: true })), ...[...attachments].filter((u) => !images.has(u)).map((uuid) => ({ uuid, image: false }))];
    const { CHUNKED_TRAILER_BYTES } = await import('@notes/shared/chunked-blob');
    let fetched = 0;
    // A stop or a failure is kept until every download on its way has answered: only then does the restore end and
    // take back, so no file arrives after that. And each write asks first whether the device is still this
    // restore's (a wipe or a sign-in in another tab meanwhile) and, last, whether the restore still goes on.
    let failed = false;
    let failure: unknown;
    const mayWrite = async (): Promise<void> => {
      if (!(await stillOurs(token))) throw new RestoreError('device', 'changed');
      halt();
      if (failed || !running) throw new RestoreError('stopped');
    };
    const fetchFile = async ({ uuid, image }: { uuid: string; image: boolean }): Promise<void> => {
      halt();
      // A file over the app's read cap stays in the storage: it is counted with the files not brought here, and the
      // restore goes on. The same answer to any other read still ends the restore.
      const skipOversize = (err: unknown) => {
        if (err instanceof RestoreError && err.code === 'too-large') return null;
        throw err;
      };
      const sealed = UUID_SHAPE.test(uuid) && await read(() => store.getFile(account, uuid)).catch(skipOversize);
      const keys = keysFor(pool, undefined);
      const restored = !image && sealed && store.getFilePart && sealed.length === CHUNKED_TRAILER_BYTES
        ? await (await import('./restoredAttachment')).restoreDavFile(uuid, sealed,
          object => read(() => store.getFilePart!(account, object), () => stopped() || failed).catch(skipOversize),
          open => openWith(keys, open), mayWrite, written.attachments)
        : null;
      const opened = restored === null && sealed && (openWith(keys, (key) => decryptBlob(sealed, key)) ?? (image ? null : await openFormat2(sealed, uuid, keys)));
      let kept = restored === true;
      if (opened && image) {
        const data = openedImageBytes(uuid, opened);
        if (data) {
          const row = { id: uuid, data, cachedAt: new Date().toISOString() };
          await db.transaction('rw', db.kv, db.imageCache, async () => {
            await mayWrite();
            await db.imageCache.put(row);
          });
          written.images.push(uuid);
          kept = true;
        }
      } else if (opened) {
        let file: { meta: AttachmentMeta; data: Uint8Array } | null = null;
        try {
          file = unpackAttachment(opened);
        } catch {
          file = null;
        }
        if (file && attachmentHeaderFits(uuid, file.meta as { id?: unknown })) {
          const { id: _id, ...meta } = file.meta as AttachmentMeta & { id?: unknown };
          const row = { id: uuid, meta, data: file.data, cachedAt: new Date().toISOString() };
          await db.transaction('rw', db.kv, db.attachmentCache, async () => {
            await mayWrite();
            await db.attachmentCache.put(row);
          });
          written.attachments.push(uuid);
          kept = true;
        }
      }
      if (kept) result.files++;
      else result.filesMissing++;
      onProgress({ phase: 'files', done: ++fetched, total: files.length });
    };
    await runBounded(files, 2, async (file) => {
      if (failed) return;
      try {
        await fetchFile(file);
      } catch (err) {
        if (!failed) failure = err;
        failed = true;
      }
    });
    if (failed) throw failure;

    // Settings: the object the newest list names. A PIN field is never taken from it.
    let settings: ReturnType<typeof settingsFromRestoredObject> | null = null;
    const ref = merged.settings;
    const settingsNonce = ref ? nonceHex(ref.nonce) : null;
    if (ref && settingsNonce) {
      halt();
      const sealed = await read(() => store.getSettings(account, settingsNonce));
      const raw = sealed && openWith(keysFor(pool, ref.epoch), (key) => decryptJson<unknown>(sealed, base64ToBytes(ref.nonce), key));
      // An object, and not a note's payload or a settings row put in its place.
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && !Object.hasOwn(raw, 'bind') && !Object.hasOwn(raw, '#settingsObject')) {
        settings = settingsFromRestoredObject(raw as Record<string, unknown>);
      }
    }
    // The last moment a stop takes everything back: from here the vault is this device's.
    halt();
    // No other tab can switch the owner in IndexedDB between the last count and the owner writes.
    const canPublish = () => markToken() === token && !wayBackIn() && !localStorage.getItem(PUBKEY_OWNER_KEY);
    await db.transaction('rw', [db.kv, db.notes, db.imageCache, db.attachmentCache], async () => {
      if (await db.notes.count() !== written.notes.length || await db.imageCache.count() !== written.images.length ||
          await db.attachmentCache.count() !== written.attachments.length || !(await stillOurs(token))) {
        throw new RestoreError('device', 'changed');
      }
      halt();
      await db.kv.bulkPut([
        { key: 'ownerPubkey', value: account },
        { key: LOCAL_ONLY_OWNER_KEY, value: account },
        { key: NEVER_SYNCED_OWNER_KEY, value: account },
      ]);
      if (!canPublish()) throw new RestoreError('device', 'changed');
    });
    if (!canPublish()) throw new RestoreError('device', 'changed');
    try {
      localStorage.setItem(PUBKEY_OWNER_KEY, account);
    } catch {
      /* the database mirror says whose the data is */
    }
    if (settings) {
      saveLocalSettings(settings, since);
      result.settings = true;
    }
    setLocalOnlyFlags({ localOnly: true, neverSynced: true });
    setSyncPaused(true);
    retainLocalDataLock();
    // The mark stays until the vault has opened (`restoreOpened`).
    return result;
  } catch (err) {
    running = false;
    // Someone took the device meanwhile: nothing was taken back, and that is what this restore ends with.
    if (await takeBack(written)) throw new RestoreError('device', 'changed');
    if (err instanceof RestoreError) throw err;
    throw new RestoreError('device', err instanceof Error ? err.name : undefined);
  } finally {
    releaseWrite?.();
  }
}
