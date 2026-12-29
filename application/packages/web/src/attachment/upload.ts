import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { CHUNKED_UPLOAD_THRESHOLD, type AttachmentMeta, type AttachmentStore, type EditorPlaceResult } from '../attachmentStore';
import { formatFileSize, validateAttachment } from '../attachmentValidation';
import { uploadFailure } from '../uploadFailure';
import { cleanFileName, cleanMimeType } from '../fileNames';
import { currentImageOptions, isSupportedImage, processImage } from '../imageProcessing';
import { estimateBlobBytes } from '../notesViewUtils';
import { editorNote, type AudioAttrs } from '../plugins/pluginDoors';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { sharedMediaForView } from '../image/sharedMediaBridge';
import { FILE_URI_PREFIX } from './store';

// ------------------------------------------------------------------
// Upload handler
// ------------------------------------------------------------------

type AttachmentUploadContext = {
  isPro: boolean;
  attachmentStore: AttachmentStore;
  onQuotaExceeded?: () => void;
  getQuota?: () => { usedBytes: number; maxBytes: number } | null;
  onError?: (msg: string) => void;
};

let _uploadContext: AttachmentUploadContext | null = null;

export function setAttachmentUploadContext(ctx: AttachmentUploadContext | null) {
  _uploadContext = ctx;
}

type InternalUploadOptions = AttachmentUploadOptions & {
  noteId?: string;
  place?: (stored: { uuid: string; meta: AttachmentMeta; uploaded: Promise<void> }) => EditorPlaceResult;
};

function reportUploadError(
  ctx: AttachmentUploadContext,
  file: File,
  failure: { error: string; errorCode?: 'storage-full' | 'storage-full-kept' },
  opts: InternalUploadOptions,
) {
  if (ctx.attachmentStore.onEditorUploadError) {
    ctx.attachmentStore.onEditorUploadError(file, {
      ...failure,
      privateName: opts.keepOriginal,
      noteId: opts.noteId,
    });
    return;
  }
  if (failure.errorCode && ctx.onQuotaExceeded) {
    ctx.onQuotaExceeded();
    return;
  }
  ctx.onError?.(failure.error);
}

/**
 * Checks, prepares and stores one file as an encrypted attachment, without
 * putting it into a note: the size cap, the image switches, the quota, then
 * the store. Null when it was refused (the reason is already shown).
 */
export async function storeAttachment(file: File, opts: AttachmentUploadOptions = {}): Promise<{ uuid: string; meta: AttachmentMeta; uploaded: Promise<void> } | null> {
  const res = await storeAttachmentInternal(file, opts);
  return res ? { uuid: res.uuid, meta: res.meta, uploaded: res.uploaded } : null;
}

async function storeAttachmentInternal(
  file: File,
  opts: InternalUploadOptions = {},
): Promise<{ uuid: string; meta: AttachmentMeta; uploaded: Promise<void>; managed?: boolean; src?: string | null } | null> {
  const ctx = _uploadContext;
  if (!ctx) return null;

  // Size checks come before any image read.
  const maxBytes = ctx.getQuota?.()?.maxBytes ?? 0;
  const validation = validateAttachment(file, ctx.isPro, maxBytes > PRO_BASE_STORAGE_BYTES);
  if (!validation.ok) {
    reportUploadError(ctx, file, { error: validation.error }, opts);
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
    if (!processed.ok && processed.tooLarge && currentImageOptions().stripMetadata) {
      reportUploadError(ctx, file, { error: processed.error }, opts);
      return null;
    }
    if (processed.ok) {
      upload = new File([processed.image.data as BlobPart], processed.image.name, { type: processed.image.mime });
    }
  }

  if (ctx !== _uploadContext || opts.signal?.aborted) return null;

  // Large streaming uploads (> 50 MB) run through the Upload Manager so they
  // get a fresh server quota check, sequential queueing, live progress,
  // pause/resume, retry, cancel and closed-note placement.
  if (upload.size > CHUNKED_UPLOAD_THRESHOLD && ctx.attachmentStore.onEditorUpload) {
    if (opts.signal?.aborted) return null;
    const managed = await ctx.attachmentStore.onEditorUpload({
      file: upload,
      privateName: opts.keepOriginal,
      noteId: opts.noteId,
      place: opts.place,
      signal: opts.signal,
    });
    if (!managed || ctx !== _uploadContext || opts.signal?.aborted) return null;
    return { ...managed, managed: true };
  }

  // Pre-flight quota check, incoming file included: the bytes about to be
  // stored plus encryption overhead are the exact cost.
  if (ctx.getQuota) {
    const q = ctx.getQuota();
    if (q && q.usedBytes + estimateBlobBytes(upload.size) > q.maxBytes) {
      const own = await ctx.attachmentStore.inOwnStorage?.();
      if (ctx !== _uploadContext || opts.signal?.aborted) return null;
      if (!own) {
        reportUploadError(ctx, upload, uploadFailure(new Error('Quota exceeded'), false), opts);
        return null;
      }
    }
  }

  if (opts.signal?.aborted) return null;

  try {
    const result = await ctx.attachmentStore.uploadAttachment(upload, { signal: opts.signal });
    if (ctx !== _uploadContext || opts.signal?.aborted) {
      void result.uploaded.catch(() => {});
      return null;
    }
    ctx.attachmentStore.onEditorBackgroundUpload?.({
      file: upload,
      uploaded: result.uploaded,
      privateName: opts.keepOriginal,
      noteId: opts.noteId,
    });
    return result;
  } catch (err) {
    if (ctx !== _uploadContext || opts.signal?.aborted) return null;
    const failure = uploadFailure(err, ctx.attachmentStore.inOwnStorageNow?.() ?? false);
    reportUploadError(ctx, upload, failure, opts);
    return null;
  }
}

/** Remove noise: the cleaned recording stored as an attachment of its own, as the chip's new attributes. */
export async function storeAttachmentFile(file: File, signal?: AbortSignal): Promise<{ attrs: AudioAttrs; uploaded: Promise<void> } | null> {
  const stored = await storeAttachment(file, { signal });
  if (!stored) return null;
  return {
    attrs: { src: `${FILE_URI_PREFIX}${stored.uuid}`, filename: stored.meta.name, filesize: formatFileSize(stored.meta.size), mimetype: stored.meta.mime },
    uploaded: stored.uploaded,
  };
}

function insertAttachmentIntoView(
  view: EditorView,
  stored: { uuid: string; meta: AttachmentMeta; uploaded: Promise<void>; src?: string },
): EditorPlaceResult {
  const { uuid, meta, uploaded } = stored;

  // The note may have turned read-only, or closed, while the file was
  // stored. The Upload Manager can still append to a closed unlocked note;
  // otherwise the orphan reconcile (imageGC.ts) reclaims an unreferenced blob.
  if (view.isDestroyed) {
    void uploaded.catch(() => {});
    return { placed: false, reason: 'closed' };
  }
  if (!view.editable) {
    void uploaded.catch(() => {});
    return { placed: false, reason: 'readonly' };
  }

  // Insert attachment node. If the cursor is in an empty paragraph,
  // replace it; otherwise insert after the current block. Avoids the
  // "phantom empty paragraph above" that happens when a block node
  // gets inserted at an inline position.
  const { schema } = view.state;
  const attachmentNode = schema.nodes['attachment'];
  if (!attachmentNode) {
    void uploaded.catch(() => {});
    return { placed: false, reason: 'closed' };
  }

  const attachmentSrc = stored.src ?? `${FILE_URI_PREFIX}${uuid}`;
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

  return trackAttachment(view, node, uploaded)
    ? { placed: true, src: attachmentSrc }
    : { placed: false, reason: 'closed' };
}

export async function handleAttachmentUpload(
  file: File,
  view: EditorView,
  opts: AttachmentUploadOptions = {},
): Promise<string | null> {
  const host = sharedMediaForView(view);
  if (host !== undefined) {
    if (!host) return null;
    const current = () => host === sharedMediaForView(view) && host.canWrite() && !opts.signal?.aborted && !view.isDestroyed && view.editable;
    if (!current()) return null;
    const stored = await host.uploadAttachment(file, current);
    if (!stored) return null;
    let placed = false;
    try {
      if (!current()) return null;
      placed = insertAttachmentIntoView(view, {
        uuid: stored.blobId, src: stored.src, meta: stored, uploaded: Promise.resolve(),
      }).placed;
      return placed ? stored.src : null;
    } finally {
      if (!placed) await host.rollbackUnplacedBlob(stored.blobId);
    }
  }
  const noteId = editorNote(view) || undefined;
  const place = (stored: { uuid: string; meta: AttachmentMeta; uploaded: Promise<void> }) =>
    insertAttachmentIntoView(view, stored);
  const stored = await storeAttachmentInternal(file, { ...opts, noteId, place });
  if (!stored) return null;
  if (stored.managed) return stored.src ?? null;
  const placed = place(stored);
  return placed.placed ? placed.src : null;
}

export function uniqueNodePosition(doc: ProseMirrorNode, node: ProseMirrorNode): number | undefined {
  let at: number | undefined;
  let matches = 0;
  doc.descendants((child, pos) => {
    if (child === node) {
      at = pos;
      matches++;
    }
  });
  return matches === 1 ? at : undefined;
}

/** Two identical files can share an address. Only the inserted node belongs to this attempt. */
export function trackAttachment(view: EditorView, node: ProseMirrorNode, uploaded: Promise<void>): boolean {
  const position = () => uniqueNodePosition(view.state.doc, node);
  void uploaded.catch((error: unknown) => {
    if ((error as { refusedForGood?: boolean } | null)?.refusedForGood !== true || view.isDestroyed || !view.editable) return;
    const pos = position();
    if (pos !== undefined) view.dispatch(view.state.tr.delete(pos, pos + node.nodeSize));
  });
  return !view.isDestroyed && position() !== undefined;
}

/** How one upload treats its file. `keepOriginal` skips the image
 *  switches, so a picture keeps its bytes, name and MIME. */
type AttachmentUploadOptions = { keepOriginal?: boolean; signal?: AbortSignal };

export { handleAttachmentUpload as triggerAttachmentUpload };

