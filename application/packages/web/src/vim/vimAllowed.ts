import { isTouchOnly } from '../touchOnly';

/**
 * Whether vim may run: never on iOS/Android builds or touch-only devices, and
 * never on protected (`isItemProtected`) or read-only notes. Boot-safe.
 */
export function vimPlatformOk(): boolean {
  if (__PN_BUILD_PLATFORM__ === 'ios' || __PN_BUILD_PLATFORM__ === 'android') return false;
  return !isTouchOnly();
}

export function vimAllowed(i: { on: boolean; isPro: boolean; isProtected: boolean; readOnly: boolean }): boolean {
  return i.on && i.isPro && !i.isProtected && !i.readOnly && vimPlatformOk();
}
