/**
 * Light bridge for opening the lazy Edit PDF modal from any door (PDF chip,
 * MediaViewer, Files context menu, Files multi-select). It keeps `pdf-lib` and
 * `PdfEditorModal` off the boot path: callers send a request here, and
 * `MediaOverlays` hosts the Pro gate and lazy modal.
 */

export type PdfSaveOutcome =
  | { ok: true }
  | { ok: false; error: string };

export type PdfEditSingleRequest = {
  kind: 'edit';
  uuid: string;
  filename: string;
  /** True when the caller can swap the PDF in place (an editable note chip). */
  editable: boolean;
  load: () => Promise<Uint8Array | null>;
  /** Replace the existing attachment in-place (with Undo on the chip). */
  onReplace?: (file: File) => Promise<PdfSaveOutcome>;
  /** Save a new copy (e.g. next to the chip in an editable note, else in Files). */
  onSaveCopy?: (file: File, saveInFiles?: (file: File) => Promise<PdfSaveOutcome>) => Promise<PdfSaveOutcome>;
  /** Insert exported page images into the current editable note. */
  onInsertImages?: (files: File[]) => Promise<PdfSaveOutcome & { count: number }>;
};

type PdfMergeSource = {
  uuid: string;
  filename: string;
  load: () => Promise<Uint8Array | null>;
};

export type PdfMergeRequest = {
  kind: 'merge';
  items: PdfMergeSource[];
  onSavePdf?: (file: File) => Promise<PdfSaveOutcome>;
};

type ImagesToPdfSource = {
  name: string;
  load: () => Promise<{ bytes: Uint8Array; mime: string } | null>;
};

export type ImagesToPdfRequest = {
  kind: 'imagesToPdf';
  items: ImagesToPdfSource[];
  onSavePdf?: (file: File) => Promise<PdfSaveOutcome>;
};

export type PdfEditorRequest =
  | PdfEditSingleRequest
  | PdfMergeRequest
  | ImagesToPdfRequest;

type Listener = (req: PdfEditorRequest) => void;
let listener: Listener | null = null;

export function openPdfEditor(req: PdfEditorRequest): void {
  listener?.(req);
}

export function listenForPdfEditor(fn: Listener): () => void {
  listener = fn;
  return () => {
    if (listener === fn) listener = null;
  };
}
