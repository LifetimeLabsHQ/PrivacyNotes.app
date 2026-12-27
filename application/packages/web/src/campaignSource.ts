/**
 * Partner and campaign attribution: `source` is where an account came from,
 * `channel` how the app was installed; both are written once at account
 * creation. This module only carries a well-formed word across an origin hop.
 */

import { detectPlatform } from './devices/platform';
import { detectDeviceOs } from './deviceFingerprint';

/** sessionStorage key, never localStorage: the word dies with the tab, and a durable
 *  tag on the app host is the artifact a hostile reader would screenshot. */
const KEY = 'privacynotes.src';

/** Max stored length. Mirrors the check constraint on account_origin. */
const MAX_LEN = 32;

/**
 * Shape check for a word arriving in a URL, or null. Membership is not decided
 * here: an unknown word travels and is dropped at the write, so a slug added in
 * the admin panel works without a deploy. Anything but a short plain word is
 * rejected, so a crafted URL cannot put arbitrary text into a request body or redirect.
 */
export function normalizeSource(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v.length === 0 || v.length > MAX_LEN) return null;
  return /^[a-z0-9-]+$/.test(v) ? v : null;
}

/**
 * How this build was installed. Baked in, never observed about the user. Coarse
 * on purpose: it can be sharpened later while today's value stays a correct
 * prefix (a row written `mac` stays true when `mac-appstore` arrives), but an
 * account created before it shipped cannot be recovered.
 */
export function detectChannel(): string {
  const platform = detectPlatform();
  if (platform === 'web') return 'web';
  if (platform === 'ios') return 'ios';
  if (platform === 'android') {
    return import.meta.env.VITE_ANDROID_DIST === 'direct' ? 'android-direct' : 'android-play';
  }
  const os = detectDeviceOs();
  if (os === 'macOS') return 'mac';
  if (os === 'Windows') return 'windows';
  if (os === 'Linux') return 'linux';
  return 'desktop';
}

/** The slug worker.ts injected after resolving the Referer header, if any. */
function injectedSource(): string | null {
  try {
    return document.querySelector('meta[name="pn-src"]')?.getAttribute('content') ?? null;
  } catch {
    return null;
  }
}

function session(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** The source held for this tab session, or null. */
export function getStoredSource(): string | null {
  const s = session();
  if (!s) return null;
  try {
    return normalizeSource(s.getItem(KEY));
  } catch {
    return null;
  }
}

/** Forget it. Called the moment the value reaches the server. */
export function clearStoredSource(): void {
  try {
    session()?.removeItem(KEY);
  } catch {
    /* private mode, or storage disabled - nothing to clear */
  }
}

/**
 * Read `?ref=` (or the referring site), store it, strip it from the address
 * bar. Runs on all three hosts, demo included: its "Sign up to unlock" hands
 * the visitor to the app host. First touch wins, so a later view cannot overwrite it.
 */
export function captureSource(): void {
  const s = session();
  if (!s) return;

  let url: URL;
  try {
    url = new URL(window.location.href);
  } catch {
    return;
  }

  const fromQuery = normalizeSource(url.searchParams.get('ref'));

  // Strip it whether or not it resolved, so a crafted or stale ref is
  // never shared, bookmarked or re-read on the next mount.
  if (url.searchParams.has('ref')) {
    url.searchParams.delete('ref');
    const qs = url.searchParams.toString();
    try {
      window.history.replaceState(
        window.history.state,
        '',
        `${url.pathname}${qs ? `?${qs}` : ''}${url.hash}`,
      );
    } catch {
      /* replaceState can throw in exotic embeddings; the value is captured either way */
    }
  }

  // First touch wins: never overwrite what this tab already holds.
  if (getStoredSource()) return;

  // The referring site is resolved in the Worker and injected as a meta tag,
  // so the raw referrer never reaches this code and never leaves the browser
  // (a referrer origin can name a person's employer).
  const resolved = fromQuery ?? normalizeSource(injectedSource());
  if (!resolved) return;
  try {
    s.setItem(KEY, resolved);
  } catch {
    /* storage full or blocked - attribution is best-effort by design */
  }
}

/**
 * Append the held source to the apex-to-app-host handoff URL. The two origins
 * do not share storage, so this is the only way the value crosses. Returns the
 * URL unchanged when there is nothing to carry.
 */
export function withSource(targetOrigin: string): string {
  const src = getStoredSource();
  return src ? `${targetOrigin}/?ref=${encodeURIComponent(src)}` : targetOrigin;
}
