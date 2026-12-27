import { onDiagnosticsEnd } from './syncDiagnostics';
import { isDemoMode } from './demo';
import { useSyncExternalStore } from 'react';

/**
 * The last CLEAN "Verify sync" result on this device (time and item count), for
 * the sync panel's "Verified 2 h ago" line. Only clean results are recorded
 * (in_sync, no blobs queued): the line claims full agreement, so a diverged or
 * busy check must not refresh it. Cleared with local state on sign-out.
 */

export type VerifyStamp = { at: number; items: number };

const STORAGE_KEY = 'privacynotes.verifyStamp';

function readStored(): VerifyStamp | null {
  try {
    if (isDemoMode() || typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VerifyStamp;
    if (typeof parsed?.at !== 'number' || typeof parsed?.items !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

let stamp: VerifyStamp | null = readStored();
const listeners = new Set<() => void>();

function forgetStamp(): void {
  if (!stamp) return;
  stamp = null;
  for (const cb of listeners) cb();
}
onDiagnosticsEnd(forgetStamp);

export function clearVerifyStamp(): void {
  if (!isDemoMode()) {
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* Memory still clears. */ }
  }
  forgetStamp();
}

export function recordCleanVerify(items: number): void {
  if (isDemoMode()) return;
  stamp = { at: Date.now(), items };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stamp));
  } catch {
    // Storage blocked - the in-memory stamp still serves this session.
  }
  for (const cb of listeners) cb();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useVerifyStamp(): VerifyStamp | null {
  return useSyncExternalStore(subscribe, () => stamp, () => null);
}
