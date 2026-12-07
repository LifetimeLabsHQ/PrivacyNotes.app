import { createContext, useContext, useId, type ReactNode } from 'react';

export interface ThemeTileRenderMode {
  /** Omit the squircle clip (`rx=22`), molded bevel/shade edges, and inner rim stroke for edge-to-edge persona avatars and PNG exports. */
  fullBleed: boolean;
  /** Explicit user-unit width/height when nested inside an outer SVG viewBox (e.g. `48` inside `PersonaAvatar`). */
  box?: number;
}

/** Optional render mode override for `ThemeTile`; default `null` renders the standard squircle app/sidebar icon. */
export const ThemeTileRenderContext = createContext<ThemeTileRenderMode | null>(null);

export interface ThemeTileProps {
  className?: string;
  /** Top (or top-left) gradient stop of the full-bleed squircle tile. */
  top: string;
  /** Optional midpoint gradient stop for three-stop depth. */
  mid?: string;
  /** Bottom (or bottom-right) gradient stop. */
  bottom: string;
  /** Gradient direction: vertical ('v') or top-left to bottom-right ('d'). */
  dir?: 'v' | 'd';
  /** Optional soft radial backlight behind the icon subject. */
  glow?: string;
  glowOpacity?: number;
  glowY?: string;
  /** Crisp inner rim stroke matching NoteBoyMark's 2px rx=21 border. */
  rim: string;
  rimOpacity?: number;
  /** Top-left molded highlight bevel opacity (NoteBoyMark tactile edge). */
  bevel?: number;
  /** Bottom-right molded depth edge opacity. */
  shade?: number;
  /** Optional scale applied around (50, 50) to push the subject boldly toward full-bleed. */
  scale?: number;
  dx?: number;
  dy?: number;
  /** Optional theme-specific SVG `<defs>` placed cleanly at the SVG root. */
  defs?: ReactNode;
  children: ReactNode;
}

/**
 * Shared full-bleed rounded squircle tile (`rx=22`, matching `NoteBoyMark`) for
 * every bespoke theme mark. Keeps sidebar logos, Settings > System > App icon,
 * native desktop icons, and `/themes` consistent as sculpted app icons.
 *
 * Pure React SVG (no DOM or storage imports) so `themes-page.ts` SSR can render
 * every icon in Node via `renderToStaticMarkup`.
 */
export function ThemeTile({
  className = 'w-full h-full',
  top,
  mid,
  bottom,
  dir = 'd',
  glow,
  glowOpacity = 0.28,
  glowY = '48%',
  rim,
  rimOpacity = 0.52,
  bevel = 0.22,
  shade = 0.2,
  scale = 1,
  dx = 0,
  dy = 0,
  defs,
  children,
}: ThemeTileProps) {
  const mode = useContext(ThemeTileRenderContext);
  const uid = useId().replace(/:/g, '');
  const clip = `pn-tt-c-${uid}`;
  const bg = `pn-tt-b-${uid}`;
  const rad = `pn-tt-g-${uid}`;

  const xform =
    scale !== 1 || dx !== 0 || dy !== 0
      ? `translate(${50 + dx} ${50 + dy}) scale(${scale}) translate(-50 -50)`
      : undefined;

  if (mode?.fullBleed) {
    const dim = mode.box !== undefined ? String(mode.box) : '100%';
    return (
      <svg x="0" y="0" width={dim} height={dim} viewBox="0 0 100 100" overflow="hidden" aria-hidden="true">
        <defs>
          <linearGradient id={bg} x1="0" y1="0" x2={dir === 'd' ? '1' : '0'} y2="1">
            <stop offset="0%" stopColor={top} />
            {mid && <stop offset="52%" stopColor={mid} />}
            <stop offset="100%" stopColor={bottom} />
          </linearGradient>
          {glow && (
            <radialGradient id={rad} cx="50%" cy={glowY} r="58%">
              <stop offset="0%" stopColor={glow} stopOpacity={glowOpacity} />
              <stop offset="100%" stopColor={glow} stopOpacity="0" />
            </radialGradient>
          )}
          {defs}
        </defs>
        <rect width="100" height="100" fill={`url(#${bg})`} />
        {glow && <rect width="100" height="100" fill={`url(#${rad})`} />}
        {xform ? <g transform={xform}>{children}</g> : children}
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <defs>
        <clipPath id={clip}>
          <rect width="100" height="100" rx="22" />
        </clipPath>
        <linearGradient id={bg} x1="0" y1="0" x2={dir === 'd' ? '1' : '0'} y2="1">
          <stop offset="0%" stopColor={top} />
          {mid && <stop offset="52%" stopColor={mid} />}
          <stop offset="100%" stopColor={bottom} />
        </linearGradient>
        {glow && (
          <radialGradient id={rad} cx="50%" cy={glowY} r="58%">
            <stop offset="0%" stopColor={glow} stopOpacity={glowOpacity} />
            <stop offset="100%" stopColor={glow} stopOpacity="0" />
          </radialGradient>
        )}
        {defs}
      </defs>
      <g clipPath={`url(#${clip})`}>
        <rect width="100" height="100" fill={`url(#${bg})`} />
        {glow && <rect width="100" height="100" fill={`url(#${rad})`} />}
        {bevel > 0 && (
          <path
            d="M0 0 H100 V5 H8 Q5 5 5 8 V100 H0 Z"
            fill="#FFFFFF"
            fillOpacity={bevel}
          />
        )}
        {shade > 0 && (
          <path
            d="M95 0 H100 V100 H0 V95 H90 Q95 95 95 90 Z"
            fill="#000000"
            fillOpacity={shade}
          />
        )}
        {xform ? <g transform={xform}>{children}</g> : children}
        <rect
          x="1"
          y="1"
          width="98"
          height="98"
          rx="21"
          fill="none"
          stroke={rim}
          strokeOpacity={rimOpacity}
          strokeWidth="2"
        />
      </g>
    </svg>
  );
}
