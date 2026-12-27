/**
 * The PrivacyNotes wordmark. This file is the ONLY place the two-tone markup
 * exists in the app; `check:house` fails on a hand-written copy of it. Both
 * halves are bold like the mark beside them; the blue span carries color alone.
 */

// The palette can change the wordmark independently of the document icon.
// theme-ok: Fold Blue is the fallback outside the palette rules in themes-prose-brand.css.
const BRAND_BLUE = 'text-[#4F6BD5] pn-brand-blue';

// Both halves are named per tone, never inherited: an inherited ink half goes
// gray on a muted paragraph while the blue stays full strength, so the mark
// reads as two colors of text rather than as one wordmark.
const TONE = {
  // The app, the admin console, the marketing pages, every paper ground.
  // `--brand-ink` resolves to the app ink, or to --wl-ink inside `.pn-washi`.
  paper: 'text-[var(--brand-ink)]',
  // A permanently dark slab: the site footer.
  dark: 'text-white',
  // A homepage slab painted `bg-[var(--wl-slab)]`: ink in light, a raised
  // sumi surface in dark.
  // The ink half takes the slab's text color.
  invert: 'text-[var(--wl-on-slab)]',
} as const;

/**
 * @param tone   Which ground the wordmark sits on. Defaults to paper.
 * @param suffix The display domain form, `.app`. Nothing else belongs here.
 */
export function Brand({ tone = 'paper', suffix = '' }: { tone?: keyof typeof TONE; suffix?: string }) {
  return (
    <span className={`font-bold ${TONE[tone]}`}>
      <span className={BRAND_BLUE}>Privacy</span>Notes{suffix}
    </span>
  );
}

/** SVG variant for standalone rasterized exports (e.g. Rewind share PNG). */
export function BrandSvg({ x, y, fontSize, ink, blue = '#4F6BD5', suffix = '' }: {
  x: number;
  y: number;
  fontSize: number;
  ink: string;
  blue?: string;
  suffix?: string;
}) {
  return (
    <text x={x} y={y} fontSize={fontSize} fontWeight="800" fill={ink} letterSpacing="-0.8">
      <tspan fill={blue}>Privacy</tspan>Notes{suffix}
    </text>
  );
}
