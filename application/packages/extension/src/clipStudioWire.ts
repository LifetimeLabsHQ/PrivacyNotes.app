/**
 * Wire contract between the on-page picker/crop overlay scripts and the
 * background worker. Scripts run in the isolated world only on user action.
 */

/** Maximum scrubbed HTML size accepted from the element picker (UTF-8 bytes). */
export const PICK_HTML_MAX = 1_000_000;

export interface PickLabels {
  dir: 'ltr' | 'rtl';
  hint: string;
  done: string;
  cancel: string;
  /** Holds `{w}` for words and `{p}` for pictures kept. */
  counts: string;
  /** Shown in place of counts when the selection exceeds `PICK_HTML_MAX`. */
  tooBig: string;
}

export interface CropLabels {
  dir: 'ltr' | 'rtl';
  hint: string;
  whole: string;
  cancel: string;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CropViewport {
  width: number;
  height: number;
}

export type PickDoneMessage = { type: 'pickDone'; runId: string; html: string; url: string; title: string };
export type PickCancelMessage = { type: 'pickCancel'; runId: string };
export type CropDoneMessage = { type: 'cropDone'; runId: string; rect: CropRect; dpr: number; viewport: CropViewport };
export type CropCancelMessage = { type: 'cropCancel'; runId: string };

/** Isolated-world handle exposed on `globalThis` by picker.ts and crop.ts. */
export interface OverlayScript<L> {
  start(runId: string, labels: L): void;
  stop(): void;
}
