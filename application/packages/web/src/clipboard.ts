import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { onLockWipe, wipeGeneration } from './lockWipe';
import { createListeners } from './listeners';

declare global {
  interface Window {
    /** Installed by MainActivity.kt in the Android app; absent everywhere else. */
    __pnClipboard?: { copySecret: (text: string, clearAfterSecs: number) => boolean; clearPending?: () => void };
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
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value.trim()))) return DEFAULT_CLEAR_CLIPBOARD;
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

let sessionRequest: Promise<number | null> | undefined;
let clearPending: (() => void) | undefined;

onLockWipe(() => {
  const clear = clearPending;
  sessionRequest = undefined;
  clearPending = undefined;
  clear?.();
  if (typeof window !== 'undefined') window.__pnClipboard?.clearPending?.();
});

export function useClearClipboard(): ClearClipboardSeconds {
  return useSyncExternalStore(subscribe, getClearClipboard);
}

async function writeSecretNative(text: string, clearAfterSecs: number, build: string): Promise<boolean> {
  if (build === 'android') {
    try {
      return window.__pnClipboard?.copySecret(text, clearAfterSecs) === true;
    } catch {
      return false;
    }
  }
  const epoch = wipeGeneration();
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    if (epoch !== wipeGeneration()) throw new Error('Copy canceled');
    const args = { text, clearAfterSecs };
    if ((build === 'darwin' || build === 'windows') && (clearAfterSecs || sessionRequest)) {
      // A lock reload can discard the write reply. Arm the wipe before dispatch (clipboardWipe.test.ts).
      sessionRequest ??= invoke<number>('pasteboard_begin_secret_session').catch(() => null);
      const session = await sessionRequest;
      if (epoch !== wipeGeneration()) throw new Error('Copy canceled');
      if (typeof session === 'number' && Number.isSafeInteger(session) && session > 0) {
        clearPending = () => { void invoke('pasteboard_clear_pending_secret', { session }).catch(() => {}); };
        await invoke('pasteboard_copy_secret', { ...args, session });
        return true;
      }
    }
    await invoke('pasteboard_copy_secret', args);
    return true;
  } catch (error) {
    if (error === 'clipboard-busy') throw error;
    return false;
  }
}

/**
 * A secret's copy (a Vault secret, the recovery phrase, the 2FA key): on a
 * native build through the OS pasteboard, marked and cleared after the
 * chosen timeout. Retrying a refusal on the web clipboard loses both
 * protections. See clipboard.test.ts.
 */
export async function copySecretText(text: string, build: string = __PN_BUILD_PLATFORM__): Promise<void> {
  if (!clearClipboardSupported(build)) return navigator.clipboard.writeText(text);
  if (!await writeSecretNative(text, getClearClipboard(), build)) throw new Error('Copy refused');
}

// Vault forms have separate copy hooks. A dialog owns its warning because it covers the Vault.
const secretFailure = createListeners();
let failureTimer: ReturnType<typeof setTimeout> | undefined;

function dismissFailure(): void {
  if (!failureTimer) return;
  clearTimeout(failureTimer);
  failureTimer = undefined;
  secretFailure.notify();
}

export function useSecretCopyFailure(): boolean {
  return useSyncExternalStore(secretFailure.subscribe, () => failureTimer !== undefined);
}

export type CopyFn = (text: string, label: string, opts?: { secret?: boolean }) => void;

export function useCopyToClipboard(setInlineFailure?: (failed: boolean) => void) {
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [copied, setCopied] = useState<string | null>(null);

  const copy = useCallback<CopyFn>(async (text, label, opts) => {
    try {
      if (opts?.secret) await copySecretText(text);
      else await navigator.clipboard.writeText(text);
    } catch {
      if (!opts?.secret) {
        setCopied(null);
        setInlineFailure?.(true);
      } else if (clearClipboardSupported()) {
        setCopied(null);
        if (setInlineFailure) {
          setInlineFailure(true);
          return;
        }
        clearTimeout(failureTimer);
        failureTimer = setTimeout(dismissFailure, 3000);
        secretFailure.notify();
      }
      return;
    }
    setInlineFailure?.(false);
    if (opts?.secret) dismissFailure();
    setCopied(label);
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = setTimeout(() => setCopied(null), 2000);
  }, [setInlineFailure]);

  useEffect(() => () => {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
  }, []);

  return { copy, copied };
}
