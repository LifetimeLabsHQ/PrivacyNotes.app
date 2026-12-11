/**
 * What one value may be before the renderer writes it into a page: a color,
 * a font size, a font family, an alignment, a link target, a picture address.
 * Each function returns the value to write, or null. The raw HTML block scrub
 * (./htmlBlock) and the inline pass (./inline) both ask here.
 */
import { allowedImageSource } from '../markdownFolder/assetSource';

/**
 * Allowlist a CSS color for the inline color spans emitted by the
 * editor's text-color feature. Returns the trimmed value if it is a plain
 * hex or rgb/rgba/hsl/hsla color, otherwise null. Intentionally strict:
 * it rejects semicolons, url(), and anything that could append a second
 * CSS declaration, so a malicious note can't smuggle styles through the
 * one span we let past the HTML escaper. This matters because this
 * renderer also powers the burn-after-reading viewer, which renders
 * untrusted sender-supplied markdown.
 */
export function sanitizeColor(input: string): string | null {
  const c = input.trim();
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(c)) return c;
  if (/^(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)$/i.test(c)) return c;
  return null;
}

/**
 * The other two things a `textStyle` span can carry (editorColors.ts):
 * a font size in `em`, and one of three generic family stacks. Same
 * strictness as sanitizeColor - no semicolons, no url(), no parens - so
 * neither can append a second declaration.
 */
export function sanitizeFontSize(input: string): string | null {
  const v = input.trim();
  return /^\d+(?:\.\d+)?(?:em|rem|px|%)$/i.test(v) ? v : null;
}

export function sanitizeFontFamily(input: string): string | null {
  const v = input.trim();
  return /^[a-zA-Z0-9 ,'-]+$/.test(v) ? v : null;
}

/** One of the four keywords TextAlign can store, or null. */
export function sanitizeAlign(input: string): string | null {
  const v = input.trim().toLowerCase();
  return v === 'left' || v === 'center' || v === 'right' || v === 'justify' ? v : null;
}

/**
 * Normalize a URL the way the browser's parser will, BEFORE deciding whether
 * it is safe. The parser strips leading C0 controls and spaces, and removes
 * ASCII tab, newline and carriage return from anywhere in the string.
 * JavaScript does neither: `trim()` leaves U+0001-U+0008 and U+000E-U+001F in
 * place, and `\s` does not match them either. So a scheme test run against the
 * raw attribute sees `\u0001javascript:alert(1)` as having no scheme, lets it
 * through as a relative path, and the parser then executes it.
 *
 * Two values come out of this. `cleaned` has every control character removed
 * and is what may be emitted, so nothing downstream ever sees one. `probe` also
 * has whitespace removed and is what the scheme test runs against. Spaces are
 * kept in `cleaned` because they are legitimate inside a path.
 */
export function stripUrlControls(value: string): string {
  // eslint-disable-next-line no-control-regex -- strip ASCII control characters from URL
  return value.replace(/[\u0000-\u001F\u007F]/g, '');
}

/**
 * The link targets a rendered page may keep: http, https, mailto, tel and a
 * `#fragment` (beta #157 part 1). Burn notes render untrusted sender-provided
 * markdown, and an exported HTML file is opened from disk, where a target
 * with no scheme (`//host/share`, `/etc/passwd`, a backslash path) resolves
 * against `file:` and names a file or a network host. So anything else,
 * `javascript:`, `data:`, `file:` and custom schemes included, is null and
 * the caller writes the link text alone. Returns the cleaned target to emit.
 */
export function sanitizeLinkHref(href: string): string | null {
  const cleaned = stripUrlControls(href).trim();
  const probe = cleaned.replace(/\s/g, '');
  if (/^(?:https?|mailto|tel):/i.test(probe) || probe.startsWith('#')) return cleaned;
  return null;
}

/**
 * Same idea for `<img src>`. Allow http(s), relative paths, our own
 * `pn:img/` scheme, and `data:image/…` (used by the inliner). Reject
 * everything else, and a desktop asset address the Markdown folder resolver
 * did not make (`markdownFolder/assetSource.ts`, beta issue 86).
 */
export function sanitizeImageSrc(src: string): string | null {
  const trimmed = src.trim();
  if (trimmed === '') return null;
  if (!allowedImageSource(trimmed)) return null;
  if (/^data:image\//i.test(trimmed)) return trimmed;
  if (/^pn:img\//i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  return trimmed;
}

/**
 * Extract a hostname from a (possibly HTML-escaped) href for favicon lookup.
 * Returns null for non-http(s), relative, or unparseable URLs.
 */
export function domainFromHref(href: string): string | null {
  try {
    const raw = href.replace(/&(amp|lt|gt|quot);/g, (_, e: string) =>
      e === 'amp' ? '&' : e === 'lt' ? '<' : e === 'gt' ? '>' : '"',
    );
    const url = new URL(raw);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.hostname;
    return null;
  } catch {
    return null;
  }
}
