/**
 * Standalone Doodle export (`.json`, `.svg`, `.png`), lazy-loaded from `useExports`.
 * Produces strict XML SVGs with zero `&nbsp;` or external asset links, and crisp
 * PNGs sized with `computeImageExportDpr` so Chromium and WebKit match 1:1.
 *
 * Spec: docs/internal/specs/canvas-xyflow.md (section 3.1 / 5.2)
 */
import { rasterizeSvgToPngBlob } from '../canvas/exportCanvas';
import { escapeXml } from '../canvas/svg';
import { slugify } from '../exportNames';
import { saveBlob } from '../saveFile';
import { BOARD_HEIGHT_DEFAULT, BOARD_WIDTH, parseDoodle, serializeDoodle, type DoodleData } from './doodleFormat';
import { paintOf, strokeOutline, svgPath } from './strokes';

export type DoodleExportFormat = 'json' | 'png' | 'svg';

export type DoodleExportOptions = {
  background?: boolean;
  darkMode?: boolean;
};

function adaptColor(color: string, darkMode: boolean): string {
  if (!darkMode) return color;
  const lower = color.trim().toLowerCase();
  if (lower === '#000000' || lower === '#000' || lower === 'black') return '#f4f4f5';
  if (lower === '#ffffff' || lower === '#fff' || lower === 'white') return '#18181b';
  return color;
}

/** Serialize valid pure-XML SVG for a Doodle document (works in DOM and Node tests). */
function doodleToSvgXml(data: DoodleData, options: DoodleExportOptions = {}): string {
  const background = options.background ?? true;
  const darkMode = options.darkMode ?? false;
  const w = BOARD_WIDTH;
  const h = BOARD_HEIGHT_DEFAULT;

  const paths: string[] = [];
  if (background) {
    const bgFill = data.paper ? adaptColor(data.paper, darkMode && data.paper.toLowerCase() === '#ffffff') : darkMode ? '#141416' : '#ffffff';
    paths.push(`<rect x="0" y="0" width="${w}" height="${h}" fill="${escapeXml(bgFill)}" />`);
  }

  for (const stroke of data.strokes) {
    const outline = strokeOutline(stroke, data.style);
    const d = svgPath(outline);
    if (!d) continue;
    const paint = paintOf(stroke, data.style);
    if (paint.line) {
      paths.push(
        `<path d="${escapeXml(d)}" fill="none" stroke="${escapeXml(adaptColor(paint.line, darkMode))}" stroke-width="${paint.lineWidth}" stroke-linejoin="round" stroke-linecap="round" />`,
      );
    }
    if (paint.fill) {
      paths.push(`<path d="${escapeXml(d)}" fill="${escapeXml(adaptColor(paint.fill, darkMode))}" />`);
    }
  }

  const rawXml = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${paths.join('')}</svg>`;
  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    const doc = new DOMParser().parseFromString(rawXml, 'image/svg+xml');
    if (doc.documentElement && !doc.querySelector('parsererror')) {
      return new XMLSerializer().serializeToString(doc.documentElement);
    }
  }
  return rawXml;
}

export async function exportDoodleBlob(
  body: string,
  format: DoodleExportFormat,
  options: DoodleExportOptions = {},
): Promise<Blob> {
  const data = parseDoodle(body);
  if (!data) throw new Error('Invalid doodle document');
  if (format === 'json') {
    return new Blob([serializeDoodle(data)], { type: 'application/json' });
  }
  const xml = doodleToSvgXml(data, options);
  if (format === 'svg') {
    return new Blob([xml], { type: 'image/svg+xml' });
  }
  return rasterizeSvgToPngBlob(xml, BOARD_WIDTH, BOARD_HEIGHT_DEFAULT, 'Doodle');
}

export async function saveDoodle(
  title: string,
  body: string,
  format: DoodleExportFormat,
  options?: DoodleExportOptions,
): Promise<void> {
  const blob = await exportDoodleBlob(body, format, options);
  const saved = await saveBlob(blob, `${slugify(title)}.${format}`);
  if (!saved.ok && saved.reason === 'failed') throw saved.error;
}
