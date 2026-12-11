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

export function registerLocalDataKey(key: Uint8Array): void {
  const same = current !== null && current.length === key.length && current.some((b) => b !== 0) && current.every((b, i) => b === key[i]);
  current = key;
  if (!same) for (const cb of replaceListeners) cb();
}

export function clearLocalDataKey(): void {
  if (current) current.fill(0);
  current = null;
  for (const cb of clearListeners) cb();
}

/**
 * A defensive copy of the key, or null when no usable key exists. An
 * all-zero buffer means sign-out already zeroed the registered array in
 * place - callers must treat that exactly like "no key registered".
 */
export function localDataKeyCopy(): Uint8Array | null {
  if (!current) return null;
  let nonZero = false;
  for (const b of current) {
    if (b !== 0) {
      nonZero = true;
      break;
    }
  }
  if (!nonZero) return null;
  return new Uint8Array(current);
}
