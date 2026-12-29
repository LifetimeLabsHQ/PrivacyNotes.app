import { PluginKey } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import type { DecorationSet, EditorView } from '@tiptap/pm/view';
import { validateAttachment } from '../attachmentValidation';
import i18n from '../i18n';
import { IMAGE_FIT_PX, currentImageOptions, processImage, shouldSuggestPhotoLocation, type ImageOptions } from '../imageProcessing';
import type { ImageStore, PreparedImage } from '../imageStore';
import { isBoard, isColumn } from '../kanban';
import { sharedMediaForView } from './sharedMediaBridge';
import { isSharedMediaRef, parseSharedMediaRef, sharedPictureSource, type MediaRef } from '../mediaRefs';
import { estimateBlobBytes } from '../notesViewUtils';
import { PRO_BASE_STORAGE_BYTES } from '../pricing';
import { liveAccount } from '../liveSignIn';
import { isDemoMode } from '../demo';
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
  generation++;
  _uploadContext = ctx;
}

let generation = 0;
const viewGenerations = new WeakMap<EditorView, number>();

export function invalidatePictureSession(view: EditorView): void {
  viewGenerations.set(view, (viewGenerations.get(view) ?? 0) + 1);
}

export function pictureSession(view?: EditorView): () => boolean {
  const editorGeneration = view && viewGenerations.get(view);
  const host = view && sharedMediaForView(view);
  if (view && host !== undefined) {
    return () => !!host && host === sharedMediaForView(view) && host.canWrite()
      && editorGeneration === viewGenerations.get(view) && !view.isDestroyed && view.editable;
  }
  const started = generation;
  const ctx = _uploadContext;
  return () => started === generation && _uploadContext === ctx && !ctx?.imageStore.ownershipLost?.()
    && (!view || (editorGeneration === viewGenerations.get(view) && !view.isDestroyed && view.editable));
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
  deferUntilSave = false,
  current = pictureSession(),
): Promise<{ uuid: string; name: string; bytes: number; prepared?: PreparedImage } | null> {
  const out = await storePictureWithOutcome(file, opts, onAccepted, 0, deferUntilSave, current);
  if (!current()) return null;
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
  deferUntilSave = false,
  current = pictureSession(),
): Promise<PipelineOutcome> {
  const ctx = _uploadContext;
  const out = await runPicturePipeline(file, opts, current, onAccepted, reserved, deferUntilSave);
  if (!current()) return { failure: 'failed' };
  if ('uuid' in out) return out;
  if (out.failure === 'storage') ctx?.onQuotaExceeded?.();
  else if (out.message) {
    console.error('[image]', out.message);
    ctx?.onError?.(out.message);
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
  active?: () => boolean,
  origin?: ImageStore | null,
): Promise<{ uuid: string; stored: number; bytes?: number; mimeType?: string } | { failure: 'storage' | 'failed' }> {
  // A Pro refresh rebuilds the editor context. The clip keeps its own store
  // and sign-in through the cache transaction (clipQuota.test.ts).
  const session = origin === undefined ? pictureSession() : () => {
    const live = _uploadContext?.imageStore;
    if (!origin || !live || origin.ownershipLost()) return false;
    if (!isDemoMode() && liveAccount() !== origin.mediaOwner) return false;
    return origin === live || (!!active && origin.mediaOwner === live.mediaOwner && !live.ownershipLost());
  };
  const current = () => active?.() !== false && session();
  const opts = currentImageOptions();
  const out = await runPicturePipeline(file, { ...opts, fitBox: opts.fitBox ?? IMAGE_FIT_PX, redraw: true }, current, undefined, reserved, false, origin);
  if (!current()) return { failure: 'failed' };
  return 'uuid' in out
    ? { uuid: out.uuid, stored: estimateBlobBytes(out.bytes), bytes: out.bytes, mimeType: out.mime }
    : { failure: out.failure };
}

type PipelineOutcome =
  | { uuid: string; name: string; bytes: number; mime: string; prepared?: PreparedImage }
  | { failure: 'storage' | 'failed'; message?: string; refused?: boolean };

async function runPicturePipeline(file: File, opts: ImageOptions, current: () => boolean, onAccepted?: () => void, reserved = 0, deferUntilSave = false, origin?: ImageStore | null): Promise<PipelineOutcome> {
  const ctx = _uploadContext;
  if (!current()) return { failure: 'failed' };
  if (!ctx) {
    console.error('[image] No upload context - auth not ready?');
    return { failure: 'failed' };
  }

  const store = origin ?? ctx.imageStore;
  // Pre-flight quota check.
  const q0 = ctx.getQuota?.();
  if (q0 && q0.usedBytes + reserved >= q0.maxBytes) return { failure: 'storage' };

  // The per-file tier cap applies only to a picture stored as it arrived:
  // a space-saved image is a few hundred kilobytes whatever came in, and
  // the module's own ceiling guards that path.
  if (opts.fitBox === null) {
    const maxBytes = ctx.getQuota?.()?.maxBytes ?? 0;
    const v = validateAttachment(file, ctx.isPro, maxBytes > PRO_BASE_STORAGE_BYTES);
    if (!v.ok) return { failure: 'failed', message: v.error, refused: true };
  }

  onAccepted?.();

  const result = await processImage(file, opts);
  if (!current()) return { failure: 'failed' };
  if (!result.ok) return { failure: 'failed', message: result.error, refused: true };

  // Quota gate with the INCOMING file counted, using the exact bytes about
  // to be stored (shrunk, stripped or kept, whichever the switches chose)
  // so a large paste into a nearly-full account is refused here instead
  // of by the server after a wasted upload. The early gate above only
  // catches accounts already at 100%.
  const q1 = ctx.getQuota?.();
  if (q1 && q1.usedBytes + reserved + estimateBlobBytes(result.image.data.length) > q1.maxBytes) return { failure: 'storage' };

  try {
    if (!current()) return { failure: 'failed' };
    const prepared = deferUntilSave ? await store.prepareImage(result.image.data) : undefined;
    const uuid = prepared?.uuid ?? await store.uploadImage(result.image.data, current);
    if (!current()) return { failure: 'failed' };
    return { uuid, ...(prepared ? { prepared } : {}), name: result.image.name, bytes: result.image.data.length, mime: result.image.mime };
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

export function canPlacePicture(view: EditorView, src: string) {
  const host = sharedMediaForView(view);
  if (host === undefined) return !isSharedMediaRef(src);
  if (!host?.canWrite() || !sharedPictureSource(src)) return false;
  const ref = parseSharedMediaRef(src);
  return !ref || host.hasBlob(ref.blobId);
}

export async function uploadViewPicture(
  view: EditorView, file: File, current: () => boolean, onAccepted?: () => void,
) {
  const host = sharedMediaForView(view);
  const opts = currentImageOptions();
  if (host !== undefined) {
    if (!host) return null;
    const stored = await host.uploadImage(file, opts, onAccepted, current);
    return stored && { ...stored, rollback: () => host.rollbackUnplacedBlob(stored.blobId) };
  }
  const stored = await storePicture(file, opts, onAccepted, false, current);
  return stored && { src: IMAGE_URI_PREFIX + stored.uuid, name: stored.name, rollback: undefined };
}

type ImageSibling = {
  signal: AbortSignal;
  position: () => number | undefined;
  placed: (node: ProseMirrorNode) => void;
};

export async function handleImageUpload(
  file: File,
  view: EditorView,
  pos: number,
  sibling?: ImageSibling,
): Promise<string | null> {
  // A Markdown folder note keeps its pictures as files beside it, never in
  // the encrypted store. The guard sits on the upload itself, so every door
  // into it is covered.
  const session = pictureSession(view);
  const current = () => !sibling?.signal.aborted && session();
  if (!current() || plaintextViews.has(view)) return null;
  // Read EXIF GPS on-device BEFORE processImage strips metadata, when the
  // user's "Suggest note location from photos" setting is enabled.
  let detectedGps: { lat: number; lng: number } | null = null;
  if (shouldSuggestPhotoLocation() && photoGpsHandlers.has(view)) {
    try {
      const [{ extractExifGps }, buf] = await Promise.all([
        import('../exifGps'),
        file.arrayBuffer(),
      ]);
      if (!current()) return null;
      detectedGps = extractExifGps(new Uint8Array(buf));
    } catch {
      detectedGps = null;
    }
  }
  // The placeholder tells the user something is happening while the
  // picture is decoded and encrypted, so it is drawn from inside the
  // pipeline and taken down again however the pipeline ends.
  if (!current()) return null;
  let placeholderId = '';
  const stored = await uploadViewPicture(view, file, current, () => {
    const at = sibling ? sibling.position() : pos;
    if (at !== undefined && !view.isDestroyed) placeholderId = addPlaceholder(view, at, file.name);
  });
  let placed = false;
  try {
    if (view.isDestroyed) return null;
    const placeholderPos = placeholderId ? findPlaceholderPos(view, placeholderId) : null;
    if (placeholderId) removePlaceholder(view, placeholderId);
    if (!stored || !current()) return null;
    const at = sibling ? sibling.position() : placeholderPos ?? view.state.selection.to;
    if (at === undefined) return null;
    placed = placeImage(view, stored.src, stored.name, at, sibling);
    if (placed && detectedGps && !view.isDestroyed) photoGpsHandlers.get(view)?.(detectedGps);
    return placed ? stored.src : null;
  } finally {
    if (!placed) await stored?.rollback?.();
  }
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
export function placeImage(view: EditorView, src: string, alt: string, targetPos: number, sibling?: ImageSibling): boolean {
  // An upload ends after an await, by which time the note may have turned
  // read-only or closed. Nothing is placed then; a picture stored for it is
  // named by no note, and the orphan reconcile (imageGC.ts) reclaims it.
  if (!view.editable || view.isDestroyed) return false;
  const { schema, doc } = view.state;
  const imageNode = schema.nodes['image'];
  if (!imageNode) return false;
  const node = imageNode.create({ src, alt });

  if (sibling) {
    // A PDF page has a live block boundary. Caret rules can jump past a paragraph or out of a quote.
    const at = doc.resolve(targetPos);
    if (!at.parent.canReplaceWith(at.index(), at.index(), imageNode)) return false;
    view.dispatch(view.state.tr.insert(targetPos, node).scrollIntoView());
    if (view.state.doc.nodeAt(targetPos) !== node) return false;
    sibling.placed(node);
    return true;
  }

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
  if (view.state.doc === doc) return false;
  return true;
}

/**
 * Show a picture that is already stored, at the caret. Nothing is uploaded:
 * the note points at the same blob the Files pillar holds, and the garbage
 * collector keeps a blob while any note still names it (imageGC.ts,
 * findRefsInOtherNotes).
 */
export function insertPictureRef(view: EditorView, ref: MediaRef): void {
  if (view.isDestroyed || !canPlacePicture(view, ref.src)) return;
  placeImage(view, ref.src, ref.name, view.state.selection.to);
  view.focus();
}

export { handleImageUpload as triggerImageUpload };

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
