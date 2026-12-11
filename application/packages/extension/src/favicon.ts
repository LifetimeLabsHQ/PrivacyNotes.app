/**
 * The site's icon from our own favicon proxy (`/favicon?domain=`, as the app's vault
 * does): our server fetches it, so the icon source never sees the browser. A build for
 * another server (WXT_FUNCTIONS_URL) asks nothing: its owner sends us no login domains.
 * Spec: docs/public/VERIFY.md (the /favicon request)
 */
import { faviconUrl } from '@web/favicon';
import { APEX_ORIGIN, isOfficialSyncUrl } from '@web/hosts';
import { FUNCTIONS_URL } from './config';

export function faviconOf(url: string): string | null {
  if (!/^https?:\/\//i.test(url)) return null;
  if (!isOfficialSyncUrl(FUNCTIONS_URL)) return null;
  const path = faviconUrl(displayHost(url));
  if (!path) return null;
  // The app on the web asks its own origin; the extension has none.
  return path.startsWith('/') ? `${APEX_ORIGIN}${path}` : path;
}

/** The host as a row shows it, without `www.`; the text itself when it is not an address. */
export function displayHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
