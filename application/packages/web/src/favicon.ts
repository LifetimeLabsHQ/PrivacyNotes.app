/**
 * Favicon utilities for vault items, proxied through our own Worker at
 * /favicon?domain=X so the browser never contacts a third party; the Worker
 * caches at the edge for 90 days. faviconQueue.ts throttles the client side.
 */

import { faviconLookupHost } from './faviconHost.ts';
import { detectPlatform } from './devices/platform.ts';
import { isDemoMode } from './demo.ts';
import { APEX_ORIGIN, usesOfficialServer } from './hosts.ts';

/**
 * Web: the same Worker answers /favicon. Native (Tauri, tauri://localhost) has
 * no Worker, so it calls the hosted proxy by absolute URL, and on another
 * server gets no icons: the lookup would send us every link's domain.
 */
const PROXY_ORIGIN = APEX_ORIGIN;

/**
 * A favicon URL for the domain (proxied through our Worker), or '' when there
 * is no point asking; callers treat '' as "no icon". The demo always gets '':
 * it promises that nothing leaves the browser, and a lookup would send every
 * link and login domain to our Worker and on to the icon source.
 */
export function faviconUrl(domain: string): string {
  if (isDemoMode()) return '';
  const d = faviconLookupHost(domain.trim().replace(/^www\./i, ''));
  if (!d) return '';
  const native = detectPlatform() !== 'web';
  if (native && !usesOfficialServer()) return '';
  const base = native ? PROXY_ORIGIN : '';
  return `${base}/favicon?domain=${encodeURIComponent(d)}`;
}

export function faviconUrlFromLink(href: string): string {
  if (!/^https?:\/\//i.test(href)) return '';
  try {
    return faviconUrl(new URL(href).hostname);
  } catch {
    return '';
  }
}

// Reject colon schemes without "//" (javascript:, data:, etc.) while allowing host:port (dotted host or localhost).
export const COLON_SCHEME_RE = /^(?!(?:localhost|(?:[a-z0-9-]+\.)+[a-z0-9-]+):\d+(?:[/?#]|$))[a-z][a-z0-9+.-]*:(?!\/\/)/i;

/** The host of a URL string, without `www.`; a bare domain reads as https. */
export function domainFromUrlString(raw: string): string {
  const s = raw.trim();
  if (!s || /[\r\n\t]/.test(s)) return '';
  if (COLON_SCHEME_RE.test(s)) return '';
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s);
  if (hasScheme && !/^https?:\/\//i.test(s)) return '';
  try {
    const u = new URL(hasScheme ? s : 'https://' + s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (u.username || u.password) return '';
    return u.hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
