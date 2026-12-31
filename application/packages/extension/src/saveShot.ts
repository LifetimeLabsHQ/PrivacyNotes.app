/**
 * Cropped screenshot clip: cuts the chosen CSS-pixel rectangle out of the
 * PNG captured before the crop overlay mounted, fits it to one sealed inbox
 * row, and saves it as a single-picture note through `saveClip`.
 */
import type { Clip } from '@notes/clipper';
import type { InboxNewFolder } from '@notes/shared/extension';
import type { CropRect, CropViewport } from './clipStudioWire';
import { fitRow, type Picture } from './pictures';
import { saveClip, type SaveResult } from './save';

export interface CropBox {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

const MIN_EDGE = 4;
const finite = (...values: unknown[]): boolean => values.every((v) => typeof v === 'number' && Number.isFinite(v));
const clamp = (n: number, max: number): number => Math.min(max, Math.max(0, n));

/** Map CSS-pixel crop coordinates to picture pixels; returns null on invalid
 *  geometry, DPR mismatch (>2%), or a selection smaller than 4x4 pixels. */
export function cropBox(
  rect: CropRect,
  viewport: CropViewport,
  dpr: number,
  picture: { width: number; height: number },
): CropBox | null {
  if (!rect || !viewport || !finite(rect.x, rect.y, rect.width, rect.height, viewport.width, viewport.height, dpr)) return null;
  if (dpr < 0.5 || dpr > 8 || viewport.width <= 0 || viewport.height <= 0 || rect.width <= 0 || rect.height <= 0) return null;
  const scale = picture.width / viewport.width;
  if (Math.abs(scale - dpr) > dpr * 0.02) return null;
  const sx = clamp(Math.round(rect.x * scale), picture.width);
  const sy = clamp(Math.round(rect.y * scale), picture.height);
  const sw = clamp(Math.round((rect.x + rect.width) * scale), picture.width) - sx;
  const sh = clamp(Math.round((rect.y + rect.height) * scale), picture.height) - sy;
  return sw >= MIN_EDGE && sh >= MIN_EDGE ? { sx, sy, sw, sh } : null;
}

/** Crop `png` to `rect` and fit it within one sealed inbox row. */
export async function cropShot(png: Uint8Array, rect: CropRect, viewport: CropViewport, dpr: number): Promise<Picture | null> {
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(new Blob([png as BlobPart], { type: 'image/png' }));
    const box = cropBox(rect, viewport, dpr, bitmap);
    if (!box) return null;
    const canvas = new OffscreenCanvas(box.sw, box.sh);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, box.sx, box.sy, box.sw, box.sh, 0, 0, box.sw, box.sh);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return await fitRow({ bytes: new Uint8Array(await blob.arrayBuffer()), type: 'image/png' });
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

/** Build a single-image clip with the page title (or host) as escaped alt text. */
export function shotClip(url: string, title: string): Clip {
  let alt = title.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!alt) {
    try {
      alt = new URL(url).hostname;
    } catch {
      alt = '';
    }
  }
  const safeAlt = alt.replace(/[\\[\]<$=|]/g, (c) => `\\${c}`);
  return {
    title: alt,
    byline: '',
    siteName: '',
    published: '',
    description: '',
    markdown: `![${safeAlt}](pn-clip:0)`,
    images: [{ src: url, alt }],
  };
}

export function saveShot(
  page: { url: string; title: string; incognito?: boolean; tags?: string[]; folder?: string; newFolder?: InboxNewFolder },
  picture: Picture,
): Promise<SaveResult> {
  const clip = shotClip(page.url, page.title);
  return saveClip(
    {
      mode: 'selection',
      url: page.url,
      title: page.title || clip.title,
      clip,
      pictures: true,
      ...(page.tags ? { tags: page.tags } : {}),
      ...(page.folder ? { folder: page.folder } : {}),
      ...(page.newFolder ? { newFolder: page.newFolder } : {}),
    },
    page.incognito === true,
    picture,
  );
}
