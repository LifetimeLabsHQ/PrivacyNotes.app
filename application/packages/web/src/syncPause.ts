import { useSyncExternalStore } from 'react';
import { isBelowVersionFloor } from './versionFloor';
import { createListeners } from './listeners';
import { readFlag } from './localStore';

/**
 * Sync pause on the release floor's seam (versionFloor.ts): every server write asks
 * `isServerWriteBlocked()`. Device-local (a flag about the server cannot travel through
 * it) and NEVER clears itself: a silent auto-resume would break the switch's promise.
 * The heartbeat is NOT gated: it carries no note data and tells a revoked device it was revoked.
 */

const STORAGE_KEY = 'privacynotes.syncPaused';

// Unreadable storage reads as off: fail open, sync runs.
let paused = readFlag(STORAGE_KEY);
const { subscribe, notify } = createListeners();

// A pause set in another tab reaches this one: the storage event fires in
// every other tab of this origin, so the device stops talking to the server
// in all of them, as the switch promises. A null key is a
// cleared storage.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY && e.key !== null) return;
    const next = readFlag(STORAGE_KEY);
    if (next === paused) return;
    paused = next;
    notify();
  });
}

export function isSyncPaused(): boolean {
  return paused;
}

export function setSyncPaused(next: boolean): void {
  if (paused === next) return;
  paused = next;
  try {
    if (next) localStorage.setItem(STORAGE_KEY, '1');
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked - the in-memory flag still holds for this session.
  }
  notify();
}

/**
 * The dead man's switch hold: set when the server says this account was wiped
 * after this device last looked. It lasts until the answer or the end of
 * the vault key's lifetime. Closing the app mid-dialog leaves the wipe unacknowledged.
 */
let dmsHeld = false;

export function isDmsHeld(): boolean {
  return dmsHeld;
}

export function setDmsHold(next: boolean): void {
  if (dmsHeld === next) return;
  dmsHeld = next;
  notify();
}

/** Subscribe to local sync pause or DMS hold changes. */
export function subscribeSyncPause(listener: () => void): () => void {
  return subscribe(listener);
}

/**
 * The one question every server-write path asks. Composes the release
 * floor, the user pause and the dead man's switch hold so a new
 * blocked-state never needs another sweep over the twelve call sites.
 */
export function isServerWriteBlocked(): boolean {
  return isBelowVersionFloor() || isSyncPaused() || dmsHeld;
}

/** Reactive isSyncPaused() for the pill and the sync panel. */
export function useSyncPaused(): boolean {
  return useSyncExternalStore(subscribe, isSyncPaused, () => false);
}

