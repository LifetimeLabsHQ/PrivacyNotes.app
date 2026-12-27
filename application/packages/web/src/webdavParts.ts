import { bytesToHex, HEX32_KEY, UUID_SHAPE } from '@notes/shared';
import {
  CHUNKED_MAGIC,
  CHUNKED_PART_BYTES,
  CHUNKED_PLAIN_SIZE,
  CHUNKED_SEALED_SIZE,
  CHUNKED_TRAILER_BYTES,
  chunkedSealedSize,
  encodeChunkedTrailer,
  parseChunkedTrailer,
} from '@notes/shared/chunked-blob';
import { BlobError, MAX_SEALED_BYTES, type BlobRangeResult } from './blobStore';
import { BlobDamagedError } from './blobDamaged';
import { sameBytes } from './blobUploadRecovery';
import type { DavPart, DavParts } from './ownStorageNative';
import { type DavEntry, withoutTrailingSlashes } from './webdavListing';

// The complete trailer is already authenticated by every sealed chunk. It
// supplies the generation and all lengths without a second manifest format.
export interface DavManifest {
  folder: DavParts;
  trailer: Uint8Array;
  size: number;
  count: number;
}

export function davManifest(id: string, bytes: Uint8Array): DavManifest | null {
  if (bytes.length !== CHUNKED_TRAILER_BYTES || !sameBytes(bytes.subarray(0, CHUNKED_MAGIC.length), CHUNKED_MAGIC)) return null;
  try {
    const trailer = parseChunkedTrailer(bytes);
    const size = chunkedSealedSize(trailer.plainSize, trailer.chunkSize);
    if (!UUID_SHAPE.test(id) || trailer.chunkSize !== CHUNKED_PLAIN_SIZE || size > MAX_SEALED_BYTES
      || !sameBytes(encodeChunkedTrailer(trailer), bytes)) throw new Error('invalid manifest');
    const folder: DavParts = { kind: 'davParts', id, generation: bytesToHex(trailer.salt) };
    return { folder, trailer: bytes, size, count: Math.ceil(size / CHUNKED_SEALED_SIZE) };
  } catch {
    throw new BlobDamagedError(id);
  }
}

export function davPart({ id, generation }: DavParts, part: number): DavPart {
  return { kind: 'davPart', id, generation, part };
}

export function partLength(m: DavManifest, part: number): number {
  if (!Number.isInteger(part) || part < 1 || part > m.count) throw new BlobDamagedError(m.folder.id);
  return Math.min(CHUNKED_SEALED_SIZE, m.size - (part - 1) * CHUNKED_SEALED_SIZE);
}

// A move may read eight chunks at once. A normal download reads one.
// The final 80 bytes can straddle two parts and always come from the marker.
export async function davRange(
  m: DavManifest, range: string, get: (object: DavPart) => Promise<Uint8Array | null>,
): Promise<BlobRangeResult> {
  const match = /^bytes=(\d*)-(\d+)$/.exec(range);
  const start = match?.[1] ? Number(match[1]) : m.size - Number(match?.[2]);
  const end = match?.[1] ? Number(match[2]) + 1 : m.size;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > m.size || end <= start
      || end - start > CHUNKED_PART_BYTES) throw new BlobError('transient', 'invalid range');
  const tail = m.size - CHUNKED_TRAILER_BYTES;
  if (start >= tail) return { bytes: m.trailer.subarray(start - tail, end - tail), total: m.size, format: 2 };
  let out: Uint8Array | undefined;
  for (let pos = start; pos < Math.min(tail, end);) {
    const part = Math.floor(pos / CHUNKED_SEALED_SIZE) + 1;
    const offset = pos % CHUNKED_SEALED_SIZE;
    const bytes = await get(davPart(m.folder, part));
    if (!bytes || bytes.length !== partLength(m, part)) throw new BlobDamagedError(m.folder.id);
    const len = Math.min(end - pos, tail - pos, bytes.length - offset);
    const chunk = bytes.subarray(offset, offset + len);
    if (len === end - start) return { bytes: chunk, total: m.size, format: 2 };
    out ??= new Uint8Array(end - start);
    out.set(chunk, pos - start);
    pos += len;
  }
  if (end > tail) out!.set(m.trailer.subarray(0, end - tail), tail - start);
  return { bytes: out!, total: m.size, format: 2 };
}

/** Only direct generation folders under this account, independent of server URL style. */
export function generations(account: string, entries: DavEntry[]) {
  const root = entries.find(e => e.folder && withoutTrailingSlashes(e.path).endsWith('/' + account));
  if (!root) throw new BlobError('transient', 'missing account folder');
  const prefix = withoutTrailingSlashes(root.path) + '/';
  const found: { folder: DavParts; modified: string | null }[] = [];
  for (const entry of entries) {
    if (!entry.folder || !entry.path.startsWith(prefix)) continue;
    const name = withoutTrailingSlashes(entry.path.slice(prefix.length));
    const [id, generation, ext] = name.split('.');
    if (ext === 'pn2' && id && generation && UUID_SHAPE.test(id) && HEX32_KEY.test(generation)
        && name === id + '.' + generation + '.pn2') {
      found.push({ folder: { kind: 'davParts', id, generation }, modified: entry.modified });
    }
  }
  return found;
}

/** Refuse foreign children, nested directories, duplicates and ambiguous paths before a collection DELETE. */
export function partsOf(account: string, folder: DavParts, entries: DavEntry[]): Map<number, DavEntry> {
  const base = '/' + account + '/' + folder.id + '.' + folder.generation + '.pn2';
  const root = entries.find(e => e.folder && withoutTrailingSlashes(e.path).endsWith(base));
  if (!root) throw new BlobError('transient', 'missing part folder');
  const prefix = withoutTrailingSlashes(root.path) + '/';
  const parts = new Map<number, DavEntry>();
  for (const entry of entries) {
    if (entry === root) continue;
    const name = entry.path.slice(prefix.length);
    const number = Number(name);
    if (entry.folder || !entry.path.startsWith(prefix) || !/^[1-9]\d{0,2}$/.test(name)
      || number > Math.ceil(MAX_SEALED_BYTES / CHUNKED_SEALED_SIZE) || parts.has(number)) {
      throw new BlobError('transient', 'unexpected part');
    }
    parts.set(number, entry);
  }
  return parts;
}
