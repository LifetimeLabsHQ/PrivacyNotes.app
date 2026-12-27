/**
 * Bounded reads of the text an importer takes out of a zip.
 *
 * A zip entry declares its uncompressed size in the central directory, and
 * jszip compares that number with the bytes it inflates. The comparison runs
 * at the END of the stream, after every byte has been produced, so a forged
 * small number passes any test made before the inflation, and the work is
 * done by the time the lie is caught. The bound is therefore a running count
 * of the bytes actually produced: the stream is paused and the read refused
 * the moment it passes the limit. The declared size is still read first,
 * because it refuses an honest oversize entry for free.
 *
 * What that bounds is the one place an import can grow without the user
 * seeing it: a few hundred compressed bytes that expand into gigabytes of
 * text. Every text entry is parsed whole on the UI thread, so such an entry
 * freezes the app before any preview appears, and no real export carries a
 * single text file of that size. A picture or file is read through
 * `zipEntryMedia`, bounded by the in-memory per-entry limit. An oversized
 * attachment is skipped rather than refused,
 * because one long video in a journal export must not abort the rest of the
 * import; the importer counts it and says so with `mediaTooLargeWarning`.
 *
 * The UpNote snapshot is compressed twice, a gzip member inside the zip, and
 * the inner layer declares no size, so it is counted the same way.
 *
 * A bound per entry does not bound the file: a backup zip of under 100 KB
 * held a few hundred entries that each stayed under it and together came to
 * 48 MiB of note bodies (beta #155 part 2). So each import also carries one
 * `ImportBudget` across the whole file. `openZip` gives every entry of a zip
 * the same budget and refuses a zip that lists more than `IMPORT_ENTRY_LIMIT`
 * entries; every text read of those entries spends from it, and the import
 * stops once it passes `IMPORT_TEXT_LIMIT`. Media held together for preview
 * has its own limit. Backup verification discards the bytes and backup
 * restoration stores one attachment at a time, so neither spends from it.
 */

import type JSZip from 'jszip';
import { crc32 } from '../imageMetadata';
import { formatBytes } from '../formatBytes';
import i18n from '../i18n';

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:zipEntry.${key}`, options);

/** The most text one zip entry may expand to before the import refuses it. */
export const ZIP_TEXT_ENTRY_LIMIT = 256 * 1024 * 1024;
/** The largest media entry JSZip inflates into RAM at once during archive import.
 *  Kept at 100 MB even though direct uploads support multi-GB streaming, so a
 *  crafted zip cannot expand gigabytes onto the UI thread. */
export const ZIP_MEDIA_ENTRY_LIMIT = 100 * 1000 * 1000;
const IMPORT_MEDIA_LIMIT = 512 * 1024 * 1024;

/**
 * The most text one import may read across the whole file, and the most
 * entries one zip may list. Both sit far above any real export: the largest
 * real backups in the importer lab hold a few tens of MB of text in a few
 * tens of thousands of entries. They bound a crafted file, not a person's.
 */
const IMPORT_TEXT_LIMIT = 1024 * 1024 * 1024;
export const IMPORT_ENTRY_LIMIT = 500_000;

/** The chunked read jszip's own `async()` is built on; absent from its typings. */
type EntryStream = {
  internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>;
};

function declaredSize(entry: JSZip.JSZipObject): number | null {
  const internal = (entry as unknown as { _data?: { uncompressedSize?: number } })._data;
  return typeof internal?.uncompressedSize === 'number' ? internal.uncompressedSize : null;
}

/**
 * A zip that cannot be opened, or an entry that cannot be inflated. The
 * message is a plain sentence for the person; `detail` keeps the reader's own
 * text ("End of data reached ... Corrupted zip ?"), which the import screen
 * shows under it as a technical detail for a bug report (#758).
 */
export class ImportFileError extends Error {
  readonly detail: string;
  constructor(cause: unknown) {
    super(msg('unreadable'));
    this.detail = cause instanceof Error ? cause.message : String(cause);
  }
}

/** Thrown before or during an inflation that would exceed the limit; an importer must not swallow it. */
export class ImportTooLargeError extends Error {}

/** The whole file is past its budget. Never a skip: the import stops. */
export class ImportBudgetError extends ImportTooLargeError {}

/** What one import may read across the whole file (see the header). */
export class ImportBudget {
  private spent = 0;
  private mediaSpent = 0;
  private entries = 0;
  constructor(
    private readonly limit = IMPORT_TEXT_LIMIT,
    private readonly entryLimit = IMPORT_ENTRY_LIMIT,
    private readonly mediaLimit = IMPORT_MEDIA_LIMIT,
  ) {}

  /** Counts `bytes` read; throws once the total passes the limit. */
  spend(bytes: number): void {
    this.spent += bytes;
    if (this.spent > this.limit) throw new ImportBudgetError(msg('importTooLarge', { limit: formatBytes(this.limit) }));
  }

  spendMedia(bytes: number): void {
    this.mediaSpent += bytes;
    if (this.mediaSpent > this.mediaLimit) throw new ImportBudgetError(msg('mediaBudget', { limit: formatBytes(this.mediaLimit) }));
  }

  /** Counts `count` zip entries; throws once the total passes the entry limit. */
  spendEntries(count: number): void {
    if (count > 0) this.entries += count;
    if (this.entries > this.entryLimit) throw new ImportBudgetError(msg('tooManyEntries', { max: this.entryLimit }));
  }
}

/** The budget `openZip` gave each entry of the zip it opened. */
const entryBudgets = new WeakMap<JSZip.JSZipObject, ImportBudget>();

/** One budget for every entry of `zip`, refused past `IMPORT_ENTRY_LIMIT` entries. */
export function budgetZip(zip: JSZip, budget = new ImportBudget(), alreadyCounted = 0): JSZip {
  const entries = Object.values(zip.files);
  budget.spendEntries(Math.max(0, entries.length - alreadyCounted));
  for (const entry of entries) entryBudgets.set(entry, budget);
  return zip;
}

function tooLarge(name: string, limit: number, size?: number): ImportTooLargeError {
  return new ImportTooLargeError(
    size === undefined
      ? msg('entryTooLarge', { name, limit: formatBytes(limit) })
      : msg('entryTooLargeKnown', { name, size: formatBytes(size), limit: formatBytes(limit) }),
  );
}

function refuseOverLimit(entry: JSZip.JSZipObject, limit: number): void {
  const size = declaredSize(entry);
  if (size !== null && size > limit) throw tooLarge(entry.name, limit, size);
}

/**
 * The inflated bytes of one entry, refused past `limit` as they are produced.
 * A refusal pauses the stream, which stops the inflater before its next
 * block; the block in flight still arrives and is dropped, so the overshoot
 * is bounded by what one compressed block can expand to.
 */
function inflateBounded(entry: JSZip.JSZipObject, limit: number, budget?: ImportBudget, mode?: 'checksum' | 'verifyOnly' | 'media'): Promise<Uint8Array<ArrayBuffer>> {
  refuseOverLimit(entry, limit);
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    let settled = false;
    let crc = 0;
    const checkCrc = mode === 'checksum' || mode === 'verifyOnly';
    const stream = (entry as unknown as EntryStream).internalStream('uint8array');
    stream
      .on('data', (chunk) => {
        if (settled) return;
        total += chunk.byteLength;
        if (total > limit) {
          settled = true;
          stream.pause();
          reject(tooLarge(entry.name, limit));
          return;
        }
        try {
          if (mode === 'media') budget?.spendMedia(chunk.byteLength);
          else budget?.spend(chunk.byteLength);
        } catch (err) {
          settled = true;
          stream.pause();
          reject(err);
          return;
        }
        if (checkCrc) crc = crc32(chunk, crc);
        if (mode !== 'verifyOnly') chunks.push(chunk);
      })
      .on('error', (err) => {
        if (settled) return;
        settled = true;
        reject(new ImportFileError(err));
      })
      .on('end', () => {
        if (settled) return;
        settled = true;
        if (checkCrc) {
          const expected = (entry as unknown as { _data?: { crc32?: number } })._data?.crc32;
          // JSZip reads the central directory as signed integers and
          // discards the compressed object of a zero-length file.
          if ((expected === undefined && total !== 0) || (expected !== undefined && crc !== (expected >>> 0))) {
            reject(new ImportFileError('CRC32 mismatch'));
            return;
          }
          if (mode === 'verifyOnly') {
            resolve(new Uint8Array(0));
            return;
          }
        }
        const out = new Uint8Array(total);
        let at = 0;
        for (const chunk of chunks) {
          out.set(chunk, at);
          at += chunk.byteLength;
        }
        resolve(out);
      })
      .resume();
  });
}

/** The text of one entry, refused when it declares or produces more than `limit`. */
export async function zipEntryText(entry: JSZip.JSZipObject, limit = ZIP_TEXT_ENTRY_LIMIT, mode?: 'checksum'): Promise<string> {
  // A byte-order mark stays in the text, which is how jszip's own decoder reads it.
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await inflateBounded(entry, limit, entryBudgets.get(entry), mode));
}

/**
 * The bytes of one entry that is itself a compressed text container (a gzip
 * member, a zip inside the zip), bounded the same way.
 */
export async function zipEntryBytes(entry: JSZip.JSZipObject, limit = ZIP_TEXT_ENTRY_LIMIT): Promise<Uint8Array<ArrayBuffer>> {
  return inflateBounded(entry, limit, entryBudgets.get(entry));
}

/**
 * The bytes of one picture or file, or null when it declares or produces more
 * than the archive media limit. Any other failure still throws. Preview uses
 * `verifyOnly` to check the stream and discard it without allocating a copy.
 */
export async function zipEntryMedia(entry: JSZip.JSZipObject, mode?: 'checksum' | 'verifyOnly'): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    return await inflateBounded(entry, ZIP_MEDIA_ENTRY_LIMIT, mode ? undefined : entryBudgets.get(entry), mode ?? 'media');
  } catch (err) {
    if (err instanceof ImportTooLargeError && !(err instanceof ImportBudgetError)) return null;
    throw err;
  }
}

/** The import warning for the files `zipEntryMedia` skipped. */
export function mediaTooLargeWarning(count: number): string {
  return msg('mediaTooLarge', { count, size: formatBytes(ZIP_MEDIA_ENTRY_LIMIT) });
}

/**
 * Gunzip through the platform's DecompressionStream, decoding and counting the
 * output and refusing past `limit` (`gunzipBounded`). jsdom and some older embedders lack
 * Blob.stream(), so the source is a hand-rolled ReadableStream rather than
 * blob.stream(). The reader is drained by hand rather than through
 * `new Response(stream).text()`, because a throw inside a piped transform
 * reaches that Response as an opaque "Failed to fetch", losing the typed error
 * the caller needs to tell a refusal from a corrupt file.
 */
export async function gunzipText(
  data: Uint8Array<ArrayBuffer>,
  name: string,
  limit = ZIP_TEXT_ENTRY_LIMIT,
): Promise<string> {
  return new TextDecoder().decode(await gunzipBounded(data, name, limit));
}

/**
 * The bytes of one gzip-compressed picture or file (a KeePass attachment), or
 * null when it produces more than the archive media limit, as `zipEntryMedia`.
 * With a `budget`, every byte it produces spends from it, and a spent budget
 * throws instead of skipping.
 */
export async function gunzipMedia(data: Uint8Array<ArrayBuffer>, name: string, budget?: ImportBudget): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    return await gunzipBounded(data, name, ZIP_MEDIA_ENTRY_LIMIT, budget);
  } catch (err) {
    if (err instanceof ImportTooLargeError && !(err instanceof ImportBudgetError)) return null;
    throw err;
  }
}

/** True when a file of this many bytes is past the largest upload. */
export function mediaTooLarge(bytes: number): boolean {
  return bytes > ZIP_MEDIA_ENTRY_LIMIT;
}

async function gunzipBounded(data: Uint8Array<ArrayBuffer>, name: string, limit: number, budget?: ImportBudget): Promise<Uint8Array<ArrayBuffer>> {
  const src = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
  const reader = src.pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw tooLarge(name, limit);
      budget?.spend(value.byteLength);
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}
