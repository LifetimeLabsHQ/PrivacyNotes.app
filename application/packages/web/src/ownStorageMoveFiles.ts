import {
  CHUNKED_PART_BYTES, CHUNKED_PLAIN_SIZE, CHUNKED_SEALED_SIZE, CHUNKED_TRAILER_BYTES, isDetachedChunkedTrailer, tryParseChunkedTrailer,
} from '@notes/shared/chunked-blob';
import { sha256Hex } from './sha256Hex';
import { sameBytes } from './blobUploadRecovery';
import { BlobError, MAX_SEALED_BYTES, MAX_WHOLE_BYTES, type BlobBackend, type BlobEntry, type MultipartCompletePart } from './blobStore';
import type { Fit } from './ownStorageMove';

// Scope a full response to one worker and one file. Neither an ignored Range
// nor a backend without ranges should download it again for every part.
export function fileReader(store: BlobBackend, { uuid, size }: BlobEntry) {
  let staged: Blob | Uint8Array | undefined;
  async function read(start: number, end: number): Promise<Uint8Array> {
    if (!staged) {
      const result = start === 0 && end === size ? undefined : await store.getRange?.(uuid, `bytes=${start}-${end - 1}`);
      if (result === undefined) {
        if (size > MAX_SEALED_BYTES) throw new BlobError('too_large', 'too_large');
        const blob = await store.get(uuid);
        if (!blob || blob.size !== size) throw new Error('missing file');
        staged = blob;
      } else {
        if (!result || result.total !== size) throw new Error('size changed');
        if (!result.whole) {
          if (result.bytes.length !== end - start) throw new Error('incomplete range');
          return result.bytes;
        }
        if (size > MAX_WHOLE_BYTES || result.bytes.length !== size) throw new Error('invalid whole response');
        staged = result.bytes;
      }
    }
    const bytes = staged instanceof Uint8Array ? staged.subarray(start, end) : new Uint8Array(await staged.slice(start, end).arrayBuffer());
    if (bytes.length !== end - start) throw new Error('incomplete read');
    // Even a held destination can be just the WebDAV marker an older app copied.
    if (size === CHUNKED_TRAILER_BYTES && isDetachedChunkedTrailer(bytes)) throw new BlobError('transient', 'incomplete_copy');
    return bytes;
  }
  async function single() {
    if (size > MAX_WHOLE_BYTES) throw new BlobError('too_large', 'too_large');
    if (!staged) {
      const blob = await store.get(uuid);
      if (!blob) return null;
      if (blob.size !== size) throw new Error('size changed');
      staged = blob;
    }
    staged = await read(0, size);
    return staged;
  }
  async function trailer() {
    if (size < CHUNKED_TRAILER_BYTES) return null;
    const bytes = await read(size - CHUNKED_TRAILER_BYTES, size);
    const parsed = tryParseChunkedTrailer(bytes, size);
    return parsed && { bytes, chunkSize: parsed.chunkSize };
  }
  return { read, single, trailer };
}
type FileReader = ReturnType<typeof fileReader>;

// The managed multipart endpoint creates format 2 entries. An older whole
// ciphertext must never be relabeled as chunked (ownStorageMove.test.ts).
export async function moveMode(from: FileReader, to: BlobBackend, file: BlobEntry) {
  if (to.moveLimits && file.size > to.moveLimits.multipart) return { parts: false, limit: to.moveLimits.multipart };
  // WebDAV publishes the existing authenticated trailer. Check the layout
  // before removing a different-sized partial destination.
  if (!to.moveFormat1Only && await to.multipart?.partChunks?.() === 1) {
    const trailer = await from.trailer();
    if (!trailer) return { parts: false, limit: MAX_WHOLE_BYTES };
    if (trailer.chunkSize !== CHUNKED_PLAIN_SIZE || to.multipart?.overwriteOnly || (to.canMultipart && !(await to.canMultipart()))) {
      throw new BlobError('transient', 'multipart_unavailable');
    }
    return { parts: true, limit: MAX_SEALED_BYTES, davTrailer: trailer.bytes };
  }
  const single = to.moveLimits?.single ?? CHUNKED_PART_BYTES;
  if (file.size <= single || !to.multipart || (to.canMultipart && !(await to.canMultipart()))) {
    return { parts: false, limit: to.moveLimits?.single ?? Infinity };
  }
  const parts = !!await from.trailer();
  return { parts, limit: (parts ? to.moveLimits?.multipart : to.moveLimits?.single) ?? Infinity };
}

export async function transferFit(from: BlobBackend, to: BlobBackend, theirs: BlobEntry[], ours: BlobEntry[]): Promise<Fit | undefined> {
  if (!to.moveLimits) return undefined;
  const held = new Set(ours.map(e => e.uuid));
  let largest: Fit | undefined;
  for (const file of theirs) {
    if (held.has(file.uuid) || file.size <= to.moveLimits.single) continue;
    const { limit } = await moveMode(fileReader(from, file), to, file);
    if (file.size > limit) return { used: file.size, limit, fits: false };
    if (!largest || file.size > largest.used) largest = { used: file.size, limit, fits: true };
  }
  return largest;
}

export async function copyParts(
  from: FileReader, to: BlobBackend, file: BlobEntry, stop: () => boolean, sessionEnded: () => boolean, davTrailer?: Uint8Array,
): Promise<void> {
  const mp = to.multipart!;
  const { uuid, size } = file;
  const expected = davTrailer ? CHUNKED_SEALED_SIZE : CHUNKED_PART_BYTES;
  const count = Math.ceil(size / expected);
  const check = () => { if (stop()) throw new Error('stopped'); };
  check();
  const { uploadId, partSize } = await mp.create(uuid, size, count, { beforeSend: check, ...(davTrailer && { trailer: davTrailer }) });
  const parts: MultipartCompletePart[] = [];
  try {
    if (partSize !== expected) throw new BlobError('transient', 'part-size');
    for (let partNumber = 1; partNumber <= count; partNumber++) {
      check();
      const start = (partNumber - 1) * partSize;
      const data = await from.read(start, Math.min(start + partSize, size));
      const sha256 = await sha256Hex(data);
      check();
      const receipt = await mp.uploadPart(uuid, uploadId, partNumber, data, sha256, undefined, check);
      parts.push({ partNumber, sha256, ...receipt });
    }
    check();
    await mp.complete(uuid, uploadId, parts, undefined, check);
  } catch (error) {
    // Pause and cancel still own this upload. Sign-out cannot borrow a
    // later session, including while the transport waits (ownStorageMove.test.ts).
    if (!sessionEnded()) await mp.abort(uuid, uploadId, () => {
      if (sessionEnded()) throw new Error('stopped');
    }).catch(() => {});
    throw error;
  }
}

export async function verifyFile(from: FileReader, to: BlobBackend | null, file: BlobEntry, stop: () => boolean): Promise<boolean> {
  if (!Number.isSafeInteger(file.size) || file.size <= 0) return false;
  const target = to && fileReader(to, file);
  try {
    // Existing partial copies and retirement must respect older readers too
    // (ownStorageMove.test.ts).
    if (to?.moveFormat1Only && (stop() || await from.trailer())) return false;
    for (let start = 0; start < file.size; start += CHUNKED_PART_BYTES) {
      if (stop()) return false;
      const end = Math.min(start + CHUNKED_PART_BYTES, file.size);
      const original = await from.read(start, end);
      if (stop() || (target && !sameBytes(original, await target.read(start, end)))) return false;
    }
    return !stop();
  } catch {
    return false;
  }
}
