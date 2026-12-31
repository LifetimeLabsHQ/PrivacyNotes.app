/**
 * Frame-0 closed-shadow top-layer host for Extension Ninja (`/palette-mount.js`).
 * Fixed 440 px height prevents the page from inferring match count.
 */
import { browser } from 'wxt/browser';
import { isSignupEmail } from '../src/fill/engine';
import { activeElement, rememberInlineTarget } from '../src/fill/read';
import { classifyFocusedField } from '../src/fill/rules';
import { currentViewport, OVERLAY_EFFECTS } from '../src/inlineField/dom';
import {
  INLINE_CLICK_GUARD_MS,
  supportsTrackVisibility,
  TamperGuard,
  verifyHostNotObscured,
} from '../src/inlineSecurity';
import { mountOverlay, type OverlayHost } from '../src/overlayHost';
import { isSharedOwned } from '../src/ownedHosts';
import type { PaletteField, PaletteOpened } from '../src/palette/types';

/** Fixed host height in CSS pixels so the host page never infers match count. */
const HEIGHT = 440;

const box = (height: number): string =>
  `all:initial!important;position:fixed!important;inset-block:12vh auto!important;inset-inline:0!important;margin-block:0!important;margin-inline:auto!important;width:min(560px,calc(100vw - 32px))!important;height:min(${height}px,76vh)!important;padding:0!important;border:0!important;background:transparent!important;overflow:visible!important;z-index:2147483647!important;color-scheme:normal!important;${OVERLAY_EFFECTS}`;

const CSS = `
:host { all: initial; }
:host::backdrop, :host::before, :host::after { all: initial !important; display: none !important; pointer-events: none !important; background: transparent !important; }
iframe { all: initial !important; display: block !important; width: 100% !important; height: 100% !important; border: 0 !important; border-radius: 14px !important; background: transparent !important; box-shadow: 0 22px 54px rgba(15, 23, 42, 0.32), 0 4px 12px rgba(15, 23, 42, 0.14) !important; color-scheme: normal !important; }
`;

interface PaletteMount {
  toggle(nonce: string, invocationId: string): PaletteOpened;
}

function fieldOf(el: HTMLInputElement | null): PaletteField {
  if (!el) return null;
  if (classifyFocusedField(document, el)?.kind === 'newPassword') return 'newPassword';
  if (isSignupEmail(document, el)) return 'alias';
  return 'other';
}

export default defineUnlistedScript(() => {
  const g = globalThis as { __pnPalette?: PaletteMount };
  if (g.__pnPalette) return;

  let overlay: OverlayHost | null = null;
  let frameEl: HTMLIFrameElement | null = null;
  let invocation = '';
  let snapshot: {
    el: HTMLInputElement;
    form: HTMLFormElement | null;
    parent: Element | null;
    value: string;
    type: string;
    url: string;
    trackTarget: boolean;
  } | null = null;
  let observer: MutationObserver | null = null;
  let guard = new TamperGuard();
  let expectedStyle = '';
  let restoringStyle = false;
  let promotedAt = 0;
  let hoverPromoted = false;
  let guardUntil = 0;
  let guardSeq = 0;

  const onOutside = (e: Event) => {
    if (!e.isTrusted || !overlay || e.composedPath().includes(overlay.host)) return;
    dismiss(false);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isTrusted && e.key === 'Escape' && overlay) dismiss(true);
  };
  const onLeave = () => dismiss(false);
  const onToggle = () => {
    if (restoringStyle || !overlay || overlay.host.matches(':popover-open')) return;
    if (!guard.recordTopLayerRestore()) return void dismiss(false);
    restoringStyle = true;
    try {
      overlay.host.showPopover?.();
      promotedAt = Date.now();
    } catch {
      dismiss(false);
    } finally {
      restoringStyle = false;
    }
  };

  // Browsers without IntersectionObserver v2 (Firefox) cannot observe closed-shadow
  // pointer-events:none covers, so re-promote the host on trusted pointer entry
  // and guard pointer clicks across INLINE_CLICK_GUARD_MS.
  function repromoteForHover(): void {
    if (supportsTrackVisibility() || !overlay || hoverPromoted) return;
    const now = Date.now();
    if (now - promotedAt < 50) return;
    hoverPromoted = true;
    promotedAt = now;
    guardUntil = now + INLINE_CLICK_GUARD_MS;
    const seq = ++guardSeq;
    restoringStyle = true;
    try {
      overlay.host.hidePopover?.();
      overlay.host.showPopover?.();
    } catch {
      // ignore
    } finally {
      restoringStyle = false;
    }
    frameEl?.style.setProperty('pointer-events', 'none', 'important');
    AbortSignal.timeout(INLINE_CLICK_GUARD_MS).addEventListener(
      'abort',
      () => {
        if (guardSeq === seq) frameEl?.style.removeProperty('pointer-events');
      },
      { once: true },
    );
  }

  function dismiss(restore: boolean): { restored: boolean; targetId: string } {
    const open = overlay;
    overlay = null;
    frameEl = null;
    invocation = '';
    promotedAt = 0;
    hoverPromoted = false;
    guardUntil = 0;
    guardSeq++;
    observer?.disconnect();
    observer = null;
    document.removeEventListener('pointerdown', onOutside, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pagehide', onLeave, true);
    if (open) {
      open.host.removeEventListener('toggle', onToggle);
      open.remove();
    }
    const saved = snapshot;
    snapshot = null;
    if (!restore || !saved?.el.isConnected) return { restored: false, targetId: '' };
    const { el } = saved;
    el.focus({ preventScroll: true });
    const focused = activeElement(document) === el;
    // Re-register the focused target AFTER el.focus() (which synchronously runs
    // inline-field's focusin listener), verifying the original snapshot still holds.
    const unchanged =
      focused &&
      saved.trackTarget &&
      el.isConnected &&
      el.form === saved.form &&
      el.parentElement === saved.parent &&
      el.value === saved.value &&
      el.type === saved.type &&
      document.URL === saved.url;
    const targetId = unchanged ? rememberInlineTarget(el, () => activeElement(document) === el) : '';
    return { restored: focused, targetId };
  }

  function watch(host: HTMLElement): void {
    expectedStyle = host.getAttribute('style') ?? '';
    observer = new MutationObserver((records) => {
      if (restoringStyle || !overlay || guard.disabled) return;
      for (const rec of records) {
        if (rec.attributeName === 'popover' || rec.attributeName === 'hidden') {
          if (!guard.recordTopLayerRestore()) return void dismiss(false);
          restoringStyle = true;
          host.setAttribute('popover', 'manual');
          host.removeAttribute('hidden');
          try {
            host.hidePopover?.();
            host.showPopover?.();
          } catch {
            // ignore
          } finally {
            restoringStyle = false;
          }
        } else if (rec.attributeName === 'style' || rec.attributeName === 'class') {
          if (host.getAttribute('style') !== expectedStyle || host.hasAttribute('class')) {
            if (!guard.recordStyleRestore()) return void dismiss(false);
            restoringStyle = true;
            host.setAttribute('style', expectedStyle);
            host.removeAttribute('class');
            restoringStyle = false;
          }
        }
      }
    });
    observer.observe(host, { attributes: true, attributeFilter: ['style', 'popover', 'hidden', 'class'] });
    host.addEventListener('toggle', onToggle);
    host.addEventListener('pointerenter', (e) => {
      if (e.isTrusted) repromoteForHover();
    });
    host.addEventListener('pointerleave', () => {
      if (Date.now() - promotedAt >= 100) hoverPromoted = false;
    });
  }

  function toggle(nonce: string, invocationId: string): PaletteOpened {
    const theme = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    if (overlay || guard.disabled || !/^[0-9a-f]{64}$/.test(nonce)) {
      dismiss(true);
      return { opened: false, field: null, targetId: '', theme };
    }
    const active = activeElement(document);
    const snapped = active instanceof HTMLInputElement ? active : null;
    const field = fieldOf(snapped);
    const trackTarget = (field === 'newPassword' || field === 'alias') && snapped !== null;
    snapshot = snapped
      ? {
          el: snapped,
          form: snapped.form,
          parent: snapped.parentElement,
          value: snapped.value,
          type: snapped.type,
          url: document.URL,
          trackTarget,
        }
      : null;
    const targetId = trackTarget && snapped ? rememberInlineTarget(snapped, () => activeElement(document) === snapped) : '';
    guard = new TamperGuard();
    overlay = mountOverlay(CSS, false, box(HEIGHT));
    invocation = invocationId;
    promotedAt = Date.now();
    hoverPromoted = false;
    guardUntil = 0;
    const frame = document.createElement('iframe');
    frame.src = `${browser.runtime.getURL('/inline-shell.html' as '/')}#palette&nonce=${encodeURIComponent(nonce)}`;
    frame.title = 'PrivacyNotes Ninja';
    frame.setAttribute('credentialless', '');
    frame.setAttribute('allow', "clipboard-write 'none'");
    frameEl = frame;
    overlay.root.append(frame);
    watch(overlay.host);
    document.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pagehide', onLeave, true);
    frame.focus();
    return { opened: true, field, targetId, theme };
  }

  g.__pnPalette = { toggle };

  // Accepts commands only from the background worker (never a tab content script).
  browser.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id || sender.tab) return;
    const msg = raw as { type?: unknown; invocationId?: unknown; restore?: unknown } | null;
    if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('palette:')) return;
    if (msg.type === 'palette:lock') return void dismiss(false);
    const mine = !!overlay && msg.invocationId === invocation;
    if (msg.type === 'palette:verify') {
      const ok = mine && !!overlay && Date.now() >= guardUntil && verifyHostNotObscured(overlay.host, currentViewport(), isSharedOwned);
      return void sendResponse({ ok });
    }
    if (msg.type === 'palette:unmount' || msg.type === 'palette:close') {
      if (!mine) return void sendResponse({ gone: !overlay, restored: false, targetId: '' });
      const { restored, targetId } = dismiss(msg.restore === true);
      sendResponse({ gone: true, restored, targetId });
    }
  });
});
