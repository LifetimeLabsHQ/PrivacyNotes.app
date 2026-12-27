/**
 * The lock that reloads the page, so the phrase, keys and decrypted notes lose
 * their last reference. Apart from appReLock.ts, which windows without the
 * notes load: this module reaches the device key and the note store.
 */

import { invoke } from '@tauri-apps/api/core';
import { raceBounded } from './raceBounded';
import { keepReopenNote, markWidgetClearPending } from './appReLock';
import { hasStoredPhrase } from './biometric';
import { isDemoMode } from './demo';
import { noteAnchor } from './notesView/listPlace';
import { detectPlatform } from './devices';
import { appLockArmed } from './phraseAtRest';
import { clearPinUnlock } from './pin';
import { settleStoredSession } from './sessionSeal';

/** Clear any pending native TOTP deep link and wait up to `timeoutMs` so a reload cannot race IPC delivery. */
export async function dropPendingTotpAsync(
  action: 'lock' | 'signedOut',
  timeoutMs = 250,
): Promise<void> {
  if (isDemoMode() || detectPlatform() === 'web') return;
  let call: Promise<unknown>;
  try {
    call = Promise.resolve(invoke('take_deep_links', { action })).catch(() => {});
  } catch {
    return;
  }
  await raceBounded(call, timeoutMs, undefined);
}

/**
 * Whether this lock reloads instead of drawing the curtain: not with a phrase
 * at rest (it would sign in again), nor in an offline browser (no offline copy).
 */
export function lockReloadsPage(): boolean {
  if (isDemoMode()) return false;
  if (!appLockArmed() || hasStoredPhrase()) return false;
  return detectPlatform() !== 'web' || navigator.onLine !== false;
}

/**
 * Long jobs that hold the reload: idle counts input only, so a running import
 * would die with the page. While one holds, the lock draws the curtain and the
 * reload follows the last release. A job releases in a `finally`, once.
 */
const reloadHolds = new Set<symbol>();
const holdsEnded = new Set<() => void>();

export function holdLockReload(): () => void {
  const hold = Symbol('lock-reload-hold');
  reloadHolds.add(hold);
  return () => {
    if (!reloadHolds.delete(hold) || reloadHolds.size > 0) return;
    for (const done of Array.from(holdsEnded)) done();
  };
}

export function lockReloadHeld(): boolean {
  return reloadHolds.size > 0;
}

function holdsReleased(): Promise<void> {
  if (reloadHolds.size === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      holdsEnded.delete(done);
      resolve();
    };
    holdsEnded.add(done);
  });
}

/**
 * The cap on the wait for a note save and a sync pass. A save cut by it is in
 * the flush stash the next unlock replays; a cut pass runs again after unlock.
 * The settle time is the least it waits: a write no stash covers (a title, a
 * save its debounce had started) commits within it.
 */
export const LOCK_RELOAD_WAIT_MS = 5_000;
export const LOCK_RELOAD_SETTLE_MS = 300;
const LOCK_RELOAD_POLL_MS = 50;

export interface LockReloadDeps {
  /** A save this tab started has not written yet (flushStash.ts). */
  saveWaits: () => boolean;
  /** A sync pass runs (sync.ts). */
  syncRuns: () => boolean;
  /**
   * The person left after their last input: someone coming back waits on this
   * reload, so it skips the sync pass. Safe to cut: its plain pushes go to the
   * next page (`keepSentForReload`, run by `keep`). Saves are still waited for.
   */
  away?: boolean;
  /** The app left the lock meanwhile: the reload is no longer due. */
  cancelled: () => boolean;
  /** Called once the jobs have ended, before the wait: hide the screen. */
  onQuiet?: () => void;
  /** Store what the next page needs (the times-only reminder plan). */
  keep?: () => void | Promise<void>;
  reload: () => void;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * The reload of a lock, after its caller flushed the editors and put the lock
 * up; false when the app left the lock or cannot reload. Nothing is zeroed
 * first: the page dies anyway, a zeroed key would make the flush stash refuse,
 * and a running pass would push with it.
 */
export async function reloadForLock(deps: LockReloadDeps): Promise<boolean> {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? Date.now;
  await holdsReleased();
  if (deps.cancelled()) return false;
  deps.onQuiet?.();
  const start = now();
  const settled = start + LOCK_RELOAD_SETTLE_MS;
  const until = start + LOCK_RELOAD_WAIT_MS;
  while ((now() < settled || deps.saveWaits() || (!deps.away && deps.syncRuns())) && now() < until) {
    await wait(LOCK_RELOAD_POLL_MS);
    if (deps.cancelled()) return false;
  }
  // Asked again: the browser may have gone offline during a long hold.
  if (deps.cancelled() || !lockReloadsPage()) return false;
  const platform = detectPlatform();
  if (platform === 'ios' || platform === 'android') {
    // Both deletions share the remaining reload budget, even if one stalls.
    markWidgetClearPending();
    const widgets = import('./mobileWidgets').then(m => deps.cancelled() ? false : m.publishWidgetSnapshot(null));
    const catalog = platform === 'ios'
      ? import('./useShareInbox').then(m => deps.cancelled() ? false : m.publishShareCatalog(null))
      : true;
    await raceBounded(Promise.allSettled([widgets, catalog]).then(() => true), Math.max(0, until - now()), false);
    if (deps.cancelled()) return false;
  }
  keepReopenNote((id) => noteAnchor(id)?.ratio ?? null);
  try {
    await deps.keep?.();
  } catch {
    /* the lock screen rings nothing until the unlock */
  }
  if (deps.cancelled()) return false;
  clearPinUnlock();
  await dropPendingTotpAsync('lock');
  if (deps.cancelled()) return false;
  // The page ends with the seal key: a plain copy left is sealed while the key
  // still exists (sessionSeal.ts).
  settleStoredSession(true, true);
  deps.reload();
  return true;
}
