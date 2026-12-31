/**
 * Scrubs page elements chosen in the on-page element picker: drops excluded
 * pieces, hidden elements, scripts, frames, form fields, and unsafe attributes,
 * then joins whole parts up to `PICK_HTML_MAX`.
 */
import { PICK_HTML_MAX } from './clipStudioWire';

/** Never copied into a clip: code, frames, form controls, editable fields, or hidden nodes. */
const DROPPED =
  'script, style, noscript, template, iframe, frame, object, embed, input, textarea, select, button, [hidden], [aria-hidden="true"], [inert], [contenteditable]:not([contenteditable="false"])';

const hidden = (el: Element): boolean => {
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('inert')) return true;
  const style = getComputedStyle(el);
  return style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse';
};

/** Clone and scrub one kept element, omitting hidden and excluded descendants. */
export function scrubbed(kept: Element, leftOut: ReadonlySet<Element>): Element {
  const copy = kept.cloneNode(true) as Element;
  const gone: Element[] = [];
  const pairs: [Element, Element][] = [[kept, copy]];
  while (pairs.length) {
    const [from, to] = pairs.pop()!;
    const a = from.children;
    const b = to.children;
    for (let i = 0; i < a.length && i < b.length; i++) {
      if (leftOut.has(a[i]!) || hidden(a[i]!)) gone.push(b[i]!);
      else pairs.push([a[i]!, b[i]!]);
    }
  }
  for (const el of gone) el.remove();
  for (const el of Array.from(copy.querySelectorAll(DROPPED))) el.remove();
  for (const el of [copy, ...Array.from(copy.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      if (/^on/i.test(attr.name) || attr.name === 'style' || attr.name === 'srcdoc') el.removeAttribute(attr.name);
    }
  }
  return copy;
}

/** Outermost connected kept elements in document order. */
export function outermost(kept: ReadonlySet<Element>): Element[] {
  const all = [...kept];
  return all
    .filter((el) => el.isConnected && !all.some((other) => other !== el && other.contains(el)))
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

/** Word and image counts shown live in the picker toolbar. */
export function partCounts(copies: readonly Element[]): { words: number; pictures: number } {
  let words = 0;
  let pictures = 0;
  for (const c of copies) {
    words += (c.textContent ?? '').trim().match(/\S+/g)?.length ?? 0;
    pictures += c.querySelectorAll('img').length + (c.matches('img') ? 1 : 0);
  }
  return { words, pictures };
}

/** True when all scrubbed parts together fit within `max` UTF-8 bytes. */
export function partsFit(copies: readonly Element[], max = PICK_HTML_MAX): boolean {
  const encoder = new TextEncoder();
  let bytes = 0;
  for (const copy of copies) {
    bytes += encoder.encode(copy.outerHTML).length;
    if (bytes > max) return false;
  }
  return true;
}

/** Concatenate whole scrubbed parts up to `max` UTF-8 bytes. */
export function joinParts(copies: readonly Element[], max = PICK_HTML_MAX): string {
  const encoder = new TextEncoder();
  let html = '';
  let bytes = 0;
  for (const copy of copies) {
    const part = copy.outerHTML;
    const size = encoder.encode(part).length;
    if (bytes + size > max) break;
    html += part;
    bytes += size;
  }
  return html;
}
