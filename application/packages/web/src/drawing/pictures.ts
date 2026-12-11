/**
 * Pictures between the encrypted image store and the canvas: decrypted on open,
 * new ones stored via `storePicture`. Kept out of the lazy `DrawingCanvas.tsx`,
 * which must not import NotesView modules.
 */

import { currentImageOptions } from '../imageProcessing';
import { IMAGE_FORMAT_MIME, sniffImageFormat } from '../imageMetadata';
import { IMAGE_REF_PREFIX } from '../mediaRefs';
import { loadEncryptedImageUrl, storePicture } from '../EncryptedImage';

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

/**
 * The picture a `pn:img/<uuid>` reference names, as a data URL with its
 * type, or null when it cannot be read (not here, not on the server, or
 * damaged): the canvas then draws its empty box, never an error.
 */
export async function pictureDataUrl(src: string): Promise<string | null> {
  if (!src.startsWith(IMAGE_REF_PREFIX)) return null;
  const url = await loadEncryptedImageUrl(src.slice(IMAGE_REF_PREFIX.length));
  if (!url) return null;
  try {
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const mime = IMAGE_FORMAT_MIME[sniffImageFormat(bytes)];
    if (!mime) return null;
    return await readAsDataUrl(new Blob([bytes], { type: mime }));
  } catch {
    return null;
  }
}

/**
 * Store a picture for a drawing and answer its reference, or null when the
 * pipeline refused it (it said why, through its own toast or the upsell).
 */
export async function storeDrawingPicture(file: File): Promise<string | null> {
  const stored = await storePicture(file, currentImageOptions());
  return stored ? `${IMAGE_REF_PREFIX}${stored.uuid}` : null;
}

/** A picture the canvas holds only as a data URL, as a file for the pipeline. */
export async function dataUrlToFile(dataUrl: string, name: string): Promise<File> {
  const blob = await (await fetch(dataUrl)).blob();
  return new File([blob], name, { type: blob.type });
}
