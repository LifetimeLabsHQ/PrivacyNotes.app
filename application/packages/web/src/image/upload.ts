import { PluginKey } from '@tiptap/pm/state';
import type { ResolvedPos } from '@tiptap/pm/model';
import type { DecorationSet, EditorView } from '@tiptap/pm/view';
import { validateAttachment } from '../attachmentValidation';
import i18n from '../i18n';
import { IMAGE_FIT_PX, currentImageOptions, processImage, shouldSuggestPhotoLocation, type ImageOptions } from '../imageProcessing';
import type { ImageStore } from '../imageStore';
import { isBoard, isColumn } from '../kanban';
import type { MediaRef } from '../mediaRefs';
import { estimateBlobBytes } from '../notesViewUtils';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { IMAGE_URI_PREFIX } from './store';

// ------------------------------------------------------------------
// Image upload handler - called on paste/drop/toolbar
// ------------------------------------------------------------------

type ImageUploadContext = {
  imageStore: ImageStore;
  /** Picks the per-file tier cap for a picture stored as it arrived. */
  isPro: boolean;
  /** Called when an image upload would exceed the storage quota. */
  onQuotaExceeded?: () => void;
  /** Returns current quota usage + limits. Null if not available yet. */
  getQuota?: () => { usedBytes: number; maxBytes: number } | null;
  /** Called with a user-visible error message when upload fails. */
  onError?: (msg: string) => void;
  /** Called with a user-visible notice that is not an error. */
  onNotice?: (msg: string) => void;
};

let _uploadContext: ImageUploadContext | null = null;

export function setImageUploadContext(ctx: ImageUploadContext | null) {
  _uploadContext = ctx;
}

export function getUploadContext(): ImageUploadContext | null {
  return _uploadContext;
}

// ------------------------------------------------------------------
// Upload placeholder management via ProseMirror decorations
// ------------------------------------------------------------------

export const imageUploadPluginKey = new PluginKey('imageUpload');

let _placeholderId = 0;

export function nextPlaceholderId(): string {
  return `upload-${++_placeholderId}`;
}

/** Dispatch a meta action to add/remove upload placeholders. */
function addPlaceholder(view: EditorView, pos: number, fileName: string): string {
  const id = `upload-${++_placeholderId}`;
  const tr = view.state.tr;
  tr.setMeta(imageUploadPluginKey, { type: 'add', id, pos, fileName });
  view.dispatch(tr);
  return id;
}

export function removePlaceholder(view: EditorView, id: string) {
  const tr = view.state.tr;
  tr.setMeta(imageUploadPluginKey, { type: 'remove', id });
  view.dispatch(tr);
}

/** Find the current document position of a placeholder decoration. */
export function findPlaceholderPos(view: EditorView, id: string): number | null {
  const decos = imageUploadPluginKey.getState(view.state) as DecorationSet | undefined;
  if (!decos) return null;
  const found = decos.find(undefined, undefined, (spec) => spec.id === id);
  return found.length > 0 ? found[0]!.from : null;
}

/**
 * The picture pipeline with no document around it: gates, encryption and
 * store. Every door shares it, so a contact photo obeys the same rules and
 * toast as a pasted one. `onAccepted` runs after the gates, before the decode
 * (the editor's placeholder); the caller cleans that up whatever this returns.
 */
export async function storePicture(
  file: File,
  opts: ImageOptions,
  onAccepted?: () => void,
): Promise<{ uuid: string; name: string; bytes: number } | null> {
  const out = await storePictureWithOutcome(file, opts, onAccepted);
  return 'uuid' in out ? out : null;
}

/**
 * Runs the picture pipeline and surfaces the same quota/error toasts as
 * `storePicture`, while returning the outcome so callers (like the phone share
 * inbox) can tell a permanent refusal (too large, unreadable) from a failure
 * that can pass (storage full, auth tearing down).
 */
export async function storePictureWithOutcome(
  file: File,
  opts: ImageOptions,
  onAccepted?: () => void,
  reserved = 0,
): Promise<PipelineOutcome> {
  const out = await runPicturePipeline(file, opts, onAccepted, reserved);
  if ('uuid' in out) return out;
  if (out.failure === 'storage') _uploadContext?.onQuotaExceeded?.();
  else if (out.message) {
    console.error('[image]', out.message);
    _uploadContext?.onError?.(out.message);
  }
  return out;
}

/**
 * The same pipeline for a clipped page's pictures: no toast, the failure
 * reason comes back. A stranger's picture is always decoded and drawn again,
 * whatever the space saver says, so fake picture bytes are refused. `reserved`
 * is what this clip stored already; quota counts an upload only on arrival.
 */
export async function storePictureQuietly(
  file: File,
  reserved: number,
): Promise<{ uuid: string; stored: number; bytes?: number; mimeType?: string } | { failure: 'storage' | 'failed' }> {
  const opts = currentImageOptions();
  const out = await runPicturePipeline(file, { ...opts, fitBox: opts.fitBox ?? IMAGE_FIT_PX, redraw: true }, undefined, reserved);
  return 'uuid' in out
    ? { uuid: out.uuid, stored: estimateBlobBytes(out.bytes), bytes: out.bytes, mimeType: out.mime }
    : { failure: out.failure };
}

type PipelineOutcome =
  | { uuid: string; name: string; bytes: number; mime: string }
  | { failure: 'storage' | 'failed'; message?: string; refused?: boolean };

async function runPicturePipeline(file: File, opts: ImageOptions, onAccepted?: () => void, reserved = 0): Promise<PipelineOutcome> {
  if (!_uploadContext) {
    console.error('[image] No upload context - auth not ready?');
    return { failure: 'failed' };
  }

  // Pre-flight quota check.
  const q0 = _uploadContext.getQuota?.();
  if (q0 && q0.usedBytes + reserved >= q0.maxBytes) return { failure: 'storage' };

  // The per-file tier cap applies only to a picture stored as it arrived:
  // a space-saved image is a few hundred kilobytes whatever came in, and
  // the module's own ceiling guards that path.
  if (opts.fitBox === null) {
    const maxBytes = _uploadContext.getQuota?.()?.maxBytes ?? 0;
    const v = validateAttachment(file, _uploadContext.isPro, maxBytes > PRO_BASE_STORAGE_BYTES);
    if (!v.ok) return { failure: 'failed', message: v.error, refused: true };
  }

  onAccepted?.();

  const result = await processImage(file, opts);
  if (!result.ok) return { failure: 'failed', message: result.error, refused: true };

  // Quota gate with the INCOMING file counted, using the exact bytes about
  // to be stored (shrunk, stripped or kept, whichever the switches chose)
  // so a large paste into a nearly-full account is refused here instead
  // of by the server after a wasted upload. The early gate above only
  // catches accounts already at 100%.
  const q1 = _uploadContext.getQuota?.();
  if (q1 && q1.usedBytes + reserved + estimateBlobBytes(result.image.data.length) > q1.maxBytes) return { failure: 'storage' };

  try {
    const uuid = await _uploadContext.imageStore.uploadImage(result.image.data);
    return { uuid, name: result.image.name, bytes: result.image.data.length, mime: result.image.mime };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('Quota exceeded')) return { failure: 'storage' };
    return { failure: 'failed', message: i18n.t('media:attachment.uploadFailed', { message: msg }) };
  }
}

const photoGpsHandlers = new WeakMap<EditorView, (gps: { lat: number; lng: number }) => void>();

/** Register a per-editor callback invoked when an uploaded photo carries EXIF GPS (read on-device before stripping). */
export function registerPhotoGpsHandler(
  view: EditorView,
  handler: ((gps: { lat: number; lng: number }) => void) | null,
): void {
  if (handler) photoGpsHandlers.set(view, handler);
  else photoGpsHandlers.delete(view);
}

export async function handleImageUpload(
  file: File,
  view: EditorView,
  pos: number,
): Promise<string | null> {
  // A Markdown folder note keeps its pictures as files beside it, never in
  // the encrypted store. The guard sits on the upload itself, so every door
  // into it is covered.
  if (plaintextViews.has(view)) return null;
  // Read EXIF GPS on-device BEFORE processImage strips metadata, when the
  // user's "Suggest note location from photos" setting is enabled.
  let detectedGps: { lat: number; lng: number } | null = null;
  if (shouldSuggestPhotoLocation() && photoGpsHandlers.has(view)) {
    try {
      const [{ extractExifGps }, buf] = await Promise.all([
        import('../exifGps'),
        file.arrayBuffer(),
      ]);
      detectedGps = extractExifGps(new Uint8Array(buf));
    } catch {
      detectedGps = null;
    }
  }
  // The placeholder tells the user something is happening while the
  // picture is decoded and encrypted, so it is drawn from inside the
  // pipeline and taken down again however the pipeline ends.
  let placeholderId = '';
  const stored = await storePicture(file, currentImageOptions(), () => {
    placeholderId = addPlaceholder(view, pos, file.name);
  });
  const placeholderPos = placeholderId ? findPlaceholderPos(view, placeholderId) : null;
  if (placeholderId) removePlaceholder(view, placeholderId);
  if (!stored) return null;
  const src = `${IMAGE_URI_PREFIX}${stored.uuid}`;
  const placed = placeImage(view, src, stored.name, placeholderPos ?? view.state.selection.to);
  if (placed && detectedGps && !view.isDestroyed) {
    photoGpsHandlers.get(view)?.(detectedGps);
  }
  return placed ? src : null;
}

/**
 * A drop on an open callout's frame resolves to the edge of its body, not to
 * a line: aim it into the blank line at that edge, else just inside it (below
 * the title at the top). Null elsewhere, and in a folded callout or a Kanban
 * board, whose body is hidden or laid out as columns and cards.
 */
export function calloutEdgeTarget($pos: ResolvedPos): number | null {
  const callout = $pos.parent;
  if (callout.type.name !== 'callout' || callout.attrs['folded'] || isBoard(callout) || isColumn(callout)) return null;
  const top = $pos.index() === 0;
  const at = top ? $pos.pos + callout.child(0).nodeSize : $pos.pos;
  const line = top ? callout.maybeChild(1) : $pos.nodeBefore;
  if (line?.type.name !== 'paragraph' || line.content.size > 0) return at;
  return top ? at + 1 : at - 1;
}

/**
 * Put a picture node at `targetPos`, by the rules every picture insert uses:
 * an empty paragraph is replaced rather than left above it, a table cell or
 * the edge of a callout body keeps the picture inside, and anywhere else it
 * goes after the current block. Says whether it placed one.
 */
export function placeImage(view: EditorView, src: string, alt: string, targetPos: number): boolean {
  // An upload ends after an await, by which time the note may have turned
  // read-only or closed. Nothing is placed then; a picture stored for it is
  // named by no note, and the orphan reconcile (imageGC.ts) reclaims it.
  if (!view.editable || view.isDestroyed) return false;
  const { schema, doc } = view.state;
  const imageNode = schema.nodes['image'];
  if (!imageNode) return false;
  const node = imageNode.create({ src, alt });

  let $pos = doc.resolve(Math.min(targetPos, doc.content.size));
  const edge = calloutEdgeTarget($pos);
  if (edge !== null) $pos = doc.resolve(edge);

  // If the cursor is inside an empty paragraph, replace it with the
  // image so we don't leave a stray blank line above.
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
  } else if (
    parentNode.type.name === 'tableCell' ||
    parentNode.type.name === 'tableHeader'
  ) {
    // A block node (e.g. an existing image) is selected directly inside a
    // table cell, so $pos.parent is the cell itself. $pos.after($pos.depth)
    // would resolve to a position *after the cell*, where a block node is
    // illegal - ProseMirror then fabricates stray cells/rows/tables to fit
    // it. Insert the new image as a sibling inside the same cell instead.
    const insertAt = $pos.nodeAfter ? $pos.pos + $pos.nodeAfter.nodeSize : $pos.pos;
    const tr = view.state.tr.insert(insertAt, node);
    view.dispatch(tr.scrollIntoView());
  } else if (edge !== null) {
    view.dispatch(view.state.tr.insert($pos.pos, node).scrollIntoView());
  } else {
    // Insert after the current block.
    const insertAfter = $pos.depth > 0 ? $pos.after($pos.depth) : $pos.pos;
    const tr = view.state.tr.insert(insertAfter, node);
    view.dispatch(tr.scrollIntoView());
  }
  return true;
}

/**
 * Show a picture that is already stored, at the caret. Nothing is uploaded:
 * the note points at the same blob the Files pillar holds, and the garbage
 * collector keeps a blob while any note still names it (imageGC.ts,
 * findRefsInOtherNotes).
 */
export function insertPictureRef(view: EditorView, ref: MediaRef): void {
  placeImage(view, ref.src, ref.name, view.state.selection.to);
  view.focus();
}

/**
 * Public entry point for the toolbar file picker. Same pipeline as
 * paste/drop - process, encrypt, upload, insert. Gives the placed picture's
 * `src`, or null when none was placed.
 */
export async function triggerImageUpload(
  file: File,
  view: EditorView,
  pos: number,
): Promise<string | null> {
  return handleImageUpload(file, view, pos);
}

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

/** Image extensions for fallback detection when file.type is empty (mobile). */
const IMAGE_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tiff', 'tif', 'heic', 'heif',
]);

/**
 * Check if a File looks like an image. On mobile browsers, file.type is
 * often empty even for photos picked from the gallery - fall back to
 * extension check.
 */
export function looksLikeImage(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  if (!file.type && file.name) {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    return IMAGE_EXTENSIONS.has(ext);
  }
  return false;
}

/** Editors that must never store a picture: Markdown folder notes. */
export const plaintextViews = new WeakSet<EditorView>();
