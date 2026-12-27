/**
 * Tone of one logged value against the person's own days. `dayTone` in
 * `stats/statsParts.tsx` decides; this file only names the looks, so the
 * boot-path list row and the lazy Statistics paint a tone the same way.
 */
export const PILL_TONE = {
  good: 'bg-success/10 text-success-strong',
  bad: 'bg-danger/10 text-danger-strong',
  warn: 'bg-warning/10 text-warning-strong',
  neutral: 'bg-surface-0 text-pn-soft',
} as const;
export type PillTone = keyof typeof PILL_TONE;

/** The same tones as a paint, for a dot or a strip; neutral takes the tracker's own color. */
export function tonePaint(tone: PillTone, trackerColor: string): string {
  return tone === 'good' ? 'var(--color-success)' : tone === 'bad' ? 'var(--color-danger)' : tone === 'warn' ? 'var(--color-warning)' : trackerColor;
}
