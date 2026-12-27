/**
 * Turn downloaded HTML into an inert document of what a reader would see.
 * `DOMParser` runs no script and loads nothing, so a stranger's page is safe
 * to walk. It has no layout, so the attribute and inline style checks below
 * stand in for asking the browser whether an element is visible.
 */

/** Elements that never carry text a reader sees, or that run or embed code. */
// Not <form>: some sites wrap the whole page in one, article included. Its
// controls (inputs, buttons) are dropped during the conversion instead.
const DROPPED = 'script, style, noscript, template, iframe, frame, frameset, object, embed, link, svg, canvas, dialog, datalist, option, body title, body head, body meta, param';

/** Hidden by markup rather than by a style sheet, or text meant for screen
 *  readers only ("list 1 of 3", "Skip links"), which a style sheet hides by
 *  one of these common class names. */
const HIDDEN = [
  '[hidden]', '[aria-hidden="true"]',
  '.screen-reader-text', '.screen-reader-only', '.sr-only', '.visually-hidden', '.visuallyhidden', '.a11y-hidden', '.assistive-text',
].join(', ');

function hiddenStyle(raw: string, doc: Document): boolean {
  const css = raw.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '')
    .replace(/\\(?:([\da-f]{1,6})\s?|(.))/gi, (_, hex: string | undefined, char: string) =>
      hex ? String.fromCodePoint(Math.min(0x10ffff, parseInt(hex, 16))) : char)
    .toLowerCase();
  const winners = new Map<string, { value: string; important: boolean }>();
  for (const declaration of css.split(';')) {
    const at = declaration.indexOf(':');
    if (at < 0) continue;
    const name = declaration.slice(0, at).trim();
    const rawValue = declaration.slice(at + 1).trim();
    const value = rawValue.replace(/!\s*important$/, '').trim();
    const important = rawValue !== value;
    const apply = (property: string, part: string) => {
      if (part && (important || !winners.get(property)?.important)) winners.set(property, { value: part, important });
    };
    if (name === 'font' || name === 'font-size') {
      // Let the browser parse optional weights, line height and quoted families.
      // A fresh declaration keeps an invalid shorthand from clearing a valid size.
      const style = domPrototype(doc).createElement.call(doc, 'span').style;
      style.setProperty(name, value);
      apply('font-size', style.fontSize || style.font);
    } else if (name === 'overflow') {
      const [x = '', y = x] = value.split(/\s+/);
      apply('overflow-x', x);
      apply('overflow-y', y);
    } else if (name === 'all' && /^(initial|inherit|unset|revert|revert-layer)$/.test(value)) {
      for (const property of ['display', 'visibility', 'content-visibility', 'color', 'clip-path', 'transform', 'overflow-x', 'overflow-y', 'font-size', 'opacity', 'width', 'height']) apply(property, value);
    } else apply(name, value);
  }

  for (const [name, { value }] of winners) {
    if (name === 'display' && value === 'none') return true;
    if (name === 'visibility' && (value === 'hidden' || value === 'collapse')) return true;
    if (name === 'content-visibility' && value === 'hidden') return true;
    if (name === 'color' && value === 'transparent') return true;
    if (name === 'clip-path' && /^inset\(\s*100%\s*\)$/.test(value)) return true;
    if (name === 'transform' && /^scale\(\s*0\s*\)$/.test(value)) return true;
    if (/^(?:0+(?:\.0*)?|\.0+)(?:[a-z]+|%)?$/.test(value)) {
      if (name === 'font-size' || name === 'opacity') return true;
      if (name === 'width' && winners.get('overflow-x')?.value === 'hidden') return true;
      if (name === 'height' && winners.get('overflow-y')?.value === 'hidden') return true;
    }
  }
  return false;
}

/** Keep tabs, line breaks and script joiners used in visible text. */
export function cleanClipText(text: string): string {
  return text.replace(/(?![\t\n\r])[\p{Cc}\u200b\u202a-\u202e\u2066-\u2069\u{e0000}-\u{e007f}]/gu, '');
}

/** Attributes a lazy loader keeps the real picture address in. */
const LAZY_SRC = ['data-src', 'data-lazy-src', 'data-original', 'data-url', 'data-hi-res-src'];
const LAZY_SRCSET = ['data-srcset', 'data-lazy-srcset'];

/** The base each parsed page resolves against. Kept beside the document,
 *  not in a `<base>` element: the app's CSP (`base-uri 'none'`) blocks that
 *  element, so Readability would resolve against the app's own origin. */
const BASES = new WeakMap<Document, string>();

// Named fields can shadow methods. The standalone parser supplies its own
// prototypes without installing global DOM constructors (extensionClipDelivery.test.ts).
export function domPrototype<T extends Document | Element>(node: T): T {
  return Object.getPrototypeOf(node);
}

/** Parse `html` and record `finalUrl` as its base, so every relative address
 *  resolves against the page's own location after redirects. A `<base>` the
 *  page carries is honored, resolved against that same location, then
 *  removed. */
export function parsePage(html: string, finalUrl: string): Document {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const own = domPrototype(doc).querySelector.call(doc, 'base[href]')?.getAttribute('href');
  let base = finalUrl;
  if (own) {
    try {
      const resolved = new URL(own, finalUrl);
      if (resolved.protocol === 'https:' || resolved.protocol === 'http:') base = resolved.href;
    } catch {
      // A broken base falls back to the page address.
    }
  }
  for (const el of Array.from(domPrototype(doc).querySelectorAll.call(doc, 'base'))) domPrototype(el).remove.call(el);
  BASES.set(doc, base);
  return doc;
}

/** The address the document resolves relative addresses against. */
export function baseOf(doc: Document): string {
  return BASES.get(doc) ?? '';
}

/** Remove everything a reader would not see, and give every lazily loaded
 *  picture its real address. Changes `doc` in place. */
export function cleanPage(doc: Document): void {
  for (const el of Array.from(domPrototype(doc).querySelectorAll.call(doc, DROPPED))) domPrototype(el).remove.call(el);
  for (const el of Array.from(domPrototype(doc).querySelectorAll.call(doc, HIDDEN))) domPrototype(el).remove.call(el);
  for (const el of Array.from(domPrototype(doc).querySelectorAll.call(doc, '[style]'))) {
    if (hiddenStyle(domPrototype(el).getAttribute.call(el, 'style') ?? '', doc)) domPrototype(el).remove.call(el);
  }
  const text = domPrototype(doc).createTreeWalker.call(doc, doc, NodeFilter.SHOW_TEXT);
  while (text.nextNode()) {
    const node = text.currentNode as Text;
    const cleaned = cleanClipText(node.data);
    if (cleaned !== node.data) node.data = cleaned;
  }
  for (const img of Array.from(domPrototype(doc).querySelectorAll.call(doc, 'img'))) {
    const alt = domPrototype(img).getAttribute.call(img, 'alt');
    if (alt) domPrototype(img).setAttribute.call(img, 'alt', cleanClipText(alt));
    fixLazyImage(img);
  }
  resolveAddresses(doc, baseOf(doc));
}

/** A value that names its own scheme (`https:`, `mailto:`, `data:`). */
const HAS_SCHEME = /^[a-z][a-z\d+.-]*:/i;

function resolved(raw: string, base: string): string {
  const value = raw.trim();
  if (!value || HAS_SCHEME.test(value)) return raw;
  try {
    return new URL(value, base).href;
  } catch {
    return raw;
  }
}

/** Make every relative `href`, `src` and `srcset` absolute against `base`,
 *  so Readability, which resolves against the document's own base URI,
 *  keeps the page's addresses. */
function resolveAddresses(doc: Document, base: string): void {
  if (!base) return;
  for (const name of ['href', 'src']) {
    for (const el of Array.from(domPrototype(doc).querySelectorAll.call(doc, `[${name}]`))) {
      domPrototype(el).setAttribute.call(el, name, resolved(domPrototype(el).getAttribute.call(el, name)!, base));
    }
  }
  for (const el of Array.from(domPrototype(doc).querySelectorAll.call(doc, '[srcset]'))) {
    const set = domPrototype(el).getAttribute.call(el, 'srcset')!
      .split(/,\s+(?=\S)/)
      .map((part) => {
        const [url = '', ...rest] = part.trim().split(/\s+/);
        return [resolved(url, base), ...rest].join(' ');
      })
      .join(', ');
    domPrototype(el).setAttribute.call(el, 'srcset', set);
  }
}

function fixLazyImage(img: Element): void {
  const src = img.getAttribute('src') ?? '';
  const placeholder = !src || src.startsWith('data:') || /(?:^|\/)(?:blank|spacer|pixel|placeholder|transparent)\.(?:gif|png)/i.test(src);
  if (placeholder) {
    const lazy = LAZY_SRC.map((name) => img.getAttribute(name)).find((v) => v && !v.startsWith('data:'));
    if (lazy) img.setAttribute('src', lazy);
  }
  if (!img.getAttribute('srcset')) {
    const lazySet = LAZY_SRCSET.map((name) => img.getAttribute(name)).find(Boolean);
    if (lazySet) img.setAttribute('srcset', lazySet);
  }
}

/**
 * The address to download for one picture: its `src`, or when that is
 * missing the widest `srcset` candidate up to 2048 pixels (the stored size),
 * else the narrowest one above it. Resolved against `base`. Null for an
 * address that is not http or https.
 */
export function pictureAddress(img: Element, base: string): string | null {
  const raw = img.getAttribute('src')?.trim() || pickFromSrcset(img.getAttribute('srcset') ?? '');
  if (!raw || raw.startsWith('data:')) return null;
  return httpAddress(raw, base);
}

function pickFromSrcset(srcset: string): string {
  const candidates = srcset
    .split(/,\s+(?=\S)/)
    .map((part) => {
      const [url = '', descriptor = ''] = part.trim().split(/\s+/);
      const width = /^(\d+)w$/.exec(descriptor);
      const density = /^([\d.]+)x$/.exec(descriptor);
      return { url, size: width ? Number(width[1]) : density ? Number(density[1]) * 1000 : 0 };
    })
    .filter((c) => c.url);
  if (candidates.length === 0) return '';
  const fitting = candidates.filter((c) => c.size <= 2048).sort((a, b) => b.size - a.size);
  if (fitting[0]) return fitting[0].url;
  return candidates.sort((a, b) => a.size - b.size)[0]!.url;
}

/** `raw` resolved against `base`, when the result is an http or https
 *  address; null for every other scheme. */
export function httpAddress(raw: string, base: string): string | null {
  try {
    const url = new URL(raw.trim(), base || undefined);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}
