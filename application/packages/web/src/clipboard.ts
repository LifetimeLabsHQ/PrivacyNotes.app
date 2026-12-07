import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createListeners } from './listeners';

declare global {
  interface Window {
    /** Installed by MainActivity.kt in the Android app; absent everywhere else. */
    __pnClipboard?: { copySecret: (text: string, clearAfterSecs: number) => void };
  }
}

/* ────────────────────────────────────────────────────────────────
 * Shared copy-to-clipboard hook and native secret-clipboard auto-clear.
 *
 * Plain copies (`copy(text, label)`) write through the Web Clipboard API
 * and never auto-clear.
 *
 * Secret copies (`copy(text, label, { secret: true })`) on native builds
 * (macOS, Windows, Linux, iOS, Android) route through the OS pasteboard so
 * secrets are marked concealed/sensitive (hidden from clipboard managers,
 * Win+V history, Universal Clipboard, and Android 13+ popups) and cleared
 * after the user's chosen timeout only if nothing else replaced them.
 *
 * On web, `clearClipboardSupported()` is false: browsers cannot honestly
 * clear background tabs without silently failing or wiping unrelated user
 * data, so the setting stays hidden on web and copies stay plain writes.
 * ──────────────────────────────────────────────────────────────── */

export const CLEAR_CLIPBOARD_CHOICES = [0, 10, 20, 30, 60, 120, 300] as const;
export type ClearClipboardSeconds = (typeof CLEAR_CLIPBOARD_CHOICES)[number];
export const DEFAULT_CLEAR_CLIPBOARD: ClearClipboardSeconds = 60;

const CLEAR_CLIPBOARD_KEY = 'privacynotes.clearClipboard';

/** True on desktop and mobile native shells; false in the browser. */
export function clearClipboardSupported(build: string = __PN_BUILD_PLATFORM__): boolean {
  return build === 'darwin' || build === 'windows' || build === 'linux' || build === 'ios' || build === 'android';
}

export function normalizeClearClipboard(value: unknown): ClearClipboardSeconds {
  const n = typeof value === 'number' ? value : Number(value);
  return (CLEAR_CLIPBOARD_CHOICES as readonly number[]).includes(n)
    ? (n as ClearClipboardSeconds)
    : DEFAULT_CLEAR_CLIPBOARD;
}

let cachedClearSecs: ClearClipboardSeconds | null = null;
const { subscribe, notify } = createListeners();

export function getClearClipboard(): ClearClipboardSeconds {
  if (cachedClearSecs === null) {
    try {
      const raw = localStorage.getItem(CLEAR_CLIPBOARD_KEY);
      cachedClearSecs = raw === null ? DEFAULT_CLEAR_CLIPBOARD : normalizeClearClipboard(raw);
    } catch {
      cachedClearSecs = DEFAULT_CLEAR_CLIPBOARD;
    }
  }
  return cachedClearSecs;
}

export function setClearClipboard(secs: ClearClipboardSeconds): void {
  const next = normalizeClearClipboard(secs);
  cachedClearSecs = next;
  try {
    localStorage.setItem(CLEAR_CLIPBOARD_KEY, String(next));
  } catch {
    /* Storage refused: holds for this session only. */
  }
  notify();
}

export function useClearClipboard(): ClearClipboardSeconds {
  return useSyncExternalStore(subscribe, getClearClipboard);
}

async function writeSecretNative(text: string, clearAfterSecs: number): Promise<boolean> {
  if (typeof window !== 'undefined' && window.__pnClipboard) {
    try {
      window.__pnClipboard.copySecret(text, clearAfterSecs);
      return true;
    } catch {
      return false;
    }
  }
  if (!clearClipboardSupported()) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('pasteboard_copy_secret', { text, clearAfterSecs });
    return true;
  } catch {
    return false;
  }
}

/**
 * A secret's copy (a Vault secret, the recovery phrase, the 2FA key): on a
 * native build through the OS pasteboard, marked and cleared after the
 * chosen timeout; on web, or when the native write fails, a plain write.
 * `build` is for tests only.
 */
export function copySecretText(text: string, build?: string): Promise<void> {
  return clearClipboardSupported(build)
    ? writeSecretNative(text, getClearClipboard()).then((ok) => (ok ? undefined : navigator.clipboard.writeText(text)))
    : navigator.clipboard.writeText(text);
}

export type CopyFn = (text: string, label: string, opts?: { secret?: boolean }) => void;

export function useCopyToClipboard() {
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [copied, setCopied] = useState<string | null>(null);

  const copy: CopyFn = useCallback((text: string, label: string, opts?: { secret?: boolean }) => {
    const write = opts?.secret ? copySecretText(text) : navigator.clipboard.writeText(text);
    write.then(() => {
      setCopied(label);
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
      feedbackTimer.current = setTimeout(() => setCopied(null), 2000);
    }).catch(() => {
      // Clipboard write denied (revoked permission, sandboxed embed).
      // No "Copied" feedback is the honest signal; without this catch
      // the rejection surfaces as an uncaught error in the console.
    });
  }, []);

  useEffect(() => () => {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
  }, []);

  return { copy, copied };
}
