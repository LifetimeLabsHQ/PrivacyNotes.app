import { invoke } from '@tauri-apps/api/core';
import { isDemoMode } from './demo';
import { detectPlatform } from './devices';
import { raceBounded } from './raceBounded';

export const SHORTCUT_CLEAR_PENDING = 'privacynotes.shortcut.clearPending';
const LINK_WAIT_MS = 1_500;

export function pendingShortcutClear(): number {
  try { return Number(sessionStorage.getItem(SHORTCUT_CLEAR_PENDING)) || 0; } catch { return 0; }
}

export function missingLinkCommand(error: unknown): boolean {
  return /take_deep_links.*(?:not found|not allowed|unknown command)|unknown command.*take_deep_links/i.test(String(error));
}

export async function boundedLinkCall<T>(work: Promise<T>): Promise<T | undefined> {
  return (await raceBounded(work.catch(() => undefined), LINK_WAIT_MS, undefined)).value;
}

// The old shell grants getCurrent but has no native retirement command.
// Keep only a digest across a reload and allow a fresh plugin event.
async function legacyRetirement(): Promise<string | null> {
  const { getCurrent } = await import('@tauri-apps/plugin-deep-link');
  const { parseShortcut } = await import('./noteShortcut');
  const url = (await getCurrent())?.find((item) => parseShortcut(item));
  return url ? 'legacy:' + await (await import('./sha256Hex')).sha256Hex(url) : null;
}

export async function allowLegacyShortcut(url: string): Promise<boolean> {
  try {
    const retired = sessionStorage.getItem(SHORTCUT_CLEAR_PENDING);
    if (!retired?.startsWith('legacy:')) return true;
    return retired !== 'legacy:' + await (await import('./sha256Hex')).sha256Hex(url);
  } catch { return false; }
}

let lastPluginOpen = 0;
export function freshLegacyShortcut(): void {
  if (isDemoMode()) return;
  lastPluginOpen = Date.now();
  try {
    if (sessionStorage.getItem(SHORTCUT_CLEAR_PENDING)?.startsWith('legacy:')) {
      sessionStorage.removeItem(SHORTCUT_CLEAR_PENDING);
    }
  } catch { /* no stored retirement */ }
}

export async function discardShortcut(cutoff: number): Promise<boolean> {
  if (!cutoff || isDemoMode() || detectPlatform() === 'web') return true;
  try { sessionStorage.setItem(SHORTCUT_CLEAR_PENDING, String(cutoff)); } catch { /* still try native */ }
  const retired = await boundedLinkCall(invoke('take_deep_links', { action: { discardShortcut: cutoff } })
    .then(() => null, (error: unknown) => {
      if (missingLinkCommand(error)) return legacyRetirement();
      throw error;
    }));
  if (retired === undefined) return false;
  try {
    if (pendingShortcutClear() === cutoff) {
      if (retired && lastPluginOpen <= cutoff) sessionStorage.setItem(SHORTCUT_CLEAR_PENDING, retired);
      else sessionStorage.removeItem(SHORTCUT_CLEAR_PENDING);
    }
    return true;
  } catch { return false; }
}
