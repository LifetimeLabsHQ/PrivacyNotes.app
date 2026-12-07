/**
 * Which desktop asset addresses a picture may load (beta issue 86).
 *
 * The asset protocol serves a file from disk by its path, and the path is the
 * address: `asset://localhost/<path>` on macOS and Linux,
 * `http://asset.localhost/<path>` on Windows and Android. A note, a vault
 * item or a calendar event could spell one, and the app loaded it, a Windows
 * network path (`\\host\share`) included, which connects to that host and
 * hands it the account's NTLM response. So text never chooses an asset
 * address: only `resolveTauriAsset` in `fileAccess.ts` makes one, for a path
 * it checked stays inside the opened Markdown folder, and
 * `resolveLoneTauriAsset` for a picture beside a file opened on its own,
 * which the app checked natively; each records the address it hands out here. The editor's image node (`EncryptedImage.tsx`)
 * and the renderer (`sanitizeImageSrc` for a Markdown picture, `cleanEditorHtml`
 * for every loading attribute of a raw HTML block, both in `markdownRender.ts`)
 * refuse every other one. A style kept in a raw HTML block names no address
 * at all (`CSS_ADDRESS_FN` there).
 * Spec: docs/internal/specs/markdown-folder.md (section 8, media)
 *
 * The same gate keeps a picture off our own icon route (`/favicon?domain=`)
 * while Website icons are off: the note would choose the domain the Worker
 * looks up, which the switch promises not to happen.
 */

import { APEX_ORIGIN } from '../hosts';

/** The Website icons switch, read when asked. Not `getFavicons()`: importing
 *  `theme.ts` reads storage at load, which crashes every module that reaches
 *  this one outside a browser. Same key and default as `FAVICONS_KEY` and
 *  `getStoredFavicons` in `theme.ts`, which writes it on every change;
 *  `tests/iconRoutePicture.test.ts` flips it through `setFavicons`, so a
 *  renamed key fails there. */
function faviconsOn(): boolean {
  try {
    return localStorage.getItem('privacynotes.favicons') !== '0';
  } catch {
    return true;
  }
}

const issued = new Set<string>();

/** Record an address the folder resolver made. */
export function issueAssetUrl(url: string): string {
  issued.add(url);
  return url;
}

/**
 * True when `src` would load through the asset protocol. It is parsed the way
 * the web view reads it, so `//asset.localhost/x`, a backslash, a tab, upper
 * case or a percent-escaped dot in the host do not slip past.
 */
function isAssetSource(src: string): boolean {
  let url: URL;
  try {
    url = new URL(src.trim(), 'http://tauri.localhost/');
  } catch {
    return false;
  }
  if (url.protocol === 'asset:') return true;
  return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.replace(/\.$/, '') === 'asset.localhost';
}

/** True when `src` is our icon route, on the page's own origin or on the
 *  apex or any of its subdomains over http or https: the Worker answers
 *  `/favicon` on each of them (`faviconUrl` gives a native build the apex). */
function isIconRoute(src: string): boolean {
  const own = typeof location === 'undefined' ? APEX_ORIGIN : location.origin;
  let url: URL;
  try {
    url = new URL(src.trim(), own + '/');
  } catch {
    return false;
  }
  if (url.pathname !== '/favicon') return false;
  if (url.origin === own) return true;
  const apex = new URL(APEX_ORIGIN).hostname;
  const host = url.hostname.replace(/\.$/, '');
  return (url.protocol === 'http:' || url.protocol === 'https:') && (host === apex || host.endsWith('.' + apex));
}

/** True when a picture may load `src`: anything that is not an asset
 *  address, or an asset address the folder resolver made, and not our icon
 *  route while Website icons are off. */
export function allowedImageSource(src: string): boolean {
  if (!faviconsOn() && isIconRoute(src)) return false;
  return !isAssetSource(src) || issued.has(src);
}
