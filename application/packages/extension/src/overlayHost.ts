/**
 * Page overlay host for the element picker, screenshot crop, and Ninja palette:
 * a closed shadow root in the top layer (`popover="manual"`) with a randomized
 * tag on Chromium and strict anti-compositing CSS, registered in `ownedHosts`.
 */
import { makeOverlayHostTag, OVERLAY_EFFECTS } from './inlineField/dom';
import { forgetOwnedHost, markOwnedHost } from './ownedHosts';

export interface OverlayHost {
  host: HTMLElement;
  root: ShadowRoot;
  remove(): void;
}

const FULLSCREEN_STYLE =
  `all:initial!important;direction:ltr!important;position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;overflow:hidden!important;z-index:2147483647!important;color-scheme:normal!important;${OVERLAY_EFFECTS}`;

/** Mount a top-layer closed-shadow overlay host. When `passThrough` is true,
 *  the page underneath keeps pointer events (the element picker). */
export function mountOverlay(css: string, passThrough: boolean, hostStyle?: string): OverlayHost {
  const host = document.createElement(makeOverlayHostTag());
  markOwnedHost(host);
  host.setAttribute('popover', 'manual');
  host.setAttribute('style', hostStyle ?? `${FULLSCREEN_STYLE}pointer-events:${passThrough ? 'none' : 'auto'}!important;`);
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = css;
  root.append(style);
  (document.body ?? document.documentElement).appendChild(host);
  try {
    host.showPopover?.();
  } catch {
    // Older engines without Popover API still honor the max z-index.
  }
  return {
    host,
    root,
    remove() {
      forgetOwnedHost(host);
      try {
        host.hidePopover?.();
      } catch {
        // Already out of the top layer.
      }
      host.remove();
    },
  };
}
