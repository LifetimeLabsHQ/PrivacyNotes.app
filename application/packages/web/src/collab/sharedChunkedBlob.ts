import {
  CHUNKED_PART_BYTES, CHUNKED_PLAIN_SIZE, CHUNKED_TRAILER_BYTES, chunkCountFor, chunkSealedRange,
  chunkedSealedSize, createChunkedTrailer, deriveChunkedFileKey, openChunkWithFileKey,
  partCountFor, sealChunkedPart, tryParseChunkedTrailer, uuidToBytes,
} from '@notes/shared/chunked-blob';
import type { AttachmentSaveOptions } from '../attachmentStore';
import { BlobDamagedError } from '../blobDamaged';
import { retryBlobRequest } from '../blobStore';
import { Format2TooLargeError, MAX_INLINE_FORMAT2_BYTES } from '../chunkedUpload';
import { saveStreamToDisk } from '../saveFile';
import {
  abortMultipartBlob, completeMultipartBlob, downloadEncryptedBlobRange, openMultipartBlob,
  uploadMultipartPart, type BlobTicket, type SignedPart,
} from './wsRelay';

type GetTicket = (blobId: string) => Promise<BlobTicket>;
export interface SharedBlobTransport {
  registerMultipart(blobId: string, sizeBytes: number): Promise<BlobTicket>;
  refreshMultipart: GetTicket;
  getDownloadTicket: GetTicket;
  deleteUnpublished(blobId: string): Promise<void>;
}

type Options = AttachmentSaveOptions & { current?: () => boolean };

function check(opts: Options) {
  opts.signal?.throwIfAborted();
  if (opts.current?.() === false) throw new DOMException('Cancelled', 'AbortError');
}

function expiresSoon(ticket: BlobTicket) {
  return ticket.exp - Date.now() / 1000 < 60;
}

export async function uploadSharedFormat2(
  file: Blob, blobId: string, fileKey: Uint8Array, transport: SharedBlobTransport, opts: Options = {},
) {
  check(opts);
  // Do not reserve quota if the source cannot supply its declared extent.
  if (file.slice(file.size - 1, file.size).size !== 1) throw new BlobDamagedError(blobId);
  const trailer = createChunkedTrailer(file.size);
  const size = chunkedSealedSize(file.size);
  let ticket = await transport.registerMultipart(blobId, size);
  let token: string | undefined;
  async function fresh() {
    check(opts);
    if (expiresSoon(ticket)) ticket = await transport.refreshMultipart(blobId);
    check(opts);
    if (ticket.blobId !== blobId || ticket.sizeBytes !== size) throw new BlobDamagedError(blobId);
    return ticket;
  }
  try {
    token = await openMultipartBlob(await fresh(), opts.signal);
    const parts: SignedPart[] = [];
    const count = partCountFor(file.size);
    for (let n = 1; n <= count; n++) {
      const bytes = await sealChunkedPart(fileKey, blobId, trailer, n, async (start, end) => {
        check(opts);
        return new Uint8Array(await file.slice(start, end).arrayBuffer());
      });
      const part = await retryBlobRequest(async () => uploadMultipartPart(await fresh(), token!, n, bytes, opts.signal), opts);
      parts.push(part);
      opts.onProgress?.(Math.min(n * CHUNKED_PART_BYTES, size) / size);
    }
    await completeMultipartBlob(await fresh(), token, parts, opts.signal);
    token = undefined;
    check(opts);
  } catch (error) {
    if (token) {
      try {
        if (expiresSoon(ticket)) ticket = await transport.refreshMultipart(blobId);
        await abortMultipartBlob(ticket, token);
      } catch { /* R2 expires unfinished uploads. Still release the quota reservation. */ }
    }
    await transport.deleteUnpublished(blobId);
    throw error;
  }
}

export async function streamSharedFormat2(
  blobId: string, fileKey: Uint8Array, getTicket: GetTicket, onChunk: (bytes: Uint8Array) => void | Promise<void>,
  opts: Options & { maxBytes?: number; onSize?: (size: number) => void } = {},
) {
  let ticket: BlobTicket | undefined;
  const range = (start: number, length: number) => retryBlobRequest(async () => {
    check(opts);
    if (!ticket || expiresSoon(ticket)) ticket = await getTicket(blobId);
    check(opts);
    return downloadEncryptedBlobRange(ticket, start, length, opts.signal);
  }, opts);
  const { bytes: tail, total } = await range(-1, CHUNKED_TRAILER_BYTES);
  const trailer = tryParseChunkedTrailer(tail, total);
  if (!trailer || trailer.chunkSize !== CHUNKED_PLAIN_SIZE) throw new BlobDamagedError(blobId);
  const { plainSize, noncePrefix } = trailer;
  opts.onSize?.(plainSize);
  const limit = Math.min(plainSize, opts.maxBytes ?? plainSize);
  const uuid = uuidToBytes(blobId);
  const key = deriveChunkedFileKey(fileKey, trailer.salt, blobId);
  try {
    let read = 0;
    for (let i = 0; i < chunkCountFor(plainSize) && read < limit; i++) {
      const { start, length, isFinal } = chunkSealedRange(i, plainSize);
      const sealed = await range(start, length);
      check(opts);
      if (sealed.total !== total) throw new BlobDamagedError(blobId);
      let plain: Uint8Array;
      try {
        plain = openChunkWithFileKey(key, tail, noncePrefix, uuid, i, isFinal, sealed.bytes);
      } catch {
        throw new BlobDamagedError(blobId);
      }
      const chunk = plain.subarray(0, limit - read);
      await onChunk(chunk);
      read += chunk.length;
      opts.onProgress?.(read / plainSize);
    }
    check(opts);
    return plainSize;
  } finally {
    key.fill(0);
  }
}

export function saveSharedFormat2ToDisk(
  blobId: string, fileKey: Uint8Array, getTicket: GetTicket, filename: string, opts: Options = {},
) {
  return saveStreamToDisk(filename, async sink => {
    await streamSharedFormat2(blobId, fileKey, getTicket, chunk => sink.write(chunk), opts);
  }, { signal: opts.signal });
}

export async function readSharedFormat2Head(
  blobId: string, fileKey: Uint8Array, getTicket: GetTicket, maxBytes: number, opts: Options = {},
) {
  let data: Uint8Array;
  let offset = 0;
  const size = await streamSharedFormat2(blobId, fileKey, getTicket, chunk => {
    data.set(chunk, offset);
    offset += chunk.length;
  }, {
    ...opts, maxBytes,
    onSize(total) {
      const length = Math.min(total, maxBytes);
      if (length > MAX_INLINE_FORMAT2_BYTES) throw new Format2TooLargeError(blobId, total);
      data = new Uint8Array(length);
    },
  });
  return { bytes: data!, size };
}

export async function readSharedFormat2Inline(blobId: string, fileKey: Uint8Array, getTicket: GetTicket, opts: Options = {}) {
  return (await readSharedFormat2Head(blobId, fileKey, getTicket, Infinity, opts)).bytes;
}
