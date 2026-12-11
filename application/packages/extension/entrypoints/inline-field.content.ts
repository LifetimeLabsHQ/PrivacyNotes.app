/**
 * Runtime-registered inline autofill content script (`ISOLATED` world, all
 * frames). Zero idle cost: capturing listeners only, no `MutationObserver` while idle.
 * On focus of a login, 2FA or password input it asks the background for the overlay.
 */
import { browser } from 'wxt/browser';
import { activeElement, restoreNativeAutocomplete, suppressNativeAutocomplete } from '../src/fill/read';
import { classifyFocusedField, type InlineFieldKind } from '../src/fill/rules';
import type { InlineFieldRole, InlineHostCommand, NotifyHostCommand } from '../src/inlineTypes';
import { isOurOrigin } from '../src/passkeyWire';
import { createFormCaptureController } from '../src/inlineField/capture';
import {
  computeInputGeometry, currentTheme, currentViewport, eventTarget, findTabbables,
  handleSubframeOffsetMessage, relaySubframeOffset, trySend,
} from '../src/inlineField/dom';
import { createOverlayHosts } from '../src/inlineField/overlayHosts';

const SCROLL_SETTLE_MS = 100;
const AUTOFOCUS_CHECK_MS = 150;
const AUTOFOCUS_LATE_MS = 500;

const GUARD_KEY = '__pnInlineFieldLoaded';

export default defineContentScript({
  matches: [],
  runAt: 'document_end',
  allFrames: true,
  registration: 'runtime',
  noScriptStartedPostMessage: true,
  main() {
    if ((globalThis as Record<string, unknown>)[GUARD_KEY]) return;
    if (self.origin === 'null' || isOurOrigin(location.origin)) return;
    (globalThis as Record<string, unknown>)[GUARD_KEY] = true;
    boot();
  },
});

function boot(): void {
  const isTopFrame = window === window.top;

  let activeInput: HTMLInputElement | null = null;
  let lastFocusedInput: HTMLInputElement | null = null;
  let activeKind: InlineFieldKind = null;
  let suppressedInput: HTMLInputElement | null = null;
  let hoveredInput: HTMLInputElement | null = null;
  let inlineMenuDisabled = false;
  let subframeButtonVisible = false;
  let subframeListOpen = false;
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;

  function suppressFor(input: HTMLInputElement): void {
    if (inlineMenuDisabled) return;
    if (suppressedInput && suppressedInput !== input) {
      restoreNativeAutocomplete(suppressedInput);
    }
    suppressNativeAutocomplete(input);
    suppressedInput = input;
  }

  function clearSuppressed(): void {
    if (suppressedInput) {
      restoreNativeAutocomplete(suppressedInput);
      suppressedInput = null;
    }
    if (hoveredInput) {
      restoreNativeAutocomplete(hoveredInput);
      hoveredInput = null;
    }
  }

  const hosts = createOverlayHosts({
    isTopFrame, getActiveInput: () => activeInput,
    onEnableInlineMenu: () => { inlineMenuDisabled = false; },
    suppressFor, clearSuppressed,
  });
  const capture = createFormCaptureController(hosts.isOwned);

  async function reportFocus(input: HTMLInputElement): Promise<void> {
    if (hosts.isTamperDisabled()) return;
    if (hosts.isOwned(input)) return;
    const kind = classifyFocusedField(document, input);
    if (!kind) {
      clearSuppressed();
      if (activeInput) {
        activeInput = null;
        activeKind = null;
        void trySend({ type: 'inline:blur' });
      }
      return;
    }

    const geom = computeInputGeometry(input, kind, hosts.isOwned);
    if (!geom) return;

    activeInput = input;
    lastFocusedInput = input;
    activeKind = kind;
    if (!(kind.kind === 'username' && kind.candidateEmailOnly)) {
      suppressFor(input);
    }

    const fieldKind: InlineFieldRole =
      kind.kind === 'totp'
        ? 'totp'
        : kind.kind === 'newPassword'
          ? 'newPassword'
          : 'login';

    const typedUsername =
      kind.kind === 'newPassword'
        ? (kind.usernameEl?.value ?? '')
        : kind.kind === 'username'
          ? input.value
          : '';

    const reply = await trySend<{ ok?: boolean; nonce?: string; inlineOff?: boolean }>({
      type: 'inline:focus',
      fieldKind,
      onlyPassword: kind.kind === 'currentPassword' ? kind.onlyPassword : false,
      candidateEmailOnly: kind.kind === 'username' ? kind.candidateEmailOnly : false,
      hasValue: input.value.length > 0,
      isTopFrame,
      rect: geom.rect,
      buttonRect: geom.buttonRect,
      viewport: currentViewport(),
      rtl: geom.rtl,
      theme: currentTheme(),
      filterQuery: '',
      typedUsername,
      inModal: Boolean(input.closest('dialog:modal, [role="dialog"][aria-modal="true"]')),
    });

    if (reply?.inlineOff) {
      inlineMenuDisabled = true;
      clearSuppressed();
      return;
    }
    if (reply?.ok) {
      inlineMenuDisabled = false;
    }
    if (kind.kind === 'newPassword' && input.value.length > 0) {
      void trySend({ type: 'inline:closeList' });
    }
    if (!isTopFrame && reply?.ok && typeof reply.nonce === 'string') {
      relaySubframeOffset(reply.nonce, geom.rect, geom.buttonRect, geom.rtl);
    }
  }

  async function reportReposition(): Promise<void> {
    if (!activeInput || !activeKind || hosts.isTamperDisabled()) return;
    const geom = computeInputGeometry(activeInput, activeKind, hosts.isOwned);
    if (!geom) {
      void trySend({ type: 'inline:closeList' });
      if (isTopFrame) hosts.disconnectHosts();
      return;
    }
    const reply = await trySend<{ ok?: boolean; nonce?: string }>({
      type: 'inline:reposition',
      isTopFrame,
      rect: geom.rect,
      buttonRect: geom.buttonRect,
      viewport: currentViewport(),
      rtl: geom.rtl,
    });
    if (!isTopFrame && reply?.ok && typeof reply.nonce === 'string') {
      relaySubframeOffset(reply.nonce, geom.rect, geom.buttonRect, geom.rtl);
    }
  }

  // ── Sub-frame coordinate chain (section 5.3, zero `webNavigation`) ──
  window.addEventListener('message', (event) => {
    handleSubframeOffsetMessage(event, isTopFrame);
  });

  // ── Lightweight capturing event listeners (zero MutationObserver idle) ──
  document.addEventListener('focusin', (e) => {
    const target = activeElement(document) ?? (e.target instanceof Element ? e.target : null);
    if (target && hosts.isOwned(target)) return;
    if (target instanceof HTMLInputElement) {
      void reportFocus(target);
    } else if (activeInput) {
      activeInput = null;
      activeKind = null;
      void trySend({ type: 'inline:blur' });
    }
  }, true);

  document.addEventListener('focusout', () => {
    if (!activeInput) return;
    // Delay slightly so `document.activeElement` reflects where focus moved.
    setTimeout(() => {
      const next = activeElement(document);
      if (next && (next === activeInput || hosts.isOwned(next))) return;
      void trySend({ type: 'inline:blur' });
    }, 0);
  }, true);

  document.addEventListener('pointerover', (e) => {
    if (inlineMenuDisabled || hosts.isTamperDisabled()) return;
    const target = eventTarget(e);
    if (!(target instanceof HTMLInputElement) || target === hoveredInput || hosts.isOwned(target)) return;
    if (hoveredInput && hoveredInput !== activeInput) {
      restoreNativeAutocomplete(hoveredInput);
    }
    hoveredInput = target;
    if (target === activeInput) return;
    const kind = classifyFocusedField(document, target);
    if (kind && !(kind.kind === 'username' && kind.candidateEmailOnly)) {
      suppressNativeAutocomplete(target);
    }
  }, true);

  document.addEventListener('pointerout', (e) => {
    if (!hoveredInput || eventTarget(e) !== hoveredInput) return;
    if (hoveredInput !== activeInput && hoveredInput !== suppressedInput) {
      restoreNativeAutocomplete(hoveredInput);
    }
    hoveredInput = null;
  }, true);

  document.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted) return;
    const rawTarget = eventTarget(e);
    const target = rawTarget instanceof Element ? rawTarget : null;
    if (target && hosts.isOwned(target)) return;
    if (target instanceof HTMLInputElement) {
      if (!inlineMenuDisabled && !hosts.isTamperDisabled()) {
        const kind = classifyFocusedField(document, target);
        if (kind && !(kind.kind === 'username' && kind.candidateEmailOnly)) {
          suppressFor(target);
        }
      }
      const buttonShown = isTopFrame ? hosts.isButtonVisible() : subframeButtonVisible;
      if (activeInput && target === activeInput && buttonShown) {
        void trySend<{ ok?: boolean; inlineOff?: boolean }>({ type: 'inline:reopenOnClick' }).then((reply) => {
          if (reply?.inlineOff) {
            inlineMenuDisabled = true;
            clearSuppressed();
            return;
          }
          // MV3 worker sleep or blur teardown can clear background tab state
          // while the input remains focused; re-send focus so the menu recovers.
          if (!reply?.ok && target.isConnected && activeElement(document) === target) {
            void reportFocus(target);
          }
        });
        return;
      }
      // Input is already document.activeElement (e.g. after switching back to
      // this tab or closing the popup), so `focusin` will not fire on click.
      if (activeElement(document) === target) {
        void reportFocus(target);
      }
      // Do not send `inline:closeList` when clicking another input: `focusin`
      // handles switching to it and avoids racing `inline:hideList` against
      // the new field's `inline:focus`.
      return;
    }
    if (isTopFrame ? hosts.isListOpen() : subframeListOpen) {
      void trySend({ type: 'inline:closeList' });
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    capture.onKeydown(e);
    if (!activeInput || inlineMenuDisabled) return;
    const listOpen = isTopFrame ? hosts.isListOpen() : subframeListOpen;
    const buttonShown = isTopFrame ? hosts.isButtonVisible() : subframeButtonVisible;
    if (!listOpen && !buttonShown) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (listOpen) void trySend({ type: 'inline:listKey', key: 'ArrowDown' });
      else void trySend({ type: 'inline:openFromInput', highlightFirst: true });
    } else if (e.key === 'ArrowUp' && listOpen) {
      e.preventDefault();
      void trySend({ type: 'inline:listKey', key: 'ArrowUp' });
    } else if (e.key === 'Escape' && listOpen) {
      e.preventDefault();
      void trySend({ type: 'inline:closeList', refocus: true });
    } else if (e.key === 'Tab' && listOpen) {
      // Never trap Tab inside the host input: close list and let normal tabbing run.
      void trySend({ type: 'inline:closeList' });
    }
  }, true);

  document.addEventListener('click', capture.onClick, true);
  document.addEventListener('submit', capture.onSubmit, true);
  document.addEventListener('input', capture.trackTrustedEdit, true);
  document.addEventListener('change', capture.trackTrustedEdit, true);

  document.addEventListener('input', (e) => {
    if (!activeInput || !activeKind) return;
    const target = eventTarget(e);
    if (target === activeInput && activeKind.kind === 'username') {
      void trySend({ type: 'inline:filter', query: e.isTrusted ? activeInput.value : '' });
    } else if (target === activeInput && activeKind.kind === 'newPassword' && activeInput.value.length > 0) {
      void trySend({ type: 'inline:closeList' });
    } else if (activeKind.kind === 'newPassword' && target === activeKind.usernameEl && activeKind.usernameEl) {
      void trySend({ type: 'inline:typedUsername', username: activeKind.usernameEl.value });
    }
  }, true);

  const onViewportChange = () => {
    hosts.syncNotifyOnViewportChange();
    if (!activeInput) return;
    hosts.hideListForScroll();
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrollTimer = undefined;
      void reportReposition();
    }, SCROLL_SETTLE_MS);
  };

  window.addEventListener('scroll', onViewportChange, { capture: true, passive: true });
  window.addEventListener('resize', onViewportChange, { passive: true });
  window.visualViewport?.addEventListener('resize', onViewportChange, { passive: true });
  window.visualViewport?.addEventListener('scroll', onViewportChange, { passive: true });

  const teardownOnHide = () => {
    clearSuppressed();
    if (activeInput || hosts.hasInlineHosts()) {
      activeInput = null;
      activeKind = null;
      hosts.disconnectHosts();
      void trySend({ type: 'inline:teardownSelf' });
    }
  };
  const recheckFocusedInput = () => {
    if (document.hidden || hosts.isTamperDisabled()) return;
    const cur = activeElement(document);
    if (cur instanceof HTMLInputElement && !hosts.isOwned(cur) && (!hosts.isButtonVisible() || activeInput !== cur)) {
      void reportFocus(cur);
    }
  };
  window.addEventListener('pagehide', () => {
    capture.flushOnPagehide();
    teardownOnHide();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      teardownOnHide();
    } else {
      if (isTopFrame) void trySend({ type: 'notify:checkTab', theme: currentTheme() });
      recheckFocusedInput();
    }
  });
  window.addEventListener('focus', recheckFocusedInput);
  if (isTopFrame) {
    const notifyCheck = () => void trySend({ type: 'notify:checkTab', theme: currentTheme() });
    window.addEventListener('popstate', notifyCheck);
    window.addEventListener('hashchange', notifyCheck);
  }

  // ── Commands from background worker ──
  browser.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id) return;
    const cmd = raw as InlineHostCommand | NotifyHostCommand | null;
    if (!cmd || typeof cmd !== 'object' || typeof cmd.type !== 'string') return;

    switch (cmd.type) {
      case 'inline:mount':
        hosts.applyHostMount(cmd);
        return;
      case 'inline:hideList':
        hosts.hideList();
        subframeListOpen = false;
        sendResponse(true);
        return;
      case 'inline:subframeState':
        subframeButtonVisible = cmd.showButton;
        subframeListOpen = cmd.listOpen;
        return;
      case 'inline:teardown':
        clearSuppressed();
        activeInput = null;
        activeKind = null;
        subframeButtonVisible = false;
        subframeListOpen = false;
        hosts.disconnectHosts();
        return;
      case 'notify:mount':
        hosts.applyNotifyMount(cmd);
        return;
      case 'notify:resize':
        hosts.applyNotifyResize(cmd.height);
        return;
      case 'notify:teardown':
        hosts.teardownNotifyHost();
        return;
      case 'notify:verifyVisible': {
        sendResponse({ ok: hosts.verifyNotifyVisible() });
        return;
      }
      case 'notify:checkSubmittedForm': {
        sendResponse({ stillConnectedVisible: capture.isSubmittedFormStillVisible() });
        return;
      }
      case 'inline:refocusInput': {
        const target = activeInput?.isConnected ? activeInput : lastFocusedInput?.isConnected ? lastFocusedInput : null;
        if (target) {
          try { target.focus({ preventScroll: true }); } catch { /* ignore */ }
        }
        return;
      }
      case 'inline:redirectFocus': {
        if (!activeInput) return;
        const tabbables = findTabbables(document);
        const idx = tabbables.indexOf(activeInput);
        if (idx >= 0) {
          const next = tabbables[cmd.direction === 'next' ? idx + 1 : idx - 1];
          if (next) next.focus();
        }
        return;
      }
      case 'inline:verifyObscured': {
        sendResponse({ ok: hosts.verifyListNotObscured() });
        return;
      }
      case 'inline:requestRefresh': {
        inlineMenuDisabled = false;
        const target = activeInput?.isConnected ? activeInput : activeElement(document);
        if (target instanceof HTMLInputElement && !hosts.isOwned(target)) void reportFocus(target);
        return;
      }
    }
  });

  // ── Check surviving post-submit notification bars & autofocused fields on boot ──
  if (isTopFrame) {
    void trySend({ type: 'notify:checkTab', theme: currentTheme() });
  }
  const checkAutofocus = () => {
    if (activeInput && hosts.isButtonVisible()) return;
    const cur = activeElement(document);
    if (cur instanceof HTMLInputElement && !hosts.isOwned(cur)) {
      void reportFocus(cur);
    }
  };
  checkAutofocus();
  setTimeout(checkAutofocus, AUTOFOCUS_CHECK_MS);
  setTimeout(checkAutofocus, AUTOFOCUS_LATE_MS);
}
