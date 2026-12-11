import { bytesToBase64, base64ToBytes, hexToBytes } from '@notes/shared';
import { detectPlatform } from '../devices';
import { signedOutSince, type SignInStamp } from '../liveSignIn';
import { buf } from '../webauthn';
import { hasPinWrappedPhrase } from './pinWrap';
import { AES_KEY_BITS, aesGcmDecrypt, aesGcmEncrypt, bioHandleScheme, commitBoundEnrollment, enrollmentStamp, hasStoredPhrase, invokeTauri, isBiometricKeyBound, logBioEvent, nativeKeyDelete, readEnrollment, removeBiometricCredential, removePresenceKeys, textEnc, unwrapStoredPhrase } from './storage';
import type { BiometricEnrollResult, BiometricUnlockResult, NativeBoundEnrollment } from './storage';

/**
 * True when the OS can gate on biometrics. Webviews expose no WebAuthn platform
 * authenticator, so in a native build the OS is the only route to a fingerprint.
 * Not cached: enrolling a finger or a lockout flips the answer while it runs.
 */
export async function canUseNativeBiometric(): Promise<boolean> {
  if (detectPlatform() === 'web') return false;
  try {
    return await invokeTauri<boolean>('biometric_available');
  } catch {
    // A shell older than this web bundle has no such command.
    return false;
  }
}

/** Present the OS biometric prompt. False on cancel, failure, or no prompt. */
async function nativeAuthenticate(reason: string, cancelLabel: string): Promise<boolean> {
  try {
    return await invokeTauri<boolean>('biometric_authenticate', { reason, cancelLabel });
  } catch {
    return false;
  }
}

/**
 * Why the hardware key gave nothing. `unsupported`: the device cannot bind,
 * said before any prompt. `gone`: the OS destroyed the key for good.
 * `unenrolled`: no biometric is enrolled now; the key may open once one is.
 * `cancelled`: the person or the OS canceled. `failed`: anything else.
 */
type NativeKeyFailure = 'unsupported' | 'cancelled' | 'gone' | 'unenrolled' | 'failed';
export type NativeKey = { handle: string; secret: Uint8Array };

/** The shell answers with these codes; anything else is a failure. */
function nativeKeyFailure(err: unknown): NativeKeyFailure {
  return err === 'unsupported' || err === 'cancelled' || err === 'gone' || err === 'unenrolled' ? err : 'failed';
}

// The 32 random bytes the hardware key seals, or the Windows Hello signature.
const NATIVE_SECRET_MIN_BYTES = 32;

/** The secret arrives as hex; anything else, or anything short, is a failure. */
function nativeSecret(hex: unknown): Uint8Array {
  if (typeof hex !== 'string') throw 'failed';
  let bytes: Uint8Array;
  try {
    bytes = hexToBytes(hex);
  } catch {
    throw 'failed';
  }
  if (bytes.length < NATIVE_SECRET_MIN_BYTES) throw 'failed';
  return bytes;
}

/**
 * Make a hardware key and open its secret once behind the prompt (consent and
 * proof). Only the shell's own `unsupported` means the device cannot bind.
 */
export async function nativeKeyCreate(reason: string, cancelLabel: string): Promise<NativeKey> {
  let made: { handle?: unknown; secret?: unknown };
  try {
    made = await invokeTauri<{ handle?: unknown; secret?: unknown }>('biometric_key_create', { reason, cancelLabel });
  } catch (err) {
    if (err === 'cancelled' || err === 'unsupported') throw err;
    throw 'failed';
  }
  if (typeof made?.handle !== 'string' || !made.handle) throw 'failed';
  return { handle: made.handle, secret: nativeSecret(made.secret) };
}

/** Open the secret of a hardware key behind the biometric prompt. Throws a NativeKeyFailure. */
async function nativeKeyOpen(handle: string, reason: string, cancelLabel: string): Promise<Uint8Array> {
  let secret: unknown;
  try {
    secret = await invokeTauri<string>('biometric_key_open', { handle, reason, cancelLabel });
  } catch (err) {
    throw nativeKeyFailure(err);
  }
  return nativeSecret(secret);
}

const NATIVE_HKDF_INFO = textEnc.encode('privacynotes-bio-native-v1');

/** The AES-GCM key a hardware secret gives. Non-extractable, and never stored. */
async function keyFromNativeSecret(secret: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', buf(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new ArrayBuffer(0), info: buf(NATIVE_HKDF_INFO) },
    material,
    { name: 'AES-GCM', length: AES_KEY_BITS },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Wrap the phrase under a hardware secret and prove the wrap opens before anything is stored. */
export async function buildNativeEnrollment(phrase: string, made: NativeKey): Promise<NativeBoundEnrollment> {
  const key = await keyFromNativeSecret(made.secret);
  const { ciphertext, iv } = await aesGcmEncrypt(key, phrase);
  if ((await aesGcmDecrypt(key, ciphertext, iv)) !== phrase) throw new Error('The new biometric wrap did not open.');
  return { v: 2, handle: made.handle, iv: bytesToBase64(iv), wrapped: bytesToBase64(ciphertext) };
}

/**
 * The native enrollment, under a fresh key name so a working enrollment is
 * untouched until the new record reads back; an uncommitted key is deleted.
 */
export async function enrollNative(
  phrase: string,
  reason: string,
  cancelLabel: string,
  since: SignInStamp,
): Promise<BiometricEnrollResult> {
  const startedFrom = enrollmentStamp();
  let made: NativeKey;
  try {
    made = await nativeKeyCreate(reason, cancelLabel);
  } catch (failure) {
    if (failure === 'cancelled') {
      return { ok: false, reason: 'user_cancelled', message: 'Biometric verification was canceled.' };
    }
    if (failure === 'unsupported') {
      return { ok: false, reason: 'unsupported', message: 'This device has no secure hardware key for biometric unlock.' };
    }
    return { ok: false, reason: 'error', message: 'Biometric unlock could not be set up on this device.' };
  }
  try {
    const record = await buildNativeEnrollment(phrase, made);
    if (enrollmentStamp() !== startedFrom) {
      nativeKeyDelete(made.handle);
      return { ok: false, reason: 'changed', message: 'Enrolled in another tab.' };
    }
    const previous = readEnrollment();
    if (!commitBoundEnrollment(record, since, startedFrom)) {
      nativeKeyDelete(made.handle);
      // Another tab's enrollment landed first and stands.
      if (enrollmentStamp() !== startedFrom) return { ok: false, reason: 'changed', message: 'Enrolled in another tab.' };
      return { ok: false, reason: 'error', message: 'This device could not store biometric unlock.' };
    }
    if (previous?.v === 2 && previous.handle !== record.handle) nativeKeyDelete(previous.handle);
    return { ok: true };
  } catch (err) {
    nativeKeyDelete(made.handle);
    throw err;
  }
}

/**
 * The silent conversion of a presence enrollment (D5) after its unlock opened
 * the old wrap, committed like any bound enrollment. Any failure deletes the
 * new key and leaves the old wrap as it was; the unlock stands either way.
 */
async function convertNative(phrase: string, made: NativeKey, since: SignInStamp, startedFrom: string): Promise<boolean> {
  try {
    const record = await buildNativeEnrollment(phrase, made);
    if (commitBoundEnrollment(record, since, startedFrom)) return true;
  } catch {
    /* the old wrap still opens */
  }
  nativeKeyDelete(made.handle);
  return false;
}

/**
 * A hardware key that a biometric added later still opens: an Apple key under
 * `.biometryAny` (`se1.`) or an Android key that survives a new enrollment
 * (`ks1.`). Windows Hello has no such rule, so its handles never match.
 */
function opensWithAnyBiometric(handle: string): boolean {
  return handle.startsWith('se1.') || handle.startsWith('ks1.');
}

/** Old keys this app start already tried to replace: a cancel or a device
 *  that refuses costs the second prompt once per start, not at every unlock. */
const replaceTried = new Set<string>();

/**
 * Unlock a native presence enrollment and convert it (D5). Where the device can
 * bind, making the hardware key is the prompt (its read-back needs a passed
 * biometric), so one prompt does both; otherwise the presence prompt runs.
 */
export async function unlockNativePresence(
  stored: { wrapKeyB64: string; ivB64: string; wrappedB64: string },
  reason: string,
  cancelLabel: string,
  since: SignInStamp,
  startedFrom: string,
  current: () => boolean,
): Promise<BiometricUnlockResult> {
  let made: NativeKey | null = null;
  try {
    made = await nativeKeyCreate(reason, cancelLabel);
  } catch (failure) {
    if (failure === 'cancelled') return { phrase: null, failure: 'cancelled' };
  }
  if (!made && !(await nativeAuthenticate(reason, cancelLabel))) return { phrase: null, failure: 'cancelled' };
  let phrase: string;
  try {
    phrase = await unwrapStoredPhrase(stored.wrapKeyB64, stored.ivB64, stored.wrappedB64);
  } catch {
    if (made) nativeKeyDelete(made.handle);
    return { phrase: null, failure: 'unopened' };
  }
  if (!current()) {
    if (made) nativeKeyDelete(made.handle);
    return { phrase: null, failure: 'cancelled' };
  }
  if (made) await convertNative(phrase, made, since, startedFrom);
  // A sign-out during the conversion removed every door; the phrase it read
  // must not open the app after it.
  if (signedOutSince(since)) return { phrase: null, failure: 'cancelled' };
  return { phrase };
}

/**
 * Unlock a bound native enrollment; only the hardware key opens it. A `gone` key's
 * record goes only beside a PIN wrap or stored phrase; an any-biometric key is replaced.
 */
export async function unlockNativeBound(
  record: NativeBoundEnrollment,
  reason: string,
  cancelLabel: string,
  since: SignInStamp,
  current: () => boolean,
): Promise<BiometricUnlockResult> {
  let secret: Uint8Array;
  try {
    secret = await nativeKeyOpen(record.handle, reason, cancelLabel);
  } catch (failure) {
    if (failure === 'cancelled') return { phrase: null, failure: 'cancelled' };
    logBioEvent('auth:bio-open-failed', {
      failure: nativeKeyFailure(failure),
      handle: bioHandleScheme(record.handle),
    });
    if (failure === 'gone') {
      if (current() && (hasPinWrappedPhrase() || hasStoredPhrase())) removeBiometricCredential('key-gone');
      return { phrase: null, failure: 'gone' };
    }
    // No biometric enrolled now: the same line, but nothing is removed, so a
    // finger or face enrolled again can still open this record.
    if (failure === 'unenrolled') return { phrase: null, failure: 'gone' };
    return { phrase: null, failure: 'unopened' };
  }
  let phrase: string;
  try {
    const key = await keyFromNativeSecret(secret);
    phrase = await aesGcmDecrypt(key, base64ToBytes(record.wrapped), base64ToBytes(record.iv));
  } catch {
    logBioEvent('auth:bio-open-failed', {
      failure: 'decrypt',
      handle: bioHandleScheme(record.handle),
    });
    return { phrase: null, failure: 'unopened' };
  }
  if (!current()) return { phrase: null, failure: 'cancelled' };
  removePresenceKeys();
  if (opensWithAnyBiometric(record.handle) && !replaceTried.has(record.handle)) {
    replaceTried.add(record.handle);
    // Taken with no await after `current()`: the record this unlock opened,
    // without the presence keys just removed.
    const opened = enrollmentStamp();
    let made: NativeKey | null = null;
    try {
      made = await nativeKeyCreate(reason, cancelLabel);
    } catch {
      /* a cancel or a refusal keeps the old key until the next app start */
    }
    // A shell without the current-set rule would trade one old key for another.
    if (made && opensWithAnyBiometric(made.handle)) {
      nativeKeyDelete(made.handle);
      made = null;
    }
    const replaced = made !== null && (await convertNative(phrase, made, since, opened));
    if (replaced) nativeKeyDelete(record.handle);
    // A sign-out during the second prompt removed every door, and a record
    // another tab wrote meanwhile is not the one this unlock opened; either
    // way the phrase it read must not open the app.
    if (signedOutSince(since) || (!replaced && enrollmentStamp() !== opened)) {
      return { phrase: null, failure: 'cancelled' };
    }
  }
  return { phrase };
}

/**
 * Whether this device's biometric key is a Windows Hello key kept in software
 * (no TPM). Asked live with no prompt, so an enrollment of any age gets the
 * answer; every failure reads as false, which leaves the sentence that promises no chip.
 */
export async function biometricKeyInSoftware(build: string): Promise<boolean> {
  if (build !== 'windows' || readEnrollment()?.v !== 2 || !isBiometricKeyBound()) return false;
  try {
    return (await invokeTauri<unknown>('biometric_tpm_missing')) === true;
  } catch {
    return false;
  }
}
