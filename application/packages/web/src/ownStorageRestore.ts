/**
 * Restore from my storage (docs/contrib/own-storage.md, 8.2 S6 and 8.9): a
 * vault built on this device from a person's own storage, with the recovery
 * phrase and nothing from our server.
 *
 * - **Finding the account** (`findRestoreAccount`). The phrase gives a sync
 *   key and the account it would have. The folder of that account is tried
 *   first; when no list there opens, each account folder of the storage's top
 *   level is tried with the phrase's key, its newest lists first and at most
 *   `SEARCH_LISTS` of them. An Account ID typed by the person skips the
 *   search. A list opens only under its own folder's name
 *   (ownStorageVersionList.ts), so one moved between folders does not open.
 * - **Building the vault** (`restoreVault`). Every list of the folder that
 *   opens with the phrase's own key is merged by 8.9's rule; a list that
 *   opens only with an older key counts for nothing, so a replaced phrase
 *   adds no note and removes none. The keys those lists hand on (their ring)
 *   open the note versions, the settings object and the files they name, and
 *   never another list. Each live note's version is fetched by the name its
 *   entry gives, opened with the key of the epoch that entry names and with
 *   no other (so the key of a replaced phrase opens nothing a list names at
 *   the current epoch, whatever bytes lie under its name) and held to its
 *   binding, as a pull does. The settings object the newest list names becomes the
 *   local settings, never a PIN field. The files those notes name go into
 *   the device's caches. A version that is missing, does not open, is bound
 *   to another note or is named by an entry whose id is no note id is counted
 *   and skipped, never guessed. History stays in the storage, unread.
 * - The rows are written clean, the device is marked as the vault's of the
 *   account whose folder was opened (its account id, which a phrase change
 *   keeps) and the vault as local-only (#862), so nothing is pushed and no
 *   sync runs until the person signs in.
 * - **What is on the device.** Nothing is written at all on a device that
 *   holds an account's data. A device an account signed out of still carries
 *   that account's owner marker and what no sign-out takes: before its first
 *   write the restore takes all of it away, as an account switch does
 *   (`wipeDevice`). From that write on, everything local is the restore's,
 *   and its mark says so until the vault has opened (`restoreOpened`): a
 *   random token, in localStorage (`RESTORE_UNFINISHED_KEY`) and in a record
 *   of the database itself (ownStorageRestoreState.ts), which every wipe of
 *   the database takes. A restore that stops or fails takes back what it
 *   wrote, and one that never ended (a closed app) is taken away whole at
 *   the next start (`clearUnfinishedRestore`), but only while the mark and
 *   the record match, and never on a device that holds a way back in or an
 *   unsent row: a mark that outlived its restore takes nothing. The restore
 *   holds the local data lock (localDataLock.ts), so that check in another
 *   tab does not run under it; a sign-in holds the same lock shared, so
 *   before its first write, before it calls the vault built and before it
 *   takes anything back the restore looks whether someone took the device
 *   meanwhile (`stillOurs`), and then ends with nothing written and nothing
 *   deleted. No file is written after a restore ended: a stop or a failure
 *   waits for the downloads on their way first.
 *
 * The store only reads (ownStorageRestoreStore.ts), and no call here reaches
 * our server. Loaded on demand, in a developer build only (decision 8).
 */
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
  clearOwnerMirror,
  clearPriorAccountChoices,
  clearReplacedAccount,
  hasLocalAccountState,
  PUBKEY_OWNER_KEY,
  readOwnerMirror,
  writeOwnerMirror,
} from './authStorage';
import { hasPinWrappedPhrase, hasStoredPhrase } from './biometric';
import { attachmentHeaderFits, openedImageBytes } from './blobBind';
import { db, type LocalNote } from './db';
import { extractImageIds } from './imageProcessing';
import { signInStamp } from './liveSignIn';
import { LOCAL_DATA_LOCK, localDataLocks, markLeftoverWiped, waitForLocalDataLock } from './localDataLock';
import { clearLocalDataKey, registerLocalDataKey } from './localKey';
import { clearLocalOnlyFlagsSync, markLocalOnlyVault } from './localOnly';
import { clearMassDeleteState } from './massDelete';
import { extractAttachmentIds } from './mediaRefs';
import { buildSyncBase, fieldsOfPayload } from './noteMerge';
import { clearLocalDatabase } from './notesRepo';
import { runBounded } from './ownStorageNotes';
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
async function read<T>(ask: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask();
    } catch (err) {
      if (!(err instanceof RestoreReadError)) throw err;
      if (final(err)) throw new RestoreError(err.status === 401 || err.code === 'SignatureDoesNotMatch' ? 'refused' : 'storage', err.code);
      if (attempt >= TRIES) throw new RestoreError('storage', err.code);
    }
  }
}

function sameKey(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** A nonce as a name carries it, from the base64 a list holds; null for one that is no nonce. */
function nonceHexOf(nonceB64: string): string | null {
  try {
    const nonce = base64ToBytes(nonceB64);
    return nonce.length === 24 ? bytesToHex(nonce) : null;
  } catch {
    return null;
  }
}

/**
 * Whether one of `account`'s newest lists opens with `key`: at most `limit`
 * are fetched. `no-folder`: the storage holds no folder of that account.
 */
async function someListOpens(store: RestoreStore, account: string, key: Uint8Array, limit: number): Promise<boolean | 'no-folder'> {
  let lists: Awaited<ReturnType<RestoreStore['listLists']>>;
  try {
    lists = await read(() => store.listLists(account));
  } catch (err) {
    if (err instanceof RestoreError && err.code === 'no-folder') return 'no-folder';
    throw err;
  }
  for (const entry of lists.slice(0, limit)) {
    const bytes = await read(() => store.getList(account, entry.nonce));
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
export async function findRestoreAccount(store: RestoreStore, keys: RestoreKeys, typedAccount?: string): Promise<FoundAccount> {
  const typed = typedAccount?.trim().toLowerCase();
  if (typed) {
    if (!ACCOUNT.test(typed)) return { account: null, folders: 0 };
    const opens = await someListOpens(store, typed, keys.syncKey, Number.POSITIVE_INFINITY);
    if (opens === 'no-folder') return { account: null, folders: 0, noFolder: true };
    return opens ? { account: typed } : { account: null, folders: 1 };
  }
  // A folder that is not there is only a folder with no list of this phrase: the search goes on.
  if ((await someListOpens(store, keys.pubkey, keys.syncKey, Number.POSITIVE_INFINITY)) === true) return { account: keys.pubkey };
  // The folder keeps the first phrase's key through a phrase change (S6): look at each folder there is.
  const others = (await read(() => store.listAccounts())).filter((account) => account !== keys.pubkey);
  for (const account of others) {
    if ((await someListOpens(store, account, keys.syncKey, SEARCH_LISTS)) === true) return { account };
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
  const entries = await read(() => store.listLists(account));
  const sealed = new Map<string, Uint8Array>();
  let fetched = 0;
  await runBounded(entries, READS, async (entry) => {
    if (stopped()) throw new RestoreError('stopped');
    const bytes = await read(() => store.getList(account, entry.nonce));
    if (bytes) sealed.set(entry.nonce, bytes);
    onProgress({ phase: 'lists', done: ++fetched, total: entries.length });
  });
  const lists: VersionListPayload[] = [];
  for (const [nonce, bytes] of sealed) {
    const payload = openWith([keys.syncKey], (key) => openVersionListWithKey(bytes, nonce, account, key));
    if (payload) lists.push(payload);
  }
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
  return hasPin() || hasPinWrappedPhrase() || hasStoredPhrase();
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
 * and no way back in. A sign-in in another tab holds the local data lock
 * shared, as the restore does, so the lock does not keep it out; its wipe
 * takes the record, and it writes the owner marker and keeps its phrase.
 */
async function stillOurs(token: string): Promise<boolean> {
  if (markToken() !== token || wayBackIn()) return false;
  try {
    return (await deviceOwner()) === null && (await readRestoreRecord()) === token;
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
    await db.notes.bulkDelete(written.notes);
    await db.imageCache.bulkDelete(written.images);
    await db.attachmentCache.bulkDelete(written.attachments);
    await clearRestoreRecord();
  } catch {
    /* what stays is taken by the start screen's own check (clearUnfinishedRestore) */
    return false;
  }
  clearLocalDataKey();
  unmark();
  return false;
}

/**
 * Everything an account leaves on a device, with the owner marker and its
 * mirror, taken as an account switch takes it (auth.tsx, `wipePriorLocalData`):
 * the local database and its caches, the settings, the account's flags and
 * what its screens kept, and what was shared to the phone for it. `other`:
 * the device was another account's, so its look, the places it wrote to
 * (backups, a Markdown folder) and the device switches it chose (the place
 * on new notes, the plugins) go too; the same person coming back keeps
 * those, as after a sign-out.
 *
 * Answers false, with nothing wiped, when the phone's share inbox did not
 * clear and `inbox` is `must`: what another account shared must not land in
 * the vault that follows. With `try` the wipe goes on, and the inbox's own
 * pending mark holds the next vault until it clears (signOutFinish.ts).
 *
 * The storage that account pinned in the app is not asked for here: every
 * sign-out forgets it already (own-storage.md, rule 10), and the app's
 * `remove` would end the session this restore reads through.
 */
async function wipeDevice(other: boolean, inbox: 'must' | 'try'): Promise<boolean> {
  const inboxClean = await clearPhoneShareInbox().catch(() => false);
  if (!inboxClean && inbox === 'must') return false;
  await clearLocalDatabase();
  await clearOwnerMirror();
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
  clearAccountScopedUiState();
  clearMassDeleteState();
  for (const store of [() => localStorage, () => sessionStorage]) {
    try {
      store().removeItem('privacynotes.lastSync');
    } catch {
      /* ignore */
    }
  }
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

/**
 * What a restore that never ended left on this device (a closed app, a
 * reload): taken away when the start screen opens, so the device is empty
 * again and can restore. While the mark and the database's record of it
 * match, everything local is that restore's, the owner marker included, so
 * all of it goes whatever the marker says.
 *
 * A mark alone vouches for nothing: a wipe since (a sign-in in another tab,
 * a sign-out) took the record, and what the device holds now is someone
 * else's. Then only the mark is removed. And a device that holds a way back
 * in (a kept phrase, a PIN) or a row no server has (an unsent edit) is never
 * taken away, whatever the two say: its vault opened and only the mark
 * outlived it, or an account wrote there since.
 *
 * It asks for the local data lock alone and only if it is free: a restore
 * that still runs in another tab holds it, and then nothing is touched.
 */
export async function clearUnfinishedRestore(): Promise<boolean> {
  if (markToken() === null) return false;
  const clear = async (): Promise<boolean> => {
    const mark = markToken();
    if (mark === null) return false;
    // A database that does not read throws here: nothing is touched, and the next start asks again.
    if (HEX32_KEY.test(mark) && (await readRestoreRecord()) === mark) {
      const unsent = (await db.notes.where('dirty').anyOf(1, 2).count()) > 0;
      if (!wayBackIn() && !unsent) {
        await wipeDevice(false, 'try');
        markLeftoverWiped();
      } else {
        await clearRestoreRecord();
      }
    }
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

/**
 * Build the vault of `account` on this device (D5). Answers the counts for
 * the end screen; the caller then opens the vault and calls `restoreOpened`.
 * Throws `RestoreError`: `not-empty` on a device that holds an account's data
 * (nothing is read or written), `no-list` when no list opens with the
 * phrase's key (nothing is written), and `stopped`, `storage`, `refused` or
 * `device` with everything it wrote taken back (`device` with `busy`: a wipe
 * in another tab holds the device; with `share-inbox`: the phone's share
 * inbox did not clear; with `changed`: the device no longer holds what this
 * restore wrote, or someone took it meanwhile, and then nothing is taken
 * back either).
 */
export async function restoreVault(
  store: RestoreStore,
  account: string,
  keys: RestoreKeys,
  onProgress: (p: RestoreProgress) => void = () => {},
  stopped: () => boolean = () => false,
): Promise<RestoreResult> {
  // As every path that opens a vault: under the local data lock, held for this page's life, so no start wipe and
  // no other start screen's check of an unfinished restore runs under this one (localDataLock.ts).
  if (!(await waitForLocalDataLock(LOCK_WAIT_MS))) throw new RestoreError('device', 'busy');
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
  try {
    // Notes: each version by the name its entry gives.
    const rows: LocalNote[] = [];
    let done = 0;
    await runBounded(live, READS, async (entry) => {
      halt();
      const nonce = nonceHexOf(entry.nonce);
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
    if (!(await wipeDevice(prior !== null && prior !== account, 'must'))) throw new RestoreError('device', 'share-inbox');
    // The mark's token, in the database it vouches for: any wipe of that database takes it.
    await writeRestoreRecord(token);
    written.recorded = true;
    registerLocalDataKey(new Uint8Array(keys.localKey));
    for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
      halt();
      // Every chunk, the first too, is written only onto the device the restore wiped and holds.
      if (!(await stillOurs(token))) throw new RestoreError('device', 'changed');
      const chunk = rows.slice(i, i + WRITE_CHUNK);
      written.notes.push(...chunk.map((r) => r.id));
      await db.notes.bulkPut(chunk);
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
      const sealed = await read(() => store.getFile(account, uuid)).catch((err: unknown) => {
        if (err instanceof RestoreError && err.code === 'too-large') return null;
        throw err;
      });
      const keys = keysFor(pool, undefined);
      const opened = sealed && (openWith(keys, (key) => decryptBlob(sealed, key)) ?? (image ? null : await openFormat2(sealed, uuid, keys)));
      let kept = false;
      if (opened && image) {
        const data = openedImageBytes(uuid, opened);
        if (data) {
          await mayWrite();
          written.images.push(uuid);
          await db.imageCache.put({ id: uuid, data, cachedAt: new Date().toISOString() });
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
          await mayWrite();
          written.attachments.push(uuid);
          await db.attachmentCache.put({ id: uuid, meta, data: file.data, cachedAt: new Date().toISOString() });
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
    const settingsNonce = ref ? nonceHexOf(ref.nonce) : null;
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
    // The device holds what this restore wrote: another start screen that took the device for a restore left half
    // done (a browser with no locks) cleared it, and then there is no vault to call built.
    const held = [await db.notes.count(), await db.imageCache.count(), await db.attachmentCache.count()];
    if (held[0] !== written.notes.length || held[1] !== written.images.length || held[2] !== written.attachments.length) {
      throw new RestoreError('device', 'changed');
    }
    // And nobody took it meanwhile (a sign-in in another tab, whose rows can be the very same notes): the last
    // look before the device is marked as this vault's, with no wait between the look and the first of those marks.
    if (!(await stillOurs(token))) throw new RestoreError('device', 'changed');
    if (settings) {
      saveLocalSettings(settings, since);
      result.settings = true;
    }
    // The owner is the account whose folder was opened: its account id, which a phrase change keeps (auth.tsx). A
    // later sign-in with a changed phrase then asks our server which account the phrase signs for, as an empty device does.
    try {
      localStorage.setItem(PUBKEY_OWNER_KEY, account);
    } catch {
      /* the mirror below says whose the data is */
    }
    await writeOwnerMirror(account);
    await markLocalOnlyVault(account);
    setSyncPaused(true);
    // The mark stays until the vault has opened (`restoreOpened`).
    return result;
  } catch (err) {
    running = false;
    // Someone took the device meanwhile: nothing was taken back, and that is what this restore ends with.
    if (await takeBack(written)) throw new RestoreError('device', 'changed');
    if (err instanceof RestoreError) throw err;
    throw new RestoreError('device', err instanceof Error ? err.name : undefined);
  }
}
