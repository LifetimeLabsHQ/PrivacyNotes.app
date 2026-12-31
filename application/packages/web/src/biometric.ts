// Biometric unlock: AES-GCM phrase wrapping behind a biometric prompt, through
// WebAuthn on the web or the OS authenticator in the native app (its webview has
// no WebAuthn platform authenticator). The stored credential id records which
// gate wrapped a blob, so an unlock prompts the way the enrollment did.

// Bound key: HKDF over the passkey's PRF output in a browser, a key the secure hardware
// releases only after the check natively; else nothing enrolls. An older unbound record
// keeps its raw key beside the blob, so storage alone opens it (`isBiometricKeyBound`).

// Also PIN-based phrase wrapping (PBKDF2, convenience only). Note encryption is
// untouched: this module only wraps the stored phrase.

import { base64ToBytes, bytesToBase64url, base64urlToBytes } from '@notes/shared';
import { tabSecrets } from './trustStorage';
import { settleStoredSession } from './sessionSeal';
import { signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';
import { settingsLocalKey } from './settingsLocalKey';
import { buf, prfOutput, prfResultsOf, type PublicKeyCredentialRequestOptionsWithHints } from './webauthn';
import { BIO_CREDENTIAL_ID, BIO_ENROLLMENT, BIO_IV, BIO_WRAPPED, BIO_WRAP_KEY, NATIVE_CREDENTIAL_ID, PHRASE_CHANGE_KEY, PHRASE_STORAGE_KEY, PIN_WRAPPED, aesGcmDecrypt, aesGcmEncrypt, commitBoundEnrollment, enrollmentStamp, hasBiometricCredential, hasStoredPhrase, invokeTauri, isBiometricKeyBound, nativeKeyDelete, readEnrollment, removeBiometricCredential, unwrapStoredPhrase } from './biometric/storage';
import type { BiometricEnrollResult, BiometricUnlockResult, BoundEnrollment, NativeBoundEnrollment } from './biometric/storage';
import { assertWithPrf, buildBoundEnrollment, createWebCredential, markNoPrfHere, noPrfHere, promptFailure, signalCredentialGone, unlockBound } from './biometric/webAuthn';
import { biometricKeyInSoftware, buildNativeEnrollment, canUseNativeBiometric, enrollNative, nativeKeyCreate, unlockNativeBound, unlockNativePresence } from './biometric/nativeKey';
import type { NativeKey } from './biometric/nativeKey';
import { hasPinWrappedPhrase, removePinWrappedPhrase } from './biometric/pinWrap';

export { aesGcmEncrypt, aesGcmDecrypt, invokeTauri, hasBiometricCredential, isBiometricKeyBound, removeBiometricCredential, hasStoredPhrase, noPrfHere, biometricKeyInSoftware, hasPinWrappedPhrase, removePinWrappedPhrase };
export type { BiometricEnrollResult, BiometricUnlockResult };
export { setUpBiometricAgain, canSetUpBiometricAgain, shouldOfferBinding, answerBindingOffer, browserPresenceGateBesidePin, dropPresenceGateBesidePin, presenceGateRemovedNotice, dismissPresenceGateNotice, onPresenceGateNoticeChange } from './biometric/presenceGate';
export type { BiometricSetUpAgainResult } from './biometric/presenceGate';
export { buildPinWrap, storeBuiltPinWrap, sealedLocalPinWrap, openPinWrapBlob, pinWrapStamp, hasSamePinWrap, sealLocalPinWrap, localPinWrapSealed, localPinWrapOpens, hydrateLocalPinWrap, unwrapPhraseWithPin, pinWrapIsPasscode } from './biometric/pinWrap';
export type { PinWrapBlob, PinWrapUnavailable, ReplacedPinWrap } from './biometric/pinWrap';

// ── Feature detection ───────────────────────────────────────────

/**
 * Can this device support biometric unlock? True when either gate is usable:
 * the OS authenticator (native app) or a WebAuthn platform authenticator (web).
 */
export async function canUseBiometric(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (await canUseNativeBiometric()) return true;
  if (!window.PublicKeyCredential) return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/**
 * Enroll biometric unlock: a passkey whose PRF output gives the wrap key (web),
 * or a key the secure hardware holds (native). Where neither can bind, nothing
 * is stored. The OS prompt renders both strings, so callers pass them
 * translated (this module has no i18n access).
 */
export async function enrollBiometric(
  phrase: string,
  reason: string,
  cancelLabel: string,
): Promise<BiometricEnrollResult> {
  const since = signInStamp();
  try {
    if (await canUseNativeBiometric()) return await enrollNative(phrase, reason, cancelLabel, since);

    const startedFrom = enrollmentStamp();
    const made = await createWebCredential();
    if (made.kind === 'cancelled') {
      return { ok: false, reason: 'user_cancelled', message: 'Credential creation was canceled.' };
    }
    const newId = bytesToBase64url(made.credentialId);
    const changed = { ok: false, reason: 'changed', message: 'Enrolled in another tab.' } as const;
    // From here a credential exists; any failure tells the provider it is unused.
    try {
      // No PRF from this browser or passkey provider: nothing is stored, and
      // the passkey is told gone. The mark keeps the Lock tab from offering a
      // set-up-again that could only fail the same way.
      if (made.kind === 'presence') {
        signalCredentialGone(newId);
        markNoPrfHere();
        return { ok: false, reason: 'no_prf', message: 'This browser gave no PRF output.' };
      }
      const record = await buildBoundEnrollment(phrase, made);
      // Another tab enrolled while this prompt was up: its enrollment stands.
      if (enrollmentStamp() !== startedFrom) {
        signalCredentialGone(newId);
        return changed;
      }
      if (!commitBoundEnrollment(record, since, startedFrom)) throw new Error('This device could not store biometric unlock.');
      return { ok: true };
    } catch (err) {
      signalCredentialGone(newId);
      throw err;
    }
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

// ── The phrase change: a record for the new phrase, prepared before ──
// Each door is proven to open before the server changes anything and stored after it
// answered: a failed change leaves every door as it was, a landed one never leaves the
// device without one. A browser presence gate or an unbindable device gets no record.

/** A biometric record for a new phrase, proven to open, stored nowhere yet.
 *  Plain JSON, so the handover record can keep it (phraseChange.ts). */
export type PreparedBiometric =
  | { kind: 'prf'; record: BoundEnrollment; startedFrom: string }
  | { kind: 'native'; record: NativeBoundEnrollment; previousHandle: string | null; startedFrom: string };

export type BiometricPrepareResult =
  /** `prepared` is null when this device holds no biometric record. */
  | { ok: true; prepared: PreparedBiometric | null }
  /** `cannot_bind`: the record is a presence gate that cannot become bound. */
  | { ok: false; reason: 'user_cancelled' | 'cannot_bind' | 'error'; message: string };

/** Build this device's biometric record again for `phrase`, store nothing. */
export async function prepareBiometricForPhrase(phrase: string, reason: string, cancelLabel: string): Promise<BiometricPrepareResult> {
  const startedFrom = enrollmentStamp();
  const record = readEnrollment();
  const cancelled = { ok: false, reason: 'user_cancelled', message: 'Biometric verification was canceled.' } as const;
  try {
    if (record?.v === 1) {
      const salt = base64ToBytes(record.prfSalt);
      const assertion = await assertWithPrf(base64urlToBytes(record.credentialId), salt);
      const output = assertion ? prfOutput(prfResultsOf(assertion)?.results?.first) : null;
      if (!output) return cancelled;
      const built = await buildBoundEnrollment(phrase, { kind: 'prf', credentialId: base64urlToBytes(record.credentialId), salt, output });
      return { ok: true, prepared: { kind: 'prf', record: built, startedFrom } };
    }
    const cannotBind = { ok: false, reason: 'cannot_bind', message: 'This biometric unlock cannot be bound.' } as const;
    if (!record) {
      let credentialId: string | null;
      try {
        credentialId = localStorage.getItem(BIO_WRAPPED) !== null ? localStorage.getItem(BIO_CREDENTIAL_ID) : null;
      } catch {
        credentialId = null;
      }
      if (!credentialId) return { ok: true, prepared: null };
      if (credentialId !== NATIVE_CREDENTIAL_ID) return cannotBind;
    }
    let made: NativeKey;
    try {
      made = await nativeKeyCreate(reason, cancelLabel);
    } catch (failure) {
      if (failure === 'cancelled') return cancelled;
      if (!record && failure === 'unsupported') return cannotBind;
      return { ok: false, reason: 'error', message: 'Biometric unlock could not be set up on this device.' };
    }
    try {
      const built = await buildNativeEnrollment(phrase, made);
      return { ok: true, prepared: { kind: 'native', record: built, previousHandle: record?.handle ?? null, startedFrom } };
    } catch (err) {
      nativeKeyDelete(made.handle);
      throw err;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotAllowedError') return cancelled;
    return { ok: false, reason: 'error', message: err instanceof Error ? err.message : 'Biometric unlock could not be prepared.' };
  }
}

/**
 * Store a prepared record after the server took the change. False, storing
 * nothing, when another tab changed the enrollment or the store refused; the
 * caller then removes the old record, which wraps the replaced phrase. Throws
 * when a sign-out began at `since`.
 */
export function commitPreparedBiometric(prepared: PreparedBiometric, since: SignInStamp): boolean {
  // A handover record an older version wrote can hold a presence gate with
  // its raw key: it is never stored, and the caller removes the old record.
  if (prepared.kind !== 'prf' && prepared.kind !== 'native') return false;
  let stands = false;
  try {
    stands = commitBoundEnrollment(prepared.record, since, prepared.startedFrom);
  } finally {
    if (prepared.kind === 'native') {
      if (!stands) nativeKeyDelete(prepared.record.handle);
      else if (prepared.previousHandle && prepared.previousHandle !== prepared.record.handle) nativeKeyDelete(prepared.previousHandle);
    }
  }
  return stands;
}

/** Throw away a prepared record that will not be stored: a native one's new
 *  hardware key goes. A hint, never awaited. */
export function discardPreparedBiometric(prepared: PreparedBiometric): void {
  if (prepared.kind === 'native') nativeKeyDelete(prepared.record.handle);
}

/**
 * Prompt through whichever gate enrolled this device, then unwrap the phrase.
 * Callers pass both prompt strings translated: the OS renders them, and this
 * module has no i18n access.
 */
export async function unlockWithBiometric(
  reason: string,
  cancelLabel: string,
): Promise<string | null> {
  const result = await unlockWithBiometricDetailed(reason, cancelLabel);
  return result.phrase;
}

export async function unlockWithBiometricDetailed(
  reason: string,
  cancelLabel: string,
): Promise<BiometricUnlockResult> {
  // An answer is good only for the enrollment it was asked of. Another tab can
  // remove it, replace it or sign out while the prompt is up; the answer then
  // opens nothing and removes nothing.
  const since = signInStamp();
  const startedFrom = enrollmentStamp();
  const current = () => enrollmentStamp() === startedFrom && !signedOutSince(since);
  const record = readEnrollment();
  if (record?.v === 2) return unlockNativeBound(record, reason, cancelLabel, since, current);
  if (record) return unlockBound(record, current);

  let credIdB64: string | null, wrapKeyB64: string | null, ivB64: string | null, wrappedB64: string | null;
  try {
    credIdB64 = localStorage.getItem(BIO_CREDENTIAL_ID);
    wrapKeyB64 = localStorage.getItem(BIO_WRAP_KEY);
    ivB64 = localStorage.getItem(BIO_IV);
    wrappedB64 = localStorage.getItem(BIO_WRAPPED);
  } catch {
    return { phrase: null, failure: 'cancelled' };
  }

  if (!credIdB64 || !wrapKeyB64 || !ivB64 || !wrappedB64) return { phrase: null, failure: 'cancelled' };

  // Enrolled against the OS authenticator: no credential to assert, the
  // prompt itself is the gate.
  if (credIdB64 === NATIVE_CREDENTIAL_ID) {
    return unlockNativePresence({ wrapKeyB64, ivB64, wrappedB64 }, reason, cancelLabel, since, startedFrom, current);
  }
  try {
    const credentialId = base64urlToBytes(credIdB64);
    const getOptions: PublicKeyCredentialRequestOptionsWithHints = {
      rpId: window.location.hostname,
      challenge: buf(crypto.getRandomValues(new Uint8Array(32))),
      allowCredentials: [{ id: buf(credentialId), type: 'public-key' }],
      userVerification: 'required',
      hints: ['client-device'],
    };
    const assertion = (await navigator.credentials.get({
      publicKey: getOptions,
    })) as PublicKeyCredential | null;
    if (!assertion) return { phrase: null, failure: 'cancelled' };
  } catch (err) {
    return { phrase: null, failure: promptFailure(err) };
  }
  let phrase: string;
  try {
    phrase = await unwrapStoredPhrase(wrapKeyB64, ivB64, wrappedB64);
  } catch {
    return { phrase: null, failure: 'unopened' };
  }
  return current() ? { phrase } : { phrase: null, failure: 'cancelled' };
}

/**
 * Removes the wrapped doors an older bundle's sign-out left, which would sign
 * the account back in from the lock screen. Only on proof of a sign-out: a
 * notice, and no phrase at rest, session or settings cache (an armed app lock
 * keeps its cache). A read that throws keeps them.
 */
export function dropDoorsLeftBySignOut(): boolean {
  if (!hasBiometricCredential() && !hasPinWrappedPhrase()) return false;
  try {
    if (signInStamp().announced === null) return false;
    if (localStorage.getItem(settingsLocalKey()) !== null) return false;
    for (const store of [localStorage, tabSecrets, sessionStorage]) {
      if (store.getItem(PHRASE_STORAGE_KEY) !== null) return false;
      for (let i = 0; i < store.length; i++) {
        if (store.key(i)?.startsWith('sb-')) return false;
      }
    }
  } catch {
    return false;
  }
  removeBiometricCredential('signed-out-doors');
  removePinWrappedPhrase();
  return true;
}

/** Enabling app lock strips the stored phrase: from then on the ONLY
 *  door back into the session is a PIN or biometric unlock. */
export function removeStoredPhrase(): void {
  try { localStorage.removeItem(PHRASE_STORAGE_KEY); } catch { /* */ }
  try { tabSecrets.removeItem(PHRASE_STORAGE_KEY); } catch { /* */ }
  // Strip any unprompted phrase envelope from a pending phrase-change handover
  // so arming App Lock leaves no device-wrapped phrase on disk (THREAT_MODEL.md).
  for (const store of [localStorage, tabSecrets]) {
    try {
      const raw = store.getItem(PHRASE_CHANGE_KEY);
      if (!raw) continue;
      const rec = JSON.parse(raw) as Record<string, unknown> | null;
      if (rec && typeof rec === 'object' && rec.phrase != null) {
        store.setItem(PHRASE_CHANGE_KEY, JSON.stringify({ ...rec, phrase: null }));
      }
    } catch { /* ignore unreadable handover or unavailable store */ }
  }
  // The settings write that arms the lock comes after this in some paths;
  // it settles the session again (userSettings.ts writeLocal).
  settleStoredSession();
}

// ── Cross-tab sync ──────────────────────────────────────────────

export function onWrappedBlobChange(callback: () => void): () => void {
  const keys = new Set([BIO_WRAPPED, BIO_CREDENTIAL_ID, BIO_ENROLLMENT, PIN_WRAPPED]);
  function handler(e: StorageEvent) {
    if (e.key && keys.has(e.key)) callback();
  }
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}
