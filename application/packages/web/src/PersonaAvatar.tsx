/**
 * A persona's picture, drawn from its style and number (`persona/avatars.ts`
 * for procedural styles, or lazy shipped theme SVG marks via
 * `persona/themeAvatars.ts` for `icons`) as React SVG elements: no innerHTML,
 * and a name's initials are text content. Each picture has its own clip id,
 * and its gradients ids made from it (or `useId` inside theme marks), so many
 * can share a page. An edge in the theme's divider color keeps a picture apart
 * from a page of its own color; details too small to see at the size drawn are
 * left out (visibleAt). The one new leaf part the persona kind adds:
 * packages/web/src/ui has no part that draws generated pictures.
 * Spec: docs/contrib/personas.md (sections 7.3, 7.4)
 */
import { createElement, memo, useEffect, useId, useMemo, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import type { AvatarStyle } from './personaBody';
import { drawAvatar, mergePixelCells, visibleAt } from './persona/avatars';
import { personaThemeIconId } from './persona/themeAvatars';
import { ThemeTileRenderContext, type ThemeTileRenderMode } from './themeIconTile';
import { getCachedThemeLogo, loadThemeLogo, type LazyThemeLogoId } from './themeLogoResolver';
import type { ThemeLogoProps } from './themeLogos';

/** kebab-case SVG attribute names to the camelCase React expects. */
const reactAttr = (name: string) => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
const EMBEDDED_TILE: ThemeTileRenderMode = { fullBleed: true, box: 48 };
const CLIP_RADIUS = 11;

export const PersonaAvatar = memo(function PersonaAvatar({ style, n, name, size, className = '', decorative = false }: {
  style: AvatarStyle;
  n: number;
  name: string;
  size: number;
  className?: string;
  /** Beside the persona's own name (rows, the hero, pills, picker rows): hidden
   *  from screen readers, which would read the name twice. */
  decorative?: boolean;
}) {
  const { t } = useTranslation('common');
  const iconId = style === 'icons' ? personaThemeIconId(n) : null;
  const [loadedIcon, setLoadedIcon] = useState<{ id: LazyThemeLogoId; Comp: ComponentType<ThemeLogoProps> } | null>(() => {
    if (!iconId) return null;
    const cached = getCachedThemeLogo(iconId);
    return cached ? { id: iconId, Comp: cached } : null;
  });
  useEffect(() => {
    if (!iconId) return;
    const cached = getCachedThemeLogo(iconId);
    if (cached) {
      setLoadedIcon((prev) => (prev?.id === iconId ? prev : { id: iconId, Comp: cached }));
      return;
    }
    let cancelled = false;
    void loadThemeLogo(iconId).then((Comp) => {
      if (!cancelled && Comp) setLoadedIcon({ id: iconId, Comp });
    });
    return () => { cancelled = true; };
  }, [iconId]);
  const ThemeComp = iconId ? (getCachedThemeLogo(iconId) ?? (loadedIcon?.id === iconId ? loadedIcon.Comp : null)) : null;

  const drawing = useMemo(() => (style === 'icons' ? null : drawAvatar(style, n, name)), [style, n, name]);
  // On the page: no detail too small to see at this size, and a Pixel picture's squares merged by color.
  const shapes = useMemo(() => {
    if (!drawing) return [];
    const seen = visibleAt(drawing.shapes, size);
    return style === 'pixel' ? mergePixelCells(seen) : seen;
  }, [drawing, size, style]);
  const clipId = `pa${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const a11y = decorative ? { 'aria-hidden': true as const } : { role: 'img' as const, 'aria-label': name.trim() || t(`personaForm.avatarStyles.${style}`) };

  if (iconId) {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" className={`shrink-0 ${className}`} {...a11y}>
        <defs>
          <clipPath id={clipId}>
            <rect width="48" height="48" rx={CLIP_RADIUS} />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          {ThemeComp ? (
            <ThemeTileRenderContext.Provider value={EMBEDDED_TILE}>
              <ThemeComp />
            </ThemeTileRenderContext.Provider>
          ) : (
            <rect width="48" height="48" className="fill-pn/10" />
          )}
        </g>
        {/* The theme's divider color: a light picture on a light theme and a dark one on a dark theme keep their edge. */}
        <rect x="0.5" y="0.5" width="47" height="47" rx={CLIP_RADIUS - 0.5} fill="none" className="stroke-divider" />
      </svg>
    );
  }

  // A gradient's id in the drawing is the picture's own; on the page it takes the clip's id in front.
  const own = (v: string | number) => (typeof v === 'string' ? v.replace(/url\(#([\w-]+)\)/g, (_, id: string) => `url(#${clipId}-${id})`) : v);
  return (
    <svg width={size} height={size} viewBox={drawing!.viewBox} className={`shrink-0 ${className}`} {...a11y}>
      <defs>
        <clipPath id={clipId}>
          <rect width="48" height="48" rx={drawing!.clipRadius} />
        </clipPath>
        {drawing!.clips?.map((c) => (
          <clipPath key={c.id} id={`${clipId}-${c.id}`}>
            {createElement(c.shape.tag, Object.fromEntries(Object.entries(c.shape.attrs).map(([k, v]) => [reactAttr(k), own(v)])))}
          </clipPath>
        ))}
        {drawing!.gradients.map((g) => createElement(
          g.kind === 'linear' ? 'linearGradient' : 'radialGradient',
          { key: g.id, id: `${clipId}-${g.id}`, ...g.attrs },
          g.stops.map((s, i) => <stop key={i} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity} />),
        ))}
      </defs>
      <g clipPath={`url(#${clipId})`}>
        {shapes.map((s, i) => createElement(
          s.tag,
          { key: i, ...Object.fromEntries(Object.entries(s.attrs).map(([k, v]) => [reactAttr(k), own(v)])) },
          s.text,
        ))}
      </g>
      {/* The theme's divider color: a light picture on a light theme and a dark one on a dark theme keep their edge. */}
      <rect x="0.5" y="0.5" width="47" height="47" rx={drawing!.clipRadius - 0.5} fill="none" className="stroke-divider" />
    </svg>
  );
});
