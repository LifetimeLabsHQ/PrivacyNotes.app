import { browser } from 'wxt/browser';
import { TamperGuard, verifyHostNotObscured } from '../inlineSecurity';
import type { InlineHostCommand, InlineRect, NotifyHostCommand } from '../inlineTypes';
import { currentViewport, findModalContainer, makeOverlayHostTag, rectToCss, trySend } from './dom';

const REMOUNT_GRACE_MS = 250;

const OVERLAY_SHADOW_CSS = `
:host {
  all: initial;
  position: fixed;
  inset: auto;
  display: block;
  border: 0;
  margin: 0;
  padding: 0;
  background: transparent;
  overflow: visible;
  pointer-events: auto;
  z-index: 2147483647;
  color-scheme: normal;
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

export function createOverlayHosts(opts: OverlayHostsOptions): OverlayHosts {
  const { isTopFrame } = opts;
  const ownedElements = new WeakSet<Element>();
  const isOwned = (el: Element): boolean => {
    if (ownedElements.has(el)) return true;
    const root = el.getRootNode();
    return root instanceof ShadowRoot && ownedElements.has(root.host);
  };
  const tamperGuard = new TamperGuard();
  const notifyTamperGuard = new TamperGuard();

  let listOpen = false;
  let buttonVisible = false;
  let overlayTag: string | null = null;

  let notifyHostEl: HTMLElement | null = null;
  let notifyExpectedStyle = '';
  let notifyHeight = 160;
  let notifyNonce = '';
  let restoringNotifyStyle = false;
  let notifyObserver: MutationObserver | null = null;

  // Top-frame host elements (only ever created when `isTopFrame`).
  let buttonHostEl: HTMLElement | null = null;
  let listHostEl: HTMLElement | null = null;
  let buttonCreatedAt = 0;
  let listCreatedAt = 0;
  let buttonExpectedStyle = '';
  let listExpectedStyle = '';
  let restoringStyle = false;
  let hostObserver: MutationObserver | null = null;

  function computeNotifyRect(): InlineRect {
    const vp = currentViewport();
    const docRtl =
      document.documentElement?.dir === 'rtl' ||
      (document.body && getComputedStyle(document.body).direction === 'rtl');
    const width = Math.min(344, Math.max(260, vp.width - 32));
    const height = Math.max(52, Math.min(340, notifyHeight, Math.max(52, vp.height - 32)));
    const left = docRtl ? 16 : Math.max(16, vp.width - width - 16);
    const top = 16;
    return { left, top, right: left + width, bottom: top + height, width, height };
  }

  function teardownNotifyHost(): void {
    notifyObserver?.disconnect();
    notifyObserver = null;
    if (notifyHostEl) {
      try { notifyHostEl.hidePopover?.(); } catch { /* ignore */ }
      notifyHostEl.remove();
      notifyHostEl = null;
    }
    notifyExpectedStyle = '';
    notifyNonce = '';
  }

  function applyNotifyMount(cmd: Extract<NotifyHostCommand, { type: 'notify:mount' }>): void {
    if (!isTopFrame || notifyTamperGuard.disabled) return;
    if (cmd.expectedOrigin && location.origin !== cmd.expectedOrigin) return;

    const needsRecreate = Boolean(notifyHostEl && (cmd.remount || notifyNonce !== cmd.nonce));
    if (needsRecreate) {
      teardownNotifyHost();
    }

    if (!notifyHostEl) {
      const container = document.body ?? document.documentElement;
      if (!container) return;
      overlayTag ??= makeOverlayHostTag();
      const host = document.createElement(overlayTag);
      ownedElements.add(host);
      host.setAttribute('popover', 'manual');
      host.setAttribute('aria-hidden', 'false');

      const shadow = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = OVERLAY_SHADOW_CSS;
      const iframe = document.createElement('iframe');
      iframe.src = `${browser.runtime.getURL('/inline-shell.html' as '/')}#notify&nonce=${encodeURIComponent(cmd.nonce)}`;
      iframe.setAttribute('credentialless', '');
      iframe.setAttribute('allow', "clipboard-write 'none'");
      iframe.tabIndex = 0;
      iframe.title = 'PrivacyNotes save login';
      shadow.append(style, iframe);
      container.appendChild(host);

      notifyHostEl = host;
      notifyNonce = cmd.nonce;
      notifyObserver = new MutationObserver((records) => {
        if (restoringNotifyStyle || notifyTamperGuard.disabled) return;
        for (const rec of records) {
          const target = rec.target as HTMLElement;
          if (target !== notifyHostEl) continue;
          if (rec.attributeName === 'popover' || rec.attributeName === 'hidden') {
            if (!notifyTamperGuard.recordTopLayerRestore()) {
              teardownNotifyHost();
              return;
            }
            restoringNotifyStyle = true;
            target.setAttribute('popover', 'manual');
            target.removeAttribute('hidden');
            try { target.hidePopover?.(); target.showPopover?.(); } catch { /* ignore */ }
            restoringNotifyStyle = false;
          } else if (rec.attributeName === 'style' || rec.attributeName === 'class') {
            if (notifyExpectedStyle && target.getAttribute('style') !== notifyExpectedStyle) {
              if (!notifyTamperGuard.recordStyleRestore()) {
                teardownNotifyHost();
                return;
              }
              restoringNotifyStyle = true;
              target.setAttribute('style', notifyExpectedStyle);
              target.removeAttribute('class');
              restoringNotifyStyle = false;
            }
          }
        }
      });
      notifyObserver.observe(host, { attributes: true, attributeFilter: ['style', 'class', 'popover', 'hidden'] });
    }

    notifyExpectedStyle = rectToCss(computeNotifyRect(), true);
    restoringNotifyStyle = true;
    notifyHostEl.setAttribute('style', notifyExpectedStyle);
    try {
      if (!notifyHostEl.matches(':popover-open')) {
        notifyHostEl.showPopover?.();
      }
    } catch {
      try { notifyHostEl.showPopover?.(); } catch { /* ignore */ }
    }
    restoringNotifyStyle = false;
  }

  function applyNotifyResize(height: number): void {
    if (!isTopFrame || !notifyHostEl || notifyTamperGuard.disabled) return;
    notifyHeight = height;
    notifyExpectedStyle = rectToCss(computeNotifyRect(), true);
    restoringNotifyStyle = true;
    notifyHostEl.setAttribute('style', notifyExpectedStyle);
    restoringNotifyStyle = false;
  }

  function disconnectHosts(): void {
    hostObserver?.disconnect();
    hostObserver = null;
    if (buttonHostEl) {
      try { buttonHostEl.hidePopover?.(); } catch { /* ignore */ }
      buttonHostEl.remove();
      buttonHostEl = null;
      buttonCreatedAt = 0;
    }
    if (listHostEl) {
      try { listHostEl.hidePopover?.(); } catch { /* ignore */ }
      listHostEl.remove();
      listHostEl = null;
      listCreatedAt = 0;
    }
    buttonVisible = false;
    listOpen = false;
  }

  function disableForDocument(): void {
    disconnectHosts();
    void trySend({ type: 'inline:teardownSelf' });
  }

  function ensureHost(role: 'button' | 'list', remount = false): HTMLElement {
    const existing = role === 'button' ? buttonHostEl : listHostEl;
    const createdAt = role === 'button' ? buttonCreatedAt : listCreatedAt;
    // Recreate a stale host iframe if the background lost its port (e.g. after MV3 worker sleep).
    if (existing && remount && Date.now() - createdAt > REMOUNT_GRACE_MS) {
      try { existing.hidePopover?.(); } catch { /* ignore */ }
      existing.remove();
      if (role === 'button') {
        buttonHostEl = null;
        buttonCreatedAt = 0;
      } else {
        listHostEl = null;
        listCreatedAt = 0;
      }
    } else if (existing) {
      const container = findModalContainer(opts.getActiveInput());
      if (existing.parentElement !== container) {
        container.appendChild(existing);
      }
      return existing;
    }

    const container = findModalContainer(opts.getActiveInput());
    overlayTag ??= makeOverlayHostTag();
    const host = document.createElement(overlayTag);
    ownedElements.add(host);
    host.setAttribute('popover', 'manual');
    host.setAttribute('aria-hidden', 'false');

    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = OVERLAY_SHADOW_CSS;
    const iframe = document.createElement('iframe');
    iframe.src = `${browser.runtime.getURL('/inline-shell.html' as '/')}#${role}`;
    iframe.setAttribute('credentialless', '');
    iframe.setAttribute('allow', "clipboard-write 'none'");
    iframe.tabIndex = role === 'list' ? 0 : -1;
    iframe.title = role === 'button' ? 'PrivacyNotes autofill' : 'PrivacyNotes suggestions';
    shadow.append(style, iframe);

    container.appendChild(host);

    if (role === 'button') {
      buttonHostEl = host;
      buttonCreatedAt = Date.now();
    } else {
      listHostEl = host;
      listCreatedAt = Date.now();
    }

    // Watch ONLY our own host elements for hostile style/popover tampering.
    if (!hostObserver) {
      hostObserver = new MutationObserver((records) => {
        if (restoringStyle || tamperGuard.disabled) return;
        for (const rec of records) {
          const target = rec.target as HTMLElement;
          if (!ownedElements.has(target)) continue;
          if (rec.attributeName === 'popover' || rec.attributeName === 'hidden') {
            if (!tamperGuard.recordTopLayerRestore()) {
              disableForDocument();
              return;
            }
            restoringStyle = true;
            target.setAttribute('popover', 'manual');
            target.removeAttribute('hidden');
            try { target.hidePopover?.(); target.showPopover?.(); } catch { /* ignore */ }
            restoringStyle = false;
          } else if (rec.attributeName === 'style' || rec.attributeName === 'class') {
            const expected = target === buttonHostEl ? buttonExpectedStyle : listExpectedStyle;
            if (expected && target.getAttribute('style') !== expected) {
              if (!tamperGuard.recordStyleRestore()) {
                disableForDocument();
                return;
              }
              restoringStyle = true;
              target.setAttribute('style', expected);
              target.removeAttribute('class');
              restoringStyle = false;
            }
          }
        }
      });
    }
    hostObserver.observe(host, { attributes: true, attributeFilter: ['style', 'class', 'popover', 'hidden'] });
    return host;
  }

  function applyHostMount(cmd: Extract<InlineHostCommand, { type: 'inline:mount' }>): void {
    if (!isTopFrame || tamperGuard.disabled) return;

    let buttonPromoted = false;
    if (cmd.showButton && cmd.buttonRect) {
      opts.onEnableInlineMenu();
      const activeInput = opts.getActiveInput();
      if (activeInput?.isConnected) opts.suppressFor(activeInput);
      const host = ensureHost('button', cmd.remountButton === true);
      restoringStyle = true;
      buttonExpectedStyle = rectToCss(cmd.buttonRect);
      host.setAttribute('style', buttonExpectedStyle);
      try {
        if (!host.matches(':popover-open')) {
          host.showPopover?.();
          buttonPromoted = true;
        }
      } catch {
        try {
          host.showPopover?.();
          buttonPromoted = true;
        } catch { /* ignore */ }
      }
      restoringStyle = false;
      buttonVisible = true;
    } else if (buttonHostEl) {
      try { buttonHostEl.hidePopover?.(); } catch { /* ignore */ }
      restoringStyle = true;
      buttonExpectedStyle = 'display:none!important;';
      buttonHostEl.setAttribute('style', buttonExpectedStyle);
      restoringStyle = false;
      buttonVisible = false;
      opts.clearSuppressed();
    } else if (!cmd.showButton) {
      opts.clearSuppressed();
    }

    if (cmd.showList && cmd.listRect) {
      const host = ensureHost('list', cmd.remountList === true);
      restoringStyle = true;
      listExpectedStyle = rectToCss(cmd.listRect, true);
      host.setAttribute('style', listExpectedStyle);
      try {
        // Only promote list when opening or when button was just promoted above it.
        if (!host.matches(':popover-open')) {
          host.showPopover?.();
        } else if (buttonPromoted) {
          host.hidePopover?.();
          host.showPopover?.();
        }
      } catch {
        try { host.showPopover?.(); } catch { /* ignore */ }
      }
      restoringStyle = false;
      listOpen = true;
    } else if (listHostEl) {
      try { listHostEl.hidePopover?.(); } catch { /* ignore */ }
      restoringStyle = true;
      listExpectedStyle = 'display:none!important;';
      listHostEl.setAttribute('style', listExpectedStyle);
      restoringStyle = false;
      listOpen = false;
    }
  }

  function hideListForScroll(): void {
    if (listOpen && isTopFrame && listHostEl) {
      try { listHostEl.hidePopover?.(); } catch { /* ignore */ }
      restoringStyle = true;
      listExpectedStyle = 'display:none!important;';
      listHostEl.setAttribute('style', listExpectedStyle);
      restoringStyle = false;
    }
  }

  function hideList(): void {
    if (listHostEl) {
      try { listHostEl.hidePopover?.(); } catch { /* ignore */ }
      restoringStyle = true;
      listExpectedStyle = 'display:none!important;';
      listHostEl.setAttribute('style', listExpectedStyle);
      restoringStyle = false;
    }
    listOpen = false;
  }

  function syncNotifyOnViewportChange(): void {
    if (isTopFrame && notifyHostEl) {
      applyNotifyResize(notifyHeight);
    }
  }

  function verifyNotifyVisible(): boolean {
    return isTopFrame && verifyHostNotObscured(notifyHostEl, currentViewport());
  }

  function verifyListNotObscured(): boolean {
    return isTopFrame && verifyHostNotObscured(listHostEl, currentViewport());
  }

  return {
    isOwned,
    isTamperDisabled: () => tamperGuard.disabled,
    isListOpen: () => listOpen,
    isButtonVisible: () => buttonVisible,
    hasInlineHosts: () => Boolean(buttonHostEl || listHostEl),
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
