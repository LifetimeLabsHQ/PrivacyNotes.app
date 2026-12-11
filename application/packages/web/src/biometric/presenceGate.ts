import { bytesToBase64url } from '@notes/shared';
import { detectPlatform } from '../devices';
import { signInStamp } from '../liveSignIn';
import { hasPinWrappedPhrase } from './pinWrap';
import { BIND_OFFER_ANSWERED, BIO_CREDENTIAL_ID, BIO_WRAP_KEY, NATIVE_CREDENTIAL_ID, PRESENCE_GATE_REMOVED, commitBoundEnrollment, enrollmentStamp, hasBiometricCredential, isBiometricKeyBound, presenceNoticeListeners, readEnrollment, removeBiometricCredential } from './storage';
import { browserOffersPrf, buildBoundEnrollment, createWebCredential, markNoPrfHere, noPrfHere, signalCredentialGone } from './webAuthn';

export type BiometricSetUpAgainResult =
  | { ok: true }
  | { ok: false; reason: 'user_cancelled' | 'changed' | 'no_prf' | 'error'; message: string };

/**
 * Replace an unbound browser enrollment with a bound one. The old one keeps
 * working until the new record is written, read back and proven to open; any
 * failure leaves it as it was. The gone-passkey signal is only a hint.
 */
export async function setUpBiometricAgain(phrase: string): Promise<BiometricSetUpAgainResult> {
  const since = signInStamp();
  const startedFrom = enrollmentStamp();
  const oldId = (() => {
    try { return localStorage.getItem(BIO_CREDENTIAL_ID); } catch { return null; }
  })();
  try {
    const made = await createWebCredential();
    if (made.kind === 'cancelled') {
      return { ok: false, reason: 'user_cancelled', message: 'Credential creation was canceled.' };
    }
    if (made.kind === 'presence') {
      signalCredentialGone(bytesToBase64url(made.credentialId));
      markNoPrfHere();
      return { ok: false, reason: 'no_prf', message: 'This browser gave no PRF output.' };
    }
    const newId = bytesToBase64url(made.credentialId);
    // From here a credential exists; any failure tells the provider it is unused.
    try {
      const record = await buildBoundEnrollment(phrase, made);
      // Another tab changed the enrollment while this prompt was up; this tab
      // follows it and writes nothing.
      if (enrollmentStamp() !== startedFrom) {
        signalCredentialGone(newId);
        return { ok: false, reason: 'changed', message: 'The enrollment changed in another tab.' };
      }
      if (!commitBoundEnrollment(record, since, startedFrom)) {
        signalCredentialGone(newId);
        return { ok: false, reason: 'error', message: 'This device could not store biometric unlock.' };
      }
    } catch (err) {
      signalCredentialGone(newId);
      throw err;
    }
    if (oldId && oldId !== NATIVE_CREDENTIAL_ID) signalCredentialGone(oldId);
    return { ok: true };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotAllowedError') {
      return { ok: false, reason: 'user_cancelled', message: 'Biometric verification was canceled.' };
    }
    return {
      ok: false,
      reason: 'error',
      message: err instanceof Error ? err.message : 'Unknown error during biometric enrollment.',
    };
  }
}

/**
 * Whether the Lock tab offers "Set up again": a browser enrollment that is not
 * bound. The native apps convert on their next unlock instead (D5).
 */
export function canSetUpBiometricAgain(): boolean {
  if (detectPlatform() !== 'web') return false;
  if (!hasBiometricCredential() || isBiometricKeyBound()) return false;
  if (noPrfHere()) return false;
  try {
    return localStorage.getItem(BIO_CREDENTIAL_ID) !== NATIVE_CREDENTIAL_ID;
  } catch {
    return false;
  }
}

/**
 * Whether the Lock tab asks to set biometric unlock up again: an unbound
 * browser enrollment, a browser that says its passkeys have PRF, and no
 * earlier answer here. The provider can still lack PRF where the browser has
 * it; the set-up-again then says so and the ask does not return.
 */
export async function shouldOfferBinding(): Promise<boolean> {
  if (!canSetUpBiometricAgain()) return false;
  try {
    if (localStorage.getItem(BIND_OFFER_ANSWERED) !== null) return false;
  } catch {
    return false;
  }
  return browserOffersPrf();
}

/** Remembers on this device that the ask was answered, either way. */
export function answerBindingOffer(): void {
  try {
    localStorage.setItem(BIND_OFFER_ANSWERED, '1');
  } catch {
    /* the ask comes back on the next visit */
  }
}

/** Whether a browser presence gate (not native, not bound) sits beside the PIN
 * or passcode wrap: its raw key lies by the phrase, so a storage copy passes it.
 * While this holds the lock screen does not start the fingerprint prompt by
 * itself, so the PIN, typed once, proves the wrap opens before the gate goes.
 */
export function browserPresenceGateBesidePin(): boolean {
  let credentialId: string | null;
  try {
    if (localStorage.getItem(BIO_WRAP_KEY) === null) return false;
    credentialId = localStorage.getItem(BIO_CREDENTIAL_ID);
  } catch {
    return false;
  }
  if (!credentialId || credentialId === NATIVE_CREDENTIAL_ID) return false;
  if (readEnrollment()) return false;
  return hasPinWrappedPhrase();
}

/**
 * Remove that gate, only after the PIN or passcode opened the wrap, so the
 * door that stays is one the person just used. Check and removal are one
 * synchronous block, so another tab cannot take the PIN wrap between them.
 * A gate that is the only door stays. Answers whether it removed one.
 */
export function dropPresenceGateBesidePin(): boolean {
  if (!browserPresenceGateBesidePin()) return false;
  let credentialId: string | null = null;
  try {
    credentialId = localStorage.getItem(BIO_CREDENTIAL_ID);
  } catch { /* checked above */ }
  removeBiometricCredential('presence-dropped');
  try {
    localStorage.setItem(PRESENCE_GATE_REMOVED, '1');
  } catch {
    /* the Lock tab still shows biometric unlock as off */
  }
  for (const fn of presenceNoticeListeners) fn();
  if (credentialId) signalCredentialGone(credentialId);
  return true;
}

/** Whether the banner about a removed presence gate shows. */
export function presenceGateRemovedNotice(): boolean {
  try {
    return localStorage.getItem(PRESENCE_GATE_REMOVED) !== null;
  } catch {
    return false;
  }
}

export function dismissPresenceGateNotice(): void {
  try {
    localStorage.removeItem(PRESENCE_GATE_REMOVED);
  } catch {
    /* it shows again on the next start */
  }
  for (const fn of presenceNoticeListeners) fn();
}

export function onPresenceGateNoticeChange(fn: () => void): () => void {
  presenceNoticeListeners.add(fn);
  return () => { presenceNoticeListeners.delete(fn); };
}
