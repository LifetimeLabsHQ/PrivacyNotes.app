import type { EditorView } from '@tiptap/pm/view';
import type { AttachmentSaveOptions } from '../attachmentStore';
import type { SaveResult } from '../saveFile';
import type { ImageOptions } from '../imageProcessing';
import type { MediaRef } from '../mediaRefs';

type StoredMedia = { src: string; blobId: string; name: string; mime: string };

type SharedBytes = { bytes: Uint8Array; mime: string; name: string; size: number };

export interface SharedMediaHost {
  spaceId: string;
  canWrite(): boolean;
  hasBlob(blobId: string): boolean;
  readBlob(blobId: string): Promise<SharedBytes | null>;
  readHead?(blobId: string, maxBytes: number): Promise<SharedBytes | null>;
  saveToDisk?(blobId: string, filename?: string, opts?: AttachmentSaveOptions): Promise<SaveResult | null | undefined>;
  uploadImage(file: File, opts: ImageOptions, onAccepted?: () => void, current?: () => boolean): Promise<(StoredMedia & { bytes: number }) | null>;
  uploadAttachment(file: File, current?: () => boolean): Promise<(StoredMedia & { size: number }) | null>;
  rollbackUnplacedBlob(blobId: string): Promise<void>;
  listPictureFiles(): MediaRef[];
  onError?: (msg: string) => void;
}

let active: SharedMediaHost | null = null;
const resets = new Set<() => void>();
const views = new WeakMap<EditorView, SharedMediaHost | null>();

export function setActiveSharedMedia(host: SharedMediaHost | null): void {
  if (host === active) return;
  active = host;
  for (const reset of resets) reset();
}

export function getActiveSharedMedia() {
  return active;
}

export function onSharedMediaReset(reset: () => void) {
  resets.add(reset);
  return () => { resets.delete(reset); };
}

export function registerSharedMediaView(view: EditorView, host: SharedMediaHost) {
  views.set(view, host);
}

export function unregisterSharedMediaView(view: EditorView) {
  // A late picker or drop can still hold this view. Only undefined means private.
  views.set(view, null);
}

export function sharedMediaForView(view: EditorView) {
  return views.get(view);
}
