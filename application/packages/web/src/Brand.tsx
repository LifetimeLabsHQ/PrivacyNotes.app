/**
 * The PrivacyNotes wordmark. This file is the ONLY place the two-tone markup
 * exists in the app; `check:house` fails on a hand-written copy of it. Both
 * halves are bold like the mark beside them; the blue span carries color alone.
 */

// Fold Blue, the blue of the logo files, on every ground. The one exception is
// the sidebar brand button in a palette other than Default, which tints it
// with the accent until hovered (`pn-brand-blue` and `.pn-logo-host` in
// index.css).
// theme-ok: the wordmark is one fixed blue in every palette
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
