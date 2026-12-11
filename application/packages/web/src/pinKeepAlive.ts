/**
 * Hold the PIN window open while the user works in the note they unlocked
 * (any input of ACTIVITY_EVENTS), so "Re-lock after" is an idle window, not a countdown. Scope is the open note
 * only: opening another note ends the keep-alive. Input extends a window only
 * while it is still open, so input at a locked gate can never unlock it.
 */

import { ACTIVITY_EVENTS } from './appReLock';
import { markPinUnlocked, shouldPromptForPin } from './pin';

/**
 * How often the window is actually pushed forward. Every keystroke asks, but
 * a write per character buys nothing: the shortest window a user can pick is
 * a minute, so a stamp up to this old still leaves the note wide open.
 */
const WRITE_INTERVAL_MS = 10_000;

/**
 * Watch for input and keep the window open. Returns a teardown function. The
 * caller runs this only while a PIN-protected note is the open one.
 */
export function startPinKeepAlive(timeoutMinutes: number): () => void {
  let lastWriteAt = 0;

  function bump(): void {
    const now = Date.now();
    if (now - lastWriteAt < WRITE_INTERVAL_MS) return;
    if (shouldPromptForPin(timeoutMinutes)) return;
    lastWriteAt = now;
    markPinUnlocked();
  }

  for (const type of ACTIVITY_EVENTS) {
    document.addEventListener(type, bump, true);
  }
  return () => {
    for (const type of ACTIVITY_EVENTS) {
      document.removeEventListener(type, bump, true);
    }
  };
}
