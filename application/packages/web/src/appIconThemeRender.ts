/**
 * Shipped theme icon catalog and client-side SVG-to-PNG rasterizer for
 * Settings > System > App icon.
 *
 * Lives strictly off the boot path: only loaded when the user opens Settings >
 * System or applies a `theme:<id>` app icon. Reuses the exact theme SVG marks
 * already shipped for the sidebar (`themeLogos*.tsx`) so adding a new community
 * or team theme exposes its app icon automatically with zero binary bloat.
 */

import type { ComponentType } from 'react';
import { COMMUNITY_THEMES } from './communityThemes';
import { COMMUNITY_VOTES } from './communityVotes';
import { TEAM_THEMES } from './teamThemes';
import { parseThemeCode } from './themeCode';
import {
  getCachedThemeLogo,
  loadThemeLogo,
  resolveBuiltinThemeLogo,
  type LazyThemeLogoId,
} from './themeLogoResolver';
import type { ThemeLogoProps } from './themeLogos';
import { serializeThemeLogoSvg } from './themeLogoSvg';

export interface ShippedThemeIcon {
  id: LazyThemeLogoId;
  name: string;
  /** Sidebar surface color (`surface-0`), used as the icon tile ground. */
  bg: string;
  /** Divider color (`divider`), used for a subtle rim around the tile. */
  border: string;
  /** Primary text color, used if an SVG references `currentColor`. */
  text: string;
}

/**
 * Every shipped community and team theme that has a bespoke sidebar mark
 * (excluding Note Boy, which already appears in PrivacyNotes styles).
 * Community themes come first, sorted by upvotes descending (ties go to newer
 * `added` date, matching `/themes`), followed by team themes.
 */
export const SHIPPED_THEME_ICONS: readonly ShippedThemeIcon[] = (() => {
  const seen = new Set<string>();
  const out: ShippedThemeIcon[] = [];
  const sortedCommunity = [...COMMUNITY_THEMES]
    .map((entry, idx) => ({
      entry,
      idx,
      votes: entry.discussion ? (COMMUNITY_VOTES[entry.discussion] ?? 0) : 0,
    }))
    .sort(
      (a, b) =>
        b.votes - a.votes ||
        b.entry.added.localeCompare(a.entry.added) ||
        a.idx - b.idx,
    )
    .map((item) => item.entry);

  for (const entry of [...sortedCommunity, ...TEAM_THEMES]) {
    if (entry.id === 'noteboy00000' || seen.has(entry.id)) continue;
    const logoId = resolveBuiltinThemeLogo({ id: entry.id, code: entry.code });
    if (!logoId || logoId === 'noteboy00000') continue;
    const parsed = parseThemeCode(entry.code);
    if (!parsed) continue;
    seen.add(entry.id);
    out.push({
      id: logoId,
      name: parsed.name,
      bg: parsed.seeds.sidebar,
      border: parsed.seeds.border,
      text: parsed.seeds.text,
    });
  }
  return out;
})();

const BY_ID = new Map<string, ShippedThemeIcon>(
  SHIPPED_THEME_ICONS.map((entry) => [entry.id, entry]),
);

function findShippedThemeIcon(themeId: string): ShippedThemeIcon | null {
  return BY_ID.get(themeId) ?? null;
}

/** Preload all lazy theme-logo chunks so the Settings > System grid renders cleanly. */
export async function preloadAllThemeLogos(): Promise<void> {
  await Promise.all(SHIPPED_THEME_ICONS.map((entry) => loadThemeLogo(entry.id)));
}

export function getShippedThemeLogoComponent(id: LazyThemeLogoId): ComponentType<ThemeLogoProps> | null {
  return getCachedThemeLogo(id);
}

function loadSvgImage(svgMarkup: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not rasterize theme SVG.'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
  });
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

/**
 * Draw the framed theme icon tile onto a 1024x1024 canvas matching
 * `packages/desktop/scripts/make-alt-icons.py`:
 *   - Windows/Linux/tray tile: 16px inset, 22% corner radius, scaled to 256x256
 *   - macOS Dock/Finder icon: Apple 824/1024 grid (100px inset, 185px radius)
 *     with soft drop shadow, scaled to 512x512
 */
function drawFramedIcon(
  img: HTMLImageElement,
  entry: ShippedThemeIcon,
  targetSize: number,
  box: { x: number; y: number; size: number; radius: number; shadow?: boolean },
): string {
  const canvas = document.createElement('canvas');
  canvas.width = targetSize;
  canvas.height = targetSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const scale = targetSize / 1024;
  const x = box.x * scale;
  const y = box.y * scale;
  const s = box.size * scale;
  const r = box.radius * scale;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (box.shadow) {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.30)';
    ctx.shadowBlur = 24 * scale;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 10 * scale;
    ctx.fillStyle = entry.bg;
    roundedRectPath(ctx, x, y, s, s, r);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  roundedRectPath(ctx, x, y, s, s, r);
  ctx.clip();

  // Subpixel corner fallback in the theme's sidebar ground, then draw the
  // full-bleed sculpted theme SVG (`ThemeTile`, rx=22) directly edge-to-edge.
  ctx.fillStyle = entry.bg;
  ctx.fillRect(x, y, s, s);
  ctx.drawImage(img, x, y, s, s);

  ctx.restore();

  const dataUrl = canvas.toDataURL('image/png');
  const comma = dataUrl.indexOf(',');
  if (comma === -1) throw new Error('Could not encode theme icon PNG.');
  return dataUrl.slice(comma + 1);
}

/**
 * Rasterize a shipped theme's SVG into base64 PNG payloads ready for Rust's
 * `set_app_icon` command (`256x256` tile on all platforms + `512x512` macOS
 * squircle with drop shadow when `includeMac` is true).
 */
export async function renderThemeAppIcon(
  themeId: string,
  includeMac: boolean,
): Promise<{ tilePng: string; macPng?: string }> {
  const entry = findShippedThemeIcon(themeId);
  if (!entry) throw new Error(`Unknown theme icon: ${themeId}`);
  const Comp = await loadThemeLogo(entry.id);
  if (!Comp) throw new Error(`Missing SVG for theme icon: ${themeId}`);

  const svgMarkup = serializeThemeLogoSvg(Comp, { size: 1024, textColor: entry.text });
  const img = await loadSvgImage(svgMarkup);

  const tileSide = 1024 - 2 * 16;
  const tilePng = drawFramedIcon(img, entry, 256, {
    x: 16,
    y: 16,
    size: tileSide,
    radius: Math.round(tileSide * 0.22),
  });

  if (!includeMac) return { tilePng };

  const macPng = drawFramedIcon(img, entry, 512, {
    x: 100,
    y: 100,
    size: 824,
    radius: 185,
    shadow: true,
  });

  return { tilePng, macPng };
}
