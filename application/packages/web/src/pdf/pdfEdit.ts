/**
 * Pure client-side PDF manipulation on `pdf-lib`.
 *
 * Lazy-only module: never statically imported on the boot path. Every function
 * operates on in-memory bytes so decrypted PDFs never leave the device.
 */
import { PDFDocument, degrees } from 'pdf-lib';
import { cleanFileName } from '../fileNames';

export type PdfRotation = 0 | 90 | 180 | 270;

export type PdfCompressLevel = 'standard' | 'small' | 'tiny';

export type PdfImagePageSize = 'fit' | 'a4' | 'letter';

export type PdfPageOp = {
  /** Index into the `sources` array handed to `buildPdfFromPages`. */
  sourceIndex: number;
  /** Zero-based page index inside that source PDF. */
  pageIndex: number;
  /** Clockwise rotation delta (in degrees) added to the page's current rotation. */
  rotation: PdfRotation;
};

/** Compression presets matching the three levels in Settings > Storage > Images. */
export const PDF_COMPRESS_PRESETS: Record<PdfCompressLevel, { scale: number; quality: number }> = {
  standard: { scale: 1.5, quality: 0.85 },
  small: { scale: 1.25, quality: 0.7 },
  tiny: { scale: 1.0, quality: 0.55 },
};

/** Standard page sizes in PDF points (1/72 inch). */
const PAGE_SIZES: Record<Exclude<PdfImagePageSize, 'fit'>, [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};

const PAGE_MARGIN_PT = 24;

/** Rotate clockwise by 90 degrees. */
export function rotateClockwise(rot: PdfRotation): PdfRotation {
  return ((rot + 90) % 360) as PdfRotation;
}

/**
 * Assemble a new PDF from one or more source PDFs according to `ops`.
 * Covers reorder, rotate, delete, split/extract, and merge in one pass.
 */
export async function buildPdfFromPages(
  sources: readonly Uint8Array[],
  ops: readonly PdfPageOp[],
): Promise<Uint8Array> {
  if (ops.length === 0) {
    throw new Error('Cannot build a PDF with zero pages.');
  }

  const loaded = new Map<number, PDFDocument>();
  const out = await PDFDocument.create();

  for (const op of ops) {
    let src = loaded.get(op.sourceIndex);
    if (!src) {
      const bytes = sources[op.sourceIndex];
      if (!bytes) throw new Error(`Missing source PDF at index ${op.sourceIndex}.`);
      src = await PDFDocument.load(bytes, { ignoreEncryption: true });
      loaded.set(op.sourceIndex, src);
    }
    const pageCount = src.getPageCount();
    if (op.pageIndex < 0 || op.pageIndex >= pageCount) {
      throw new Error(`Page ${op.pageIndex + 1} is out of range (1-${pageCount}).`);
    }
    const [copied] = await out.copyPages(src, [op.pageIndex]);
    if (!copied) throw new Error(`Failed to copy page ${op.pageIndex + 1}.`);
    if (op.rotation !== 0) {
      const current = copied.getRotation().angle;
      const next = ((current + op.rotation) % 360 + 360) % 360;
      copied.setRotation(degrees(next));
    }
    out.addPage(copied);
  }

  return out.save({ useObjectStreams: true });
}

export type RasterizedPdfPage = {
  jpegBytes: Uint8Array;
  /** Logical page width in PDF points (at scale 1). */
  widthPt: number;
  /** Logical page height in PDF points (at scale 1). */
  heightPt: number;
};

/**
 * Assemble a compressed PDF from rasterized JPEG pages, preserving each
 * page's logical dimensions in PDF points so printing stays true to size.
 */
export async function buildCompressedPdf(pages: readonly RasterizedPdfPage[]): Promise<Uint8Array> {
  if (pages.length === 0) {
    throw new Error('Cannot compress a PDF with zero pages.');
  }
  const out = await PDFDocument.create();
  for (const item of pages) {
    const img = await out.embedJpg(item.jpegBytes);
    const w = item.widthPt > 0 ? item.widthPt : img.width;
    const h = item.heightPt > 0 ? item.heightPt : img.height;
    const page = out.addPage([w, h]);
    page.drawImage(img, { x: 0, y: 0, width: w, height: h });
  }
  return out.save({ useObjectStreams: true });
}

export type PdfImageInput = {
  bytes: Uint8Array;
  mime: 'image/jpeg' | 'image/png';
};

/**
 * Bundle one or more JPEG/PNG images into a single PDF.
 * - `fit`: each page matches the image dimensions (no margin).
 * - `a4` / `letter`: centered and scaled to fit inside the page with margin.
 */
export async function imagesToPdfBytes(
  images: readonly PdfImageInput[],
  pageSize: PdfImagePageSize = 'fit',
): Promise<Uint8Array> {
  if (images.length === 0) {
    throw new Error('Cannot create a PDF with zero images.');
  }
  const out = await PDFDocument.create();
  for (const input of images) {
    const img = input.mime === 'image/jpeg'
      ? await out.embedJpg(input.bytes)
      : await out.embedPng(input.bytes);
    if (pageSize === 'fit') {
      const page = out.addPage([img.width, img.height]);
      page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    } else {
      const [pw, ph] = PAGE_SIZES[pageSize];
      const page = out.addPage([pw, ph]);
      const maxW = pw - PAGE_MARGIN_PT * 2;
      const maxH = ph - PAGE_MARGIN_PT * 2;
      const scale = Math.min(maxW / img.width, maxH / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      page.drawImage(img, {
        x: (pw - w) / 2,
        y: (ph - h) / 2,
        width: w,
        height: h,
      });
    }
  }
  return out.save({ useObjectStreams: true });
}

/** Build a clean copy filename like `Contract (edited).pdf` or `Contract (pages 1-2).pdf`. */
export function derivePdfCopyName(originalName: string, suffix: string): string {
  const cleaned = cleanFileName(originalName, 'document.pdf');
  const stem = cleaned.replace(/\.pdf$/i, '').trim() || 'document';
  const cleanSuffix = cleanFileName(suffix, 'copy').trim();
  return cleanSuffix ? `${stem} (${cleanSuffix}).pdf` : `${stem}.pdf`;
}

/** Format a list of 1-based page numbers into compact ranges like `1-3, 5`. */
export function pageRangeLabel(pages1Based: readonly number[]): string {
  const sorted = [...new Set(pages1Based.filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  if (sorted.length === 0) return '';
  const parts: string[] = [];
  let start = sorted[0]!;
  let prev = start;
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!;
    if (cur === prev + 1) {
      prev = cur;
    } else {
      parts.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = cur;
      prev = cur;
    }
  }
  parts.push(start === prev ? `${start}` : `${start}-${prev}`);
  return parts.join(', ');
}
