/**
 * One drawing out of the app: as a `.excalidraw` file (which excalidraw.com
 * and Obsidian open, with every picture's bytes back inside it), as a PNG,
 * or as an SVG (with self-hosted fonts inlined via `stubs/excalidraw-subset.js`,
 * no WebAssembly). A lazy module reached from the share menu through
 * `useExports.ts`, which builds the file: this chunk imports nothing of the
 * NotesView chunk (docs/contrib/bundle-size.md section 8).
 *
 * Full backup keeps the body as stored, references included.
 * Spec: docs/internal/specs/drawing.md (section 7, Export)
 */

import './assetPath';
import { exportToBlob, exportToCanvas, exportToSvg } from '@excalidraw/excalidraw';
import {
  applyColorFilters,
  installCanvasFilterFallback,
  isCanvasFilterFallbackInstalled,
  parseCssFilter,
} from './canvasFilter';
import { slugify } from '../exportNames';
import { saveBlob } from '../saveFile';

installCanvasFilterFallback();

export type DrawingExportFormat = 'excalidraw' | 'png' | 'svg';

export type DrawingExportOptions = {
  /** Paint a solid canvas background; false leaves it transparent. Defaults to true. */
  background?: boolean;
  /** Invert the canvas palette for dark backgrounds. Defaults to false. */
  darkMode?: boolean;
};

const DARK_CANVAS_FILTER = parseCssFilter('invert(93%) hue-rotate(180deg)') ?? [];
const DARK_IMAGE_COUNTER_FILTER = parseCssFilter('invert(100%) hue-rotate(180deg) saturate(1.25)') ?? [];

type ScenePayload = {
  elements: unknown[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
};

/** Pre-applies Excalidraw's raster counter-filter so a photo survives the
 *  canvas-wide dark-mode pass on WebKit (where `ctx.filter` is absent). */
async function counterFilterRasterFile(file: { mimeType?: string; dataURL?: string }): Promise<string | null> {
  if (!file.dataURL || file.mimeType === 'image/svg+xml') return null;
  const img = new Image();
  img.src = file.dataURL;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.width || !canvas.height) return null;
  ctx.drawImage(img, 0, 0);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  applyColorFilters(imgData.data, DARK_IMAGE_COUNTER_FILTER);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

/** Build the export Blob for `file`, a `.excalidraw` document with pictures inside. */
export async function exportDrawingBlob(
  file: string,
  format: DrawingExportFormat,
  options: DrawingExportOptions = {},
): Promise<Blob> {
  if (format === 'excalidraw') {
    return new Blob([file], { type: 'application/vnd.excalidraw+json' });
  }
  const background = options.background ?? true;
  const darkMode = options.darkMode ?? false;
  const scene = JSON.parse(file) as ScenePayload;
  // The drawing stores no background (the note's color shows in the app),
  // so white gives a clean light background and inverts to Excalidraw's dark
  // canvas (#121212) when `exportWithDarkMode` is on.
  const appState = {
    ...scene.appState,
    exportBackground: background,
    exportWithDarkMode: darkMode,
    viewBackgroundColor: '#ffffff',
  };
  if (format === 'svg') {
    const svg = await exportToSvg({
      elements: scene.elements as never,
      appState: appState as never,
      files: scene.files as never,
    });
    // Serialize SVG as XML (not HTML via outerHTML) so U+00A0 is never emitted as `&nbsp;`.
    const xml = typeof XMLSerializer !== 'undefined' && typeof Node !== 'undefined' && svg instanceof Node
      ? new XMLSerializer().serializeToString(svg)
      : svg.outerHTML;
    return new Blob([xml], { type: 'image/svg+xml' });
  }
  // On WebKit (no native `ctx.filter`), Excalidraw's `isExporting` canvas
  // path draws vectors and background directly with `ctx.filter = Io`, which
  // WebKit ignores. Render in light mode with counter-filtered raster images,
  // then run the dark filter over the finished canvas pixels.
  if (darkMode && isCanvasFilterFallbackInstalled()) {
    const files: Record<string, unknown> = { ...scene.files };
    for (const [id, raw] of Object.entries(scene.files)) {
      const entry = raw as { mimeType?: string; dataURL?: string } | null;
      if (!entry) continue;
      const next = await counterFilterRasterFile(entry).catch(() => null);
      if (next) files[id] = { ...entry, dataURL: next };
    }
    const canvas = await exportToCanvas({
      elements: scene.elements as never,
      appState: { ...appState, exportWithDarkMode: false } as never,
      files: files as never,
    });
    const ctx = canvas.getContext('2d');
    if (ctx && canvas.width > 0 && canvas.height > 0) {
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      applyColorFilters(imgData.data, DARK_CANVAS_FILTER);
      ctx.putImageData(imgData, 0, 0);
    }
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((out: Blob | null) => (out ? resolve(out) : reject(new Error('PNG export failed'))), 'image/png');
    });
  }
  return exportToBlob({
    elements: scene.elements as never,
    appState: appState as never,
    files: scene.files as never,
    mimeType: 'image/png',
  });
}

/** Save `file`, a `.excalidraw` document with its pictures inside. */
export async function saveDrawing(
  title: string,
  file: string,
  format: DrawingExportFormat,
  options?: DrawingExportOptions,
): Promise<void> {
  const blob = await exportDrawingBlob(file, format, options);
  const saved = await saveBlob(blob, `${slugify(title)}.${format}`);
  if (!saved.ok && saved.reason === 'failed') throw saved.error;
}
