import { detectDeviceOs } from '../deviceFingerprint.ts';

export type Platform = 'web' | 'desktop' | 'ios' | 'android';

// ------------------------------------------------------------------
// Platform + name sniff
// ------------------------------------------------------------------

type TauriWindow = Window & {
  __TAURI__?: unknown;
  __TAURI_INTERNALS__?: unknown;
};

export function detectPlatform(): Platform {
  if (typeof window === 'undefined') return 'web';
  const w = window as TauriWindow;
  if (w.__TAURI__ || w.__TAURI_INTERNALS__) {
    // The build knows what it is; the browser only has opinions. Tauri sets
    // TAURI_ENV_PLATFORM while building and vite bakes it in, so this branch
    // cannot be fooled by a user agent. Everything below it is the fallback
    // for a native build made outside Tauri's build pipeline.
    if (__PN_BUILD_PLATFORM__ === 'ios') return 'ios';
    if (__PN_BUILD_PLATFORM__ === 'android') return 'android';
    if (__PN_BUILD_PLATFORM__) return 'desktop';

    const ua = navigator.userAgent.toLowerCase();
    if (ua.includes('iphone') || ua.includes('ipad')) return 'ios';
    if (ua.includes('android')) return 'android';
    // An iPad's webview reports a MAC user agent, with no "ipad" in it. Touch
    // points are the tell: no Mac reports any, and this only runs inside a
    // native build. Without it iPads take every desktop path (system browser
    // for OAuth, web checkout for Pro), which App Review rejects.
    if (ua.includes('macintosh') && navigator.maxTouchPoints > 1) return 'ios';
    return 'desktop';
  }
  return 'web';
}

// Use the same routing decision before profile migration and at mount.
// A prewarmed desktop window must never own the main vault's handoff.
export function desktopPanel() {
  if (detectPlatform() !== 'desktop') return null;
  const query = new URLSearchParams(window.location.search);
  if (query.has('about-window')) return 'about';
  return query.has('ninja-window') ? 'ninja' : null;
}

/**
 * True only inside the native Linux app (Tauri/WebKitGTK), whose engine has no
 * MediaRecorder, so the recorder is hidden. Linux *web* browsers are unaffected.
 */
export function isLinuxNative(): boolean {
  return detectPlatform() === 'desktop' && detectDeviceOs() === 'Linux';
}

/**
 * A short human-readable device name: the device/OS, not the browser, because
 * fingerprint dedup treats all browsers on one machine as one device. Examples:
 * "iPhone", "macOS", "Windows". Tauri desktop builds get "Desktop app on {os}".
 */
export function buildDeviceName(): string {
  const platform = detectPlatform();
  const os = detectDeviceOs();
  if (platform === 'desktop') return `Desktop app on ${os}`;
  // The iOS build runs on both, and the device list should tell them apart.
  if (platform === 'ios') return os === 'iPad' ? 'iPad app' : os === 'iPhone' ? 'iPhone app' : 'iOS app';
  if (platform === 'android') return 'Android app';
  return os;
}

/**
 * True on builds whose purchases live in a native store account (iOS, Google
 * Play). Desktop and the direct Android APK buy through Paddle, where the
 * entitlement follows the pubkey server-side: nothing to restore, no restore UI.
 * Restore UI only appears on iOS or Play builds, not Paddle purchases.
 */
export function isNativeStoreBuild(): boolean {
  const platform = detectPlatform();
  if (platform === 'ios') return true;
  return platform === 'android' && import.meta.env.VITE_ANDROID_DIST !== 'direct';
}

/**
 * The Android build, as `register-device` stores it in `devices.distribution`:
 * `direct` for the APK from our site, `play` for every other Android build, the
 * same split as `isNativeStoreBuild`. Nothing on other platforms.
 */
export function androidDistribution(): { distribution?: 'direct' | 'play' } {
  if (detectPlatform() !== 'android') return {};
  return { distribution: import.meta.env.VITE_ANDROID_DIST === 'direct' ? 'direct' : 'play' };
}

/** The same test as `isMacPlatform` in notesViewUtils.ts, kept here so a
 *  click rule does not pull the note-list utilities, and i18n behind them,
 *  into the editor or the app shell. Asked per click rather than at import. */
export function isMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform);
}

/** Cmd on a Mac, Ctrl everywhere else. A Ctrl-click on a Mac is a right
 *  click: it opens the link menu, and must never open the URL as well. */
export function isOpenLinkModifier(event: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return isMac() ? event.metaKey : event.ctrlKey;
}
