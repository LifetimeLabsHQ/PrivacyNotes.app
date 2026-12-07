/** Error thrown when the server reports our device was revoked. The caller
 * (NotesView sync loop) catches this and invokes `forceSignOut`. */
export class DeviceRevokedError extends Error {
  constructor() {
    super('device_revoked');
    this.name = 'DeviceRevokedError';
  }
}

/** Error thrown when the Supabase session is expired or invalid.
 * The caller should show a re-auth prompt. */
export class SessionExpiredError extends Error {
  constructor() {
    super('session_expired');
    this.name = 'SessionExpiredError';
  }
}

/**
 * The server refused the sign-in for want of a CAPTCHA token.
 *
 * Extends SessionExpiredError on purpose: every existing `instanceof
 * SessionExpiredError` caller already does the right thing with it
 * (surface the re-auth path rather than treat it as offline), and the
 * sign-in screen narrows to this subtype when it needs to know that a
 * token specifically is what is missing.
 *
 * Every sign-in path attempts a tokenless handshake first and mounts
 * the Turnstile widget only when the server says a token is required
 * (the web-only gate in the link-pubkey edge function - natives are
 * never asked). That way the server's TURNSTILE_WEB_ENFORCE secret is
 * the single source of truth - flipping enforcement on does not
 * require a release.
 * Spec: docs/internal/design-decisions.md (Turnstile is web-only, enforced at link-pubkey)
 */
export class CaptchaRequiredError extends SessionExpiredError {
  constructor() {
    super();
    this.name = 'CaptchaRequiredError';
  }
}

/**
 * The server refused a session re-mint for want of QUOTA, not for want
 * of credentials: HTTP 429 / `over_request_rate_limit`.
 *
 * Deliberately NOT a SessionExpiredError subclass, unlike
 * CaptchaRequiredError above. Every `instanceof SessionExpiredError`
 * site routes to the re-auth prompt, and re-auth is the one thing that
 * cannot help here: signing out wipes the local session and the
 * sign-in that follows burns another anonymous sign-in against the
 * same cap. This is a third category - not "offline" (no verdict, stay
 * quiet), not "needs re-auth" (only the user can fix it), but "not
 * now" (nobody needs to do anything; it comes good on its own).
 *
 * Carries the server's own wording as its message because the
 * interactive sign-in path surfaces `err.message` verbatim.
 *
 * Anonymous sign-ins are capped per IP per hour and every re-mint
 * creates a brand new anonymous user, so a machine running several
 * browser profiles, or reloading through a session that has already
 * gone bad, exhausts the cap quickly.
 * Spec: docs/internal/design-decisions.md (rate-limited re-mint)
 */
export class RateLimitedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RateLimitedError';
  }
}

/**
 * True when a sign-in refusal is a quota refusal rather than a
 * credential problem. Kept as a pure predicate (and unit-tested) so
 * the classification cannot drift: it is the single thing standing
 * between "back off and retry" and a re-auth prompt that makes the
 * problem worse.
 *
 * Matches on three signals because GoTrue has reworded this before:
 * the HTTP status, the stable error code, and the message as a last
 * resort.
 */
export function isRateLimitError(
  err: { status?: number; code?: string; message?: string } | null | undefined,
): boolean {
  if (!err) return false;
  return (
    err.status === 429 ||
    err.code === 'over_request_rate_limit' ||
    /rate limit/i.test(err.message ?? '')
  );
}

/** Check if a Supabase error indicates an expired/invalid JWT. */
export function isAuthError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const msg = (err.message ?? '').toLowerCase();
  const code = err.code ?? '';
  return (
    code === '401' ||
    code === 'PGRST301' ||
    msg.includes('jwt expired') ||
    msg.includes('invalid jwt') ||
    msg.includes('jwt claim') ||
    msg.includes('token is expired') ||
    msg.includes('not authorized') ||
    msg.includes('invalid claim')
  );
}

/** A row-level-security refusal is an identity verdict, not a transient
 *  fault: the server is saying this session may not write these rows at
 *  all, so retrying the same rows - or walking the rest of the queue
 *  into the same wall, one console error per note - helps nobody. The
 *  live incident produced a thousand-error storm this way. Treated like
 *  an ownership loss: end the push quietly, rows stay dirty. */
export function isRlsError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return err.code === '42501' || (err.message ?? '').includes('row-level security');
}

/** A genuine account-level storage rejection of a note write. The quota
 * triggers RAISE with "Quota exceeded: ..."; the 90-day freeze RAISEs "Sync
 * frozen: ...". Both carry SQLSTATE 23514, so match on the message - this is
 * what drives the account-level "Storage full" banner. Also read by the
 * phrase change's re-encrypt pass (reencryptPass.ts). */
export function isQuotaError(err: { message?: string } | null): boolean {
  const msg = err?.message ?? '';
  return msg.includes('Quota exceeded') || msg.includes('Sync frozen');
}

/** True when the server refused a note write on the account's live item count cap
 *  rather than byte storage or the 90-day freeze. */
export function isNoteCountQuotaError(err: { message?: string } | null): boolean {
  return (err?.message ?? '').includes('Quota exceeded: note count');
}

/** A single note that breached the per-row size CHECK constraint
 * (notes_ciphertext_max_1mb). Shares SQLSTATE 23514 with the quota
 * triggers but is NOT an account-storage problem - this one note is too
 * big. Must route to the per-note retry banner, never the global
 * "Storage full" banner. */
export function isNoteTooLargeError(err: { code?: string; message?: string } | null): boolean {
  return err?.code === '23514' && !!err.message?.includes('notes_ciphertext_max_1mb');
}
