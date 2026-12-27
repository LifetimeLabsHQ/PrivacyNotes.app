import { useSyncExternalStore } from 'react';
import { credentialKey, isDemoMode } from './demo';
import { readFlag } from './localStore';
import { isServerWriteBlocked, useSyncPaused } from './syncPause';
import { isBelowVersionFloor, useBelowVersionFloor } from './versionFloor';
import { isLocalTruthOnly, useLocalTruthOnly } from './localOnly';

/**
 * Whether this device has pulled the account since its local copy was last
 * emptied: the gate a restore of our own backup waits behind, since a restore
 * matches notes by id and, before a pull, would add notes again under fresh ids.
 * A page load starts shut; the demo is always open; foreign importers never wait.
 */

let pulledClean = false;
let sharedPull = false;

// A peer clears the shared mark before it empties the database, even when
// it publishes no wipe notice (extensionCopyTabs.test.ts).
export function sharedPullIntact(): boolean {
  const marked = readFlag(PULLED_BEFORE_KEY());
  if (marked) sharedPull = true;
  return !sharedPull || marked;
}

/**
 * The same mark kept across starts for automatic backup: it reads the
 * copy and adds nothing to the vault, so a copy one pull filled and no wipe or
 * account change emptied since is whole to back up, even offline.
 */
const PULLED_BEFORE_KEY = () => credentialKey('privacynotes.pulledBefore');

function writePulledBefore(on: boolean): void {
  try {
    if (on) localStorage.setItem(PULLED_BEFORE_KEY(), '1');
    else localStorage.removeItem(PULLED_BEFORE_KEY());
  } catch {
    /* Storage refused: the backup waits for this start's own pull. */
  }
}
/** Counts the local wipes, so a pass that began before one cannot mark after it. */
let wipeGeneration = 0;
const listeners = new Set<() => void>();
const cleanPullListeners = new Set<() => void>();

// An incomplete mirror can postpone Trash cleanup past the first clean pass.
export function onCleanPull(listener: () => void): () => void {
  cleanPullListeners.add(listener);
  return () => { cleanPullListeners.delete(listener); };
}

/** The generation a pass captures as it starts, and hands back with its mark. */
export function wipeGenerationNow(): number {
  return wipeGeneration;
}

/**
 * Mark the pull. `startedAt` is the wipe generation the pass captured before
 * it began: a pass whose pull finished before a wipe and whose settings read
 * lands after it would otherwise reopen the gate over an emptied copy, and
 * the next session in the same tab would restore before its own first pull.
 */
export function markPulledClean(startedAt: number = wipeGeneration): void {
  if (startedAt !== wipeGeneration) return;
  for (const cb of cleanPullListeners) cb();
  if (pulledClean) return;
  pulledClean = true;
  writePulledBefore(true);
  sharedPull = readFlag(PULLED_BEFORE_KEY());
  for (const cb of listeners) cb();
}

/** After a wipe or an account change, the local copy no longer belongs to the last pull. */
export function resetPulledClean(): void {
  writePulledBefore(false);
  forgetTabPull();
}

export function forgetTabPull(): void {
  sharedPull = false;
  invalidatePull();
}

function invalidatePull(): void {
  wipeGeneration += 1;
  if (!pulledClean) return;
  pulledClean = false;
  for (const cb of listeners) cb();
}

export function hasPulledClean(): boolean {
  return pulledClean;
}

/** A pull finished on this device, in this start or an earlier one, and no
 *  wipe or account change came after it. */
export function hasPulledBefore(): boolean {
  return pulledClean || readFlag(PULLED_BEFORE_KEY());
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    // Retain sharedPull so an extension copy still detects the missing mark.
    if (event.newValue === null && (event.key === null || event.key === PULLED_BEFORE_KEY())) invalidatePull();
  });
}

/** Whether an automatic backup may read the copy: the restore gate, or a
 *  pull from an earlier start (hasPulledBefore). */
export function backupGateOpen(): boolean {
  return restoreGateNow() === 'open' || hasPulledBefore();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** 'open' lets a restore run; every other value is why it waits. A device
 *  whose sync cannot run never pulls, so its value names that reason. */
export type RestoreGate = 'open' | 'wait' | 'paused' | 'belowFloor';

export function restoreGate(s: {
  pulled: boolean;
  demo: boolean;
  /** True when the vault was born locally and has never synced (localOnly or neverSynced). */
  localTruth?: boolean;
  /** isServerWriteBlocked(): below the release floor, or paused by the user. */
  blocked: boolean;
  belowFloor: boolean;
}): RestoreGate {
  if (s.pulled || s.demo || s.localTruth) return 'open';
  if (!s.blocked) return 'wait';
  return s.belowFloor ? 'belowFloor' : 'paused';
}

/** The gate as it stands, for the door about to write. */
export function restoreGateNow(): RestoreGate {
  return restoreGate({
    pulled: pulledClean,
    demo: isDemoMode(),
    localTruth: isLocalTruthOnly(),
    blocked: isServerWriteBlocked(),
    belowFloor: isBelowVersionFloor(),
  });
}

/** Reactive restoreGateNow(), so the Restore tab opens when the pull lands. */
export function useRestoreGate(): RestoreGate {
  const pulled = useSyncExternalStore(subscribe, hasPulledClean, () => false);
  const paused = useSyncPaused();
  const belowFloor = useBelowVersionFloor();
  const localTruth = useLocalTruthOnly();
  return restoreGate({ pulled, demo: isDemoMode(), localTruth, blocked: paused || belowFloor, belowFloor });
}

/** The line each closed gate shows, from the importExport catalog. */
export const RESTORE_WAIT_LINE: Record<Exclude<RestoreGate, 'open'>, string> = {
  wait: 'importExport:restoreGate.wait',
  paused: 'importExport:restoreGate.paused',
  belowFloor: 'importExport:restoreGate.belowFloor',
};
