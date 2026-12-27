/**
 * Text never chooses an asset address: a Windows network path would make the
 * app hand the account's NTLM response to that host. Only `resolveTauriAsset`
 * and `resolveLoneTauriAsset` (`desktopFolder.ts`) issue one. Renderers refuse the rest.
 */

import { isDemoMode } from '../demo.ts';
import { APEX_ORIGIN } from '../hosts.ts';

/** The Website icons switch, read when asked. Not `getFavicons()`: importing
 *  `theme.ts` reads storage at load, which crashes every module that reaches
 *  this one outside a browser. Same key and default as `FAVICONS_KEY` and
 *  `getStoredFavicons` in `theme.ts`, which writes it on every change;
 *  A test flips it through `setFavicons`, so a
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

// Worker routes also answer on the apex and app subdomains. The Worker
// redirects trailing slashes before serving the icon.
function isIconPath(url: URL) {
  return /^\/favicon\/*$/.test(url.pathname);
}

function blockedRoute(src: string): boolean {
  const own = typeof location === 'undefined' ? APEX_ORIGIN : location.origin;
  let url: URL;
  try {
    url = new URL(src.trim(), own + '/');
  } catch {
    return false;
  }
  const icon = isIconPath(url);
  if (icon) {
    if (!isDemoMode() && faviconsOn()) return false;
  } else if (!/^\/(?:badge|go|dl|clip-fetch)(?:\/|$)/.test(url.pathname)) return false;
  if (url.origin === own) return true;
  const apex = new URL(APEX_ORIGIN).hostname;
  const host = url.hostname.replace(/\.$/, '');
  return (url.protocol === 'http:' || url.protocol === 'https:') && (host === apex || host.endsWith('.' + apex));
}

/** True when a picture may load `src`: anything that is not an asset
 *  address, or an asset address the folder resolver made. Our icon route
 *  (`/favicon?domain=`) is refused while Website icons are off, because the
 *  note would choose the domain the Worker looks up. */
export function allowedImageSource(src: string): boolean {
  if (blockedRoute(src)) return false;
  return !isAssetSource(src) || issued.has(src);
}
