import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { StatusLine } from './ui';

/**
 * How far the phrase-change pass has come, for the line in Settings >
 * Security > Your Phrase; null while none runs. Kept apart from
 * reencryptPass.ts, which loads only after a phrase change.
 */
let percent: number | null = null;
const listeners = new Set<() => void>();

/** The pass reports its share done, 0 to 100, or null when it stops. */
export function setReencryptProgress(next: number | null): void {
  const value = next === null ? null : Math.max(0, Math.min(100, Math.floor(next)));
  if (value === percent) return;
  percent = value;
  for (const cb of listeners) cb();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function getSnapshot() {
  return percent;
}

/** The share done while a pass runs, else null. */
function useReencryptProgress(): number | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}

/** "Encrypting older data again: 62%" while a pass runs; nothing otherwise. */
export function ReencryptProgressLine() {
  const { t } = useTranslation('security');
  const percent = useReencryptProgress();
  if (percent === null) return null;
  return <StatusLine busy>{t('reencryptPass.progress', { percent })}</StatusLine>;
}
