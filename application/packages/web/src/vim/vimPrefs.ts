import { useSyncExternalStore } from 'react';
import { credentialKey, isDemoMode } from '../demo';
import { createListeners } from '../listeners';
import { isTrustedDevice, subscribeTrustChange, tabSecrets } from '../trustStorage';

/**
 * Device-local vim keys switch (off by default) and vimrc, synced across tabs
 * via `storage` events on trusted devices, bucketed under `.demo` in demo mode,
 * and memory-only (`tabSecrets`) on untrusted devices. Boot-safe: no CodeMirror imports.
 */
export const VIM_KEYS_KEY = 'privacynotes.vimKeys';
export const VIMRC_KEY = 'privacynotes.vimrc';
/** The vimrc's cap in UTF-8 bytes (64 KB). */
export const VIMRC_MAX_BYTES = 65536;

const { subscribe: subscribeHere, notify } = createListeners();
/** Incremented only on explicit `setVimKeys`/`setVimrc` writes, never on teardown clears. */
let writeSeq = 0;
export const vimWriteSeq = (): number => writeSeq;
/** What this page set while storage refused it (a private window). */
const pageCopy = new Map<string, string | null>();

const memoryOnly = (): boolean => !isTrustedDevice() && !isDemoMode();
const storageKey = (base: string): string => credentialKey(base);

/** Calls `cb` when the switch or the vimrc changes, here or in another tab. */
export function subscribeVimPrefs(cb: () => void): () => void {
  const off = subscribeHere(cb);
  const offTrust = subscribeTrustChange(cb);
  const onStorage = (e: StorageEvent) => {
    if (memoryOnly()) return;
    const keysKey = storageKey(VIM_KEYS_KEY);
    const rcKey = storageKey(VIMRC_KEY);
    if (e.key !== null && e.key !== keysKey && e.key !== rcKey) return;
    if (e.key === null) pageCopy.clear();
    else pageCopy.delete(e.key);
    cb();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    off();
    offTrust();
    window.removeEventListener('storage', onStorage);
  };
}

function read(base: string): string | null {
  const key = storageKey(base);
  if (memoryOnly()) return tabSecrets.getItem(key);
  if (pageCopy.has(key)) return pageCopy.get(key) ?? null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(base: string, value: string | null): void {
  writeSeq += 1;
  const key = storageKey(base);
  if (memoryOnly()) {
    if (value === null) tabSecrets.removeItem(key);
    else tabSecrets.setItem(key, value);
    pageCopy.delete(key);
    notify();
    return;
  }
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    pageCopy.delete(key);
  } catch {
    // Storage refused: the value holds for this page only.
    pageCopy.set(key, value);
  }
  notify();
}

/** Clears this tab's vim prefs (page cache and untrusted tab memory) without touching localStorage. */
export function clearTabVimPrefs(): void {
  let changed = false;
  for (const base of [VIM_KEYS_KEY, VIMRC_KEY]) {
    const key = storageKey(base);
    if (pageCopy.delete(key)) changed = true;
    try {
      if (tabSecrets.getItem(key) !== null) changed = true;
      tabSecrets.removeItem(key);
    } catch {
      /* ignore */
    }
  }
  if (changed) notify();
}

/** Clears vim prefs from page cache, tab memory, and this mode's localStorage keys. */
export function clearVimPrefs(): void {
  for (const base of [VIM_KEYS_KEY, VIMRC_KEY]) {
    const key = storageKey(base);
    pageCopy.delete(key);
    try {
      tabSecrets.removeItem(key);
    } catch {
      /* ignore */
    }
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
  notify();
}

export function vimKeysOn(): boolean {
  return read(VIM_KEYS_KEY) === '1';
}

export function setVimKeys(on: boolean): void {
  write(VIM_KEYS_KEY, on ? '1' : null);
}

export function readVimrc(): string {
  return read(VIMRC_KEY) ?? '';
}

/** Stores at most VIMRC_MAX_BYTES of UTF-8, never splitting a character. */
export function setVimrc(text: string): void {
  let bytes = 0;
  let end = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (bytes > VIMRC_MAX_BYTES) break;
    end += char.length;
  }
  const kept = text.slice(0, end);
  write(VIMRC_KEY, kept === '' ? null : kept);
}

export function useVimKeys(): boolean {
  return useSyncExternalStore(subscribeVimPrefs, vimKeysOn, () => false);
}

export function useVimrc(): string {
  return useSyncExternalStore(subscribeVimPrefs, readVimrc, () => '');
}
