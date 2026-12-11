import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Strength } from './passwordGen';
import { rateLoginPassword, type PasswordRating } from './passwordStrength';

/* The four strength tiers as the generator's meter and a login's password
 * field draw them: how many of four segments fill, and in which tone. */
export const TIER_SEGMENTS: Record<Strength, number> = { weak: 1, fair: 2, strong: 3, veryStrong: 4 };
export const TIER_FILL: Record<Strength, string> = {
  weak: 'bg-danger',
  fair: 'bg-warning',
  strong: 'bg-success',
  veryStrong: 'bg-success',
};
export const TIER_TEXT: Record<Strength, string> = {
  weak: 'text-danger',
  fair: 'text-warning',
  strong: 'text-success',
  veryStrong: 'text-success',
};

/** The tier names: Weak, Fair, Strong, Very strong. */
export function useStrengthNames(): Record<Strength, string> {
  const { t } = useTranslation('auth');
  return {
    weak: t('loginForm.strengthWeak'),
    fair: t('loginForm.strengthFair'),
    strong: t('loginForm.strengthStrong'),
    veryStrong: t('loginForm.strengthVeryStrong'),
  };
}

/** A login's password rating (tier and reason), rated on the device; null
 *  for no password and until the engine has loaded. */
export function usePasswordRating(password: string, username = '', url = ''): PasswordRating | null {
  const [rating, setRating] = useState<PasswordRating | null>(null);
  useEffect(() => {
    if (!password) return;
    let live = true;
    rateLoginPassword(password, username, url).then(
      (next) => { if (live) setRating(next); },
      () => {},
    );
    return () => { live = false; };
  }, [password, username, url]);
  // Keep the last rating while the next one runs (a few ms), so the word
  // does not blink on each keystroke; drop it once the field is empty.
  return password ? rating : null;
}

/** A login's password strength, for the edit forms. */
export function usePasswordStrength(password: string, username = '', url = ''): Strength | null {
  return usePasswordRating(password, username, url)?.strength ?? null;
}

/** The tier name at the end of the password's label row, in the edit forms. */
export function StrengthWord({ strength }: { strength: Strength | null }) {
  const names = useStrengthNames();
  if (!strength) return null;
  return <span className={`shrink-0 text-meta font-medium whitespace-nowrap ${TIER_TEXT[strength]}`}>{names[strength]}</span>;
}

/** Four segments along the bottom edge inside a password field, so the
 *  rating takes no height of its own (the extension popup is short). The
 *  word beside the label says it in text. */
export function StrengthLine({ strength }: { strength: Strength | null }) {
  if (!strength) return null;
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-x-1.5 bottom-[3px] flex gap-0.5">
      {[1, 2, 3, 4].map((n) => (
        <span key={n} className={`flex-1 h-[3px] rounded-full ${n <= TIER_SEGMENTS[strength] ? TIER_FILL[strength] : 'bg-pn/10'}`} />
      ))}
    </span>
  );
}
