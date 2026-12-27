import { bindFilesNow, isBoundBlobId, newBlobId } from './blobBind';
import { BlobError, type MultipartBackend } from './blobStore';
import { db, type MultipartUploadState } from './db';
import { localDataLocks } from './localDataLock';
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
  if (!uploadId.startsWith('dav2:') || fingerprint === sweeping) return abort();
  return withMultipartLock('pn-mp-transfer:' + fingerprint, abort, sweeping === undefined);
}

export function openMultipartUpload(
  fingerprint: string,
  keyEpoch: number,
  requireCurrent: () => void,
  open: (uuid: string) => Promise<MultipartUploadState>,
  repairId?: string,
): Promise<MultipartUploadState> {
  return withMultipartLock(`pn-mp-create:${fingerprint}`, async () => {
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
  });
}
