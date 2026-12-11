/**
 * Turn downloaded HTML into an inert document of what a reader would see.
 * `DOMParser` runs no script and loads nothing, so a stranger's page is safe
 * to walk. It has no layout, so the attribute and inline style checks below
 * stand in for asking the browser whether an element is visible.
 */

/** Elements that never carry text a reader sees, or that run or embed code. */
// Not <form>: some sites wrap the whole page in one, article included. Its
// controls (inputs, buttons) are dropped during the conversion instead.
const DROPPED = 'script, style, noscript, template, iframe, frame, frameset, object, embed, link, svg, canvas, dialog';

/** Hidden by markup rather than by a style sheet, or text meant for screen
 *  readers only ("list 1 of 3", "Skip links"), which a style sheet hides by
 *  one of these common class names. */
const HIDDEN = [
  '[hidden]', '[aria-hidden="true"]',
  '.screen-reader-text', '.screen-reader-only', '.sr-only', '.visually-hidden', '.visuallyhidden', '.a11y-hidden', '.assistive-text',
].join(', ');

const HIDDEN_STYLE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i;

/** Attributes a lazy loader keeps the real picture address in. */
const LAZY_SRC = ['data-src', 'data-lazy-src', 'data-original', 'data-url', 'data-hi-res-src'];
const LAZY_SRCSET = ['data-srcset', 'data-lazy-srcset'];

/** The base each parsed page resolves against. Kept beside the document,
 *  not in a `<base>` element: the app's CSP (`base-uri 'none'`) blocks that
 *  element, so Readability would resolve against the app's own origin. */
const BASES = new WeakMap<Document, string>();

/** Parse `html` and record `finalUrl` as its base, so every relative address
 *  resolves against the page's own location after redirects. A `<base>` the
 *  page carries is honored, resolved against that same location, then
 *  removed. */
export function parsePage(html: string, finalUrl: string): Document {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const own = doc.querySelector('base[href]')?.getAttribute('href');
  let base = finalUrl;
  if (own) {
    try {
      const resolved = new URL(own, finalUrl);
      if (resolved.protocol === 'https:' || resolved.protocol === 'http:') base = resolved.href;
    } catch {
      // A broken base falls back to the page address.
    }
  }
  for (const el of Array.from(doc.querySelectorAll('base'))) el.remove();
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
  for (const el of Array.from(doc.querySelectorAll(DROPPED))) el.remove();
  for (const el of Array.from(doc.querySelectorAll(HIDDEN))) el.remove();
  for (const el of Array.from(doc.querySelectorAll('[style]'))) {
    if (HIDDEN_STYLE.test(el.getAttribute('style') ?? '')) el.remove();
  }
  for (const img of Array.from(doc.querySelectorAll('img'))) fixLazyImage(img);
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
  for (const el of Array.from(doc.querySelectorAll('[href]'))) el.setAttribute('href', resolved(el.getAttribute('href')!, base));
  for (const el of Array.from(doc.querySelectorAll('[src]'))) el.setAttribute('src', resolved(el.getAttribute('src')!, base));
  for (const el of Array.from(doc.querySelectorAll('[srcset]'))) {
    const set = el.getAttribute('srcset')!
      .split(/,\s+(?=\S)/)
      .map((part) => {
        const [url = '', ...rest] = part.trim().split(/\s+/);
        return [resolved(url, base), ...rest].join(' ');
      })
      .join(', ');
    el.setAttribute('srcset', set);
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
