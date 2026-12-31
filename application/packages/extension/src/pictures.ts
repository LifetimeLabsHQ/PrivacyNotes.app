/**
 * A clip's pictures, fetched under the app's per-clip limits (20, 10 MB as
 * downloaded), only types the app stores, no cookies, never from the person's
 * own computer or network (`fetchPublic`). One over the row limit is scaled.
 */
import { CLIP_MAX_PICTURE_BYTES, CLIP_MAX_PICTURES } from '@notes/clipper';
import { base64ToBytes } from '@notes/shared';
import { fetchPublic, readBytesCapped } from './publicFetch';

const TYPES = /^image\/(png|jpeg|gif|webp|avif|bmp)$/;
// A sealed row carries at most 1.5 MiB of base64, so a picture's bytes stay
// under this, with room for its header and the padding.
const ROW_PICTURE_MAX = 1_100_000;
const FETCH_MS = 20_000;

export interface Picture {
  bytes: Uint8Array;
  type: string;
}

/** A confirmed canvas crop travels through the popup's JSON message only.
 *  The inbox gets ordinary picture bytes under the same limits as a download. */
export async function cropPicture(data: string): Promise<Picture | null> {
  const prefix = 'data:image/png;base64,';
  if (typeof data !== 'string' || !data.startsWith(prefix + 'iVBORw0KGgo')) return null;
  if (data.length > prefix.length + 4 * Math.ceil(CLIP_MAX_PICTURE_BYTES / 3)) return null;
  try {
    const bytes = base64ToBytes(data.slice(prefix.length));
    return bytes.length > CLIP_MAX_PICTURE_BYTES ? null : fitRow({ type: 'image/png', bytes });
  } catch {
    return null;
  }
}

async function fetchOne(src: string): Promise<Picture | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_MS);
  try {
    const res = await fetchPublic(src, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl.signal, cache: 'force-cache' });
    if (!res?.ok) return null;
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!TYPES.test(type)) return null;
    const bytes = await readBytesCapped(res, CLIP_MAX_PICTURE_BYTES);
    return bytes?.length ? { bytes, type } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Scale a picture until it fits one row, as a JPEG; null when it cannot. */
export async function fitRow(pic: Picture): Promise<Picture | null> {
  if (pic.bytes.length <= ROW_PICTURE_MAX) return pic;
  try {
    const bitmap = await createImageBitmap(new Blob([pic.bytes as BlobPart], { type: pic.type }));
    for (const edge of [2560, 1920, 1280]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      if (blob.size <= ROW_PICTURE_MAX) return { bytes: new Uint8Array(await blob.arrayBuffer()), type: 'image/jpeg' };
    }
    return null;
  } catch {
    return null;
  }
}

/** The pictures of a clip in page order, null where one was not saved. */
export async function fetchPictures(srcs: string[]): Promise<(Picture | null)[]> {
  const out: (Picture | null)[] = [];
  let total = 0;
  for (let i = 0; i < srcs.length; i++) {
    if (i >= CLIP_MAX_PICTURES || total >= CLIP_MAX_PICTURE_BYTES) {
      out.push(null);
      continue;
    }
    const got = await fetchOne(srcs[i]!);
    if (!got) {
      out.push(null);
      continue;
    }
    total += got.bytes.length;
    out.push(total > CLIP_MAX_PICTURE_BYTES ? null : await fitRow(got));
  }
  return out;
}
