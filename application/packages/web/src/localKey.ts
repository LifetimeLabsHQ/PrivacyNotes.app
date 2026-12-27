import { onLockWipe } from './lockWipe';

/**
 * Holder for the local-data key (the at-rest seal key). Auth registers it
 * BEFORE setAuth: the fresh-vault seed writes notes first. Sign-out zeroes it
 * in place, so take `localDataKeyCopy()` per use, never across an await.
 */

let current: Uint8Array | null = null;
const clearListeners = new Set<() => void>();
const replaceListeners = new Set<() => void>();

/** Runs whenever the key is cleared. The seal layer drops its plaintext
 *  memo through this, so cached content can never outlive the key. */
export function onLocalDataKeyCleared(cb: () => void): void {
  clearListeners.add(cb);
}

/** Runs when a key registers in place of a different one: a sign-in with
 *  another phrase, also after a sign-out that kept its key for a flush still
 *  running. The key ring forgets that phrase's epochs through this
 *  (keyRing.ts). The same key again (an unlock) keeps them. */
export function onLocalDataKeyReplaced(cb: () => void): void {
  replaceListeners.add(cb);
}

/** A view cache belongs to one unlocked session, even across a key swap without a reload. */
export function onSessionWipe(clear: () => void): () => void {
  sessionListeners.add(clear);
  return () => { sessionListeners.delete(clear); };
}

const sessionListeners = new Set<() => void>();
const wipeSession = () => notify(sessionListeners);
onLockWipe(wipeSession);
onLocalDataKeyCleared(wipeSession);
onLocalDataKeyReplaced(wipeSession);

function notify(listeners: Set<() => void>): void {
  for (const cb of listeners) {
    try { cb(); } catch { /* One failed cleanup must not skip the rest. */ }
  }
}

export function hasLocalDataKey(copy?: Uint8Array): boolean {
  return current !== null && current.some((b) => b !== 0)
    && (!copy || (current.length === copy.length && current.every((b, i) => b === copy[i])));
}

export function registerLocalDataKey(key: Uint8Array): void {
  const same = hasLocalDataKey(key);
  const previous = current;
  current = key;
  if (same) return;
  if (previous && previous !== key) {
    // Two views can share storage. Preserve the bytes of the incoming key.
    if (previous.buffer !== key.buffer) previous.fill(0);
    else {
      const start = key.byteOffset - previous.byteOffset;
      previous.fill(0, 0, Math.max(0, start));
      previous.fill(0, Math.max(0, start + key.length));
    }
  }
  notify(replaceListeners);
}

export function clearLocalDataKey(): void {
  if (current) current.fill(0);
  current = null;
  notify(clearListeners);
}

/**
 * A defensive copy of the key, or null when no usable key exists. An
 * all-zero buffer means sign-out already zeroed the registered array in
 * place - callers must treat that exactly like "no key registered".
 */
export function localDataKeyCopy(): Uint8Array | null {
  return current && hasLocalDataKey() ? new Uint8Array(current) : null;
}
