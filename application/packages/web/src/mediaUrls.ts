/**
 * A displayable URL for any picture reference a note can hold, for the views
 * that show pictures outside the editor: the viewer, the Files grid and the
 * Files picture picker. Both stores keep their own session cache of decrypted
 * object URLs, so a picture opened from any of them is decrypted once.
 */
import type { AttachmentSaveOptions } from './attachmentStore';
import { fetchLocalPicture, loadEncryptedImageUrl, readEncryptedImageUrl, saveStoredImage } from './EncryptedImage';
import { loadAttachmentUrl, readAttachmentUrl, saveStoredAttachment } from './EncryptedAttachment';
import { FILE_REF_PREFIX, IMAGE_REF_PREFIX, isSharedMediaRef, parseSharedMediaRef, type MediaRef } from './mediaRefs';
import { saveBlob, type SaveResult } from './saveFile';
import { isSameOriginPath } from './sameOriginPath';

/**
 * Null when the blob is neither here nor on the server. Any other source is
 * a path or URL the note already renders as it stands, so it is used as-is.
 */
export async function loadPictureUrl(src: string): Promise<string | null> {
  const shared = parseSharedMediaRef(src);
  if (shared) return shared.kind === 'simg' ? loadEncryptedImageUrl(src) : loadAttachmentUrl(src);
  if (src.startsWith(IMAGE_REF_PREFIX)) return loadEncryptedImageUrl(src.slice(IMAGE_REF_PREFIX.length));
  if (src.startsWith(FILE_REF_PREFIX)) return loadAttachmentUrl(src.slice(FILE_REF_PREFIX.length));
  return src;
}

/** As loadPictureUrl, except that a read that failed throws, so the viewer can say the storage did not answer (fig 9). */
export async function readPictureUrl(src: string): Promise<string | null> {
  const shared = parseSharedMediaRef(src);
  if (shared) return shared.kind === 'simg' ? readEncryptedImageUrl(src) : readAttachmentUrl(src);
  if (src.startsWith(IMAGE_REF_PREFIX)) return readEncryptedImageUrl(src.slice(IMAGE_REF_PREFIX.length));
  if (src.startsWith(FILE_REF_PREFIX)) return readAttachmentUrl(src.slice(FILE_REF_PREFIX.length));
  return src;
}

/**
 * Whether the viewer can save this item: it names a blob one of the stores
 * holds, or a picture the app ships, which a starter note names by its path.
 * Any other address is never fetched, so there is nothing to save. The
 * picture bar in a note follows the same rule (`canSave` in EncryptedImage.tsx).
 */
export function canSaveMedia(ref: MediaRef): boolean {
  return isSharedMediaRef(ref.src) || ref.src.startsWith(FILE_REF_PREFIX) || ref.src.startsWith(IMAGE_REF_PREFIX) || isSameOriginPath(ref.src);
}

/**
 * Save the item under the name the note gives it, which is what its chip
 * saves too; a picture the app ships keeps its file name. Null when the
 * bytes cannot be read.
 */
export async function saveMedia(ref: MediaRef, opts?: AttachmentSaveOptions): Promise<SaveResult | null> {
  const shared = parseSharedMediaRef(ref.src);
  if (shared) return shared.kind === 'simg'
    ? saveStoredImage(ref.src, ref.downloadName || ref.name)
    : saveStoredAttachment(ref.src, ref.downloadName || ref.name, opts);
  if (ref.src.startsWith(IMAGE_REF_PREFIX)) {
    return saveStoredImage(ref.src.slice(IMAGE_REF_PREFIX.length), ref.downloadName || ref.name);
  }
  if (isSameOriginPath(ref.src)) {
    const file = await fetchLocalPicture(ref.src);
    return file ? saveBlob(file, file.name) : null;
  }
  if (!ref.src.startsWith(FILE_REF_PREFIX)) return null;
  return saveStoredAttachment(ref.src.slice(FILE_REF_PREFIX.length), ref.name, opts);
}
