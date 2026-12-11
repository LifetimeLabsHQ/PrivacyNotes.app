import { base64ToBytes } from '@notes/shared';
import { credentialKey, isDemoMode } from '../demo';
import { tabSecrets } from '../trustStorage';
import { logAuthEvent } from '../authDiag';
import { signedOutSince, type SignInStamp } from '../liveSignIn';
import { buf } from '../webauthn';

// ── Constants ──────────────────────────────────────────────────
// All demo-bucketed (see credentialKey in demo.ts): the demo's usable
// Security tabs must never touch a real account's wrapped phrase on
// the same origin.

export const BIO_CREDENTIAL_ID = credentialKey('privacynotes.bio.credentialId');
export const BIO_WRAP_KEY = credentialKey('privacynotes.bio.wrapKey');
export const BIO_IV = credentialKey('privacynotes.bio.iv');
export const BIO_WRAPPED = credentialKey('privacynotes.bio.wrapped');
// A bound enrollment, one JSON value so it is written in one setItem and a
// half-written one cannot exist: { v: 1, credentialId, prfSalt, iv, wrapped }
// in a browser, { v: 2, handle, iv, wrapped } in the native apps.
export const BIO_ENROLLMENT = credentialKey('privacynotes.bio.enrollment');
// Names an older build used for PRF salts; cleared on removal, never written.
const BIO_LEGACY_PRF_SALT = credentialKey('privacynotes.bio.prfSalt');
const BIO_LEGACY_HKDF_SALT = credentialKey('privacynotes.bio.hkdfSalt');

export const PIN_PBKDF2_SALT = credentialKey('privacynotes.pin.pbkdf2Salt');
export const PIN_IV = credentialKey('privacynotes.pin.iv');
export const PIN_WRAPPED = credentialKey('privacynotes.pin.wrapped');
export const PIN_ITERATIONS_KEY = credentialKey('privacynotes.pin.iterations');

const AES_GCM_IV_BYTES = 12;
export const AES_KEY_BITS = 256;
export const PBKDF2_ITERATIONS = 600_000;

// ── Helpers ─────────────────────────────────────────────────────

export const textEnc = new TextEncoder();

// ── AES-GCM helpers ────────────────────────────────────────────

// Exported for phraseAtRest.ts, which wraps the stored session phrase
// with the same primitive under a non-extractable device key.
export async function aesGcmEncrypt(
  key: CryptoKey,
  plaintext: string,
): Promise<{ ciphertext: Uint8Array; iv: Uint8Array }> {
  const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const encoded = textEnc.encode(plaintext);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(iv) }, key, buf(encoded)),
  );
  return { ciphertext, iv };
}

export async function aesGcmDecrypt(
  key: CryptoKey,
  ciphertext: Uint8Array,
  iv: Uint8Array,
): Promise<string> {
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: buf(iv) },
    key,
    buf(ciphertext),
  );
  return new TextDecoder().decode(decrypted);
}

// ── Native (OS) gate ────────────────────────────────────────────

/**
 * Credential-id sentinel for a blob gated by the OS authenticator rather than a
 * WebAuthn credential. Stored so a blob is always unlocked by the gate that
 * wrapped it, whatever the current platform reports.
 */
export const NATIVE_CREDENTIAL_ID = 'native';

/** Calls an app command of the native shell. Throws where there is none (the web). */
export async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return await invoke<T>(cmd, args);
}

/** Remove a hardware key nothing refers to any more. A hint: never throws, never awaited. */
export function nativeKeyDelete(handle: string): void {
  void invokeTauri('biometric_key_delete', { handle }).catch(() => { /* an orphan key opens nothing */ });
}

// ── WebAuthn PRF binding ───────────────────────────────────────

export type BoundEnrollment = { v: 1; credentialId: string; prfSalt: string; iv: string; wrapped: string };
export type NativeBoundEnrollment = { v: 2; handle: string; iv: string; wrapped: string };
type AnyBoundEnrollment = BoundEnrollment | NativeBoundEnrollment;

type BiometricRemoveReason =
  | 'key-gone'
  | 'presence-dropped'
  | 'signed-out-doors'
  | 'user-disable'
  | 'account-switch'
  | 'phrase-adopted'
  | 'phrase-change'
  | 'signout'
  | 'signout-finish'
  | 'wipe'
  | 'unspecified';

/** Short scheme prefix (`se1`, `se2`, `ks1`, `ks2`, `wh1`) for auth diagnostics;
 *  never exposes the sealed key, ciphertext, or domain state bytes. */
export function bioHandleScheme(handle: string): string {
  const dot = handle.indexOf('.');
  const prefix = dot > 0 ? handle.slice(0, dot) : '';
  return /^[a-z]{2}\d$/.test(prefix) ? prefix : 'other';
}

/** Log a biometric lifecycle breadcrumb for real accounts only (never demo on the same origin). */
export function logBioEvent(event: string, detail?: Record<string, unknown>): void {
  if (isDemoMode()) return;
  logAuthEvent(event, detail);
}

let lastMalformedEnrollment: string | null = null;

/** The bound enrollment this device holds, or null. Never throws. */
export function readEnrollment(): AnyBoundEnrollment | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(BIO_ENROLLMENT);
  } catch {
    return null;
  }
  if (!raw) {
    lastMalformedEnrollment = null;
    return null;
  }
  try {
    const rec = JSON.parse(raw) as Record<string, unknown> | null;
    const fields = rec?.v === 1 ? ['credentialId', 'prfSalt', 'iv', 'wrapped']
      : rec?.v === 2 ? ['handle', 'iv', 'wrapped']
      : null;
    if (!rec || !fields) {
      if (raw !== lastMalformedEnrollment) {
        lastMalformedEnrollment = raw;
        logBioEvent('auth:bio-record-malformed');
      }
      return null;
    }
    for (const field of fields) {
      if (typeof rec[field] !== 'string' || !rec[field]) {
        if (raw !== lastMalformedEnrollment) {
          lastMalformedEnrollment = raw;
          logBioEvent('auth:bio-record-malformed');
        }
        return null;
      }
    }
    lastMalformedEnrollment = null;
    return rec as AnyBoundEnrollment;
  } catch {
    if (raw !== lastMalformedEnrollment) {
      lastMalformedEnrollment = raw;
      logBioEvent('auth:bio-record-malformed');
    }
    return null;
  }
}

// The browser whose passkey last gave no PRF here, by its user agent. Set up
// again would only make the same unbound passkey, so the Lock tab stops
// offering it in that browser. A browser update changes the user agent and
// brings the offer back; so does a removal, which clears the mark.
export const BIND_NO_PRF = credentialKey('privacynotes.ui.bindNoPrf');

// The Lock tab asks once per device to set an unbound enrollment up again.
// Bucketed like the credentials, so a demo answer leaves a real account's ask.
export const BIND_OFFER_ANSWERED = credentialKey('privacynotes.ui.bindOfferAnswered');

// Set when an unlock removed a browser presence gate; the notes view shows a
// banner until it is dismissed. Bucketed like the credentials.
export const PRESENCE_GATE_REMOVED = credentialKey('privacynotes.ui.presenceGateRemoved');
export const presenceNoticeListeners = new Set<() => void>();

export function removePresenceKeys(): void {
  try {
    localStorage.removeItem(BIO_CREDENTIAL_ID);
    localStorage.removeItem(BIO_WRAP_KEY);
    localStorage.removeItem(BIO_IV);
    localStorage.removeItem(BIO_WRAPPED);
  } catch {
    /* storage unavailable: the record still opens, and the next record unlock
       tries this again */
  }
}

/**
 * What this device's biometric enrollment is, as one value: the record and the
 * presence-gate keys. An enrollment that ends under another stamp than it
 * started under raced another tab, and commits nothing.
 */
export function enrollmentStamp(): string {
  try {
    return [BIO_ENROLLMENT, BIO_CREDENTIAL_ID, BIO_WRAP_KEY, BIO_WRAPPED]
      .map((k) => localStorage.getItem(k) ?? '')
      .join('|');
  } catch {
    return '';
  }
}

/**
 * Commit a bound enrollment in one synchronous block so a closed tab cannot
 * split it; the older presence-gate keys go only after the read-back. A write
 * that throws or does not read back puts back what was there, so a working
 * enrollment is never lost to a failed one. Answers whether the record stands.
 */
export function commitBoundEnrollment(record: AnyBoundEnrollment, since: SignInStamp, startedFrom: string): boolean {
  if (signedOutSince(since)) throw new Error('Signed out during enrollment.');
  if (enrollmentStamp() !== startedFrom) return false;
  const value = JSON.stringify(record);
  let previous: string | null;
  try {
    previous = localStorage.getItem(BIO_ENROLLMENT);
  } catch {
    return false;
  }
  try {
    localStorage.setItem(BIO_ENROLLMENT, value);
    if (localStorage.getItem(BIO_ENROLLMENT) !== value) throw new Error('read-back');
  } catch {
    // A sign-out since the start removed every wrap: nothing comes back.
    if (signedOutSince(since)) {
      try {
        if (localStorage.getItem(BIO_ENROLLMENT) === value) localStorage.removeItem(BIO_ENROLLMENT);
      } catch { /* */ }
      throw new Error('Signed out during enrollment.');
    }
    // Undo only a damaged write of ours. A valid record that is neither ours
    // nor the previous one was written by another tab in the same instant (the
    // tabs share no lock), and it is the one to keep.
    try {
      const now = localStorage.getItem(BIO_ENROLLMENT);
      if (now !== previous && (now === value || readEnrollment() === null)) {
        if (previous === null) localStorage.removeItem(BIO_ENROLLMENT);
        else localStorage.setItem(BIO_ENROLLMENT, previous);
      }
      // Asked again once restored: a sign-out in another tab can land
      // between the two lines above, and the restored record must not
      // outlive it.
      if (signedOutSince(since) && previous !== null && localStorage.getItem(BIO_ENROLLMENT) === previous) {
        localStorage.removeItem(BIO_ENROLLMENT);
      }
    } catch { /* */ }
    return false;
  }
  // Asked again once written: another tab's sign-out can fall between the
  // check and the write. After a sign-out the new record goes and nothing is
  // restored.
  if (signedOutSince(since)) {
    try {
      if (localStorage.getItem(BIO_ENROLLMENT) === value) localStorage.removeItem(BIO_ENROLLMENT);
    } catch { /* */ }
    throw new Error('Signed out during enrollment.');
  }
  removePresenceKeys();
  // A bound record stands, so a no-PRF mark from an earlier refused try and
  // the notice about a removed gate no longer say anything true.
  try {
    localStorage.removeItem(BIND_NO_PRF);
    localStorage.removeItem(PRESENCE_GATE_REMOVED);
  } catch { /* */ }
  for (const fn of presenceNoticeListeners) fn();
  logBioEvent(
    'auth:bio-enrolled',
    record.v === 2
      ? { kind: 'native', handle: bioHandleScheme(record.handle) }
      : { kind: 'prf' },
  );
  return true;
}

export type BiometricEnrollResult =
  | { ok: true }
  /** `no_prf`: this browser's passkey gave no PRF output, so nothing was
   *  stored. `unsupported`: the device has no secure hardware key for it. */
  | { ok: false; reason: 'user_cancelled' | 'changed' | 'no_prf' | 'unsupported' | 'error'; message: string };

/**
 * Why an unlock gave no phrase: the person canceled the prompt, the unlock
 * failed otherwise (wrong key, no PRF, an authenticator error, a damaged
 * record), or the OS destroyed a native enrollment's hardware key, which never
 * comes back and must be set up again. The last two earn their own line.
 */
export type BiometricUnlockResult =
  | { phrase: string; failure?: undefined }
  | { phrase: null; failure: 'cancelled' | 'unopened' | 'gone' };

/** Biometric passed - unwrap the phrase with the key held in localStorage. */
export async function unwrapStoredPhrase(
  wrapKeyB64: string,
  ivB64: string,
  wrappedB64: string,
): Promise<string> {
  const rawKey = base64ToBytes(wrapKeyB64);
  const key = await crypto.subtle.importKey(
    'raw',
    buf(rawKey),
    { name: 'AES-GCM', length: AES_KEY_BITS },
    false,
    ['decrypt'],
  );
  return await aesGcmDecrypt(key, base64ToBytes(wrappedB64), base64ToBytes(ivB64));
}

/** Check if a biometric-wrapped phrase exists on this device, bound or not. */
export function hasBiometricCredential(): boolean {
  if (readEnrollment()) return true;
  try {
    return localStorage.getItem(BIO_WRAPPED) !== null
      && localStorage.getItem(BIO_CREDENTIAL_ID) !== null;
  } catch {
    return false;
  }
}

/**
 * Whether biometric unlock here is a real key: the authenticator produces or
 * releases the wrap key (PRF or secure hardware), so a copy of the storage
 * holds only ciphertext. The PIN tab warns while it is on and this is false.
 */
export function isBiometricKeyBound(): boolean {
  // A raw wrap key beside the record still opens the phrase on its own, so
  // that state (an interrupted set-up-again) is not bound.
  if (!readEnrollment()) return false;
  try {
    return localStorage.getItem(BIO_WRAP_KEY) === null;
  } catch {
    return false;
  }
}

/** Remove all biometric credential data from localStorage. Every name goes
 *  through credentialKey, so the demo never removes a real account's keys on
 *  the same origin. A native record's hardware key is deleted after it, as a
 *  hint: the key opens nothing once its record is gone. */
export function removeBiometricCredential(reason: BiometricRemoveReason = 'unspecified'): void {
  const record = readEnrollment();
  let legacyId: string | null = null;
  if (!record) {
    try {
      if (localStorage.getItem(BIO_WRAPPED) !== null) legacyId = localStorage.getItem(BIO_CREDENTIAL_ID);
    } catch { /* storage unavailable */ }
  }
  const kind = record?.v === 2 ? 'native'
    : record?.v === 1 ? 'prf'
    : legacyId === NATIVE_CREDENTIAL_ID ? 'legacy-native'
    : legacyId !== null ? 'legacy-web'
    : null;
  if (record?.v === 2) nativeKeyDelete(record.handle);
  try {
    localStorage.removeItem(BIO_ENROLLMENT);
    localStorage.removeItem(BIO_CREDENTIAL_ID);
    localStorage.removeItem(BIO_WRAP_KEY);
    localStorage.removeItem(BIO_IV);
    localStorage.removeItem(BIO_WRAPPED);
    localStorage.removeItem(BIO_LEGACY_PRF_SALT);
    localStorage.removeItem(BIO_LEGACY_HKDF_SALT);
    localStorage.removeItem(BIND_NO_PRF);
    localStorage.removeItem(PRESENCE_GATE_REMOVED);
  } catch {
    /* storage unavailable */
  }
  if (kind !== null) {
    logBioEvent('auth:bio-removed', {
      by: reason,
      kind,
      ...(record?.v === 2 ? { handle: bioHandleScheme(record.handle) } : {}),
    });
  }
  for (const fn of presenceNoticeListeners) fn();
}

// ── Stored phrase removal ───────────────────────────────────────

// Local copy to avoid the authStorage import cycle; same demo bucket
// as the canonical PHRASE_STORAGE_KEY in authStorage.ts.
export const PHRASE_STORAGE_KEY = credentialKey('privacynotes.phrase');

/**
 * True while a phrase is stored here (localStorage, or the tab's own copy on
 * an untrusted tab): this browser is still signed in. Presence only. Tells
 * "the user changed an app-lock setting" from "another tab signed out", which
 * removes the wrapped blobs and the stored phrase together.
 */
export function hasStoredPhrase(): boolean {
  try {
    if (localStorage.getItem(PHRASE_STORAGE_KEY) !== null) return true;
  } catch { /* storage unavailable */ }
  try {
    return tabSecrets.getItem(PHRASE_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}
