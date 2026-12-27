/**
 * One drawing out as `.excalidraw` (pictures' bytes inside), PNG or SVG (fonts
 * inlined via `stubs/excalidraw-subset.js`, no WebAssembly). Lazy chunk: it
 * imports nothing of NotesView.
 */

import { exportToBlob, exportToCanvas, exportToSvg } from '@excalidraw/excalidraw';
import {
  applyColorFilters,
  filterDimensions,
  installCanvasFilterFallback,
  isCanvasFilterFallbackInstalled,
  parseCssFilter,
} from './canvasFilter';
import { OPENABLE } from '../externalSchemes';
import { PROTOTYPE_KEYS } from '../isRecord';
import { MAX_DRAWING_PNG_SIDE, embeddedPicture, outsidePaint, sceneGrid } from './sceneGuards';
import { slugify } from '../exportNames';
import { saveBlob } from '../saveFile';

installCanvasFilterFallback();

export type DrawingExportFormat = 'excalidraw' | 'png' | 'svg';

export type DrawingExportOptions = {
  /** Paint a solid canvas background; false leaves it transparent. Defaults to true. */
  background?: boolean;
  /** Invert the canvas palette for dark backgrounds. Defaults to false. */
  darkMode?: boolean;
  /** Import previews need only a thumbnail. */
  thumbnail?: boolean;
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
  if (!file.dataURL || !embeddedPicture(file)) return null;
  if (file.mimeType === 'image/svg+xml' || /^data:image\/svg\+xml;/i.test(file.dataURL)) return null;
  const img = new Image();
  img.src = file.dataURL;
  await img.decode();
  const canvas = document.createElement('canvas');
  const size = filterDimensions(img.naturalWidth || img.width, img.naturalHeight || img.height);
  // Avoid a temporary full-width surface at the default canvas height.
  canvas.height = 0;
  canvas.width = size.width;
  canvas.height = size.height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx || !canvas.width || !canvas.height) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    applyColorFilters(imgData.data, DARK_IMAGE_COUNTER_FILTER);
    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/png');
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function cleanSvg(svg: Element): void {
  for (const node of [svg, ...svg.querySelectorAll('a,[fill],[stroke],[filter],[clip-path],[mask]')]) {
    for (const attr of Array.from(node.attributes)) {
      if (node.localName === 'a' && attr.localName === 'href' && !OPENABLE.test(attr.value.trim())) {
        node.removeAttributeNode(attr);
      } else if (['fill', 'stroke', 'filter', 'clip-path', 'mask'].includes(attr.localName) && outsidePaint(attr.value)) {
        node.removeAttributeNode(attr);
      }
    }
  }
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
    ...sceneGrid(scene.appState),
    exportEmbedScene: false,
    exportScale: 1,
    exportBackground: background,
    exportWithDarkMode: darkMode,
    viewBackgroundColor: '#ffffff',
  };
  const files: Record<string, unknown> = Object.create(null);
  for (const [id, entry] of Object.entries(scene.files ?? {})) {
    if (!PROTOTYPE_KEYS.has(id)) files[id] = entry;
  }
  const maxWidthOrHeight = options.thumbnail ? 1024 : MAX_DRAWING_PNG_SIDE;
  const render = { elements: scene.elements as never, files: files as never, exportPadding: 10 };
  if (format === 'svg') {
    const svg = await exportToSvg({
      ...render,
      appState: appState as never,
    });
    if (typeof Element !== 'undefined' && svg instanceof Element) cleanSvg(svg);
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
    for (const [id, raw] of Object.entries(files)) {
      const entry = raw as { mimeType?: string; dataURL?: string } | null;
      if (!entry) continue;
      const next = await counterFilterRasterFile(entry).catch(() => null);
      if (next) files[id] = { ...entry, dataURL: next };
    }
    const canvas = await exportToCanvas({
      maxWidthOrHeight,
      ...render,
      appState: { ...appState, exportWithDarkMode: false } as never,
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
    maxWidthOrHeight,
    ...render,
    appState: appState as never,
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
