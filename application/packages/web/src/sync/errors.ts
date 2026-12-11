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
 * The server refused the sign-in for want of a CAPTCHA token. Extends
 * SessionExpiredError on purpose, so its `instanceof` callers surface
 * re-auth. Sign-in tries tokenless first; Turnstile mounts only when asked.
 */
export class CaptchaRequiredError extends SessionExpiredError {
  constructor() {
    super();
    this.name = 'CaptchaRequiredError';
  }
}

/**
 * Quota refusal of a re-mint (HTTP 429), not a credential one. Deliberately
 * not a SessionExpiredError: re-auth burns another anonymous sign-in against
 * the same per-IP cap. Its message is the server's wording, shown verbatim.
 */
export class RateLimitedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RateLimitedError';
  }
}

/**
 * True when a sign-in refusal is a quota refusal, not a credential one. It
 * alone separates "back off" from a re-auth prompt that makes it worse, so
 * it matches status, code and message: GoTrue has reworded this before.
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
