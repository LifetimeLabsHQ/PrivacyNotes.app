/**
 * Lazy-loaded Canvas exporter (`.json`, `.md`, `.svg`, `.png`).
 * Never imports `@xyflow/react`; uses pure vector SVG generation (`./svg`)
 * plus `computeImageExportDpr` for crisp Chromium & WebKit PNG rasterization.
 *
 * Spec: docs/internal/specs/canvas-xyflow.md (section 3.1 / 5.2)
 */
import { detectPlatform } from '../devices';
import { computeImageExportDpr } from '../exportImage';
import { slugify } from '../exportNames';
import { saveBlob } from '../saveFile';
import {
  DEFAULT_SWATCH_HEX,
  formatMarkdownLink,
  markdownInlineText,
  mindTreeToMarkdown,
  parseCanvas,
  sanitizeCanvasHex,
  serializeCanvas,
  translateCanvas,
  type CanvasDoc,
  type CanvasTranslate,
} from './doc';
import { canvasSvgDimensions, canvasToSvgXml } from './svg';

export type CanvasExportFormat = 'json' | 'md' | 'png' | 'svg';

export type CanvasExportOptions = {
  background?: boolean;
  darkMode?: boolean;
};

const CANVAS_MOBILE_MAX_PIXELS = 16_000_000;
const CANVAS_MOBILE_MAX_DIM = 14_000;
const CANVAS_DESKTOP_MAX_PIXELS = 36_000_000;
const CANVAS_DESKTOP_MAX_DIM = 16_000;

export function computeSafeRasterScale(width: number, height: number): {
  dpr: number;
  pixelWidth: number;
  pixelHeight: number;
} {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const platform = detectPlatform();
  const isMobile =
    platform === 'ios' ||
    platform === 'android' ||
    (typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent));
  const maxPixels = isMobile ? CANVAS_MOBILE_MAX_PIXELS : CANVAS_DESKTOP_MAX_PIXELS;
  const maxDimension = isMobile ? CANVAS_MOBILE_MAX_DIM : CANVAS_DESKTOP_MAX_DIM;
  const hardCap = Math.min(maxDimension / Math.max(safeW, safeH), Math.sqrt(maxPixels / (safeW * safeH)));
  const dpr = Math.min(computeImageExportDpr(safeW, safeH, { maxPixels, maxDimension }), hardCap);
  const pixelWidth = Math.min(maxDimension, Math.max(1, Math.floor(safeW * dpr)));
  const pixelHeight = Math.min(maxDimension, Math.max(1, Math.floor(safeH * dpr)));
  return { dpr, pixelWidth, pixelHeight };
}

function canvasToMarkdown(title: string, doc: CanvasDoc, t?: CanvasTranslate): string {
  const tr = (key: string, fallback: string) => translateCanvas(t, key, fallback);
  const untitled = tr('common:state.untitled', 'Untitled');
  const linkFallback = tr('editor:formatBar.items.link', 'Link');
  const heading = markdownInlineText(title) || untitled;
  if (doc.kind === 'mindmap' && doc.mindTree) {
    return `# ${heading}\n\n${mindTreeToMarkdown(doc.mindTree, 0, { untitled, link: linkFallback })}\n`;
  }
  const imageLabel = tr('shell:fileTypes.image', 'Image');
  const colorLabel = tr('shell:noteOptionsMenu.color', 'Color');
  const bookmarkLabel = tr('notes:newMenu.bookmark', 'Bookmark');
  const lines = [`# ${heading}`, ''];
  for (const n of doc.nodes ?? []) {
    const d = n.data;
    if (n.type === 'checklist') {
      if (d.title) lines.push(`## ${markdownInlineText(d.title)}`);
      for (const item of d.items ?? []) {
        lines.push(`- [${item.done ? 'x' : ' '}] ${markdownInlineText(item.text)}`);
      }
      lines.push('');
    } else if (n.type === 'bookmark') {
      lines.push(`- ${formatMarkdownLink(d.title || d.url || bookmarkLabel, d.url ?? '', linkFallback)}`);
    } else if (n.type === 'embed' && d.noteTitle) {
      lines.push(`- [[${markdownInlineText(d.noteTitle, true)}]]`);
    } else if (n.type === 'swatch') {
      const hex = sanitizeCanvasHex(d.hex) ?? DEFAULT_SWATCH_HEX;
      const label = markdownInlineText(d.label || '') || colorLabel;
      lines.push(`- ${label} (${hex})`);
    } else if (n.type === 'media') {
      const alt = markdownInlineText(d.alt || '') || imageLabel;
      lines.push(`- [${imageLabel}] ${alt}`);
    } else {
      const label = markdownInlineText(d.title || d.label || d.text || '');
      const body = d.body ? d.body.replace(/\r?\n/g, '\n  ').trim() : '';
      if (label) lines.push(`- ${label}`);
      if (body) lines.push(`  ${body}`);
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

export async function rasterizeSvgToPngBlob(
  xml: string,
  width: number,
  height: number,
  errLabel = 'Canvas',
): Promise<Blob> {
  const { dpr, pixelWidth, pixelHeight } = computeSafeRasterScale(width, height);
  const img = new Image();
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error(`${errLabel} SVG rasterization failed`));
    img.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.drawImage(img, 0, 0, Math.max(1, width), Math.max(1, height));
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(`${errLabel} PNG export failed`))), 'image/png');
  });
}

export async function exportCanvasBlob(
  title: string,
  body: string,
  format: CanvasExportFormat,
  options: CanvasExportOptions = {},
  pictures: ReadonlyMap<string, string> = new Map(),
  t?: CanvasTranslate,
): Promise<Blob> {
  const doc = parseCanvas(body);
  if (!doc) throw new Error('Invalid canvas document');
  if (format === 'json') {
    return new Blob([serializeCanvas(doc)], { type: 'application/json' });
  }
  if (format === 'md') {
    return new Blob([canvasToMarkdown(title, doc, t)], { type: 'text/markdown' });
  }
  const xml = canvasToSvgXml(doc, options, pictures, t);
  if (format === 'svg') {
    return new Blob([xml], { type: 'image/svg+xml' });
  }
  const { width, height } = canvasSvgDimensions(doc);
  return rasterizeSvgToPngBlob(xml, width, height, 'Canvas');
}

export async function saveCanvas(
  title: string,
  body: string,
  format: CanvasExportFormat,
  options?: CanvasExportOptions,
  pictures?: ReadonlyMap<string, string>,
  t?: CanvasTranslate,
): Promise<void> {
  const blob = await exportCanvasBlob(title, body, format, options, pictures, t);
  const saved = await saveBlob(blob, `${slugify(title)}.${format}`);
  if (!saved.ok && saved.reason === 'failed') throw saved.error;
}
