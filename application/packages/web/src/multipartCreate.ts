import { bindFilesNow, isBoundBlobId, newBlobId } from './blobBind';
import { BlobError, type MultipartBackend } from './blobStore';
import { db, type MultipartUploadState } from './db';
import { localDataLocks } from './localDataLock';
import { raceBounded } from './raceBounded';
import { isUuid } from './uuid';

export const STALE_MULTIPART_MS = 7 * 24 * 60 * 60 * 1000;

const held = new Map<string, Promise<void>>();

function pendingName(value: unknown, now: number): string | null {
  if (typeof value !== 'string') return null;
  const [uuid, created] = value.split(':');
  const age = now - Number(created);
  return isUuid(uuid) && age >= 0 && age < STALE_MULTIPART_MS ? uuid : null;
}

const uploadBusy = () => new BlobError('transient', 'Multipart upload already started');

// A bucket may open a different upload on every create. Keep the lock through the
// receipt transaction without holding IndexedDB open over a network round trip.
export async function withMultipartLock<T>(name: string, run: () => Promise<T>, wait = false): Promise<T> {
  const locks = localDataLocks();
  if (locks) {
    return locks.request(name, { ifAvailable: !wait }, (lock) => {
      if (!lock) throw uploadBusy();
      return run();
    });
  }
  while (held.has(name)) {
    if (!wait) throw uploadBusy();
    await held.get(name);
  }
  let release!: () => void;
  held.set(name, new Promise<void>(resolve => { release = resolve; }));
  try {
    return await run();
  } finally {
    held.delete(name);
    release();
  }
}

// An empty database connection lives exactly as long as this writer, including
// a suspended tab. Its random name carries no account or file id. A crash
// releases the connection without a timer or Web Locks. See streamingBackupAndRestore.test.ts.
const restoreMarker = (attempt: string) => db.name + '-restore-' + attempt;

export async function beginRestoreAttempt() {
  const attempt = crypto.randomUUID();
  const marker = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(restoreMarker(attempt));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  let closed = false;
  marker.onclose = () => { closed = true; };
  return {
    attempt,
    check() { if (closed) throw new DOMException('Restore interrupted', 'AbortError'); },
    close() {
      marker.close();
      indexedDB.deleteDatabase(marker.name);
    },
  };
}

export async function restoreAttemptEnded(attempt: string): Promise<boolean> {
  if (!isUuid(attempt)) return false;
  const ended = new Promise<boolean>(resolve => {
    const request = indexedDB.deleteDatabase(restoreMarker(attempt));
    request.onblocked = request.onerror = () => resolve(false);
    request.onsuccess = () => resolve(true);
  });
  // Another tab's blocked deletion can also queue this request. A timeout
  // only skips cleanup, never authorizes it.
  return (await raceBounded(ended, 500, false)).value;
}

// Cancel can race the last PUT. Wait for its owner and only abort the
// original receipt. A newer upload of the same local file is unrelated.
export async function abortMultipartRow(state: MultipartUploadState, mp: MultipartBackend | undefined, check: () => void, sweeping?: string) {
  const { fingerprint, uploadId, uuid } = state;
  const matches = async () => (await db.multipartUploads.get(fingerprint))?.uploadId === uploadId;
  const abort = async () => {
    if (!(await matches())) return false;
    check();
    await mp?.abort(uuid, uploadId, check).catch(() => {});
    await db.transaction('rw', db.multipartUploads, async () => {
      if (!(await matches())) return;
      check();
      await db.multipartUploads.delete(fingerprint);
    });
    return true;
  };
  // A sweep owns its current transfer lock. Skip other active uploads
  // without waiting so two simultaneous sweeps cannot block each other.
  if (fingerprint === sweeping) return abort();
  return withMultipartLock('pn-mp-transfer:' + fingerprint, abort, sweeping === undefined);
}

export async function openMultipartUpload(
  fingerprint: string,
  keyEpoch: number,
  requireCurrent: () => void,
  open: (uuid: string) => Promise<MultipartUploadState>,
  repairId?: string,
): Promise<MultipartUploadState> {
  // Keep the random name until a receipt survives a lost reply.
  const pendingKey = `mp-create:${keyEpoch}:${fingerprint}`;
  const { uuid, marker } = await db.transaction('rw', db.kv, db.multipartUploads, async () => {
    requireCurrent();
    // A concurrent attempt may have exchanged the pending name since the first read.
    if (await db.multipartUploads.get(fingerprint)) throw uploadBusy();
    const now = Date.now();
    await db.kv.where('key').startsWith('mp-create:').filter(row => !pendingName(row.value, now)).delete();
    const saved = (await db.kv.get(pendingKey))?.value;
    const prior = pendingName(saved, now);
    if (prior && (repairId ? prior === repairId : isBoundBlobId(prior) === bindFilesNow())) return { uuid: prior, marker: saved };
    const uuid = repairId ?? newBlobId();
    const marker = `${uuid}:${now}`;
    requireCurrent();
    await db.kv.put({ key: pendingKey, value: marker });
    return { uuid, marker };
  });

  const opened = await open(uuid);
  requireCurrent();
  await db.transaction('rw', db.kv, db.multipartUploads, async () => {
    if ((await db.kv.get(pendingKey))?.value !== marker || await db.multipartUploads.get(fingerprint)) {
      throw uploadBusy();
    }
    requireCurrent();
    await db.multipartUploads.add(opened);
    await db.kv.delete(pendingKey);
  });
  return opened;
}
