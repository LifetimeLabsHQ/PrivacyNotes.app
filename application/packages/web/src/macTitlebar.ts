/**
 * macOS overlay title bar: the traffic lights sit inside the app's top bar and
 * their spacing drops to 0 in native fullscreen. Dead-code eliminated off macOS.
 */

export const IS_MAC_TITLEBAR = __PN_BUILD_PLATFORM__ === 'darwin';

/**
 * Spread onto top header containers so empty space drags the window and
 * double-clicking maximizes/zooms on macOS. Tauri's drag.js automatically
 * excludes buttons, links, inputs, tabs, and descendants with
 * `data-tauri-drag-region="false"`. Empty object on every other platform.
 */
export const MAC_DRAG_PROPS: Readonly<Record<string, string>> = IS_MAC_TITLEBAR
  ? { 'data-tauri-drag-region': 'deep' }
  : {};

/**
 * Mark <html> for macOS overlay title bar CSS rules and watch native fullscreen
 * transitions so traffic-light insets drop to 0 while fullscreen.
 */
export function initMacTitlebar(): void {
  if (!IS_MAC_TITLEBAR || typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.macTitlebar = 'on';

  const syncFullscreen = (fullscreen: boolean) => {
    if (fullscreen) root.dataset.macFullscreen = 'on';
    else delete root.dataset.macFullscreen;
  };

  void import('@tauri-apps/api/window')
    .then(async ({ getCurrentWindow }) => {
      const win = getCurrentWindow();
      const check = () => {
        void win.isFullscreen().then(syncFullscreen).catch(() => {});
      };
      check();
      await win.onResized(check);
    })
    .catch(() => {});
}
