/**
 * JSZip reads signed 32-bit offsets. Split archives at 2 GiB and open
 * each part as a small ZIP. Restore reads large stored attachments
 * directly from the selected backup.
 */

import JSZip from 'jszip';
import { budgetZip, IMPORT_ENTRY_LIMIT, ImportBudget, ImportFileError, ImportTooLargeError, ZIP_MEDIA_ENTRY_LIMIT, zipEntryText } from './zipEntry';
import { FILE_SIZE_LIMIT_PRO_APP } from '../attachmentLimits';
import { readBlobRange } from '../attachment/readBlob';
import { isRecord } from '../isRecord';

/** jszip reads an offset as a signed 32-bit number, so this is the first offset it gets wrong. */
const SIGNED_LIMIT = 2 ** 31;
/** WebKit rejects Blob.arrayBuffer() past 100 MiB; route larger Blobs through chunked part reads. */
const BLOB_SINGLE_LOAD_LIMIT = 64 * 1024 * 1024;
/** The span of one part. Each part is copied once while it loads, so this bounds the extra memory. */
const PART_BYTES = 256 * 1024 * 1024;
/** The largest central directory read; a real export of many thousand notes needs a few MB. */
const CENTRAL_DIRECTORY_LIMIT = 256 * 1024 * 1024;

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL_RECORD = 0x02014b50;
const MAX16 = 0xffff;
const MAX32 = 0xffffffff;

type Source = Blob | ArrayBuffer | Uint8Array;
type Read = (start: number, end: number) => Promise<Uint8Array>;
type CentralRecord = { bytes: Uint8Array; offset: number };
export interface StoredZipMedia {
  name: string;
  size: number;
  crc: number;
  read: Read;
}
type Backup = { files: Map<string, StoredZipMedia>; refuse: (name: string, limit?: number) => never };

/** Nested archives share the import's budget. A caller using a fresh budget can pass just its signal. */
export async function openZip(
  input: Source,
  budget: ImportBudget | AbortSignal = new ImportBudget(),
  backup?: Backup,
  signal?: AbortSignal,
): Promise<JSZip> {
  if ('throwIfAborted' in budget) {
    signal = budget;
    budget = new ImportBudget();
  }
  try {
    const size = input instanceof Blob ? input.size : input.byteLength;
    const read = reader(input, signal);
    // Validate the footer and count central-directory records before jszip allocates an entry per header.
    const end = await readEndRecord(read, size);
    let endCount = end.count;
    budget.spendEntries(endCount);
    if (end.centralSize > 0) {
      const records = await countCentralRecords(read, end.scanStart, end.scanEnd);
      if (records > endCount) {
        budget.spendEntries(records - endCount);
        endCount = records;
      }
    }
    const needsParts = size >= SIGNED_LIMIT
      || (backup !== undefined && size > ZIP_MEDIA_ENTRY_LIMIT)
      || (input instanceof Blob && size > BLOB_SINGLE_LOAD_LIMIT);
    const zip = needsParts
      ? await openZipInParts(input, PART_BYTES, backup, end, read)
      : await JSZip.loadAsync(signal && input instanceof Blob ? await read(0, size) : input);
    signal?.throwIfAborted();
    return budgetZip(zip, budget, endCount);
  } catch (err) {
    signal?.throwIfAborted();
    if (isRecord(err) && err.name === 'AbortError') throw err;
    if (err instanceof ImportTooLargeError || err instanceof ImportFileError) throw err;
    throw new ImportFileError(err);
  }
}

/** Raw UTF-8 central-directory entry names in archive order, before JSZip collapses duplicate paths. */
export async function zipCentralEntryNames(input: Source): Promise<string[]> {
  try {
    const size = input instanceof Blob ? input.size : input.byteLength;
    const read = reader(input);
    const { records } = await readCentralDirectory(read, size, CENTRAL_DIRECTORY_LIMIT);
    const decoder = new TextDecoder('utf-8', { fatal: false });
    return records.map(({ bytes }) =>
      decoder.decode(bytes.subarray(46, 46 + view(bytes).getUint16(28, true))),
    );
  } catch (err) {
    if (err instanceof ImportTooLargeError || err instanceof ImportFileError) throw err;
    throw new ImportFileError(err);
  }
}

/** Files only needs names and a possible manifest to offer Import. Opening
 *  every entry would retain an attachment-sized archive before upload. */
export async function inspectZip(input: Source, limit = 8 * 1024 * 1024) {
  const size = input instanceof Blob ? input.size : input.byteLength;
  const read = reader(input);
  const { records, centralStart } = await readCentralDirectory(read, size, limit);
  records.sort((a, b) => a.offset - b.offset);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const names = records.map(({ bytes }) => decoder.decode(bytes.subarray(46, 46 + view(bytes).getUint16(28, true))));
  return {
    names,
    async text(name: string): Promise<string | undefined> {
      const index = names.indexOf(name);
      if (index < 0) return undefined;
      const record = records[index]!;
      const end = nextOffset(records, index + 1, centralStart);
      if (end <= record.offset || end - record.offset > limit || names.lastIndexOf(name) !== index) {
        throw broken('ambiguous or oversized manifest');
      }
      const part = await loadPart(read, [record], record.offset, end);
      const entry = part.file(name);
      if (!entry) throw broken('manifest path mismatch');
      return zipEntryText(entry, limit);
    },
  };
}

/** Exported for the tests, which split a small zip with a small `partBytes`. */
export async function openZipInParts(
  input: Source, partBytes: number, backup?: Backup, footer?: EndRecord, read = reader(input),
): Promise<JSZip> {
  const size = input instanceof Blob ? input.size : input.byteLength;

  const { records, centralStart } = await readCentralDirectory(read, size, CENTRAL_DIRECTORY_LIMIT, footer);
  records.sort((a, b) => a.offset - b.offset);
  const parts: JSZip[] = [];
  const large = (index: number) => backup && view(records[index]!.bytes).getUint32(20, true) > ZIP_MEDIA_ENTRY_LIMIT;
  for (let i = 0; i < records.length; ) {
    const start = records[i]!.offset;
    let j = i + 1;
    if (backup && large(i)) {
      const entry = await storedMedia(read, records[i]!, nextOffset(records, j, centralStart), backup.refuse);
      if (backup.files.has(entry.name)) throw broken('repeated attachment');
      backup.files.set(entry.name, entry);
      i++;
      continue;
    }
    if (backup && nextOffset(records, j, centralStart) - start > partBytes) throw broken('entry span too large');
    // A part ends where the next one starts. A plain zip counts its entries in
    // 16 bits, and jszip takes a full count (0xFFFF) as a sign of ZIP64.
    while (j < records.length && !large(j) && j - i < MAX16 - 1 && nextOffset(records, j + 1, centralStart) - start <= partBytes) j++;
    parts.push(await loadPart(read, records.slice(i, j), start, nextOffset(records, j, centralStart)));
    i = j;
  }
  const zip = parts[0] ?? new JSZip();
  for (const part of parts.slice(1)) Object.assign(zip.files, part.files);
  if (backup) for (const name of backup.files.keys()) if (zip.file(name)) throw broken('ambiguous attachment');
  return zip;
}

// A stored entry has no decompressor and cannot expand. Only our attachment
// folders qualify. Check both file headers and keep each read inside this
// entry, including when a ZIP64 data descriptor follows the file.
async function storedMedia(read: Read, record: CentralRecord, end: number, refuse: Backup['refuse']): Promise<StoredZipMedia> {
  const { bytes, offset } = record;
  const c = view(bytes);
  const length = c.getUint16(28, true);
  const nameBytes = bytes.subarray(46, 46 + length);
  const name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes);
  const flags = c.getUint16(8, true);
  if (c.getUint16(10, true) !== 0 || (flags & ~0x808) ||
      !/^(?:[^/]+\/)?(?:audio|docs|files|video)\/[^/]+$/.test(name) ||
      name.includes('\\') || name.includes('\0') || name.split('/').some(p => p === '.' || p === '..')) refuse(name);
  let compressed = c.getUint32(20, true);
  let size = c.getUint32(24, true);
  if (compressed === MAX32 || size === MAX32) {
    let pos = zip64Field(c, 46 + length, c.getUint16(30, true), (Number(size === MAX32) + Number(compressed === MAX32)) * 8);
    if (size === MAX32) { size = u64(c, pos); pos += 8; }
    if (compressed === MAX32) compressed = u64(c, pos);
  }
  if (size > FILE_SIZE_LIMIT_PRO_APP) refuse(name, FILE_SIZE_LIMIT_PRO_APP);
  if (size !== compressed || size <= ZIP_MEDIA_ENTRY_LIMIT || end - offset < 30 + length + size) throw broken('invalid stored size');
  const header = await read(offset, offset + 30 + length);
  const local = view(header);
  const start = offset + 30 + length + local.getUint16(28, true);
  const crc = c.getUint32(16, true);
  if (local.getUint32(0, true) !== 0x04034b50 || local.getUint16(6, true) !== flags || local.getUint16(8, true) !== 0 ||
      local.getUint16(26, true) !== length || nameBytes.some((b, i) => b !== header[30 + i]) || start + size > end ||
      (!(flags & 8) && (local.getUint32(14, true) !== crc || local.getUint32(18, true) !== c.getUint32(20, true) ||
       local.getUint32(22, true) !== c.getUint32(24, true)))) throw broken('inconsistent local header');
  return { name, size, crc, read: (a, b) => {
    if (a < 0 || b <= a || b > size) throw broken('invalid stored range');
    return read(start + a, start + b);
  } };
}

function reader(input: Source, signal?: AbortSignal): Read {
  const bytes = input instanceof Blob ? null : input instanceof Uint8Array ? input : new Uint8Array(input);
  return async (start, end) => {
    signal?.throwIfAborted();
    const range = bytes ? bytes.subarray(start, end) : await readBlobRange(input as Blob, start, end, signal);
    if (range.byteLength !== end - start) throw broken('short read of ZIP range');
    return range;
  };
}

function nextOffset(records: CentralRecord[], index: number, centralStart: number): number {
  return index < records.length ? records[index]!.offset : centralStart;
}

function broken(what: string): Error {
  return new Error(`Corrupted zip: ${what}`);
}

function view(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

function u64(v: DataView, at: number): number {
  const n = v.getBigUint64(at, true);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw broken('64-bit value out of range');
  return Number(n);
}

type EndRecord = {
  count: number;
  centralSize: number;
  centralStart: number;
  scanStart: number;
  scanEnd: number;
};

/** The end record's entry count and validated central-directory range, ZIP64 included. */
async function readEndRecord(read: Read, size: number): Promise<EndRecord> {
  const tailStart = Math.max(0, size - 22 - MAX16 - 20);
  const tail = await read(tailStart, size);
  const tv = view(tail);
  let at = -1;
  for (let i = tail.length - 4; i >= 0; i--) {
    if (tv.getUint32(i, true) === EOCD) {
      at = i;
      break;
    }
  }
  if (at < 0 || at + 22 > tail.length) throw broken('no end of central directory');
  if (at + 22 + tv.getUint16(at + 20, true) > tail.length) throw broken('end of central directory out of range');
  const eocdOffset = tailStart + at;
  const disk = tv.getUint16(at + 4, true);
  const centralDisk = tv.getUint16(at + 6, true);
  const diskCount = tv.getUint16(at + 8, true);
  let count = tv.getUint16(at + 10, true);
  let centralSize = tv.getUint32(at + 12, true);
  let centralStart = tv.getUint32(at + 16, true);
  let scanEnd = eocdOffset;
  if (
    disk === MAX16 ||
    centralDisk === MAX16 ||
    diskCount === MAX16 ||
    count === MAX16 ||
    centralSize === MAX32 ||
    centralStart === MAX32
  ) {
    const loc = at - 20;
    if (loc < 0 || tv.getUint32(loc, true) !== ZIP64_LOCATOR) throw broken('no ZIP64 locator');
    for (let i = tail.length - 4; i > loc; i--) {
      if (tv.getUint32(i, true) === ZIP64_LOCATOR) throw broken('unexpected ZIP64 locator');
    }
    if (tv.getUint32(loc + 16, true) > 1) throw broken('multi-volume zip is not supported');
    const recordAt = u64(tv, loc + 8);
    if (recordAt + 56 > size) throw broken('ZIP64 end record out of range');
    const rv = view(await read(recordAt, recordAt + 56));
    if (rv.getUint32(0, true) !== ZIP64_EOCD) throw broken('no ZIP64 end record');
    const zip64Size = u64(rv, 4);
    if (zip64Size !== 44 || recordAt + 12 + zip64Size !== tailStart + loc) {
      throw broken('ZIP64 end record out of range');
    }
    count = u64(rv, 32);
    centralSize = u64(rv, 40);
    centralStart = u64(rv, 48);
    scanEnd = recordAt;
  }
  if (centralSize > CENTRAL_DIRECTORY_LIMIT || centralSize > scanEnd || centralStart > scanEnd - centralSize) {
    throw broken('central directory out of range');
  }
  return { count, centralSize, centralStart, scanStart: scanEnd - centralSize, scanEnd };
}

/** Count central-directory records in `[start, end)` so a forged low EOCD count cannot hide extra records from the budget. */
async function countCentralRecords(read: Read, start: number, end: number): Promise<number> {
  const central = await read(start, end);
  const cv = view(central);
  let records = 0;
  let p = 0;
  while (p + 4 <= central.length && cv.getUint32(p, true) === CENTRAL_RECORD) {
    if (p + 46 > central.length) throw broken('central directory record out of range');
    const step = 46 + cv.getUint16(p + 28, true) + cv.getUint16(p + 30, true) + cv.getUint16(p + 32, true);
    if (p + step > central.length) throw broken('central directory record out of range');
    records++;
    if (records > IMPORT_ENTRY_LIMIT) return records;
    p += step;
  }
  return records;
}

async function readCentralDirectory(read: Read, size: number, limit = CENTRAL_DIRECTORY_LIMIT, footer?: EndRecord): Promise<{ records: CentralRecord[]; centralStart: number }> {
  const { count, centralSize, centralStart } = footer ?? await readEndRecord(read, size);

  if (centralSize > limit || count > IMPORT_ENTRY_LIMIT) throw broken('directory too large');
  const central = await read(centralStart, centralStart + centralSize);
  const cv = view(central);
  const records: CentralRecord[] = [];
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > central.length || cv.getUint32(p, true) !== CENTRAL_RECORD) throw broken('bad central directory record');
    const compressedMax = cv.getUint32(p + 20, true) === MAX32;
    const uncompressedMax = cv.getUint32(p + 24, true) === MAX32;
    const nameLength = cv.getUint16(p + 28, true);
    const extraLength = cv.getUint16(p + 30, true);
    const length = 46 + nameLength + extraLength + cv.getUint16(p + 32, true);
    if (p + length > central.length) throw broken('central directory record out of range');
    let offset = cv.getUint32(p + 42, true);
    if (offset === MAX32) offset = zip64Offset(cv, p + 46 + nameLength, extraLength, uncompressedMax, compressedMax);
    if (offset >= centralStart) throw broken('entry offset out of range');
    records.push({ bytes: central.subarray(p, p + length), offset });
    p += length;
  }
  return { records, centralStart };
}

/** The local header offset from a ZIP64 extra field, which lists only the values whose 32-bit field is full. */
function zip64Offset(v: DataView, start: number, length: number, uncompressedMax: boolean, compressedMax: boolean): number {
  const skip = (uncompressedMax ? 8 : 0) + (compressedMax ? 8 : 0);
  return u64(v, zip64Field(v, start, length, skip + 8) + skip);
}

function zip64Field(v: DataView, start: number, length: number, required: number): number {
  for (let q = start; q + 4 <= start + length; ) {
    const id = v.getUint16(q, true);
    const fieldLength = v.getUint16(q + 2, true);
    if (id === 0x0001) {
      if (required > fieldLength || q + 4 + fieldLength > start + length) break;
      return q + 4;
    }
    q += 4 + fieldLength;
  }
  throw broken('incomplete ZIP64 field');
}

async function loadPart(read: Read, records: CentralRecord[], start: number, end: number): Promise<JSZip> {
  const centralLength = records.reduce((sum, r) => sum + r.bytes.length, 0);
  if (end <= start || end - start + centralLength + 22 >= SIGNED_LIMIT) throw broken('entry out of range');
  const out = new Uint8Array(end - start + centralLength + 22);
  out.set(await read(start, end), 0);
  const ov = view(out);
  let at = end - start;
  for (const r of records) {
    out.set(r.bytes, at);
    // The entry's offset inside this part; a full ZIP64 field becomes a plain one, so jszip skips the extra.
    ov.setUint32(at + 42, r.offset - start, true);
    at += r.bytes.length;
  }
  ov.setUint32(at, EOCD, true);
  ov.setUint16(at + 8, records.length, true);
  ov.setUint16(at + 10, records.length, true);
  ov.setUint32(at + 12, centralLength, true);
  ov.setUint32(at + 16, end - start, true);
  return JSZip.loadAsync(out);
}
