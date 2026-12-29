// The Ninja mark, drawn on Phosphor's 24-unit grid (Phosphor has no ninja).
// Defaults to full real colors (`tone = 'real'`, ink face, amber bandana,
// cream slit, with a light rim in dark themes); pass `tone="theme"` to tint it.
import { useCallback, useRef, useState } from 'react';

/** The key's memory trick: ⌘K, K for Katana. English in every language on
 *  purpose: the K is the key's letter, so a translation would lose the joke.
 *  Never move it into a catalog. */
export const KATANA_LINE = 'K for Katana';
/** The same trick straight after the key cap itself, where the full line
 *  would say the K twice: "[⌘K] for Katana". */
export const KATANA_AFTER_KEY = 'for Katana';

export interface NinjaGaze {
  x: 0 | 1 | 2 | 3 | 4 | 5;
  y: 'center' | 'up' | 'mid' | 'down';
}

const TYPING_SETTLE_MS = 620;

/** Attentive gaze steps for the Ninja box: follow typed length smoothly toward
 *  the input, subtly scan while typing, and glance down when arrowing rows. */
export function ninjaGaze(queryLength: number, activeRow: number, typing: boolean): NinjaGaze {
  const x: NinjaGaze['x'] =
    queryLength <= 0 ? 0
    : queryLength <= 2 ? 1
    : queryLength <= 6 ? 2
    : queryLength <= 11 ? 3
    : queryLength <= 16 ? 4
    : 5;
  const y: NinjaGaze['y'] =
    activeRow > 0 ? 'down'
    : typing && queryLength > 0 ? (queryLength % 2 === 0 ? 'mid' : 'up')
    : 'center';
  return { x, y };
}

/** Tracks live typing in the Ninja box from query events (single render per
 *  keystroke, no effects) and settles the eye scan after a brief pause. */
export function useNinjaTyping(): { typing: boolean; onQuery: (next: string) => void; cancel: () => void } {
  const [typing, setTyping] = useState(false);
  const timer = useRef<number | null>(null);
  const cancel = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  const onQuery = (next: string) => {
    cancel();
    if (!next) {
      setTyping(false);
      return;
    }
    setTyping(true);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setTyping(false);
    }, TYPING_SETTLE_MS);
  };
  return { typing, onQuery, cancel };
}

export function NinjaIcon({
  size = 16,
  tone = 'real',
  className,
  gaze,
}: {
  size?: number;
  tone?: 'theme' | 'real';
  className?: string;
  gaze?: NinjaGaze;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      data-gaze-x={gaze?.x || undefined}
      data-gaze-y={gaze && gaze.y !== 'center' ? gaze.y : undefined}
      className={`pn-ninja${tone === 'real' ? ' pn-ninja-real' : ''}${className ? ` ${className}` : ''}`}
    >
      <path className="nj-band" d="M4.5 9.1C2.9 7.3 1.2 7.5.4 9.0c1.3-.4 2.4 0 3.7 1.0z" />
      <path className="nj-band-deep" d="M4.3 10.0C2.6 10.3 1.4 11.5 1.4 13.2c1.0-1.1 2.0-1.6 3.0-1.8z" />
      <circle className="nj-face" cx="12.5" cy="13" r="9" strokeWidth="1" />
      <path className="nj-band" d="M4.4 8.55Q12.4 7.35 20.1 7.75c.75.7 1.25 1.65 1.35 2.65Q12.55 9.95 3.45 11.1c.15-1.0.48-1.85.95-2.55Z" />
      <circle className="nj-band" cx="4.05" cy="9.75" r="1.05" />
      <rect className="nj-slit" x="6.3" y="11.6" width="12.4" height="4.65" rx="2.32" />
      <g className="nj-eyes">
        <ellipse className="nj-eye" cx="10.15" cy="13.92" rx="1.32" ry="1.46" />
        <ellipse className="nj-eye" cx="14.85" cy="13.92" rx="1.32" ry="1.46" />
        {/* The catchlights read from about 24 px up; smaller, they are a blur. */}
        {size >= 24 && (
          <>
            <circle className="nj-glint" cx="10.6" cy="13.38" r=".44" />
            <circle className="nj-glint" cx="15.3" cy="13.38" r=".44" />
          </>
        )}
      </g>
    </svg>
  );
}
