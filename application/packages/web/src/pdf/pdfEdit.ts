/**
 * Pure client-side PDF manipulation on `pdf-lib`.
 *
 * Lazy-only module: never statically imported on the boot path. Every function
 * operates on in-memory bytes so decrypted PDFs never leave the device.
 */
import { PDFDocument, PDFName, PDFPageLeaf, concatTransformationMatrix, degrees, popGraphicsState, pushGraphicsState, type PDFPage } from 'pdf-lib';
import { extractExif, readOrientation } from '../imageMetadata';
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

export async function pdfHasForm(bytes: Uint8Array): Promise<boolean> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const form = doc.catalog.getAcroForm();
  return Boolean(form?.Fields()?.size() || form?.dict.has(PDFName.of('XFA')));
}

export function losesFormFields(
  pages: readonly PdfPageOp[], formSizes: Record<number, number>, compress: boolean, replaceOriginal: boolean,
): boolean {
  if (!pages.length) return false;
  const source = pages[0]!.sourceIndex;
  if (replaceOriginal && formSizes[0] && source !== 0) return true;
  if (!pages.some(p => formSizes[p.sourceIndex])) return false;
  // The grid never duplicates a page. A permutation of one whole source keeps its catalog.
  return compress || pages.length !== formSizes[source] || pages.some(p => p.sourceIndex !== source);
}

/**
 * Assemble a new PDF from one or more source PDFs according to `ops`.
 * Covers reorder, rotate, delete, split/extract, and merge in one pass.
 */
export async function buildPdfFromPages(
  sources: readonly Uint8Array[],
  ops: readonly PdfPageOp[],
  expected?: { counts: readonly number[]; error: string; mode: 'untouched' | 'edit' | 'extract' },
): Promise<Uint8Array> {
  if (ops.length === 0) {
    throw new Error('Cannot build a PDF with zero pages.');
  }

  const groups = new Map<number, number[]>();
  ops.forEach(({ sourceIndex }, i) => {
    const positions = groups.get(sourceIndex) ?? [];
    positions.push(i);
    groups.set(sourceIndex, positions);
  });

  const load = async (sourceIndex: number) => {
    const bytes = sources[sourceIndex];
    if (!bytes) throw new Error(`Missing source PDF at index ${sourceIndex}.`);
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    if (expected && src.getPageCount() !== expected.counts[sourceIndex]) throw new Error(expected.error);
    return src;
  };
  // Removing every visible tile cannot account for a page the renderer missed.
  if (expected) {
    for (const index of sources.keys()) if (!groups.has(index)) await load(index);
  }
  const out = await PDFDocument.create();
  const pages: PDFPage[] = [];
  for (const [sourceIndex, positions] of groups) {
    const src = await load(sourceIndex);
    const count = src.getPageCount();
    const indices = positions.map(i => ops[i]!.pageIndex);
    for (const index of indices) {
      if (!Number.isInteger(index) || index < 0 || index >= count) throw new Error(`Page ${index + 1} is out of range (1-${count}).`);
    }

    // Editing a whole form needs its catalog. Extract only copies pages, even for All.
    if (expected?.mode !== 'extract' && groups.size === 1 && count === ops.length && new Set(indices).size === count) {
      const original = src.getPages();
      if (!indices.every((index, i) => index === i)) {
        // Reparenting must keep inherited boxes, rotation and resources on the same page.
        for (const page of original) {
          for (const name of PDFPageLeaf.InheritableEntries) {
            const key = PDFName.of(name);
            const value = page.node.getInheritableAttribute(key);
            if (value) page.node.set(key, value);
          }
        }
        for (let i = count - 1; i >= 0; i--) src.removePage(i);
        for (const index of indices) src.addPage(original[index]!);
      } else if (expected?.mode === 'untouched' && ops.every(op => !op.rotation)) {
        return sources[sourceIndex]!;
      }
      indices.forEach((index, i) => rotate(original[index]!, ops[i]!.rotation));
      return src.save({ useObjectStreams: true, updateFieldAppearances: false });
    }

    // Each copyPages call has its own cache for shared fonts and images.
    const copied = await out.copyPages(src, indices);
    positions.forEach((position, i) => { pages[position] = copied[i]!; });
  }
  for (const [i, page] of pages.entries()) {
    rotate(page, ops[i]!.rotation);
    out.addPage(page);
  }
  return out.save({ useObjectStreams: true });
}

function rotate(page: PDFPage, rotation: PdfRotation) {
  if (rotation) page.setRotation(degrees(((page.getRotation().angle + rotation) % 360 + 360) % 360));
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
    const exif = input.mime === 'image/jpeg' ? extractExif(input.bytes) : null;
    const orientation = exif ? readOrientation(exif) ?? 1 : 1;
    const sideways = orientation >= 5 && orientation <= 8;
    const width = sideways ? img.height : img.width;
    const height = sideways ? img.width : img.height;
    const [pw, ph] = pageSize === 'fit' ? [width, height] : PAGE_SIZES[pageSize];
    const page = out.addPage([pw, ph]);
    const scale = pageSize === 'fit' ? 1 : Math.min((pw - PAGE_MARGIN_PT * 2) / width, (ph - PAGE_MARGIN_PT * 2) / height);
    const w = width * scale;
    const h = height * scale;
    const x = (pw - w) / 2;
    const y = (ph - h) / 2;
    if (orientation < 2 || orientation > 8) {
      page.drawImage(img, { x, y, width: w, height: h });
      continue;
    }
    // EXIF uses a top-left origin. Map the JPEG's unit square into PDF's
    // bottom-left coordinates without re-encoding the picture.
    const matrices: [number, number, number, number, number, number][] = [
      [-w, 0, 0, h, x + w, y],
      [-w, 0, 0, -h, x + w, y + h],
      [w, 0, 0, -h, x, y + h],
      [0, -h, -w, 0, x + w, y + h],
      [0, -h, w, 0, x, y + h],
      [0, h, w, 0, x, y],
      [0, h, -w, 0, x + w, y],
    ];
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrices[orientation - 2]!));
    page.drawImage(img, { x: 0, y: 0, width: 1, height: 1 });
    page.pushOperators(popGraphicsState());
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
