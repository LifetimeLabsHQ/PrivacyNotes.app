import { useSyncExternalStore } from 'react';
import { compareSemver } from './versionCheck';
import { VERSION } from './version';

/**
 * "This build is below the release floor" as app-wide state. A below-floor
 * client works locally but stops writing to the server: the floor is only
 * raised when an old client's writes could damage data newer devices pull.
 */

/**
 * The stored floor is compared against the CURRENT VERSION, so updating
 * un-pauses at once; no report and unreadable storage mean "not below".
 */
const STORAGE_KEY = 'privacynotes.versionFloor.signed';
const UNSIGNED_STORAGE_KEY = 'privacynotes.versionFloor';

type Stored = { minVersion: string | null; issued: number | null };

function readStored(): Stored {
  try {
    if (typeof localStorage === 'undefined') return { minVersion: null, issued: null };
    localStorage.removeItem(UNSIGNED_STORAGE_KEY);
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { minVersion: null, issued: null };
    const parsed = JSON.parse(raw) as { minVersion?: unknown; issued?: unknown };
    return {
      minVersion: typeof parsed?.minVersion === 'string' ? parsed.minVersion : null,
      issued: Number.isSafeInteger(parsed?.issued) ? (parsed.issued as number) : null,
    };
  } catch {
    // Unreadable storage: fail open, treat as no floor.
    return { minVersion: null, issued: null };
  }
}

const stored = readStored();
let floor: string | null = stored.minVersion;
let issued: number | null = stored.issued;
const listeners = new Set<() => void>();

// A floor written in another tab reaches this one via the storage event, so
// every open tab of this origin stops writing at once (syncPauseTabs.test.ts).
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY && e.key !== null) return;
    const next = readStored();
    if (next.minVersion === floor && next.issued === issued) return;
    const changed = next.minVersion !== floor;
    floor = next.minVersion;
    issued = next.issued;
    if (changed) for (const cb of listeners) cb();
  });
}

/**
 * Record the floor this channel's signed policy reported (null when it carries
 * none), with its `issued` time, persisted so the next launch enforces it at
 * once. An unreadable or unsigned policy is no report: callers keep their floor,
 * and only a published lower floor lowers it. An older `issued` report is ignored.
 */
export function reportVersionFloor(minVersion: string | null, issuedAt?: number): void {
  if (issuedAt !== undefined && issued !== null) {
    if (issuedAt < issued || (issuedAt === issued && minVersion !== floor)) return;
  }
  // A report without a time (the dev hook, tests) clears the time held, so a
  // signed policy is taken again afterwards.
  const nextIssued = issuedAt ?? null;
  if (floor === minVersion && issued === nextIssued) return;
  const changed = floor !== minVersion;
  floor = minVersion;
  issued = nextIssued;
  try {
    if (minVersion === null && issued === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify({ minVersion, issued }));
  } catch {
    // Storage blocked - the in-memory flag still holds for this session.
  }
  if (changed) for (const cb of listeners) cb();
}

/** The last reported floor, or null when none is known. */
export function knownVersionFloor(): string | null {
  return floor;
}

/** True when the running build is below the last reported floor. */
export function isBelowVersionFloor(): boolean {
  return floor !== null && compareSemver(VERSION, floor) < 0;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Reactive isBelowVersionFloor() for the SyncStatus pill and store toast. */
export function useBelowVersionFloor(): boolean {
  return useSyncExternalStore(subscribe, isBelowVersionFloor, () => false);
}

// Dev-only console hook: `pnpm dev` does not serve /version.json, so this is
// the only way to exercise the floor pause locally. Persists like a real
// report - clear with __pnVersionFloor(null) when done. Folded out of every
// shipped build by import.meta.env.DEV.
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__pnVersionFloor = (
    minVersion: string | null,
  ) => reportVersionFloor(minVersion);
}
