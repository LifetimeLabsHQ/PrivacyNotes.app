import { scrollParentOf } from './scrollParent';

/**
 * Tap the iOS status bar to go to the top. The app scrolls inside its own
 * columns, never the page, so the web view's own scroll moves nothing: the iOS
 * wrapper (`status_bar_tap.rs`) sends this event instead. The column under the
 * middle of the screen (the open note, or the list) goes to its top.
 */
export function installStatusBarTap(): void {
  window.addEventListener('pn-status-bar-tap', () => {
    const hit = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    if (hit) scrollParentOf(hit).scrollTo({ top: 0, behavior: 'smooth' });
  });
}
