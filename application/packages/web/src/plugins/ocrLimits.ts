// iOS refuses larger canvases. A long, narrow scan can also exceed the browser's side limit.
export const MAX_CANVAS_PIXELS = 16_000_000;
export const OCR_MAX_SIDE = 8192;

export function checkOcrBytes(bytes: number): void {
  if (bytes > 40 * 1024 * 1024) throw new Error('bad-size');
}
