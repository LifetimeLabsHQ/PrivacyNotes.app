/**
 * Pure vector SVG renderer for Canvas documents. Zero `@xyflow/react` and
 * `@zumer/snapdom` imports, so `exportCanvas.ts` and read-only `CanvasVersion`
 * previews share one deterministic pure-TS implementation.
 */
import { base64ToBytes } from '@notes/shared';
import { extractExif, readImageDimensions, readOrientation, sniffImageFormat } from '../imageMetadata';
import { NOTE_LIGHT_BG, type LookColor } from '../itemStyles';
import { noteLinkDisplayText, splitNoteLinkSegments } from '../noteLinks';
import {
  absOrigin,
  DEFAULT_SWATCH_HEX,
  normalizeCanvasColor,
  parseCanvas,
  sanitizeCanvasAccent,
  sanitizeCanvasHex,
  sanitizeStickyTone,
  stripXmlInvalidChars,
  translateCanvas,
  type CanvasBgStyle,
  type CanvasDoc,
  type CanvasStoredEdge,
  type CanvasTranslate,
} from './doc';
import { layoutMindTree } from './mindLayout';

export interface CanvasSvgOptions {
  background?: boolean;
  darkMode?: boolean;
}

/** Exact `--pn-label-*-ink` tokens from `packages/web/src/index.css` so SVG/PNG exports match the live canvas. */
const LABEL_INK_LIGHT: Readonly<Record<LookColor, string>> = {
  gray: '#5a6168',
  red: '#ba1c1c',
  orange: '#c24700',
  yellow: '#986500',
  lime: '#4d7c0f',
  green: '#206d2f',
  teal: '#096878',
  blue: '#1661a7',
  indigo: '#3b4cc0',
  purple: '#653ae6',
  grape: '#8e2aa8',
  pink: '#b52356',
};

const LABEL_INK_DARK: Readonly<Record<LookColor, string>> = {
  gray: '#8e969d',
  red: '#ea7171',
  orange: '#f46d24',
  yellow: '#fab005',
  lime: '#82c91e',
  green: '#33aa49',
  teal: '#0fa4bc',
  blue: '#469ae7',
  indigo: '#7c8ff5',
  purple: '#a085f0',
  grape: '#d67bf0',
  pink: '#e36f98',
};

/** Pre-composited `--pn-label-*-tint` over default dark surface `#23211e`. */
const STICKY_DARK_BG: Readonly<Record<LookColor, string>> = {
  gray: '#323130',
  red: '#442c2a',
  orange: '#443223',
  yellow: '#3f361e',
  lime: '#343920',
  green: '#263826',
  teal: '#203837',
  blue: '#25333d',
  indigo: '#2c2f3f',
  purple: '#352e3f',
  grape: '#3c2a3c',
  pink: '#422b31',
};

const DEFAULT_INK_LIGHT = '#5a6168';
const DEFAULT_INK_DARK = '#958e84';

const SAFE_RASTER_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp|gif|bmp);base64,[A-Za-z0-9+/=]+$/i;

export function escapeXml(raw: string): string {
  return stripXmlInvalidChars(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// A symbol needs intrinsic coordinates for renderers that resolve percentage
// image dimensions against the outer SVG instead of each use's viewport.
function rasterSymbol(id: string, href: string): string {
  let size = null;
  try {
    const bytes = base64ToBytes(href.slice(href.indexOf(',') + 1));
    const format = sniffImageFormat(bytes);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (format === 'gif') {
      size = { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    } else if (format === 'bmp') {
      size = view.getUint32(14, true) === 12
        ? { width: view.getUint16(18, true), height: view.getUint16(20, true) }
        : { width: view.getInt32(18, true), height: Math.abs(view.getInt32(22, true)) };
    } else {
      size = readImageDimensions(bytes);
      const exif = extractExif(bytes);
      const orientation = exif && readOrientation(exif);
      if (size && orientation && orientation >= 5 && orientation <= 8) {
        size = { width: size.height, height: size.width };
      }
    }
  } catch {
    // Keep the browser's fallback for pictures without readable metadata.
  }
  const known = size && size.width > 0 && size.height > 0 ? size : null;
  const box = known ? ` viewBox="0 0 ${known.width} ${known.height}"` : '';
  return `<defs><symbol id="${id}"${box}><image width="${known?.width ?? '100%'}" height="${known?.height ?? '100%'}" href="${href}" preserveAspectRatio="xMidYMid meet" /></symbol></defs>`;
}

function accentColor(accent: string | undefined, dark: boolean): string {
  const palette = dark ? LABEL_INK_DARK : LABEL_INK_LIGHT;
  const color = normalizeCanvasColor(accent);
  if (color) return palette[color];
  const safe = sanitizeCanvasAccent(accent);
  if (!safe) return dark ? DEFAULT_INK_DARK : DEFAULT_INK_LIGHT;
  return safe;
}

function plainNoteLinks(text: string): string {
  if (!text.includes('[[')) return text;
  return splitNoteLinkSegments(text)
    .map((seg) => (seg.kind === 'text' ? seg.text : seg.label ?? noteLinkDisplayText(seg.target)))
    .join('');
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const out: string[] = [];
  for (const rawLine of plainNoteLinks(text).split(/\r?\n/)) {
    const words = rawLine.split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let cur = '';
    for (const w of words) {
      if (cur && cur.length + 1 + w.length > maxChars) {
        out.push(cur);
        cur = w.slice(0, maxChars);
      } else {
        cur = cur ? `${cur} ${w}` : w.slice(0, maxChars);
      }
      if (out.length >= maxLines) break;
    }
    if (cur && out.length < maxLines) out.push(cur);
    if (out.length >= maxLines) break;
  }
  return out.slice(0, maxLines);
}

function renderLines(lines: readonly string[], x: number, y: number, lineHeight: number, fill: string, fontSize: number, weight = '400', anchor: 'start' | 'middle' = 'start'): string {
  if (lines.length === 0) return '';
  return lines
    .map((line, idx) =>
      `<text x="${x}" y="${Math.round((y + idx * lineHeight) * 10) / 10}" fill="${fill}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="${fontSize}" font-weight="${weight}" text-anchor="${anchor}">${escapeXml(plainNoteLinks(line))}</text>`,
    )
    .join('');
}

function bgPatternXml(bg: CanvasBgStyle | undefined, width: number, height: number, ox: number, oy: number, dark: boolean): string {
  if (!bg || bg === 'none') return '';
  const color = dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)';
  if (bg === 'dots') {
    return `<defs><pattern id="pn-dots" x="${ox}" y="${oy}" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1.2" fill="${color}" /></pattern></defs><rect x="${ox}" y="${oy}" width="${width}" height="${height}" fill="url(#pn-dots)" />`;
  }
  if (bg === 'lines') {
    return `<defs><pattern id="pn-lines" x="${ox}" y="${oy}" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M 20 0 L 0 0 0 20" fill="none" stroke="${color}" stroke-width="1" /></pattern></defs><rect x="${ox}" y="${oy}" width="${width}" height="${height}" fill="url(#pn-lines)" />`;
  }
  return `<defs><pattern id="pn-cross" x="${ox}" y="${oy}" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M 10 12 L 14 12 M 12 10 L 12 14" stroke="${color}" stroke-width="1.2" /></pattern></defs><rect x="${ox}" y="${oy}" width="${width}" height="${height}" fill="url(#pn-cross)" />`;
}

function handlePoint(x: number, y: number, w: number, h: number, side: string | null | undefined): { x: number; y: number } {
  switch (side) {
    case 'top': return { x: x + w / 2, y };
    case 'bottom': return { x: x + w / 2, y: y + h };
    case 'left': return { x, y: y + h / 2 };
    case 'right': return { x: x + w, y: y + h / 2 };
    default: return { x: x + w / 2, y: y + h / 2 };
  }
}

function arrowTriangle(fromX: number, fromY: number, toX: number, toY: number, color: string): string {
  const angle = Math.atan2(toY - fromY, toX - fromX);
  const len = 10;
  const spread = 0.48;
  const x1 = toX - len * Math.cos(angle - spread);
  const y1 = toY - len * Math.sin(angle - spread);
  const x2 = toX - len * Math.cos(angle + spread);
  const y2 = toY - len * Math.sin(angle + spread);
  return `<polygon points="${Math.round(toX * 10) / 10},${Math.round(toY * 10) / 10} ${Math.round(x1 * 10) / 10},${Math.round(y1 * 10) / 10} ${Math.round(x2 * 10) / 10},${Math.round(y2 * 10) / 10}" fill="${color}" />`;
}

/** Measure diagram bounds (`x, y, width, height`) matching `canvasToSvgXml`. */
export function canvasSvgDimensions(doc: CanvasDoc): { x: number; y: number; width: number; height: number } {
  const pad = 36;
  if (doc.kind === 'mindmap' && doc.mindTree) {
    const layout = layoutMindTree(doc.mindTree, new Set(doc.collapsedIds));
    if (layout.nodes.length === 0) return { x: -320, y: -200, width: 640, height: 400 };
    const minX = Math.min(...layout.nodes.map((n) => n.x)) - pad;
    const minY = Math.min(...layout.nodes.map((n) => n.y)) - pad;
    const maxX = Math.max(...layout.nodes.map((n) => n.x + n.width)) + pad;
    const maxY = Math.max(...layout.nodes.map((n) => n.y + n.height)) + pad;
    return { x: Math.round(minX), y: Math.round(minY), width: Math.max(320, Math.round(maxX - minX)), height: Math.max(200, Math.round(maxY - minY)) };
  }
  const nodes = doc.nodes ?? [];
  if (nodes.length === 0) return { x: 0, y: 0, width: 640, height: 400 };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const boxes = nodes.map((n) => {
    const pos = absOrigin(n, byId);
    return {
      x: pos.x,
      y: pos.y,
      w: n.width ?? 220,
      h: n.height ?? 130,
    };
  });
  const minX = Math.min(...boxes.map((b) => b.x)) - pad;
  const minY = Math.min(...boxes.map((b) => b.y)) - pad;
  const maxX = Math.max(...boxes.map((b) => b.x + b.w)) + pad;
  const maxY = Math.max(...boxes.map((b) => b.y + b.h)) + pad;
  return { x: Math.round(minX), y: Math.round(minY), width: Math.max(320, Math.round(maxX - minX)), height: Math.max(200, Math.round(maxY - minY)) };
}

/**
 * Serialize a Canvas document as a strict standalone XML `<svg>` document.
 * Guarantees zero `&nbsp;`, zero `<foreignObject>`, and zero external URLs.
 */
export function canvasToSvgXml(
  rawOrDoc: string | CanvasDoc,
  options: CanvasSvgOptions = {},
  pictures: ReadonlyMap<string, string> = new Map(),
  t?: CanvasTranslate,
): string {
  const doc = typeof rawOrDoc === 'string' ? parseCanvas(rawOrDoc) : rawOrDoc;
  if (!doc) {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400"></svg>';
  }
  const tr = (key: string, fallback: string) => translateCanvas(t, key, fallback);
  const dark = options.darkMode ?? false;
  const background = options.background ?? true;
  const bounds = canvasSvgDimensions(doc);

  const surface = dark ? '#171514' : '#f3f4f6';
  const cardBg = dark ? '#23211e' : '#ffffff';
  const groupBg = dark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)';
  const border = dark ? '#302d29' : '#e5e7eb';
  const textPrimary = dark ? '#d9d4cc' : '#111827';
  const textMuted = dark ? '#958e84' : '#6b7280';
  const accentMain = dark ? '#3d78b4' : '#1d4ed8';
  const edgeStroke = dark ? '#958e84' : '#6b7280';

  const parts: string[] = [];
  if (background) {
    parts.push(`<rect x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" fill="${surface}" />`);
    parts.push(bgPatternXml(doc.bg, bounds.width, bounds.height, bounds.x, bounds.y, dark));
  }

  if (doc.kind === 'mindmap' && doc.mindTree) {
    const layout = layoutMindTree(doc.mindTree, new Set(doc.collapsedIds));
    const nodeMap = new Map(layout.nodes.map((n) => [n.id, n]));
    for (const edge of layout.edges) {
      const s = nodeMap.get(edge.source);
      const t = nodeMap.get(edge.target);
      if (!s || !t) continue;
      const p1 = handlePoint(s.x, s.y, s.width, s.height, edge.sourceHandle);
      const p2 = handlePoint(t.x, t.y, t.width, t.height, edge.targetHandle);
      const dx = (p2.x - p1.x) * 0.5;
      const stroke = accentColor(edge.accent, dark);
      parts.push(`<path d="M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}" fill="none" stroke="${stroke}" stroke-width="2" />`);
    }
    for (const node of layout.nodes) {
      const isRoot = node.depth === 0;
      const stroke = accentColor(node.accent, dark);
      const fill = isRoot ? accentMain : cardBg;
      const fg = isRoot ? '#ffffff' : textPrimary;
      parts.push(`<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="${isRoot ? 14 : 10}" fill="${fill}" stroke="${isRoot ? accentMain : stroke}" stroke-width="1.8" />`);
      const lines = wrapLines(node.node.label || tr('common:state.untitled', 'Untitled'), isRoot ? 26 : 24, 3);
      const lineH = 18;
      const startY = node.y + node.height / 2 - ((lines.length - 1) * lineH) / 2 + 5;
      parts.push(renderLines(lines, node.x + node.width / 2, startY, lineH, fg, 14, isRoot ? '600' : '500', 'middle'));
    }
  } else {
    const storedNodes = doc.nodes ?? [];
    const byId = new Map(storedNodes.map((n) => [n.id, n]));
    const boxes = storedNodes.map((n) => {
      const pos = absOrigin(n, byId);
      return {
        node: n,
        x: pos.x,
        y: pos.y,
        w: n.width ?? 220,
        h: n.height ?? 130,
      };
    });
    const boxById = new Map(boxes.map((b) => [b.node.id, b]));

    // Draw group containers behind cards first
    for (const b of boxes) {
      if (b.node.type !== 'groupBox') continue;
      const stroke = accentColor(b.node.data.accent, dark);
      parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="14" fill="${groupBg}" stroke="${b.node.data.accent ? stroke : border}" stroke-width="1.5" stroke-dasharray="6 4" />`);
      if (b.node.data.label) {
        parts.push(renderLines([b.node.data.label], b.x + 12, b.y + 22, 16, textMuted, 13, '600'));
      }
    }

    // Draw spatial edges behind foreground cards
    for (const edge of doc.edges ?? [] as CanvasStoredEdge[]) {
      const sb = boxById.get(edge.source);
      const tb = boxById.get(edge.target);
      if (!sb || !tb) continue;
      const p1 = handlePoint(sb.x, sb.y, sb.w, sb.h, edge.sourceHandle ?? 'bottom');
      const p2 = handlePoint(tb.x, tb.y, tb.w, tb.h, edge.targetHandle ?? 'top');
      const curve = edge.data?.curve ?? 'bezier';
      const dash = edge.data?.dashed ? ' stroke-dasharray="6 4"' : '';
      let pathD: string;
      let lx = Math.round((p1.x + p2.x) / 2);
      let ly = Math.round((p1.y + p2.y) / 2);
      let arrowFromX = p1.x;
      let arrowFromY = p1.y;
      if (curve === 'straight') {
        pathD = `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`;
      } else if (curve === 'step') {
        const side = edge.targetHandle ?? 'top';
        const normal = side === 'right' ? 1 : side === 'left' ? -1 : 0;
        const level = p1.y === p2.y;
        const start = p1.x + (edge.sourceHandle === 'right' ? 20 : edge.sourceHandle === 'left' ? -20 : 0);
        if (level && normal === 0) {
          // Enter a top or bottom handle vertically even when the endpoints share a row.
          arrowFromX = p2.x;
          arrowFromY = p2.y + (side === 'bottom' ? 20 : -20);
          lx = (start + p2.x) / 2;
          ly = arrowFromY;
          pathD = `M ${p1.x} ${p1.y} L ${start} ${p1.y} L ${start} ${ly} L ${p2.x} ${ly} L ${p2.x} ${p2.y}`;
        } else if (level && normal * (p1.x - p2.x) <= 0) {
          // The straight approach would paint the arrow under the target.
          arrowFromX = p2.x + normal * 20;
          ly = Math.min(sb.y, tb.y) - 20;
          lx = (start + arrowFromX) / 2;
          pathD = `M ${p1.x} ${p1.y} L ${start} ${p1.y} L ${start} ${ly} L ${arrowFromX} ${ly} L ${arrowFromX} ${p2.y} L ${p2.x} ${p2.y}`;
        } else {
          const my = level ? p2.y : ly;
          pathD = `M ${p1.x} ${p1.y} L ${p1.x} ${my} L ${p2.x} ${my} L ${p2.x} ${p2.y}`;
          arrowFromX = my === p2.y ? p1.x : p2.x;
          arrowFromY = my === p2.y && p1.x === p2.x ? p1.y : my;
          if (arrowFromX === p2.x && arrowFromY === p2.y) {
            arrowFromY += side === 'bottom' ? 1 : -1;
          }
        }
      } else {
        const cx = (p1.x + p2.x) / 2;
        const cy1 = p1.y + (p2.y - p1.y) * 0.5;
        const cy2 = p2.y - (p2.y - p1.y) * 0.5;
        pathD = `M ${p1.x} ${p1.y} C ${cx} ${cy1}, ${cx} ${cy2}, ${p2.x} ${p2.y}`;
        arrowFromX = cx;
        arrowFromY = cy2;
      }
      const stroke = edge.data?.accent ? accentColor(edge.data.accent, dark) : edgeStroke;
      parts.push(`<path d="${pathD}" fill="none" stroke="${stroke}" stroke-width="2"${dash} />`);
      if (edge.data?.arrow !== false) {
        parts.push(arrowTriangle(arrowFromX, arrowFromY, p2.x, p2.y, stroke));
      }
      if (edge.data?.label) {
        const pw = Math.max(48, edge.data.label.length * 7 + 16);
        parts.push(`<rect x="${lx - pw / 2}" y="${ly - 11}" width="${pw}" height="22" rx="11" fill="${cardBg}" stroke="${border}" stroke-width="1" />`);
        parts.push(renderLines([edge.data.label], lx, ly + 4, 14, textPrimary, 12, '500', 'middle'));
      }
    }

    const counts = new Map<string, number>();
    for (const { node } of boxes) {
      if (node.type !== 'media' || !node.data.src) continue;
      const href = pictures.get(node.data.src);
      if (href) counts.set(href, (counts.get(href) ?? 0) + 1);
    }
    const symbols = new Map<string, string>();
    // Draw foreground nodes
    for (const b of boxes) {
      const { node: n, x, y, w, h } = b;
      if (n.type === 'groupBox') continue;
      const d = n.data;
      if (n.type === 'sticky') {
        const rawTone = sanitizeStickyTone(d.tone);
        const tone = rawTone ?? 'yellow';
        const stickyBg = tone === 'none' ? cardBg
          : dark && Object.hasOwn(STICKY_DARK_BG, tone) ? STICKY_DARK_BG[tone] : NOTE_LIGHT_BG[tone];
        const stickyBd = tone === 'none' ? border : accentColor(tone, dark);
        parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${stickyBg}" stroke="${stickyBd}" stroke-width="1.5" />`);
        parts.push(renderLines(wrapLines(d.text ?? '', 24, 5), x + 12, y + 26, 18, textPrimary, 13, '400'));
        continue;
      }
      if (n.type === 'pill') {
        const stroke = accentColor(d.accent, dark);
        parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${cardBg}" stroke="${stroke}" stroke-width="2" />`);
        parts.push(renderLines([d.label || tr('notes:canvas.preset.pillFallback', 'Stage')], x + w / 2, y + h / 2 + 5, 16, textPrimary, 14, '500', 'middle'));
        continue;
      }
      if (n.type === 'decision') {
        const stroke = accentColor(d.accent ?? 'yellow', dark);
        const pts = `${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`;
        parts.push(`<polygon points="${pts}" fill="${cardBg}" stroke="${stroke}" stroke-width="2" />`);
        parts.push(renderLines([d.label ?? '?'], x + w / 2, y + h / 2 + 5, 16, textPrimary, 14, '500', 'middle'));
        continue;
      }
      if (n.type === 'media') {
        parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${cardBg}" stroke="${border}" stroke-width="1.2" />`);
        const href = d.src ? pictures.get(d.src) : undefined;
        const viewport = `x="${x + 6}" y="${y + 6}" width="${Math.max(1, w - 12)}" height="${Math.max(1, h - 12)}"`;
        let symbol = href && symbols.get(href);
        if (!symbol && href && SAFE_RASTER_DATA_URL_RE.test(href)) {
          if (counts.get(href) === 1) {
            parts.push(`<image ${viewport} href="${href}" preserveAspectRatio="xMidYMid meet" />`);
            continue;
          }
          symbol = 'pn-raster-' + symbols.size;
          symbols.set(href, symbol);
          parts.push(rasterSymbol(symbol, href));
        }
        if (symbol) {
          parts.push(`<use ${viewport} href="#${symbol}" />`);
        } else {
          parts.push(renderLines([d.alt || tr('shell:fileTypes.image', 'Image')], x + w / 2, y + h / 2 + 5, 16, textMuted, 13, '500', 'middle'));
        }
        continue;
      }
      if (n.type === 'swatch') {
        const hex = sanitizeCanvasHex(d.hex) ?? DEFAULT_SWATCH_HEX;
        const blockH = Math.max(36, h - 54);
        parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${cardBg}" stroke="${border}" stroke-width="1.2" />`);
        parts.push(`<rect x="${x + 6}" y="${y + 6}" width="${Math.max(1, w - 12)}" height="${blockH}" rx="8" fill="${hex}" />`);
        parts.push(renderLines([d.label || tr('shell:noteOptionsMenu.color', 'Color')], x + 10, y + blockH + 24, 16, textPrimary, 13, '600'));
        parts.push(renderLines([hex], x + 10, y + blockH + 41, 14, textMuted, 11, '500'));
        continue;
      }

      // richNote, checklist, embed, bookmark
      parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${cardBg}" stroke="${border}" stroke-width="1.2" />`);
      if (d.accent) {
        parts.push(`<rect x="${x}" y="${y}" width="${w}" height="4" rx="2" fill="${accentColor(d.accent, dark)}" />`);
      }
      if (n.type === 'checklist') {
        const items = d.items ?? [];
        // Imported cards can be shorter than the editor's minimum height.
        const scale = Math.min(1, h / (items.length ? 40 : 32));
        const titleY = items.length ? Math.min(26, h - 24 * scale) : 26 * scale;
        parts.push(renderLines([d.title || tr('notes:canvas.tools.checklist', 'Checklist')], x + 12, y + titleY, 18, textPrimary, 14 * scale, '600'));
        const capacity = Math.max(0, Math.floor((h - 40) / 20));
        const visible = items.length > capacity ? Math.max(0, capacity - 1) : items.length;
        items.slice(0, visible).forEach((it, idx) => {
          const iy = y + 48 + idx * 20;
          parts.push(`<rect x="${x + 12}" y="${iy - 10}" width="12" height="12" rx="3" fill="${it.done ? accentMain : 'none'}" stroke="${it.done ? accentMain : border}" stroke-width="1.2" />`);
          parts.push(renderLines([it.text], x + 30, iy, 16, it.done ? textMuted : textPrimary, 12, '400'));
        });
        if (visible < items.length) {
          parts.push(renderLines(['+' + (items.length - visible)], x + 12, y + Math.min(h - 8 * scale, 48 + visible * 20), 16, textMuted, 12 * scale, '500'));
        }
      } else if (n.type === 'embed') {
        parts.push(renderLines([d.noteTitle || tr('editor:formatBar.items.notelink', 'Note-link')], x + 12, y + 28, 18, accentMain, 14, '600'));
      } else if (n.type === 'bookmark') {
        parts.push(renderLines([d.title || tr('notes:newMenu.bookmark', 'Bookmark')], x + 12, y + 28, 18, textPrimary, 14, '600'));
        if (d.url) parts.push(renderLines([d.url], x + 12, y + 50, 16, accentMain, 12, '400'));
      } else {
        const title = d.title || '';
        const bodyText = d.body || '';
        if (title) parts.push(renderLines(wrapLines(title, 26, 1), x + 12, y + 28, 18, textPrimary, 14, '600'));
        if (bodyText) parts.push(renderLines(wrapLines(bodyText, 30, 4), x + 12, y + (title ? 48 : 28), 17, textMuted, 12, '400'));
      }
    }
  }

  const rawXml = `<svg xmlns="http://www.w3.org/2000/svg" width="${bounds.width}" height="${bounds.height}" viewBox="${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}">${parts.join('')}</svg>`;
  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    const parsed = new DOMParser().parseFromString(rawXml, 'image/svg+xml');
    if (parsed.documentElement && !parsed.querySelector('parsererror')) {
      return new XMLSerializer().serializeToString(parsed.documentElement);
    }
  }
  return rawXml;
}
