/**
 * Alternative native app icons (Settings > System, GitHub #977, #1154).
 *
 * Device-local setting (never synced):
 *   - Desktop (macOS, Windows, Linux): stored in localStorage and re-applied
 *     on startup via `app_icon.rs` so self-updates preserve the chosen icon.
 *     Supports both bundled presets and runtime-rendered shipped theme icons.
 *   - iOS: bundled presets switched via `UIApplication.setAlternateIconName`
 *     in `app_icon.rs`. Startup reads `get_app_icon` (never pushes on boot,
 *     which would show iOS's system alert on every launch).
 *   - Android: bundled presets switched via `<activity-alias>` in
 *     `MainActivity.kt` (`window.__pnAppIcon`), closely following Signal's
 *     `AppIconUtility`. Startup reads `PackageManager` state directly.
 */

import { useSyncExternalStore } from 'react';
import { appSizeSupported, appZoomSupported } from './appZoom';
import { detectPlatform, isMac } from './devices';
import { createListeners } from './listeners';

const KEY = 'privacynotes.appIcon';
const THEME_ICON_RE = /^theme:[a-z0-9]{12}$/;

type AndroidAppIconBridge = {
  get(): string;
  set(id: string): boolean;
};

type AndroidAppIconWindow = Window & {
  __pnAppIcon?: AndroidAppIconBridge;
};

export const APP_ICON_IDS = [
  'default',
  'brand-blue',
  'dark',
  'tinted',
  'liquid',
  'note-boy',
  'plain-page',
  'minimal-fold',
  'journal',
  'weather',
  'utilities',
  'camera',
] as const;

export type AppIconId = (typeof APP_ICON_IDS)[number];
export type ThemeAppIconId = `theme:${string}`;
export type AppIconSelection = AppIconId | ThemeAppIconId;

export const DEFAULT_APP_ICON: AppIconId = 'default';

/**
 * The four disguised presets whose Android `<activity-alias>` also swaps the
 * launcher label (Journal, Weather, Utilities, Camera), matching Signal's
 * Android disguise icons.
 */
export const ANDROID_DISGUISE_LABEL_KEYS: Partial<Record<AppIconId, string>> = {
  journal: 'notes:newMenu.journal',
  weather: 'settings:system.appIcon.weatherName',
  utilities: 'settings:system.appIcon.utilitiesName',
  camera: 'looks:icons.camera',
};

export interface AppIconPreset {
  id: AppIconId;
  group: 'brand' | 'discreet';
  nameKey: string;
  descKey: string;
  /** Optional subtitle override on macOS (e.g. `default` follows macOS adaptive icons). */
  macDescKey?: string;
  /** Optional subtitle override on iOS (e.g. `default` follows iOS Light/Dark/Tinted icons). */
  iosDescKey?: string;
  /** Shown only on Apple platforms (macOS/iOS) whose default icon adapts to system appearance. */
  adaptiveOnly?: boolean;
}

export const APP_ICON_PRESETS: readonly AppIconPreset[] = [
  { id: 'default', group: 'brand', nameKey: 'settings:appearance.textSizeDefault', descKey: 'settings:system.appIcon.defaultDesc', macDescKey: 'settings:system.appIcon.defaultMacDesc', iosDescKey: 'settings:system.appIcon.defaultIosDesc' },
  { id: 'brand-blue', group: 'brand', nameKey: 'settings:system.appIcon.defaultDesc', descKey: 'settings:system.appIcon.brandBlueDesc', adaptiveOnly: true },
  { id: 'dark', group: 'brand', nameKey: 'settings:appearance.dark', descKey: 'settings:system.appIcon.darkDesc' },
  { id: 'tinted', group: 'brand', nameKey: 'settings:system.appIcon.tintedName', descKey: 'settings:system.appIcon.tintedDesc' },
  { id: 'liquid', group: 'brand', nameKey: 'settings:system.appIcon.liquidName', descKey: 'settings:system.appIcon.liquidDesc' },
  { id: 'note-boy', group: 'brand', nameKey: 'settings:system.appIcon.noteBoyName', descKey: 'settings:system.appIcon.noteBoyDesc' },
  { id: 'plain-page', group: 'discreet', nameKey: 'settings:system.appIcon.plainPageName', descKey: 'settings:system.appIcon.plainPageDesc' },
  { id: 'minimal-fold', group: 'discreet', nameKey: 'settings:system.appIcon.minimalFoldName', descKey: 'settings:system.appIcon.minimalFoldDesc' },
  { id: 'journal', group: 'discreet', nameKey: 'notes:newMenu.journal', descKey: 'settings:system.appIcon.journalDesc' },
  { id: 'weather', group: 'discreet', nameKey: 'settings:system.appIcon.weatherName', descKey: 'settings:system.appIcon.weatherDesc' },
  { id: 'utilities', group: 'discreet', nameKey: 'settings:system.appIcon.utilitiesName', descKey: 'settings:system.appIcon.utilitiesDesc' },
  { id: 'camera', group: 'discreet', nameKey: 'looks:icons.camera', descKey: 'settings:system.appIcon.cameraDesc' },
];

interface AppIconResult {
  platform: string;
  persisted: boolean;
  note: string | null;
}

interface AppIconState {
  icon: AppIconSelection;
  status: AppIconResult | null;
  error: string | null;
  busy: boolean;
}

export function isAppIconId(value: unknown): value is AppIconId {
  return typeof value === 'string' && (APP_ICON_IDS as readonly string[]).includes(value);
}

export function isThemeAppIconId(value: unknown): value is ThemeAppIconId {
  return typeof value === 'string' && THEME_ICON_RE.test(value);
}

export function isAppIconSelection(value: unknown): value is AppIconSelection {
  return isAppIconId(value) || isThemeAppIconId(value);
}

export function themeAppIconId(themeId: string): ThemeAppIconId {
  return `theme:${themeId}`;
}

export function themeIdFromAppIcon(selection: AppIconSelection): string | null {
  return isThemeAppIconId(selection) ? selection.slice(6) : null;
}

/** Native apps only (macOS, Windows, Linux, iOS, Android); never browsers. */
const appIconSupported = appSizeSupported;

/** Runtime-rendered theme icons are desktop-only (mobile OSes require bundled icons). */
export const appIconThemesSupported = appZoomSupported;

export function isIosAppIconPlatform(): boolean {
  return detectPlatform() === 'ios';
}

export function isAndroidAppIconPlatform(): boolean {
  return detectPlatform() === 'android';
}

function androidBridge(): AndroidAppIconBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as AndroidAppIconWindow).__pnAppIcon ?? null;
}

function readStored(): AppIconSelection {
  try {
    const raw = localStorage.getItem(KEY);
    if (!isAppIconSelection(raw)) return DEFAULT_APP_ICON;
    if (!appIconThemesSupported() && isThemeAppIconId(raw)) return DEFAULT_APP_ICON;
    return raw;
  } catch {
    return DEFAULT_APP_ICON;
  }
}

function writeStored(next: AppIconSelection): void {
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* Storage refused: holds for this session only. */
  }
}

let state: AppIconState = {
  icon: readStored(),
  status: null,
  error: null,
  busy: false,
};

let pushes = 0;
let started = false;
const { subscribe, notify } = createListeners();

function setState(patch: Partial<AppIconState>): void {
  state = { ...state, ...patch };
  notify();
}

function getSnapshot(): AppIconState {
  return state;
}

async function invokeSetIcon(
  id: AppIconSelection,
  allowCache = false,
): Promise<AppIconResult | null> {
  if (isAndroidAppIconPlatform()) {
    if (!isAppIconId(id) || id === 'brand-blue') {
      throw new Error('Unsupported Android app icon.');
    }
    const bridge = androidBridge();
    if (!bridge) throw new Error('Android app icon bridge unavailable.');
    const ok = bridge.set(id);
    if (!ok) throw new Error('Could not update the Android app icon.');
    return { platform: 'android', persisted: true, note: 'android_restart' };
  }

  let invoke: typeof import('@tauri-apps/api/core').invoke;
  try {
    ({ invoke } = await import('@tauri-apps/api/core'));
  } catch {
    return null;
  }
  const themeId = themeIdFromAppIcon(id);
  if (!themeId) {
    return invoke<AppIconResult>('set_app_icon', { id });
  }
  if (!appIconThemesSupported()) {
    throw new Error('Theme icons are only available on desktop.');
  }
  if (allowCache) {
    try {
      return await invoke<AppIconResult>('set_app_icon', { id });
    } catch (err) {
      if (!String(err).includes('missing_cache')) throw err;
    }
  }
  const { renderThemeAppIcon } = await import('./appIconThemeRender');
  const rendered = await renderThemeAppIcon(themeId, isMac());
  return invoke<AppIconResult>('set_app_icon', {
    id,
    tilePng: rendered.tilePng,
    macPng: rendered.macPng ?? null,
  });
}

/**
 * Sync the active icon on native startup:
 *   - Desktop: re-apply a non-default icon so self-updates keep the choice.
 *   - iOS / Android: read the OS's real active icon (never push on startup).
 */
export function startAppIcon(): void {
  if (!appIconSupported() || started) return;
  started = true;

  if (isAndroidAppIconPlatform()) {
    const raw = androidBridge()?.get();
    const active = isAppIconId(raw) && raw !== 'brand-blue' ? raw : DEFAULT_APP_ICON;
    writeStored(active);
    if (active !== state.icon) setState({ icon: active });
    return;
  }

  if (isIosAppIconPlatform()) {
    void import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke<string>('get_app_icon'))
      .then((raw) => {
        const active = isAppIconId(raw) ? raw : DEFAULT_APP_ICON;
        writeStored(active);
        if (active !== state.icon) setState({ icon: active });
      })
      .catch(() => {});
    return;
  }

  const stored = readStored();
  if (stored !== state.icon) {
    setState({ icon: stored });
  }
  if (stored === DEFAULT_APP_ICON) return;
  void invokeSetIcon(stored, true)
    .then((res) => {
      if (res) setState({ status: res, error: null });
    })
    .catch(() => {});
}

/** Switch to a preset or (desktop) shipped theme icon, persist locally, and update the OS icon. */
export async function setAppIcon(next: AppIconSelection): Promise<void> {
  const prev = state.icon;
  const mine = ++pushes;
  setState({ icon: next, error: null, busy: true });
  writeStored(next);
  if (!appIconSupported()) {
    setState({ busy: false, status: null });
    return;
  }
  try {
    const res = await invokeSetIcon(next, false);
    if (mine !== pushes) return;
    setState({ status: res, error: null, busy: false });
  } catch (err) {
    if (mine !== pushes) return;
    writeStored(prev);
    setState({
      icon: prev,
      busy: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function useAppIcon(): AppIconState {
  return useSyncExternalStore(subscribe, getSnapshot);
}
