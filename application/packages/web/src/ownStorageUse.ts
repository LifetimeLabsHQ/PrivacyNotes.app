/**
 * Which store an account's files use, with own storage.
 * Existing connections must keep working with setup
 * disabled. The WebDAV writer has its own reader compatibility check.
 *
 * The app hands in, for the account that is signed in, a way to read and open
 * its key record (NotesView, which holds the keys). From that the account gets
 * one of three choices:
 * - ours: no record, or a record still `moving` (T3: new files go to our
 *   storage until the move has copied everything), or no table for records on
 *   this server (0185 not applied, so no account has one);
 * - the bucket: an `active` S3 record, or one `leaving` (a move back that has
 *   not switched yet: the files stay in the bucket until it does, T3), in the
 *   apps only when the storage this
 *   device holds is the record's own, field for field (a pin left from an
 *   earlier record never gets the files), in the web dev build only with the
 *   secret typed on this page (4.4: held in memory, never stored);
 * - closed: a record that did not answer or cannot be opened, a kind this
 *   version has no backend for, or a device that has not confirmed the
 *   storage or its secret. A closed store answers no file call and never
 *   falls back to ours, or the files would split across two stores (T4). A
 *   record that did not answer is read again after a pause.
 *
 * From step 3 the choice also says where the account's notes are
 * (`notesStore`, own-storage.md 8.2 S2): a bucket choice carries the
 * storage's object store beside its files, over the same transport, and a
 * record that says the notes are in the storage marks its choice, bucket or
 * closed, with `notes: 'storage'`.
 *
 * The choice is kept until something says it changed: the setting after each
 * change, after a sync pass the record's version on our server (another
 * device saved a new key, turned the record active or removed it), and in the
 * apps a secret the storage refused; it is then looked up again at once, and a
 * call that waited through such a change looks again. While it is looked up,
 * the screens and the editor's checks keep the last answer, and a window
 * event tells the screens when what they show changed. An account the app
 * handed nothing in for keeps our store, as every test does; one whose view
 * went away while a store still runs is closed, not ours.
 */
import { diagnosticWriter } from './syncDiagnostics';
import { recordStorageFault } from './syncFaults';
import type { SupabaseClient } from '@notes/shared';
import type { BlobBackend, BlobEntry } from './blobStore';
import type { StorageAnswer } from './ownStorageNative';
import type { ObjectStore } from './ownStorageObjects';
import type { StorageRecord } from './ownStorageRecord';
import type { S3Transport } from './s3Transport';
import { dropStalePin } from './ownStorageUse/emptying';
import { OURS, bindPinnedStore, barredNow, closed, filesChanged, guarded, inTime, ownStorageChoice, resetOwnStorage, st, type ClosedWhy, type Found, type Loader, type NotesStore, type OwnStorageChoice } from './ownStorageUse/state';

export {
  EMPTY_RETRY_MAX_MS,
  EMPTY_RETRY_MS,
  armedTarget,
  emptyingAfterWipe,
  keepPinWhile,
  onStorageEmptying,
  retryStorageEmptying,
  storageArmingNow,
  storageEmptyingNow,
} from './ownStorageUse/emptying';
export {
  FAULT_FRESH_MS,
  SIZE_FRESH_MS,
  filesInOwnStorage,
  filesInOwnStorage as usesOwnStorageNow,
  notesInStorageNow,
  notesOutOfReach,
  notesSyncPaused,
  notesWaitingNow,
  ownStorageSize,
  ownStorageStanding,
  quotaForFiles,
  setNotesWaiting,
  usesOwnStorage,
  type OwnStorageStanding,
} from './ownStorageUse/status';
export {
  LOOKUP_MS,
  OWN_STORAGE_CHANGED,
  OWN_STORAGE_CHOICE,
  OWN_STORAGE_SEND_WAITING,
  RECHECK_MS,
  RETRY_MS,
  askToSendWaiting,
  drainPinnedDeletes,
  dropOwnStorageLoader,
  forgetOwnStorageMemory,
  hasOwnStorageLoader,
  loaderArrivedSince,
  hasWebStorageSecret,
  onOwnStorageChoice,
  ownStorageChoice,
  ownStorageNow,
  pinChanging,
  recheckOwnStorage,
  resetOwnStorage,
  retryLeftNotesBack,
  setOwnStorageLoader,
  setWebStorageSecret,
  storeOpened,
  type ClosedWhy,
  type NotesStore,
  type OwnStorageChoice,
  type StorageEmptying,
} from './ownStorageUse/state';

/** Capture the choice before queue I/O. An old store cannot start a new store's clocks. */
export function storageSighting(account: string, objects: ObjectStore) {
  const held = st().held.get(account);
  if (!held?.version || held.settled?.use !== 'bucket' || held.settled.objects !== objects) return null;
  return { nonce: held.version, current: () => st().held.get(account) === held };
}

/**
 * Where the account's notes are, for a sync pass (once a pass, after the key
 * epoch gate). A closed store whose record says the notes are in the
 * storage, or a record that did not answer or does not open, is
 * `unreachable`: what it holds is not known here, so nothing goes to our
 * server for it. A closed store of a record without the field holds files
 * only: the notes stay on our server, as in step 2.
 */
export async function notesStore(account: string, lookup?: { supabase: SupabaseClient; key: () => Uint8Array }): Promise<NotesStore> {
  // A pass with no view behind it (the device-cap screen's flush, the move
  // screen) has no chooser of this account: it reads the record itself, so a
  // stored account's notes never go to our server for want of a loader.
  const c = lookup && !st().loaders.has(account) ? await choiceWithoutView(account, lookup) : await ownStorageChoice(account);
  if (c.use === 'ours') return { where: 'server' };
  if (c.use === 'bucket') return c.notes === 'storage' ? { where: 'storage', objects: c.objects } : { where: 'server' };
  return c.notes === 'storage' || c.why === 'no-answer' || c.why === 'unreadable' ? { where: 'unreachable', why: c.why } : { where: 'server' };
}

/** One lookup of the record for a pass that has no loader handed in, kept nowhere. */
async function choiceWithoutView(account: string, lookup: { supabase: SupabaseClient; key: () => Uint8Array }): Promise<OwnStorageChoice> {
  const found = await inTime(ownStorageLoader(lookup.supabase, account, lookup.key)(), () => {}).catch((): Found => closed('no-answer'));
  return 'choice' in found ? found.choice : found;
}

/**
 * The backend for an account: each call waits for the account's choice, then
 * goes to our store, the bucket, or nowhere. `ours` is the store blobBackend
 * picked without own storage. A call whose lookup was replaced while it waited
 * (a reset, a new loader) looks again rather than use the old answer.
 */
export function ownStorageBackend(account: string, ours: BlobBackend): BlobBackend {
  const reportFault = diagnosticWriter(recordStorageFault, account);
  const pick = async (): Promise<BlobBackend> => {
    for (let tries = 0; tries < 3; tries++) {
      const p = ownStorageChoice(account);
      const c = await p;
      if (!st().loaders.has(account) || st().held.get(account)?.choice === p) {
        return c.use === 'ours' ? ours : c.use === 'bucket' ? c.backend : closedBackend(c.why, reportFault);
      }
    }
    return closedBackend('no-answer', reportFault);
  };
  // A WebDAV resume id encodes its file marker. It belongs only to that
  // protocol, including on an abort after the account switches storage.
  const resumable = async (uploadId: string) => {
    const b = await pick();
    if (uploadId.startsWith('dav2:') !== Boolean(b.multipart?.partChunks)) return null;
    return b.multipart;
  };
  const resume = async (uploadId: string) => {
    const mp = await resumable(uploadId);
    if (!mp) {
      const { BlobError } = await import('./blobStore');
      throw new BlobError('transient', 'Storage target changed');
    }
    return mp;
  };
  const changed = () => filesChanged(account);
  return {
    put: async (uuid, sealed, beforeSend) => {
      await (await pick()).put(uuid, sealed, beforeSend);
      changed();
    },
    overwrite: async (uuid, sealed) => (await pick()).overwrite(uuid, sealed),
    get: async (uuid) => (await pick()).get(uuid),
    getRange: async (uuid, range, trailer) => {
      const b = await pick();
      return b.getRange ? b.getRange(uuid, range, trailer) : undefined;
    },
    canMultipart: async () => {
      const b = await pick();
      return b.canMultipart ? b.canMultipart() : Boolean(b.multipart);
    },
    multipart: {
      partChunks: async () => (await pick()).multipart?.partChunks?.(),
      verifyPart: async (uuid, uploadId, part, sha, check) => {
        const mp = await resume(uploadId);
        return mp.verifyPart ? mp.verifyPart(uuid, uploadId, part, sha, check) : true;
      },
      create: async (uuid, size, parts, opts) => {
        const b = await pick();
        if (!b.multipart) {
          const { BlobError } = await import('./blobStore');
          throw new BlobError('too_large', 'Multipart uploads are not supported on this storage target');
        }
        return b.multipart.create(uuid, size, parts, opts);
      },
      uploadPart: async (uuid, uploadId, partNumber, body, sha256, signal, beforeSend) => {
        return (await resume(uploadId)).uploadPart(uuid, uploadId, partNumber, body, sha256, signal, beforeSend);
      },
      complete: async (uuid, uploadId, parts, signal, beforeSend) => {
        await (await resume(uploadId)).complete(uuid, uploadId, parts, signal, beforeSend);
        changed();
      },
      abort: async (uuid, uploadId, beforeSend) => {
        await (await resumable(uploadId))?.abort(uuid, uploadId, beforeSend);
      },
    },
    remove: async (uuids, beforeSend) => {
      const result = await (await pick()).remove(uuids, beforeSend);
      if (result.removed.length > 0) changed();
      return result;
    },
    exists: async (uuid) => (await pick()).exists(uuid),
    list: async (after, limit) => (await pick()).list(after, limit),
  };
}

/**
 * The store the account's files use now, fixed, for a pass that lists a store
 * and removes from it later (the reconcile, imageGC.ts): its listing never
 * follows a choice that changed midway, and `same` says whether the choice is
 * still this store, asked right before a removal. `ours` is our own backend.
 * Null while the store is closed: such a pass removes nothing.
 */
export async function storeNow(
  account: string,
  ours: BlobBackend,
): Promise<{ own: boolean; backend: BlobBackend; objects?: ObjectStore; notes?: 'storage'; recordNonce?: string; current: () => boolean; same: () => Promise<boolean> } | null> {
  const lookup = ownStorageChoice(account);
  const held = st().held.get(account);
  const c = await lookup;
  if (c.use === 'closed' || held !== st().held.get(account)) return null;
  const recordNonce = held?.version || undefined;
  const current = () => st().held.get(account) === held;
  const same = async (): Promise<boolean> => {
    // As the chooser's own calls: an answer whose lookup a reset replaced while it was awaited does not count.
    for (let tries = 0; tries < 3; tries++) {
      const p = ownStorageChoice(account);
      const now = await p;
      if (st().loaders.has(account) && st().held.get(account)?.choice !== p) continue;
      if (recordNonce && st().held.get(account)?.version !== recordNonce) return false;
      return c.use === 'bucket' ? now.use === 'bucket' && now.backend === c.backend && now.notes === c.notes : now.use === 'ours';
    }
    return false;
  };
  if (c.use === 'ours') return { own: false, backend: ours, current, same };
  const b: BlobBackend = c.backend;
  // Says so when a file is stored or removed, as the chooser's own backend does.
  const backend: BlobBackend = {
    ...b,
    put: async (uuid, sealed, beforeSend) => {
      await b.put(uuid, sealed, beforeSend);
      filesChanged(account);
    },
    remove: async (uuids, beforeSend) => {
      const result = await b.remove(uuids, beforeSend);
      if (result.removed.length > 0) filesChanged(account);
      return result;
    },
  };
  return { own: true, backend, current, recordNonce, objects: c.objects, ...(c.notes === 'storage' ? { notes: 'storage' as const } : {}), same };
}

/** The `bucket` fault of a closed store: why, in a short code of its own, never the address. */
const FAULT_CODE: Record<ClosedWhy, string> = {
  'no-answer': 'record-no-answer', unreadable: 'record-unreadable', 'other-kind': 'record-kind',
  'no-pin': 'no-pin', 'no-secret': 'no-secret', refused: 'secret-refused',
};

/** No store: every write and read refuses as a passing fault (put and get as the other backends record theirs), so the stores keep their rows and try again later. */
function closedBackend(why: ClosedWhy, reportFault: typeof recordStorageFault): BlobBackend {
  const refusal = async (): Promise<never> => {
    const { BlobError } = await import('./blobStore');
    // A record that did not answer may be any account's: no word of own storage in what a screen may show of it.
    throw new BlobError('transient', why === 'no-answer' ? 'the server did not answer' : `own storage: ${why}`);
  };
  const refuse = async (uuid: string): Promise<never> => {
    reportFault('bucket', { code: FAULT_CODE[why] }, uuid);
    return refusal();
  };
  return {
    put: refuse,
    overwrite: refusal,
    get: refuse,
    getRange: (uuid) => refuse(uuid),
    // Stay false while closed so 51-100 MB uploads keep taking the local-first path
    // instead of failing through uploadChunkedAttachment with nothing kept on disk.
    canMultipart: async () => false,
    multipart: {
      create: (uuid, _size, _parts, opts) => (opts?.overwrite ? refusal() : refuse(uuid)),
      uploadPart: (uuid) => refuse(uuid),
      complete: (uuid) => refuse(uuid),
      abort: refusal,
    },
    remove: async (uuids) => ({ removed: [], failed: [...uuids] }),
    exists: async () => null,
    list: async (): Promise<BlobEntry[] | null> => null,
  };
}

/**
 * The apps: a secret the storage refused (403 `SignatureDoesNotMatch`) is
 * stopped on this device (PR 4, rule 15) and the next request answers
 * `no-secret`, as one does when the device cannot open its sealed secret; a
 * storage taken off the device answers `no-pin`. The device's status changed,
 * so the choice is looked up again (closed, with why) rather than kept as the
 * bucket, whichever request saw it (a listing or a delete too, which the S3
 * module answers without throwing), and the footer says so whether files
 * wait or not.
 */
const STATUS_CHANGED = new Set(['no-secret', 'no-pin']);
function lookAgainOnRefusal(account: string, transport: S3Transport, choice: OwnStorageChoice, refused: (a: StorageAnswer) => boolean): S3Transport {
  const again = () => {
    if (st().held.get(account)?.settled === choice) resetOwnStorage(account);
  };
  return {
    send: async (op, body, beforeSend) => {
      let answer: StorageAnswer;
      try {
        answer = await transport.send(op, body, beforeSend);
      } catch (err) {
        if (STATUS_CHANGED.has((err as { code?: unknown } | null)?.code as string)) again();
        throw err;
      }
      if (refused(answer)) again();
      return answer;
    },
  };
}

/**
 * How NotesView reads this account's record: with the key of its epoch (the
 * current key read when the lookup runs, so a phrase change is followed, or a
 * copy from the ring, zeroed after use), and, for the check after a sync pass,
 * the record's version alone.
 */
export function ownStorageLoader(supabase: SupabaseClient, account: string, currentKey: () => Uint8Array): Loader {
  const loader: Loader = async () => {
    const gen = st().gen.get(account) ?? 0;
    const [{ loadRecord, RecordReadError }, { currentKeyEpoch, ringKeyCopies }, { zeroKeyRing }] = await Promise.all([
      guarded(), import('./keyRing'), import('./keyRingStore'),
    ]);
    // Barred (the demo, a local vault): nothing is read, so nothing is known of the record (T4 holds: our store refuses such a vault too).
    if (barredNow()) return { choice: OURS, barred: true };
    const ring = ringKeyCopies(account);
    if (!ring) return closed('no-answer');
    let loaded: Awaited<ReturnType<typeof loadRecord>>;
    try {
      loaded = await loadRecord(supabase, account, (epoch) => (epoch === currentKeyEpoch() ? currentKey() : ring.get(epoch)?.sync ?? null));
    } catch (err) {
      return err instanceof RecordReadError && err.code === 'no-table' ? { choice: OURS, version: null } : closed('no-answer');
    } finally {
      zeroKeyRing(ring);
    }
    if (loaded === null) {
      // Read, not barred (that returned above): no record, so no pin or secret of it either (rule 10).
      // Step 3, S10: when the dead man's switch took the record, the storage is emptied first, by a job this lookup
      // only begins. A switch that could not be asked keeps the pin, and the record counts as not answering, so it
      // is read again soon.
      if ((await dropStalePin(account, () => (st().gen.get(account) ?? 0) === gen, supabase)) === 'again') return closed('no-answer');
      return { choice: OURS, version: null };
    }
    if (loaded === 'unreadable') {
      // A version that did not read is no version: '' matches none, so the next check looks again rather than take it for no record.
      const row = await (await guarded()).readRecordRow(supabase, account).then((r) => r, () => undefined);
      return { choice: closed('unreadable'), version: row === undefined ? '' : row?.nonce ?? null };
    }
    if ((loaded.record.state === 'left') && loaded.record.notes === 'storage') {
      const seenKey = `${account}:${loaded.nonce}`;
      if (!st().leftBackDone.has(seenKey) && !st().leftBackInFlight.has(seenKey)) {
        const epoch = currentKeyEpoch();
        const keyCopy = new Uint8Array(currentKey());
        if (!keyCopy.every((b) => b === 0)) {
          st().leftBackInFlight.add(seenKey);
          const recSnap = loaded.record;
          void (async () => {
            try {
              const choice = await bucketFor(account, recSnap);
              if ((choice.use === 'bucket') && choice.objects) {
                const { moveNotesBackRun } = await import('./ownStorageNotesMove');
                const end = await moveNotesBackRun({
                  supabase,
                  pubkey: account,
                  encryptionKey: keyCopy,
                  objects: choice.objects,
                  stopped: () => currentKeyEpoch() !== epoch || (st().gen.get(account) ?? 0) !== gen,
                });
                if (end.done === true) st().leftBackDone.add(seenKey);
              }
            } catch {
              /* best-effort straggler copy-back; imageGC retries */
            } finally {
              st().leftBackInFlight.delete(seenKey);
              keyCopy.fill(0);
            }
          })();
        } else {
          keyCopy.fill(0);
        }
      }
    }
    return { choice: await choiceOf(account, loaded.record), version: loaded.nonce };
  };
  loader.version = async () => {
    return (await (await guarded()).readRecordRow(supabase, account))?.nonce ?? null;
  };
  return loader;
}

/** The choice for an opened record (T3), and in the apps only for the storage this device confirmed. */
async function choiceOf(account: string, record: StorageRecord): Promise<OwnStorageChoice> {
  if (record.state !== 'active' && record.state !== 'leaving') return OURS;
  return bucketFor(account, record);
}

/**
 * The record's own storage, whatever its state: the bucket, or why it is
 * closed on this device (no pin, no secret, refused, another kind). The move
 * reads it while the record is still `moving` (PR 3); the files keep our
 * store until the switch (T3). A bucket carries the storage's object store
 * over the transport of its files, and a record whose notes are in the
 * storage marks the choice it gives (step 3).
 */
export async function bucketFor(account: string, record: StorageRecord): Promise<OwnStorageChoice> {
  const c = await storeOf(account, record);
  // Marked in place: the refusal hook of the apps knows its choice by identity.
  if (record.notes === 'storage' && c.use !== 'ours') c.notes = 'storage';
  return c;
}

async function storeOf(account: string, record: StorageRecord): Promise<OwnStorageChoice> {
  const { inNativeShell } = await import('./appShell');
  if (inNativeShell()) {
    const [{ storageStatus }, { pinIsRecord }] = await Promise.all([import('./ownStorageNative'), import('./ownStorageForm')]);
    const status = await storageStatus().catch(() => null);
    if (!status || !pinIsRecord(status.pinned, record, account)) return closed('no-pin');
    if (status.secret === 'refused') return closed('refused');
    if (status.secret === 'none') return closed('no-secret');
    const choice: Extract<OwnStorageChoice, { use: 'bucket' }> = { use: 'bucket', backend: null as unknown as BlobBackend, objects: null as unknown as ObjectStore };
    const [{ openStores, secretRefused }, { nativeS3Transport }] = await Promise.all([import('./ownStorageKind'), import('./s3Transport')]);
    const transport = lookAgainOnRefusal(account, bindPinnedStore(account, nativeS3Transport(account, 'pinned', status.pinGeneration)), choice, (a) => secretRefused(record.kind, a));
    const stores = await openStores(record.kind, account, transport);
    choice.backend = stores.files;
    choice.objects = stores.objects;
    return choice;
  }
  // The web dev build reaches S3 only: WebDAV runs only through the command (PR 5). The hosted web app reaches no
  // bucket at all (D2: its security policy refuses one), so any record is a kind it has no store for, and S5 shows.
  if (record.kind !== 's3' || /* web developer build: stays at release B */ !import.meta.env.DEV) return closed('other-kind');
  const secret = st().webSecrets.get(account);
  if (!secret) return closed('no-secret');
  const [{ openStores, s3Target }, { signedS3Transport }] = await Promise.all([import('./ownStorageKind'), import('./s3SignedTransport')]);
  const stores = await openStores('s3', account, signedS3Transport(s3Target(record), secret, account));
  return { use: 'bucket', backend: stores.files, objects: stores.objects };
}

/** A record check also expires when the local chooser forgets its pin or secret. */
export function storageStillCurrent(account: string): () => boolean {
  const version = st().gen.get(account);
  return () => st().gen.get(account) === version;
}
