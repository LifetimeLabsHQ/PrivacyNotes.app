/**
 * Native soft-keyboard trigger for the mobile app lock screen (#1103).
 *
 * Mobile webviews ignore programmatic `.focus()` on launch without a tap:
 * - Android (`MainActivity.kt` `KeyboardBridge`, `window.__pnKeyboard`): asks
 *   `InputMethodManager` / `WindowInsetsControllerCompat` to show the IME for
 *   the focused `<input>` inside the WebView.
 * - iOS (`src-tauri/src/lock_keyboard.rs`, `lock_keyboard_show`/`_hide`):
 *   makes an invisible public-API `UITextField` first responder so the numpad
 *   or keyboard opens immediately on launch, forwarding keystrokes through
 *   `pn-lock-key` events without storing the secret in UIKit.
 *
 * No-ops on desktop and web browsers.
 */

import type { SecretKind } from './secretKind';

declare global {
  interface Window {
    /** Installed by MainActivity.kt in the Android app; absent everywhere else. */
    __pnKeyboard?: { show: () => void; hide?: () => void };
  }
}

export type NativeLockKeyEvent =
  | { op: 'start' }
  | { op: 'end' }
  | { op: 'backspace' }
  | { op: 'submit' }
  | { op: 'insert'; text: string };

let iosQueue: Promise<void> = Promise.resolve();

function isIosNative(): boolean {
  return typeof __PN_BUILD_PLATFORM__ !== 'undefined' && __PN_BUILD_PLATFORM__ === 'ios';
}

function enqueueIos(command: 'lock_keyboard_show' | 'lock_keyboard_hide', args?: Record<string, unknown>): void {
  iosQueue = iosQueue.then(async () => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke(command, args);
    } catch {
      /* Older build without this command; fall back to tap-to-open. */
    }
  });
}

/** Ask the mobile shell to raise the software keyboard for the lock screen. */
export function requestLockKeyboard(kind: SecretKind): void {
  if (typeof window === 'undefined') return;
  if (window.__pnKeyboard) {
    window.__pnKeyboard.show();
    return;
  }
  if (isIosNative()) {
    enqueueIos('lock_keyboard_show', { kind });
  }
}

/** Dismiss the mobile shell's lock-screen keyboard helper. */
export function dismissLockKeyboard(): void {
  if (typeof window === 'undefined') return;
  if (window.__pnKeyboard) {
    window.__pnKeyboard.hide?.();
    return;
  }
  if (isIosNative()) {
    enqueueIos('lock_keyboard_hide');
  }
}

/** Listen for keystrokes forwarded by the iOS native lock-screen keyboard. */
export function subscribeLockKeyboard(onEvent: (event: NativeLockKeyEvent) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => {
    const detail = (e as CustomEvent<NativeLockKeyEvent>).detail;
    if (!detail || typeof detail.op !== 'string') return;
    onEvent(detail);
  };
  window.addEventListener('pn-lock-key', handler);
  return () => window.removeEventListener('pn-lock-key', handler);
}
