/**
 * Anti-clickjacking defenses for the inline autofill menu: an ancestor opacity,
 * visibility and filter check (piercing Shadow DOM), a click guard after show or
 * move, `elementsFromPoint` checks before any fill, bounded tamper counters.
 */
import { documentView, hitStack } from './fill/nativeDom';
import { shadowOf } from './fill/read';
import type { InlineViewport } from './inlineTypes';

/** Milliseconds pointer clicks are ignored after showing or shifting the list > 8 px. */
export const INLINE_CLICK_GUARD_MS = 350;
/** Pixel movement threshold that re-arms the click guard. */
export const INLINE_REPOSITION_GUARD_PX = 8;
/** Minimum delay supported by Chromium IntersectionObserver v2 `trackVisibility`. */
export const VISIBILITY_OBSERVER_DELAY_MS = 100;

/** True when the browser exposes IntersectionObserver v2 compositor visibility (`entry.isVisible`). */
export function supportsTrackVisibility(): boolean {
  return (
    typeof IntersectionObserver === 'function' &&
    typeof IntersectionObserverEntry !== 'undefined' &&
    'isVisible' in IntersectionObserverEntry.prototype
  );
}

export function sandboxParent() {
  let parentOrigin = '';
  let token = '';
  return {
    accept(event: MessageEvent): boolean {
      if (event.source !== window.parent || !/^(chrome|moz)-extension:\/\/[^/]+$/.test(event.origin)) return false;
      if (!token && event.data?.type === 'init' && typeof event.data.token === 'string' && event.data.token) {
        parentOrigin = event.origin;
        token = event.data.token;
      }
      return !!token && event.origin === parentOrigin && event.data?.type !== 'init';
    },
    send(payload: Record<string, unknown>) {
      if (token) window.parent.postMessage({ ...payload, token }, parentOrigin);
    },
  };
}

const MIN_VISIBLE_OPACITY = 0.99;
const COMPOSITING_EFFECTS = ['filter', 'backdrop-filter', 'mask', 'mask-image', '-webkit-mask-image', 'clip-path'];

// Even a nominally neutral filter can combine with other effects on the page.
export function hasDimmingFilter(value: string | null | undefined): boolean {
  return !!value && value !== 'none';
}

/**
 * Walk EVERY ancestor of `el` up to `document.documentElement` (piercing Shadow
 * DOM via `getRootNode().host`), verifying full opacity, visibility, and filter
 * integrity. When `requirePointerEvents` is true, also rejects `pointer-events: none`.
 */
export function checkAncestorVisibility(el: Element, requirePointerEvents = false): boolean {
  const doc = el.ownerDocument;
  const view = documentView(doc);
  if (!doc || !view || !el.isConnected) return false;
  let cur: Element | null = el;
  let depth = 0;
  while (cur && depth < 128) {
    depth++;
    const cs = view.getComputedStyle(cur);
    if (cs.display === 'none' || cs.visibility !== 'visible') return false;
    const opacity = parseFloat(cs.opacity);
    if (Number.isFinite(opacity) && opacity < MIN_VISIBLE_OPACITY) return false;
    if (COMPOSITING_EFFECTS.some((name) => hasDimmingFilter(cs.getPropertyValue(name)))) return false;
    const blend = cs.getPropertyValue('mix-blend-mode');
    if (blend !== '' && blend !== 'normal') return false;
    // Check `pointer-events: none` on the host element itself, not ancestors:
    // modal libraries (Radix/shadcn/Chakra) set `body { pointer-events: none }`
    // while our `:host { pointer-events: auto }` explicitly overrides it.
    if (requirePointerEvents && cur === el && cs.pointerEvents === 'none') return false;

    if (cur === doc.documentElement) return true;
    if (cur.parentElement) {
      cur = cur.parentElement;
    } else {
      const root = cur.getRootNode();
      cur = root instanceof ShadowRoot ? root.host : null;
    }
  }
  return false;
}

const PAINTED_TAGS = new Set([
  'IMG',
  'SVG',
  'CANVAS',
  'VIDEO',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'INPUT',
  'BUTTON',
  'SELECT',
  'TEXTAREA',
  'PROGRESS',
  'METER',
]);
const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_NON_RENDERING_TAGS = new Set([
  'DEFS',
  'CLIPPATH',
  'MASK',
  'LINEARGRADIENT',
  'RADIALGRADIENT',
  'STOP',
  'PATTERN',
  'MARKER',
  'FILTER',
  'SYMBOL',
  'TITLE',
  'DESC',
  'METADATA',
  'STYLE',
  'SCRIPT',
]);
const SVG_UNCONDITIONAL_TAGS = new Set(['IMAGE', 'FOREIGNOBJECT', 'USE']);
const OBSCURATION_SCAN_CAP = 512;

function rectsOverlap(a: DOMRectReadOnly, b: DOMRectReadOnly): boolean {
  return a.width > 0 && a.height > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function inflateRect(r: DOMRectReadOnly, rx: number, ry: number): DOMRectReadOnly {
  if (rx <= 0 && ry <= 0) return r;
  const left = r.left - rx;
  const top = r.top - ry;
  const right = r.right + rx;
  const bottom = r.bottom + ry;
  return { left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) };
}

function isVisibleColor(value: string | null | undefined): boolean {
  if (!value) return false;
  const v = value.trim().toLowerCase();
  if (!v || v === 'transparent' || v === 'rgba(0, 0, 0, 0)') return false;
  return !/^(?:rgba|hsla)\([^)]*,\s*0(?:\.0+)?\s*\)$/.test(v);
}

function isVisibleSvgPaint(value: string | null | undefined): boolean {
  if (!value) return false;
  const v = value.trim().toLowerCase();
  if (!v || v === 'none' || v === 'transparent') return false;
  if (v.startsWith('url(')) return true;
  return isVisibleColor(v);
}

function matchesSafe(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

function querySafe(root: Document | ShadowRoot, selector: string): Element[] {
  try {
    return Array.from(root.querySelectorAll(selector));
  } catch {
    return [];
  }
}

/**
 * `::view-transition` paints in a dedicated layer above all top-layer popovers,
 * modals, and fullscreen elements. Browsers without IntersectionObserver v2
 * (Firefox) cannot observe it via `isVisible` or rise above it via `showPopover`.
 */
function hasActiveViewTransition(doc: Document): boolean {
  if ((doc as { activeViewTransition?: unknown }).activeViewTransition) return true;
  const root = doc.documentElement;
  if (root && matchesSafe(root, ':active-view-transition')) return true;
  if (querySafe(doc, ':active-view-transition').length > 0) return true;
  try {
    const anims = typeof doc.getAnimations === 'function' ? doc.getAnimations() : [];
    for (const anim of anims) {
      const pseudo = (anim.effect as { pseudoElement?: string | null } | null)?.pseudoElement;
      if (typeof pseudo === 'string' && pseudo.startsWith('::view-transition')) return true;
    }
  } catch {
    return true;
  }
  return false;
}

function outlineReach(cs: CSSStyleDeclaration): number {
  const style = cs.outlineStyle;
  if (!style || style === 'none') return 0;
  const width = parseFloat(cs.outlineWidth);
  if (!Number.isFinite(width) || width <= 0 || !isVisibleColor(cs.outlineColor)) return 0;
  const offset = parseFloat(cs.outlineOffset);
  return width + (Number.isFinite(offset) && offset > 0 ? offset : 0);
}

function hasShadow(value: string): boolean {
  return Boolean(value) && !/^(?:currentcolor\s+)?none$/i.test(value.trim());
}

const PIXEL_LENGTH = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?$/i;

function inkLength(value: string): number {
  if (!value) return 0;
  return PIXEL_LENGTH.test(value) ? Math.abs(parseFloat(value)) : Infinity;
}

function shadowReach(value: string, allowInset: boolean): [number, number] {
  if (!hasShadow(value)) return [0, 0];
  // Only color functions may be discarded. A length expression can extend the painted area.
  let stripped = value;
  while (stripped.includes('(')) {
    const next = stripped.replace(/\b(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color(?:-mix)?)\([^()]*\)/gi, '');
    if (next === stripped) return [Infinity, Infinity];
    stripped = next;
  }
  let maxX = 0;
  let maxY = 0;
  for (const raw of stripped.split(',')) {
    const layer = raw.trim();
    if (!layer) continue;
    if (allowInset && /\binset\b/i.test(layer)) continue;
    const lengths: number[] = [];
    for (const tok of layer.split(/\s+/)) {
      if (PIXEL_LENGTH.test(tok)) {
        const length = parseFloat(tok);
        if (!Number.isFinite(length)) return [Infinity, Infinity];
        lengths.push(length);
      } else if (/\d/.test(tok)) {
        return [Infinity, Infinity];
      }
    }
    if (lengths.length < 2) return [Infinity, Infinity];
    const ox = Math.abs(lengths[0]!);
    const oy = Math.abs(lengths[1]!);
    const blur = Math.max(0, lengths[2] ?? 0);
    const spread = allowInset ? Math.max(0, lengths[3] ?? 0) : 0;
    maxX = Math.max(maxX, ox + blur + spread);
    maxY = Math.max(maxY, oy + blur + spread);
  }
  return [maxX, maxY];
}

function hasTextInk(node: Node): boolean {
  return node.nodeType === 3 && !/^[ \t\r\n\f]*$/.test(node.nodeValue ?? '');
}

function hasDirectText(el: Element): boolean {
  for (const node of el.childNodes) {
    if (hasTextInk(node)) return true;
  }
  return false;
}

function overflowClips(cs: CSSStyleDeclaration): boolean {
  const margin = cs.overflowClipMargin?.trim();
  const zero = !margin || /^(?:(?:content|padding|border)-box(?:\s+0(?:px)?)?|0(?:px)?)$/i.test(margin);
  return [cs.overflowX, cs.overflowY].every(v => v === 'hidden' || (v === 'clip' && zero));
}

function clipsToRect(cs: CSSStyleDeclaration): boolean {
  return ['block', 'flow-root', 'flex', 'grid', 'inline-block', 'inline-flex', 'inline-grid', 'list-item',
    'table', 'inline-table', 'table-cell', 'table-caption'].includes(cs.display) && overflowClips(cs);
}

function directTextObscures(el: Element, hostRect: DOMRectReadOnly): boolean {
  const range = el.ownerDocument.createRange();
  for (const node of el.childNodes) {
    if (!hasTextInk(node)) continue;
    range.selectNodeContents(node);
    const rects = range.getClientRects?.();
    if (!rects?.length) {
      if (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight) return true;
      continue;
    }
    for (const rect of rects) if (rectsOverlap(rect, hostRect)) return true;
  }
  return false;
}

function columnRuleReach(cs: CSSStyleDeclaration): number {
  const style = cs.columnRuleStyle;
  if (!style || style === 'none' || style === 'hidden' || !isVisibleColor(cs.columnRuleColor)) return 0;
  return cs.columnRuleWidth ? inkLength(cs.columnRuleWidth) / 2 : Infinity;
}

// Hit testing misses ink outside the box even with pointer events enabled (extensionInlineObscuration.test.ts).
function outerInkReach(cs: CSSStyleDeclaration): [number, number] {
  if (hasDimmingFilter(cs.getPropertyValue('filter')) || hasDimmingFilter(cs.getPropertyValue('-webkit-box-reflect')) ||
      (cs.borderImageOutset && cs.borderImageOutset.trim().split(/\s+/).some(v => !/^0(?:px)?$/.test(v)))) {
    return [Infinity, Infinity];
  }
  const edge = outlineReach(cs);
  const [bx, by] = shadowReach(cs.boxShadow, true);
  return [Math.max(edge, bx), Math.max(edge, by)];
}

function contentInkReach(cs: CSSStyleDeclaration, text: boolean, clipped = false): [number, number] {
  const rule = columnRuleReach(cs);
  const [tx, ty] = text ? shadowReach(cs.textShadow, false) : [0, 0];
  const stroke = text ? inkLength(cs.getPropertyValue('-webkit-text-stroke-width')) : 0;
  let decoration = 0;
  if (cs.textDecorationLine && cs.textDecorationLine !== 'none') {
    const thickness = cs.textDecorationThickness;
    if (thickness === 'auto' || thickness === 'from-font') {
      if (text && !clipped) decoration = inkLength(cs.fontSize);
    } else if (thickness?.endsWith('%')) {
      decoration = inkLength(thickness.slice(0, -1)) * inkLength(cs.fontSize) / 100;
    } else {
      decoration = inkLength(thickness);
    }
    if (cs.textUnderlineOffset !== 'auto') decoration += inkLength(cs.textUnderlineOffset);
  }
  const textReach = Math.max(stroke, decoration);
  return [Math.max(rule, tx + textReach), Math.max(rule, ty + textReach)];
}

function inkReach(cs: CSSStyleDeclaration, text: boolean, clipped = false): [number, number] {
  const [ox, oy] = outerInkReach(cs);
  const [cx, cy] = contentInkReach(cs, text, clipped);
  return [Math.max(ox, cx), Math.max(oy, cy)];
}

function bordersPaint(cs: CSSStyleDeclaration): boolean {
  if (hasDimmingFilter(cs.borderImageSource)) return true;
  const borders: [string, string, string][] = [
    [cs.borderTopWidth, cs.borderTopStyle, cs.borderTopColor],
    [cs.borderRightWidth, cs.borderRightStyle, cs.borderRightColor],
    [cs.borderBottomWidth, cs.borderBottomStyle, cs.borderBottomColor],
    [cs.borderLeftWidth, cs.borderLeftStyle, cs.borderLeftColor],
  ];
  for (const [w, style, color] of borders) {
    if (parseFloat(w) > 0 && style !== 'none' && style !== 'hidden' && isVisibleColor(color)) return true;
  }
  return false;
}

function boxPaints(cs: CSSStyleDeclaration): boolean {
  return isVisibleColor(cs.backgroundColor) || hasDimmingFilter(cs.backgroundImage) ||
    hasShadow(cs.boxShadow) || bordersPaint(cs) || columnRuleReach(cs) > 0 || hasDimmingFilter(cs.getPropertyValue('backdrop-filter'));
}

function hasContent(content: string): boolean {
  return Boolean(content) && content !== 'none' && content !== 'normal';
}

function pseudoPaints(el: Element, view: Window, pseudo: '::backdrop' | '::before' | '::after'): boolean {
  try {
    const ps = view.getComputedStyle(el, pseudo);
    if (!ps || ps.display === 'none' || ps.visibility === 'hidden') return false;
    const opacity = parseFloat(ps.opacity);
    if (Number.isFinite(opacity) && opacity <= 0) return false;
    if (pseudo === '::backdrop') {
      return boxPaints(ps) || outlineReach(ps) > 0 || hasDimmingFilter(ps.getPropertyValue('filter')) ||
        hasDimmingFilter(ps.getPropertyValue('-webkit-box-reflect'));
    }
    return hasContent(ps.content);
  } catch {
    return false;
  }
}

// Generated boxes have no DOM rect. Unknown paint bounds must block (extensionInlineObscuration.test.ts).
function pseudoPaintBox(el: Element, rect: DOMRectReadOnly, cs: CSSStyleDeclaration, ps: CSSStyleDeclaration, hasTextContent: boolean) {
  const inFlow = ps.position === 'static';
  if (!inFlow && ps.position !== 'absolute') return null;
  for (const style of [cs, ps]) {
    if ([style.transform, style.translate, style.rotate, style.scale, style.offsetPath, style.perspective,
      style.filter, style.backdropFilter, style.getPropertyValue('filter'), style.getPropertyValue('backdrop-filter'),
      style.getPropertyValue('-webkit-box-reflect'), style.borderImageSource].some(hasDimmingFilter)) return null;
    if (style.zoom && style.zoom !== '1' && style.zoom !== 'normal') return null;
  }
  if (hasDimmingFilter(ps.getPropertyValue('position-area')) ||
      hasDimmingFilter(ps.getPropertyValue('position-try-fallbacks')) || (el.currentCSSZoom && el.currentCSSZoom !== 1)) return null;
  if (inFlow && clipsToRect(cs)) return rect;
  if (hasTextContent) return null;
  if (inFlow) {
    if (el.hasChildNodes() || el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight ||
        [ps.marginLeft, ps.marginTop, ps.marginRight, ps.marginBottom].some(v => v !== '0px') ||
        [ps.left, ps.top, ps.right, ps.bottom].some(v => v !== 'auto' && v !== '0px')) return null;
  }
  if (!matchesSafe(el, ':popover-open') || !['relative', 'absolute', 'fixed', 'sticky'].includes(cs.position) ||
      !['block', 'flow-root'].includes(cs.display) || ps.display !== 'block' ||
      el.scrollLeft || el.scrollTop) return null;
  const px = (value: string) => /^-?(?:\d+\.?\d*|\.\d+)px$/.test(value) ? parseFloat(value) : NaN;
  const x = rect.left + px(cs.borderLeftWidth) + (inFlow ? px(cs.paddingLeft) : px(ps.left) + px(ps.marginLeft));
  const y = rect.top + px(cs.borderTopWidth) + (inFlow ? px(cs.paddingTop) : px(ps.top) + px(ps.marginTop));
  const borderBox = ps.boxSizing === 'border-box';
  const extraX = px(ps.paddingLeft) + px(ps.paddingRight) + px(ps.borderLeftWidth) + px(ps.borderRightWidth);
  const extraY = px(ps.paddingTop) + px(ps.paddingBottom) + px(ps.borderTopWidth) + px(ps.borderBottomWidth);
  const w = borderBox ? Math.max(px(ps.width), extraX) : px(ps.width) + extraX;
  const h = borderBox ? Math.max(px(ps.height), extraY) : px(ps.height) + extraY;
  if (![x, y, w, h, x + w, y + h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  if (inFlow) {
    return x + w + px(cs.paddingRight) + px(cs.borderRightWidth) <= rect.right &&
      y + h + px(cs.paddingBottom) + px(cs.borderBottomWidth) <= rect.bottom ? rect : null;
  }
  // Resolved insets can round differently than the rect. Include the full tolerance in the paint bounds.
  const right = ps.right === 'auto' || Math.abs(x + w + px(ps.marginRight) + px(ps.right) + px(cs.borderRightWidth) - rect.right) <= 1;
  const bottom = ps.bottom === 'auto' || Math.abs(y + h + px(ps.marginBottom) + px(ps.bottom) + px(cs.borderBottomWidth) - rect.bottom) <= 1;
  return right && bottom ? new DOMRect(x - 1, y - 1, w + 2, h + 2) : null;
}

function pseudoObscures(
  el: Element,
  elRect: DOMRectReadOnly,
  cs: CSSStyleDeclaration,
  hostRect: DOMRectReadOnly,
  view: Window,
  pseudo: '::before' | '::after',
  topLayer: boolean,
): boolean {
  try {
    const ps = view.getComputedStyle(el, pseudo);
    if (!ps || ps.display === 'none' || ps.visibility !== 'visible') return false;
    const content = ps.content;
    if (!hasContent(content)) return false;
    const opacity = parseFloat(ps.opacity);
    if (Number.isFinite(opacity) && opacity <= 0) return false;
    const hasTextContent = content !== '""' && content !== "''";
    const [rx, ry] = inkReach(ps, hasTextContent);
    const paintsBox = (topLayer || ps.pointerEvents === 'none') && (hasTextContent || boxPaints(ps));
    if (!paintsBox && !rx && !ry) return false;
    const box = pseudoPaintBox(el, elRect, cs, ps, hasTextContent);
    return !box || rectsOverlap(inflateRect(box, rx, ry), hostRect);
  } catch {
    return true;
  }
}

function markerObscures(el: Element, cs: CSSStyleDeclaration, rect: DOMRectReadOnly, hostRect: DOMRectReadOnly, view: Window): boolean {
  if (cs.display !== 'list-item' && el.tagName !== 'LI') return false;
  if (clipsToRect(cs) && !rectsOverlap(rect, hostRect)) return false;
  try {
    const ps = view.getComputedStyle(el, '::marker');
    if (ps.display === 'none' || ps.visibility === 'hidden' || ps.content === 'none' || parseFloat(ps.opacity) <= 0) return false;
    if (ps.content && ps.content !== 'normal') return (ps.content !== '""' && ps.content !== "''") || boxPaints(ps);
    if (hasDimmingFilter(cs.listStyleImage)) return true;
    if (cs.listStyleType === 'none') return false;
    if (boxPaints(ps)) return true;
    const size = inkLength(ps.fontSize);
    const [rx, ry] = inkReach(ps, true);
    if (!size || (!isVisibleColor(ps.color) && !rx && !ry)) return false;
    // Estimate basic bullets from the marker font. Counter strings and images have no measurable box.
    return !['disc', 'circle', 'square'].includes(cs.listStyleType) ||
      rectsOverlap(inflateRect(rect, size + rx, size + ry), hostRect);
  } catch {
    return true;
  }
}

function svgStrokeReach(cs: CSSStyleDeclaration): number {
  if (!isVisibleSvgPaint(cs.getPropertyValue('stroke'))) return 0;
  const width = cs.getPropertyValue('stroke-width');
  return width ? inkLength(width) : Infinity;
}

function svgInkObscures(
  el: SVGGraphicsElement, cs: CSSStyleDeclaration, rect: DOMRectReadOnly, hostRect: DOMRectReadOnly, view: Window, scaled: boolean,
): boolean {
  if (!['path', 'line', 'polyline', 'polygon', 'rect', 'circle', 'ellipse', 'text', 'tspan', 'textPath', 'use'].includes(el.localName)) return false;
  // An SVG viewport can clip its geometry even when its CSS display is inline.
  const svg = el.ownerSVGElement;
  if (svg && overflowClips(view.getComputedStyle(svg)) && !rectsOverlap(svg.getBoundingClientRect(), hostRect)) return false;
  if (el.localName === 'use' || [cs.markerStart, cs.markerMid, cs.markerEnd].some(hasDimmingFilter)) return true;
  const stroke = svgStrokeReach(cs);
  if (!stroke) return false;
  const matrix = el.getScreenCTM?.();
  const scale = matrix ? Math.max(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d))
    : scaled || el.closest('svg[viewBox], [transform]') ? Infinity : 1;
  const miter = cs.strokeLinejoin === 'miter' ? inkLength(cs.strokeMiterlimit) : 1;
  const reach = stroke * scale * miter;
  return !Number.isFinite(reach) || rectsOverlap(inflateRect(rect, reach, reach), hostRect);
}

function svgElementPaints(el: Element, cs: CSSStyleDeclaration): boolean {
  const tag = el.tagName.toUpperCase();
  if (SVG_NON_RENDERING_TAGS.has(tag)) return false;
  if (SVG_UNCONDITIONAL_TAGS.has(tag)) return true;
  if (isVisibleSvgPaint(cs.getPropertyValue('fill'))) return true;
  return tag === 'SVG' || svgStrokeReach(cs) > 0;
}

function elementPaints(el: Element, cs: CSSStyleDeclaration, view: Window): boolean {
  if (el.namespaceURI === SVG_NS && svgElementPaints(el, cs)) return true;
  if (PAINTED_TAGS.has(el.tagName) || hasContent(cs.content)) return true;
  if (boxPaints(cs) || outlineReach(cs) > 0) return true;
  if (hasDirectText(el)) return true;
  return pseudoPaints(el, view, '::before') || pseudoPaints(el, view, '::after');
}

function elementObscuresHost(
  el: Element, cs: CSSStyleDeclaration, hostRect: DOMRectReadOnly, view: Window, topLayer = false, scaled = false,
): boolean {
  const elRect = el.getBoundingClientRect();
  if (pseudoObscures(el, elRect, cs, hostRect, view, '::before', topLayer) ||
      pseudoObscures(el, elRect, cs, hostRect, view, '::after', topLayer)) {
    return true;
  }
  if (cs.visibility !== 'visible') return false;
  if (markerObscures(el, cs, elRect, hostRect, view)) return true;
  if (el.namespaceURI === SVG_NS && svgInkObscures(el as SVGGraphicsElement, cs, elRect, hostRect, view, scaled)) return true;
  const text = hasDirectText(el);
  const clipped = clipsToRect(cs);
  const overlaps = rectsOverlap(elRect, hostRect);
  const reaches = ([rx, ry]: [number, number], clip: boolean) =>
    (rx > 0 || ry > 0) && !clip && (scaled || rectsOverlap(inflateRect(elRect, rx, ry), hostRect));
  // overflow clips contents, never the element's own outer box-shadow, outline or filter.
  if (reaches(outerInkReach(cs), false) || reaches(contentInkReach(cs, text, clipped), clipped)) return true;
  if (text) {
    if (!clipped && directTextObscures(el, hostRect)) return true;
    for (const pseudo of ['::first-letter', '::first-line']) {
      const ps = view.getComputedStyle(el, pseudo);
      if (reaches(inkReach(ps, true, clipped), clipped) || (overlaps && boxPaints(ps))) return true;
    }
  }
  // A top-layer box can paint between hit-test columns (extensionInlineObscuration.test.ts).
  return (topLayer || cs.pointerEvents === 'none') && overlaps && elementPaints(el, cs, view);
}

function isAncestorOrSelf(candidate: Element, target: Element): boolean {
  let cur: Element | null = target;
  let depth = 0;
  while (cur && depth < 128) {
    if (cur === candidate) return true;
    depth++;
    if (cur.parentElement) {
      cur = cur.parentElement;
    } else {
      const root = cur.getRootNode();
      cur = root instanceof ShadowRoot ? root.host : null;
    }
  }
  return false;
}

function collectTopLayerElements(doc: Document): Element[] | null {
  const found = new Set<Element>();
  const addFrom = (root: Document | ShadowRoot) => {
    for (const sel of [':popover-open', ':modal', ':fullscreen', 'select:open']) {
      for (const el of querySafe(root, sel)) found.add(el);
    }
  };
  addFrom(doc);
  if (doc.fullscreenElement) found.add(doc.fullscreenElement);
  // Count roots, not page elements. A long page may precede the first
  // shadow host. Extensions can also see closed roots on supported browsers.
  const queue: (Document | ShadowRoot)[] = [doc];
  for (const root of queue) {
    for (const el of root.querySelectorAll('*')) {
      const shadow = shadowOf(el);
      if (!shadow) continue;
      if (queue.length > OBSCURATION_SCAN_CAP) return null;
      addFrom(shadow);
      queue.push(shadow);
    }
  }
  return Array.from(found);
}

function topLayerSubtreeObscures(
  root: Element,
  hostEl: Element,
  hostRect: DOMRectReadOnly,
  doc: Document,
  view: Window,
  isOwned?: (el: Element) => boolean,
): boolean {
  if (root === hostEl || isOwned?.(root) || isAncestorOrSelf(root, hostEl)) return false;
  const rcs = view.getComputedStyle(root);
  if (rcs.display === 'none') return false;
  if (matchesSafe(root, ':modal') || matchesSafe(root, ':fullscreen') || root === doc.fullscreenElement) {
    if (rcs.visibility !== 'hidden') return true;
  }
  if (pseudoPaints(root, view, '::backdrop')) return true;

  const stack = [{ el: root, scaled: false }];
  let visited = 0;
  while (stack.length > 0) {
    const { el, scaled: ancestorScaled } = stack.pop()!;
    if (el === hostEl || isOwned?.(el) || isAncestorOrSelf(el, hostEl)) continue;
    visited++;
    if (visited > OBSCURATION_SCAN_CAP) return true;
    const cs = view.getComputedStyle(el);
    if (cs.display === 'none' || parseFloat(cs.opacity) <= 0) continue;
    const scaled = ancestorScaled || hasDimmingFilter(cs.transform) || hasDimmingFilter(cs.scale) ||
      (el.currentCSSZoom ?? 1) !== 1 || (!!cs.zoom && cs.zoom !== '1' && cs.zoom !== 'normal');
    if (elementObscuresHost(el, cs, hostRect, view, true, scaled)) return true;
    for (let i = el.children.length - 1; i >= 0; i--) {
      stack.push({ el: el.children[i]!, scaled });
    }
    const shadow = shadowOf(el);
    if (shadow) {
      for (let i = shadow.children.length - 1; i >= 0; i--) {
        stack.push({ el: shadow.children[i]!, scaled });
      }
    }
  }
  return false;
}

function hasObscuringOverlay(
  hostEl: Element,
  hostRect: DOMRectReadOnly,
  doc: Document,
  view: Window,
  usesPopover: boolean,
  isOwned?: (el: Element) => boolean,
): boolean {
  if (usesPopover) {
    const layers = collectTopLayerElements(doc);
    if (!layers) return true;
    for (const el of layers) {
      if (topLayerSubtreeObscures(el, hostEl, hostRect, doc, view, isOwned)) return true;
    }
    return false;
  }

  // Without popovers, positioned elements and later siblings can paint above the host.
  const root = doc.body ?? doc.documentElement;
  if (!root) return false;
  const stack: Element[] = [root];
  let visited = 0;
  while (stack.length > 0) {
    const el = stack.pop()!;
    if (el === hostEl || isOwned?.(el)) continue;
    const cs = view.getComputedStyle(el);
    if (cs.display === 'none' || parseFloat(cs.opacity) <= 0) continue;
    if (!isAncestorOrSelf(el, hostEl)) {
      if (cs.pointerEvents === 'none' && ++visited > OBSCURATION_SCAN_CAP) return true;
      const pos = cs.position;
      const positioned = pos === 'fixed' || pos === 'absolute' || pos === 'sticky' || (pos === 'relative' && cs.zIndex !== '' && cs.zIndex !== 'auto');
      const following = Boolean(hostEl.compareDocumentPosition(el) & 4);
      if ((positioned || following) && elementObscuresHost(el, cs, hostRect, view)) return true;
    }
    for (let i = el.children.length - 1; i >= 0; i--) {
      stack.push(el.children[i]!);
    }
    const shadow = shadowOf(el);
    if (shadow) {
      for (let i = shadow.children.length - 1; i >= 0; i--) {
        stack.push(shadow.children[i]!);
      }
    }
  }
  return false;
}

/**
 * Synchronous pre-fill obscuration check on the top-frame list host element:
 * connection, `:popover-open`, active view transitions, ancestors, viewport,
 * `elementsFromPoint` dominance, and paint that hit testing misses.
 */
export function verifyHostNotObscured(
  hostEl: Element | null,
  viewport?: InlineViewport,
  isOwned?: (el: Element) => boolean,
): boolean {
  if (!hostEl || !hostEl.isConnected) return false;
  const doc = hostEl.ownerDocument;
  const view = documentView(doc);
  if (!doc || !view) return false;
  if (hasActiveViewTransition(doc)) return false;

  // Verify top-layer popover state when the browser supports Popover API.
  const usesPopover = typeof (hostEl as HTMLElement).showPopover === 'function';
  if (usesPopover) {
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

  const insetX = Math.min(8, rect.width / 4);
  const insetY = Math.min(8, rect.height / 4);
  const points: [number, number][] = [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left + insetX, rect.top + insetY],
    [rect.right - insetX, rect.top + insetY],
    [rect.left + insetX, rect.bottom - insetY],
    [rect.right - insetX, rect.bottom - insetY],
  ];
  // A single menu row fits between the corners and center.
  for (let y = rect.top + insetY + 20; y < rect.bottom - insetY; y += 20) {
    points.push([rect.left + insetX, y], [rect.left + rect.width / 2, y], [rect.right - insetX, y]);
  }
  for (const [x, y] of points) {
    const stack = hitStack(doc, x, y);
    if (stack?.[0] !== hostEl) return false;
  }
  if (hasObscuringOverlay(hostEl, rect, doc, view, usesPopover, isOwned)) return false;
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
    return this.record(this.topLayerHits, MAX_TOP_LAYER_RESTORES, nowMs);
  }

  recordStyleRestore(nowMs = Date.now()): boolean {
    return this.record(this.styleHits, MAX_STYLE_RESTORES, nowMs);
  }

  private record(hits: number[], max: number, nowMs: number): boolean {
    if (this._disabled) return false;
    hits.splice(0, hits.length, ...hits.filter((t) => nowMs - t < TAMPER_WINDOW_MS), nowMs);
    if (hits.length > max) this._disabled = true;
    return !this._disabled;
  }
}
