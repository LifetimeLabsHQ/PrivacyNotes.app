/**
 * Resumable format 2 multipart upload, streaming chunked download/decryption,
 * and streaming phrase-change re-encryption for large encrypted files (>50 MB).
 *
 * Loaded dynamically so `@notes/shared/chunked-blob` and multipart plumbing
 * stay completely off the boot bundle.
 *
 * Peak memory: ~72 MiB (one 64 MiB sealed multipart part buffer + one 8 MiB
 * plaintext chunk) during upload and re-encryption, and ~16 MiB (one 8 MiB
 * sealed chunk + one 8 MiB plaintext chunk) during streaming download.
 *
 */

import {
  CHUNKED_PART_CHUNKS,
  CHUNKED_PLAIN_SIZE,
  CHUNKED_TRAILER_BYTES,
  chunkCountFor,
  chunkPlainRange,
  chunkSealedRange,
  chunkedSealedSize,
  createChunkedTrailer,
  createSha256HexHasher,
  deriveChunkedFileKey,
  encodeChunkedTrailer,
  openChunkWithFileKey,
  partCountFor,
  partSealedRange,
  sealChunkedPart,
  tryParseChunkedTrailer,
  uuidToBytes,
  type ChunkedTrailer,
} from '@notes/shared/chunked-blob';
import { HEX32_KEY, bytesToHex, hexToBytes } from '@notes/shared';
import { db, type MultipartUploadPart, type MultipartUploadState } from './db';
import { encodeAttachmentHeaderPrefix, MAX_ATTACHMENT_HEADER_BYTES } from './attachmentHeader';
import { attachmentHeaderFits } from './blobBind';
import { BlobDamagedError } from './blobDamaged';
import { BlobError, retryBlobRequest, type BlobBackend, type MultipartCompletePart } from './blobStore';
import { currentKeyEpoch, openWithRingAt } from './keyRing';
import { signInStamp, signedOutSince } from './liveSignIn';
import { abortMultipartRow, openMultipartUpload, STALE_MULTIPART_MS, withMultipartLock } from './multipartCreate';
import { localDataKeyCopy } from './localKey';
import { isServerWriteBlocked } from './syncPause';
import { uploadsHeldForWifi } from './wifiOnly';
import { sha256Hex } from './sha256Hex';
import type { AttachmentMeta, DecryptedAttachment } from './attachmentStore';

/** Largest format 2 file decrypted into a single in-memory Uint8Array (inline preview).
 *  Larger files stream straight to disk via `streamDecryptFormat2` + `saveStreamToDisk`. */
export const MAX_INLINE_FORMAT2_BYTES = 200 * 1000 * 1000;

/** A resume row's key: `k1:` and an HMAC under the local data key. A bare
 *  64-hex key (`HEX32_KEY`) is a row from before that (v0.927.0), which is never resumed. */
const RESUME_KEY_PREFIX = 'k1:';

const utf8 = new TextEncoder();
const utf8Dec = new TextDecoder();

/** Thrown when an inline-memory caller tries to load a very large format 2 blob into RAM. */
export class Format2TooLargeError extends Error {
  constructor(readonly uuid: string, readonly plainSize: number) {
    super(`Attachment (${Math.round(plainSize / (1000 * 1000))} MB) is too large for inline preview - download to disk instead.`);
    this.name = 'Format2TooLargeError';
  }
}

/** Parse and validate the packed attachment header at the start of chunk 0. */
function parseHeaderFromChunk0(
  uuid: string,
  chunk0: Uint8Array,
): { meta: AttachmentMeta; dataOffset: number } {
  if (chunk0.length < 5) throw new BlobDamagedError(uuid);
  const headerLen =
    chunk0[0]! |
    (chunk0[1]! << 8) |
    (chunk0[2]! << 16) |
    (chunk0[3]! << 24);
  if (headerLen < 2 || headerLen > MAX_ATTACHMENT_HEADER_BYTES || 4 + headerLen > chunk0.length) {
    throw new BlobDamagedError(uuid);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8Dec.decode(chunk0.subarray(4, 4 + headerLen)));
  } catch {
    throw new BlobDamagedError(uuid);
  }
  if (!parsed || typeof parsed !== 'object') throw new BlobDamagedError(uuid);
  const raw = parsed as AttachmentMeta & { id?: unknown };
  if (typeof raw.name !== 'string' || typeof raw.mime !== 'string' || typeof raw.size !== 'number') {
    throw new BlobDamagedError(uuid);
  }
  if (!attachmentHeaderFits(uuid, raw)) throw new BlobDamagedError(uuid);
  return {
    meta: { name: raw.name, mime: raw.mime, size: raw.size },
    dataOffset: 4 + headerLen,
  };
}

/** Read a slice `[start, end)` from the virtual plaintext stream `headerPrefix || file`. */
type UploadSource = Pick<File, 'name' | 'size' | 'lastModified'> & {
  slice(start: number, end: number): Pick<Blob, 'arrayBuffer'>;
};

function makePlainReader(headerPrefix: Uint8Array, file: UploadSource): (start: number, end: number) => Promise<Uint8Array> {
  const hLen = headerPrefix.byteLength;
  return async (start: number, end: number): Promise<Uint8Array> => {
    const len = end - start;
    if (len <= 0) return new Uint8Array(0);
    if (end <= hLen) {
      return headerPrefix.slice(start, end);
    }
    if (start >= hLen) {
      const bytes = new Uint8Array(await file.slice(start - hLen, end - hLen).arrayBuffer());
      if (bytes.length !== len) throw new Error('Incomplete file read');
      return bytes;
    }
    const out = new Uint8Array(len);
    const fromHeader = hLen - start;
    out.set(headerPrefix.subarray(start, hLen), 0);
    const fromFile = new Uint8Array(await file.slice(0, end - hLen).arrayBuffer());
    if (fromFile.length !== end - hLen) throw new Error('Incomplete file read');
    out.set(fromFile, fromHeader);
    return out;
  };
}

/** Compute the streaming SHA-256 hex digest of a 1-based part's plaintext chunks (zero full-part buffer). */
async function hashPartPlaintext(
  partNumber: number,
  plainSize: number,
  chunkSize: number,
  partChunks: number,
  readPlainSlice: (start: number, end: number) => Promise<Uint8Array>,
): Promise<string> {
  const range = partSealedRange(partNumber, plainSize, chunkSize, partChunks);
  const hasher = createSha256HexHasher();
  if (range.lastChunk >= range.firstChunk) {
    for (let i = range.firstChunk; i <= range.lastChunk; i++) {
      const pr = chunkPlainRange(i, plainSize, chunkSize);
      if (pr.length > 0) {
        hasher.update(await readPlainSlice(pr.start, pr.end));
      }
    }
  }
  return hasher.digestHex();
}

/**
 * The resume row's values that come from the file (its key and each part's
 * digest) as an HMAC under the local data key, never a bare SHA-256: the
 * table is outside the at-rest seal, and a bare hash lets a copy of the
 * device's files confirm a known file or its name. The resume check
 * needs equality only, on this device, while it is unlocked. Throws with no
 * key, as the account key's absence does.
 */
async function resumeMac(label: string, value: string): Promise<string> {
  const key = localDataKeyCopy();
  if (!key) throw new Error('Sign-out in progress');
  try {
    const k = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = await crypto.subtle.sign('HMAC', k, utf8.encode(`pn-multipart-v1:${label}:${value}`));
    return bytesToHex(new Uint8Array(mac));
  } finally {
    key.fill(0);
  }
}

/** A part's plaintext digest as the resume row stores it, bound to the upload and the part. */
async function partDigest(
  uuid: string,
  partNumber: number,
  plainSize: number,
  chunkSize: number,
  partChunks: number,
  readPlainSlice: (start: number, end: number) => Promise<Uint8Array>,
): Promise<string> {
  const plain = await hashPartPlaintext(partNumber, plainSize, chunkSize, partChunks, readPlainSlice);
  return resumeMac('part', `${uuid}:${partNumber}:${plain}`);
}

export interface ChunkedUploadProgress {
  fraction: number;
  bytesSent: number;
  totalBytes: number;
  /** 1-based part currently uploading (or totalParts once complete). */
  partNumber: number;
  totalParts: number;
  completedParts: number;
  resumed: boolean;
}

export interface ChunkedUploadOptions {
  onProgress?: (fraction: number, info: ChunkedUploadProgress) => void;
  signal?: AbortSignal;
  /** Testing hooks: smaller chunk/part sizes and zero backoff keep unit tests millisecond-fast. */
  chunkSize?: number;
  partChunks?: number;
  backoffMs?: readonly number[];
}

export interface ChunkedUploadResult {
  uuid: string;
  sealedSize: number;
  plainSize: number;
  /** True when the upload resumed an interrupted row from `db.multipartUploads`. */
  resumed: boolean;
}

/**
 * Encrypt and upload a large file in format 2 resumable parts.
 *
 * Resume safety (spec 8.3):
 * - Every part's plaintext digest (keyed, `partDigest`) is written to
 *   `db.multipartUploads` BEFORE sealing/sending that part.
 * - When resuming an interrupted upload for the same file fingerprint, every
 *   previously recorded part's plaintext is re-hashed and compared against the
 *   stored `plainSha256`. If the file changed on disk, the old upload is aborted
 *   and restarted from scratch with a fresh uuid, salt, and noncePrefix so the
 *   same nonce is never reused over different bytes.
 */
export async function uploadChunkedAttachment(
  file: UploadSource,
  meta: AttachmentMeta,
  keyCopy: () => Uint8Array | null,
  backend: BlobBackend,
  opts: ChunkedUploadOptions & { repairId?: string } = {},
): Promise<ChunkedUploadResult> {
  const owner = signInStamp();
  const keyEpoch = currentKeyEpoch();
  const partChunks = opts.partChunks ?? await backend.multipart?.partChunks?.() ?? CHUNKED_PART_CHUNKS;
  const purpose = opts.repairId ? 'repair:' + opts.repairId : 'file';
  const fingerprint = RESUME_KEY_PREFIX + (await resumeMac(purpose, `${file.name}|${file.size}|${file.lastModified}|${meta.mime}`));
  const run = () => transfer(file, meta, keyCopy, backend, opts, owner, keyEpoch, partChunks, fingerprint);
  // Two readers of the same WebDAV resume row must never seal different
  // versions of a part with the same nonce, even after creation has finished.
  return partChunks === 1 || opts.repairId ? withMultipartLock('pn-mp-transfer:' + fingerprint, run) : run();
}

async function transfer(
  file: UploadSource, meta: AttachmentMeta, keyCopy: () => Uint8Array | null, backend: BlobBackend,
  opts: ChunkedUploadOptions & { repairId?: string }, owner: ReturnType<typeof signInStamp>, keyEpoch: number, partChunks: number, fingerprint: string,
): Promise<ChunkedUploadResult> {
  const requireCurrent = () => {
    if (opts.signal?.aborted || signedOutSince(owner) || keyEpoch !== currentKeyEpoch()) {
      throw new DOMException('Upload canceled', 'AbortError');
    }
  };
  const checkUploadPolicy = () => {
    requireCurrent();
    if (isServerWriteBlocked()) throw new Error('Sync is paused - resume sync before uploading large files.');
    if (uploadsHeldForWifi()) throw new Error('Uploads are paused until connected to Wi-Fi.');
  };
  checkUploadPolicy();
  const mp = backend.multipart;
  if (!mp) {
    throw new BlobError('too_large', 'Multipart uploads are not supported on this storage target');
  }

  const chunkSize = opts.chunkSize ?? CHUNKED_PLAIN_SIZE;
  const partBytes = partChunks * (chunkSize + 16);
  // The outer retry and the adapter's own waits can both outlive a policy change.
  const send = <T>(run: () => Promise<T>) => retryBlobRequest(() => {
    checkUploadPolicy();
    return run();
  }, { signal: opts.signal, backoffMs: opts.backoffMs });
  // Expired resume rows (older than 7 days) and rows keyed by a bare SHA-256
  // (v0.927.0, never resumed) are dropped best-effort, each after an abort of
  // its upload: a storage with no lifecycle rule keeps the parts of an upload
  // nobody aborts, and no listing of the app names them again.
  const stale = Date.now() - STALE_MULTIPART_MS;
  const dropped = await db.multipartUploads.filter((r) => r.updatedAt < stale || HEX32_KEY.test(r.fingerprint)).toArray().catch(() => []);
  for (const r of dropped) {
    await abortMultipartRow(r, mp, checkUploadPolicy, fingerprint).catch(() => {});
    requireCurrent();
  }

  // At most one restart if the server dropped an expired uploadId mid-resume.
  for (let restart = 0; restart < 2; restart++) {
    if (opts.signal?.aborted) throw new DOMException('Upload aborted', 'AbortError');

    let state: MultipartUploadState | undefined = await db.multipartUploads.get(fingerprint);
    let headerPrefix: Uint8Array;
    let readPlainSlice: (start: number, end: number) => Promise<Uint8Array>;
    let trailer: ChunkedTrailer;
    let resumed = false;

    if (state) {
      headerPrefix = encodeAttachmentHeaderPrefix(meta, state.uuid);
      const expectedPlain = headerPrefix.byteLength + file.size;
      const expectedSealed = chunkedSealedSize(expectedPlain, chunkSize);
      const expectedParts = partCountFor(expectedPlain, chunkSize, partChunks);
      readPlainSlice = makePlainReader(headerPrefix, file);

      let canResume =
        (!opts.repairId || state.uuid === opts.repairId) &&
        state.plainSize === expectedPlain &&
        state.sealedSize === expectedSealed &&
        state.partSize === partBytes &&
        state.totalParts === expectedParts &&
        state.headerLen === headerPrefix.byteLength &&
        state.saltHex.length === 64 &&
        state.prefixHex.length === 32 &&
        // Spec 8.3: never mix parts sealed under two keys; a row without keyEpoch (older build) starts again.
        state.keyEpoch === currentKeyEpoch();

      if (canResume) {
        // Spec 8.3: verify every previously recorded part's plaintext bytes
        // match the file currently on disk before reusing salt/noncePrefix.
        for (const p of state.parts) {
          if (opts.signal?.aborted) throw new DOMException('Upload aborted', 'AbortError');
          checkUploadPolicy();
          const actualHash = await partDigest(state.uuid, p.partNumber, expectedPlain, chunkSize, partChunks, readPlainSlice);
          if (actualHash !== p.plainSha256 || (partChunks === 1 && mp.verifyPart && p.sealedSha256 &&
            !await send(() => mp.verifyPart!(state!.uuid, state!.uploadId, p.partNumber, p.sealedSha256!, checkUploadPolicy)))) {
            canResume = false;
            break;
          }
        }
      }

      if (canResume) {
        trailer = {
          version: 1,
          chunkSize,
          plainSize: expectedPlain,
          salt: hexToBytes(state.saltHex),
          noncePrefix: hexToBytes(state.prefixHex),
        };
        resumed = true;
      } else {
        // File changed or shape drifted: abort server-side upload and start fresh.
        await mp.abort(state.uuid, state.uploadId, checkUploadPolicy).catch(() => {});
        await db.multipartUploads.delete(fingerprint);
        state = undefined;
      }
    }

    if (!state) {
      state = await openMultipartUpload(fingerprint, keyEpoch, requireCurrent, async uuid => {
        headerPrefix = encodeAttachmentHeaderPrefix(meta, uuid);
        const plainSize = headerPrefix.byteLength + file.size;
        const sealedSize = chunkedSealedSize(plainSize, chunkSize);
        const totalParts = partCountFor(plainSize, chunkSize, partChunks);
        trailer = createChunkedTrailer(plainSize, chunkSize);
        readPlainSlice = makePlainReader(headerPrefix, file);

        const created = await send(() => mp.create(uuid, sealedSize, totalParts, { trailer: encodeChunkedTrailer(trailer), signal: opts.signal, beforeSend: checkUploadPolicy }));

        return {
          fingerprint,
          uuid,
          uploadId: created.uploadId,
          saltHex: bytesToHex(trailer.salt),
          prefixHex: bytesToHex(trailer.noncePrefix),
          plainSize,
          sealedSize,
          partSize: partBytes,
          totalParts,
          headerLen: headerPrefix.byteLength,
          keyEpoch,
          parts: [],
          updatedAt: Date.now(),
        };
      }, opts.repairId);
    }

    const partsByNum = new Map<number, MultipartUploadPart>(state.parts.map((p) => [p.partNumber, p]));
    const plainPerPart = chunkSize * partChunks;
    const emitProgress = (completedParts: number, currentPart: number) => {
      const fraction = state!.totalParts > 0 ? completedParts / state!.totalParts : 1;
      const bytesSent = completedParts >= state!.totalParts
        ? file.size
        : Math.min(file.size, Math.max(0, completedParts * plainPerPart - state!.headerLen));
      opts.onProgress?.(fraction, {
        fraction,
        bytesSent,
        totalBytes: file.size,
        partNumber: Math.min(state!.totalParts, Math.max(1, currentPart)),
        totalParts: state!.totalParts,
        completedParts,
        resumed,
      });
    };
    let completedCount = 0;
    for (const p of partsByNum.values()) {
      if (p.etag && p.sealedSha256) completedCount += 1;
    }
    emitProgress(completedCount, Math.min(state.totalParts, completedCount + 1));

    let uploadExpired = false;

    for (let partNumber = 1; partNumber <= state.totalParts; partNumber++) {
      if (opts.signal?.aborted) throw new DOMException('Upload aborted', 'AbortError');
      checkUploadPolicy();
      const done = partsByNum.get(partNumber);
      // Already included in the initial resume count. Replaying these
      // acknowledgements would move the progress bar backwards.
      if (done?.etag && done.sealedSha256) continue;

      emitProgress(completedCount, partNumber);

      // WebDAV parts contain at most one plaintext chunk. Digest and seal
      // the very same bytes, avoiding a second read through the mobile picker.
      let cached: Uint8Array | undefined;
      const read = partChunks === 1
        ? async (a: number, b: number) => cached ??= await readPlainSlice!(a, b)
        : readPlainSlice!;
      const plainSha256 = await partDigest(state.uuid, partNumber, state.plainSize, chunkSize, partChunks, read);
      if (done && done.plainSha256 !== plainSha256) {
        // File modified mid-upload before this part finished: abort and restart with a fresh nonce.
        await mp.abort(state.uuid, state.uploadId, checkUploadPolicy).catch(() => {});
        await db.multipartUploads.delete(fingerprint);
        uploadExpired = true;
        break;
      }

      // Spec 8.3: commit the part's plaintext digest BEFORE sealing/sending it.
      partsByNum.set(partNumber, { partNumber, plainSha256 });
      state.parts = [...partsByNum.values()].sort((a, b) => a.partNumber - b.partNumber);
      state.updatedAt = Date.now();
      requireCurrent();
      await db.multipartUploads.put(state);
      checkUploadPolicy();

      const passKey = keyCopy();
      if (!passKey) throw new Error('Sign-out in progress');
      let sealedPart: Uint8Array;
      try {
        sealedPart = await sealChunkedPart(passKey, state.uuid, trailer!, partNumber, read, partChunks);
      } finally {
        cached = undefined;
        passKey.fill(0);
      }
      const sealedSha256 = await sha256Hex(sealedPart);

      try {
        const uploaded = await send(() => mp.uploadPart(state!.uuid, state!.uploadId, partNumber, sealedPart, sealedSha256, opts.signal, checkUploadPolicy));
        requireCurrent();
        partsByNum.set(partNumber, {
          partNumber,
          plainSha256,
          sealedSha256,
          etag: uploaded.etag,
          ...(uploaded.receipt !== undefined ? { receipt: uploaded.receipt } : {}),
        });
        state.parts = [...partsByNum.values()].sort((a, b) => a.partNumber - b.partNumber);
        state.updatedAt = Date.now();
        await db.multipartUploads.put(state);
        completedCount = Math.max(completedCount, partNumber);
        emitProgress(completedCount, Math.min(state.totalParts, partNumber + 1));
      } catch (err) {
        // Upload expired server-side (e.g. >24h grant or aborted): abort stale reservation, clear row, and restart once.
        if (err instanceof BlobError && err.kind === 'not_found' && restart === 0) {
          await mp.abort(state.uuid, state.uploadId, checkUploadPolicy).catch(() => {});
          await db.multipartUploads.delete(fingerprint);
          uploadExpired = true;
          break;
        }
        throw err;
      }
    }

    if (uploadExpired) continue;

    const completeParts: MultipartCompletePart[] = [];
    for (let partNumber = 1; partNumber <= state.totalParts; partNumber++) {
      const p = partsByNum.get(partNumber);
      if (!p?.etag || !p.sealedSha256) {
        throw new BlobError('transient', `Missing receipt for part ${partNumber}`);
      }
      completeParts.push({
        partNumber,
        etag: p.etag,
        sha256: p.sealedSha256,
        ...(p.receipt !== undefined ? { receipt: p.receipt } : {}),
      });
    }

    try {
      await send(() => mp.complete(state!.uuid, state!.uploadId, completeParts, opts.signal, checkUploadPolicy));
    } catch (err) {
      if (err instanceof BlobError && err.kind === 'not_found' && restart === 0) {
        await mp.abort(state.uuid, state.uploadId, checkUploadPolicy).catch(() => {});
        await db.multipartUploads.delete(fingerprint);
        continue;
      }
      if (!(err instanceof BlobError && err.kind === 'exists')) throw err;
    }

    requireCurrent();
    await db.multipartUploads.delete(fingerprint);
    requireCurrent();
    emitProgress(state.totalParts, state.totalParts);
    return {
      uuid: state.uuid,
      sealedSize: state.sealedSize,
      plainSize: state.plainSize,
      resumed,
    };
  }

  throw new BlobError('transient', 'Multipart upload could not complete');
}

/** Abort any server-side multipart upload saved for `file` and clear its local resume row. */
export async function abortSavedChunkedUpload(
  file: File,
  meta: AttachmentMeta,
  backend: BlobBackend,
): Promise<boolean> {
  const owner = signInStamp();
  const check = () => { if (signedOutSince(owner)) throw new Error('Sign-out in progress'); };
  const fingerprint = RESUME_KEY_PREFIX + (await resumeMac('file', `${file.name}|${file.size}|${file.lastModified}|${meta.mime}`));
  const state = await db.multipartUploads.get(fingerprint).catch(() => undefined);
  return state ? abortMultipartRow(state, backend.multipart, check) : false;
}

export type Format2Probe =
  | { kind: 'no-range' }
  | { kind: 'missing' }
  | { kind: 'format1'; total: number; wholeBytes?: Uint8Array }
  | { kind: 'format2'; trailer: ChunkedTrailer; trailerBytes: Uint8Array; total: number; wholeBytes?: Uint8Array };

/** Probe the last 80 bytes of an object via HTTP Range to detect format 2 without downloading the body. */
export async function probeFormat2(uuid: string, backend: BlobBackend): Promise<Format2Probe> {
  if (!backend.getRange) return { kind: 'no-range' };
  const tail = await retryBlobRequest(() => backend.getRange!(uuid, `bytes=-${CHUNKED_TRAILER_BYTES}`));
  if (tail === undefined) return { kind: 'no-range' };
  if (tail === null) return { kind: 'missing' };
  const last80 = tail.bytes.length >= CHUNKED_TRAILER_BYTES
    ? tail.bytes.subarray(tail.bytes.length - CHUNKED_TRAILER_BYTES)
    : tail.bytes;
  const trailer = tryParseChunkedTrailer(last80, tail.total);
  if (trailer) {
    return { kind: 'format2', trailer, trailerBytes: new Uint8Array(last80), total: tail.total, ...(tail.whole ? { wholeBytes: tail.bytes } : {}) };
  }
  return { kind: 'format1', total: tail.total, ...(tail.whole ? { wholeBytes: tail.bytes } : {}) };
}

function firstChunkOpener(
  uuid: string,
  uuidBytes: Uint8Array,
  trailer: ChunkedTrailer,
  trailerBytes: Uint8Array,
  isFinal: boolean,
  bytes: Uint8Array,
) {
  return (candidateKey: Uint8Array) => {
    const derived = deriveChunkedFileKey(candidateKey, trailer.salt, uuid);
    try {
      const plain = openChunkWithFileKey(derived, trailerBytes, trailer.noncePrefix, uuidBytes, 0, isFinal, bytes);
      return { plain, derived };
    } catch (err) {
      derived.fill(0);
      throw err;
    }
  };
}

/**
 * Stream-decrypt a format 2 attachment chunk-by-chunk via HTTP Range requests,
 * passing only raw file bytes (header stripped and row-binding verified) to `onChunk`.
 *
 * The file reader holds one sealed and one decrypted chunk at a time.
 */
export async function streamDecryptFormat2(
  uuid: string,
  trailer: ChunkedTrailer,
  trailerBytes: Uint8Array,
  keyCopy: () => Uint8Array | null,
  backend: BlobBackend,
  onChunk: (chunk: Uint8Array) => Promise<void> | void,
  opts: { onProgress?: (fraction: number) => void; onMeta?: (meta: AttachmentMeta) => void; backoffMs?: readonly number[]; signal?: AbortSignal } = {},
): Promise<{ meta: AttachmentMeta; epoch: number }> {
  if (!backend.getRange) {
    throw new BlobError('transient', 'Storage backend does not support range reads');
  }
  const totalChunks = chunkCountFor(trailer.plainSize, trailer.chunkSize);
  const uuidBytes = uuidToBytes(uuid);

  let fileKey: Uint8Array | null = null;
  let openedEpoch = currentKeyEpoch();
  let meta!: AttachmentMeta;

  try {
    for (let i = 0; i < totalChunks; i++) {
      const range = chunkSealedRange(i, trailer.plainSize, trailer.chunkSize);
      const res = await retryBlobRequest(
        () => backend.getRange!(uuid, `bytes=${range.start}-${range.end - 1}`, trailerBytes),
        { backoffMs: opts.backoffMs, signal: opts.signal },
      );
      opts.signal?.throwIfAborted();
      if (!res || res.bytes.length !== range.length) {
        throw new BlobDamagedError(uuid);
      }

      let plainChunk: Uint8Array;
      if (i === 0) {
        const passKey = keyCopy();
        if (!passKey) throw new Error('Sign-out in progress');
        try {
          const open = firstChunkOpener(uuid, uuidBytes, trailer, trailerBytes, range.isFinal, res.bytes);
          const opened = openWithRingAt('sync', passKey, open);
          fileKey = opened.value.derived;
          openedEpoch = opened.epoch;
          plainChunk = opened.value.plain;
        } catch {
          throw new BlobDamagedError(uuid);
        } finally {
          passKey.fill(0);
        }

        const parsed = parseHeaderFromChunk0(uuid, plainChunk);
        if (parsed.meta.size !== trailer.plainSize - parsed.dataOffset) throw new BlobDamagedError(uuid);
        meta = parsed.meta;
        opts.onMeta?.(meta);
        const bodySlice = plainChunk.subarray(parsed.dataOffset);
        if (bodySlice.byteLength > 0) await onChunk(bodySlice);
      } else {
        try {
          plainChunk = openChunkWithFileKey(
            fileKey!,
            trailerBytes,
            trailer.noncePrefix,
            uuidBytes,
            i,
            range.isFinal,
            res.bytes,
          );
        } catch {
          throw new BlobDamagedError(uuid);
        }
        if (plainChunk.byteLength > 0) await onChunk(plainChunk);
      }

      opts.signal?.throwIfAborted();
      opts.onProgress?.((i + 1) / totalChunks);
    }

    return { meta, epoch: openedEpoch };
  } finally {
    fileKey?.fill(0);
  }
}

/**
 * Decrypt a format 2 attachment into memory when it fits under `MAX_INLINE_FORMAT2_BYTES`
 * (e.g. inline preview of a 60-200 MB file). Refuses multi-GB files with `Format2TooLargeError`
 * so the app never OOMs.
 */
export async function decryptFormat2ToMemory(
  uuid: string,
  trailer: ChunkedTrailer,
  trailerBytes: Uint8Array,
  keyCopy: () => Uint8Array | null,
  backend: BlobBackend,
  opts: { backoffMs?: readonly number[] } = {},
): Promise<DecryptedAttachment> {
  if (trailer.plainSize > MAX_INLINE_FORMAT2_BYTES) {
    throw new Format2TooLargeError(uuid, trailer.plainSize);
  }
  const opened = await openFormat2Stream(uuid, trailer, trailerBytes, keyCopy, backend, opts);
  const data = new Uint8Array(opened.meta.size);
  let at = 0;
  for await (const chunk of opened.chunks) {
    data.set(chunk, at);
    at += chunk.byteLength;
  }
  if (at !== data.length) throw new BlobDamagedError(uuid);
  return { meta: opened.meta, data };
}

/**
 * Open a format 2 attachment as a pull-based async generator of plaintext chunks
 * (for streaming full-vault backup exports via `client-zip`).
 *
 * Reads and verifies chunk 0 immediately so `meta` is known up front, then
 * yields chunk 0's body followed by chunks 1..n-1 on demand.
 */
export async function openFormat2Stream(
  uuid: string,
  trailer: ChunkedTrailer,
  trailerBytes: Uint8Array,
  source: (() => Uint8Array | null) | { fromRestore: <T>(open: (key: Uint8Array) => T) => T | null },
  backend: Pick<BlobBackend, 'getRange'>,
  opts: { backoffMs?: readonly number[] } = {},
): Promise<{ meta: AttachmentMeta; chunks: AsyncGenerator<Uint8Array, void, void>; epoch: number | null }> {
  if (!backend.getRange) {
    throw new BlobError('transient', 'Storage backend does not support range reads');
  }
  const totalChunks = chunkCountFor(trailer.plainSize, trailer.chunkSize);
  const uuidBytes = uuidToBytes(uuid);
  const r0 = chunkSealedRange(0, trailer.plainSize, trailer.chunkSize);
  const res0 = await retryBlobRequest(
    () => backend.getRange!(uuid, `bytes=${r0.start}-${r0.end - 1}`, trailerBytes),
    { backoffMs: opts.backoffMs },
  );
  if (!res0 || res0.bytes.length !== r0.length) {
    throw new BlobDamagedError(uuid);
  }

  const passKey = typeof source === 'function' ? source() : null;
  if (typeof source === 'function' && !passKey) throw new Error('Sign-out in progress');
  let epoch: number | null = null;
  let fileKey: Uint8Array;
  let plain0: Uint8Array;
  try {
    const open = firstChunkOpener(uuid, uuidBytes, trailer, trailerBytes, r0.isFinal, res0.bytes);
    // A device restore knows only its phrase and the keys its authenticated lists handed on.
    const result = typeof source === 'function' ? openWithRingAt('sync', passKey!, open)
      : { value: source.fromRestore(open), epoch: null };
    const opened = result.value;
    if (!opened) throw new BlobDamagedError(uuid);
    epoch = result.epoch;
    fileKey = opened.derived;
    plain0 = opened.plain;
  } catch {
    throw new BlobDamagedError(uuid);
  } finally {
    passKey?.fill(0);
  }

  let parsed: { meta: AttachmentMeta; dataOffset: number };
  try {
    parsed = parseHeaderFromChunk0(uuid, plain0);
    if (parsed.meta.size !== trailer.plainSize - parsed.dataOffset) throw new BlobDamagedError(uuid);
  } catch (err) {
    fileKey.fill(0);
    throw err;
  }

  const firstBody = plain0.subarray(parsed.dataOffset);
  async function* iterate(): AsyncGenerator<Uint8Array, void, void> {
    try {
      if (firstBody.byteLength > 0) yield firstBody;
      for (let i = 1; i < totalChunks; i++) {
        const range = chunkSealedRange(i, trailer.plainSize, trailer.chunkSize);
        const res = await retryBlobRequest(
          () => backend.getRange!(uuid, `bytes=${range.start}-${range.end - 1}`, trailerBytes),
          { backoffMs: opts.backoffMs },
        );
        if (!res || res.bytes.length !== range.length) {
          throw new BlobDamagedError(uuid);
        }
        let plainChunk: Uint8Array;
        try {
          plainChunk = openChunkWithFileKey(fileKey, trailerBytes, trailer.noncePrefix, uuidBytes, i, range.isFinal, res.bytes);
        } catch {
          throw new BlobDamagedError(uuid);
        }
        if (plainChunk.byteLength > 0) yield plainChunk;
      }
    } finally {
      fileKey.fill(0);
    }
  }

  return { meta: parsed.meta, chunks: iterate(), epoch };
}

/**
 * Streaming phrase-change re-encryption for a format 2 object.
 *
 * Reads chunk 0 first to check whether the object is already sealed under the
 * current key epoch (returns `'current'` immediately if so). If opened under an
 * earlier ring key, streams chunk-by-chunk decrypt -> re-encrypt under `newKey`
 * with a fresh random salt & noncePrefix (exact same `plainSize`, `chunkSize`,
 * and `sealedSize`), and commits via `backend.multipart` with `{ overwrite: true }`.
 */
export async function reencryptFormat2Object(
  uuid: string,
  trailer: ChunkedTrailer,
  trailerBytes: Uint8Array,
  currentKey: Uint8Array,
  backend: BlobBackend,
  opts: { beforeSend?: () => void; writtenAt?: number; partChunks?: number; backoffMs?: readonly number[] } = {},
): Promise<'current' | 'rewritten'> {
  const epoch = currentKeyEpoch();
  const owner = signInStamp();
  const check = () => {
    opts.beforeSend?.();
    if (signedOutSince(owner) || epoch !== currentKeyEpoch() || isServerWriteBlocked() || uploadsHeldForWifi()) {
      throw new DOMException('Rewrite canceled', 'AbortError');
    }
  };
  const send = <T>(request: () => Promise<T>) => retryBlobRequest(() => { check(); return request(); }, { backoffMs: opts.backoffMs });
  check();
  const mp = backend.multipart;
  if (!backend.getRange || !mp) {
    throw new BlobError('transient', 'Storage backend does not support streaming re-encryption');
  }
  const totalChunks = chunkCountFor(trailer.plainSize, trailer.chunkSize);
  const partChunks = opts.partChunks ?? await mp.partChunks?.() ?? CHUNKED_PART_CHUNKS;
  const uuidBytes = uuidToBytes(uuid);

  // Open chunk 0 with the key ring to check whether it is already current.
  const r0 = chunkSealedRange(0, trailer.plainSize, trailer.chunkSize);
  const c0 = await send(() => backend.getRange!(uuid, `bytes=${r0.start}-${r0.end - 1}`, trailerBytes));
  check();
  if (!c0 || c0.bytes.length !== r0.length) {
    throw new BlobDamagedError(uuid);
  }

  let oldFileKey: Uint8Array | null = null;
  let plain0: Uint8Array;
  let openedEpoch: number;
  try {
    const opened = openWithRingAt(
      'sync',
      currentKey,
      firstChunkOpener(uuid, uuidBytes, trailer, trailerBytes, r0.isFinal, c0.bytes),
      undefined,
      opts.writtenAt,
    );
    oldFileKey = opened.value.derived;
    plain0 = opened.value.plain;
    openedEpoch = opened.epoch;
  } catch {
    throw new BlobDamagedError(uuid);
  }

  // The open rewrite of this file, kept on the device under its own key (an
  // upload's key starts with `k1:`, so uploadChunkedAttachment never reads it).
  // The server holds one open upload per file and drops it only on an abort
  // with this id, a complete, or at 7 days: a rewrite cut off by a closed tab,
  // a lost network or a failed abort would otherwise refuse every next one
  // for 7 days and keep one of the account's open-upload slots.
  const rowKey = `reencrypt:${uuid}`;

  try {
    if (openedEpoch === currentKeyEpoch()) {
      await db.multipartUploads.delete(rowKey).catch(() => {});
      return 'current';
    }

    const cutOff = await db.multipartUploads.get(rowKey).catch(() => undefined);
    if (cutOff) {
      // An upload the server no longer holds answers not_found, which abort takes for done.
      await send(() => mp.abort(uuid, cutOff.uploadId, check));
      check();
      await db.multipartUploads.delete(rowKey).catch(() => {});
    }

    // Re-encrypt with a fresh random salt & noncePrefix (exact same chunkSize and sealedSize).
    const nextTrailer = createChunkedTrailer(trailer.plainSize, trailer.chunkSize);
    const totalSealed = chunkedSealedSize(trailer.plainSize, trailer.chunkSize);
    const totalParts = partCountFor(trailer.plainSize, trailer.chunkSize, partChunks);

    const created = await send(() => mp.create(uuid, totalSealed, totalParts, {
      overwrite: true, previousTrailer: trailerBytes, trailer: encodeChunkedTrailer(nextTrailer), beforeSend: check,
    }));
    check();
    // Before the first part, so the id outlives this tab. The upload id alone:
    // no salt, nonce prefix or part digest, since this upload is never resumed.
    await db.multipartUploads
      .put({
        fingerprint: rowKey,
        uuid,
        uploadId: created.uploadId,
        saltHex: '',
        prefixHex: '',
        plainSize: trailer.plainSize,
        sealedSize: totalSealed,
        partSize: 0,
        totalParts,
        headerLen: 0,
        parts: [],
        updatedAt: Date.now(),
      })
      .catch(() => {});

    const completed: MultipartCompletePart[] = [];
    try {
      // Cache chunk 0's plaintext so part 1 doesn't fetch chunk 0 twice.
      let cachedPlain0: Uint8Array | null = plain0;

      const readPlainChunkSlice = async (start: number, end: number): Promise<Uint8Array> => {
        const chunkIndex = Math.floor(start / trailer.chunkSize);
        const expectedPlain = chunkPlainRange(chunkIndex, trailer.plainSize, trailer.chunkSize);
        if (start !== expectedPlain.start || end !== expectedPlain.end) {
          throw new Error(`Unexpected chunk slice [${start}, ${end}) during format 2 re-encryption`);
        }
        if (chunkIndex === 0 && cachedPlain0) {
          const buf = cachedPlain0;
          cachedPlain0 = null;
          return buf;
        }
        if (chunkIndex >= totalChunks) throw new BlobDamagedError(uuid);
        const sr = chunkSealedRange(chunkIndex, trailer.plainSize, trailer.chunkSize);
        const res = await send(() => backend.getRange!(uuid, `bytes=${sr.start}-${sr.end - 1}`, trailerBytes));
        if (!res || res.bytes.length !== sr.length) throw new BlobDamagedError(uuid);
        try {
          return openChunkWithFileKey(oldFileKey!, trailerBytes, trailer.noncePrefix, uuidBytes, chunkIndex, sr.isFinal, res.bytes);
        } catch {
          throw new BlobDamagedError(uuid);
        }
      };

      for (let partNumber = 1; partNumber <= totalParts; partNumber++) {
        const sealedPart = await sealChunkedPart(currentKey, uuid, nextTrailer, partNumber, readPlainChunkSlice, partChunks);
        const sha = await sha256Hex(sealedPart);
        const uploaded = await send(() => mp.uploadPart(uuid, created.uploadId, partNumber, sealedPart, sha, undefined, check));
        completed.push({
          partNumber,
          etag: uploaded.etag,
          sha256: sha,
          ...(uploaded.receipt !== undefined ? { receipt: uploaded.receipt } : {}),
        });
      }

      await send(() => mp.complete(uuid, created.uploadId, completed, undefined, check));
      check();
      await db.multipartUploads.delete(rowKey).catch(() => {});
      return 'rewritten';
    } catch (err) {
      // An abort that did not land keeps the row: the next pass aborts with it.
      check();
      if (await mp.abort(uuid, created.uploadId, check).then(() => true, () => false)) {
        check();
        await db.multipartUploads.delete(rowKey).catch(() => {});
      }
      throw err;
    }
  } finally {
    oldFileKey?.fill(0);
  }
}
