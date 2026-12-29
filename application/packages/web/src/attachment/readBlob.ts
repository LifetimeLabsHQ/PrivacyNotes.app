/**
 * Chunked Blob/File reader: WebKit rejects single-shot `blob.arrayBuffer()` past
 * 100 MiB with NotReadableError, so reads use <= 8 MiB slices.
 */

export const BLOB_READ_CHUNK_BYTES = 8 * 1024 * 1024;

type AbortLike = Pick<AbortSignal, 'throwIfAborted'>;

/** Read `[start, end)` from `blob` in bounded chunks. */
export async function readBlobRange(
  blob: Blob,
  start = 0,
  end = blob.size,
  signal?: AbortLike,
): Promise<Uint8Array<ArrayBuffer>> {
  signal?.throwIfAborted();
  if (typeof blob.size !== 'number' || !Number.isFinite(blob.size)) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    signal?.throwIfAborted();
    const from = Math.max(0, Math.min(start, bytes.byteLength));
    const to = typeof end === 'number' && Number.isFinite(end) ? Math.max(from, Math.min(end, bytes.byteLength)) : bytes.byteLength;
    return from === 0 && to === bytes.byteLength ? bytes : bytes.slice(from, to);
  }
  const from = Math.max(0, Math.min(start, blob.size));
  const to = Math.max(from, Math.min(end, blob.size));
  const length = to - from;
  if (length === 0) return new Uint8Array(0);
  if (length <= BLOB_READ_CHUNK_BYTES) {
    const slice = from === 0 && to === blob.size ? blob : blob.slice(from, to);
    const bytes = new Uint8Array(await slice.arrayBuffer());
    signal?.throwIfAborted();
    return bytes;
  }
  const first = new Uint8Array(await blob.slice(from, from + BLOB_READ_CHUNK_BYTES).arrayBuffer());
  signal?.throwIfAborted();
  if (first.byteLength < BLOB_READ_CHUNK_BYTES) return first;
  const out = new Uint8Array(length);
  out.set(first, 0);
  let written = first.byteLength;
  for (let offset = first.byteLength; offset < length; offset += BLOB_READ_CHUNK_BYTES) {
    signal?.throwIfAborted();
    const want = Math.min(BLOB_READ_CHUNK_BYTES, length - offset);
    const chunk = new Uint8Array(await blob.slice(from + offset, from + offset + want).arrayBuffer());
    signal?.throwIfAborted();
    if (chunk.byteLength === 0) break;
    const copy = chunk.byteLength > want ? chunk.subarray(0, want) : chunk;
    out.set(copy, written);
    written += copy.byteLength;
    if (chunk.byteLength < want) break;
  }
  return written === length ? out : out.slice(0, written);
}

/** Read all bytes of `blob` without hitting WebKit's 100 MiB single-read limit. */
export function readBlobBytes(blob: Blob, signal?: AbortLike): Promise<Uint8Array<ArrayBuffer>> {
  return readBlobRange(blob, 0, blob.size, signal);
}
