import { bytesToHex, entropyToPhrase, hexToBytes, isValidPhrase, phraseToEntropy } from '@notes/shared';
import { APP_ORIGIN, isApexHost } from './hosts';

/**
 * The QR holds `PNQR1-` and the phrase's entropy in hex: no link, so no app opens
 * it and no URL puts the phrase in browser history. A `#phrase=` fragment (old QR)
 * never signs in: it is already in history, and a stranger's link could sign in.
 */

const CODE_PREFIX = 'PNQR1-';
// 12, 15, 18, 21 or 24 words: 16 to 32 bytes of entropy in 4-byte steps.
const CODE_RE = /^PNQR1-((?:[0-9A-F]{8}){4,8})$/;

/** The content of the sign-in QR for a valid phrase. */
export function buildSignInCode(phrase: string): string {
  const words = phrase.trim().replace(/\s+/g, ' ');
  return CODE_PREFIX + bytesToHex(phraseToEntropy(words)).toUpperCase();
}

/** True when a fragment carries a phrase the way the old prompt read one. */
function hasPhraseFragment(hash: string): boolean {
  return hash.includes('phrase=');
}

/** The phrase a `#phrase=` fragment holds, or null. */
function phraseOfFragment(hash: string): string | null {
  const raw = new URLSearchParams(hash.replace(/^#/, '')).get('phrase');
  if (!raw) return null;
  // Tolerate `+`, `%20` and double spaces.
  const phrase = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  return isValidPhrase(phrase) ? phrase : null;
}

/**
 * Clears a `#phrase=` fragment from the address bar; true when it held a valid
 * phrase, so App.tsx can say what history kept. Never returns the phrase. An
 * invalid fragment is cleared too and answers false. Safe on every mount.
 */
export function dropPhraseFragment(): boolean {
  if (typeof window === 'undefined') return false;
  const hash = window.location.hash;
  if (!hasPhraseFragment(hash)) return false;
  // Some sandboxed web views block replaceState. Leaving the phrase in the
  // address bar (and the Referer of a link click) is worse than a reload.
  const cleanUrl = '/' + window.location.pathname.replace(/^\/+/, '') + window.location.search;
  try {
    history.replaceState(null, '', cleanUrl);
  } catch {
    window.location.replace(new URL(cleanUrl, window.location.href).href);
    return false;
  }
  return phraseOfFragment(hash) !== null;
}

/**
 * The apex never signs in from a phrase fragment nor passes one on: the browser
 * keeps any URL it visits, so a forwarded phrase would enter history again. The
 * fragment is cleared and the page leaves for the app host's sign-in screen;
 * true when leaving, so the caller renders nothing.
 */
export function dropApexPhraseFragment(): boolean {
  if (typeof window === 'undefined' || !isApexHost()) return false;
  if (!hasPhraseFragment(window.location.hash)) return false;
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch {
    /* the navigation below replaces this entry anyway */
  }
  window.location.replace(`${APP_ORIGIN}/`);
  return true;
}

/**
 * The phrase in what the in-app scanner decoded, or null. Reads, in order:
 *   - `PNQR1-<hex entropy>`, the QR of `buildSignInCode`.
 *   - An http(s) link with a `#phrase=` fragment, on any host (older QRs).
 *   - The bare words, the oldest QRs.
 */
export function extractPhraseFromScan(decoded: string): string | null {
  if (!decoded) return null;
  const trimmed = decoded.trim();

  const code = CODE_RE.exec(trimmed);
  if (code?.[1]) return entropyToPhrase(hexToBytes(code[1]));

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const hash = new URL(trimmed).hash;
      if (hasPhraseFragment(hash)) {
        const phrase = phraseOfFragment(hash);
        if (phrase) return phrase;
      }
    } catch {
      /* not a parseable URL - fall through to the bare words */
    }
  }

  const phrase = trimmed.toLowerCase().replace(/\s+/g, ' ');
  return isValidPhrase(phrase) ? phrase : null;
}
