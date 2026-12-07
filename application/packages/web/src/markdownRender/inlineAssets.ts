import { faviconUrl } from '../favicon';
import { SRC_PICTURE, markdownLinks, replaceMatches } from '../linkScan';
import { getFavicons } from '../theme';
import { isSameOriginPath } from '../sameOriginPath';

// ─── Same-origin image inlining ────────────────────────────────────────
//
// Exports / burn payloads that embed markdown images with absolute paths
// like `/onboarding/japan.jpg` work fine when viewed on privacynotes.app
// but break when the .html file is opened from disk (file:// has no
// way to resolve a root-relative path). Pre-walking the body and
// replacing same-origin paths with data URIs makes the output
// self-contained.
//
// We skip `pn:img/<uuid>` (those have their own resolver pipeline) and
// anything that isn't same-origin (leave the URL; user chose it).

function isSameOriginSrc(src: string): boolean {
  if (src.startsWith('data:')) return false;
  // A blob: URL carries its creator's origin, so it would read as ours. It
  // never comes from a stored note body; leave it alone.
  if (src.startsWith('blob:')) return false;
  if (src.startsWith('pn:img/')) return false;
  if (src.startsWith('/')) return isSameOriginPath(src);
  try {
    const u = new URL(src, window.location.origin);
    return u.origin === window.location.origin;
  } catch {
    return false;
  }
}

function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/**
 * Fetch every same-origin `![alt](src)` image and replace with a data
 * URI. Anything that fails to fetch or isn't same-origin is left
 * untouched.
 *
 * @param maxTotalBytes optional cap - if inlining would push the body
 *   past this many bytes, skip the remaining images and leave them as
 *   URL refs. Useful for the burn payload's 32KB limit.
 */
export async function inlineSameOriginImages(
  body: string,
  maxTotalBytes?: number,
): Promise<string> {
  const pictures = markdownLinks(body, SRC_PICTURE);
  const seen = new Set<string>();
  const targets: string[] = [];
  for (const { target: src } of pictures) {
    if (seen.has(src)) continue;
    if (!isSameOriginSrc(src)) continue;
    seen.add(src);
    targets.push(src);
  }
  if (targets.length === 0) return body;

  const resolved = new Map<string, string>();
  await Promise.all(
    targets.map(async (src) => {
      try {
        const res = await fetch(src);
        if (!res.ok) return;
        const blob = await res.blob();
        const dataUri = await blobToDataUri(blob);
        // Reject non-image responses (e.g. an SPA 200 HTML fallback for a missing
        // asset path) so the original ref stays untouched instead of turning
        // into an invalid `data:text/html` URI that fails image sanitization.
        if (!/^data:image\//i.test(dataUri)) return;
        resolved.set(src, dataUri);
      } catch {
        // Silent - leave the URL ref in place.
      }
    }),
  );

  if (resolved.size === 0) return body;

  let projected = body.length;
  return replaceMatches(body, pictures, ({ index, end, target: src }) => {
    const data = resolved.get(src);
    if (!data) return null;
    const delta = data.length - src.length;
    if (maxTotalBytes !== undefined && projected + delta > maxTotalBytes) {
      return null; // would overflow the cap - keep the URL ref
    }
    projected += delta;
    return body.slice(index, end).replace(src, data);
  });
}

// Spec: packages/web/worker.ts (RASTER_TYPES, the types the icon route serves)
const INLINE_ICON_URI = /^data:image\/(?:x-icon|vnd\.microsoft\.icon|png|jpeg|gif|webp);base64,[A-Za-z0-9+/]*={0,2}$/;

/** The domain an icon address names, or null when its escape is malformed:
 *  a picture address that a note spells can end the same way as an icon
 *  address, and it is not this function's to read. */
function faviconDomain(encoded: string): string | null {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

/**
 * Inline `/favicon?domain=...` images in rendered HTML as data URIs.
 * Used by the HTML export and print paths so files are self-contained.
 * No-op if no favicon images are present in the HTML.
 */
export async function inlineRenderedFavicons(html: string): Promise<string> {
  const re = /src="[^"]*\/favicon\?domain=([^"]+)"/g;
  const domains = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const domain = faviconDomain(m[1]!);
    if (domain !== null) domains.add(domain);
  }
  // With Website icons off the renderer drew no icon, so a match is a picture
  // the note chose: never ask our Worker to look up its domain.
  if (domains.size === 0 || !getFavicons()) return html;

  const resolved = new Map<string, string>();
  await Promise.all(
    [...domains].map(async (domain) => {
      try {
        const res = await fetch(faviconUrl(domain));
        if (!res.ok) return;
        const blob = await res.blob();
        const dataUri = await blobToDataUri(blob);
        // Written into `src="..."` as it is, so it has to be one of the
        // raster types the Worker serves and plain base64: a type that holds a
        // quote would otherwise end the attribute and add markup to the export.
        if (!INLINE_ICON_URI.test(dataUri)) return;
        resolved.set(domain, dataUri);
      } catch {
        // Silent - leave the URL ref.
      }
    }),
  );

  const inlined = resolved.size === 0
    ? html
    : html.replace(
        /src="[^"]*\/favicon\?domain=([^"]+)"/g,
        (match: string, encoded: string) => {
          const domain = faviconDomain(encoded);
          const dataUri = domain === null ? undefined : resolved.get(domain);
          if (!dataUri) return match;
          return `src="${dataUri}"`;
        },
      );

  // Drop renderer-emitted link favicons that could not be inlined: exported
  // HTML and print views lock scripts and network behind CSP (`default-src
  // 'none'`), so `onerror` cannot hide an unresolved `/favicon` and it would
  // otherwise print as an empty broken-image box beside the link.
  return inlined.replace(/<img class="pn-favicon" src="[^"]*\/favicon\?domain=[^"]*"[^>]*\/?>/g, '');
}
