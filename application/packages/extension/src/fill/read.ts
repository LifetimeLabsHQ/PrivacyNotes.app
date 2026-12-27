/**
 * What the fill script reads from a page: its input fields in document
 * order, through shadow roots, each with the texts that say what it is for,
 * whether a person can see and reach it, and its form. It never writes.
 */
import { documentView, elementAt } from './nativeDom';
import { EMPTY, prepare, type Prepared } from './text';

const MAX_INPUTS = 300;
const MAX_ROOTS = 6;
const MAX_TEXT = 200;
const MAX_NEAR_TEXT = 80;
const MAX_AFTER_TEXT = 40;
const MIN_WIDTH = 20;
const MIN_HEIGHT = 8;
const MIN_OPACITY = 0.1;
/** What lies on a field may be this many times the field's size and still be its own decoration. */
const DECOR_MAX_AREA = 4;
/** A cover holds the field's box to within this many pixels, and paints at least this alpha. */
const COVER_SLACK = 1;
const COVER_MIN_ALPHA = 0.5;

const FIELD_TYPES = new Set(['text', 'email', 'tel', 'number', 'url', 'password']);
const IDENTITY_INPUT_TYPES = new Set(['text', 'email', 'tel', 'number', 'url', 'date']);
const CARD_INPUT_TYPES = new Set(['text', 'tel', 'number', 'password', 'month']);
const DEV_ATTRS = ['data-testid', 'data-test', 'data-qa', 'data-cy', 'data-name', 'data-field', 'formcontrolname'];
const SHADOW_HOST_TAGS = new Set(['body', 'div', 'span', 'section', 'article', 'aside', 'main', 'header', 'footer', 'nav', 'p', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const ZERO_CLIP = /^(?:inset\(\s*(?:50|100)%|(?:circle|ellipse)\(\s*0(?:px|%)?\b|polygon\(\s*0(?:px|%)?\s+0(?:px|%)?(?:\s*,\s*0(?:px|%)?\s+0(?:px|%)?)*\s*\))/i;
const ZERO_RECT = /^rect\(\s*([\d.-]+)(?:px)?[,\s]+([\d.-]+)(?:px)?[,\s]+([\d.-]+)(?:px)?[,\s]+([\d.-]+)(?:px)?\s*\)$/i;
const AFTER_STOP = new Set(['button', 'a', 'input', 'select', 'textarea', 'form', 'table', 'iframe', 'script', 'style']);
const HEADINGS = 'h1,h2,h3,legend,[role="heading"]';
const BUTTONS = 'button,input[type="submit"],[role="button"]';

const ORIG_AUTO_KEY = '__pnOrigAutocomplete';
/** Unrecognized non-"off" token so Chromium suppresses address/email and
 *  conditional WebAuthn popups while PrivacyNotes's inline menu is active. */
export const SUPPRESSED_AUTOCOMPLETE = 'pn-autofill-off';

function origAutoMap(): WeakMap<Element, string | null> {
  const g = globalThis as Record<string, unknown>;
  let m = g[ORIG_AUTO_KEY] as WeakMap<Element, string | null> | undefined;
  if (!(m instanceof WeakMap)) {
    m = new WeakMap<Element, string | null>();
    g[ORIG_AUTO_KEY] = m;
  }
  return m;
}

/** Read an element's original `autocomplete` value even while temporarily
 *  suppressed by the inline autofill menu (shared across isolated-world scripts). */
export function originalAutocomplete(node: Element): string {
  const m = (globalThis as Record<string, unknown>)[ORIG_AUTO_KEY];
  const current = node.getAttribute('autocomplete');
  if (current === SUPPRESSED_AUTOCOMPLETE && m instanceof WeakMap && m.has(node)) {
    return (m.get(node) as string | null) ?? '';
  }
  return current ?? '';
}

/** Temporarily replace `autocomplete` on a qualifying input so Chrome's native
 *  autofill dropdown does not paint over PrivacyNotes's inline menu. */
export function suppressNativeAutocomplete(input: HTMLInputElement): void {
  const map = origAutoMap();
  const current = input.getAttribute('autocomplete');
  if (current === SUPPRESSED_AUTOCOMPLETE) return;
  // A site can reuse a focused field for a different step without a blur.
  map.set(input, current);
  input.setAttribute('autocomplete', SUPPRESSED_AUTOCOMPLETE);
}

/** Restore the input's original `autocomplete` attribute if still ours. */
export function restoreNativeAutocomplete(input: HTMLInputElement | null): void {
  if (!input) return;
  const map = origAutoMap();
  if (!map.has(input)) return;
  const orig = map.get(input);
  map.delete(input);
  if (input.getAttribute('autocomplete') === SUPPRESSED_AUTOCOMPLETE) {
    if (orig == null) input.removeAttribute('autocomplete');
    else input.setAttribute('autocomplete', orig);
  }
}

/** The standard `autocomplete` tokens: they are read as roles, not as words. */
const KNOWN_AUTO =
  /^(on|off|name|honorific-(prefix|suffix)|(given|additional|family)-name|nickname|username|(new|current)-password|one-time-code|organization(-title)?|street-address|address-(line[123]|level[1234])|country(-name)?|postal-code|cc-.+|transaction-.+|language|bday(-.+)?|sex|url|photo|tel(-.+)?|email|impp|webauthn|shipping|billing|home|work|mobile|fax|pager|section-.+)$/;
/** The tokens for a person, an address or a payment detail. */
const PERSON_AUTO =
  /^(name|honorific-(prefix|suffix)|(given|additional|family)-name|nickname|organization(-title)?|street-address|address-(line[123]|level[1234])|country(-name)?|postal-code|transaction-.+|language|bday(-.+)?|sex|url|photo|impp)$/;

export type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FrameClip {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Field {
  el: HTMLInputElement;
  /** The place in document order, shadow content at its host. */
  index: number;
  kind: 'password' | 'text';
  type: string;
  /** The `autocomplete` tokens, lower case, without `webauthn`. */
  auto: string[];
  /** `webauthn` stood beside the tokens: the field signs in, it does not sign up. */
  webauthn: boolean;
  /** A person, address or payment token: never a username. */
  personAuto: boolean;
  /** What the developer called it: id, name, test ids. */
  dev: Prepared;
  /** id and name only. */
  idName: Prepared;
  /** What a person reads: label, aria-label, placeholder, title. */
  human: Prepared;
  usable: boolean;
  visible: boolean;
  box: Box;
  group: Group;
}

/** A hidden input that can name the account the page is signing in. */
interface HiddenValue {
  idName: Prepared;
  value: string;
}

export interface Group {
  form: HTMLFormElement | null;
  fields: Field[];
  hidden: HiddenValue[];
  /** The form's id, name, aria-label and `action` path; empty for formless fields. */
  formText: Prepared;
  /** The form's CSS class list, tested only against full-word patterns so
   *  CSS-in-JS hash tokens never misfire on short words. */
  formClass: Prepared;
}

export interface Page {
  fields: Field[];
  groups: Group[];
  /** Document title and URL path: fallback sign-in/sign-up hint only on
   *  single-group pages whose own context names neither. */
  pageContext: Prepared;
}

export interface ControlField {
  el: FormControl;
  index: number;
  tag: 'input' | 'select' | 'textarea';
  type: string;
  auto: string[];
  dev: Prepared;
  idName: Prepared;
  human: Prepared;
  /** Raw placeholder attribute from the control or its custom-element host. */
  placeholder: string;
  /** Placeholder text from a <select>'s empty/disabled first option, if any. */
  selectHint: Prepared;
  usable: boolean;
  visible: boolean;
  box: Box;
  group: IdentityGroup;
}

export interface IdentityGroup {
  form: HTMLFormElement | null;
  fields: ControlField[];
  formText: Prepared;
  formClass: Prepared;
}

export interface IdentityPage {
  fields: ControlField[];
  groups: IdentityGroup[];
}

const cut = (text: string | null | undefined, max = MAX_TEXT): string => (text ?? '').trim().slice(0, max);

/** An open root, or a closed one through the door each browser gives an extension. */
export function shadowOf(el: Element): ShadowRoot | null {
  if (el.shadowRoot) return el.shadowRoot;
  if (!el.localName.includes('-') && !SHADOW_HOST_TAGS.has(el.localName)) return null;
  try {
    const dom = (globalThis as { chrome?: { dom?: { openOrClosedShadowRoot?: (e: Element) => ShadowRoot | null } } }).chrome?.dom;
    return dom?.openOrClosedShadowRoot?.(el) ?? (el as { openOrClosedShadowRoot?: ShadowRoot | null }).openOrClosedShadowRoot ?? null;
  } catch {
    return null;
  }
}

export function frameHosts(root: Document | ShadowRoot, depth = 0): HTMLIFrameElement[] {
  const hosts: HTMLIFrameElement[] = [];
  for (const el of root.querySelectorAll('*')) {
    if (el.localName === 'iframe') hosts.push(el as HTMLIFrameElement);
    else if (depth < MAX_ROOTS) {
      const shadow = shadowOf(el);
      if (shadow) hosts.push(...frameHosts(shadow, depth + 1));
    }
  }
  return hosts;
}

function collect(root: Document | ShadowRoot, depth: number, out: HTMLInputElement[]): void {
  const doc = root.ownerDocument ?? (root as Document);
  // 1 is NodeFilter.SHOW_ELEMENT.
  const walker = doc.createTreeWalker(root, 1);
  for (let node = walker.nextNode(); node && out.length < MAX_INPUTS; node = walker.nextNode()) {
    const el = node as Element;
    if (el.localName === 'input') out.push(el as HTMLInputElement);
    else if (depth < MAX_ROOTS) {
      const shadow = shadowOf(el);
      if (shadow) collect(shadow, depth + 1, out);
    }
  }
}

function collectControls(root: Document | ShadowRoot, depth: number, out: FormControl[], inputTypes: ReadonlySet<string>): void {
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root, 1);
  for (let node = walker.nextNode(); node && out.length < MAX_INPUTS; node = walker.nextNode()) {
    const el = node as Element;
    if (el.localName === 'input') {
      if (inputTypes.has((el as HTMLInputElement).type)) out.push(el as HTMLInputElement);
    } else if (el.localName === 'select' || el.localName === 'textarea') {
      out.push(el as HTMLSelectElement | HTMLTextAreaElement);
    } else if (depth < MAX_ROOTS) {
      const shadow = shadowOf(el);
      if (shadow) collectControls(shadow, depth + 1, out, inputTypes);
    }
  }
}

/** The form of a field, also when the form is outside the field's shadow root. */
export function formOf(el: FormControl): HTMLFormElement | null {
  if (el.form) return el.form;
  for (let node: Element | null = el; node; ) {
    const form = node.closest('form');
    if (form) return form;
    node = (node.getRootNode() as ShadowRoot).host ?? null;
  }
  return null;
}

/** Direct previous sibling text inside the same parent. */
function prevSiblingText(el: Element): string {
  for (let s = el.previousSibling; s; s = s.previousSibling) {
    if (s.nodeType === 1) {
      const sib = s as Element;
      if (
        sib.localName === 'input' ||
        sib.localName === 'select' ||
        sib.localName === 'textarea' ||
        sib.querySelector('input,select,textarea')
      ) {
        return '';
      }
    }
    const text = (s.textContent ?? '').trim();
    if (text) return text.slice(-MAX_NEAR_TEXT);
  }
  return '';
}

/** A floating CSS label placed right after the input (`<input placeholder=" "><span>Email</span>`).
 *  Stops at controls, links ("Forgot password?"), buttons ("Show password") and live error regions. */
function textAfter(el: Element): string {
  for (let s = el.nextSibling; s; s = s.nextSibling) {
    if (s.nodeType === 1) {
      const sib = s as Element;
      if (
        AFTER_STOP.has(sib.localName) ||
        sib.getAttribute('role') === 'button' ||
        sib.getAttribute('role') === 'alert' ||
        sib.hasAttribute('aria-live') ||
        sib.querySelector('input,select,textarea,button,a,[role="button"]')
      ) {
        return '';
      }
    }
    const text = (s.textContent ?? '').trim();
    if (text) return text.length <= MAX_AFTER_TEXT ? text : '';
  }
  return '';
}

/** Label text in a table layout: the cell immediately to the left in the same
 *  row, or the column header at the same `cellIndex` in the row above or `<thead>`. */
function tableLabel(el: Element): string {
  const td = el.closest('td');
  if (!td) return '';
  const cleanCell = (cell: Element | null | undefined): string => {
    if (!cell || cell.querySelector('input,select,textarea,button,a')) return '';
    return cut(cell.textContent, MAX_NEAR_TEXT);
  };
  const left = cleanCell(td.previousElementSibling);
  if (left) return left;
  const col = td.cellIndex;
  if (col < 0) return '';
  const tr = td.closest('tr');
  const prevRow = tr?.previousElementSibling as HTMLTableRowElement | null;
  const fromPrev = prevRow?.localName === 'tr' ? cleanCell(prevRow.cells?.[col]) : '';
  if (fromPrev) return fromPrev;
  const table = tr?.closest('table');
  const headRows = table?.tHead?.rows;
  const lastHead = headRows?.length ? headRows[headRows.length - 1] : null;
  return cleanCell(lastHead?.cells?.[col]);
}

/** The nearest text before a field with no label of any kind. It stops at
 *  another field, a form or body: that text is another field's. */
function textBefore(el: Element): string {
  let node: Element | null = el.parentElement;
  for (let up = 0; up < 2 && node && node.localName !== 'form' && node.localName !== 'body'; up++) {
    const text = prevSiblingText(node);
    if (text) return text;
    node = node.parentElement;
  }
  return '';
}

function ownHumanText(el: Element, isHost: boolean): string[] {
  const root = el.getRootNode() as Document | ShadowRoot;
  const parts: string[] = [];
  const control =
    el.localName === 'input' || el.localName === 'select' || el.localName === 'textarea' ? (el as FormControl) : null;
  const labels = control ? Array.from(control.labels ?? []) : [];
  for (const label of labels) parts.push(cut(label.textContent));
  if (!labels.length) {
    const id = el.id;
    const name = control?.getAttribute('name') ?? '';
    if (id || name) {
      let matchedId = false;
      const byName: string[] = [];
      for (const label of Array.from(root.querySelectorAll('label[for]'))) {
        const f = label.getAttribute('for');
        if (id && f === id) {
          parts.push(cut(label.textContent));
          matchedId = true;
        } else if (!id && name && f === name) {
          byName.push(cut(label.textContent));
        }
      }
      if (!matchedId && byName.length) parts.push(...byName);
    }
    if (!parts.length) {
      const wrap = el.closest('label');
      if (wrap) parts.push(cut(wrap.textContent));
    }
  }
  for (const id of (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)) {
    parts.push(cut(root.getElementById?.(id)?.textContent));
  }
  if (isHost) parts.push(cut(el.getAttribute('label')));
  parts.push(
    cut(el.getAttribute('aria-label')),
    cut(el.getAttribute('data-label')),
    cut(el.getAttribute('placeholder')),
    cut(el.getAttribute('title')),
  );
  return parts.filter(Boolean);
}

function humanText(el: FormControl, hosts: readonly Element[]): string {
  const parts = ownHumanText(el, false);
  for (const host of hosts) parts.push(...ownHumanText(host, true));
  const text = parts.join(' ');
  if (text) return text;
  const anchor = hosts[hosts.length - 1] ?? el;
  const dd = anchor.closest('dd');
  if (dd?.previousElementSibling?.localName === 'dt') {
    const dt = cut(dd.previousElementSibling.textContent, MAX_NEAR_TEXT);
    if (dt) return dt;
  }
  return prevSiblingText(anchor) || textAfter(anchor) || tableLabel(anchor) || textBefore(anchor);
}

function parentOf(el: Element): Element | null {
  return el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null;
}

/** A number of a CSS value, `50%` as 0.5, at most 1. */
function fraction(value: string, percent: string): number {
  const n = Number(value) / (percent ? 100 : 1);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
}

/** How much of an element shows: its `opacity` times each `opacity()` of its `filter`. */
function opacityOf(style: CSSStyleDeclaration): number {
  let shown = style.opacity === '' ? 1 : fraction(style.opacity, '');
  for (const m of (style.filter ?? '').matchAll(/opacity\(\s*([\d.]+)(%?)\s*\)/g)) shown *= fraction(m[1]!, m[2]!);
  return shown;
}

/** The alpha of a computed color: `transparent`, `rgba()`, or a `/ alpha`. */
function alphaOf(color: string): number {
  const c = color.trim().toLowerCase();
  if (!c || c === 'transparent') return 0;
  const slash = /\/\s*([\d.]+)(%?)\s*\)$/.exec(c);
  if (slash) return fraction(slash[1]!, slash[2]!);
  const parts = /^rgba\(([^)]*)\)$/.exec(c)?.[1]?.split(',');
  return parts?.length === 4 ? fraction(parts[3]!.trim(), '') : 1;
}

/**
 * Shown at all: not `display: none`, not hidden, not transparent, not clipped
 * away by `clip-path` or a collapsed `overflow: hidden` ancestor. Opacity
 * counts up the whole parent chain, `filter: opacity()` included: a form under
 * a parent at 0.01 is hidden, and `checkVisibility` sees only exactly 0.
 */
function rendered(el: HTMLElement, box: Box, clip?: FrameClip): boolean {
  const view = documentView(el.ownerDocument);
  if (!view) return false;
  const check = (el as { checkVisibility?: (o: object) => boolean }).checkVisibility;
  const native = typeof check === 'function';
  if (native && !check.call(el, { opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) return false;
  let shown = 1;
  let crossedFixed = false;
  for (let a: Element | null = el; a; a = parentOf(a)) {
    const style = view.getComputedStyle(a);
    // A browser without checkVisibility (the unit tests' jsdom).
    if (!native && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || a.hasAttribute('hidden'))) return false;
    if (style.clipPath && ZERO_CLIP.test(style.clipPath)) return false;
    if ((style.position === 'absolute' || style.position === 'fixed') && style.clip) {
      const rect = ZERO_RECT.exec(style.clip);
      if (rect && (Number(rect[2]) <= Number(rect[4]) || Number(rect[3]) <= Number(rect[1]))) return false;
    }
    shown *= opacityOf(style);
    if (shown < MIN_OPACITY) return false;
    if (a !== el && !crossedFixed && style.display !== 'contents' && a.localName !== 'html' && a.localName !== 'body') {
      if (clip) {
        const clips = (value: string) => /^(auto|scroll|hidden|clip|overlay)$/.test(value);
        const x = clips(style.overflowX || style.overflow);
        const y = clips(style.overflowY || style.overflow);
        if (x || y) {
          const port = clientBox(a, boxOf(a));
          if (x) {
            clip.left = Math.max(clip.left, port.x / view.innerWidth);
            clip.right = Math.min(clip.right, (port.x + port.width) / view.innerWidth);
          }
          if (y) {
            clip.top = Math.max(clip.top, port.y / view.innerHeight);
            clip.bottom = Math.min(clip.bottom, (port.y + port.height) / view.innerHeight);
          }
        }
      }
      const clipX = style.overflowX === 'hidden' || style.overflowX === 'clip';
      const clipY = style.overflowY === 'hidden' || style.overflowY === 'clip';
      if (clipX || clipY) {
        const ar = a.getBoundingClientRect();
        if (clipX && ar.width < 2) return false;
        if (clipY && ar.height < 2) return false;
        if (style.position !== 'static') {
          if (clipX && (box.x + box.width <= ar.left + 1 || box.x >= ar.right - 1)) return false;
          if (clipY && (box.y + box.height <= ar.top + 1 || box.y >= ar.bottom - 1)) return false;
        }
      }
    }
    if (style.position === 'fixed') crossedFixed = true;
  }
  return true;
}

// Client dimensions exclude borders and scrollbars. A transform scales
// the layout measurements into the same coordinates as the bounding box.
export function clientBox(el: Element, box: Box): Box {
  const { offsetWidth, offsetHeight } = el as HTMLElement;
  const sx = offsetWidth ? box.width / offsetWidth : 1;
  const sy = offsetHeight ? box.height / offsetHeight : 1;
  return {
    x: box.x + el.clientLeft * sx,
    y: box.y + el.clientTop * sy,
    width: offsetWidth ? el.clientWidth * sx : box.width,
    height: offsetHeight ? el.clientHeight * sy : box.height,
  };
}

function boxOf(el: Element): Box {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

/** Pierce shadow roots from `doc.elementFromPoint` to reach the deepest element
 *  at `(x, y)` (so overlays inside shadow roots are caught, and inputs or
 *  floating labels inside shadow roots resolve directly). */
function deepElementFromPoint(el: Element, x: number, y: number): Element | null {
  let hit = elementAt(el, x, y);
  for (let depth = 0; hit && depth < MAX_ROOTS; depth++) {
    const shadow = shadowOf(hit);
    if (!shadow) break;
    const inner = elementAt(shadow, x, y);
    if (!inner) return null;
    if (inner === hit) break;
    hit = inner;
  }
  return hit;
}

function hitsSelf(el: Element, hit: Element | null): boolean {
  if (!hit) return false;
  if (hit === el) return true;
  // A hit can be retargeted to the host containing the field.
  for (let host = (el.getRootNode() as ShadowRoot).host; host; host = (host.getRootNode() as ShadowRoot).host) {
    if (host === hit) return true;
  }
  return false;
}

/** Nothing lies over the field where a person would click it. Asked only
 *  for a point inside the window; a field further down is asked again after
 *  it is scrolled into view, before the write. */
function onTop(el: FormControl | HTMLIFrameElement, box: Box): boolean {
  const doc = el.ownerDocument;
  const view = documentView(doc);
  if (!view) return false;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (x < 0 || y < 0 || x > view.innerWidth || y > view.innerHeight) return true;
  const top = deepElementFromPoint(el, x, y);
  if (!top) return false;
  if (hitsSelf(el, top)) return true;
  if (!('labels' in el)) return false;
  // Whatever it is, a thing that paints over the whole field hides it. A
  // box around the field paints under it.
  if (!top.contains(el) && hides(top, box)) return false;
  // A floating label (standard <label>, enclosing label, or aria-labelledby).
  if (Array.from(el.labels ?? []).some((label) => label === top || label.contains(top))) return true;
  const wrap = el.closest('label');
  if (wrap && (wrap === top || wrap.contains(top))) return true;
  const root = el.getRootNode() as Document | ShadowRoot;
  for (const id of (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)) {
    const lbl = root.getElementById?.(id);
    if (lbl && (lbl === top || lbl.contains(top))) return true;
  }
  // Or a small thing the site draws on the field: an icon, a frame, a hint.
  // Never climb up to `body`/`html`, so an unrelated sibling overlay outside
  // the field's own wrapper cannot masquerade as the field's decoration.
  let near: Element | null = el.parentElement;
  for (let up = 0; up < 2 && near?.parentElement && near.parentElement.localName !== 'body' && near.parentElement.localName !== 'html'; up++) {
    near = near.parentElement;
  }
  if (near && near.localName !== 'body' && near.localName !== 'html' && near.contains(top)) {
    const over = top.getBoundingClientRect();
    if (over.width * over.height <= DECOR_MAX_AREA * box.width * box.height) return true;
  }
  // If a tiny non-hiding decorator sits right at center (e.g. from a portal),
  // accept only when both left-quarter and right-quarter points hit the field itself.
  const lx = box.x + box.width * 0.25;
  const rx = box.x + box.width * 0.75;
  if (lx >= 0 && rx <= view.innerWidth) {
    return hitsSelf(el, deepElementFromPoint(el, lx, y)) && hitsSelf(el, deepElementFromPoint(el, rx, y));
  }
  return false;
}

/** `over` covers the whole of the field's box and paints a background of
 *  its own: an opaque cover of the field's size, or a sheet inside its
 *  wrapper. A floating label or an icon is smaller than the field, and a
 *  frame drawn around it paints no background. */
function hides(over: Element, box: Box): boolean {
  const r = over.getBoundingClientRect();
  if (r.left > box.x + COVER_SLACK || r.top > box.y + COVER_SLACK || r.right < box.x + box.width - COVER_SLACK || r.bottom < box.y + box.height - COVER_SLACK) return false;
  const style = documentView(over.ownerDocument)?.getComputedStyle(over);
  if (!style || opacityOf(style) < COVER_MIN_ALPHA) return false;
  return alphaOf(style.backgroundColor) >= COVER_MIN_ALPHA || (!!style.backgroundImage && style.backgroundImage !== 'none');
}

/** A person can see the field and reach it. */
export function isVisible(el: FormControl | HTMLIFrameElement, clip?: FrameClip): { visible: boolean; box: Box } {
  const box = boxOf(el);
  const view = documentView(el.ownerDocument);
  const minWidth = el.localName === 'input' && (el as HTMLInputElement).maxLength === 1 ? MIN_HEIGHT : MIN_WIDTH;
  const visible =
    rendered(el, box, clip) &&
    box.width >= minWidth &&
    box.height >= MIN_HEIGHT &&
    // Parked to the left of or above the document.
    box.x + box.width + (view?.scrollX ?? 0) > 0 &&
    box.y + box.height + (view?.scrollY ?? 0) > 0 &&
    // Hidden from people on purpose: the bait field of a form.
    !(el.tabIndex === -1 && el.closest('[aria-hidden="true"]')) &&
    onTop(el, box);
  return { visible, box };
}

export function isUsable(el: FormControl): boolean {
  const readOnly = 'readOnly' in el ? el.readOnly : false;
  return (
    !el.disabled &&
    !el.matches(':disabled') &&
    !readOnly &&
    el.getAttribute('aria-disabled') !== 'true' &&
    el.getAttribute('aria-readonly') !== 'true' &&
    !el.closest('[inert]')
  );
}

function formText(form: HTMLFormElement): string {
  let path = '';
  const action = form.getAttribute('action');
  if (action) {
    try {
      const url = new URL(action, form.ownerDocument.baseURI);
      if (url.protocol === 'http:' || url.protocol === 'https:') path = url.pathname;
    } catch {
      path = '';
    }
  }
  return [form.id, form.getAttribute('name'), form.getAttribute('aria-label'), path].map((t) => cut(t)).join(' ');
}

/** The node inside `root` that contains `el` (walking out of shadow roots). */
function anchorInRoot(el: Element, root: Node): Element {
  let cur: Element = el;
  while (cur.getRootNode() !== root) {
    const host = (cur.getRootNode() as ShadowRoot).host;
    if (!host) break;
    cur = host;
  }
  return cur;
}

/** The last heading before a field, looked for in ever wider circles (crossing
 *  shadow boundaries so custom-element inputs see their page's heading). */
function headingBefore(el: Element): string {
  let a = parentOf(el);
  for (let up = 0; up < 5 && a; up++, a = parentOf(a)) {
    const ref = anchorInRoot(el, a.getRootNode());
    // 4 is DOCUMENT_POSITION_FOLLOWING: the field comes after the heading.
    const before = Array.from(a.querySelectorAll(HEADINGS)).filter((h) => h.compareDocumentPosition(ref) & 4);
    const last = before[before.length - 1];
    if (last) return cut(last.textContent, MAX_NEAR_TEXT);
  }
  return '';
}

/** For fields with no form: the nearest box around the field that has a button
 *  (crossing shadow boundaries for custom-element inputs). */
function scopeOf(el: Element): Element | null {
  let a = parentOf(el);
  for (let up = 0; up < 5 && a; up++, a = parentOf(a)) {
    if (a.querySelector(BUTTONS)) return a;
  }
  return parentOf(el);
}

/**
 * What the place around a field says it is: the form's names, its headings
 * and its buttons. A link beside the form ("Already have an account? Log
 * in") is not part of it.
 */
export function contextOf(field: Field): Prepared {
  const form = field.group.form;
  const scope = form ?? scopeOf(field.el);
  if (!scope) return EMPTY;
  const parts: string[] = [];
  if (form) parts.push(formText(form), cut(form.getAttribute('class')));
  const headings = Array.from(scope.querySelectorAll(HEADINGS)).slice(0, 4);
  if (headings.length) for (const h of headings) parts.push(cut(h.textContent, MAX_NEAR_TEXT));
  else parts.push(headingBefore(field.el));
  const buttons = Array.from(scope.querySelectorAll(BUTTONS)).slice(0, 6) as (HTMLButtonElement | HTMLInputElement)[];
  const hasSubmit = buttons.some((b) => b.localName !== 'button' || b.type === 'submit');
  for (const button of buttons) {
    // In a real <form> skip non-submit helper buttons ("Show password", "Forgot");
    // in a formless SPA container with no submit button, <button type="button">
    // is often the sign-in button itself.
    if (button.localName === 'button' && button.type !== 'submit' && (form || hasSubmit)) continue;
    parts.push(cut(button.localName === 'input' ? button.value : button.textContent, MAX_NEAR_TEXT), cut(button.getAttribute('aria-label'), MAX_NEAR_TEXT));
  }
  return prepare(parts.filter(Boolean).join(' | '));
}

/** Just the headings of a field's group (without buttons), so a secondary
 *  "Use a recovery code" button never masks a real authenticator code field. */
export function headingsOf(field: Field): Prepared {
  const scope = field.group.form ?? scopeOf(field.el);
  if (!scope) return EMPTY;
  const headings = Array.from(scope.querySelectorAll(HEADINGS)).slice(0, 4);
  if (headings.length) return prepare(headings.map((h) => cut(h.textContent, MAX_NEAR_TEXT)).filter(Boolean).join(' | '));
  return prepare(headingBefore(field.el));
}

/** Document title and path: used only as a fallback context signal on a
 *  single-group page whose own form/headings/buttons name neither sign-in nor
 *  sign-up. */
function pageContextOf(doc: Document): Prepared {
  let path = '';
  try {
    path = new URL(doc.URL).pathname;
  } catch {
    path = doc.location?.pathname ?? '';
  }
  return prepare([cut(doc.title, MAX_NEAR_TEXT), cut(path, MAX_NEAR_TEXT)].filter(Boolean).join(' | '));
}

// Count through nested controls so only a host wrapping a single field
// can supply its label or autocomplete tokens to that field.
function shadowFieldCounts(fields: readonly FormControl[]): Map<Node, number> {
  const counts = new Map<Node, number>();
  for (const field of fields) {
    let root = field.getRootNode();
    for (let depth = 0; root instanceof ShadowRoot && depth < MAX_ROOTS; depth++) {
      counts.set(root, (counts.get(root) ?? 0) + 1);
      root = root.host.getRootNode();
    }
  }
  return counts;
}

/** Single-input custom-element shadow hosts wrapping `el` (e.g.
 *  `<faceplate-text-input>`, `<md-outlined-text-field>`, `<sl-input>`), from
 *  innermost to outermost. A shadow root holding a `<form>` is a form shell,
 *  never a single-input control. */
function customHostsOf(el: FormControl, rootCounts: ReadonlyMap<Node, number>): Element[] {
  const hosts: Element[] = [];
  let cur: Element = el;
  for (let depth = 0; depth < MAX_ROOTS; depth++) {
    const root = cur.getRootNode();
    const host = (root as ShadowRoot).host;
    if (!host || !host.localName.includes('-') || (rootCounts.get(root) ?? 0) !== 1) break;
    if ((root as ShadowRoot).querySelector('form')) break;
    hosts.push(host);
    cur = host;
  }
  return hosts;
}

// Both scripts share the extension's isolated world. Keep element identities
// here so a page cannot transfer the offer by cloning the form or its markup.
const inlineScope = globalThis as { __pnInlineTarget?: (doc: Document, id: string) => HTMLInputElement | null };

/** HTTP documents can lack randomUUID. */
export function fieldKey(): string {
  return crypto.getRandomValues(new Uint32Array(4)).join('-');
}

export function rememberInlineTarget(input: HTMLInputElement, focused: () => boolean, sibling?: HTMLInputElement): string {
  const key = fieldKey();
  const { parentElement, value, type } = input;
  const form = formOf(input);
  const siblingForm = sibling && formOf(sibling);
  const siblingValue = sibling?.value;
  const url = input.ownerDocument.URL;
  inlineScope.__pnInlineTarget = (doc, id) =>
    id === key && doc.URL === url && input.ownerDocument === doc && input.isConnected &&
    formOf(input) === form && input.parentElement === parentElement && input.value === value && input.type === type &&
    (!sibling || (sibling.isConnected && formOf(sibling) === siblingForm && sibling.value === siblingValue)) &&
    focused() ? input : null;
  return key;
}

// Focusing the field during a write can start a new offer. Recheck the
// original input and value through the page's event handlers.
export function inlineTargetReader(doc: Document, id: string) {
  const check = inlineScope.__pnInlineTarget;
  return () => check?.(doc, id) ?? null;
}

export function inlineTarget(doc: Document, id: string): HTMLInputElement | null {
  return inlineTargetReader(doc, id)();
}

/** The focused element, also inside shadow roots. */
export function activeElement(doc: Document): Element | null {
  let active = doc.activeElement;
  while (active) {
    const inner = shadowOf(active)?.activeElement;
    if (!inner) break;
    active = inner;
  }
  return active;
}

function controlContext<G>(
  el: FormControl,
  rootCounts: ReadonlyMap<Node, number>,
  groups: Map<Node, G>,
  createGroup: (info: Omit<IdentityGroup, 'fields'>) => G,
  hidden = false,
) {
  if (el.closest('[contenteditable]:not([contenteditable="false"])') || el.closest('button')) return null;
  const hosts = hidden ? [] : customHostsOf(el, rootCounts);
  const form = formOf(el);
  const key: Node = form ?? (hosts[hosts.length - 1] ?? el).getRootNode();
  let group = groups.get(key);
  if (!group) {
    group = createGroup({
      form,
      formText: form ? prepare(formText(form)) : EMPTY,
      formClass: form ? prepare(cut(form.getAttribute('class'))) : EMPTY,
    });
    groups.set(key, group);
  }
  const idNameParts = [cut(el.id), cut(el.getAttribute('name')), ...hosts.flatMap((h) => [cut(h.id), cut(h.getAttribute('name'))])].filter(Boolean);
  const idName = prepare(idNameParts.join(' '));
  return { group, hosts, idName };
}

const autoAttr = (node: Element): string =>
  originalAutocomplete(node) || node.getAttribute('x-autocompletetype') || node.getAttribute('autocompletetype') || '';

function controlAttributes(el: FormControl, hosts: readonly Element[]) {
  const rawAuto = autoAttr(el) || hosts.map(autoAttr).find(Boolean) || '';
  const tokens = rawAuto.toLowerCase().split(/\s+/).filter(Boolean);
  const extra = tokens.filter((t) => !KNOWN_AUTO.test(t));
  const dev = [
    el.id,
    el.getAttribute('name'),
    extra.join(' '),
    ...DEV_ATTRS.map((a) => el.getAttribute(a)),
    ...hosts.flatMap((h) => [h.id, h.getAttribute('name'), ...DEV_ATTRS.map((a) => h.getAttribute(a))]),
  ];
  return { tokens, dev: prepare(dev.map((t) => cut(t)).filter(Boolean).join(' ')) };
}

export function readPage(doc: Document): Page {
  const inputs: HTMLInputElement[] = [];
  collect(doc, 0, inputs);
  const rootCounts = shadowFieldCounts(inputs.filter((el) => FIELD_TYPES.has(el.type)));
  const groups = new Map<Node, Group>();
  const fields: Field[] = [];
  for (const el of inputs) {
    const hidden = el.type === 'hidden';
    if (!hidden && !FIELD_TYPES.has(el.type)) continue;
    const context = controlContext(el, rootCounts, groups, (info) => ({ ...info, fields: [], hidden: [] }), hidden);
    if (!context) continue;
    const { group, hosts, idName } = context;
    if (hidden) {
      const value = el.value.trim();
      if (value) group.hidden.push({ idName, value });
      continue;
    }
    const { tokens, dev } = controlAttributes(el, hosts);
    const { visible, box } = isVisible(el);
    const field: Field = {
      el,
      index: fields.length,
      kind: el.type === 'password' ? 'password' : 'text',
      type: el.type,
      auto: tokens.filter((t) => t !== 'webauthn'),
      webauthn: tokens.includes('webauthn'),
      personAuto: tokens.some((t) => PERSON_AUTO.test(t)),
      dev,
      idName,
      human: prepare(humanText(el, hosts)),
      usable: isUsable(el),
      visible,
      box,
      group,
    };
    fields.push(field);
    group.fields.push(field);
  }
  return { fields, groups: [...groups.values()], pageContext: pageContextOf(doc) };
}

/** Read the first placeholder option of a `<select>` (`<option value="">Country</option>`). */
function selectPlaceholderText(el: HTMLSelectElement): string {
  const first = el.options[0];
  if (!first) return '';
  if (first.value.trim() !== '' && !first.disabled) return '';
  return cut(first.textContent, MAX_NEAR_TEXT);
}

/** Read identity-eligible controls (`<input>`, `<select>`, `<textarea>`) in
 *  document order through shadow roots, reusing the same visibility, label,
 *  and custom-element rules as login autofill. */
function readControls(doc: Document, inputTypes: ReadonlySet<string>): IdentityPage {
  const controls: FormControl[] = [];
  collectControls(doc, 0, controls, inputTypes);
  const rootCounts = shadowFieldCounts(controls);
  const groups = new Map<Node, IdentityGroup>();
  const fields: ControlField[] = [];
  for (const el of controls) {
    const context = controlContext(el, rootCounts, groups, (info) => ({ ...info, fields: [] }));
    if (!context) continue;
    const { group, hosts, idName } = context;
    const { tokens, dev } = controlAttributes(el, hosts);
    const tag = el.localName as ControlField['tag'];
    const placeholder = cut(el.getAttribute('placeholder') || hosts.map((h) => h.getAttribute('placeholder')).find(Boolean), MAX_NEAR_TEXT);
    const selectHintText = tag === 'select' ? selectPlaceholderText(el as HTMLSelectElement) : '';
    const { visible, box } = isVisible(el);
    const field: ControlField = {
      el,
      index: fields.length,
      tag,
      type: tag === 'input' ? (el as HTMLInputElement).type : tag,
      auto: tokens.filter((t) => t !== 'webauthn'),
      dev,
      idName,
      human: prepare(humanText(el, hosts)),
      placeholder,
      selectHint: selectHintText ? prepare(selectHintText) : EMPTY,
      usable: isUsable(el),
      visible,
      box,
      group,
    };
    fields.push(field);
    group.fields.push(field);
  }
  return { fields, groups: [...groups.values()] };
}

/** Read identity-eligible controls (`<input>`, `<select>`, `<textarea>`) in
 *  document order through shadow roots, reusing the same visibility, label,
 *  and custom-element rules as login autofill. */
export function readIdentityControls(doc: Document): IdentityPage {
  return readControls(doc, IDENTITY_INPUT_TYPES);
}

/** Read payment-card-eligible controls (includes `type="password"` for masked
 *  CVV inputs and `type="month"` for HTML5 expiry pickers). */
export function readCardControls(doc: Document): IdentityPage {
  return readControls(doc, CARD_INPUT_TYPES);
}
