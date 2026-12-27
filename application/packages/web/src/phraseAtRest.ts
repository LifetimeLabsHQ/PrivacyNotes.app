/**
 * Spec: THREAT_MODEL.md (phrase wrapped at rest under a
 * non-extractable device key)
 */

import { base64ToBytes, bytesToBase64, hexToBytes, isValidPhrase } from '@notes/shared';
import { db, reopenDb } from './db';
import { PHRASE_STORAGE_KEY, hasPendingPhraseChange } from './authStorage';
import { isTrustedDevice, tabSecrets, trustAwareStorage } from './trustStorage';
import { setSessionSealArmed, settleStoredSession } from './sessionSeal';
import {
  aesGcmEncrypt,
  aesGcmDecrypt,
  hasBiometricCredential,
  hasPinWrappedPhrase,
  invokeTauri,
} from './biometric';
import { keyFromPrf } from './webauthn';
import { settingsLocalKey } from './settingsLocalKey';
import { isMac } from './devices/platform';
import { inNativeShell } from './appShell';
import { logAuthEvent } from './authDiag';
import { isLivePhrase, signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';

// Version-prefixed so a future format change can coexist with old
// envelopes during a migration. A BIP-39 phrase is lowercase words and
// spaces, so the prefix cannot collide with legacy plaintext values.
const ENVELOPE_PREFIX = 'pnwrap1:';
// `pnwrap2:<handle>:<iv>:<ciphertext>`, under the device key. An older
// bundle reads it as no session and shows the sign-in screen.
const DEVICE_ENVELOPE_PREFIX = 'pnwrap2:';
const DEVICE_HKDF_INFO = 'privacynotes-device-wrap-v1';
const DEVICE_SECRET_BYTES = 32;
// Apple `sd1.<hex>.<hex>`, Android `kd1.<hex>.<hex>`, Windows `dp1.<hex>`,
// Linux `ss1.<hex>.<hex>`:
// never a ':', which separates the envelope's parts.
const DEVICE_HANDLE = /^[a-z]{2}\d\.[0-9a-f.]+$/;
// Time limits on the shell, so a store that never answers holds neither the
// boot nor a sign-in. The interactive open waits for the Linux unlock
// dialog, which the native side gives up on after 60 seconds.
const DEVICE_CALL_MS = 15_000;
const DEVICE_PROMPT_MS = 75_000;
// A busy store (a Keystore or DPAPI hiccup) gets one more try after this.
const DEVICE_RETRY_DELAY_MS = 600;
// db.kv: set while the shell answers that it has no device key (Linux
// without an unlocked keyring, a Mac without a Secure Enclave), so the boot
// does not ask at every start. Every write asks again and updates it.
const DEVICE_KEY_MISSING_KV = 'deviceKeyMissing';

// db.kv slot for the device wrap key. Stored as a CryptoKey object
// (structured clone), NOT exported bytes - non-extractable is the
// entire point. Lives beside the owner mirror; account deletion's
// db.delete() destroys it, sign-out leaves it (it wraps nothing once
// the envelope is removed, and the next sign-in reuses it).
const WRAP_KEY_KV = 'phraseWrapKey';

/** True when a stored phrase value is a wrapped envelope rather than
 *  legacy plaintext. */
export function isWrappedEnvelope(value: string): boolean {
  return value.startsWith(ENVELOPE_PREFIX) || value.startsWith(DEVICE_ENVELOPE_PREFIX);
}

export { inNativeShell };

/**
 * True when a stored envelope is under the browser key in an app whose
 * device key it could move to. The boot then writes the phrase again, and
 * the write prefers the device key; a shell without one writes the same
 * kind of envelope back.
 */
export function needsDeviceRewrap(value: string): boolean {
  return value.startsWith(ENVELOPE_PREFIX) && inNativeShell();
}

/** The secret arrives as hex; anything else, or the wrong length, is no secret. */
function deviceSecret(hex: unknown): Uint8Array | null {
  if (typeof hex !== 'string') return null;
  try {
    const bytes = hexToBytes(hex);
    return bytes.length === DEVICE_SECRET_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

function withTimeout<T>(call: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject('timeout'), ms);
    call.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err: unknown) => { clearTimeout(timer); reject(err); },
    );
  });
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function appleDeviceKey(): boolean {
  return __PN_BUILD_PLATFORM__ === 'darwin' || __PN_BUILD_PLATFORM__ === 'ios' || (!__PN_BUILD_PLATFORM__ && isMac());
}

async function markDeviceKeyMissing(missing: boolean): Promise<void> {
  try {
    if (missing) {
      const hint = { key: DEVICE_KEY_MISSING_KV, value: '1', ...(appleDeviceKey() && { appleChecked: true }) };
      await db.kv.put(hint);
    } else await db.kv.delete(DEVICE_KEY_MISSING_KV);
  } catch { /* a hint only: the next write asks again */ }
}

/**
 * True where the OS keeps no device key for this app: the web, and a shell
 * that answered at the last write that it has none. A shell that never
 * wrote, or whose create failed, reads as one with a key.
 */
export async function noDeviceKeyHere(): Promise<boolean> {
  return !inNativeShell() || (await deviceKeyKnownMissing(false));
}

// An Apple hint can reflect a canceled operation. Boot retries a legacy hint
// until the store opens or confirms absence. The PIN tab still reads the last answer.
export async function deviceKeyKnownMissing(forBoot = true): Promise<boolean> {
  try {
    const hint = await db.kv.get(DEVICE_KEY_MISSING_KV);
    if (hint?.value !== '1') return false;
    return !forBoot || !appleDeviceKey() || ('appleChecked' in hint && hint.appleChecked === true);
  } catch {
    return false;
  }
}

/**
 * A fresh device-key secret and its handle; `unsupported` where the shell has
 * no device key. `info` names what the derived key is for, so the phrase
 * envelope and the PIN wrap seal (pinWrapSeal.ts) never share a key.
 */
export async function deviceKeyCreate(info = DEVICE_HKDF_INFO): Promise<{ handle: string; key: CryptoKey } | 'unsupported' | 'failed'> {
  if (!inNativeShell()) return 'unsupported';
  let made: { handle?: unknown; secret?: unknown };
  try {
    made = await withTimeout(invokeTauri<{ handle?: unknown; secret?: unknown }>('device_key_create'), DEVICE_CALL_MS);
  } catch (err) {
    return err === 'unsupported' ? 'unsupported' : 'failed';
  }
  const secret = deviceSecret(made?.secret);
  if (typeof made?.handle !== 'string' || !DEVICE_HANDLE.test(made.handle) || !secret) return 'failed';
  const key = await keyFromPrf(secret, info);
  secret.fill(0);
  return { handle: made.handle, key };
}

/**
 * The wrap key of a device-key handle; `cancelled` when the person dismissed
 * the Linux unlock dialog (asked only when `interactive`), null when the
 * store will not open it.
 */
export async function deviceKeyOpen(handle: string, interactive = false, info = DEVICE_HKDF_INFO): Promise<CryptoKey | 'cancelled' | null> {
  if (!DEVICE_HANDLE.test(handle)) return null;
  let secret: Uint8Array | null;
  try {
    secret = deviceSecret(
      await withTimeout(
        invokeTauri<string>('device_key_open', { handle, interactive }),
        interactive ? DEVICE_PROMPT_MS : DEVICE_CALL_MS,
      ),
    );
  } catch (err) {
    return err === 'cancelled' ? 'cancelled' : null;
  }
  if (!secret) return null;
  const key = await keyFromPrf(secret, info);
  secret.fill(0);
  return key;
}

/**
 * The phrase under the device key, proven to open through the store before
 * it is trusted, or null where there is no device key. A shell that has one
 * and still fails leaves a breadcrumb, so a fall back to the browser key is
 * never silent.
 */
async function sealUnderDeviceKey(phrase: string): Promise<string | null> {
  if (!inNativeShell()) return null;
  try {
    const made = await deviceKeyCreate();
    if (made === 'unsupported') {
      await markDeviceKeyMissing(true);
      return null;
    }
    if (made === 'failed') {
      logAuthEvent('auth:phrase-device-wrap-fallback', { message: 'create' });
      return null;
    }
    const { ciphertext, iv } = await aesGcmEncrypt(made.key, phrase);
    // Round trip through the store, as the next boot will open it.
    const again = await deviceKeyOpen(made.handle);
    if (again === null || again === 'cancelled' || (await aesGcmDecrypt(again, ciphertext, iv)) !== phrase) {
      logAuthEvent('auth:phrase-device-wrap-fallback', { message: 'read-back' });
      return null;
    }
    await markDeviceKeyMissing(false);
    return `${DEVICE_ENVELOPE_PREFIX}${made.handle}:${bytesToBase64(iv)}:${bytesToBase64(ciphertext)}`;
  } catch (err) {
    logAuthEvent('auth:phrase-device-wrap-fallback', { message: (err as Error | null)?.message });
    return null;
  }
}

/**
 * Open a `pnwrap2:` envelope; null when it is malformed or the store will
 * not open it. A busy store gets one more try after a pause; a dismissed
 * unlock dialog is not asked again. Nothing is removed either way, so the
 * next start, or the sign-in screen when the window comes back, asks again.
 */
async function unwrapDeviceEnvelope(value: string, interactive: boolean): Promise<string | null> {
  const parts = value.slice(DEVICE_ENVELOPE_PREFIX.length).split(':');
  if (parts.length !== 3) return null;
  let iv: Uint8Array;
  let ciphertext: Uint8Array;
  try {
    iv = base64ToBytes(parts[1]!);
    ciphertext = base64ToBytes(parts[2]!);
  } catch {
    return null;
  }
  let cancelled = false;
  for (let attempt = 0; attempt < 2 && !cancelled; attempt++) {
    if (attempt > 0) await pause(DEVICE_RETRY_DELAY_MS);
    try {
      const key = await deviceKeyOpen(parts[0]!, interactive);
      if (key === 'cancelled') cancelled = true;
      else if (key) return await aesGcmDecrypt(key, ciphertext, iv);
    } catch { /* retried once, then reported */ }
  }
  logAuthEvent('auth:phrase-device-unwrap-failed', { message: cancelled ? 'cancelled' : undefined });
  return null;
}

/**
 * Deletes the browser key once the phrase is under the device key: a storage
 * engine keeps an overwritten value in its files until it compacts, so the key
 * must not outlive its envelopes. Kept while a phrase-change handover or any
 * storage slot still holds one; untrustedLeftover.ts drops it the same way.
 */
export async function dropBrowserKeyIfUnused(): Promise<void> {
  if (hasPendingPhraseChange()) return;
  for (const store of [localStorage, tabSecrets, sessionStorage]) {
    try {
      if (store.getItem(PHRASE_STORAGE_KEY)?.startsWith(ENVELOPE_PREFIX)) return;
    } catch {
      return;
    }
  }
  try {
    await db.kv.delete(WRAP_KEY_KV);
  } catch { /* the next confirmed write tries again */ }
}

/**
 * The boot's move of a `pnwrap1:` envelope under the device key: it seals under
 * that key only, and writes only over the exact value the boot read, never
 * while the app lock is armed, so it cannot put back a removed phrase.
 */
export function rewrapUnderDeviceKey(phrase: string, from: string, startedAt?: SignInStamp): Promise<boolean> {
  return persistStoredPhrase(phrase, { deviceOnly: true, onlyOver: from, ...(startedAt ? { startedAt } : {}) });
}

/**
 * True when this device keeps its recovery phrase as plain text, a value that
 * no wrap has replaced. The PIN tab warns while it holds. With the app lock on
 * nothing is stored in this slot, so it is false.
 */
export function storedPhraseUnwrapped(): boolean {
  try {
    const stored = trustAwareStorage.getItem(PHRASE_STORAGE_KEY);
    return !!stored && !isWrappedEnvelope(stored) && isValidPhrase(stored);
  } catch {
    return false;
  }
}

function isCryptoKey(v: unknown): v is CryptoKey {
  return typeof CryptoKey !== 'undefined' && v instanceof CryptoKey;
}

/**
 * Read the device wrap key, creating it on first use. The key is generated
 * outside the Dexie transaction (an awaited non-IDB call inside one
 * auto-commits it); a rw transaction then re-checks, so two tabs racing here
 * converge on the first writer's key and each envelope opens in both.
 */
async function getOrCreateWrapKey(): Promise<CryptoKey> {
  const existing = await db.kv.get(WRAP_KEY_KV);
  if (isCryptoKey(existing?.value)) return existing.value;
  const fresh = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable: the property this module exists for
    ['encrypt', 'decrypt'],
  );
  return db.transaction('rw', db.kv, async () => {
    const again = await db.kv.get(WRAP_KEY_KV);
    if (isCryptoKey(again?.value)) return again.value;
    await db.kv.put({ key: WRAP_KEY_KV, value: fresh });
    return fresh;
  });
}

async function readWrapKey(): Promise<CryptoKey | null> {
  const entry = await db.kv.get(WRAP_KEY_KV);
  return isCryptoKey(entry?.value) ? entry.value : null;
}

/** True when this device holds the app lock's own copy of the phrase (the
 *  PIN or passcode wrap, or a biometric enrollment), whatever the switch
 *  says. With one and no stored phrase, the start shows the lock screen. */
export function hasLockWrap(): boolean {
  return hasPinWrappedPhrase() || hasBiometricCredential();
}

/**
 * True when the app lock is the only door: setting on AND a PIN or biometric
 * wrap exists. Sign-ins check it, as arming strips the phrase envelope. Not
 * inside persistStoredPhrase: pinRecovery.ts and BiometricTab.tsx write the
 * phrase back while removing a lock factor, so a guard there strands them.
 */
export function appLockArmed(): boolean {
  if (!hasLockWrap()) return false;
  // Raw read of the cached settings blob rather than loadLocalSettings,
  // following bumpNotesCreated: the userSettings import chain reads
  // browser globals at module load, and this module is imported by the
  // OAuth path, which must stay light. Only one boolean is needed, and
  // anything other than a stored true answers "not armed", which is the
  // safe side here - the write it gates is what restores a lost session.
  try {
    const raw = localStorage.getItem(settingsLocalKey());
    if (!raw) return false;
    const cache = JSON.parse(raw) as { settings?: { appLockEnabled?: unknown } };
    return cache.settings?.appLockEnabled === true;
  } catch {
    return false;
  }
}

// The stored session is sealed while the lock is armed (sessionSeal.ts), on a
// trusted tab only: the wraps and the setting are shared with an untrusted
// tab of the same browser, which keeps its session in memory.
setSessionSealArmed(() => isTrustedDevice() && appLockArmed());

// Set when a write of the live sign-in's phrase found no key to wrap it
// under and so stored nothing: the session lives in this tab's memory only.
// Holds the sign-in stamp, so a sign-out ends it without a call.
let memoryOnlySince: SignInStamp | null = null;
const memoryOnlyListeners = new Set<() => void>();

function setMemoryOnly(stamp: SignInStamp | null): void {
  if (memoryOnlySince === stamp) return;
  memoryOnlySince = stamp;
  for (const fn of memoryOnlyListeners) fn();
}

/** A memory-only spell of the sign-in that is still live. */
function memoryOnlyLive(): boolean {
  return memoryOnlySince !== null && !signedOutSince(memoryOnlySince);
}

/**
 * True when this tab holds the session's phrase in memory only: the last write
 * stored nothing and no lock wrap holds it, so a reload signs out (the banner
 * says so). With a wrap the next start shows the lock screen instead (App.tsx).
 */
export function phraseHeldInMemoryOnly(): boolean {
  if (!memoryOnlyLive()) return false;
  if (hasLockWrap()) return false;
  try {
    return !trustAwareStorage.getItem(PHRASE_STORAGE_KEY);
  } catch {
    return true;
  }
}

/** Called when `phraseHeldInMemoryOnly` may have changed. Returns the unsubscribe. */
export function onPhraseMemoryOnlyChange(fn: () => void): () => void {
  memoryOnlyListeners.add(fn);
  return () => { memoryOnlyListeners.delete(fn); };
}

/**
 * The phrase under the browser key, with one more try after a reopen of the
 * database: iOS WebKit severs the IndexedDB connection of a backgrounded
 * standalone app, and only a reopen brings it back (as in
 * `unwrapStoredEnvelope`). Throws when both tries fail.
 */
async function sealUnderBrowserKeyWithRetry(phrase: string): Promise<string> {
  try {
    return await sealUnderBrowserKey(phrase);
  } catch (err) {
    // Logged once per memory-only spell: a settings pass asks again each
    // time (syncPinWrap), and the auth log keeps only its last entries.
    if (!memoryOnlyLive()) logAuthEvent('auth:phrase-wrap-retry', { message: (err as Error | null)?.message });
    try { await reopenDb(); } catch { /* the second try reports it */ }
    return sealUnderBrowserKey(phrase);
  }
}

function refuseStaleWrite(): false {
  logAuthEvent('auth:phrase-persist-refused');
  return false;
}

/**
 * Persists the session phrase as a wrapped envelope, never plain: a key that
 * fails twice writes nothing and answers false. A stale or sign-out-overtaken
 * write is refused (liveSignIn.ts). Answers whether the phrase is at rest,
 * read back as the next start does: trustAwareStorage swallows refused writes.
 */
export async function persistStoredPhrase(
  phrase: string,
  opts: { deviceOnly?: boolean; onlyOver?: string; startedAt?: SignInStamp } = {},
): Promise<boolean> {
  const stamp = opts.startedAt ?? signInStamp();
  if (signedOutSince(stamp) || !isLivePhrase(phrase)) return refuseStaleWrite();
  let value: string | null;
  try {
    value = (await sealUnderDeviceKey(phrase)) ?? (opts.deviceOnly ? null : await sealUnderBrowserKeyWithRetry(phrase));
  } catch (err) {
    // No key to wrap under: store nothing, never the plain phrase.
    // Breadcrumbed so a device that cannot wrap is visible in the auth log,
    // once per memory-only spell (see the retry above).
    if (!memoryOnlyLive()) {
      logAuthEvent('auth:phrase-wrap-failed', {
        message: (err as Error | null)?.message,
      });
    }
    if (!opts.deviceOnly && !signedOutSince(stamp) && isLivePhrase(phrase)) setMemoryOnly(stamp);
    return false;
  }
  // `deviceOnly` (the boot's move) writes nothing without a device key.
  if (value === null) return false;
  // The wrap awaited IndexedDB and WebCrypto, and a sign-out can have
  // begun meanwhile.
  if (signedOutSince(stamp) || !isLivePhrase(phrase)) return refuseStaleWrite();
  // `onlyOver`: only over the exact value the caller read, and never behind
  // an armed lock, whose arming emptied the slot.
  if (opts.onlyOver !== undefined && (appLockArmed() || trustAwareStorage.getItem(PHRASE_STORAGE_KEY) !== opts.onlyOver)) {
    return false;
  }
  trustAwareStorage.setItem(PHRASE_STORAGE_KEY, value);
  // Asked again once written. Another tab runs alongside this one, and its
  // notice, lock arming or removal can fall between the check above and the
  // write: then this write undoes itself, unless a newer one replaced it.
  if (signedOutSince(stamp) || !isLivePhrase(phrase) || (opts.onlyOver !== undefined && appLockArmed())) {
    if (trustAwareStorage.getItem(PHRASE_STORAGE_KEY) === value) trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
    return refuseStaleWrite();
  }
  if ((await readResumablePhrase()) === phrase) {
    if (value.startsWith(DEVICE_ENVELOPE_PREFIX)) await dropBrowserKeyIfUnused();
    setMemoryOnly(null);
    // The phrase is at rest again (the lock off, or a door removed): the
    // session follows the lock's state.
    settleStoredSession();
    return true;
  }
  logAuthEvent('auth:phrase-persist-unconfirmed');
  // A store that refused the write leaves the session in memory too; the
  // getter shows the banner only while the slot is really empty.
  if (!opts.deviceOnly && !signedOutSince(stamp) && isLivePhrase(phrase)) setMemoryOnly(stamp);
  return false;
}

/**
 * The phrase sealed under this device's wrap key, as an envelope
 * `unwrapStoredEnvelope` opens, or null when the device cannot wrap. Never the
 * plaintext: a handover record must never hold a phrase in the clear.
 */
export async function sealPhraseForDevice(phrase: string): Promise<string | null> {
  try {
    return (await sealUnderDeviceKey(phrase)) ?? (await sealUnderBrowserKey(phrase));
  } catch {
    return null;
  }
}

/**
 * The phrase under the browser key, proven before it is trusted: the key is
 * re-read through the committed transaction (not the in-memory candidate, which
 * may have lost the create race) and the ciphertext decrypted and compared, as
 * a wrap that cannot decrypt would brick the stored session. Throws on failure.
 */
async function sealUnderBrowserKey(phrase: string): Promise<string> {
  await getOrCreateWrapKey();
  // A device-key write of another flow can drop the key between the two
  // reads (dropBrowserKeyIfUnused); one more create covers that.
  const key = (await readWrapKey()) ?? (await getOrCreateWrapKey(), await readWrapKey());
  if (!key) throw new Error('wrap key unreadable after create');
  const { ciphertext, iv } = await aesGcmEncrypt(key, phrase);
  if ((await aesGcmDecrypt(key, ciphertext, iv)) !== phrase) throw new Error('wrap round trip mismatch');
  return `${ENVELOPE_PREFIX}${bytesToBase64(iv)}:${bytesToBase64(ciphertext)}`;
}

/**
 * Opens a stored envelope back into the phrase. Null when it is malformed or
 * the wrap key is gone (cleared IndexedDB beside a surviving localStorage): the
 * caller demotes to sign-in. One reopen-and-retry absorbs iOS WebKit severing
 * the IndexedDB connection of a backgrounded standalone app.
 */
export async function unwrapStoredEnvelope(
  value: string,
  opts: { interactive?: boolean } = {},
): Promise<string | null> {
  // Only the boot passes `interactive`: it may show the Linux keyring's
  // unlock dialog. Every other read stays silent.
  if (value.startsWith(DEVICE_ENVELOPE_PREFIX)) return unwrapDeviceEnvelope(value, opts.interactive === true);
  if (!value.startsWith(ENVELOPE_PREFIX)) return null;
  const parts = value.slice(ENVELOPE_PREFIX.length).split(':');
  if (parts.length !== 2) return null;
  let iv: Uint8Array;
  let ciphertext: Uint8Array;
  try {
    iv = base64ToBytes(parts[0]!);
    ciphertext = base64ToBytes(parts[1]!);
  } catch {
    return null;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const key = await readWrapKey();
      if (!key) {
        logAuthEvent('auth:phrase-wrap-key-missing');
        return null;
      }
      return await aesGcmDecrypt(key, ciphertext, iv);
    } catch (err) {
      if (attempt === 0) {
        // A severed IndexedDB connection and a genuine decrypt failure
        // both throw; the reopen only helps the first, and one retry
        // costs nothing on the second.
        try { await reopenDb(); } catch { /* ignore */ }
        continue;
      }
      logAuthEvent('auth:phrase-unwrap-failed', {
        message: (err as Error | null)?.message,
      });
    }
  }
  return null;
}

/**
 * The phrase this install still holds, when usable: a boot that cannot finish
 * its handshake demotes to sign-in with it on disk, so the screen can offer to
 * carry on. Null if none, unopenable or not a phrase; sign-out removes it first.
 */
export async function readResumablePhrase(): Promise<string | null> {
  let stored: string | null = null;
  try {
    stored = trustAwareStorage.getItem(PHRASE_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!stored) return null;
  if (isWrappedEnvelope(stored)) {
    const opened = await unwrapStoredEnvelope(stored).catch(() => null);
    return opened && isValidPhrase(opened) ? opened : null;
  }
  return isValidPhrase(stored) ? stored : null;
}
