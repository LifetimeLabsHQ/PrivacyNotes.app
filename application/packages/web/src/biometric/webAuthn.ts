import { bytesToBase64, base64ToBytes, bytesToBase64url, base64urlToBytes } from '@notes/shared';
import {
  buf,
  keyFromPrf,
  prfOutput,
  prfResultsOf,
  signalUnknownCredential,
  type PublicKeyCredentialCreationOptionsWithHints,
  type PublicKeyCredentialRequestOptionsWithHints,
} from '../webauthn';
import { BIND_NO_PRF, aesGcmDecrypt, aesGcmEncrypt, removePresenceKeys } from './storage';
import type { BiometricUnlockResult, BoundEnrollment } from './storage';

const PRF_SALT_BYTES = 32;
const PRF_HKDF_INFO = 'privacynotes-bio-prf-v1';

/** A WebAuthn assertion of one credential, with the PRF evaluated over `salt`.
 *  userVerification stays 'required' here and at creation: an authenticator
 *  keeps separate PRF secrets with and without verification, so loosening
 *  one side changes the output and no bound record would open again. */
export async function assertWithPrf(credentialId: Uint8Array, salt: Uint8Array): Promise<PublicKeyCredential | null> {
  const getOptions: PublicKeyCredentialRequestOptionsWithHints = {
    rpId: window.location.hostname,
    challenge: buf(crypto.getRandomValues(new Uint8Array(32))),
    allowCredentials: [{ id: buf(credentialId), type: 'public-key' }],
    userVerification: 'required',
    extensions: { prf: { eval: { first: buf(salt) } } },
    hints: ['client-device'],
  };
  return (await navigator.credentials.get({ publicKey: getOptions })) as PublicKeyCredential | null;
}

type MadeCredential =
  | { kind: 'prf'; credentialId: Uint8Array; salt: Uint8Array; output: Uint8Array }
  | { kind: 'presence'; credentialId: Uint8Array }
  | { kind: 'cancelled' };

/**
 * Create a WebAuthn credential and ask its PRF for an output. A fresh random
 * user handle each time: a shared one lets a second enrollment replace the
 * first passkey before the new one works. Nothing reads the handle.
 */
export async function createWebCredential(): Promise<MadeCredential> {
  const salt = crypto.getRandomValues(new Uint8Array(PRF_SALT_BYTES));
  const createOptions: PublicKeyCredentialCreationOptionsWithHints = {
    rp: { name: 'PrivacyNotes', id: window.location.hostname },
    user: {
      id: buf(crypto.getRandomValues(new Uint8Array(16))),
      name: 'PrivacyNotes User',
      displayName: 'PrivacyNotes',
    },
    challenge: buf(crypto.getRandomValues(new Uint8Array(32))),
    pubKeyCredParams: [
      { alg: -7, type: 'public-key' },   // ES256
      { alg: -257, type: 'public-key' },  // RS256 fallback
    ],
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      userVerification: 'required',
      residentKey: 'preferred',
    },
    extensions: { prf: { eval: { first: buf(salt) } } },
    hints: ['client-device'],
  };

  const credential = (await navigator.credentials.create({
    publicKey: createOptions,
  })) as PublicKeyCredential | null;
  if (!credential) return { kind: 'cancelled' };
  const credentialId = new Uint8Array(credential.rawId);

  const prf = prfResultsOf(credential);
  if (prf?.enabled !== true) return { kind: 'presence', credentialId };
  const atCreate = prfOutput(prf.results?.first);
  if (atCreate) return { kind: 'prf', credentialId, salt, output: atCreate };
  // Some providers enable PRF at creation and evaluate it only on an assertion.
  let assertion: PublicKeyCredential | null;
  try {
    assertion = await assertWithPrf(credentialId, salt);
  } catch (err) {
    signalCredentialGone(bytesToBase64url(credentialId));
    throw err;
  }
  const first = assertion ? prfOutput(prfResultsOf(assertion)?.results?.first) : null;
  if (!first) return { kind: 'presence', credentialId };
  return { kind: 'prf', credentialId, salt, output: first };
}

/** Wrap the phrase under the PRF key and prove the wrap opens before anything is stored. */
export async function buildBoundEnrollment(phrase: string, made: Extract<MadeCredential, { kind: 'prf' }>): Promise<BoundEnrollment> {
  const key = await keyFromPrf(made.output, PRF_HKDF_INFO);
  const { ciphertext, iv } = await aesGcmEncrypt(key, phrase);
  if ((await aesGcmDecrypt(key, ciphertext, iv)) !== phrase) throw new Error('The new biometric wrap did not open.');
  return {
    v: 1,
    credentialId: bytesToBase64url(made.credentialId),
    prfSalt: bytesToBase64(made.salt),
    iv: bytesToBase64(iv),
    wrapped: bytesToBase64(ciphertext),
  };
}

/** Tell the passkey provider a credential is no longer used, where the browser can. Never throws. */
export function signalCredentialGone(credentialId: string): void {
  signalUnknownCredential(window.location.hostname, credentialId);
}

/** A cancelled or refused prompt is the person's choice; anything else the
 *  authenticator or the stored data failed. WebAuthn reports a cancel, a
 *  timeout and a refusal as NotAllowedError, and an abort as AbortError. */
export function promptFailure(err: unknown): 'cancelled' | 'unopened' {
  return err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')
    ? 'cancelled'
    : 'unopened';
}

/**
 * Unlock a bound enrollment; the PRF output is the key, with no stored
 * fallback. Leftover presence-gate keys (an interrupted set-up-again) go once
 * it opens, only while `current` holds and with no await in between: presence
 * keys written after the prompt opened belong to a newer enrollment.
 */
export async function unlockBound(record: BoundEnrollment, current: () => boolean): Promise<BiometricUnlockResult> {
  let credentialId: Uint8Array, salt: Uint8Array, wrapped: Uint8Array, iv: Uint8Array;
  try {
    credentialId = base64urlToBytes(record.credentialId);
    salt = base64ToBytes(record.prfSalt);
    wrapped = base64ToBytes(record.wrapped);
    iv = base64ToBytes(record.iv);
  } catch {
    return { phrase: null, failure: 'unopened' };
  }
  let assertion: PublicKeyCredential | null;
  try {
    assertion = await assertWithPrf(credentialId, salt);
  } catch (err) {
    return { phrase: null, failure: promptFailure(err) };
  }
  if (!assertion) return { phrase: null, failure: 'cancelled' };
  const first = prfOutput(prfResultsOf(assertion)?.results?.first);
  if (!first) return { phrase: null, failure: 'unopened' };
  let phrase: string;
  try {
    const key = await keyFromPrf(first, PRF_HKDF_INFO);
    phrase = await aesGcmDecrypt(key, wrapped, iv);
  } catch {
    return { phrase: null, failure: 'unopened' };
  }
  if (!current()) return { phrase: null, failure: 'cancelled' };
  removePresenceKeys();
  return { phrase };
}

export function markNoPrfHere(): void {
  try {
    localStorage.setItem(BIND_NO_PRF, navigator.userAgent);
  } catch {
    /* the offer comes back on the next visit */
  }
}

/** Whether this browser's passkey already gave no PRF on this device. */
export function noPrfHere(): boolean {
  try {
    return localStorage.getItem(BIND_NO_PRF) === navigator.userAgent;
  } catch {
    return false;
  }
}

/** Whether this browser says its passkeys can evaluate PRF. Unknown reads as no. */
export async function browserOffersPrf(): Promise<boolean> {
  try {
    const caps = await (PublicKeyCredential as unknown as {
      getClientCapabilities?: () => Promise<Record<string, boolean | undefined>>;
    }).getClientCapabilities?.();
    return caps?.['extension:prf'] === true;
  } catch {
    return false;
  }
}
