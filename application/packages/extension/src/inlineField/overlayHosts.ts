import { browser } from 'wxt/browser';
import {
  INLINE_CLICK_GUARD_MS,
  INLINE_REPOSITION_GUARD_PX,
  supportsTrackVisibility,
  TamperGuard,
  verifyHostNotObscured,
} from '../inlineSecurity';
import type { InlineHostCommand, InlineRect, NotifyHostCommand } from '../inlineTypes';
import { forgetOwnedHost, isSharedOwned, markOwnedHost } from '../ownedHosts';
import { currentViewport, findModalContainer, makeOverlayHostTag, OVERLAY_EFFECTS, rectToCss, trySend } from './dom';

// An important shadow reset would override the inline rectangle and display:none.
const OVERLAY_SHADOW_CSS = `
:host {
  all: initial;
  position: fixed !important;
  border: 0 !important;
  margin: 0 !important;
  padding: 0 !important;
  background: transparent !important;
  overflow: hidden !important;
  pointer-events: auto !important;
  z-index: 2147483647 !important;
  color-scheme: normal !important;
  ${OVERLAY_EFFECTS}
}
:host::backdrop,
:host::before,
:host::after {
  all: initial !important;
  display: none !important;
  pointer-events: none !important;
  background: transparent !important;
}
iframe {
  all: initial !important;
  display: block !important;
  border: 0 !important;
  width: 100% !important;
  height: 100% !important;
  background: transparent !important;
  color-scheme: normal !important;
}
`;

export interface OverlayHostsOptions {
  isTopFrame: boolean;
  getActiveInput: () => HTMLInputElement | null;
  onEnableInlineMenu: () => void;
  suppressFor: (input: HTMLInputElement) => void;
  clearSuppressed: () => void;
}

export interface OverlayHosts {
  isOwned: (el: Element) => boolean;
  isTamperDisabled: () => boolean;
  isListOpen: () => boolean;
  isButtonVisible: () => boolean;
  hasInlineHosts: () => boolean;
  applyHostMount: (cmd: Extract<InlineHostCommand, { type: 'inline:mount' }>) => void;
  hideList: () => void;
  hideListForScroll: () => void;
  disconnectHosts: () => void;
  verifyListNotObscured: () => boolean;
  applyNotifyMount: (cmd: Extract<NotifyHostCommand, { type: 'notify:mount' }>) => void;
  applyNotifyResize: (height: number) => void;
  syncNotifyOnViewportChange: () => void;
  teardownNotifyHost: () => void;
  verifyNotifyVisible: () => boolean;
}

class OverlayState {
  host: HTMLElement | null = null;
  frame: HTMLIFrameElement | null = null;
  nonce = '';
  expectedStyle = '';
  restoringStyle = false;
  observer: MutationObserver | null = null;
  readonly tamperGuard = new TamperGuard();
  promotedAt = 0;
  hoverPromoted = false;
  guardUntil = 0;
  guardSeq = 0;
}

function showHost(host: HTMLElement, repromote = false): boolean {
  try {
    if (host.matches(':popover-open')) {
      if (!repromote) return false;
      host.hidePopover?.();
    }
    host.showPopover?.();
    return true;
  } catch {
    try {
      host.showPopover?.();
      return true;
    } catch { return false; }
  }
}

export function createOverlayHosts(opts: OverlayHostsOptions): OverlayHosts {
  const { isTopFrame } = opts;
  const ownedElements = new WeakSet<Element>();
  const isOwned = (el: Element): boolean => {
    if (ownedElements.has(el) || isSharedOwned(el)) return true;
    const root = el.getRootNode();
    return root instanceof ShadowRoot && (ownedElements.has(root.host) || isSharedOwned(root.host));
  };
  const list = new OverlayState();
  const notify = new OverlayState();
  let listOpen = false;
  let buttonVisible = false;
  let overlayTag: string | null = null;

  let notifyHeight = 160;
  let notifyRtl = false;
  let notifyAnchor: InlineRect | null = null;

  let buttonHostEl: HTMLElement | null = null;
  let buttonNonce = '';
  let buttonExpectedStyle = '';

  // Browsers without IntersectionObserver v2 (Firefox) cannot observe closed-shadow
  // pointer-events:none covers, so re-promote the host to the top of the top layer
  // on pointer entry and hold the inner iframe across INLINE_CLICK_GUARD_MS.
  function repromoteForHover(state: OverlayState): void {
    if (supportsTrackVisibility()) return;
    const now = Date.now();
    if (!state.host || (state === list && !listOpen) || state.hoverPromoted || now - state.promotedAt < 50) return;
    state.hoverPromoted = true;
    state.promotedAt = now;
    state.guardUntil = now + INLINE_CLICK_GUARD_MS;
    const seq = ++state.guardSeq;
    state.restoringStyle = true;
    try {
      state.host.hidePopover?.();
      state.host.showPopover?.();
    } catch { /* ignore */ }
    state.restoringStyle = false;
    state.frame?.style.setProperty('pointer-events', 'none', 'important');
    AbortSignal.timeout(INLINE_CLICK_GUARD_MS).addEventListener('abort', () => {
      if (state.guardSeq === seq) state.frame?.style.removeProperty('pointer-events');
    }, { once: true });
  }

  function computeNotifyRect(): InlineRect {
    const vp = currentViewport();
    const width = Math.min(344, Math.max(260, vp.width - 32));
    const height = Math.max(52, Math.min(340, notifyHeight, Math.max(52, vp.height - 32)));
    const left = notifyRtl ? 16 : Math.max(16, vp.width - width - 16);
    const top = 16;
    return { left, top, right: left + width, bottom: top + height, width, height };
  }

  function teardownNotifyHost(): void {
    notifyAnchor = null;
    notify.frame = null;
    notify.observer?.disconnect();
    notify.observer = null;
    if (notify.host) {
      forgetOwnedHost(notify.host);
      try { notify.host.hidePopover?.(); } catch { /* ignore */ }
      notify.host.remove();
      notify.host = null;
    }
    notify.expectedStyle = '';
    notify.nonce = '';
    notify.promotedAt = 0;
    notify.hoverPromoted = false;
    notify.guardUntil = 0;
    notify.guardSeq++;
  }

  function applyNotifyMount(cmd: Extract<NotifyHostCommand, { type: 'notify:mount' }>): void {
    if (!isTopFrame || notify.tamperGuard.disabled) return;
    if (cmd.expectedOrigin && location.origin !== cmd.expectedOrigin) return;

    const needsRecreate = Boolean(notify.host && (cmd.remount || notify.nonce !== cmd.nonce));
    if (needsRecreate) {
      teardownNotifyHost();
    }

    let host = notify.host;
    if (!host) {
      const container = document.body ?? document.documentElement;
      if (!container) return;
      host = mountHost('notify', cmd.nonce, container);
    }

    notifyRtl = cmd.dir === 'rtl';
    notify.expectedStyle = notifyStyle();
    notify.restoringStyle = true;
    host.setAttribute('style', notify.expectedStyle);
    if (showHost(host)) {
      notify.promotedAt = Date.now();
      notify.hoverPromoted = false;
    }
    notify.restoringStyle = false;
  }

  function notifyStyle(): string {
    const rect = computeNotifyRect();
    const anchor = notifyAnchor;
    if (!anchor) notifyAnchor = rect;
    else if (Math.max(Math.abs(rect.left - anchor.left), Math.abs(rect.top - anchor.top),
      Math.abs(rect.width - anchor.width), Math.abs(rect.height - anchor.height)) > INLINE_REPOSITION_GUARD_PX) {
      notifyAnchor = rect;
      // Keep the host in place to absorb clicks while its private iframe settles.
      const seq = ++notify.guardSeq;
      notify.guardUntil = Math.max(notify.guardUntil, Date.now() + INLINE_CLICK_GUARD_MS);
      notify.frame?.style.setProperty('pointer-events', 'none', 'important');
      AbortSignal.timeout(INLINE_CLICK_GUARD_MS).addEventListener('abort', () => {
        if (notifyAnchor === rect && notify.guardSeq === seq) notify.frame?.style.removeProperty('pointer-events');
      }, { once: true });
    }
    return rectToCss(rect, true);
  }

  function applyNotifyResize(height: number): void {
    if (!isTopFrame || !notify.host || notify.tamperGuard.disabled) return;
    notifyHeight = height;
    notify.expectedStyle = notifyStyle();
    notify.restoringStyle = true;
    notify.host.setAttribute('style', notify.expectedStyle);
    notify.restoringStyle = false;
  }

  function disconnectHosts(): void {
    list.observer?.disconnect();
    list.observer = null;
    if (buttonHostEl) {
      forgetOwnedHost(buttonHostEl);
      try { buttonHostEl.hidePopover?.(); } catch { /* ignore */ }
      buttonHostEl.remove();
      buttonHostEl = null;
      buttonNonce = '';
    }
    if (list.host) {
      forgetOwnedHost(list.host);
      try { list.host.hidePopover?.(); } catch { /* ignore */ }
      list.host.remove();
      list.host = null;
      list.frame = null;
      list.nonce = '';
      list.promotedAt = 0;
      list.hoverPromoted = false;
      list.guardUntil = 0;
      list.guardSeq++;
    }
    buttonVisible = false;
    listOpen = false;
  }

  function disableForDocument(): void {
    disconnectHosts();
    void trySend({ type: 'inline:teardownSelf' });
  }

  function ensureHost(role: 'button' | 'list', nonce: string): HTMLElement {
    const existing = role === 'button' ? buttonHostEl : list.host;
    const mounted = role === 'button' ? buttonNonce : list.nonce;
    if (existing && mounted !== nonce) {
      forgetOwnedHost(existing);
      try { existing.hidePopover?.(); } catch { /* ignore */ }
      existing.remove();
    } else if (existing) {
      const container = findModalContainer(opts.getActiveInput());
      if (existing.parentElement !== container) {
        container.appendChild(existing);
      }
      return existing;
    }

    return mountHost(role, nonce, findModalContainer(opts.getActiveInput()));
  }

  function mountHost(role: 'button' | 'list' | 'notify', nonce: string, container: Element): HTMLElement {
    overlayTag ??= makeOverlayHostTag();
    const host = document.createElement(overlayTag);
    ownedElements.add(host);
    markOwnedHost(host);
    host.setAttribute('popover', 'manual');
    host.setAttribute('aria-hidden', 'false');

    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = OVERLAY_SHADOW_CSS;
    const iframe = document.createElement('iframe');
    iframe.src = `${browser.runtime.getURL('/inline-shell.html' as '/')}#${role}&nonce=${encodeURIComponent(nonce)}`;
    iframe.setAttribute('credentialless', '');
    iframe.setAttribute('allow', "clipboard-write 'none'");
    iframe.tabIndex = role === 'button' ? -1 : 0;
    iframe.title = role === 'button' ? 'PrivacyNotes autofill'
      : role === 'list' ? 'PrivacyNotes suggestions' : 'PrivacyNotes save login';
    shadow.append(style, iframe);

    container.appendChild(host);

    const state = role === 'notify' ? notify : list;
    if (role === 'button') {
      buttonHostEl = host;
      buttonNonce = nonce;
    } else {
      state.host = host;
      state.frame = iframe;
      state.nonce = nonce;
      host.addEventListener('pointerenter', (e) => {
        if (e.isTrusted) repromoteForHover(state);
      });
      host.addEventListener('pointerleave', () => {
        if (Date.now() - state.promotedAt >= 100) state.hoverPromoted = false;
      });
    }

    // Watch ONLY our own host elements for hostile style/popover tampering.
    state.observer ??= createObserver(state);
    state.observer.observe(host, { attributes: true, attributeFilter: ['style', 'class', 'popover', 'hidden'] });
    return host;
  }

  function createObserver(state: OverlayState): MutationObserver {
    const disable = state === notify ? teardownNotifyHost : disableForDocument;
    return new MutationObserver((records) => {
      if (state.restoringStyle || state.tamperGuard.disabled) return;
      for (const rec of records) {
        const target = rec.target as HTMLElement;
        if (state === notify ? target !== notify.host : !ownedElements.has(target)) continue;
        if (rec.attributeName === 'popover' || rec.attributeName === 'hidden') {
          if (!state.tamperGuard.recordTopLayerRestore()) {
            disable();
            return;
          }
          state.restoringStyle = true;
          target.setAttribute('popover', 'manual');
          target.removeAttribute('hidden');
          try { target.hidePopover?.(); target.showPopover?.(); } catch { /* ignore */ }
          state.restoringStyle = false;
        } else if (rec.attributeName === 'style' || rec.attributeName === 'class') {
          const expected = target === buttonHostEl ? buttonExpectedStyle : state.expectedStyle;
          if (expected && target.getAttribute('style') !== expected) {
            if (!state.tamperGuard.recordStyleRestore()) {
              disable();
              return;
            }
            state.restoringStyle = true;
            target.setAttribute('style', expected);
            target.removeAttribute('class');
            state.restoringStyle = false;
          }
        }
      }
    });
  }

  function applyHostMount(cmd: Extract<InlineHostCommand, { type: 'inline:mount' }>): void {
    if (!isTopFrame || list.tamperGuard.disabled) return;

    let buttonPromoted = false;
    if (cmd.showButton && cmd.buttonRect && cmd.buttonNonce) {
      opts.onEnableInlineMenu();
      const activeInput = opts.getActiveInput();
      if (activeInput?.isConnected) opts.suppressFor(activeInput);
      const host = ensureHost('button', cmd.buttonNonce);
      list.restoringStyle = true;
      buttonExpectedStyle = rectToCss(cmd.buttonRect);
      host.setAttribute('style', buttonExpectedStyle);
      buttonPromoted = showHost(host);
      list.restoringStyle = false;
      buttonVisible = true;
    } else if (buttonHostEl) {
      try { buttonHostEl.hidePopover?.(); } catch { /* ignore */ }
      list.restoringStyle = true;
      buttonExpectedStyle = 'display:none!important;';
      buttonHostEl.setAttribute('style', buttonExpectedStyle);
      list.restoringStyle = false;
      buttonVisible = false;
      opts.clearSuppressed();
    } else if (!cmd.showButton) {
      opts.clearSuppressed();
    }

    if (cmd.showList && cmd.listRect && cmd.listNonce) {
      const host = ensureHost('list', cmd.listNonce);
      list.restoringStyle = true;
      list.expectedStyle = rectToCss(cmd.listRect, true);
      host.setAttribute('style', list.expectedStyle);
      // Keep the list above a newly promoted button.
      if (showHost(host, buttonPromoted)) {
        list.promotedAt = Date.now();
        list.hoverPromoted = false;
      }
      list.restoringStyle = false;
      listOpen = true;
    } else if (list.host) {
      try { list.host.hidePopover?.(); } catch { /* ignore */ }
      list.restoringStyle = true;
      list.expectedStyle = 'display:none!important;';
      list.host.setAttribute('style', list.expectedStyle);
      list.restoringStyle = false;
      listOpen = false;
    }
  }

  function hideListForScroll(): void {
    if (listOpen && isTopFrame) hideListHost();
  }

  function hideList(): void {
    hideListHost();
    listOpen = false;
  }

  function hideListHost(): void {
    if (list.host) {
      try { list.host.hidePopover?.(); } catch { /* ignore */ }
      list.restoringStyle = true;
      list.expectedStyle = 'display:none!important;';
      list.host.setAttribute('style', list.expectedStyle);
      list.restoringStyle = false;
      list.hoverPromoted = false;
      list.guardUntil = 0;
      list.guardSeq++;
      list.frame?.style.removeProperty('pointer-events');
    }
  }

  function syncNotifyOnViewportChange(): void {
    if (isTopFrame && notify.host) {
      applyNotifyResize(notifyHeight);
    }
  }

  function verifyNotifyVisible(): boolean {
    if (!isTopFrame || Date.now() < notify.guardUntil) return false;
    return verifyHostNotObscured(notify.host, currentViewport(), isOwned);
  }

  function verifyListNotObscured(): boolean {
    if (!isTopFrame || Date.now() < list.guardUntil) return false;
    return verifyHostNotObscured(list.host, currentViewport(), isOwned);
  }

  return {
    isOwned,
    isTamperDisabled: () => list.tamperGuard.disabled,
    isListOpen: () => listOpen,
    isButtonVisible: () => buttonVisible,
    hasInlineHosts: () => Boolean(buttonHostEl || list.host),
    applyHostMount,
    hideList,
    hideListForScroll,
    disconnectHosts,
    verifyListNotObscured,
    applyNotifyMount,
    applyNotifyResize,
    syncNotifyOnViewportChange,
    teardownNotifyHost,
    verifyNotifyVisible,
  };
}
