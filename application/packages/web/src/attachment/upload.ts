import type { EditorView } from '@tiptap/pm/view';
import type { AttachmentMeta, AttachmentStore } from '../attachmentStore';
import { formatFileSize, validateAttachment } from '../attachmentValidation';
import { cleanFileName, cleanMimeType } from '../fileNames';
import i18n from '../i18n';
import { currentImageOptions, isSupportedImage, processImage } from '../imageProcessing';
import { estimateBlobBytes } from '../notesViewUtils';
import type { AudioAttrs } from '../plugins/pluginDoors';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { FILE_URI_PREFIX } from './store';

// ------------------------------------------------------------------
// Upload handler
// ------------------------------------------------------------------

type AttachmentUploadContext = {
  isPro: boolean;
  attachmentStore: AttachmentStore;
  onQuotaExceeded?: () => void;
  getQuota?: () => { usedBytes: number; maxBytes: number } | null;
};

let _uploadContext: AttachmentUploadContext | null = null;

export function setAttachmentUploadContext(ctx: AttachmentUploadContext | null) {
  _uploadContext = ctx;
}

/**
 * Checks, prepares and stores one file as an encrypted attachment, without
 * putting it into a note: the size cap, the image switches, the quota, then
 * the store. Null when it was refused (the reason is already shown).
 */
export async function storeAttachment(file: File, opts: AttachmentUploadOptions = {}): Promise<{ uuid: string; meta: AttachmentMeta; uploaded: Promise<void> } | null> {
  if (!_uploadContext) return null;

  // Validate file size (storage-sub holders get a larger per-file cap).
  const maxBytes = _uploadContext.getQuota?.()?.maxBytes ?? 0;
  const validation = validateAttachment(file, _uploadContext.isPro, maxBytes > PRO_BASE_STORAGE_BYTES);
  if (!validation.ok) {
    alert(validation.error);
    return null;
  }

  // An image through the paperclip is still a file chip, but its bytes
  // obey the image switches like every other door, and the chip then names
  // the stored format so a download opens. A picture the module cannot
  // read is stored as it arrived, the way every non-image is. A vault
  // item's file (`keepOriginal`) is always stored as it arrived: a backup
  // QR or a scan of recovery codes wants its own bytes and name.
  let upload = file;
  if (!opts.keepOriginal && isSupportedImage(file)) {
    const processed = await processImage(file, currentImageOptions());
    if (processed.ok) {
      upload = new File([processed.image.data as BlobPart], processed.image.name, { type: processed.image.mime });
    }
  }

  // Pre-flight quota check, incoming file included: the bytes about to be
  // stored plus encryption overhead are the exact cost.
  if (_uploadContext.getQuota) {
    const q = _uploadContext.getQuota();
    if (q && q.usedBytes + estimateBlobBytes(upload.size) > q.maxBytes) {
      _uploadContext.onQuotaExceeded?.();
      return null;
    }
  }

  try {
    return await _uploadContext.attachmentStore.uploadAttachment(upload);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('Quota exceeded')) {
      _uploadContext.onQuotaExceeded?.();
    } else {
      alert(i18n.t('media:attachment.uploadFailed', { message: msg || i18n.t('media:attachment.unknownError') }));
    }
    return null;
  }
}

/** Remove noise: the cleaned recording stored as an attachment of its own, as the chip's new attributes. */
export async function storeAttachmentFile(file: File): Promise<{ attrs: AudioAttrs; uploaded: Promise<void> } | null> {
  const stored = await storeAttachment(file);
  if (!stored) return null;
  return {
    attrs: { src: `${FILE_URI_PREFIX}${stored.uuid}`, filename: stored.meta.name, filesize: formatFileSize(stored.meta.size), mimetype: stored.meta.mime },
    uploaded: stored.uploaded,
  };
}

export async function handleAttachmentUpload(
  file: File,
  view: EditorView,
  opts: AttachmentUploadOptions = {},
): Promise<string | null> {
  const stored = await storeAttachment(file, opts);
  if (!stored) return null;
  const { uuid, meta, uploaded } = stored;

  // The note may have turned read-only, or closed, while the file was
  // stored. Nothing is inserted then; the stored blob is named by no note,
  // and the orphan reconcile (imageGC.ts) reclaims it. A failed background
  // upload then has no node to take out, only a rejection to settle.
  if (!view.editable || view.isDestroyed) {
    uploaded.catch(() => {});
    return null;
  }

  // Insert attachment node. If the cursor is in an empty paragraph,
  // replace it; otherwise insert after the current block. Avoids the
  // "phantom empty paragraph above" that happens when a block node
  // gets inserted at an inline position.
  const { schema } = view.state;
  const attachmentNode = schema.nodes['attachment'];
  if (!attachmentNode) return null;

  const attachmentSrc = `${FILE_URI_PREFIX}${uuid}`;
  const node = attachmentNode.create({
    src: attachmentSrc,
    // A dropped, pasted or picked file is named by whoever made it: the
    // serializer escapes brackets but keeps a line break or `|`, which
    // would end the chip on the next save (as `attachmentLine` cleans it).
    filename: cleanFileName(meta.name, 'Attachment'),
    filesize: formatFileSize(meta.size),
    mimetype: cleanMimeType(meta.mime, 'application/octet-stream'),
  });
  const $pos = view.state.doc.resolve(view.state.selection.to);
  const parentNode = $pos.parent;
  if (
    parentNode.type.name === 'paragraph' &&
    parentNode.content.size === 0 &&
    $pos.depth > 0
  ) {
    const start = $pos.before($pos.depth);
    const end = $pos.after($pos.depth);
    const tr = view.state.tr.replaceWith(start, end, node);
    view.dispatch(tr.scrollIntoView());
  } else {
    const insertAfter = $pos.depth > 0 ? $pos.after($pos.depth) : $pos.pos;
    const tr = view.state.tr.insert(insertAfter, node);
    view.dispatch(tr.scrollIntoView());
  }

  // If the background upload fails permanently, remove the ghost node
  // from the editor so it doesn't persist in the saved note.
  uploaded.catch(() => {
    if (view.isDestroyed) return;
    const { doc, tr } = view.state;
    let found = false;
    doc.descendants((n, pos) => {
      if (found) return false;
      if (n.type.name === 'attachment' && n.attrs.src === attachmentSrc) {
        tr.delete(pos, pos + n.nodeSize);
        found = true;
        return false;
      }
    });
    if (found) view.dispatch(tr);
  });
  return attachmentSrc;
}

/** How one upload treats its file. `keepOriginal` skips the image
 *  switches, so a picture keeps its bytes, name and MIME. */
type AttachmentUploadOptions = { keepOriginal?: boolean };

/** Public entry point for toolbar file picker. Gives the placed chip's `src`, or null when none was placed. */
export async function triggerAttachmentUpload(
  file: File,
  view: EditorView,
  opts: AttachmentUploadOptions = {},
): Promise<string | null> {
  return handleAttachmentUpload(file, view, opts);
}

