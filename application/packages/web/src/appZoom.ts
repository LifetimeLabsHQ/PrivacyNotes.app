/**
 * App size: a scale on every pixel, on desktop and phones. The desktop webview
 * scales the page itself, which reaches chrome whose spacing is not all rem;
 * phones scale through the viewport tag. Device-local: screens differ in size.
 */

import { useCallback, useSyncExternalStore } from 'react';
import { createListeners } from './listeners';

const KEY = 'privacynotes.appZoom';

/**
 * Offered levels, smallest first; 1 is unscaled and the default. Below 1 is
 * for small laptop screens. 2 is the top: an accessibility review asks for it
 * (WCAG 2.1, resize text), and zoom narrows the CSS width, so at 2 the narrow
 * layout (under 768) takes any window under 1536 points. Higher makes it normal.
 */
const DESKTOP_LEVELS = [0.8, 0.9, 1, 1.25, 1.5, 2] as const;

/**
 * The phone ladder, in small steps because each costs width: the layout viewport
 * is the screen width divided by the level, so 1.5 on a 402 point iPhone lays
 * out in 268. Nothing below 1: Android's webview keeps the page at screen width.
 */
const PHONE_LEVELS = [1, 1.1, 1.2, 1.3, 1.4, 1.5] as const;

/** True in the iOS and Android builds, which scale through the viewport tag. */
function isPhoneBuild(): boolean {
  return __PN_BUILD_PLATFORM__ === 'ios' || __PN_BUILD_PLATFORM__ === 'android';
}

export type AppZoom = (typeof DESKTOP_LEVELS)[number] | (typeof PHONE_LEVELS)[number];

/** The ladder this build offers. */
export const APP_ZOOM_LEVELS: readonly AppZoom[] = isPhoneBuild() ? PHONE_LEVELS : DESKTOP_LEVELS;

/** The level a fresh install and a Reset to defaults both land on. */
export const DEFAULT_APP_ZOOM: AppZoom = 1;

/**
 * True in a desktop build only; other desktop-only rows (System, the tray, the
 * Ninja key) gate on it too, the App size row on `appSizeSupported`. It repeats
 * the platform test of `devices.ts` instead of calling it: this module runs
 * before React mounts and that one reaches the whole sync and crypto graph.
 */
export function appZoomSupported(): boolean {
  return (
    __PN_BUILD_PLATFORM__ !== '' &&
    __PN_BUILD_PLATFORM__ !== 'ios' &&
    __PN_BUILD_PLATFORM__ !== 'android'
  );
}

/**
 * True where Settings > Design draws the App size row: the desktop and phone
 * apps. Not on the web, where the browser's own zoom does the job.
 */
export function appSizeSupported(): boolean {
  return appZoomSupported() || isPhoneBuild();
}

export function isAppZoom(v: unknown): v is AppZoom {
  return typeof v === 'number' && (APP_ZOOM_LEVELS as readonly number[]).includes(v);
}

/** The stored level. Anything unrecognised means the default. */
export function getStoredAppZoom(): AppZoom {
  try {
    const raw = Number(localStorage.getItem(KEY));
    return isAppZoom(raw) ? raw : DEFAULT_APP_ZOOM;
  } catch {
    return DEFAULT_APP_ZOOM;
  }
}

/** Currently applied level, for the React snapshot. */
let activeAppZoom: AppZoom = DEFAULT_APP_ZOOM;

type DprHost = { devicePixelRatio: number };

function findDescriptor(obj: object | null, prop: string): PropertyDescriptor | undefined {
  let cur = obj;
  while (cur) {
    const d = Object.getOwnPropertyDescriptor(cur, prop);
    if (d) return d;
    cur = Object.getPrototypeOf(cur);
  }
  return undefined;
}

/**
 * Aligns `window.devicePixelRatio` with webview zoom when `setZoom` leaves it
 * unscaled (Linux WebKitGTK); stays a no-op where the engine scales it.
 */
export function createZoomDprSync(
  target: DprHost | undefined = typeof window !== 'undefined' ? window : undefined,
) {
  let nativeGet: (() => number) | null = null;
  let installed = false;
  let appliedZoom = 1;
  let multiplier = 1;
  let engineScalesDpr: boolean | null = null;

  const readNative = (): number => {
    if (!target) return 1;
    if (installed && nativeGet) return nativeGet() || 1;
    return target.devicePixelRatio || 1;
  };

  const install = (): boolean => {
    if (installed || !target) return installed;
    const own = Object.getOwnPropertyDescriptor(target, 'devicePixelRatio');
    if (own && !own.configurable) return false;
    const desc = own ?? findDescriptor(Object.getPrototypeOf(target), 'devicePixelRatio');
    if (desc?.get) {
      const getter = desc.get;
      nativeGet = () => Number(getter.call(target)) || 1;
    } else {
      const fixed = Number(target.devicePixelRatio) || 1;
      nativeGet = () => fixed;
    }
    try {
      Object.defineProperty(target, 'devicePixelRatio', {
        configurable: true,
        enumerable: desc?.enumerable ?? true,
        get: () => readNative() * multiplier,
      });
      installed = true;
      return true;
    } catch {
      nativeGet = null;
      return false;
    }
  };

  return {
    nativeDpr: readNative,
    async apply(level: number, applyZoom: (z: number) => Promise<void>): Promise<boolean> {
      const effectiveBefore = target ? target.devicePixelRatio || 1 : 1;
      const dprBefore = readNative();
      const prevZoom = appliedZoom;
      await applyZoom(level);
      const dprAfter = readNative();
      appliedZoom = level;
      if (level !== prevZoom && dprBefore > 0 && engineScalesDpr === null) {
        const expectedRatio = level / prevZoom;
        if (Math.abs(dprAfter / dprBefore - expectedRatio) <= 0.05) {
          engineScalesDpr = true;
        } else if (Math.abs(dprAfter - dprBefore) <= 0.01) {
          engineScalesDpr = false;
        }
      }
      if (engineScalesDpr === false) {
        if (level === 1) multiplier = 1;
        else if (install()) multiplier = level;
      } else {
        multiplier = 1;
      }
      const effectiveAfter = target ? target.devicePixelRatio || 1 : 1;
      return Math.abs(effectiveAfter - effectiveBefore) > 1e-4;
    },
  };
}

const dprSync = __PN_BUILD_PLATFORM__ === 'linux' ? createZoomDprSync() : null;
let pushChain: Promise<void> = Promise.resolve();

/** The display's unzoomed pixel ratio for `matchMedia('(resolution: ...dppx)')`,
 *  which WebKitGTK keeps at the monitor scale while zoomed. */
export function nativeDevicePixelRatio(): number {
  if (dprSync) return dprSync.nativeDpr();
  return typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
}

/** Hand a level to the webview. Rejects when the build is not a desktop one,
 *  which the callers all gate on, so a rejection is swallowed. */
function pushToWebview(level: AppZoom): Promise<void> {
  const run = async () => {
    const { getCurrentWebview } = await import('@tauri-apps/api/webview');
    const set = (z: number) => getCurrentWebview().setZoom(z);
    if (dprSync) {
      if (await dprSync.apply(level, set)) notify();
      return;
    }
    const before = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    await set(level);
    const after = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    if (Math.abs(after - before) > 1e-4) notify();
  };
  pushChain = pushChain.then(run, run);
  return pushChain;
}

/** The viewport tag index.html ships, kept so level 1 restores it exactly. */
let shippedViewport: string | null = null;

/**
 * Scale the page through the viewport tag. Minimum and maximum pin the scale,
 * so a pinch cannot leave it, as the shipped tag does at 1. Width is left out
 * on purpose: with only a scale, the engine derives the width from the screen,
 * so a rotation or an iPad window resize keeps the level.
 */
function pushToViewport(level: AppZoom): void {
  const tag = document.querySelector('meta[name="viewport"]');
  if (!tag) return;
  shippedViewport ??= tag.getAttribute('content');
  const rest = 'user-scalable=no, viewport-fit=cover, interactive-widget=resizes-content';
  tag.setAttribute('content', level === 1 && shippedViewport
    ? shippedViewport
    : `initial-scale=${level}, minimum-scale=${level}, maximum-scale=${level}, ${rest}`);
  document.documentElement.style.setProperty('--pn-page-scale', String(level));
}

const { subscribe, notify } = createListeners();

/** Subscribe to app-zoom changes (including effective DPR updates after IPC). */
export const subscribeAppZoom = subscribe;

function snapshot(): AppZoom {
  return activeAppZoom;
}

/** Apply a level to the window and persist it. */
export function applyAppZoom(level: AppZoom): void {
  activeAppZoom = level;
  try { localStorage.setItem(KEY, String(level)); } catch { /* private mode */ }
  if (appZoomSupported()) {
    if (__PN_BUILD_PLATFORM__ === 'darwin' && typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--pn-mac-zoom', String(level));
    }
    void pushToWebview(level).catch(() => { /* no webview */ });
  } else if (isPhoneBuild()) pushToViewport(level);
  notify();
}

/**
 * Apply the stored level at start. It pushes even at 1, because the webview
 * can start at a level we did not set (WebView2 keeps its own zoom factor in
 * the user data folder), so the stored value decides.
 */
export function initAppZoom(): void {
  if (!appSizeSupported()) return;
  applyAppZoom(getStoredAppZoom());
}

/**
 * Step along the ladder, stopping at both ends without a toast: a held key
 * would make it the loudest thing in the app. Tauri's `zoomHotkeysEnabled`
 * stays off: its own level cannot be read back, so the row would state a
 * size the window no longer has.
 */
export function stepAppZoom(direction: 1 | -1): void {
  const at = APP_ZOOM_LEVELS.indexOf(activeAppZoom);
  const next = Math.min(APP_ZOOM_LEVELS.length - 1, Math.max(0, at + direction));
  applyAppZoom(APP_ZOOM_LEVELS[next] ?? DEFAULT_APP_ZOOM);
}

/** The level, and a setter, shared by every caller. */
export function useAppZoom() {
  const appZoom = useSyncExternalStore(subscribe, snapshot);
  const setAppZoom = useCallback((next: AppZoom) => { applyAppZoom(next); }, []);
  return { appZoom, setAppZoom };
}
