import type { Platform } from './devices';
import { OAUTH_APP_LINK_REDIRECT, OAUTH_DESKTOP_RETURN } from './authStorage';

/**
 * Native sign-in requires an HTTPS return address because another app
 * can claim a custom scheme and intercept the callback.
 */
export function nativeOAuthRedirect(platform: Platform): string {
  if (platform === 'desktop') return OAUTH_DESKTOP_RETURN;
  return OAUTH_APP_LINK_REDIRECT;
}

/**
 * The deep-link plugin also delivers opened Markdown files. Only the
 * requested callback may consume the sign-in marker.
 */
export function isOAuthCallbackUrl(rawUrl: string, platform: Platform): boolean {
  try {
    const url = new URL(rawUrl);
    const expected = new URL(nativeOAuthRedirect(platform));
    return url.origin === expected.origin && url.pathname === expected.pathname;
  } catch {
    return false;
  }
}
