/**
 * Last-known device, quota and storage figures, so settings panels paint at
 * once instead of staying blank for a server round-trip. Display only, never
 * an authorization decision. Keyed by pubkey so accounts never mix; off in demo mode.
 */

import { isDemoMode } from './demo';
import type { DeviceRow, QuotaUsage, StorageSubRow } from './devices';

/** Shape written to storage. Versioned so a field change cannot resurrect
 *  a mismatched payload from an older build. */
type CachedPanel = {
  v: 1;
  pubkey: string;
  devices: DeviceRow[];
  quota: QuotaUsage;
  storageSubs: StorageSubRow[];
};

const LOCAL_KEY = 'privacynotes.panelcache';

/** Mirrors the stored value so repeat opens in one session skip the
 *  parse, and still work when localStorage throws (private windows). */
let memory: CachedPanel | null = null;

/**
 * Cached figures for this pubkey, or null when there is nothing usable.
 * Callers treat null as "render the loading state as before" - this is a
 * paint accelerator, never a source of truth.
 */
export function readPanelCache(pubkey: string): Omit<CachedPanel, 'v' | 'pubkey'> | null {
  if (isDemoMode()) return null;
  if (memory?.pubkey === pubkey) return memory;
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPanel;
    // A payload for another account, an older shape, or a truncated write
    // is discarded rather than repaired: the live read is moments away.
    if (parsed?.v !== 1 || parsed.pubkey !== pubkey || !parsed.quota) return null;
    memory = parsed;
    return parsed;
  } catch {
    return null;
  }
}

/** Record the figures a completed read batch produced. Best-effort. */
export function writePanelCache(
  pubkey: string,
  value: Omit<CachedPanel, 'v' | 'pubkey'>,
): void {
  if (isDemoMode()) return;
  const payload: CachedPanel = { v: 1, pubkey, ...value };
  memory = payload;
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(payload));
  } catch {
    // Quota or a private window - the in-memory copy still serves this
    // session, and the panel falls back to its loading state next boot.
  }
}

/**
 * Drop the cache. Called on sign-out and account deletion so the next
 * account never sees the previous one's figures even for one frame.
 */
export function clearPanelCache(): void {
  memory = null;
  try {
    localStorage.removeItem(LOCAL_KEY);
  } catch {
    /* nothing to do - the in-memory copy is already gone */
  }
}
