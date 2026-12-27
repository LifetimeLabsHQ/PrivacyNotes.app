import { browser, type Browser } from 'wxt/browser';
import { clippable } from '../clipping';
import type { DestinationPrompt } from '../fill/types';
import { clearDestination } from '../fillRun';
import { openWebTabIds, teardownInlineTabs } from '../inlineDoor';
import { INLINE_CLICK_GUARD_MS, INLINE_REPOSITION_GUARD_PX } from '../inlineSecurity';
import type { InlineFieldRole, InlineHostCommand, InlineRect, InlineTheme, InlineViewport } from '../inlineTypes';
import { clearSiteTrust } from '../lookalike';
import { sameSite } from '../match';
import { isOurOrigin } from '../passkeyWire';
import type { PopupRoute } from '../route';

const FILL_SUPPRESS_MS = 800;
export const BLUR_GRACE_MS = 120;
export const DEFAULT_LIST_HEIGHT = 180;

export interface InlineBgDeps {
  openPopupOn: (route: Omit<PopupRoute, 'at'>) => void;
}

export interface TabState {
  trustChallenge?: string;
  destination?: { prompt: DestinationPrompt; retry: (challenge: string) => Promise<unknown> };
  targetId?: string;
  customLabel?: string;
  offer?: { requestId: string; check: () => Promise<boolean>; hashes?: Map<string, string>; alias?: string };
  tabId: number;
  frameId: number;
  documentId?: string;
  tabUrl: string;
  frameUrl: string;
  fieldKind: InlineFieldRole;
  allowAutoOpen: boolean;
  onlyPassword: boolean;
  candidateEmailOnly: boolean;
  anchorRect: InlineRect;
  buttonRect: InlineRect | null;
  viewport: InlineViewport;
  rtl: boolean;
  theme: InlineTheme;
  listOpen: boolean;
  showButton: boolean;
  listHeight: number;
  lastListRect: InlineRect | null;
  guardUntilMs: number;
  keyboardSelected: boolean;
  buttonNonce: string;
  listNonce: string;
  buttonMountAt: number;
  listMountAt: number;
  filterQuery: string;
  typedUsername: string;
  generatedPassword: string;
  generatedFilled: boolean;
  buttonPort: Browser.runtime.Port | null;
  listPort: Browser.runtime.Port | null;
  pointerOver: boolean;
  pointerDown: boolean;
  blurTimer?: ReturnType<typeof setTimeout>;
  totpTimer?: ReturnType<typeof setInterval>;
  pendingKey?: 'ArrowDown' | 'ArrowUp';
}

export const tabs = new Map<number, TabState>();
export const tabFocusSeq = new Map<number, number>();
const suppressUntil = new Map<number, number>();
export let deps: InlineBgDeps = { openPopupOn: () => {} };

export function configureInlineBg(next: InlineBgDeps): void {
  deps = next;
}

export function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function sendHost(tabId: number, cmd: InlineHostCommand, frameId = 0): void {
  void browser.tabs.sendMessage(tabId, cmd, { frameId }).catch(() => undefined);
}

export function clearWarning(state: TabState): void {
  if (state.trustChallenge) clearSiteTrust(state.tabId, state.trustChallenge);
  if (state.destination?.prompt.challenge) clearDestination(state.tabId, state.destination.prompt.challenge);
  state.trustChallenge = undefined;
  state.destination = undefined;
}

export function clearTimers(state: TabState): void {
  clearWarning(state);
  if (state.blurTimer) {
    clearTimeout(state.blurTimer);
    state.blurTimer = undefined;
  }
  if (state.totpTimer) {
    clearInterval(state.totpTimer);
    state.totpTimer = undefined;
  }
}

/** Suppress inline auto-open for 800 ms whenever ANY fill runs on `tabId`,
 *  awaiting `inline:hideList` on frame 0 so the dropdown never obscures fields
 *  while `fillRun` probes the page. */
export async function suppressInlineForTab(tabId: number, nowMs = Date.now()): Promise<void> {
  suppressUntil.set(tabId, nowMs + FILL_SUPPRESS_MS);
  const state = tabs.get(tabId);
  if (state) {
    state.listOpen = false;
    state.pendingKey = undefined;
    clearTimers(state);
    if (state.frameId !== 0) {
      sendHost(tabId, { type: 'inline:subframeState', showButton: state.showButton, listOpen: false }, state.frameId);
    }
  }
  await browser.tabs.sendMessage(tabId, { type: 'inline:hideList' } satisfies InlineHostCommand, { frameId: 0 }).catch(() => undefined);
}

export function isInlineSuppressed(tabId: number, nowMs = Date.now()): boolean {
  const until = suppressUntil.get(tabId);
  if (until === undefined) return false;
  if (nowMs >= until) {
    suppressUntil.delete(tabId);
    return false;
  }
  return true;
}

export function clearInlineTab(tabId: number): boolean {
  const state = tabs.get(tabId);
  if (state) {
    clearTimers(state);
    tabs.delete(tabId);
  }
  tabFocusSeq.delete(tabId);
  suppressUntil.delete(tabId);
  return Boolean(state);
}

/** Tear down inline state and overlays only when the tab moved to a different
 *  URL (SPA route change or cross-page navigation). Same-URL reloads already
 *  tear down via `pagehide`, so noisy Firefox `status=loading` events stay harmless. */
export function teardownInlineTabForUrl(tabId: number, nextUrl: string): boolean {
  const state = tabs.get(tabId);
  if (!state || state.tabUrl === nextUrl) return false;
  const frameId = state.frameId;
  clearInlineTab(tabId);
  sendHost(tabId, { type: 'inline:teardown' }, 0);
  if (frameId !== 0) sendHost(tabId, { type: 'inline:teardown' }, frameId);
  return true;
}

export async function teardownAllInlineOverlays(keepTracked = false): Promise<void> {
  const ids = new Set<number>();
  if (!keepTracked) {
    for (const id of tabs.keys()) {
      ids.add(id);
      clearInlineTab(id);
    }
  }
  for (const id of await openWebTabIds()) if (!tabs.has(id)) ids.add(id);
  await teardownInlineTabs(ids);
}

export function getInlineCaptureContext(
  tabId: number,
  frameId?: number,
): { generatedPassword: string; generatedFilled: boolean; typedUsername: string; frameUrl: string } {
  const state = tabs.get(tabId);
  if (!state) return { generatedPassword: '', generatedFilled: false, typedUsername: '', frameUrl: '' };
  if (frameId !== undefined && state.frameId !== frameId) {
    return { generatedPassword: '', generatedFilled: false, typedUsername: '', frameUrl: '' };
  }
  return {
    generatedPassword: state.generatedPassword,
    generatedFilled: state.generatedFilled,
    typedUsername: state.typedUsername,
    frameUrl: state.frameUrl,
  };
}

export function clearInlineGeneratedContext(tabId: number): void {
  const state = tabs.get(tabId);
  if (!state) return;
  state.generatedPassword = '';
  state.generatedFilled = false;
  state.typedUsername = '';
}

function isFrameUrlAllowedForTab(frameUrl: string, tabUrl: string): boolean {
  if (!frameUrl || !tabUrl) return false;
  if (!clippable(frameUrl) || !clippable(tabUrl)) return false;
  if (isOurOrigin(frameUrl) || isOurOrigin(tabUrl)) return false;
  const frame = new URL(frameUrl);
  const tab = new URL(tabUrl);
  if (frame.origin === tab.origin) return true;
  if (frame.protocol !== tab.protocol || frame.hostname === 'localhost' || frame.hostname.startsWith('[')) return false;
  if (/^(?:\d+\.){3}\d+$/.test(frame.hostname)) return false;
  return sameSite(frameUrl, tabUrl);
}

/** Validate whether a sub-frame and every intermediate ancestor frame belong to
 *  `tabUrl`'s site (rejects 3-level A -> B cross-site -> A framing; inlineBgBoundary.test.ts). */
export function isSubframeAllowed(frameUrl: string, tabUrl: string, ancestorUrls: readonly string[] = []): boolean {
  if (!isFrameUrlAllowedForTab(frameUrl, tabUrl)) return false;
  return ancestorUrls.every((ancestorUrl) => isFrameUrlAllowedForTab(ancestorUrl, tabUrl));
}

export function sendListKey(state: TabState, key: 'ArrowDown' | 'ArrowUp'): void {
  if (!state.listOpen || tabs.get(state.tabId) !== state) return;
  if (state.listPort) {
    try {
      state.listPort.postMessage({ type: 'key', key, focus: true });
      state.pendingKey = undefined;
      state.keyboardSelected = true;
      return;
    } catch {
      state.listPort = null;
    }
  }
  state.pendingKey = key;
}

export function armGuardIfShifted(state: TabState, nextListRect: InlineRect | null, opening: boolean): void {
  const last = state.lastListRect;
  if (!opening && nextListRect && last &&
      Math.abs(nextListRect.left - last.left) <= INLINE_REPOSITION_GUARD_PX &&
      Math.abs(nextListRect.top - last.top) <= INLINE_REPOSITION_GUARD_PX) return;
  state.keyboardSelected = false;
  state.pendingKey = undefined;
  state.lastListRect = nextListRect;
  if (!nextListRect) return;
  state.guardUntilMs = Math.max(Date.now() + INLINE_CLICK_GUARD_MS, state.guardUntilMs + 1);
  // Opening renders the rows. Repositioning can reveal the existing list
  // again after a small viewport hid it, without another render.
  if (opening) return;
  try {
    state.listPort?.postMessage({ type: 'layout', guardUntilMs: state.guardUntilMs });
  } catch {
    state.listPort = null;
  }
}

/** Accept both static extension URLs and Chrome `use_dynamic_url` GUID URLs for our own `inline-shell.html`. */
export function isOwnInlineShellSender(sender: Browser.runtime.MessageSender | undefined): boolean {
  if (!sender || sender.id !== browser.runtime.id || !sender.url) return false;
  try {
    const u = new URL(sender.url);
    return (u.protocol === 'chrome-extension:' || u.protocol === 'moz-extension:') && u.pathname === '/inline-shell.html';
  } catch {
    return false;
  }
}
