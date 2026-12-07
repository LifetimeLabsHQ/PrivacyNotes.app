/**
 * Format 2: chunked authenticated sealing for large encrypted files.
 *
 * Layout of one sealed object:
 *   sealed chunk 0 | sealed chunk 1 | ... | sealed chunk n-1 | trailer (80 bytes)
 *
 * - n >= 1 always: an empty file is one final chunk of 0 plaintext bytes
 *   (16-byte tag + 80-byte trailer = 96 bytes), so the trailer is always
 *   authenticated even for 0-byte files.
 * - Each sealed chunk is `ciphertext || tag (16)` under xchacha20poly1305.
 *   Every chunk except the last holds `chunkSize` (default 8 MiB) plaintext
 *   bytes, so chunk `i` sits at fixed offset `i * (chunkSize + 16)` and a
 *   reader can fetch any chunk with one HTTP Range request.
 * - Trailer (80 bytes, at the end so every multipart part except the last has
 *   the exact fixed size of 8 sealed chunks = 67,108,992 bytes):
 *     "PNC2" (4) | version 1 (1) | reserved zero (3) | chunkSize u32be (4)
 *     | plainSize u64be (8) | salt (32) | noncePrefix (16) | reserved zero (12)
 * - File key: HKDF-SHA256(ikm = accountKey, salt = trailer.salt,
 *                         info = "pn-file-v2" || uuidBytes(16), len = 32)
 * - Chunk nonce: noncePrefix(16) || u64be(chunkIndex)
 * - Chunk AAD: "pn-file-v2"(10) || uuidBytes(16) || u64be(chunkIndex)
 *              || u8(isFinal ? 1 : 0) || trailerBytes(80)
 *
 * Off the boot chunk via `@notes/shared/chunked-blob`.
 * Spec: docs/internal/plans/r2-migration-spec.md (section 8)
 */

import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { UUID_SHAPE } from './crypto.js';

const utf8 = new TextEncoder();

export const CHUNKED_MAGIC = new Uint8Array([0x50, 0x4e, 0x43, 0x32]); // "PNC2"
export const CHUNKED_VERSION = 1;
// Spec: docs/internal/plans/r2-migration-spec.md (section 1, chunk size format 2)
export const CHUNKED_PLAIN_SIZE = 8 * 1024 * 1024; // 8,388,608 bytes (8 MiB)
export const CHUNKED_TAG_BYTES = 16;
export const CHUNKED_SEALED_SIZE = CHUNKED_PLAIN_SIZE + CHUNKED_TAG_BYTES; // 8,388,624 bytes
export const CHUNKED_TRAILER_BYTES = 80;
export const CHUNKED_MIN_SEALED_BYTES = CHUNKED_TAG_BYTES + CHUNKED_TRAILER_BYTES; // 96 bytes
// Spec: docs/internal/plans/r2-migration-spec.md (section 8.3, 8 chunks per multipart part)
export const CHUNKED_PART_CHUNKS = 8;
export const CHUNKED_PART_BYTES = CHUNKED_PART_CHUNKS * CHUNKED_SEALED_SIZE; // 67,108,992 bytes

const MIN_CHUNK_SIZE = 1024;
const MAX_CHUNK_SIZE = 64 * 1024 * 1024;
const DOMAIN = utf8.encode('pn-file-v2'); // 10 bytes

export interface ChunkedTrailer {
  version: 1;
  chunkSize: number;
  plainSize: number;
  salt: Uint8Array;
  noncePrefix: Uint8Array;
}

/** Parse a canonical lowercase UUID string into its 16 raw bytes. */
export function uuidToBytes(uuid: string): Uint8Array {
  if (typeof uuid !== 'string' || !UUID_SHAPE.test(uuid)) {
    throw new Error('Invalid lowercase UUID for format 2 file');
  }
  const hex = uuid.replace(/-/g, '');
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function assertValidChunkSize(chunkSize: number): void {
  if (!Number.isSafeInteger(chunkSize) || chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) {
    throw new Error(`Invalid format 2 chunk size: ${chunkSize}`);
  }
}

function assertValidPlainSize(plainSize: number): void {
  if (!Number.isSafeInteger(plainSize) || plainSize < 0) {
    throw new Error(`Invalid format 2 plaintext size: ${plainSize}`);
  }
}

function writeU64BE(buf: Uint8Array, offset: number, value: number): void {
  const big = BigInt(value);
  const view = new DataView(buf.buffer, buf.byteOffset + offset, 8);
  view.setBigUint64(0, big, false);
}

function readU64BE(buf: Uint8Array, offset: number): number {
  const view = new DataView(buf.buffer, buf.byteOffset + offset, 8);
  const big = view.getBigUint64(0, false);
  if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Format 2 integer exceeds safe range');
  }
  return Number(big);
}

/** Number of chunks for a plaintext of `plainSize` bytes. Always >= 1. */
export function chunkCountFor(plainSize: number, chunkSize = CHUNKED_PLAIN_SIZE): number {
  assertValidPlainSize(plainSize);
  assertValidChunkSize(chunkSize);
  return plainSize === 0 ? 1 : Math.ceil(plainSize / chunkSize);
}

/** Total sealed object size (all sealed chunks + 80-byte trailer). */
export function chunkedSealedSize(plainSize: number, chunkSize = CHUNKED_PLAIN_SIZE): number {
  const chunks = chunkCountFor(plainSize, chunkSize);
  const total = plainSize + chunks * CHUNKED_TAG_BYTES + CHUNKED_TRAILER_BYTES;
  if (!Number.isSafeInteger(total)) {
    throw new Error('Format 2 sealed size overflows safe integer');
  }
  return total;
}

/** Plaintext byte range `[start, end)` of chunk `chunkIndex`. */
export function chunkPlainRange(
  chunkIndex: number,
  plainSize: number,
  chunkSize = CHUNKED_PLAIN_SIZE,
): { start: number; end: number; length: number; isFinal: boolean } {
  const totalChunks = chunkCountFor(plainSize, chunkSize);
  if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= totalChunks) {
    throw new Error(`Chunk index out of range: ${chunkIndex}`);
  }
  const start = chunkIndex * chunkSize;
  const end = Math.min(start + chunkSize, plainSize);
  return { start, end, length: end - start, isFinal: chunkIndex === totalChunks - 1 };
}

/** Sealed byte range `[start, end)` of chunk `chunkIndex` within the object. */
export function chunkSealedRange(
  chunkIndex: number,
  plainSize: number,
  chunkSize = CHUNKED_PLAIN_SIZE,
): { start: number; end: number; length: number; isFinal: boolean } {
  const plain = chunkPlainRange(chunkIndex, plainSize, chunkSize);
  const sealedChunkStride = chunkSize + CHUNKED_TAG_BYTES;
  const start = chunkIndex * sealedChunkStride;
  const length = plain.length + CHUNKED_TAG_BYTES;
  return { start, end: start + length, length, isFinal: plain.isFinal };
}

/** Number of multipart parts (1-based) needed for a format 2 object. */
export function partCountFor(
  plainSize: number,
  chunkSize = CHUNKED_PLAIN_SIZE,
  partChunks = CHUNKED_PART_CHUNKS,
): number {
  const totalSealed = chunkedSealedSize(plainSize, chunkSize);
  const partBytes = partChunks * (chunkSize + CHUNKED_TAG_BYTES);
  return Math.ceil(totalSealed / partBytes);
}

/** Sealed byte range `[start, end)` and chunk coverage of 1-based multipart part `partNumber`. */
export function partSealedRange(
  partNumber: number,
  plainSize: number,
  chunkSize = CHUNKED_PLAIN_SIZE,
  partChunks = CHUNKED_PART_CHUNKS,
): { start: number; end: number; length: number; firstChunk: number; lastChunk: number; includesTrailer: boolean } {
  const totalParts = partCountFor(plainSize, chunkSize, partChunks);
  if (!Number.isSafeInteger(partNumber) || partNumber < 1 || partNumber > totalParts) {
    throw new Error(`Part number out of range: ${partNumber}`);
  }
  const totalSealed = chunkedSealedSize(plainSize, chunkSize);
  const totalChunks = chunkCountFor(plainSize, chunkSize);
  const partBytes = partChunks * (chunkSize + CHUNKED_TAG_BYTES);
  const start = (partNumber - 1) * partBytes;
  const end = Math.min(start + partBytes, totalSealed);
  const firstChunk = (partNumber - 1) * partChunks;
  // Special case: if totalChunks is an exact multiple of partChunks, the
  // 80-byte trailer alone spills into an extra trailing part with no chunks.
  const lastChunk = firstChunk < totalChunks ? Math.min(firstChunk + partChunks - 1, totalChunks - 1) : -1;
  return {
    start,
    end,
    length: end - start,
    firstChunk,
    lastChunk,
    includesTrailer: partNumber === totalParts,
  };
}

/** Generate a fresh format 2 trailer with random 32-byte salt and 16-byte nonce prefix. */
export function createChunkedTrailer(plainSize: number, chunkSize = CHUNKED_PLAIN_SIZE): ChunkedTrailer {
  assertValidPlainSize(plainSize);
  assertValidChunkSize(chunkSize);
  return {
    version: CHUNKED_VERSION,
    chunkSize,
    plainSize,
    salt: randomBytes(32),
    noncePrefix: randomBytes(16),
  };
}

/** Encode a format 2 trailer into its canonical 80-byte representation. */
export function encodeChunkedTrailer(trailer: ChunkedTrailer): Uint8Array {
  if (trailer.version !== CHUNKED_VERSION) throw new Error('Unsupported format 2 version');
  assertValidChunkSize(trailer.chunkSize);
  assertValidPlainSize(trailer.plainSize);
  if (trailer.salt.length !== 32) throw new Error('Format 2 salt must be 32 bytes');
  if (trailer.noncePrefix.length !== 16) throw new Error('Format 2 nonce prefix must be 16 bytes');

  const out = new Uint8Array(CHUNKED_TRAILER_BYTES);
  out.set(CHUNKED_MAGIC, 0);
  out[4] = CHUNKED_VERSION;
  // [5..8) reserved zero
  new DataView(out.buffer, out.byteOffset + 8, 4).setUint32(0, trailer.chunkSize, false);
  writeU64BE(out, 12, trailer.plainSize);
  out.set(trailer.salt, 20);
  out.set(trailer.noncePrefix, 52);
  // [68..80) reserved zero
  return out;
}

/** Parse and strictly validate an 80-byte format 2 trailer. */
export function parseChunkedTrailer(bytes: Uint8Array): ChunkedTrailer {
  if (bytes.length !== CHUNKED_TRAILER_BYTES) {
    throw new Error('Format 2 trailer must be 80 bytes');
  }
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== CHUNKED_MAGIC[i]) throw new Error('Invalid format 2 magic');
  }
  if (bytes[4] !== CHUNKED_VERSION) {
    throw new Error(`Unsupported format 2 version: ${bytes[4]}`);
  }
  if (bytes[5] !== 0 || bytes[6] !== 0 || bytes[7] !== 0) {
    throw new Error('Non-zero reserved header bytes in format 2 trailer');
  }
  for (let i = 68; i < 80; i++) {
    if (bytes[i] !== 0) throw new Error('Non-zero reserved trailing bytes in format 2 trailer');
  }
  const chunkSize = new DataView(bytes.buffer, bytes.byteOffset + 8, 4).getUint32(0, false);
  assertValidChunkSize(chunkSize);
  const plainSize = readU64BE(bytes, 12);
  assertValidPlainSize(plainSize);
  return {
    version: CHUNKED_VERSION,
    chunkSize,
    plainSize,
    salt: bytes.slice(20, 52),
    noncePrefix: bytes.slice(52, 68),
  };
}

/**
 * Inspect the last 80 bytes of an object together with its total sealed length.
 * Returns the parsed trailer only if it is a valid format 2 trailer AND its
 * implied total sealed size equals `totalSealedBytes` exactly.
 */
export function tryParseChunkedTrailer(tail80: Uint8Array, totalSealedBytes: number): ChunkedTrailer | null {
  if (totalSealedBytes < CHUNKED_MIN_SEALED_BYTES || tail80.length !== CHUNKED_TRAILER_BYTES) {
    return null;
  }
  try {
    const trailer = parseChunkedTrailer(tail80);
    return chunkedSealedSize(trailer.plainSize, trailer.chunkSize) === totalSealedBytes ? trailer : null;
  } catch {
    return null;
  }
}

/** Derive the per-upload 32-byte file key via HKDF-SHA256. */
export function deriveChunkedFileKey(accountKey: Uint8Array, salt: Uint8Array, uuid: string): Uint8Array {
  if (accountKey.length !== 32) throw new Error('Account key must be 32 bytes');
  if (salt.length !== 32) throw new Error('Salt must be 32 bytes');
  const uuidBytes = uuidToBytes(uuid);
  const info = new Uint8Array(DOMAIN.length + 16);
  info.set(DOMAIN, 0);
  info.set(uuidBytes, DOMAIN.length);
  return hkdf(sha256, accountKey, salt, info, 32);
}

function buildChunkNonce(noncePrefix: Uint8Array, chunkIndex: number): Uint8Array {
  const nonce = new Uint8Array(24);
  nonce.set(noncePrefix, 0);
  writeU64BE(nonce, 16, chunkIndex);
  return nonce;
}

function buildChunkAad(
  uuidBytes: Uint8Array,
  chunkIndex: number,
  isFinal: boolean,
  trailerBytes: Uint8Array,
): Uint8Array {
  const aad = new Uint8Array(DOMAIN.length + 16 + 8 + 1 + CHUNKED_TRAILER_BYTES);
  let at = 0;
  aad.set(DOMAIN, at); at += DOMAIN.length;
  aad.set(uuidBytes, at); at += 16;
  writeU64BE(aad, at, chunkIndex); at += 8;
  aad[at++] = isFinal ? 1 : 0;
  aad.set(trailerBytes, at);
  return aad;
}

/** Seal one plaintext chunk using an already-derived file key. */
export function sealChunkWithFileKey(
  fileKey: Uint8Array,
  trailerBytes: Uint8Array,
  noncePrefix: Uint8Array,
  uuidBytes: Uint8Array,
  chunkIndex: number,
  isFinal: boolean,
  plainChunk: Uint8Array,
): Uint8Array {
  const nonce = buildChunkNonce(noncePrefix, chunkIndex);
  const aad = buildChunkAad(uuidBytes, chunkIndex, isFinal, trailerBytes);
  return xchacha20poly1305(fileKey, nonce, aad).encrypt(plainChunk);
}

/** Open one sealed chunk using an already-derived file key. Throws on tamper or wrong key. */
export function openChunkWithFileKey(
  fileKey: Uint8Array,
  trailerBytes: Uint8Array,
  noncePrefix: Uint8Array,
  uuidBytes: Uint8Array,
  chunkIndex: number,
  isFinal: boolean,
  sealedChunk: Uint8Array,
): Uint8Array {
  if (sealedChunk.length < CHUNKED_TAG_BYTES) {
    throw new Error('Sealed chunk shorter than authentication tag');
  }
  const nonce = buildChunkNonce(noncePrefix, chunkIndex);
  const aad = buildChunkAad(uuidBytes, chunkIndex, isFinal, trailerBytes);
  return xchacha20poly1305(fileKey, nonce, aad).decrypt(sealedChunk);
}

/**
 * Seal one 1-based multipart part by reading only its plaintext chunks.
 * Peak allocation is one part buffer + one plaintext chunk (~72 MiB at default sizes).
 */
export async function sealChunkedPart(
  accountKey: Uint8Array,
  uuid: string,
  trailer: ChunkedTrailer,
  partNumber: number,
  readPlainSlice: (start: number, end: number) => Promise<Uint8Array> | Uint8Array,
  partChunks = CHUNKED_PART_CHUNKS,
): Promise<Uint8Array> {
  const trailerBytes = encodeChunkedTrailer(trailer);
  const uuidBytes = uuidToBytes(uuid);
  const range = partSealedRange(partNumber, trailer.plainSize, trailer.chunkSize, partChunks);
  const out = new Uint8Array(range.length);
  const fileKey = deriveChunkedFileKey(accountKey, trailer.salt, uuid);
  try {
    let at = 0;
    if (range.lastChunk >= range.firstChunk) {
      for (let i = range.firstChunk; i <= range.lastChunk; i++) {
        const plainRange = chunkPlainRange(i, trailer.plainSize, trailer.chunkSize);
        const plainChunk = plainRange.length === 0 ? new Uint8Array(0) : await readPlainSlice(plainRange.start, plainRange.end);
        if (plainChunk.length !== plainRange.length) {
          throw new Error(`Short plaintext read for chunk ${i}: got ${plainChunk.length}, expected ${plainRange.length}`);
        }
        const sealed = sealChunkWithFileKey(fileKey, trailerBytes, trailer.noncePrefix, uuidBytes, i, plainRange.isFinal, plainChunk);
        out.set(sealed, at);
        at += sealed.length;
      }
    }
    if (range.includesTrailer) {
      out.set(trailerBytes, at);
      at += trailerBytes.length;
    }
    if (at !== out.length) {
      throw new Error(`Part ${partNumber} size mismatch: wrote ${at}, expected ${out.length}`);
    }
    return out;
  } finally {
    fileKey.fill(0);
  }
}

/** Open a single chunk by index from a format 2 object (supports HTTP Range reads). */
export function openChunkedChunk(
  accountKey: Uint8Array,
  uuid: string,
  trailer: ChunkedTrailer,
  trailerBytes: Uint8Array,
  chunkIndex: number,
  sealedChunk: Uint8Array,
): Uint8Array {
  const expected = chunkSealedRange(chunkIndex, trailer.plainSize, trailer.chunkSize);
  if (sealedChunk.length !== expected.length) {
    throw new Error(`Sealed chunk ${chunkIndex} size mismatch: got ${sealedChunk.length}, expected ${expected.length}`);
  }
  const uuidBytes = uuidToBytes(uuid);
  const fileKey = deriveChunkedFileKey(accountKey, trailer.salt, uuid);
  try {
    return openChunkWithFileKey(fileKey, trailerBytes, trailer.noncePrefix, uuidBytes, chunkIndex, expected.isFinal, sealedChunk);
  } finally {
    fileKey.fill(0);
  }
}

/** Seal an in-memory buffer as a format 2 object (tests and small buffers). */
export function sealChunkedBlob(
  plain: Uint8Array,
  accountKey: Uint8Array,
  uuid: string,
  chunkSize = CHUNKED_PLAIN_SIZE,
  trailerOverride?: ChunkedTrailer,
): Uint8Array {
  const trailer = trailerOverride ?? createChunkedTrailer(plain.length, chunkSize);
  if (trailer.plainSize !== plain.length) {
    throw new Error('Trailer plainSize does not match input length');
  }
  const trailerBytes = encodeChunkedTrailer(trailer);
  const uuidBytes = uuidToBytes(uuid);
  const totalChunks = chunkCountFor(plain.length, trailer.chunkSize);
  const out = new Uint8Array(chunkedSealedSize(plain.length, trailer.chunkSize));
  const fileKey = deriveChunkedFileKey(accountKey, trailer.salt, uuid);
  try {
    let at = 0;
    for (let i = 0; i < totalChunks; i++) {
      const { start, end, isFinal } = chunkPlainRange(i, plain.length, trailer.chunkSize);
      const sealed = sealChunkWithFileKey(
        fileKey,
        trailerBytes,
        trailer.noncePrefix,
        uuidBytes,
        i,
        isFinal,
        plain.subarray(start, end),
      );
      out.set(sealed, at);
      at += sealed.length;
    }
    out.set(trailerBytes, at);
    return out;
  } finally {
    fileKey.fill(0);
  }
}

/** Open an in-memory format 2 object, verifying every chunk and exact length. */
export function openChunkedBlob(
  sealed: Uint8Array,
  accountKey: Uint8Array,
  uuid: string,
): Uint8Array {
  if (sealed.length < CHUNKED_MIN_SEALED_BYTES) {
    throw new Error('Format 2 object too short');
  }
  const trailerBytes = sealed.subarray(sealed.length - CHUNKED_TRAILER_BYTES);
  const trailer = parseChunkedTrailer(trailerBytes);
  const expectedSealed = chunkedSealedSize(trailer.plainSize, trailer.chunkSize);
  if (sealed.length !== expectedSealed) {
    throw new Error(`Format 2 length mismatch: got ${sealed.length}, expected ${expectedSealed}`);
  }
  const uuidBytes = uuidToBytes(uuid);
  const totalChunks = chunkCountFor(trailer.plainSize, trailer.chunkSize);
  const out = new Uint8Array(trailer.plainSize);
  const fileKey = deriveChunkedFileKey(accountKey, trailer.salt, uuid);
  try {
    let plainAt = 0;
    for (let i = 0; i < totalChunks; i++) {
      const range = chunkSealedRange(i, trailer.plainSize, trailer.chunkSize);
      const plainChunk = openChunkWithFileKey(
        fileKey,
        trailerBytes,
        trailer.noncePrefix,
        uuidBytes,
        i,
        range.isFinal,
        sealed.subarray(range.start, range.end),
      );
      out.set(plainChunk, plainAt);
      plainAt += plainChunk.length;
    }
    if (plainAt !== trailer.plainSize) {
      throw new Error('Format 2 decrypted size mismatch');
    }
    return out;
  } finally {
    fileKey.fill(0);
  }
}

/** Streaming SHA-256 hex hasher for hashing multi-chunk parts without allocating a single 64 MiB plaintext buffer. */
export function createSha256HexHasher(): { update(chunk: Uint8Array): void; digestHex(): string } {
  const h = sha256.create();
  return {
    update(chunk: Uint8Array) {
      h.update(chunk);
    },
    digestHex() {
      const bytes = h.digest();
      let hex = '';
      for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i]!.toString(16).padStart(2, '0');
      }
      return hex;
    },
  };
}
