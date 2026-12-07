/**
 * Runtime-registered inline autofill content script (`ISOLATED` world, all frames).
 *
 * Zero idle cost: attaches only lightweight capturing event listeners on load
 * and runs zero `MutationObserver`s on the host document. Only when a user
 * focuses a qualifying login, 2FA, or new-password input does it classify the
 * field (using the same `rules.ts` engine as click-to-fill) and ask the
 * background to position the top-frame closed-ShadowRoot + `popover="manual"`
 * overlay iframes.
 * Spec: docs/internal/specs/inline-autofill-menu.md (sections 2, 3, 5, 6 and 7)
 */
import { browser } from 'wxt/browser';
import {
  activeElement,
  isVisible,
  restoreNativeAutocomplete,
  suppressNativeAutocomplete,
} from '../src/fill/read';
import { classifyFocusedField, type InlineFieldKind } from '../src/fill/rules';
import {
  accumulateSubframeRect,
  computeButtonRect,
  isClippedByAncestors,
  measureSiteIconShift,
  toRect,
  unionRect,
} from '../src/inlinePos';
import { checkAncestorVisibility, TamperGuard, verifyHostNotObscured } from '../src/inlineSecurity';
import {
  MAX_SUB_FRAME_DEPTH,
  type InlineFieldMessage,
  type InlineFieldRole,
  type InlineHostCommand,
  type InlineRect,
  type InlineTheme,
  type InlineViewport,
  type NotifyFieldMessage,
  type NotifyHostCommand,
} from '../src/inlineTypes';
import { isOurOrigin } from '../src/passkeyWire';
import { extractCapturedCredentials, extractStageUsername, recordTrustedInputValue } from '../src/saveCapture';

const SCROLL_SETTLE_MS = 100;
const AUTOFOCUS_CHECK_MS = 150;
const AUTOFOCUS_LATE_MS = 500;
const REMOUNT_GRACE_MS = 250;
const CLICK_COALESCE_MS = 150;
const SUBMIT_ACTION_RE =
  /^\s*(log\s*in|sign\s*in|sign\s*up|register|create|continue|next|submit|save|confirm|update|change|reset|set\s+password|get\s+started|join|finish|done|anmelden|einloggen|registrieren|weiter|speichern|ändern|aktualisieren|bestätigen|connexion|se\s+connecter|inscrire|enregistrer|continuer|iniciar\s+sesi[oó]n|registrarse|guardar|actualizar|acceder|continuar)\b/i;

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

function currentTheme(): InlineTheme {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function currentViewport(): InlineViewport {
  return {
    width: Math.round(window.visualViewport?.width ?? window.innerWidth),
    height: Math.round(window.visualViewport?.height ?? window.innerHeight),
  };
}

function trySend<T = unknown>(msg: InlineFieldMessage | NotifyFieldMessage): Promise<T | undefined> {
  try {
    if (!browser.runtime?.id) return Promise.resolve(undefined);
    return browser.runtime.sendMessage(msg).catch(() => undefined) as Promise<T | undefined>;
  } catch {
    return Promise.resolve(undefined);
  }
}

/** Generate a randomized valid custom element tag on Chromium (plain `div` on Firefox). */
function makeOverlayHostTag(): string {
  if (import.meta.env.FIREFOX || typeof customElements === 'undefined') return 'div';
  try {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    const p1 = Array.from(bytes.slice(0, 4), (b) => letters[b % 26]).join('');
    const p2 = Array.from(bytes.slice(4, 8), (b) => letters[b % 26]).join('');
    const tag = `pn-${p1}-${p2}`;
    if (!customElements.get(tag)) {
      customElements.define(tag, class extends HTMLElement {});
    }
    return tag;
  } catch {
    return 'div';
  }
}

function findModalContainer(el: Element | null): Element {
  const modal = el?.closest?.('dialog:modal, [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]');
  if (modal && modal.isConnected) return modal;
  return document.body ?? document.documentElement;
}

function rectToCss(rect: InlineRect, isList = false): string {
  const shadow = isList
    ? 'border-radius:10px!important;box-shadow:0 10px 28px rgba(15,23,42,0.16),0 2px 6px rgba(15,23,42,0.08)!important;'
    : 'border-radius:6px!important;box-shadow:none!important;';
  return `position:fixed!important;inset:auto!important;left:${rect.left}px!important;top:${rect.top}px!important;width:${rect.width}px!important;height:${rect.height}px!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;overflow:hidden!important;z-index:2147483647!important;${shadow}`;
}

function findTabbables(root: Document): HTMLElement[] {
  const selector = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}

function boot(): void {
  const isTopFrame = window === window.top;
  const ownedElements = new WeakSet<Element>();
  const isOwned = (el: Element): boolean => ownedElements.has(el);
  const tamperGuard = new TamperGuard();
  const notifyTamperGuard = new TamperGuard();

  let activeInput: HTMLInputElement | null = null;
  let lastFocusedInput: HTMLInputElement | null = null;
  let activeKind: InlineFieldKind = null;
  let suppressedInput: HTMLInputElement | null = null;
  let hoveredInput: HTMLInputElement | null = null;
  let inlineMenuDisabled = false;
  let listOpen = false;
  let buttonVisible = false;
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;
  let overlayTag: string | null = null;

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

  // Post-submit capture & decoupled notification bar state.
  let lastTypedUsername = '';
  let lastCapturedPasswordEl: HTMLInputElement | null = null;
  let lastPasswordEditedAt = 0;
  let submittedRecently = false;
  let coalesceTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingCoalesced: (() => void) | null = null;
  const seenPasswordInputs = new WeakSet<HTMLInputElement>();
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
      const container = findModalContainer(activeInput);
      if (existing.parentElement !== container) {
        container.appendChild(existing);
      }
      return existing;
    }

    const container = findModalContainer(activeInput);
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
      inlineMenuDisabled = false;
      if (activeInput?.isConnected) suppressFor(activeInput);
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
      clearSuppressed();
    } else if (!cmd.showButton) {
      clearSuppressed();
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

  function computeInputGeometry(input: HTMLInputElement, kind: NonNullable<InlineFieldKind>): {
    rect: InlineRect;
    buttonRect: InlineRect | null;
    rtl: boolean;
  } | null {
    if (!input.isConnected || !checkAncestorVisibility(input)) return null;
    const cs = getComputedStyle(input);
    const rtl = cs.direction === 'rtl';

    let rect: InlineRect;
    let isSplitTotp = false;
    let lastBoxWidth: number | undefined;
    if (kind.kind === 'totp' && kind.fields.length > 1) {
      const rects = kind.fields.map((f) => toRect(f.getBoundingClientRect()));
      const combined = unionRect(rects);
      if (!combined) return null;
      rect = combined;
      isSplitTotp = true;
      lastBoxWidth = rects[rects.length - 1]?.width;
    } else {
      rect = toRect(input.getBoundingClientRect());
    }

    if (rect.width < 20 || rect.height < 12) return null;
    if (isClippedByAncestors(input, rect)) return null;

    const borderEnd = parseFloat(rtl ? cs.borderLeftWidth : cs.borderRightWidth) || 0;
    const padStart = parseFloat(rtl ? cs.paddingRight : cs.paddingLeft) || 0;
    const padEnd = parseFloat(rtl ? cs.paddingLeft : cs.paddingRight) || 0;
    const passwordWithValue = input.type === 'password' && input.value.length > 0;

    let btn = computeButtonRect(rect, {
      rtl,
      borderEnd,
      padStart,
      padEnd,
      passwordWithValue,
      isSplitTotp,
      lastBoxWidth,
    });

    if (btn && !isSplitTotp) {
      const hitShiftPx = measureSiteIconShift(document, input, btn, rtl, isOwned);
      if (hitShiftPx > 0) {
        btn = computeButtonRect(rect, {
          rtl,
          borderEnd,
          padStart,
          padEnd,
          passwordWithValue,
          hitShiftPx,
        });
      }
    }

    return { rect, buttonRect: btn, rtl };
  }

  function relaySubframeOffset(nonce: string, rect: InlineRect, buttonRect: InlineRect | null, rtl: boolean): void {
    window.parent.postMessage(
      { pnOffset: true, nonce, depth: 0, rect, buttonRect, rtl },
      '*',
    );
  }

  async function reportFocus(input: HTMLInputElement): Promise<void> {
    if (tamperGuard.disabled) return;
    if (isOwned(input)) return;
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

    const geom = computeInputGeometry(input, kind);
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
    if (!activeInput || !activeKind || tamperGuard.disabled) return;
    const geom = computeInputGeometry(activeInput, activeKind);
    if (!geom) {
      void trySend({ type: 'inline:closeList' });
      if (isTopFrame) disconnectHosts();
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
    const data = event.data as {
      pnOffset?: boolean;
      nonce?: unknown;
      depth?: unknown;
      rect?: InlineRect;
      buttonRect?: InlineRect | null;
      rtl?: boolean;
    } | null;
    if (!data || data.pnOffset !== true || typeof data.nonce !== 'string') return;
    if (typeof data.depth !== 'number' || data.depth >= MAX_SUB_FRAME_DEPTH) return;
    if (!data.rect) return;

    // Identify child <iframe> strictly by Window object identity (never URL string).
    const frames = document.querySelectorAll('iframe');
    let childFrame: HTMLIFrameElement | null = null;
    for (const f of frames) {
      if (f.contentWindow === event.source) {
        childFrame = f;
        break;
      }
    }
    if (!childFrame) return;

    const fr = toRect(childFrame.getBoundingClientRect());
    const cs = getComputedStyle(childFrame);
    const bl = parseFloat(cs.borderLeftWidth) || 0;
    const pl = parseFloat(cs.paddingLeft) || 0;
    const bt = parseFloat(cs.borderTopWidth) || 0;
    const pt = parseFloat(cs.paddingTop) || 0;
    const br = parseFloat(cs.borderRightWidth) || 0;
    const pr = parseFloat(cs.paddingRight) || 0;
    const bb = parseFloat(cs.borderBottomWidth) || 0;
    const pb = parseFloat(cs.paddingBottom) || 0;

    const nextRect = accumulateSubframeRect(data.rect, fr, bl, pl, bt, pt, br, pr, bb, pb);
    if (!nextRect) return;
    const nextBtn = data.buttonRect
      ? accumulateSubframeRect(data.buttonRect, fr, bl, pl, bt, pt, br, pr, bb, pb)
      : null;

    if (isTopFrame) {
      void trySend({
        type: 'inline:subframeRect',
        nonce: data.nonce,
        rect: nextRect,
        buttonRect: nextBtn,
        viewport: currentViewport(),
        rtl: Boolean(data.rtl),
      });
    } else {
      window.parent.postMessage(
        {
          pnOffset: true,
          nonce: data.nonce,
          depth: data.depth + 1,
          rect: nextRect,
          buttonRect: nextBtn,
          rtl: Boolean(data.rtl),
        },
        '*',
      );
    }
  });

  // ── Lightweight capturing event listeners (zero MutationObserver idle) ──
  document.addEventListener(
    'focusin',
    (e) => {
      const target = activeElement(document) ?? (e.target instanceof Element ? e.target : null);
      if (target && isOwned(target)) return;
      if (target instanceof HTMLInputElement) {
        void reportFocus(target);
      } else if (activeInput) {
        activeInput = null;
        activeKind = null;
        void trySend({ type: 'inline:blur' });
      }
    },
    true,
  );

  document.addEventListener(
    'focusout',
    () => {
      if (!activeInput) return;
      // Delay slightly so `document.activeElement` reflects where focus moved.
      setTimeout(() => {
        const next = activeElement(document);
        if (next && (next === activeInput || isOwned(next))) return;
        void trySend({ type: 'inline:blur' });
      }, 0);
    },
    true,
  );

  document.addEventListener(
    'pointerover',
    (e) => {
      if (inlineMenuDisabled || tamperGuard.disabled) return;
      const target = e.target;
      if (!(target instanceof HTMLInputElement) || target === hoveredInput || isOwned(target)) return;
      if (hoveredInput && hoveredInput !== activeInput) {
        restoreNativeAutocomplete(hoveredInput);
      }
      hoveredInput = target;
      if (target === activeInput) return;
      const kind = classifyFocusedField(document, target);
      if (kind && !(kind.kind === 'username' && kind.candidateEmailOnly)) {
        suppressNativeAutocomplete(target);
      }
    },
    true,
  );

  document.addEventListener(
    'pointerout',
    (e) => {
      if (!hoveredInput || e.target !== hoveredInput) return;
      if (hoveredInput !== activeInput && hoveredInput !== suppressedInput) {
        restoreNativeAutocomplete(hoveredInput);
      }
      hoveredInput = null;
    },
    true,
  );

  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!e.isTrusted) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target && isOwned(target)) return;
      if (target instanceof HTMLInputElement) {
        if (!inlineMenuDisabled && !tamperGuard.disabled) {
          const kind = classifyFocusedField(document, target);
          if (kind && !(kind.kind === 'username' && kind.candidateEmailOnly)) {
            suppressFor(target);
          }
        }
        if (activeInput && target === activeInput && buttonVisible) {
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
      if (listOpen) {
        void trySend({ type: 'inline:closeList' });
      }
    },
    true,
  );

  function isSubmitControl(el: Element | null): HTMLElement | null {
    const btn = el?.closest?.('button, input[type="submit"], input[type="image"], [role="button"]');
    if (!(btn instanceof HTMLElement) || isOwned(btn)) return null;
    if (btn instanceof HTMLInputElement && (btn.type === 'submit' || btn.type === 'image')) return btn;
    if (btn instanceof HTMLButtonElement) {
      const t = btn.getAttribute('type')?.toLowerCase();
      if (t === 'submit' || (!t && btn.closest('form'))) return btn;
      if (t === 'reset') return null;
    }
    const label = `${btn.textContent ?? ''} ${btn.getAttribute('aria-label') ?? ''}`.trim();
    const ctrlVisible =
      btn instanceof HTMLInputElement
        ? isVisible(btn).visible
        : btn.getBoundingClientRect().width > 0 &&
          btn.getBoundingClientRect().height > 0 &&
          getComputedStyle(btn).visibility !== 'hidden';
    if (label && SUBMIT_ACTION_RE.test(label) && ctrlVisible) return btn;
    return null;
  }

  function flushCaptureNow(trigger: 'submit' | 'click' | 'keydown' | 'pagehide', opts?: { form?: HTMLFormElement | null; submitControl?: Element | null }): void {
    const res = extractCapturedCredentials(document, {
      ...opts,
      lastTypedUsername,
      trigger,
    });
    if (res) {
      lastCapturedPasswordEl = res.primaryPasswordEl;
      submittedRecently = true;
      if (coalesceTimer) {
        clearTimeout(coalesceTimer);
        coalesceTimer = undefined;
      }
      pendingCoalesced = null;
      void trySend({ type: 'notify:capture', ...res.captured, theme: currentTheme() });
      return;
    }
    const stagedUser = extractStageUsername(document, opts ?? {});
    if (stagedUser) {
      lastTypedUsername = stagedUser;
      void trySend({ type: 'notify:stageUsername', username: stagedUser });
    }
  }

  function scheduleCaptureSnapshot(trigger: 'click' | 'keydown', opts: { form?: HTMLFormElement | null; submitControl?: Element | null }): void {
    // Read DOM values synchronously BEFORE React/Vue can unmount the form on click/key!
    const res = extractCapturedCredentials(document, {
      ...opts,
      lastTypedUsername,
      trigger,
    });
    const stagedUser = res ? null : extractStageUsername(document, opts);
    if (!res && !stagedUser) return;
    if (res) lastCapturedPasswordEl = res.primaryPasswordEl;
    if (stagedUser) lastTypedUsername = stagedUser;
    if (coalesceTimer) clearTimeout(coalesceTimer);
    const theme = currentTheme();
    const dispatch = () => {
      coalesceTimer = undefined;
      pendingCoalesced = null;
      if (res) {
        submittedRecently = true;
        void trySend({ type: 'notify:capture', ...res.captured, theme });
      } else if (stagedUser) {
        void trySend({ type: 'notify:stageUsername', username: stagedUser });
      }
    };
    pendingCoalesced = dispatch;
    coalesceTimer = setTimeout(dispatch, CLICK_COALESCE_MS);
  }

  document.addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted) return;
      if (e.key === 'Enter' && e.target instanceof HTMLInputElement && !isOwned(e.target)) {
        const form = e.target.form;
        if (e.target.type === 'password' || lastCapturedPasswordEl) {
          scheduleCaptureSnapshot('keydown', { form });
        } else if (e.target.type === 'text' || e.target.type === 'email') {
          scheduleCaptureSnapshot('keydown', { form });
        }
      } else if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof Element) {
        const ctrl = isSubmitControl(e.target);
        if (ctrl) scheduleCaptureSnapshot('keydown', { submitControl: ctrl });
      }
      if (!activeInput) return;
      if (!listOpen && !buttonVisible && isTopFrame) return;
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
    },
    true,
  );

  document.addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || !(e.target instanceof Element)) return;
      const ctrl = isSubmitControl(e.target);
      if (ctrl) scheduleCaptureSnapshot('click', { submitControl: ctrl });
    },
    true,
  );

  document.addEventListener(
    'submit',
    (e) => {
      const form = e.target instanceof HTMLFormElement ? e.target : null;
      flushCaptureNow('submit', { form });
    },
    true,
  );

  const trackTrustedEdit = (e: Event) => {
    if (!e.isTrusted || !(e.target instanceof HTMLInputElement) || isOwned(e.target)) return;
    const input = e.target;
    recordTrustedInputValue(input);
    if (input.type === 'password' || seenPasswordInputs.has(input)) {
      seenPasswordInputs.add(input);
      lastCapturedPasswordEl = input;
      lastPasswordEditedAt = Date.now();
      submittedRecently = false;
      return;
    }
    if (input.type === 'email' || input.type === 'text') {
      const kind = classifyFocusedField(document, input);
      if (kind?.kind === 'currentPassword' || kind?.kind === 'newPassword') {
        seenPasswordInputs.add(input);
        lastCapturedPasswordEl = input;
        lastPasswordEditedAt = Date.now();
        submittedRecently = false;
        return;
      }
      if (kind?.kind === 'username') {
        const v = input.value.trim();
        if (v) lastTypedUsername = v;
      }
    }
  };
  document.addEventListener('input', trackTrustedEdit, true);
  document.addEventListener('change', trackTrustedEdit, true);

  document.addEventListener(
    'input',
    (e) => {
      if (!activeInput || !activeKind) return;
      const target = e.target;
      if (target === activeInput && activeKind.kind === 'username') {
        void trySend({ type: 'inline:filter', query: e.isTrusted ? activeInput.value : '' });
      } else if (target === activeInput && activeKind.kind === 'newPassword' && activeInput.value.length > 0) {
        void trySend({ type: 'inline:closeList' });
      } else if (activeKind.kind === 'newPassword' && target === activeKind.usernameEl && activeKind.usernameEl) {
        void trySend({ type: 'inline:typedUsername', username: activeKind.usernameEl.value });
      }
    },
    true,
  );

  const onViewportChange = () => {
    if (isTopFrame && notifyHostEl) {
      applyNotifyResize(notifyHeight);
    }
    if (!activeInput) return;
    if (listOpen && isTopFrame && listHostEl) {
      try { listHostEl.hidePopover?.(); } catch { /* ignore */ }
      restoringStyle = true;
      listExpectedStyle = 'display:none!important;';
      listHostEl.setAttribute('style', listExpectedStyle);
      restoringStyle = false;
    }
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
    if (activeInput || buttonHostEl || listHostEl) {
      activeInput = null;
      activeKind = null;
      disconnectHosts();
      void trySend({ type: 'inline:teardownSelf' });
    }
  };
  const recheckFocusedInput = () => {
    if (document.hidden || tamperGuard.disabled) return;
    const cur = activeElement(document);
    if (cur instanceof HTMLInputElement && !isOwned(cur) && (!buttonVisible || activeInput !== cur)) {
      void reportFocus(cur);
    }
  };
  window.addEventListener('pagehide', () => {
    if (pendingCoalesced) {
      if (coalesceTimer) clearTimeout(coalesceTimer);
      pendingCoalesced();
    } else if (!submittedRecently && lastCapturedPasswordEl && Date.now() - lastPasswordEditedAt < 30_000) {
      flushCaptureNow('pagehide', { form: lastCapturedPasswordEl.form });
    }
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
        applyHostMount(cmd);
        return;
      case 'inline:hideList':
        if (listHostEl) {
          try { listHostEl.hidePopover?.(); } catch { /* ignore */ }
          restoringStyle = true;
          listExpectedStyle = 'display:none!important;';
          listHostEl.setAttribute('style', listExpectedStyle);
          restoringStyle = false;
        }
        listOpen = false;
        return;
      case 'inline:teardown':
        clearSuppressed();
        activeInput = null;
        activeKind = null;
        disconnectHosts();
        return;
      case 'notify:mount':
        applyNotifyMount(cmd);
        return;
      case 'notify:resize':
        applyNotifyResize(cmd.height);
        return;
      case 'notify:teardown':
        teardownNotifyHost();
        return;
      case 'notify:verifyVisible': {
        const ok = isTopFrame && verifyHostNotObscured(notifyHostEl, currentViewport());
        sendResponse({ ok });
        return;
      }
      case 'notify:checkSubmittedForm': {
        const stillConnectedVisible = Boolean(
          lastCapturedPasswordEl && lastCapturedPasswordEl.isConnected && isVisible(lastCapturedPasswordEl).visible,
        );
        sendResponse({ stillConnectedVisible });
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
        const ok = isTopFrame && verifyHostNotObscured(listHostEl, currentViewport());
        sendResponse({ ok });
        return;
      }
      case 'inline:requestRefresh': {
        inlineMenuDisabled = false;
        const target = activeInput?.isConnected ? activeInput : activeElement(document);
        if (target instanceof HTMLInputElement && !isOwned(target)) void reportFocus(target);
        return;
      }
    }
  });

  // ── Check surviving post-submit notification bars & autofocused fields on boot ──
  if (isTopFrame) {
    void trySend({ type: 'notify:checkTab', theme: currentTheme() });
  }
  const checkAutofocus = () => {
    if (activeInput && buttonVisible) return;
    const cur = activeElement(document);
    if (cur instanceof HTMLInputElement && !isOwned(cur)) {
      void reportFocus(cur);
    }
  };
  checkAutofocus();
  setTimeout(checkAutofocus, AUTOFOCUS_CHECK_MS);
  setTimeout(checkAutofocus, AUTOFOCUS_LATE_MS);
}
