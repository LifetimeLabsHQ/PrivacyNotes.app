/**
 * Gate in front of the native OAuth callback: a privacynotes:// URL is trusted
 * only once, soon after this install began a sign-in. Fails closed: a refusal
 * costs one retry, a foreign one accepted hands the device to another account.
 */

export type OAuthPendingVerdict = 'ok' | 'missing' | 'stale';

export interface PendingStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const PENDING_KEY = 'privacynotes.oauth.pending';

// Long enough for an account picker plus a second factor; a flow that takes
// longer is refused as stale and lands on the retry screen, never in a hang.
export const OAUTH_PENDING_TTL_MS = 10 * 60 * 1000;

// Two homes for the marker. This variable serves the warm and resume paths even
// when storage throws. Plain localStorage (never trustAwareStorage: the marker
// predates any trust decision and must survive a restart) serves the cold
// start, as Android can kill the process while the browser is open.
let inMemory: number | null = null;

function defaultStore(): PendingStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Record that this install just started an OAuth sign-in. */
export function markOAuthPending(
  store: PendingStore | null = defaultStore(),
  now: number = Date.now(),
): void {
  inMemory = now;
  try {
    store?.setItem(PENDING_KEY, String(now));
  } catch {
    // The in-memory copy still serves the warm path.
  }
}

/**
 * Take the marker, if any, and say whether a callback arriving now may be
 * trusted. Synchronous by contract: the handler calls it before its first
 * await, so two deliveries of one URL cannot both pass. Both copies are
 * cleared whatever the verdict.
 */
export function consumeOAuthPending(
  store: PendingStore | null = defaultStore(),
  now: number = Date.now(),
): OAuthPendingVerdict {
  const fromMemory = inMemory;
  inMemory = null;
  let fromStore: number | null = null;
  try {
    const raw = store?.getItem(PENDING_KEY);
    if (raw) {
      const n = Number(raw);
      fromStore = Number.isFinite(n) ? n : null;
    }
  } catch {
    // Unreadable reads as missing.
  }
  try {
    store?.removeItem(PENDING_KEY);
  } catch {
    // Nothing left to clear.
  }
  const started = fromMemory ?? fromStore;
  if (started === null) return 'missing';
  return now - started <= OAUTH_PENDING_TTL_MS ? 'ok' : 'stale';
}

/** Whether a provider sign-in this install started is still in time, without
 *  taking the marker. */
export function hasOAuthPending(store: PendingStore | null = defaultStore(), now: number = Date.now()): boolean {
  let started = inMemory;
  try {
    const raw = store?.getItem(PENDING_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n)) started = Math.max(started ?? 0, n);
  } catch {
    /* unreadable: the in-memory copy alone */
  }
  return started !== null && now - started <= OAUTH_PENDING_TTL_MS;
}

/**
 * Drop the marker without a verdict: a sign-in went live another way (the
 * phrase, a QR, a stored session), so a provider return that arrives later
 * belongs to a flow the person left, and is refused in silence as one this
 * install never asked for.
 */
export function dropOAuthPending(store: PendingStore | null = defaultStore()): void {
  inMemory = null;
  try {
    store?.removeItem(PENDING_KEY);
  } catch {
    // Nothing left to clear.
  }
}
