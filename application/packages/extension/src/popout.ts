/**
 * Pop out the browser extension into a standalone resizable window (`?window=1`).
 * Positioning and platform guards follow Bitwarden's `BrowserPopupUtils.openPopout`
 * so multi-monitor Firefox and Linux Wayland windows never open off-screen or fail
 * bounds validation.
 */
import { browser, type Browser } from 'wxt/browser';

export const POPOUT_WIDTH = 480;
export const POPOUT_HEIGHT = 630;
const POPOUT_OFFSET_RIGHT = 15;
const POPOUT_OFFSET_TOP = 90;

export interface PopoutWindowBounds {
  left?: number;
  top?: number;
  width?: number;
}

export interface PopoutPlatform {
  isFirefox: boolean;
  isLinux: boolean;
}

/** True when running inside a standalone `?window=1` popup window. */
export function isPopoutWindow(search: string = globalThis.location?.search ?? ''): boolean {
  return new URLSearchParams(search).get('window') === '1';
}

/** Close a toolbar popup while keeping standalone `?window=1` windows open. */
export function closePopupSurface(win: { location: Pick<Location, 'search'>; close(): void } = window): boolean {
  if (isPopoutWindow(win.location.search)) return false;
  win.close();
  return true;
}

/** True when the current popup may offer the Pop out button: hides in a
 *  detached window, a Firefox sidebar, or a port-bound passkey prompt. */
export function canPopOut(search: string = globalThis.location?.search ?? ''): boolean {
  const params = new URLSearchParams(search);
  if (params.get('window') === '1') return false;
  if (params.has('passkey')) return false;
  if (params.get('uilocation') === 'sidebar') return false;
  return true;
}

/** Compute `windows.create` coordinates relative to the sender browser window.
 *  Omits coordinates on Firefox (mixed-DPI multi-monitor off-screen bug) and on
 *  Linux when the sender reports `(0, 0)` (Wayland bogus bounds rejection). */
export function computePopoutPosition(
  senderWindow: PopoutWindowBounds | null | undefined,
  width: number,
  platform: PopoutPlatform,
): { left?: number; top?: number } {
  if (platform.isFirefox) return {};
  if (!senderWindow || senderWindow.left == null || senderWindow.top == null || senderWindow.width == null) return {};
  if (platform.isLinux && senderWindow.left === 0 && senderWindow.top === 0) return {};
  return {
    left: Math.round(senderWindow.left + senderWindow.width - width - POPOUT_OFFSET_RIGHT),
    top: Math.round(senderWindow.top + POPOUT_OFFSET_TOP),
  };
}

async function detectPlatform(): Promise<PopoutPlatform> {
  const info = await browser.runtime.getPlatformInfo?.().catch(() => null);
  return {
    isFirefox: Boolean(import.meta.env.FIREFOX),
    isLinux: info?.os === 'linux',
  };
}

/** Open `popup.html?window=1` as a standalone popup window, preserving private
 *  mode and falling back cleanly if the browser rejects explicit bounds. */
export async function openPopupWindow(
  extra: string,
  incognito: boolean,
  size?: { width?: number; height?: number },
  senderWindowId?: number,
): Promise<Browser.windows.Window | null> {
  const width = size?.width ?? POPOUT_WIDTH;
  const height = size?.height ?? POPOUT_HEIGHT;
  const url = browser.runtime.getURL(`/popup.html?window=1${extra}` as '/');
  const [senderWindow, platform] = await Promise.all([
    (senderWindowId != null
      ? browser.windows.get(senderWindowId).catch(() => null)
      : browser.windows.getLastFocused().catch(() => null)),
    detectPlatform(),
  ]);
  const bounds = computePopoutPosition(senderWindow, width, platform);
  const popup = { url, type: 'popup' as const, width, height, incognito };
  try {
    return (await browser.windows.create({ ...popup, ...bounds, focused: true })) ?? null;
  } catch {
    try {
      return (await browser.windows.create({ ...popup, focused: true })) ?? null;
    } catch {
      try {
        return (await browser.windows.create(popup)) ?? null;
      } catch {
        return null;
      }
    }
  }
}

let poppingOut = false;

/** Pop the current toolbar popup out into a standalone window and close the
 *  toolbar popup once the new window is created. */
export async function popOutCurrentPopup(win: Window = window): Promise<boolean> {
  if (poppingOut || !canPopOut(win.location.search)) return false;
  poppingOut = true;
  try {
    const [senderWindow, activeTabs] = await Promise.all([
      browser.windows.getCurrent().catch(() => null),
      browser.tabs.query({ active: true, currentWindow: true }).catch(() => []),
    ]);
    const own = browser.runtime?.getURL?.('/');
    const senderTab = activeTabs.find((t) => t.id != null && (!own || !t.url?.startsWith(own)));
    const incognito = senderWindow?.incognito ?? browser.extension?.inIncognitoContext ?? false;
    const extra = senderTab?.id != null ? `&tab=${senderTab.id}` : '';
    const created = await openPopupWindow(extra, incognito, undefined, senderWindow?.id);
    if (!created) return false;
    win.close();
    return true;
  } finally {
    poppingOut = false;
  }
}

/** Follow tab navigations, tab switches, and same-mode browser window focus
 *  switches while popped out in `?window=1`. Returns the cleanup function. */
export function watchPopoutTab(opts: {
  getCurrent(): { tabId: number | null; url: string };
  onTab(tabId: number, url: string): void;
  onFocusChange?(): void;
}): () => void {
  let ownWindow: number | undefined;
  let incognito: boolean | undefined;
  let activation = 0;
  void browser.windows.getCurrent().then((w) => {
    ownWindow = w.id;
    incognito = w.incognito;
  }).catch(() => undefined);
  const ownPages = browser.runtime.getURL('/');
  const show = (id: number, next: string | undefined) => {
    const now = opts.getCurrent();
    if (next === undefined || next.startsWith(ownPages) || (id === now.tabId && next === now.url)) return;
    opts.onTab(id, next);
  };
  const updated = (id: number, change: { url?: string }) => {
    if (id === opts.getCurrent().tabId && change.url) show(id, change.url);
  };
  const activated = ({ tabId: id, windowId }: { tabId: number; windowId: number }) => {
    if (windowId === ownWindow) return;
    const sequence = ++activation;
    void browser.tabs.get(id).then((tab) => {
      if (sequence === activation && tab.incognito === incognito) show(id, tab.url ?? '');
    }).catch(() => undefined);
  };
  const focused = (windowId: number) => {
    if (windowId === ownWindow || windowId === browser.windows.WINDOW_ID_NONE) return;
    const sequence = ++activation;
    void browser.windows.get(windowId, { populate: true }).then((win) => {
      if (sequence !== activation || win.type !== 'normal' || win.incognito !== incognito) return;
      const front = win.tabs?.find((t) => t.active);
      if (front?.id != null) show(front.id, front.url ?? '');
      opts.onFocusChange?.();
    }).catch(() => undefined);
  };
  browser.tabs.onUpdated.addListener(updated);
  browser.tabs.onActivated.addListener(activated);
  browser.windows.onFocusChanged?.addListener(focused);
  return () => {
    browser.tabs.onUpdated.removeListener(updated);
    browser.tabs.onActivated.removeListener(activated);
    browser.windows.onFocusChanged?.removeListener(focused);
  };
}
