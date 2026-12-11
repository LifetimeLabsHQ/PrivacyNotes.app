import { useSyncExternalStore } from 'react';
import { createListeners } from './listeners';

const KEY = 'privacynotes.singleKeys';
const { subscribe, notify } = createListeners();

/**
 * One-key shortcuts (J, K, Q, / and ?, Calendar's T, D, W, M, N). A switch can
 * turn them off: a bare key fires on a stray press, and speech or switch users
 * may send letters (WCAG 2.1.4). Device-local.
 */
export function singleKeysOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
}

export function setSingleKeys(on: boolean): void {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, '0');
  } catch {
    // Storage refused (a private window): the switch holds for this page only.
  }
  notify();
}

export function useSingleKeys(): boolean {
  return useSyncExternalStore(subscribe, singleKeysOn, () => true);
}
