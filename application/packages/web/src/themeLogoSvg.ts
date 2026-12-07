/**
 * Shared client-side serializer that renders any lazy theme logo React
 * component into a standalone SVG string for rasterization (used by both
 * Settings > System > App icon and Persona `icons` PNG export).
 *
 * Lives off the boot path and keeps `themeIconTile.tsx` DOM-free for SSR.
 */
import { createElement, type ComponentType } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { ThemeTileRenderContext, type ThemeTileRenderMode } from './themeIconTile';
import type { ThemeLogoProps } from './themeLogos';

const FULL_BLEED_MODE: ThemeTileRenderMode = { fullBleed: true };

export function serializeThemeLogoSvg(
  Comp: ComponentType<ThemeLogoProps>,
  { size = 1024, textColor, fullBleed = false }: { size?: number; textColor?: string; fullBleed?: boolean } = {},
): string {
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    const inner = createElement(Comp, { className: 'w-full h-full' });
    const tree = fullBleed
      ? createElement(ThemeTileRenderContext.Provider, { value: FULL_BLEED_MODE }, inner)
      : inner;
    flushSync(() => {
      root.render(tree);
    });
    const svg = host.querySelector('svg');
    if (!svg) throw new Error('Theme logo did not render an SVG.');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    if (textColor) svg.setAttribute('style', `color:${textColor}`);
    const xml = new XMLSerializer().serializeToString(svg);
    const openEnd = xml.indexOf('>');
    return openEnd !== -1 && /\bxmlns=/.test(xml.slice(0, openEnd))
      ? xml
      : xml.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  } finally {
    root.unmount();
  }
}
