import { isLookColor, LOOK_COLORS, type LookColor } from '../../itemStyles';
import type { CanvasNode, CanvasNodeKind, GraphCanvasFonts, GraphThemePalette } from './types';

const DEFAULT_FONT_SANS = 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif';

function parseCssFontSizePx(
  raw: string,
  rootFontPx: number,
  systemTextScale: number,
  fallbackPx: number,
): number {
  const trimmed = raw.trim();
  if (!trimmed) return Math.round(fallbackPx * systemTextScale * 100) / 100;
  const pxMatch = /^(\d+(?:\.\d+)?)px$/i.exec(trimmed);
  if (pxMatch) return Number(pxMatch[1]);
  const remMatch = /^(\d+(?:\.\d+)?)rem$/i.exec(trimmed);
  if (remMatch) return Math.round(Number(remMatch[1]) * rootFontPx * 100) / 100;
  const calcNumMatch = /^calc\(\s*(\d+(?:\.\d+)?)(rem|px)\s*\*\s*(\d+(?:\.\d+)?)\s*\)$/i.exec(trimmed);
  if (calcNumMatch) {
    const base =
      calcNumMatch[2]!.toLowerCase() === 'rem'
        ? Number(calcNumMatch[1]) * rootFontPx
        : Number(calcNumMatch[1]);
    return Math.round(base * Number(calcNumMatch[3]) * 100) / 100;
  }
  const calcVarMatch = /^calc\(\s*(\d+(?:\.\d+)?)(rem|px)\s*\*\s*var\(--pn-system-text[^)]*\)\s*\)$/i.exec(trimmed);
  if (calcVarMatch) {
    const base =
      calcVarMatch[2]!.toLowerCase() === 'rem'
        ? Number(calcVarMatch[1]) * rootFontPx
        : Number(calcVarMatch[1]);
    return Math.round(base * systemTextScale * 100) / 100;
  }
  return Math.round(fallbackPx * systemTextScale * 100) / 100;
}

/** Resolve `--font-sans` and `--fs-*` design tokens on the canvas host element. */
export function resolveGraphCanvasFonts(el: HTMLElement | null): GraphCanvasFonts {
  const target = el ?? document.documentElement;
  const cs = getComputedStyle(target);
  const rootCs = target === document.documentElement ? cs : getComputedStyle(document.documentElement);
  const rootFontPx = Number.parseFloat(rootCs.fontSize) || 16;
  const rawSystemScale = Number.parseFloat(
    cs.getPropertyValue('--pn-system-text').trim() || rootCs.getPropertyValue('--pn-system-text').trim(),
  );
  const systemTextScale = Number.isFinite(rawSystemScale) && rawSystemScale > 0 ? rawSystemScale : 1;
  const sans =
    cs.getPropertyValue('--font-sans').trim() ||
    rootCs.getPropertyValue('--font-sans').trim() ||
    cs.fontFamily.trim() ||
    DEFAULT_FONT_SANS;

  return {
    sans,
    metaPx: parseCssFontSizePx(
      cs.getPropertyValue('--fs-meta') || rootCs.getPropertyValue('--fs-meta'),
      rootFontPx,
      systemTextScale,
      11,
    ),
    smallPx: parseCssFontSizePx(
      cs.getPropertyValue('--fs-small') || rootCs.getPropertyValue('--fs-small'),
      rootFontPx,
      systemTextScale,
      12,
    ),
    compactPx: parseCssFontSizePx(
      cs.getPropertyValue('--fs-compact') || rootCs.getPropertyValue('--fs-compact'),
      rootFontPx,
      systemTextScale,
      13,
    ),
  };
}

function readTokenColor(cs: CSSStyleDeclaration, names: readonly string[], fallback: string): string {
  for (const name of names) {
    const raw = cs.getPropertyValue(name).trim();
    if (!raw) continue;
    if (/^\d+\s+\d+\s+\d+$/.test(raw)) return `rgb(${raw})`;
    return raw;
  }
  return fallback;
}

export function resolveGraphThemePalette(el: HTMLElement | null, dark: boolean): GraphThemePalette {
  const cs = getComputedStyle(el ?? document.documentElement);
  const labels = {} as Record<LookColor, string>;
  const accent = readTokenColor(cs, ['--pn-accent', '--accent'], dark ? '#4A90D9' : '#1E40AF');
  for (const key of LOOK_COLORS) {
    labels[key] = readTokenColor(cs, [`--pn-label-${key}-ink`], accent);
  }
  return {
    surface: readTokenColor(cs, ['--pn-surface-2', '--pn-bg'], dark ? '#23211E' : '#FFFFFF'),
    text: readTokenColor(cs, ['--pn-text'], dark ? '#D9D4CC' : '#0A0A0A'),
    soft: readTokenColor(cs, ['--pn-text-soft'], dark ? '#BDB6AC' : '#404040'),
    muted: readTokenColor(cs, ['--pn-text-muted', '--pn-muted'], dark ? '#8E887E' : '#6A6A6A'),
    divider: readTokenColor(cs, ['--pn-divider'], dark ? '#302D29' : '#E5E5E5'),
    accent,
    warning: readTokenColor(cs, ['--pn-warning', '--warning'], dark ? '#FFB900' : '#973C00'),
    success: readTokenColor(cs, ['--pn-success', '--success'], dark ? '#00D492' : '#006045'),
    ringWhite: dark ? '#F5F5F4' : '#FFFFFF',
    labels,
  };
}

/** Canonical LookColor per non-note item kind, shared by Graph and Places. */
export function kindLookColor(kind: CanvasNodeKind): LookColor | null {
  switch (kind) {
    case 'journal': return 'purple';
    case 'task': return 'green';
    case 'contact': return 'teal';
    case 'event': return 'orange';
    case 'drawing': return 'pink';
    case 'link': return 'indigo';
    case 'file': return 'gray';
    default: return null;
  }
}

export function resolveNodeColor(node: CanvasNode, palette: GraphThemePalette): string {
  if (node.kind === 'missing') return palette.muted;
  if (node.colorKey && isLookColor(node.colorKey)) return palette.labels[node.colorKey];
  if (node.kind === 'folderHub') return palette.warning;
  const fallback = kindLookColor(node.kind);
  return fallback ? palette.labels[fallback] : palette.accent;
}

/** Truncate a canvas label by Unicode code points so surrogate-pair emoji never split. */
export function truncateGraphLabel(title: string, max = 28): string {
  if (max <= 0) return '';
  const chars = [...title];
  if (chars.length <= max) return title;
  return `${chars.slice(0, max - 1).join('')}…`;
}
