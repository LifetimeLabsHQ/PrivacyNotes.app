/**
 * Pure positioning math for the in-field icon and the isolated autofill dropdown:
 * LTR/RTL, avoiding site-owned icons (show-password eye, clear button), split-TOTP box
 * union, flip-above, ancestor overflow clipping, and sub-frame rects without `webNavigation`.
 */
import { documentView, hitStack } from './fill/nativeDom';
import type { InlineRect, InlineViewport } from './inlineTypes';

const MIN_ICON_SIZE = 18;
const MAX_ICON_SIZE = 28;
const MIN_TEXT_ROOM = 40;
const SPLIT_BOX_OUTSIDE_THRESHOLD = 52;
const LIST_MIN_WIDTH = 280;
const LIST_MAX_WIDTH = 420;
const LIST_MAX_HEIGHT = 260;
const LIST_MIN_SPACE = 64;
const LIST_GAP = 4;
const VIEWPORT_MARGIN = 8;

// Coordinates from toRect are rounded independently to a tenth of a pixel.
export function validGeometry({ rect, buttonRect, viewport }: {
  rect: InlineRect; buttonRect: InlineRect | null; viewport: InlineViewport;
}): boolean {
  if (!viewport || !Number.isFinite(viewport.width) || !Number.isFinite(viewport.height) || viewport.width <= 0 || viewport.height <= 0) return false;
  const consistent = (r: InlineRect) => !!r && [r.left, r.top, r.right, r.bottom, r.width, r.height].every(Number.isFinite) &&
    r.width > 0 && r.height > 0 && r.left < r.right && r.top < r.bottom &&
    Math.abs(r.right - r.left - r.width) < 0.2 && Math.abs(r.bottom - r.top - r.height) < 0.2;
  const visible = (r: InlineRect) => r.left < viewport.width && r.top < viewport.height && r.right > 0 && r.bottom > 0;
  if (!consistent(rect) || !visible(rect)) return false;
  if (buttonRect === null) return true;
  if (!consistent(buttonRect)) return false;
  // A wide field can keep its list visible while the icon scrolls out of view.
  return visible(buttonRect) || (buttonRect.left >= rect.left && buttonRect.right <= rect.right &&
    buttonRect.top >= rect.top && buttonRect.bottom <= rect.bottom);
}

export function toRect(r: Pick<DOMRectReadOnly, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>): InlineRect {
  return {
    left: Math.round(r.left * 10) / 10,
    top: Math.round(r.top * 10) / 10,
    right: Math.round(r.right * 10) / 10,
    bottom: Math.round(r.bottom * 10) / 10,
    width: Math.round(r.width * 10) / 10,
    height: Math.round(r.height * 10) / 10,
  };
}

/** Combine bounding rects of a split-box TOTP row into one anchor rect. */
export function unionRect(rects: readonly InlineRect[]): InlineRect | null {
  if (!rects.length) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const r of rects) {
    if (r.left < left) left = r.left;
    if (r.top < top) top = r.top;
    if (r.right > right) right = r.right;
    if (r.bottom > bottom) bottom = r.bottom;
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

export interface ButtonPlaceOptions {
  rtl: boolean;
  borderEnd: number;
  padStart: number;
  padEnd: number;
  /** True when the input is a password field with a non-empty value (Edge native eye). */
  passwordWithValue?: boolean;
  /** True when placing for a multi-box split TOTP row. */
  isSplitTotp?: boolean;
  /** Width of the last box in a split TOTP row. */
  lastBoxWidth?: number;
  /** Optional width of an overlaying sibling icon detected via `elementsFromPoint`. */
  hitShiftPx?: number;
}

/**
 * Compute the fixed viewport rect of the in-field PrivacyNotes icon button.
 * Returns `null` when the input is too narrow to hold the icon without blocking typing.
 */
export function computeButtonRect(rect: InlineRect, opts: ButtonPlaceOptions): InlineRect | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const size = Math.min(MAX_ICON_SIZE, Math.max(MIN_ICON_SIZE, Math.round(rect.height - 10)));
  const top = Math.round(rect.top + (rect.height - size) / 2);

  // Split TOTP rows with narrow individual boxes: anchor cleanly right outside
  // the inline-end edge of the last digit box so no digit is obscured.
  if (opts.isSplitTotp && (opts.lastBoxWidth ?? rect.width) < SPLIT_BOX_OUTSIDE_THRESHOLD) {
    const left = opts.rtl ? Math.round(rect.left - size - 6) : Math.round(rect.right + 6);
    return { left, top, right: left + size, bottom: top + size, width: size, height: size };
  }

  const baseInset = Math.max(6, Math.round(opts.borderEnd + 6));
  let inset = baseInset;

  // Step A: padding asymmetry (e.g. Payoneer's show-password eye button reserves right padding).
  if (opts.padEnd > opts.padStart + 12) {
    inset = Math.max(inset, Math.min(Math.round(opts.padEnd - 4), Math.round(rect.width * 0.45)));
  }

  // Step B: real hit-test shift for absolutely-positioned icons that do not add padding.
  if (opts.hitShiftPx && opts.hitShiftPx > 0) {
    inset = Math.min(Math.round(rect.width * 0.45), inset + Math.round(opts.hitShiftPx));
  }

  // Step C: small breathing room for browser-native password reveal eye when filled.
  if (opts.passwordWithValue && opts.padEnd <= opts.padStart + 12 && !opts.hitShiftPx) {
    inset = Math.max(inset, baseInset + 4);
  }

  // Minimum unobstructed text space guard.
  const remaining = rect.width - inset - size - Math.max(6, opts.padStart);
  if (remaining < MIN_TEXT_ROOM && !opts.isSplitTotp) return null;

  const left = opts.rtl ? Math.round(rect.left + inset) : Math.round(rect.right - inset - size);
  return { left, top, right: left + size, bottom: top + size, width: size, height: size };
}

/**
 * Probe `elementsFromPoint` at the candidate button center to detect an
 * overlaying site-owned icon (show-password eye, clear button, validation badge)
 * that sits inside the input box without increasing its `padding-right`.
 */
export function measureSiteIconShift(
  doc: Document,
  input: HTMLInputElement,
  initialBtn: InlineRect,
  rtl: boolean,
  ownedCheck?: (el: Element) => boolean,
): number {
  let shift = 0;
  const maxShift = Math.round(input.getBoundingClientRect().width * 0.45);
  for (let pass = 0; pass < 2; pass++) {
    const cx = rtl ? initialBtn.left + shift + initialBtn.width / 2 : initialBtn.right - shift - initialBtn.width / 2;
    const cy = initialBtn.top + initialBtn.height / 2;
    const hits = hitStack(doc, cx, cy);
    if (!hits) return 0;
    const blocker = hits.find((hit) => {
      if (hit === input) return false;
      if (ownedCheck?.(hit)) return false;
      const tag = hit.tagName.toLowerCase();
      if (tag === 'html' || tag === 'body' || tag === 'form') return false;
      // Only treat interactive / icon overlays smaller than half the input width as site icons.
      const hr = hit.getBoundingClientRect();
      if (hr.width <= 0 || hr.height <= 0) return false;
      if (hr.width > input.getBoundingClientRect().width * 0.45) return false;
      return tag === 'button' || tag === 'svg' || tag === 'path' || hit.getAttribute('role') === 'button' || Boolean(hit.closest('button, [role="button"]'));
    });
    if (!blocker) break;
    const target = blocker.closest('button, [role="button"]') ?? blocker;
    const br = target.getBoundingClientRect();
    const step = Math.round(br.width + 6);
    if (step <= 0 || shift + step > maxShift) break;
    shift += step;
  }
  return shift;
}

export interface ListPlacement {
  rect: InlineRect;
  maxHeight: number;
  placedAbove: boolean;
}

/**
 * Compute dropdown list coordinates and maxHeight, flipping above the input
 * when viewport space below is tight. Returns `null` when neither side fits.
 */
export function computeListRect(
  anchor: InlineRect,
  desiredHeight: number,
  viewport: InlineViewport,
  rtl: boolean,
): ListPlacement | null {
  const vw = Math.max(0, viewport.width);
  const vh = Math.max(0, viewport.height);
  if (vw < 120 || vh < 120) return null;

  const width = Math.min(Math.max(Math.round(anchor.width), LIST_MIN_WIDTH), LIST_MAX_WIDTH, Math.max(120, vw - VIEWPORT_MARGIN * 2));
  const rawLeft = rtl ? anchor.right - width : anchor.left;
  const left = Math.round(Math.max(VIEWPORT_MARGIN, Math.min(rawLeft, vw - width - VIEWPORT_MARGIN)));

  const spaceBelow = Math.floor(vh - (anchor.bottom + LIST_GAP) - VIEWPORT_MARGIN);
  const spaceAbove = Math.floor(anchor.top - LIST_GAP - VIEWPORT_MARGIN);
  if (spaceBelow < LIST_MIN_SPACE && spaceAbove < LIST_MIN_SPACE) return null;

  const clampedDesired = Math.max(LIST_MIN_SPACE, Math.min(Math.ceil(desiredHeight), LIST_MAX_HEIGHT));
  const preferBelow = spaceBelow >= Math.min(clampedDesired, 140) || spaceBelow >= spaceAbove;

  if (preferBelow) {
    const maxHeight = Math.min(LIST_MAX_HEIGHT, spaceBelow);
    const height = Math.min(clampedDesired, maxHeight);
    const top = Math.round(anchor.bottom + LIST_GAP);
    return {
      rect: { left, top, right: left + width, bottom: top + height, width, height },
      maxHeight,
      placedAbove: false,
    };
  }

  const maxHeight = Math.min(LIST_MAX_HEIGHT, spaceAbove);
  const height = Math.min(clampedDesired, maxHeight);
  const top = Math.round(Math.max(VIEWPORT_MARGIN, anchor.top - LIST_GAP - height));
  return {
    rect: { left, top, right: left + width, bottom: top + height, width, height },
    maxHeight,
    placedAbove: true,
  };
}

/**
 * Translate a child frame's rect into its parent frame's viewport coordinates,
 * clipping against the child `<iframe>`'s visible content box.
 * Returns `null` if the input is completely scrolled/clipped outside the iframe.
 */
export function accumulateSubframeRect(
  childRect: InlineRect,
  iframeRect: InlineRect,
  borderLeft: number,
  paddingLeft: number,
  borderTop: number,
  paddingTop: number,
  borderRight = 0,
  paddingRight = 0,
  borderBottom = 0,
  paddingBottom = 0,
): InlineRect | null {
  const ox = iframeRect.left + borderLeft + paddingLeft;
  const oy = iframeRect.top + borderTop + paddingTop;
  const left = childRect.left + ox;
  const top = childRect.top + oy;
  const right = childRect.right + ox;
  const bottom = childRect.bottom + oy;

  const clipLeft = ox;
  const clipTop = oy;
  const clipRight = iframeRect.right - borderRight - paddingRight;
  const clipBottom = iframeRect.bottom - borderBottom - paddingBottom;

  const visLeft = Math.max(left, clipLeft);
  const visTop = Math.max(top, clipTop);
  const visRight = Math.min(right, clipRight);
  const visBottom = Math.min(bottom, clipBottom);
  if (visRight - visLeft < 16 || visBottom - visTop < 10) return null;

  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/** True when an input is scrolled out of view inside an overflow clipping ancestor. */
export function isClippedByAncestors(el: Element, rect: InlineRect): boolean {
  const view = documentView(el.ownerDocument);
  if (!view) return false;
  let cur: Element | null = el;
  while (cur) {
    let parent: Element | null = cur.parentElement;
    if (!parent) {
      const root = cur.getRootNode();
      parent = root instanceof ShadowRoot ? root.host : null;
    }
    cur = parent;
    if (!cur || cur === el.ownerDocument.documentElement || cur === el.ownerDocument.body) break;
    const cs = view.getComputedStyle(cur);
    const ox = cs.overflowX;
    const oy = cs.overflowY;
    if (ox === 'hidden' || ox === 'auto' || ox === 'scroll' || ox === 'clip' || oy === 'hidden' || oy === 'auto' || oy === 'scroll' || oy === 'clip') {
      const cr = cur.getBoundingClientRect();
      const visW = Math.min(rect.right, cr.right) - Math.max(rect.left, cr.left);
      const visH = Math.min(rect.bottom, cr.bottom) - Math.max(rect.top, cr.top);
      if (visW < 16 || visH < 10) return true;
    }
  }
  return false;
}
