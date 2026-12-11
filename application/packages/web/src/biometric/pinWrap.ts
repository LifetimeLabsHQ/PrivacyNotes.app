import { bytesToBase64, base64ToBytes } from '@notes/shared';
import { isTrustedDevice } from '../trustStorage';
import { logAuthEvent } from '../authDiag';
import { hasLiveSignIn, signInStamp, signedOutSince, type SignInStamp } from '../liveSignIn';
import { LEGACY_PIN_WRAP_ITERATIONS, normalizeSecret, saltBytesFor, saltIsPasscode } from '../secretKind';
import { buf } from '../webauthn';
import { isSealedPinWrap, openSealedPinWrap, plainWrapId, sealPinCiphertext, sealsPinWrapHere, storedWrapId } from '../pinWrapSeal';
import { AES_KEY_BITS, PBKDF2_ITERATIONS, PIN_ITERATIONS_KEY, PIN_IV, PIN_PBKDF2_SALT, PIN_WRAPPED, aesGcmDecrypt, aesGcmEncrypt, textEnc } from './storage';

// ── PIN-based phrase wrapping ───────────────────────────────────

// Spec: THREAT_MODEL.md (PBKDF2-SHA256 600k iterations per OWASP 2024)
const PIN_PBKDF2_ITERATIONS = PBKDF2_ITERATIONS;

async function deriveKeyFromPin(
  pin: string,
  salt: Uint8Array,
  iterations: number = PIN_PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('PIN requires a secure connection (HTTPS). Please access the app over HTTPS.');
  }
  const material = await crypto.subtle.importKey(
    'raw',
    buf(textEnc.encode(normalizeSecret(pin))),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: buf(salt),
      iterations,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: AES_KEY_BITS },
    false,
    ['encrypt', 'decrypt'],
  );
}

export type PinWrapBlob = {
  pinWrapSalt: string;
  pinWrapIV: string;
  pinWrapCiphertext: string;
  pinWrapIterations: number;
};

/**
 * Derive and encrypt only: the blob that goes into the synced settings, with
 * no storage access. A device the user marked untrusted changes the PIN
 * through this, so the account's wrap follows the new PIN while that device
 * keeps no copy of it.
 */
export async function buildPinWrap(phrase: string, pin: string): Promise<PinWrapBlob> {
  // The salt length records the kind of secret (secretKind.ts).
  const salt = crypto.getRandomValues(new Uint8Array(saltBytesFor(pin)));
  const key = await deriveKeyFromPin(pin, salt);
  const { ciphertext, iv } = await aesGcmEncrypt(key, phrase);
  return {
    pinWrapSalt: bytesToBase64(salt),
    pinWrapIV: bytesToBase64(iv),
    pinWrapCiphertext: bytesToBase64(ciphertext),
    pinWrapIterations: PIN_PBKDF2_ITERATIONS,
  };
}

/**
 * Store a built wrap with no await after the caller's last check, so a wrap
 * under a replaced secret never overwrites a newer one. Throws when the store
 * refuses or a sign-out began at `since` (taken before the key derivation).
 * Answers an undo for a failed next write; a no-op once another wrap or a sign-out came.
 */
export function storeBuiltPinWrap(blob: PinWrapBlob, since: SignInStamp, local?: string | null): () => void {
  if (signedOutSince(since)) throw new Error('Signed out while the PIN wrap was built.');
  const keys = [PIN_PBKDF2_SALT, PIN_IV, PIN_WRAPPED, PIN_ITERATIONS_KEY];
  const previous = keys.map((k) => localStorage.getItem(k));
  // Putting the old values back returns the store to a size it already held.
  const putBack = () => keys.forEach((k, i) => {
    try {
      const v = previous[i];
      if (v === null || v === undefined) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch { /* */ }
  });
  try {
    localStorage.setItem(PIN_PBKDF2_SALT, blob.pinWrapSalt);
    localStorage.setItem(PIN_IV, blob.pinWrapIV);
    // The value sealed under the device key when the caller made one
    // (`sealedLocalPinWrap`), so a new wrap never lands plain.
    localStorage.setItem(PIN_WRAPPED, local ?? blob.pinWrapCiphertext);
    localStorage.setItem(PIN_ITERATIONS_KEY, String(blob.pinWrapIterations));
  } catch (err) {
    // A store that refuses one of the four keeps the wrap it had, never a
    // salt of one wrap beside the ciphertext of another, which opens with no
    // secret at all.
    putBack();
    throw err;
  }
  // Asked again once written: another tab's sign-out can fall between the
  // check and the writes, and then this wrap undoes itself.
  if (signedOutSince(since)) {
    if (hasSamePinWrap(blob)) removePinWrappedPhrase();
    throw new Error('Signed out while the PIN wrap was built.');
  }
  if (!local) void sealLocalPinWrap();
  // By identity, so the put-back still finds this wrap once it is sealed; the
  // wrap it puts back is sealed again where it was plain.
  return () => {
    if (signedOutSince(since)) return;
    if (hasSamePinWrap(blob)) {
      putBack();
      void sealLocalPinWrap();
    }
  };
}

/**
 * This device's copy of a built wrap sealed under the device key, for
 * `storeBuiltPinWrap`'s `local`; called before the caller's last check so the
 * store stays synchronous. Null where it does not seal or the seal did not
 * read back: the store then writes it plain and seals afterwards.
 */
export async function sealedLocalPinWrap(blob: PinWrapBlob): Promise<string | null> {
  if (!sealsPinWrapHere()) return null;
  return sealPinCiphertext(blob.pinWrapSalt, blob.pinWrapIV, blob.pinWrapCiphertext);
}

/**
 * Open a PIN wrap held in memory (the account's wrap from a settings row):
 * the phrase, or null when the PIN does not open it. Touches no storage.
 */
export async function openPinWrapBlob(blob: PinWrapBlob, pin: string): Promise<string | null> {
  try {
    const key = await deriveKeyFromPin(pin, base64ToBytes(blob.pinWrapSalt), blob.pinWrapIterations);
    return await aesGcmDecrypt(key, base64ToBytes(blob.pinWrapCiphertext), base64ToBytes(blob.pinWrapIV));
  } catch {
    return null;
  }
}

/** The local wrap's salt and ciphertext as one value. An unlock that starts
 *  under one stamp and ends under another opened a wrap this device no longer
 *  holds, so the lock screen drops its answer. Pinned by */
export function pinWrapStamp(): string {
  try {
    const stored = localStorage.getItem(PIN_WRAPPED);
    // By the plain ciphertext, so a wrap sealed under the device key while a
    // check runs (pinWrapSeal.ts) is still the same wrap.
    return `${localStorage.getItem(PIN_PBKDF2_SALT) ?? ''}:${stored === null ? '' : storedWrapId(stored)}`;
  } catch {
    return '';
  }
}

/**
 * True when the wrap this device holds IS the given one, by salt and
 * ciphertext. syncPinWrap asks it so a PIN changed on another device, which
 * re-wraps under the new PIN, replaces the blob here rather than leaving a
 * wrap the retired PIN still opens.
 */
export function hasSamePinWrap(
  blob: Pick<PinWrapBlob, 'pinWrapSalt' | 'pinWrapCiphertext'> & Partial<Pick<PinWrapBlob, 'pinWrapIV'>>,
): boolean {
  try {
    const stored = localStorage.getItem(PIN_WRAPPED);
    if (stored === null || localStorage.getItem(PIN_PBKDF2_SALT) !== blob.pinWrapSalt) return false;
    if (!isSealedPinWrap(stored)) {
      return stored === blob.pinWrapCiphertext
        && (blob.pinWrapIV === undefined || localStorage.getItem(PIN_IV) === blob.pinWrapIV);
    }
    // A sealed wrap names its plain ciphertext by a check value, and the IV
    // must match too, so a salt and IV of one wrap beside the ciphertext of
    // another (a torn write) is never the same wrap.
    return storedWrapId(stored) === plainWrapId(blob.pinWrapCiphertext)
      && (blob.pinWrapIV === undefined || localStorage.getItem(PIN_IV) === blob.pinWrapIV);
  } catch {
    return false;
  }
}

/**
 * Seal this device's plain PIN wrap under the device key, in the apps
 * (pinWrapSeal.ts). The sealed value replaces the plain one only while the
 * plain one, salt and IV included, is still there, with no await between that
 * check and the write: a wrap another tab or a sign-out changed stays as is.
 */
export async function sealLocalPinWrap(): Promise<void> {
  if (!sealsPinWrapHere()) return;
  let salt: string | null;
  let iv: string | null;
  let plain: string | null;
  try {
    salt = localStorage.getItem(PIN_PBKDF2_SALT);
    iv = localStorage.getItem(PIN_IV);
    plain = localStorage.getItem(PIN_WRAPPED);
  } catch {
    return;
  }
  if (!salt || !iv || !plain || isSealedPinWrap(plain)) return;
  const sealed = await sealPinCiphertext(salt, iv, plain);
  if (!sealed) {
    // Never silent, as the phrase envelope's fall back is not.
    logAuthEvent('auth:pin-wrap-seal-fallback');
    return;
  }
  try {
    if (
      localStorage.getItem(PIN_WRAPPED) === plain
      && localStorage.getItem(PIN_PBKDF2_SALT) === salt
      && localStorage.getItem(PIN_IV) === iv
    ) {
      localStorage.setItem(PIN_WRAPPED, sealed);
    }
  } catch {
    /* stays plain; the next write or boot tries again */
  }
}

/** Whether this device's PIN wrap opens: a plain one always, a sealed one when
 * the device key store opens it (no dialog). A seal that does not open (a
 * restore elsewhere, a key the OS reset) is no door, so code that strips the
 * phrase behind the wrap, or treats it as the last door, asks this first.
 * Only an open is remembered.
 */
const opensMemo = new Map<string, boolean>();

/** Whether this device's PIN wrap is sealed under the device key (no await). */
export function localPinWrapSealed(): boolean {
  try {
    return isSealedPinWrap(localStorage.getItem(PIN_WRAPPED));
  } catch {
    return false;
  }
}
export async function localPinWrapOpens(): Promise<boolean> {
  let stored: string | null;
  let salt: string | null;
  let iv: string | null;
  try {
    stored = localStorage.getItem(PIN_WRAPPED);
    salt = localStorage.getItem(PIN_PBKDF2_SALT);
    iv = localStorage.getItem(PIN_IV);
  } catch {
    return false;
  }
  if (stored === null || !salt || !iv) return false;
  if (!isSealedPinWrap(stored)) return true;
  const known = opensMemo.get(stored);
  if (known !== undefined) return known;
  const opened = await openSealedPinWrap(stored, salt, iv);
  const opens = typeof opened === 'string' && opened !== 'cancelled';
  if (opens) opensMemo.set(stored, true);
  return opens;
}

/**
 * Write a synced PIN wrap into localStorage so app lock works here. The trust
 * gate lives inside so no caller can skip it: on a shared computer the wrap of
 * a four-digit PIN falls to ten thousand offline guesses, so an untrusted
 * device holds none.
 */
export function hydrateLocalPinWrap(blob: PinWrapBlob): void {
  if (!isTrustedDevice()) return;
  // A sync pass that outlived a sign-out must not put the wrap back, or the
  // four-digit PIN opens the signed-out device (liveSignIn.ts).
  if (!hasLiveSignIn()) return;
  const keys = [PIN_PBKDF2_SALT, PIN_IV, PIN_WRAPPED, PIN_ITERATIONS_KEY];
  let previous: (string | null)[];
  try {
    previous = keys.map((k) => localStorage.getItem(k));
  } catch {
    return;
  }
  try {
    localStorage.setItem(PIN_PBKDF2_SALT, blob.pinWrapSalt);
    localStorage.setItem(PIN_IV, blob.pinWrapIV);
    localStorage.setItem(PIN_WRAPPED, blob.pinWrapCiphertext);
    localStorage.setItem(PIN_ITERATIONS_KEY, String(blob.pinWrapIterations ?? LEGACY_PIN_WRAP_ITERATIONS));
  } catch {
    // A store that refuses one of the four keeps the wrap it had, never a
    // salt of one wrap beside the ciphertext of another, which no secret
    // opens (as storeBuiltPinWrap).
    keys.forEach((k, i) => {
      try {
        const v = previous[i];
        if (v === null || v === undefined) localStorage.removeItem(k);
        else localStorage.setItem(k, v);
      } catch { /* */ }
    });
    return;
  }
  // Asked again once written, as storeBuiltPinWrap does.
  if (!hasLiveSignIn() && hasSamePinWrap(blob)) {
    removePinWrappedPhrase();
    return;
  }
  void sealLocalPinWrap();
}

/** Only a Linux keyring shows an unlock dialog, and only one asked for it
 *  waits for the person (75 s); the other stores answer at once. */
function keyringMayAsk(): boolean {
  try {
    const ua = navigator.userAgent.toLowerCase();
    return ua.includes('linux') && !ua.includes('android');
  } catch {
    return false;
  }
}

/** Why a PIN wrap sealed under the device key did not open: the person
 *  dismissed the Linux keyring dialog, or the key store does not open it. */
export type PinWrapUnavailable = 'keyring-cancelled' | 'device-key-unavailable';

/** The wrap a legacy upgrade replaced, by salt and ciphertext. */
export type ReplacedPinWrap = Pick<PinWrapBlob, 'pinWrapSalt' | 'pinWrapCiphertext'>;

/**
 * `onUpgraded` receives the blob a legacy-iteration wrap was re-wrapped into
 * after an unlock, and the wrap it replaced. The caller carries it to the
 * synced settings: an upgrade the account never learns of is undone on the
 * next sync pass and redone on the next unlock.
 */
export async function unwrapPhraseWithPin(
  pin: string,
  onUpgraded?: (blob: PinWrapBlob, replaced: ReplacedPinWrap) => void,
): Promise<string | null | PinWrapUnavailable> {
  // The legacy upgrade below starts after this function's own key
  // derivation, and it must not outlive a sign-out that began during it.
  const startedAt = signInStamp();
  const saltB64 = localStorage.getItem(PIN_PBKDF2_SALT);
  const ivB64 = localStorage.getItem(PIN_IV);
  const stored = localStorage.getItem(PIN_WRAPPED);

  if (!saltB64 || !ivB64 || !stored) return null;
  const wrapAtStart = pinWrapStamp();
  // A wrap sealed under the device key opens through the key store first. A
  // seal that does not open is no wrong PIN: the caller counts nothing and
  // offers the phrase. On Linux this is the moment the keyring may ask to be
  // unlocked, a dialog the person started by submitting the PIN.
  let wrappedB64 = stored;
  if (isSealedPinWrap(stored)) {
    const opened = await openSealedPinWrap(stored, saltB64, ivB64, keyringMayAsk());
    if (opened === 'cancelled') return 'keyring-cancelled';
    if (opened === null) return 'device-key-unavailable';
    wrappedB64 = opened;
  }
  // The caller saves the upgrade only over the wrap it replaced.
  const reportUpgrade = onUpgraded && ((blob: PinWrapBlob) => onUpgraded(blob, { pinWrapSalt: saltB64, pinWrapCiphertext: wrappedB64 }));

  const storedIterations = parseInt(localStorage.getItem(PIN_ITERATIONS_KEY) ?? '', 10) || LEGACY_PIN_WRAP_ITERATIONS;
  const salt = base64ToBytes(saltB64);
  const ciphertext = base64ToBytes(wrappedB64);
  const iv = base64ToBytes(ivB64);

  // Try with stored iteration count first.
  try {
    const key = await deriveKeyFromPin(pin, salt, storedIterations);
    const phrase = await aesGcmDecrypt(key, ciphertext, iv);

    // Auto-upgrade: re-wrap with current iterations if using legacy count.
    if (storedIterations < PIN_PBKDF2_ITERATIONS) upgradeLegacyWrap(phrase, pin, wrapAtStart, startedAt, reportUpgrade);
    // A plain wrap in the apps moves under the device key.
    else if (!isSealedPinWrap(stored)) void sealLocalPinWrap();

    return phrase;
  } catch {
    // If stored iterations differ from legacy, also try legacy as fallback
    // (handles edge case where PIN_ITERATIONS_KEY was lost/corrupt).
    if (storedIterations !== LEGACY_PIN_WRAP_ITERATIONS) {
      try {
        const legacyKey = await deriveKeyFromPin(pin, salt, LEGACY_PIN_WRAP_ITERATIONS);
        const phrase = await aesGcmDecrypt(legacyKey, ciphertext, iv);
        upgradeLegacyWrap(phrase, pin, wrapAtStart, startedAt, reportUpgrade);
        return phrase;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * True when this device's wrap was made with a passcode. The lock screen reads
 * this and nothing else: it opens the wrap, and the wrap and the cached hash
 * can come from different writes (a sync pass that stops between the two).
 */
export function pinWrapIsPasscode(): boolean {
  try {
    return saltIsPasscode(localStorage.getItem(PIN_PBKDF2_SALT));
  } catch {
    return false;
  }
}

/**
 * Re-wrap a legacy-iteration wrap after it opened, in the background, stored
 * only while the wrap it replaces is still this device's, with no await in
 * between: a newer wrap another tab stored under a changed secret is never
 * overwritten. Best effort; a failure leaves the legacy wrap, which opens.
 */
function upgradeLegacyWrap(
  phrase: string,
  pin: string,
  wrapAtStart: string,
  startedAt: SignInStamp,
  onUpgraded?: (blob: PinWrapBlob) => void,
): void {
  void buildPinWrap(phrase, pin)
    .then(async (blob) => {
      const local = await sealedLocalPinWrap(blob);
      if (pinWrapStamp() !== wrapAtStart) return;
      storeBuiltPinWrap(blob, startedAt, local);
      onUpgraded?.(blob);
    })
    .catch(() => { /* best-effort upgrade */ });
}

export function hasPinWrappedPhrase(): boolean {
  try {
    return localStorage.getItem(PIN_WRAPPED) !== null
      && localStorage.getItem(PIN_PBKDF2_SALT) !== null;
  } catch {
    return false;
  }
}

export function removePinWrappedPhrase(): void {
  try {
    localStorage.removeItem(PIN_PBKDF2_SALT);
    localStorage.removeItem(PIN_IV);
    localStorage.removeItem(PIN_WRAPPED);
    localStorage.removeItem(PIN_ITERATIONS_KEY);
  } catch {
    /* storage unavailable */
  }
}
