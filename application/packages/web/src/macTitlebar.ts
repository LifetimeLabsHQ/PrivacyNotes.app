/**
 * macOS overlay title bar integration (GitHub #1067).
 *
 * The macOS desktop build renders the main window with TitleBarStyle::Overlay
 * and a hidden native title so the traffic lights sit inline inside the app's
 * own h-14 top bar. This module marks <html> before first paint, tracks native
 * macOS fullscreen so traffic-light spacing collapses to 0 when macOS hides the
 * buttons, and provides the drag-region attribute for empty header surfaces.
 *
 * Dead-code eliminated everywhere off macOS because `__PN_BUILD_PLATFORM__` is
 * baked in at build time.
 *
 * Spec: docs/internal/design/patterns/221-230.md (section 222)
 * Guard: tests/macTitlebar.test.ts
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
