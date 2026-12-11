// The Ninja mark, drawn on Phosphor's 24-unit grid (Phosphor has no ninja).
// Two looks, like the logo (index.css, `.pn-ninja`):
// - `theme`: one ink in the accent; `.pn-jump` hover or logo=original shows real colors.
// - `real` (the homepage): the real colors, with a light rim in a dark theme.

/** The key's memory trick: ⌘K, K for Katana. English in every language on
 *  purpose: the K is the key's letter, so a translation would lose the joke.
 *  Never move it into a catalog. */
export const KATANA_LINE = 'K for Katana';
/** The same trick straight after the key cap itself, where the full line
 *  would say the K twice: "[⌘K] for Katana". */
export const KATANA_AFTER_KEY = 'for Katana';

export function NinjaIcon({ size = 16, tone = 'theme', className }: { size?: number; tone?: 'theme' | 'real'; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={`pn-ninja${tone === 'real' ? ' pn-ninja-real' : ''}${className ? ` ${className}` : ''}`}>
      <path className="nj-band" d="M4.2 8.4C2.6 7.2 1.2 7.8.6 9.4c1.3-.5 2.3-.2 3.3.5z" />
      <path className="nj-band" d="M4.3 9.6C2.9 9.8 1.9 11 2 12.6c.9-1 1.9-1.4 2.8-1.4z" />
      <circle className="nj-face" cx="12.5" cy="13" r="9" strokeWidth="1" />
      <path className="nj-band" d="M3.6 8.2 21 6.9l.5 3.1L4 11.4z" />
      <rect className="nj-slit" x="6.3" y="11.6" width="12.4" height="4.6" rx="2.3" />
      <circle className="nj-eye" cx="10.2" cy="13.9" r="1.35" />
      <circle className="nj-eye" cx="14.8" cy="13.9" r="1.35" />
      {/* The catchlights read from about 24 px up; smaller, they are a blur. */}
      {size >= 24 && (
        <>
          <circle className="nj-glint" cx="10.6" cy="13.5" r=".4" />
          <circle className="nj-glint" cx="15.2" cy="13.5" r=".4" />
        </>
      )}
    </svg>
  );
}
