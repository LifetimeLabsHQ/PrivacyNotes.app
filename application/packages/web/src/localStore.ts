/**
 * Small device values in localStorage. Every read and write survives storage
 * that throws (a private window, blocked site data): a read gives the
 * fallback, a write is dropped and the caller's memory copy holds for the page.
 */

import { isDemoMode } from './demo';

// Which pubkey owns the local IndexedDB. On a mismatch at sign-in the notes,
// blobs and lastSync are wiped first; without it the prior user's dirty notes
// would push under the new pubkey (a cross-user leak). Plain localStorage:
// the pubkey is not a secret and surviving sign-out is the point.
export const PUBKEY_OWNER_KEY = 'privacynotes.currentPubkey';

export function currentOwner(unreadable: string | null = null): string | null {
  if (isDemoMode()) return null;
  try {
    return localStorage.getItem(PUBKEY_OWNER_KEY);
  } catch {
    return unreadable;
  }
}

/** A '1' / '0' switch; off when unset or unreadable. */
export function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

/** A JSON value, or `fallback` when it is missing or unreadable. */
export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Storage refused: the caller's copy holds for this page. */
  }
}

/** A stored list of strings, other members dropped; empty when unreadable. */
export function readStringList(key: string, area: 'local' | 'session' = 'local'): string[] {
  try {
    const raw = (area === 'session' ? sessionStorage : localStorage).getItem(key);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}
