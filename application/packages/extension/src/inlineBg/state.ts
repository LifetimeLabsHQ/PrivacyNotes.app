import { browser, type Browser } from 'wxt/browser';
import { clippable } from '../clipping';
import { originOf } from '../fill/choose';
import { teardownInlineTabs } from '../inlineDoor';
import { INLINE_CLICK_GUARD_MS, INLINE_REPOSITION_GUARD_PX } from '../inlineSecurity';
import type { InlineFieldRole, InlineHostCommand, InlineRect, InlineTheme, InlineViewport } from '../inlineTypes';
import { sameSite } from '../match';
import { fromOwnPage } from '../passkeyWire';
import type { PopupRoute } from '../route';

const FILL_SUPPRESS_MS = 800;
export const BLUR_GRACE_MS = 120;
export const OFFSET_NONCE_TTL_MS = 500;
export const DEFAULT_LIST_HEIGHT = 180;

export interface InlineBgDeps {
  openPopupOn: (route: Omit<PopupRoute, 'at'>) => void;
}

interface PendingNonce {
  nonce: string;
  frameId: number;
  expiresAt: number;
}

export interface TabState {
  tabId: number;
  frameId: number;
  tabUrl: string;
  frameUrl: string;
  fieldKind: InlineFieldRole;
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
  filterQuery: string;
  typedUsername: string;
  generatedPassword: string;
  generatedFilled: boolean;
  buttonPort: Browser.runtime.Port | null;
  buttonPortKey: string;
  listPort: Browser.runtime.Port | null;
  listPortKey: string;
  pointerOver: boolean;
  pointerDown: boolean;
  blurTimer?: ReturnType<typeof setTimeout>;
  totpTimer?: ReturnType<typeof setInterval>;
  pendingNonce?: PendingNonce;
  pendingKey?: { key: 'ArrowDown' | 'ArrowUp'; focus: boolean };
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

export function clearTimers(state: TabState): void {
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
    await browser.tabs.sendMessage(tabId, { type: 'inline:hideList' } satisfies InlineHostCommand, { frameId: 0 }).catch(() => undefined);
  }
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

export function clearInlineTab(tabId: number): void {
  const state = tabs.get(tabId);
  if (state) {
    clearTimers(state);
    tabs.delete(tabId);
  }
  tabFocusSeq.delete(tabId);
  suppressUntil.delete(tabId);
}

function activeInlineTabIds(): number[] {
  return [...tabs.keys()];
}

export async function teardownAllInlineOverlays(): Promise<void> {
  const ids = activeInlineTabIds();
  for (const id of ids) clearInlineTab(id);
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

/** Validate whether a sub-frame is allowed to use inline autofill for `tabUrl`. */
export function isSubframeAllowed(frameUrl: string, tabUrl: string): boolean {
  if (!frameUrl || !tabUrl) return false;
  if (originOf(frameUrl) === null || originOf(tabUrl) === null) return false;
  if (!clippable(frameUrl) || !clippable(tabUrl)) return false;
  return sameSite(frameUrl, tabUrl) || originOf(frameUrl) === originOf(tabUrl);
}

export function armGuardIfShifted(state: TabState, nextListRect: InlineRect | null, opening: boolean): void {
  const now = Date.now();
  if (opening) {
    state.guardUntilMs = now + INLINE_CLICK_GUARD_MS;
    state.lastListRect = nextListRect;
    return;
  }
  if (!nextListRect) {
    state.lastListRect = null;
    return;
  }
  if (state.lastListRect) {
    const dx = Math.abs(nextListRect.left - state.lastListRect.left);
    const dy = Math.abs(nextListRect.top - state.lastListRect.top);
    if (dx > INLINE_REPOSITION_GUARD_PX || dy > INLINE_REPOSITION_GUARD_PX) {
      state.guardUntilMs = now + INLINE_CLICK_GUARD_MS;
    }
  }
  state.lastListRect = nextListRect;
}

/** Accept both static extension URLs and Chrome `use_dynamic_url` GUID URLs for our own `inline-shell.html`. */
export function isOwnInlineShellSender(sender: Browser.runtime.MessageSender | undefined): boolean {
  if (!sender || sender.id !== browser.runtime.id || !sender.url) return false;
  if (fromOwnPage(sender, browser.runtime.id, browser.runtime.getURL('/'))) return true;
  try {
    const u = new URL(sender.url);
    return (u.protocol === 'chrome-extension:' || u.protocol === 'moz-extension:') && u.pathname === '/inline-shell.html';
  } catch {
    return false;
  }
}
