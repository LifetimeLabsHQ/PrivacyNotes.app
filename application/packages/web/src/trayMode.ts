/**
 * Keep running in the tray, web half; a device setting, never synced. It is pushed
 * to `tray.rs` with the menu labels (only the web view can translate them), and trips
 * to the tray reach the idle re-lock, which does not count them (`setInTray`, appReLock.ts).
 */

import { useSyncExternalStore } from 'react';
import { appZoomSupported } from './appZoom';
import { setInTray } from './appReLock';
import i18n from './i18n';
import { createListeners } from './listeners';
import { readFlag } from './localStore';

const KEY = 'privacynotes.trayMode';
/** Minimize to the tray, under the switch (#1298). On unless stored '0'. */
const MINIMIZE_KEY = 'privacynotes.trayMinimize';
export const TRAY_SETTINGS_EVENT = 'pn:tray-settings';

/** Every desktop app; never a phone or the browser. */
const traySupported = appZoomSupported;

let on: boolean | null = null;
let minimize: boolean | null = null;

/** The stored switch. Also sent with a start at sign-in (`openAtLogin.ts`). */
export function getTrayMode(): boolean {
  if (on === null) on = readFlag(KEY);
  return on;
}

export function getTrayMinimize(): boolean {
  if (minimize === null) {
    try {
      minimize = localStorage.getItem(MINIMIZE_KEY) !== '0';
    } catch {
      minimize = true;
    }
  }
  return minimize;
}

/** Counts pushes, so only the last one may set the switch back. */
let pushes = 0;

async function push(enabled: boolean): Promise<void> {
  const mine = ++pushes;
  let invoke: typeof import('@tauri-apps/api/core').invoke;
  try {
    ({ invoke } = await import('@tauri-apps/api/core'));
  } catch {
    return;
  }
  try {
    await invoke('set_tray_mode', {
      enabled,
      minimize: getTrayMinimize(),
      open: i18n.t('settings:appearance.trayOpen'),
      settings: i18n.t('shell:contextMenu.settings'),
      quit: i18n.t('settings:appearance.trayQuit'),
    });
  } catch {
    // No icon could be made, so tray mode is off (tray.rs brings the window
    // back): the switch says so for this session. The stored choice stays,
    // so the next start tries again.
    if (enabled && mine === pushes && on) {
      on = false;
      notify();
    }
  }
}

let listening = false;

/** At start: push the stored switch, and listen for the window's trips. */
export function startTrayMode(): void {
  if (!traySupported() || listening) return;
  listening = true;
  void import('@tauri-apps/api/event')
    .then(({ listen }) => Promise.all([
      listen<boolean>('pn-tray', (e) => setInTray(e.payload)),
      listen('pn-tray-settings', () => window.dispatchEvent(new Event(TRAY_SETTINGS_EVENT))),
    ]))
    .catch(() => {});
  i18n.on('languageChanged', () => {
    if (getTrayMode()) void push(true);
  });
  if (getTrayMode()) void push(true);
}

const { subscribe, notify } = createListeners();

export function setTrayMode(next: boolean): void {
  on = next;
  try {
    localStorage.setItem(KEY, next ? '1' : '0');
  } catch {
    /* Storage refused: the switch holds for this session only. */
  }
  void push(next);
  notify();
}

export function useTrayMode(): boolean {
  return useSyncExternalStore(subscribe, getTrayMode);
}

export function setTrayMinimize(next: boolean): void {
  minimize = next;
  try {
    localStorage.setItem(MINIMIZE_KEY, next ? '1' : '0');
  } catch {
    /* Storage refused: the switch holds for this session only. */
  }
  if (getTrayMode()) void push(true);
  notify();
}

export function useTrayMinimize(): boolean {
  return useSyncExternalStore(subscribe, getTrayMinimize);
}
