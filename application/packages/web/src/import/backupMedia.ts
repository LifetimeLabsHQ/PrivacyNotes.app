import type JSZip from 'jszip';
import { CHUNKED_PLAIN_SIZE } from '@notes/shared/chunked-blob';
import type { AttachmentMeta } from '../attachmentStore';
import { sameBytes } from '../blobUploadRecovery';
import { cachedMediaCount, db, restoredPartPrefix } from '../db';
import { crc32 } from '../imageMetadata';
import { uploadAgainWhatThePurgeTook } from '../imageGC';
import { sealedWritesOn } from '../localSeal';
import { beginRestoreAttempt, restoreAttemptEnded } from '../multipartCreate';
import type { importSession } from './importSession';
import { ImportFileError, ImportTooLargeError } from './zipEntry';
import { openZip, type StoredZipMedia } from './zipOpen';

const files = new WeakMap<JSZip, Map<string, StoredZipMedia>>();
const claimed = new WeakMap<StoredZipMedia, string>();

export async function openBackupZip(file: File, explain: (name: string, limit?: number) => string) {
  const large = new Map<string, StoredZipMedia>();
  const refuse = (name: string, limit?: number): never => { throw new ImportTooLargeError(explain(name, limit)); };
  const zip = await openZip(file, undefined, { files: large, refuse });
  if (!sealedWritesOn() && large.size) refuse(large.keys().next().value!);
  files.set(zip, large);
  return zip;
}

/** Do not let multiple manifest ids turn one large file into arbitrarily many copies. */
export function backupFile(zip: JSZip, path: string, id: string) {
  const entry = files.get(zip)?.get(path);
  if (!entry) return zip.file(path);
  if (claimed.has(entry) && claimed.get(entry) !== id) throw new ImportFileError('zip:duplicate-media');
  claimed.set(entry, id);
  return entry;
}

async function* checkedChunks(file: StoredZipMedia, progress?: (percent: number) => void, check?: () => void) {
  let crc = 0;
  for (let pos = 0; pos < file.size; pos += CHUNKED_PLAIN_SIZE) {
    check?.();
    const end = Math.min(file.size, pos + CHUNKED_PLAIN_SIZE);
    const bytes = await file.read(pos, end);
    check?.();
    if (bytes.length !== end - pos) throw new ImportFileError('zip:short-read');
    crc = crc32(bytes, crc);
    if (end === file.size && crc !== file.crc) throw new ImportFileError('CRC32 mismatch');
    progress?.(Math.floor(end * 100 / file.size));
    yield bytes;
  }
}

export async function verifyStoredFile(file: StoredZipMedia, progress: (percent: number) => void) {
  for await (const _ of checkedChunks(file, progress)) { /* discard after checking */ }
}

// Direct WebDAV restores can have a shorter first piece than ZIP restores.
// Compare at the same offsets without joining either file.
export async function sameCachedMedia(id: string, image: boolean, data: Uint8Array | StoredZipMedia): Promise<boolean | null> {
  const size = 'read' in data ? data.size : data.length;
  const read = (start: number, end: number) => 'read' in data ? data.read(start, end) : data.subarray(start, end);
  const whole = await (image ? db.imageCache : db.attachmentCache).get(id);
  if (whole) {
    if (whole.data.length !== size) return false;
    for (let at = 0; at < size; at += CHUNKED_PLAIN_SIZE) {
      const end = Math.min(size, at + CHUNKED_PLAIN_SIZE);
      if (!sameBytes(whole.data.subarray(at, end), await read(at, end))) return false;
    }
    return true;
  }
  if (image || !await cachedMediaCount(id, false)) return null;
  const { restoredStream } = await import('../restoredAttachment');
  const stream = await restoredStream(id);
  if (!stream || stream.meta.size !== size) return false;
  let at = 0;
  for await (const part of stream.chunks) {
    if (!sameBytes(await read(at, at + part.length), part)) return false;
    at += part.length;
  }
  return at === size;
}

// Only attempt-scoped, numbered tails have ownership proof. Numeric WebDAV
// parts and unknown key shapes must survive a retry.
export async function reclaimAttempts(uuid: string, session: ReturnType<typeof importSession>) {
  const cache = db.attachmentCache;
  const prefix = restoredPartPrefix(uuid);
  const ids = await cache.where('id').startsWith(prefix).primaryKeys();
  const tails = new Map<string, string[]>();
  for (const id of ids) {
    const attempt = /^([^:]+):[1-9]\d*$/.exec(id.slice(prefix.length))?.[1];
    if (!attempt) continue;
    if (!tails.has(attempt)) tails.set(attempt, []);
    tails.get(attempt)!.push(id);
  }
  for (const attempt of tails.keys()) {
    session.check();
    if (!await restoreAttemptEnded(attempt)) tails.delete(attempt);
  }
  if (!tails.size) return;
  await db.transaction('rw', cache, tx => session.write(tx, async () => {
    // The winning writer also closes its marker and may have published since enumeration.
    const winner = (await cache.get(prefix + 0))?.meta.restoreAttempt;
    if (winner) tails.delete(winner);
    if (tails.size) await cache.bulkDelete([...tails.values()].flat());
  }));
}

export async function restoreStoredFile(
  uuid: string, file: StoredZipMedia, meta: AttachmentMeta, session: ReturnType<typeof importSession>,
  progress: (percent: number) => void,
) {
  const cache = db.attachmentCache;
  session.check();
  await reclaimAttempts(uuid, session);
  if (await cachedMediaCount(uuid, false)) return false;
  const owner = await beginRestoreAttempt();
  const cachedAt = new Date().toISOString();
  const check = () => {
    session.check();
    owner.check();
    if (!sealedWritesOn()) throw new DOMException('Restore canceled', 'AbortError');
  };
  const staged: string[] = [];
  let first: Uint8Array | undefined;
  let published = false;
  try {
    for await (const data of checkedChunks(file, progress, check)) {
      if (!first) { first = data; continue; }
      const id = restoredPartPrefix(uuid, owner.attempt) + (staged.length + 1);
      await db.transaction('rw', cache, tx => session.write(tx, async () => {
        check();
        await cache.add({ id, data, meta, cachedAt });
      }));
      staged.push(id);
    }
    if (!first) throw new ImportFileError('zip:empty-media');
    const head = { id: restoredPartPrefix(uuid) + 0, data: first, meta: { ...meta, restoreAttempt: owner.attempt }, cachedAt };
    let won = false;
    await db.transaction('rw', [db.imageCache, db.imageDedup, cache, db.attachmentDedup], tx => session.write(tx, async () => {
      check();
      if (await cachedMediaCount(uuid, false)) return;
      if (await db.imageCache.where('id').equals(uuid).count() ||
          (await cache.where('id').anyOf(staged).primaryKeys()).length !== staged.length) throw new ImportFileError('zip:cache-changed');
      await cache.add(head);
      await uploadAgainWhatThePurgeTook([uuid]);
      won = true;
    }));
    published = won;
    return published;
  } finally {
    owner.close();
    if (!published && staged.length && session.mayUndo()) await db.transaction('rw', cache, async () => {
      if (session.mayUndo()) await cache.bulkDelete(staged);
    });
  }
}
