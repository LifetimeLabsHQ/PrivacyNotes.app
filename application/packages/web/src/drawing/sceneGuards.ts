import { isRecord } from '../isRecord';

export const MAX_DRAWING_PNG_SIDE = 4096;

const SCENE_APP_STATE_KEYS = ['gridSize', 'gridStep', 'gridModeEnabled'] as const;

export function sceneGrid(appState: unknown): Record<string, unknown> {
  if (!isRecord(appState)) return {};
  const state: Record<string, unknown> = {};
  for (const key of SCENE_APP_STATE_KEYS) {
    if (appState[key] !== undefined) state[key] = appState[key];
  }
  return state;
}

export const DRAWING_IMAGE = /^data:(image\/(?:png|jpeg|webp|gif|svg\+xml));base64,/i;

export const DRAWING_IMPORT = /^data:image\/(bmp|tiff|heic|heif);base64,/i;

// Excalidraw can also display embedded formats that the picture store does not encode.
export function embeddedPicture(file: { dataURL?: unknown } | null | undefined): boolean {
  return typeof file?.dataURL === 'string' &&
    (DRAWING_IMAGE.test(file.dataURL) || DRAWING_IMPORT.test(file.dataURL) || /^data:image\/(?:avif|x-icon|jfif);base64,/i.test(file.dataURL));
}

export function outsidePaint(value: unknown): boolean {
  if (typeof value !== 'string' || !value.includes('(')) return false;
  if (value.includes('\\') || value.includes('/*')) return true;
  return /url\s*\(/i.test(value.replace(/url\(\s*(['"]?)#[^'"\s()]+\1\s*\)/gi, ''));
}
