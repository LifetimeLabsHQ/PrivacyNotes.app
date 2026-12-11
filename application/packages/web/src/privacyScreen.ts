/**
 * The cover the OS photographs for the app switcher is drawn natively: one
 * painted from JS races the picture and loses. This module only decides WHETHER.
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
 * Where the OS lets an app keep its window out of a capture; `build` is Tauri's
 * platform name. Android has FLAG_SECURE, Windows and macOS a window property.
 * iOS has no documented block: the window sits in a secure text field's layer,
 * which a capture draws black. Linux and the browser have none; the switch hides.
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

/** Flip the capture block on this device (a device setting, never synced) and push it at once. */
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
 * a capture of the recovery phrase or its sign-in QR is a copy of the key.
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
