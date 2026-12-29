import { UUID_SHAPE } from '@notes/shared';
import { CHUNKED_PLAIN_SIZE, parseChunkedTrailer } from '@notes/shared/chunked-blob';
import type { AttachmentMeta } from './attachmentStore';
import { BlobDamagedError } from './blobDamaged';
import { Format2TooLargeError, MAX_INLINE_FORMAT2_BYTES, openFormat2Stream, probeFormat2, reencryptFormat2Object, uploadChunkedAttachment } from './chunkedUpload';
import { db, restoredPartPrefix as prefix } from './db';
import { BlobError, wholeFileRanges, type BlobBackend } from './blobStore';
import { UPLOAD_REFUSED } from './blobStoreBase';
import { markIfPending, sameBytes, settleUnlessClaimed } from './blobUploadRecovery';
import { sealedWritesOn } from './localSeal';
import { currentKeyEpoch } from './keyRing';
import type { DavPart } from './ownStorageNative';
import { davManifest, davRange } from './webdavParts';

// Keep parts out of the UUID namespace. A background retry must never upload
// just the first chunk as if it were a whole attachment.
export async function restoreDavFile(
  uuid: string, bytes: Uint8Array, get: (part: DavPart) => Promise<Uint8Array | null>,
  fromRestore: <T>(open: (key: Uint8Array) => T) => T | null,
  mayWrite: () => Promise<void>, written: string[],
): Promise<boolean | null> {
  const ids: string[] = [];
  try {
    const m = davManifest(uuid, bytes);
    if (!m) return null;
    if (!sealedWritesOn()) throw new Error('Sealed cache required');
    const opened = await openFormat2Stream(uuid, parseChunkedTrailer(bytes), bytes, { fromRestore }, {
      getRange: (_, range) => davRange(m, range, get),
    });
    for await (const data of opened.chunks) {
      const id = prefix(uuid) + ids.length;
      await db.transaction('rw', db.kv, db.attachmentCache, async () => {
        await mayWrite();
        await db.attachmentCache.add({ id, meta: opened.meta, data, cachedAt: new Date().toISOString() });
      });
      ids.push(id);
    }
    return ids.length > 0;
  } catch (err) {
    // Damage belongs to this file. A stop, ownership change, refusal or disk
    // failure rolls back the whole restore, including these rows.
    if (!(err instanceof BlobDamagedError)) throw err;
    if (ids.length) {
      await db.transaction('rw', db.kv, db.attachmentCache, async () => {
        await mayWrite();
        await db.attachmentCache.bulkDelete(ids);
      });
      ids.length = 0;
    }
    return false;
  } finally {
    written.push(...ids);
  }
}

async function* body(uuid: string, meta: AttachmentMeta, first: Uint8Array, attempt?: string) {
  let bytes = first;
  for (let i = 1, left = meta.size; ; i++) {
    if (!bytes.length || bytes.length > CHUNKED_PLAIN_SIZE || bytes.length > left) throw new BlobDamagedError(uuid);
    yield bytes;
    left -= bytes.length;
    if (!left) return;
    const row = await db.attachmentCache.get(prefix(uuid, attempt) + i);
    if (!row || row.meta.size !== meta.size || row.meta.name !== meta.name || row.meta.mime !== meta.mime ||
        row.data.length !== Math.min(CHUNKED_PLAIN_SIZE, left)) throw new BlobDamagedError(uuid);
    bytes = row.data;
  }
}

export async function restoredStream(uuid: string, inline = false) {
  if (!UUID_SHAPE.test(uuid)) return null;
  const first = await db.attachmentCache.get(prefix(uuid) + 0);
  if (!first) return null;
  const { restoreAttempt, ...meta } = first.meta;
  if (!Number.isSafeInteger(meta.size) || meta.size < 1) throw new BlobDamagedError(uuid);
  if (inline && meta.size > MAX_INLINE_FORMAT2_BYTES) throw new Format2TooLargeError(uuid, meta.size);
  return { meta, chunks: body(uuid, meta, first.data, restoreAttempt) };
}

// The packed header can change length between readers. Map offsets in the
// original plaintext file, including a slice that crosses a row boundary.
async function repairSource(uuid: string, stopped: () => boolean) {
  const first = await db.attachmentCache.get(prefix(uuid) + 0);
  if (!first) throw new BlobDamagedError(uuid);
  const { data, meta: { restoreAttempt, ...meta } } = first;
  const initial = data.length;
  if (!initial || initial > CHUNKED_PLAIN_SIZE || !Number.isSafeInteger(meta.size) || initial > meta.size) {
    throw new BlobDamagedError(uuid);
  }
  const read = async (start: number, end: number) => {
    if (start < 0 || end > meta.size || start >= end || end - start > CHUNKED_PLAIN_SIZE) throw new BlobDamagedError(uuid);
    const out = new Uint8Array(end - start);
    for (let pos = start; pos < end;) {
      if (stopped()) throw new DOMException('Repair canceled', 'AbortError');
      const n = pos < initial ? 0 : Math.floor((pos - initial) / CHUNKED_PLAIN_SIZE) + 1;
      const base = n ? initial + (n - 1) * CHUNKED_PLAIN_SIZE : 0;
      const row = n ? await db.attachmentCache.get(prefix(uuid, restoreAttempt) + n) : first;
      if (!row || row.meta.size !== meta.size || row.meta.name !== meta.name || row.meta.mime !== meta.mime ||
          row.data.length !== (n ? Math.min(CHUNKED_PLAIN_SIZE, meta.size - base) : initial)) throw new BlobDamagedError(uuid);
      const bytes = row.data.subarray(pos - base, end - base);
      out.set(bytes, pos - start);
      pos += bytes.length;
    }
    return out;
  };
  const slice = (start: number, end: number) => ({ arrayBuffer: async () => (await read(start, end)).buffer });
  return { meta, file: { ...meta, lastModified: 0, slice }, read };
}

/** A held offline copy repairs the same id, create-only. A lost completion
 * or a competing writer counts only after opening and comparing every byte. */
export async function repairRestored(
  uuid: string, backend: BlobBackend, keyCopy: () => Uint8Array | null, stopped: () => boolean,
) {
  if (stopped() || !UUID_SHAPE.test(uuid) || !backend.multipart || !backend.getRange) return;
  const attemptAt = Date.now();
  const table = db.attachmentDedup;
  try {
    const { meta, file, read } = await repairSource(uuid, stopped);
    if (stopped()) return;
    let remote = await probeFormat2(uuid, backend);
    if (remote.kind === 'missing' && !stopped()) {
      try {
        await uploadChunkedAttachment(file, meta, keyCopy, backend, { repairId: uuid });
      } catch (err) {
        if (!(err instanceof BlobError && err.kind === 'exists')) throw err;
      }
      if (stopped()) return;
      remote = await probeFormat2(uuid, backend);
    }
    if (stopped() || remote.kind === 'missing' || remote.kind === 'no-range') return;
    if (remote.kind !== 'format2') throw new BlobDamagedError(uuid);
    const source = remote.wholeBytes ? wholeFileRanges(backend, uuid, remote.wholeBytes, remote.total) : backend;
    const stream = await openFormat2Stream(uuid, remote.trailer, remote.trailerBytes, keyCopy, source);
    let pos = 0;
    for await (const bytes of stream.chunks) {
      if (stopped()) return;
      const end = pos + bytes.length;
      if (stream.meta.name !== meta.name || stream.meta.mime !== meta.mime || stream.meta.size !== meta.size ||
          !sameBytes(bytes, await read(pos, end))) throw new BlobDamagedError(uuid);
      pos = end;
    }
    if (pos !== meta.size) throw new BlobDamagedError(uuid);
    if (stopped()) return;
    // A phrase change may have finished while this file was missing from the listing.
    if (stream.epoch !== currentKeyEpoch()) {
      const key = keyCopy();
      if (!key) return;
      try {
        await reencryptFormat2Object(uuid, remote.trailer, remote.trailerBytes, key, source, {
          beforeSend() { if (stopped()) throw new DOMException('Repair canceled', 'AbortError'); },
        });
      } finally {
        key.fill(0);
      }
    }
    await settleUnlessClaimed(table, uuid, attemptAt, { pendingUpload: 0, quotaBlocked: 0, encryptedSize: remote.total }, stopped);
  } catch (err) {
    if (err instanceof BlobDamagedError || (err instanceof BlobError && err.kind === 'too_large')) {
      await markIfPending(table, uuid, { pendingUpload: UPLOAD_REFUSED }, stopped);
    } else if (err instanceof BlobError && err.kind === 'quota') {
      await markIfPending(table, uuid, { quotaBlocked: 1 }, stopped);
    } else throw err;
  }
}
