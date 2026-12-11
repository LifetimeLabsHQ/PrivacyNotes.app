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
export const TRAY_SETTINGS_EVENT = 'pn:tray-settings';

/** Every desktop app; never a phone or the browser. */
const traySupported = appZoomSupported;

let on: boolean | null = null;

/** The stored switch. Also sent with a start at sign-in (`openAtLogin.ts`). */
export function getTrayMode(): boolean {
  if (on === null) on = readFlag(KEY);
  return on;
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
