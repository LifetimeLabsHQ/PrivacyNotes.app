/**
 * Anti-clickjacking and overlay integrity defenses for the inline autofill menu.
 *
 * Hardening beyond standard autofill overlays:
 * - Full ancestor opacity / visibility / CSS filter chain check (piercing Shadow DOM).
 * - 350 ms post-show & post-reposition pointer click guard.
 * - 5-point synchronous `elementsFromPoint` obscuration verification before any fill.
 * - Bounded tamper restoration counters that fail closed silently (no `window.alert` DoS).
 * Spec: docs/internal/specs/inline-autofill-menu.md (section 7)
 */
import type { InlineViewport } from './inlineTypes';

/** Milliseconds pointer clicks are ignored after showing or shifting the list > 8 px. */
export const INLINE_CLICK_GUARD_MS = 350;
/** Pixel movement threshold that re-arms the click guard. */
export const INLINE_REPOSITION_GUARD_PX = 8;

const MIN_VISIBLE_OPACITY = 0.99;
const FILTER_OPACITY_RE = /opacity\(\s*([\d.]+)(%?)\s*\)/i;
const FILTER_BLUR_RE = /blur\(\s*([\d.]+)/i;

/** Return true if a CSS `filter` string dims or blurs an element (clickjacking risk). */
export function hasDimmingFilter(filter: string | null | undefined): boolean {
  if (!filter || filter === 'none') return false;
  const op = FILTER_OPACITY_RE.exec(filter);
  if (op) {
    const raw = parseFloat(op[1]!);
    const ratio = op[2] === '%' ? raw / 100 : raw;
    if (Number.isFinite(ratio) && ratio < MIN_VISIBLE_OPACITY) return true;
  }
  const blur = FILTER_BLUR_RE.exec(filter);
  if (blur) {
    const px = parseFloat(blur[1]!);
    if (Number.isFinite(px) && px > 0) return true;
  }
  return false;
}

/**
 * Walk EVERY ancestor of `el` up to `document.documentElement` (piercing Shadow
 * DOM via `getRootNode().host`), verifying full opacity, visibility, and filter
 * integrity. When `requirePointerEvents` is true, also rejects `pointer-events: none`.
 */
export function checkAncestorVisibility(el: Element, requirePointerEvents = false): boolean {
  const doc = el.ownerDocument;
  const view = doc?.defaultView;
  if (!doc || !view || !el.isConnected) return false;
  let cur: Element | null = el;
  let depth = 0;
  while (cur && depth < 128) {
    depth++;
    const cs = view.getComputedStyle(cur);
    if (cs.display === 'none' || cs.visibility !== 'visible') return false;
    const opacity = parseFloat(cs.opacity);
    if (Number.isFinite(opacity) && opacity < MIN_VISIBLE_OPACITY) return false;
    if (hasDimmingFilter(cs.filter)) return false;
    if (requirePointerEvents && cs.pointerEvents === 'none') return false;

    if (cur === doc.documentElement) break;
    if (cur.parentElement) {
      cur = cur.parentElement;
    } else {
      const root = cur.getRootNode();
      cur = root instanceof ShadowRoot ? root.host : null;
    }
  }
  return true;
}

/**
 * Synchronous pre-fill obscuration check on the top-frame list host element.
 * Verifies connection, `:popover-open`, ancestor integrity, viewport containment,
 * and 5-point `elementsFromPoint` dominance (center + 4 inset corners).
 */
export function verifyHostNotObscured(hostEl: Element | null, viewport?: InlineViewport): boolean {
  if (!hostEl || !hostEl.isConnected) return false;
  const doc = hostEl.ownerDocument;
  const view = doc?.defaultView;
  if (!doc || !view) return false;

  // Verify top-layer popover state when the browser supports Popover API.
  if (typeof (hostEl as HTMLElement).showPopover === 'function') {
    try {
      if (!hostEl.matches(':popover-open')) return false;
    } catch {
      return false;
    }
  }

  if (!checkAncestorVisibility(hostEl, true)) return false;

  const rect = hostEl.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return false;

  const vw = viewport?.width ?? view.visualViewport?.width ?? view.innerWidth;
  const vh = viewport?.height ?? view.visualViewport?.height ?? view.innerHeight;
  if (rect.left < -1 || rect.top < -1 || rect.right > vw + 1 || rect.bottom > vh + 1) return false;

  if (typeof doc.elementsFromPoint !== 'function') return true;
  const insetX = Math.min(8, rect.width / 4);
  const insetY = Math.min(8, rect.height / 4);
  const points: [number, number][] = [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left + insetX, rect.top + insetY],
    [rect.right - insetX, rect.top + insetY],
    [rect.left + insetX, rect.bottom - insetY],
    [rect.right - insetX, rect.bottom - insetY],
  ];
  for (const [x, y] of points) {
    const stack = doc.elementsFromPoint(x, y);
    if (!stack.length || stack[0] !== hostEl) return false;
  }
  return true;
}

export function isClickGuardActive(interactiveAfterMs: number, nowMs: number): boolean {
  return nowMs < interactiveAfterMs;
}

const TAMPER_WINDOW_MS = 5_000;
const MAX_TOP_LAYER_RESTORES = 5;
const MAX_STYLE_RESTORES = 10;

/**
 * Bounded tamper guard for `buttonHostEl` / `listHostEl`.
 * If a hostile page repeatedly mutates overlay attributes or steals the top
 * layer, the guard trips `disabled = true` so the script tears down silently
 * for this document until reload (zero `window.alert` DoS surface).
 */
export class TamperGuard {
  private topLayerHits: number[] = [];
  private styleHits: number[] = [];
  private _disabled = false;

  get disabled(): boolean {
    return this._disabled;
  }

  recordTopLayerRestore(nowMs = Date.now()): boolean {
    if (this._disabled) return false;
    this.topLayerHits = this.topLayerHits.filter((t) => nowMs - t < TAMPER_WINDOW_MS);
    this.topLayerHits.push(nowMs);
    if (this.topLayerHits.length > MAX_TOP_LAYER_RESTORES) {
      this._disabled = true;
      return false;
    }
    return true;
  }

  recordStyleRestore(nowMs = Date.now()): boolean {
    if (this._disabled) return false;
    this.styleHits = this.styleHits.filter((t) => nowMs - t < TAMPER_WINDOW_MS);
    this.styleHits.push(nowMs);
    if (this.styleHits.length > MAX_STYLE_RESTORES) {
      this._disabled = true;
      return false;
    }
    return true;
  }
}
