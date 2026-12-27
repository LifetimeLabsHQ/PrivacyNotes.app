/**
 * Runtime-registered inline autofill content script (`ISOLATED` world, all
 * frames). Zero idle cost: capturing listeners only, no `MutationObserver` while idle.
 * On focus of a login, 2FA or password input it asks the background for the overlay.
 */
import { browser } from 'wxt/browser';
import { activeElement, readPage, rememberInlineTarget, restoreNativeAutocomplete, suppressNativeAutocomplete } from '../src/fill/read';
import { classifyCardField } from '../src/fill/cardRules';
import { classifyIdentityField } from '../src/fill/identityRules';
import { customFieldLabel, isSignupEmail } from '../src/fill/engine';
import { analyze, classifyFocusedField, type InlineFieldKind } from '../src/fill/rules';
import type { InlineFieldMessage, InlineFieldRole, InlineHostCommand, NotifyHostCommand } from '../src/inlineTypes';
import { isOurOrigin } from '../src/passkeyWire';
import { createFormCaptureController } from '../src/inlineField/capture';
import {
  computeInputGeometry, currentTheme, currentViewport, eventTarget, findTabbables, trySend,
} from '../src/inlineField/dom';
import { createOverlayHosts } from '../src/inlineField/overlayHosts';

const SCROLL_SETTLE_MS = 100;
const AUTOFOCUS_CHECK_MS = 150;
const AUTOFOCUS_LATE_MS = 500;
const AUTOFOCUS_SLOW_MS = 1200;
const REVEAL_RETRY_MS = [150, 450, 900, 1500] as const;
const USER_FOCUS_WINDOW_MS = 500;
const RETRY_INPUT_TYPES = new Set(['text', 'email', 'tel', 'number', 'url', 'password']);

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
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
    (globalThis as Record<string, unknown>)[GUARD_KEY] = true;
    boot();
  },
});

type DetectedInlineKind = NonNullable<InlineFieldKind> | { kind: 'card' | 'identity' | 'alias' } | { kind: 'custom'; label: string };

function classifyInlineTarget(doc: Document, input: HTMLInputElement): DetectedInlineKind | null {
  const login = classifyFocusedField(doc, input);
  if (login) return login;
  if (classifyCardField(doc, input)) return { kind: 'card' };
  if (classifyIdentityField(doc, input)) return { kind: 'identity' };
  if (isSignupEmail(doc, input)) return { kind: 'alias' };
  const label = customFieldLabel(doc, input);
  return label ? { kind: 'custom', label } : null;
}

function boot(): void {
  const isTopFrame = window === window.top;

  let activeInput: HTMLInputElement | null = null;
  let lastFocusedInput: HTMLInputElement | null = null;
  let activeKind: DetectedInlineKind | null = null;
  let activeSubframeEl: HTMLIFrameElement | null = null;
  let suppressedInput: HTMLInputElement | null = null;
  let hoveredInput: HTMLInputElement | null = null;
  let inlineMenuDisabled = false;
  let subframeButtonVisible = false;
  let subframeListOpen = false;
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;
  let lastTrustedPointerDown: { at: number; target: Element | null } | null = null;
  let lastTrustedTabAt = 0;
  let targetMutationObserver: MutationObserver | null = null;
  let targetResizeObserver: ResizeObserver | null = null;
  let focusRetryCleanup: (() => void) | null = null;

  function clearFocusRetry(): void {
    focusRetryCleanup?.();
    focusRetryCleanup = null;
  }

  function stopWatchingTarget(): void {
    targetMutationObserver?.disconnect();
    targetMutationObserver = null;
    targetResizeObserver?.disconnect();
    targetResizeObserver = null;
  }

  function resetActiveOverlay(): void {
    clearFocusRetry();
    stopWatchingTarget();
    clearSuppressed();
    activeInput = null;
    activeKind = null;
    activeSubframeEl = null;
    subframeButtonVisible = false;
    subframeListOpen = false;
  }

  function teardownActiveOverlay(): void {
    resetActiveOverlay();
    if (isTopFrame) hosts.disconnectHosts();
    void trySend({ type: 'inline:teardownSelf' });
  }

  function scheduleReposition(): void {
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrollTimer = undefined;
      void reportReposition();
    }, SCROLL_SETTLE_MS);
  }

  function watchActiveTarget(el: Element): void {
    stopWatchingTarget();
    const check = () => {
      if (!el.isConnected) {
        teardownActiveOverlay();
        return;
      }
      if (el === activeInput && activeKind) {
        const cur = activeElement(document);
        if (cur instanceof HTMLInputElement && cur !== activeInput && !hosts.isOwned(cur)) {
          void reportFocus(cur);
          return;
        }
        if (!computeInputGeometry(activeInput, activeKind, hosts.isOwned)) {
          teardownActiveOverlay();
        } else {
          scheduleReposition();
        }
      } else if (el === activeSubframeEl) {
        const r = el.getBoundingClientRect();
        if (r.width < 20 || r.height < 12) teardownActiveOverlay();
      }
    };
    const root = el.getRootNode();
    const observeRoot = root instanceof ShadowRoot ? root : (document.body ?? document.documentElement);
    if (observeRoot && typeof MutationObserver === 'function') {
      targetMutationObserver = new MutationObserver(() => {
        if (!el.isConnected) {
          teardownActiveOverlay();
          return;
        }
        if (el === activeInput) {
          const cur = activeElement(document);
          if (cur instanceof HTMLInputElement && cur !== activeInput && !hosts.isOwned(cur)) {
            void reportFocus(cur);
          }
        }
      });
      targetMutationObserver.observe(observeRoot, { childList: true, subtree: true });
    }
    if (typeof ResizeObserver === 'function') {
      let initialized = false;
      targetResizeObserver = new ResizeObserver(() => {
        if (!initialized) {
          initialized = true;
          return;
        }
        check();
      });
      targetResizeObserver.observe(el);
    }
  }

  function scheduleFocusRetry(input: HTMLInputElement): void {
    clearFocusRetry();
    if (!input.isConnected || input.disabled || input.readOnly || input.dataset?.pnIgnore === '1') return;
    if (!RETRY_INPUT_TYPES.has((input.type || 'text').toLowerCase())) return;
    if (input.closest('[role~="search"]')) return;
    if (activeElement(document) !== input) return;

    const retry = () => {
      if (!input.isConnected || activeElement(document) !== input) {
        clearFocusRetry();
        return;
      }
      const kind = classifyInlineTarget(document, input);
      if (!kind) return;
      const geom = computeInputGeometry(input, kind, hosts.isOwned);
      if (!geom) return;
      clearFocusRetry();
      void reportFocus(input);
    };
    const timers = REVEAL_RETRY_MS.map((ms, idx) =>
      setTimeout(() => {
        retry();
        if (idx === REVEAL_RETRY_MS.length - 1) clearFocusRetry();
      }, ms),
    );
    document.addEventListener('transitionend', retry, true);
    document.addEventListener('animationend', retry, true);
    focusRetryCleanup = () => {
      for (const timer of timers) clearTimeout(timer);
      document.removeEventListener('transitionend', retry, true);
      document.removeEventListener('animationend', retry, true);
    };
  }

  function snapshot(input: HTMLInputElement, sibling?: HTMLInputElement) {
    return rememberInlineTarget(input, () => {
      const active = activeElement(document);
      return activeInput === input && (active === input || !!active && hosts.isOwned(active));
    }, sibling);
  }

  function isUserCausedFocus(input: HTMLInputElement): boolean {
    const now = Date.now();
    if (now - lastTrustedTabAt <= USER_FOCUS_WINDOW_MS) return true;
    if (lastTrustedPointerDown && now - lastTrustedPointerDown.at <= USER_FOCUS_WINDOW_MS) {
      const t = lastTrustedPointerDown.target;
      if (t === input) return true;
      const label = t?.closest?.('label') as HTMLLabelElement | null;
      if (label && (label.control === input || label.contains(input))) return true;
    }
    return false;
  }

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
  const isButtonVisible = () => isTopFrame ? hosts.isButtonVisible() : subframeButtonVisible;

  // Moving between controls in the same shadow tree can hide focusin from
  // the document. Follow the focused branch only, including nested roots.
  const watchedRoots = new WeakSet<ShadowRoot>();
  const handledFocus = new WeakSet<Event>();
  function followFocus(el: Element): void {
    let root = el.getRootNode();
    while (root instanceof ShadowRoot && !watchedRoots.has(root)) {
      watchedRoots.add(root);
      root.addEventListener('focusin', onFocus, true);
      root = root.host.getRootNode();
    }
  }

  async function reportFocus(input: HTMLInputElement): Promise<void> {
    if (hosts.isTamperDisabled()) return;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
    if (hosts.isOwned(input)) return;
    clearFocusRetry();
    followFocus(input);
    const kind = classifyInlineTarget(document, input);
    if (!kind) {
      clearSuppressed();
      if (activeInput) {
        stopWatchingTarget();
        activeInput = null;
        activeKind = null;
        void trySend({ type: 'inline:blur' });
      }
      scheduleFocusRetry(input);
      return;
    }

    const geom = computeInputGeometry(input, kind, hosts.isOwned);
    if (!geom) {
      scheduleFocusRetry(input);
      return;
    }

    activeInput = input;
    lastFocusedInput = input;
    activeKind = kind;
    activeSubframeEl = null;
    watchActiveTarget(input);
    const quietCandidate =
      (kind.kind === 'username' && kind.candidateEmailOnly) ||
      kind.kind === 'alias' ||
      kind.kind === 'custom' ||
      kind.kind === 'card' ||
      kind.kind === 'identity';
    if (!quietCandidate) {
      suppressFor(input);
    }

    const fieldKind: InlineFieldRole = kind.kind === 'username' || kind.kind === 'currentPassword' ? 'login' : kind.kind;

    const plan = fieldKind === 'login' || fieldKind === 'custom' ? analyze(readPage(document), input) : undefined;
    const typedUsername =
      kind.kind === 'newPassword'
        ? (kind.usernameEl?.value ?? '')
        : kind.kind === 'username'
          ? input.value
          : plan?.username?.el.value ?? '';

    const focus: InlineFieldMessage = {
      type: 'inline:focus',
      targetId: snapshot(input, kind.kind === 'username' ? plan?.password?.el : plan?.username?.el),
      customLabel: kind.kind === 'custom' ? kind.label : undefined,
      userActivated: isUserCausedFocus(input),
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
    };
    const reply = await trySend<{ ok?: boolean; inlineOff?: boolean; silent?: boolean }>(focus);

    if (reply?.inlineOff) {
      inlineMenuDisabled = true;
      clearSuppressed();
      return;
    }
    if (reply?.ok) {
      inlineMenuDisabled = false;
      if (quietCandidate && !reply.silent && activeInput === input) {
        suppressFor(input);
      }
    }
    if (kind.kind === 'newPassword' && input.value.length > 0) {
      void trySend({ type: 'inline:closeList' });
    }
  }

  async function reportReposition(): Promise<void> {
    if (!activeInput || !activeKind || hosts.isTamperDisabled()) return;
    if (!activeInput.isConnected) {
      teardownActiveOverlay();
      return;
    }
    const geom = computeInputGeometry(activeInput, activeKind, hosts.isOwned);
    if (!geom) {
      void trySend({ type: 'inline:closeList' });
      if (isTopFrame) hosts.disconnectHosts();
      return;
    }
    await trySend<{ ok?: boolean }>({
      type: 'inline:reposition',
      isTopFrame,
      rect: geom.rect,
      buttonRect: geom.buttonRect,
      viewport: currentViewport(),
      rtl: geom.rtl,
    });
  }

  // ── Lightweight capturing event listeners (zero MutationObserver idle) ──
  function onFocus(e: Event): void {
    if (handledFocus.has(e)) return;
    handledFocus.add(e);
    const target = activeElement(document) ?? (e.target instanceof Element ? e.target : null);
    if (target && hosts.isOwned(target)) return;
    if (target instanceof HTMLInputElement) {
      void reportFocus(target);
    } else {
      clearFocusRetry();
      if (target) followFocus(target);
      if (activeInput) {
        stopWatchingTarget();
        clearSuppressed();
        activeInput = null;
        activeKind = null;
        void trySend({ type: 'inline:blur' });
      } else if (isTopFrame && hosts.hasInlineHosts() && target !== activeSubframeEl) {
        teardownActiveOverlay();
      }
    }
  }
  document.addEventListener('focusin', onFocus, true);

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
    lastTrustedPointerDown = { at: Date.now(), target };
    if (target && hosts.isOwned(target)) return;
    if (target instanceof HTMLInputElement) {
      if (!inlineMenuDisabled && !hosts.isTamperDisabled()) {
        const kind = classifyFocusedField(document, target);
        if (kind && !(kind.kind === 'username' && kind.candidateEmailOnly)) {
          suppressFor(target);
        }
      }
      if (activeInput && target === activeInput && isButtonVisible()) {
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
    if (isTopFrame && !activeInput && hosts.hasInlineHosts() && target !== activeSubframeEl) {
      teardownActiveOverlay();
      return;
    }
    if (isTopFrame ? hosts.isListOpen() : subframeListOpen) {
      void trySend({ type: 'inline:closeList' });
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    if (e.key === 'Tab') lastTrustedTabAt = Date.now();
    capture.onKeydown(e);
    if (!activeInput || inlineMenuDisabled) return;
    const listOpen = isTopFrame ? hosts.isListOpen() : subframeListOpen;
    if (!listOpen && !isButtonVisible()) return;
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
    if (target === activeInput && (activeKind.kind === 'alias' || activeKind.kind === 'custom')) {
      void trySend({ type: 'inline:teardownSelf' });
    } else if (target === activeInput && activeKind.kind === 'username') {
      const targetId = e.isTrusted ? snapshot(activeInput, analyze(readPage(document), activeInput).password?.el) : undefined;
      void trySend({ type: 'inline:filter', query: e.isTrusted ? activeInput.value : '', targetId });
    } else if (target === activeInput && activeKind.kind === 'newPassword' && activeInput.value.length > 0) {
      void trySend({ type: 'inline:closeList' });
    } else if (activeKind.kind === 'newPassword' && target === activeKind.usernameEl && activeKind.usernameEl) {
      void trySend({ type: 'inline:typedUsername', username: activeKind.usernameEl.value });
    }
  }, true);

  const onViewportChange = (event: Event) => {
    if (event.type === 'resize' && !event.isTrusted) return;
    hosts.syncNotifyOnViewportChange();
    if (!activeInput) return;
    hosts.hideListForScroll();
    scheduleReposition();
  };

  window.addEventListener('scroll', onViewportChange, { capture: true, passive: true });
  window.addEventListener('resize', onViewportChange, { passive: true });
  window.visualViewport?.addEventListener('resize', onViewportChange, { passive: true });
  window.visualViewport?.addEventListener('scroll', onViewportChange, { passive: true });

  const teardownOnHide = () => {
    clearFocusRetry();
    stopWatchingTarget();
    clearSuppressed();
    if (activeInput || activeSubframeEl || hosts.hasInlineHosts()) {
      activeInput = null;
      activeKind = null;
      activeSubframeEl = null;
      hosts.disconnectHosts();
      void trySend({ type: 'inline:teardownSelf' });
    }
  };
  const recheckFocusedInput = () => {
    if (document.hidden || hosts.isTamperDisabled()) return;
    const cur = activeElement(document);
    if (cur instanceof HTMLInputElement && !hosts.isOwned(cur) && (!isButtonVisible() || activeInput !== cur)) {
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
    const onRouteChange = () => {
      if (!activeInput && hosts.hasInlineHosts()) teardownActiveOverlay();
      void trySend({ type: 'notify:checkTab', theme: currentTheme() });
    };
    window.addEventListener('popstate', onRouteChange);
    window.addEventListener('hashchange', onRouteChange);
  }

  // ── Commands from background worker ──
  browser.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id) return;
    const cmd = raw as InlineHostCommand | NotifyHostCommand | null;
    if (!cmd || typeof cmd !== 'object' || typeof cmd.type !== 'string') return;

    switch (cmd.type) {
      case 'inline:mount':
        hosts.applyHostMount(cmd);
        if (isTopFrame && !activeInput && (cmd.showButton || cmd.showList)) {
          const cur = activeElement(document);
          if (cur instanceof HTMLIFrameElement && cur !== activeSubframeEl) {
            activeSubframeEl = cur;
            watchActiveTarget(cur);
          }
        }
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
        resetActiveOverlay();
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
    if (activeInput && isButtonVisible()) return;
    const cur = activeElement(document);
    if (cur instanceof HTMLInputElement && !hosts.isOwned(cur)) {
      void reportFocus(cur);
    }
  };
  checkAutofocus();
  for (const ms of [AUTOFOCUS_CHECK_MS, AUTOFOCUS_LATE_MS, AUTOFOCUS_SLOW_MS]) {
    setTimeout(checkAutofocus, ms);
  }
}
