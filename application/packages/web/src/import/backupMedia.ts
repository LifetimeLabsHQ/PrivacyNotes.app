import type JSZip from 'jszip';
import { CHUNKED_PLAIN_SIZE } from '@notes/shared/chunked-blob';
import type { AttachmentMeta } from '../attachmentStore';
import { sameBytes } from '../blobUploadRecovery';
import { cachedMediaCount, db, deleteCachedAttachments, restoredPartPrefix } from '../db';
import { crc32 } from '../imageMetadata';
import { uploadAgainWhatThePurgeTook } from '../imageGC';
import { localDataLocks } from '../localDataLock';
import { sealedWritesOn } from '../localSeal';
import { withMultipartLock } from '../multipartCreate';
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

// The first sealed piece and the pending upload become visible together.
// Other pieces never constitute a readable file, even after a process exit.
export function restoreStoredFile(
  uuid: string, file: StoredZipMedia, meta: AttachmentMeta, session: ReturnType<typeof importSession>,
  progress: (percent: number) => void,
) {
  return withMultipartLock('pn-restore-file:' + uuid, async () => {
    const cache = db.attachmentCache;
    const prefix = restoredPartPrefix(uuid);
    const cachedAt = new Date().toISOString();
    const check = () => {
      session.check();
      if (!sealedWritesOn()) throw new DOMException('Restore canceled', 'AbortError');
    };
    const row = (i: number, data: Uint8Array) => ({ id: prefix + i, data, meta, cachedAt });
    const staged: string[] = [];
    let first: Uint8Array | undefined;
    // A process exit can leave some tail pieces. Only replace those under a
    // cross-tab lock, and never remove a complete file that won the race.
    const exists = await db.transaction('rw', cache, async tx => {
      check();
      if (await cachedMediaCount(uuid, false)) return true;
      if (localDataLocks()) await session.write(tx, () => deleteCachedAttachments([uuid]));
      return false;
    });
    if (exists) return false;
    try {
      for await (const data of checkedChunks(file, progress, check)) {
        if (!first) { first = data; continue; }
        const part = row(staged.length + 1, data);
        await db.transaction('rw', cache, tx => session.write(tx, async () => {
          check();
          await cache.add(part);
        }));
        staged.push(part.id);
      }
      if (!first) throw new ImportFileError('zip:empty-media');
      const head = row(0, first);
      await db.transaction('rw', [db.imageCache, db.imageDedup, cache, db.attachmentDedup], tx => session.write(tx, async () => {
        check();
        if (await cachedMediaCount(uuid, false) || await db.imageCache.where('id').equals(uuid).count() ||
            (await cache.where('id').anyOf(staged).primaryKeys()).length !== staged.length) throw new ImportFileError('zip:cache-changed');
        await cache.add(head);
        await uploadAgainWhatThePurgeTook([uuid]);
      }));
      return true;
    } catch (err) {
      if (staged.length && session.mayUndo()) await db.transaction('rw', cache, async () => {
        if (session.mayUndo() && !await cachedMediaCount(uuid, false)) await cache.bulkDelete(staged);
      });
      throw err;
    }
  });
}
