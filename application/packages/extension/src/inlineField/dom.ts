import { browser } from 'wxt/browser';
import type { InlineFieldKind } from '../fill/rules';
import {
  accumulateSubframeRect,
  computeButtonRect,
  isClippedByAncestors,
  measureSiteIconShift,
  toRect,
  unionRect,
} from '../inlinePos';
import { checkAncestorVisibility } from '../inlineSecurity';
import {
  MAX_SUB_FRAME_DEPTH,
  type InlineFieldMessage,
  type InlineRect,
  type InlineTheme,
  type InlineViewport,
  type NotifyFieldMessage,
} from '../inlineTypes';

export function currentTheme(): InlineTheme {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function currentViewport(): InlineViewport {
  return {
    width: Math.round(window.visualViewport?.width ?? window.innerWidth),
    height: Math.round(window.visualViewport?.height ?? window.innerHeight),
  };
}

export function trySend<T = unknown>(msg: InlineFieldMessage | NotifyFieldMessage): Promise<T | undefined> {
  try {
    if (!browser.runtime?.id) return Promise.resolve(undefined);
    return browser.runtime.sendMessage(msg).catch(() => undefined) as Promise<T | undefined>;
  } catch {
    return Promise.resolve(undefined);
  }
}

/** Generate a randomized valid custom element tag on Chromium (plain `div` on Firefox). */
export function makeOverlayHostTag(): string {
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

/** Unwrap Shadow DOM event retargeting so capturing listeners on `document`
 *  see the actual input/button inside open shadow trees. */
export function eventTarget(e: Event): EventTarget | null {
  try {
    if (typeof e.composedPath === 'function') return e.composedPath()[0] ?? e.target;
  } catch {
    // Wrapped/synthetic Event instances in tests or polyfills may reject composedPath().
  }
  return e.target;
}

export function findModalContainer(el: Element | null): Element {
  const selector = 'dialog:modal, [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';
  let cur: Element | null = el;
  let depth = 0;
  while (cur && depth < 16) {
    depth++;
    const modal = cur.closest?.(selector);
    if (modal && modal.isConnected) return modal;
    const root = cur.getRootNode?.();
    cur = root instanceof ShadowRoot ? root.host : null;
  }
  return document.body ?? document.documentElement;
}

export function rectToCss(rect: InlineRect, isList = false): string {
  const shadow = isList
    ? 'border-radius:10px!important;box-shadow:0 10px 28px rgba(15,23,42,0.16),0 2px 6px rgba(15,23,42,0.08)!important;'
    : 'border-radius:6px!important;box-shadow:none!important;';
  return `position:fixed!important;inset:auto!important;left:${rect.left}px!important;top:${rect.top}px!important;width:${rect.width}px!important;height:${rect.height}px!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;overflow:hidden!important;z-index:2147483647!important;${shadow}`;
}

export function findTabbables(root: Document): HTMLElement[] {
  const selector = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}

export function computeInputGeometry(
  input: HTMLInputElement,
  kind: NonNullable<InlineFieldKind>,
  isOwned: (el: Element) => boolean,
): {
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

export function relaySubframeOffset(
  nonce: string,
  rect: InlineRect,
  buttonRect: InlineRect | null,
  rtl: boolean,
): void {
  window.parent.postMessage(
    { pnOffset: true, nonce, depth: 0, rect, buttonRect, rtl },
    '*',
  );
}

export function handleSubframeOffsetMessage(event: MessageEvent, isTopFrame: boolean): void {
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

  // Identify child <iframe> strictly by Window object identity (never URL string),
  // walking open ShadowRoots as well as light DOM.
  let childFrame: HTMLIFrameElement | null = null;
  const searchRoot = (root: Document | ShadowRoot): void => {
    if (childFrame) return;
    for (const f of root.querySelectorAll('iframe')) {
      if (f.contentWindow === event.source) {
        childFrame = f;
        return;
      }
    }
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) {
        searchRoot(el.shadowRoot);
        if (childFrame) return;
      }
    }
  };
  searchRoot(document);
  if (!childFrame) return;
  const foundFrame: HTMLIFrameElement = childFrame;

  const fr = toRect(foundFrame.getBoundingClientRect());
  const cs = getComputedStyle(foundFrame);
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
}
