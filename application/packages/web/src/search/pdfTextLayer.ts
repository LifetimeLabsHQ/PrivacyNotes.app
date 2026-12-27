import { db } from '../db';
import { isPdf } from '../mediaRefs';
import { nextTask } from '../nextTask';
import { openPdf } from '../PdfPages';
import { memoryLooksLow } from '../plugins/jobs';

/**
 * The text layer of a PDF this device already holds, for search inside files.
 * Opened through PdfPages.tsx, so its hygiene holds (no WebAssembly, the build's
 * own decoders, the one shared worker). Reads the local copy only, never the
 * network, draws nothing (a scanned page is passed over), and yields.
 */

/** A larger file (a format 2 upload) is not read for search. */
export const PDF_TEXT_MAX_BYTES = 15 * 1024 * 1024;
/** A run reads at most this many pages of one file. */
const MAX_PAGES = 300;
const SLICE_MS = 12;

export type PdfTextPage = { page: number; text: string };

/**
 * The pages with text of a cached PDF: null when the file is not on this
 * device or the device says it is low on memory; no pages when the file is
 * too large, not a PDF, will not open or holds no text layer. Throws when
 * `signal` aborts (a lock, a sign-out, a phrase change).
 */
export async function readPdfTextLayer(uuid: string, signal: AbortSignal, maxBytes = PDF_TEXT_MAX_BYTES): Promise<{ pages: PdfTextPage[] } | null> {
  signal.throwIfAborted();
  if (memoryLooksLow()) return null;
  const row = await db.attachmentCache.get(uuid);
  signal.throwIfAborted();
  if (!row) return null;
  if (row.data.byteLength > maxBytes || !isPdf(row.meta.mime, row.meta.name)) return { pages: [] };
  const opened = await openPdf(row.data.slice()).catch(() => null);
  const pages: PdfTextPage[] = [];
  if (!opened) return { pages };
  const { task, doc } = opened;
  try {
    let slice = performance.now();
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      signal.throwIfAborted();
      const page = await doc.getPage(n);
      try {
        const content = await page.getTextContent();
        const text = content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : '')).join('').replace(/[ \t]+\n/g, '\n').trim();
        if (text) pages.push({ page: n, text });
      } finally {
        page.cleanup();
      }
      if (performance.now() - slice > SLICE_MS) {
        await nextTask();
        slice = performance.now();
      }
    }
    signal.throwIfAborted();
    return { pages };
  } finally {
    void task.destroy();
  }
}
