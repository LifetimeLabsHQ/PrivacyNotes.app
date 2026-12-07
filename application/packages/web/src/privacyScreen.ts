/**
 * The cover the operating system photographs instead of the notes.
 *
 * A phone takes a picture of an app as it leaves the screen and shows that
 * picture in the app switcher. A note that was open is readable there, and the
 * app lock never runs, because the app was never opened. The idle window in
 * `appReLock.ts` cannot reach this: the picture is taken outside the app.
 *
 * The cover is drawn natively and not here, which is the whole design. When a
 * phone backgrounds an app the web view is already being suspended, so a cover
 * painted from JavaScript races the picture and loses on some devices. This
 * module only decides WHETHER to cover, and hands that decision to the side
 * that can act on it in time. Android has no web-reachable control at all: the
 * recents picture is a window property.
 * Spec: docs/internal/specs/app-switcher-privacy-screen.md
 *
 * Armed only by the capture block below or while a secret (recovery phrase,
 * sign-in QR, revealed passkey password, revealed Vault/Identity secret, or
 * Large Type modal) is on screen, never by App Lock:
 * keeping the app-switcher cover tied to one switch avoids a black multitasking
 * card when the user turned "Hide from screen capture" off.
 *
 * The capture block keeps the window out of screenshots, screen recordings and
 * screen sharing, where the operating system offers a way to. It is a device
 * setting and never syncs: what it can do differs per platform, and switching
 * it off on one device must not switch it off on another.
 * Spec: docs/internal/specs/app-switcher-privacy-screen.md (section 14)
 */

import { useEffect, useSyncExternalStore } from 'react';
import { detectPlatform, type Platform } from './devices';
import { createListeners } from './listeners';

declare global {
  interface Window {
    /** Installed by MainActivity.kt in the Android app; absent everywhere else. */
    __pnPrivacy?: { set: (enabled: boolean) => void; block?: (enabled: boolean) => void };
  }
}

/**
 * Only the two phone platforms. The desktop apps and the browser show no
 * stored picture of a backgrounded app, so there is nothing to cover and the
 * line of copy in Settings would be a false statement.
 */
export function shouldArmPrivacyScreen(armed: boolean, platform: Platform): boolean {
  if (platform !== 'ios' && platform !== 'android') return false;
  return armed;
}

/**
 * Where the operating system gives an app a way to keep its window out of a
 * capture. `build` is Tauri's own platform name, baked in at build time.
 *
 * Android has FLAG_SECURE. Windows and macOS have a window property that
 * capture tools honour. iOS has no documented block: the window sits inside
 * a secure text field's layer, which a capture draws black, and a recording
 * still raises the cover if that layer fails. Linux and the browser have
 * nothing, and the switch is hidden there rather than shown as a promise.
 */
export function captureBlockSupported(build: string = __PN_BUILD_PLATFORM__): boolean {
  return build === 'android' || build === 'ios' || build === 'darwin' || build === 'windows';
}

/**
 * What the native side is told, as one answer so both halves are tested
 * together. "Hide from screen capture" (and any revealed vault secret) controls
 * both the capture block and the phone app-switcher cover; App Lock stays
 * independent so turning capture hiding off never leaves a black card behind.
 */
export function privacyPush(
  blockCapture: boolean,
  platform: Platform,
  build: string,
  /** The recovery phrase, its sign-in QR, or a revealed passkey password is on screen (useSecretOnScreen). */
  secretShown = false,
): { cover: boolean; block: boolean } {
  const active = blockCapture || secretShown;
  const block = active && captureBlockSupported(build);
  return { cover: shouldArmPrivacyScreen(active, platform), block };
}

const CAPTURE_KEY = 'privacynotes.blockCapture';

/** Read on first use rather than at import, so the boot path touches no storage for it. */
let captureBlock: boolean | null = null;

function getCaptureBlock(): boolean {
  if (captureBlock === null) {
    try {
      captureBlock = localStorage.getItem(CAPTURE_KEY) === '1';
    } catch {
      captureBlock = false;
    }
  }
  return captureBlock;
}

/** How many views show a revealed vault secret right now. */
let secretsShown = 0;

/**
 * What was last handed to the native side. An unchanged answer does not cross
 * the bridge.
 */
let pushedCover: boolean | null = null;
let pushedBlock: boolean | null = null;

/** Serializes async Tauri invokes so a fast ON -> OFF cannot deliver `true` after `false`. */
let nativeQueue: Promise<void> = Promise.resolve();

/** Push the current device-local capture block and secret-on-screen state to
 *  the native shell. Optional argument kept ignored for legacy test harnesses. */
export function applyPrivacyScreen(_appLockEnabled?: boolean): void {
  if (typeof window === 'undefined') return;
  const platform = detectPlatform();
  const next = privacyPush(getCaptureBlock(), platform, __PN_BUILD_PLATFORM__, secretsShown > 0);
  if (next.cover !== pushedCover) {
    pushedCover = next.cover;
    pushCover(next.cover, platform);
  }
  if (next.block !== pushedBlock) {
    pushedBlock = next.block;
    pushBlock(next.block);
  }
}

function pushCover(armed: boolean, platform: Platform): void {
  if (window.__pnPrivacy) {
    window.__pnPrivacy.set(armed);
    return;
  }
  if (platform !== 'ios') return;
  enqueueNative('set_privacy_screen', armed);
}

/** Pushes false at boot too, so the stored switch is what decides and not
 *  whatever state the window happened to start in. */
function pushBlock(blocked: boolean): void {
  if (window.__pnPrivacy) {
    window.__pnPrivacy.block?.(blocked);
    return;
  }
  if (!captureBlockSupported()) return;
  enqueueNative('set_capture_block', blocked);
}

function enqueueNative(command: string, enabled: boolean): void {
  nativeQueue = nativeQueue.then(() => invokeNative(command, enabled));
}

async function invokeNative(command: string, enabled: boolean): Promise<void> {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke(command, { enabled });
  } catch {
    /* An older build with no such command. Nothing to fall back to. */
  }
}

const { subscribe, notify } = createListeners();

/** Flip the capture block on this device and push it at once. */
export function setCaptureBlock(on: boolean): void {
  captureBlock = on;
  try {
    localStorage.setItem(CAPTURE_KEY, on ? '1' : '0');
  } catch {
    /* Storage refused: the switch holds for this session only. */
  }
  applyPrivacyScreen();
  notify();
}

/**
 * While `shown`, the window stays out of screenshots, recordings and screen
 * sharing, and a phone covers its app switcher card, whatever the switch says:
 * the recovery phrase and its sign-in QR open the vault, and a capture of them
 * is a copy of the key (beta.privacynotes.app #213 item 8). Put back as the
 * switch says when the view hides them or goes.
 * Spec: docs/internal/specs/app-switcher-privacy-screen.md (section 14)
 */
export function useSecretOnScreen(shown: boolean): void {
  useEffect(() => {
    if (!shown) return;
    secretsShown += 1;
    applyPrivacyScreen();
    return () => {
      secretsShown = Math.max(0, secretsShown - 1);
      applyPrivacyScreen();
    };
  }, [shown]);
}

export function useCaptureBlock(): boolean {
  return useSyncExternalStore(subscribe, getCaptureBlock);
}
