/**
 * The app lock secret, a 4-digit PIN or a longer passcode. Its PBKDF2 hash
 * syncs in UserSettings; the salt length tells a PIN from a passcode
 * (secretKind.ts). A legacy hash still verifies and is rehashed in memory.
 */

import { createSha256HexHasher } from '@notes/shared/chunked-blob';
import { wipeMedia } from './mediaWipe';
import { bytesToBase64, base64ToBytes } from '@notes/shared';
import type { UserSettings } from './userSettings';
import { credentialKey, isDemoMode } from './demo';
import { isLocalTruthOnly, isNeverSyncedPausedVault } from './localOnly';
import { readStringList } from './localStore';
import { normalizeSecret, saltBytesFor, saltIsPasscode } from './secretKind';
import { isTrustedDevice, trustAwareStorage } from './trustStorage';

// Spec: THREAT_MODEL.md (PBKDF2-SHA256 600k iterations per OWASP 2024)
const ITERATIONS = 600_000;
const LEGACY_ITERATIONS = 100_000;
const KEY_BITS = 256;

// The cache mirrors settings so `hasPin()` can be synchronous. Demo-bucketed,
// so a demo PIN never touches a real account's cache. On an untrusted device
// it lives in tab memory only: a four-digit PIN's salt and hash fall to an
// offline search in minutes.
// Spec: docs/public/THREAT_MODEL.md (Devices not marked as trusted)
const pinCache = trustAwareStorage;
const CACHE_SALT = credentialKey('privacynotes.pinSalt');
const CACHE_HASH = credentialKey('privacynotes.pinHash');
const CACHE_ITERATIONS = credentialKey('privacynotes.pinIterations');
// Device-local duress secret (never synced). Kept in the same trust-aware store
// as the PIN cache so an untrusted device never writes a hash to disk, while a
// trusted device can check it offline on a cold lock screen.
// Spec: docs/public/THREAT_MODEL.md (Duress PIN)
const DURESS_SALT = credentialKey('privacynotes.duressSalt');
const DURESS_HASH = credentialKey('privacynotes.duressHash');
const DURESS_ITERATIONS = credentialKey('privacynotes.duressIterations');
/** Exported key name so open Settings tabs stay in sync on storage events. */
export const DURESS_HASH_KEY = DURESS_HASH;
/** Set when a PIN change made on this device lost to another device's
 *  (userSettings.ts); one account's notice, so bucketed and cleared with the
 *  PIN cache at every account boundary. */
export const PIN_CHANGE_LOST_KEY = credentialKey('privacynotes.pinChangeLost');
/** The cache's keys, for the start purge of a tab's sessionStorage
 *  (trustStorage.ts). */
export const PIN_CACHE_KEYS: readonly string[] = [
  CACHE_SALT,
  CACHE_HASH,
  CACHE_ITERATIONS,
  DURESS_SALT,
  DURESS_HASH,
  DURESS_ITERATIONS,
];
/** A rehash a check holds until a settings pass saves it (`holdRehash`). */
let heldRehash: HeldPinRehash | null = null;
/** Moves at every change of the cached secret and at every account boundary.
 *  A rehash started under another generation holds nothing, also when an
 *  equal secret was cached again since (`holdRehash`). */
let pinGeneration = 0;
let duressGeneration = 0;
/** A wrap upgrade held the same way (`holdPinWrapUpgrade`). */
let heldWrapUpgrade: HeldPinWrapUpgrade | null = null;
/** Open PIN screens holding a proof (`holdPinSurface`). */
let pinSurfaces = 0;
/** Hashes and wrap ciphertexts this tab saved as upgrades (`recordOwnPinUpgrade`). */
const ownUpgrades = new Set<string>();

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('PIN requires a secure connection (HTTPS). Please access the app over HTTPS.');
  }
  const enc = new TextEncoder();
  const material = await crypto.subtle.importKey(
    'raw',
    enc.encode(normalizeSecret(pin)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    material,
    KEY_BITS
  );
  return new Uint8Array(bits);
}

// ── Local cache helpers ──────────────────────────────────────────

function cacheWrite(salt: string | null, hash: string | null, iterations: number | null): void {
  const before = pinCredentialStamp();
  try {
    if (salt && hash) {
      pinCache.setItem(CACHE_SALT, salt);
      pinCache.setItem(CACHE_HASH, hash);
      pinCache.setItem(CACHE_ITERATIONS, String(iterations ?? LEGACY_ITERATIONS));
    } else {
      pinCache.removeItem(CACHE_SALT);
      pinCache.removeItem(CACHE_HASH);
      pinCache.removeItem(CACHE_ITERATIONS);
    }
  } catch { /* storage disabled */ }
  if (pinCredentialStamp() !== before) pinGeneration += 1;
}

/**
 * Sync the local cache from UserSettings after every settings sync. A hash
 * replacing another (the PIN changed elsewhere) ends this tab's windows, so a
 * window opened with the old PIN does not outlive it.
 */
export function syncPinCache(settings: UserSettings): void {
  const before = cachedPinCredential();
  cacheWrite(settings.pinSalt, settings.pinHash, settings.pinIterations);
  if (!before.pinSalt && !before.pinHash) {
    bindInitialPinWindow(settings);
  } else if (before.pinHash !== null && credentialStamp(before) !== pinCredentialStamp()) {
    clearPinUnlock();
  }
  // A duress secret must match the account's main secret kind (PIN vs passcode).
  // Do NOT clear on an empty/unverified settings read (native apps omit sealed
  // PIN fields when the settings seal is temporarily unreadable); verified
  // remote PIN removal clears duress in useSyncOrchestrator, and local removal
  // clears it in clearPinFromSettings.
  if (settings.pinSalt && settings.pinHash && hasDuressPin() && saltIsPasscode(settings.pinSalt) !== duressPinIsPasscode()) {
    clearDuressPin();
  }
}

/**
 * Wipe every account-scoped PIN artifact on this device, at sign-out and on
 * the owner mismatch wipe. Never adopt these keys into settings: a new account
 * on a shared browser would inherit the previous account's PIN hash and sync it.
 */
export function clearPinCache(): void {
  pinGeneration += 1;
  duressGeneration += 1;
  heldRehash = null;
  heldWrapUpgrade = null;
  ownUpgrades.clear();
  cacheWrite(null, null, null);
  clearDuressPin();
  clearPinFailures();
  clearPinUnlock();
  try {
    localStorage.removeItem(PIN_CHANGE_LOST_KEY);
  } catch {
    /* nothing to clear */
  }
}

// ── Public API ───────────────────────────────────────────────────

/** Synchronous check via the local cache (kept in sync by syncPinCache/stagePinHash). */
export function hasPin(): boolean {
  try {
    return (
      pinCache.getItem(CACHE_HASH) !== null &&
      pinCache.getItem(CACHE_SALT) !== null
    );
  } catch {
    return false;
  }
}

/**
 * True when the account's secret, as this device caches its hash, is a
 * passcode. The PIN tab, the note gate, the phrase gate and the app-lock
 * confirm draw their field from it; the lock screen reads the wrap instead
 * (`pinWrapIsPasscode` in biometric.ts), because that is what it opens.
 */
export function pinIsPasscode(): boolean {
  try {
    return saltIsPasscode(pinCache.getItem(CACHE_SALT));
  } catch {
    return false;
  }
}

/** The salt and hash a check was made against, as the synced settings carry them. */
export type PinCredential = Pick<UserSettings, 'pinSalt' | 'pinHash'>;

/** The cached salt and hash, null when this device caches none. */
export function cachedPinCredential(): PinCredential {
  try {
    return { pinSalt: pinCache.getItem(CACHE_SALT), pinHash: pinCache.getItem(CACHE_HASH) };
  } catch {
    return { pinSalt: null, pinHash: null };
  }
}

/** A credential as one comparable value. */
export function credentialStamp(c: PinCredential): string {
  return `${c.pinSalt ?? ''}:${c.pinHash ?? ''}`;
}

/**
 * The cached hash and salt as one value. A check that starts under one stamp
 * and ends under another answered for a secret the account no longer holds
 * (a sync pass replaced it during the derivation), so its answer opens
 * nothing.
 */
export function pinCredentialStamp(): string {
  return credentialStamp(cachedPinCredential());
}

/** A hash of the secret, as the synced settings carry it. */
export type PinHash = { pinSalt: string; pinHash: string; pinIterations: number };

/**
 * Hash a new secret at today's count, in memory, writing nothing. The salt
 * takes the length the secret's kind records (secretKind.ts).
 */
export async function hashPin(pin: string): Promise<PinHash> {
  const salt = crypto.getRandomValues(new Uint8Array(saltBytesFor(pin)));
  const hash = await derive(pin, salt, ITERATIONS);
  return { pinSalt: bytesToBase64(salt), pinHash: bytesToBase64(hash), pinIterations: ITERATIONS };
}

/**
 * Put a new hash into this device's cache before the settings that carry it
 * are saved, and read it back. Null, with the old hash in place, when the
 * store refuses; else a put-back for a save that does not land, a no-op once
 * another hash is cached. Writes keys itself: cacheWrite swallows a refusal.
 */
export function stagePinHash(h: PinHash): (() => void) | null {
  const putBack = stageCachedHash(h, 'main');
  if (!putBack) return null;
  return () => {
    try {
      if (pinCache.getItem(CACHE_HASH) === h.pinHash) putBack();
    } catch { /* */ }
  };
}

function stageCachedHash(h: PinHash, target: 'main' | 'duress'): (() => void) | null {
  const keys = target === 'main'
    ? [CACHE_SALT, CACHE_HASH, CACHE_ITERATIONS] as const
    : [DURESS_SALT, DURESS_HASH, DURESS_ITERATIONS] as const;
  const [salt, hash, iterations] = keys;
  let previous: (string | null)[];
  try {
    previous = keys.map((k) => pinCache.getItem(k));
  } catch {
    return null;
  }
  // Putting the old values back returns the store to a size it already held.
  const putBack = () => {
    if (target === 'main') pinGeneration += 1;
    else duressGeneration += 1;
    keys.forEach((k, i) => {
      try {
        const v = previous[i];
        if (v === null || v === undefined) pinCache.removeItem(k);
        else pinCache.setItem(k, v);
      } catch { /* */ }
    });
  };
  if (target === 'main') pinGeneration += 1;
  else duressGeneration += 1;
  try {
    pinCache.setItem(salt, h.pinSalt);
    pinCache.setItem(hash, h.pinHash);
    pinCache.setItem(iterations, String(h.pinIterations));
    if (pinCache.getItem(salt) !== h.pinSalt || pinCache.getItem(hash) !== h.pinHash) {
      throw new Error('read-back');
    }
  } catch {
    putBack();
    return null;
  }
  return putBack;
}

/** Remove the PIN from settings and clear unlock state. Caller must persist + sync. */
export function clearPinFromSettings(settings: UserSettings): UserSettings {
  heldRehash = null;
  heldWrapUpgrade = null;
  cacheWrite(null, null, null);
  clearDuressPin();
  clearPinUnlock();
  return { ...settings, pinSalt: null, pinHash: null, pinIterations: null };
}

/** A wrap is salt, IV and ciphertext together, the triple syncPinWrap tests. */
export function hasPinWrap(
  s: Pick<UserSettings, 'pinWrapSalt' | 'pinWrapIV' | 'pinWrapCiphertext'>,
): boolean {
  return (
    typeof s.pinWrapSalt === 'string' &&
    typeof s.pinWrapIV === 'string' &&
    typeof s.pinWrapCiphertext === 'string'
  );
}

/**
 * Whether a PIN change must re-wrap the phrase in the same write: the synced
 * wrap and hash must describe the same PIN. A PIN-only account never gains a
 * wrap, a durable copy of the phrase under four digits, without a lock to
 * open.
 */
export function pinChangeNeedsWrap(
  settings: Pick<UserSettings, 'appLockEnabled' | 'pinWrapSalt' | 'pinWrapIV' | 'pinWrapCiphertext'>,
): boolean {
  return settings.appLockEnabled || hasPinWrap(settings);
}

/**
 * A hash at today's count, made after a check proved the secret against a
 * legacy hash, held in memory: saved before the first read of the server row,
 * it would go out as a local change over a newer secret set elsewhere.
 * `saveHeldPinRehash` (pinRecovery.ts) saves it only over the proven hash.
 */
export type HeldPinRehash = { from: PinCredential; to: PinHash };

async function holdRehash(pin: string, from: PinCredential, generation: number): Promise<void> {
  // The salt follows the secret's kind (`saltBytesFor`), the derivation is
  // the one verifyPin runs, so the new hash opens with the same secret.
  const to = await hashPin(pin);
  // A secret replaced during the derivation answers for nothing.
  if (generation !== pinGeneration || pinCredentialStamp() !== credentialStamp(from)) return;
  heldRehash = { from, to };
}

/** The held rehash, once: whoever takes it saves it or drops it. */
export function takeHeldPinRehash(): HeldPinRehash | null {
  const held = heldRehash;
  heldRehash = null;
  return held;
}

/**
 * A legacy wrap the lock screen re-wrapped at today's count, and the wrap it
 * replaced. Held like the hash, and saved with it, for the same reason: a
 * write before the first pull went out as a change made here, and a cache
 * with no merge base pushed it over a newer secret.
 */
export type HeldPinWrapUpgrade = {
  blob: { pinWrapSalt: string; pinWrapIV: string; pinWrapCiphertext: string; pinWrapIterations: number };
  replaced: { pinWrapSalt: string; pinWrapCiphertext: string };
};
export function holdPinWrapUpgrade(upgrade: HeldPinWrapUpgrade): void {
  heldWrapUpgrade = upgrade;
}

export function takeHeldPinWrapUpgrade(): HeldPinWrapUpgrade | null {
  const held = heldWrapUpgrade;
  heldWrapUpgrade = null;
  return held;
}

/** True while a legacy PIN hash or wrap upgrade is held in memory waiting for a real settings read. */
export function hasHeldPinUpgrade(): boolean {
  return heldRehash !== null || heldWrapUpgrade !== null;
}

/**
 * The PIN screens that hold a proof of the secret (the PIN tab, the phrase
 * gate, the app-lock confirm) read a new hash as a secret changed elsewhere
 * and ask again. While one is open a held rehash waits for a later pass.
 */
/** Called when such a screen mounts; the answer is called when it goes. */
export function holdPinSurface(): () => void {
  pinSurfaces += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    pinSurfaces -= 1;
  };
}

export function pinSurfaceOpen(): boolean {
  return pinSurfaces > 0;
}

/**
 * The PIN group this tab saved as an upgrade of the same secret, by hash and
 * by wrap. The push tells it apart from a PIN change made here: when it loses
 * to another device's group it is not a change the person made, and no
 * "change not saved" notice follows (`perKeyMerge` in userSettings.ts).
 */
export function recordOwnPinUpgrade(value: string): void {
  ownUpgrades.add(value);
}

export function isOwnPinUpgrade(group: { pinHash?: string | null; pinWrapCiphertext?: string | null }): boolean {
  return (!!group.pinHash && ownUpgrades.has(group.pinHash)) || (!!group.pinWrapCiphertext && ownUpgrades.has(group.pinWrapCiphertext));
}

/** Whether this device's cached hash is at the older count. */
export function pinHashIsLegacy(): boolean {
  try {
    if (pinCache.getItem(CACHE_HASH) === null) return false;
    const iterations = pinCache.getItem(CACHE_ITERATIONS);
    return (iterations ? Number(iterations) : LEGACY_ITERATIONS) < ITERATIONS;
  } catch {
    return false;
  }
}

/**
 * Verify a candidate PIN. Returns `{ valid, needsRehash }`. `needsRehash` is
 * true for a valid PIN under a hash at the older count; the check then holds a
 * new hash in the background (`holdRehash`), so every caller upgrades it.
 */
export async function verifyPin(pin: string): Promise<{ valid: boolean; needsRehash: boolean }> {
  let saltB64: string | null;
  let hashB64: string | null;
  let iterStr: string | null;
  const generation = pinGeneration;
  try {
    saltB64 = pinCache.getItem(CACHE_SALT);
    hashB64 = pinCache.getItem(CACHE_HASH);
    iterStr = pinCache.getItem(CACHE_ITERATIONS);
  } catch {
    return { valid: false, needsRehash: false };
  }
  if (!saltB64 || !hashB64) return { valid: false, needsRehash: false };

  const storedIterations = iterStr ? Number(iterStr) : LEGACY_ITERATIONS;
  const salt = base64ToBytes(saltB64);
  const expected = base64ToBytes(hashB64);

  const proven: PinCredential = { pinSalt: saltB64, pinHash: hashB64 };
  const stamp = credentialStamp(proven);
  const unchanged = () => generation === pinGeneration && pinCredentialStamp() === stamp;

  // Try the stored iteration count first.
  if (constantTimeEqual(await derive(pin, salt, storedIterations), expected)) {
    if (!unchanged()) return { valid: false, needsRehash: false };
    if (storedIterations < ITERATIONS) void holdRehash(pin, proven, generation).catch(() => { /* the next check tries again */ });
    return { valid: true, needsRehash: storedIterations < ITERATIONS };
  }

  // Stop before a second derivation if another tab or sync replaced the PIN.
  if (!unchanged()) return { valid: false, needsRehash: false };

  // Auto-recovery: if the cache has the wrong iteration count (e.g.
  // syncPinCache wrote the legacy fallback because pinIterations was
  // null in the synced settings blob), retry with the other known
  // count. Fixes the cache on success so subsequent verifies are fast.
  const altIterations = storedIterations === ITERATIONS ? LEGACY_ITERATIONS : ITERATIONS;
  if (constantTimeEqual(await derive(pin, salt, altIterations), expected)) {
    if (!unchanged()) return { valid: false, needsRehash: false };
    // Fix the stale cache so this only costs one extra derive once.
    try { pinCache.setItem(CACHE_ITERATIONS, String(altIterations)); } catch { /* */ }
    if (altIterations < ITERATIONS) void holdRehash(pin, proven, generation).catch(() => { /* the next check tries again */ });
    return { valid: true, needsRehash: altIterations < ITERATIONS };
  }

  return { valid: false, needsRehash: false };
}

/** Constant-time comparison of two equal-length byte arrays. */
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

// ── Device-local duress PIN / passcode ───────────────────────────

/** True when this device has a usable duress PIN or passcode stored. */
export function hasDuressPin(): boolean {
  if (!isDemoMode() && (isLocalTruthOnly() || isNeverSyncedPausedVault() || !isTrustedDevice())) {
    return false;
  }
  try {
    return (
      pinCache.getItem(DURESS_HASH) !== null &&
      pinCache.getItem(DURESS_SALT) !== null
    );
  } catch {
    return false;
  }
}

/** True when this device's stored duress secret is a passcode (24-byte salt). */
export function duressPinIsPasscode(): boolean {
  try {
    return saltIsPasscode(pinCache.getItem(DURESS_SALT));
  } catch {
    return false;
  }
}

/**
 * Hash and store a device-local duress PIN or passcode, read back to confirm
 * persistence. Restores the prior duress secret if the store refuses the write.
 * Pass `shouldCommit` to abort cleanly before writing if a sign-out or remote
 * credential change occurred during PBKDF2 derivation.
 */
export async function setDuressPin(secret: string, shouldCommit?: () => boolean): Promise<boolean> {
  if (!isDemoMode() && (isLocalTruthOnly() || isNeverSyncedPausedVault() || !isTrustedDevice())) {
    return false;
  }
  const hashed = await hashPin(secret);
  if (shouldCommit && !shouldCommit()) return false;
  if (!isDemoMode() && (isLocalTruthOnly() || isNeverSyncedPausedVault() || !isTrustedDevice())) {
    return false;
  }
  return stageCachedHash(hashed, 'duress') !== null;
}

/** Snapshot of this device's stored duress secret, for rollback on a refused PIN removal. */
export type DuressPinSnapshot = { salt: string; hash: string; iterations: string | null } | null;

/** Capture this device's stored duress hash before a tentative PIN removal. */
export function snapshotDuressPin(): DuressPinSnapshot {
  try {
    const salt = pinCache.getItem(DURESS_SALT);
    const hash = pinCache.getItem(DURESS_HASH);
    if (!salt || !hash) return null;
    return { salt, hash, iterations: pinCache.getItem(DURESS_ITERATIONS) };
  } catch {
    return null;
  }
}

/** Comparable stamp of the cached duress credential (salt, hash, iterations). */
export function duressCredentialStamp(): string {
  try {
    return `${pinCache.getItem(DURESS_SALT) ?? ''}:${pinCache.getItem(DURESS_HASH) ?? ''}:${pinCache.getItem(DURESS_ITERATIONS) ?? ''}`;
  } catch {
    return '::';
  }
}

/** Restore a previously snapshotted duress secret when a tentative PIN removal failed to save. */
export function restoreDuressPin(snap: DuressPinSnapshot): void {
  if (!snap) return;
  duressGeneration += 1;
  try {
    pinCache.setItem(DURESS_SALT, snap.salt);
    pinCache.setItem(DURESS_HASH, snap.hash);
    if (snap.iterations !== null) pinCache.setItem(DURESS_ITERATIONS, snap.iterations);
    else pinCache.removeItem(DURESS_ITERATIONS);
  } catch { /* storage disabled */ }
}

/** Remove this device's duress PIN or passcode. */
export function clearDuressPin(): void {
  duressGeneration += 1;
  try {
    pinCache.removeItem(DURESS_SALT);
    pinCache.removeItem(DURESS_HASH);
    pinCache.removeItem(DURESS_ITERATIONS);
  } catch { /* storage disabled */ }
}

function duressRuntimeAllowed(): boolean {
  if (isDemoMode()) return true;
  if (!isTrustedDevice()) return false;
  if (isLocalTruthOnly()) { clearDuressPin(); return false; }
  return !isNeverSyncedPausedVault();
}

/** Verify a candidate secret against this device's stored duress hash. */
export async function verifyDuressPin(candidate: string): Promise<boolean> {
  // Never wipe an untrusted tab, unsynced local-truth vault, or never-synced paused vault.
  if (!duressRuntimeAllowed()) return false;
  const generation = duressGeneration;
  let saltB64: string | null;
  let hashB64: string | null;
  let iterStr: string | null;
  try {
    saltB64 = pinCache.getItem(DURESS_SALT);
    hashB64 = pinCache.getItem(DURESS_HASH);
    iterStr = pinCache.getItem(DURESS_ITERATIONS);
  } catch {
    return false;
  }
  if (!saltB64 || !hashB64) return false;
  const stamp = `${saltB64}:${hashB64}:${iterStr ?? ''}`;
  try {
    const rawIter = iterStr ? Math.floor(Number(iterStr)) : ITERATIONS;
    const iterations =
      Number.isFinite(rawIter) && rawIter >= LEGACY_ITERATIONS && rawIter <= 2_000_000
        ? rawIter
        : ITERATIONS;
    const salt = base64ToBytes(saltB64);
    const expected = base64ToBytes(hashB64);
    if (salt.length === 0 || expected.length !== 32) return false;
    const derived = await derive(candidate, salt, iterations);
    if (!duressRuntimeAllowed() || generation !== duressGeneration || duressCredentialStamp() !== stamp) {
      return false;
    }
    return constantTimeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * Check a candidate against the duress hash, when present, and the main gate.
 * Both run in parallel so a wrong guess does not pay twice, and a duress match
 * wins even if a sync changed the main PIN mid-check. `sequential` keeps a
 * duress PIN from waiting on an OS keyring prompt `runMain` may open (Linux).
 */
export async function verifyWithDuress<T>(
  candidate: string,
  runMain: () => Promise<T>,
  opts?: { sequential?: boolean },
): Promise<{ duress: true } | { duress: false; main: T }> {
  if (!hasDuressPin()) {
    return { duress: false, main: await runMain() };
  }
  if (opts?.sequential) {
    if (await verifyDuressPin(candidate)) return { duress: true };
    return { duress: false, main: await runMain() };
  }
  const duressPromise = verifyDuressPin(candidate);
  const mainPromise = runMain();
  // Prevent unhandled rejection if duress wins before main settles.
  mainPromise.catch(() => {});
  if (await duressPromise) return { duress: true };
  return { duress: false, main: await mainPromise };
}

// Brute-force protection - exponential backoff on failed attempts.
// localStorage-backed (not sessionStorage) so tab close doesn't reset it.
// UX gate only: offline PBKDF2 brute-force bypasses this entirely.

const MAX_ATTEMPTS = 5;
const BASE_LOCKOUT_SECONDS = 30;
// The wait stops doubling at one hour. Anyone at the device can run the count
// up, and a person who cannot get past the wait may have no other way in; at
// one try an hour the 10,000 PINs still take more than a year.
// Spec: docs/public/THREAT_MODEL.md (PIN lockout)
const MAX_LOCKOUT_SECONDS = 3600;
const LOCKOUT_ATTEMPTS_KEY = credentialKey('privacynotes.pinFailCount');
const LOCKOUT_UNTIL_KEY = credentialKey('privacynotes.pinLockedUntil');

/** Record a failed PIN attempt. Returns the lockout state. */
export function recordPinFailure(): { locked: boolean; secondsLeft: number; attempts: number } {
  try {
    const count = Number(localStorage.getItem(LOCKOUT_ATTEMPTS_KEY) || '0') + 1;
    localStorage.setItem(LOCKOUT_ATTEMPTS_KEY, String(count));
    if (count >= MAX_ATTEMPTS) {
      // Exponential backoff: 30s, 60s, 120s, 240s... up to one hour.
      const lockoutMs = Math.min(BASE_LOCKOUT_SECONDS * Math.pow(2, count - MAX_ATTEMPTS), MAX_LOCKOUT_SECONDS) * 1000;
      const until = Date.now() + lockoutMs;
      localStorage.setItem(LOCKOUT_UNTIL_KEY, String(until));
      return { locked: true, secondsLeft: Math.ceil(lockoutMs / 1000), attempts: count };
    }
    return { locked: false, secondsLeft: 0, attempts: count };
  } catch {
    return { locked: false, secondsLeft: 0, attempts: 0 };
  }
}

/** Clear failure count on successful verify. */
export function clearPinFailures(): void {
  try {
    localStorage.removeItem(LOCKOUT_ATTEMPTS_KEY);
    localStorage.removeItem(LOCKOUT_UNTIL_KEY);
  } catch { /* ignore */ }
}

/** Returns current lockout state `{ locked, secondsLeft, attempts }`. */
export function getPinLockoutState(): { locked: boolean; secondsLeft: number; attempts: number } {
  try {
    const attempts = Number(localStorage.getItem(LOCKOUT_ATTEMPTS_KEY) || '0');
    const until = Number(localStorage.getItem(LOCKOUT_UNTIL_KEY) || '0');
    if (until > Date.now()) {
      // A wait stored before the cap, or a clock set back, still ends within the cap.
      const secondsLeft = Math.min(Math.ceil((until - Date.now()) / 1000), MAX_LOCKOUT_SECONDS);
      return { locked: true, secondsLeft, attempts };
    }
    // Lockout expired - keep the attempt count so the next failure
    // escalates the backoff further.
    return { locked: false, secondsLeft: 0, attempts };
  } catch {
    return { locked: false, secondsLeft: 0, attempts: 0 };
  }
}

// ─────────────────────────────────────────────────────────────────
// Session-level unlock memory
// ─────────────────────────────────────────────────────────────────

// sessionStorage-backed: a closed tab always re-locks, never synced. Two
// stamps: an app unlock keeps strangers out but opens nothing behind the PIN
// gate, which guards a protected note while others can see the screen. A PIN
// entered at the gate refreshes both.
const UNLOCKED_KEY = credentialKey('privacynotes.pinUnlockedAt');
const APP_UNLOCKED_KEY = credentialKey('privacynotes.appUnlockedAt');
// The time to ask again that this tab last measured its PIN window with. The
// stamp of an unlock is this tab's alone, while the setting is shared by
// every tab of the browser and can change with no call in this one (another
// tab, a sync pass). Kept beside the stamp so the tab knows which time its
// window was running on when it meets a new one. See `settlePinWindow`.
const WINDOW_MINUTES_KEY = credentialKey('privacynotes.pinWindowMinutes');

const WINDOW_TAG_KEY = credentialKey('privacynotes.pinWindowTag');

function removePinStamp(): void {
  sessionStorage.removeItem(UNLOCKED_KEY);
  sessionStorage.removeItem(WINDOW_TAG_KEY);
}

// Keep the verifier itself out of tab storage. The empty cache can be
// populated by the first settings pass.
function pinWindowTag(value = pinCredentialStamp()): string {
  if (value === ':') return 'empty';
  const hash = createSha256HexHasher();
  hash.update(new TextEncoder().encode(value));
  return hash.digestHex();
}

// Bind at the confirmed fill. A later read could already see a replacement
function bindInitialPinWindow(initial: PinCredential): void {
  const expected = credentialStamp(initial);
  if (!initial.pinHash || !initial.pinSalt || expected !== pinCredentialStamp()) return;
  try {
    const raw = sessionStorage.getItem(UNLOCKED_KEY);
    if (raw && sessionStorage.getItem(WINDOW_TAG_KEY) === `${raw}:empty`) {
      sessionStorage.setItem(WINDOW_TAG_KEY, `${raw}:${pinWindowTag(expected)}`);
    }
  } catch { /* An unbound window will ask again. */ }
}

export function watchPinWindow(minutes: number, lock: () => void): () => void {
  let stamp = pinCredentialStamp();
  let firstSalt: string | null = null;
  const changed = (event: StorageEvent) => {
    if (event.key !== null && !PIN_CACHE_KEYS.includes(event.key)) return;
    // The cache writes salt before hash. Both queued values must still
    // match, even if this tab slept through the whole update.
    if (stamp === ':' && event.key === CACHE_SALT && event.oldValue === null && event.newValue
      && event.newValue === cachedPinCredential().pinSalt) {
      firstSalt = event.newValue;
      return;
    }
    if (event.key === CACHE_HASH && event.oldValue === null && firstSalt) {
      bindInitialPinWindow({ pinSalt: firstSalt, pinHash: event.newValue });
    }
    firstSalt = null;
    const next = pinCredentialStamp();
    const expired = shouldPromptForPin(minutes);
    if (stamp === ':' && !expired) stamp = next;
    if (next !== stamp || (minutes !== 0 && expired)) lock();
  };
  window.addEventListener('storage', changed);
  return () => window.removeEventListener('storage', changed);
}

function stamp(keys: string[]): void {
  try {
    const now = String(Date.now());
    for (const key of keys) sessionStorage.setItem(key, now);
    if (keys.includes(UNLOCKED_KEY)) sessionStorage.setItem(WINDOW_TAG_KEY, `${now}:${pinWindowTag()}`);
  } catch {
    /* private mode / storage off - user will be re-prompted, which is
       the safe default */
  }
}

/** The PIN gate opened: protected notes, the phrase view and the app lock. */
export function markPinUnlocked(): void {
  stamp([UNLOCKED_KEY, APP_UNLOCKED_KEY]);
}

/** The app lock screen opened. Protected notes stay shut. */
export function markAppUnlocked(): void {
  stamp([APP_UNLOCKED_KEY]);
}

/**
 * "Lock" on one protected note. The PIN window stays open for every
 * other protected note and the phrase view; this note alone asks again,
 * until the PIN opens it. Kept in sessionStorage beside the window's stamp,
 * so a reload keeps it shut and closing the tab forgets it.
 */
const RELOCKED_KEY = credentialKey('privacynotes.relockedNotes');

const readRelocked = () => readStringList(RELOCKED_KEY, 'session');

function writeSessionList(key: string, ids: string[]): void {
  try {
    if (ids.length) sessionStorage.setItem(key, JSON.stringify(ids));
    else sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/**
 * The notes of that list shut by a fresh protect or as the copy of a guarded
 * note (`gateUntilUnlock`), not by Lock. Any unlock opens these
 * (`openFreshGates`), where a note shut with Lock waits for its own gate.
 * Kept in sessionStorage like the list, so a reload keeps them shut.
 */
const FRESH_GATES_KEY = credentialKey('privacynotes.freshGatedNotes');

const readFreshGates = () => readStringList(FRESH_GATES_KEY, 'session');

function addRelocked(id: string): void {
  wipeMedia(true);
  const ids = readRelocked();
  if (!ids.includes(id)) writeSessionList(RELOCKED_KEY, [...ids, id]);
}

function notifyRelock(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
    window.dispatchEvent(new Event('pn-pin-relock'));
  }
}

/** Shut this one note now, whatever the window says. */
export function relockNote(id: string): void {
  notifyRelock();
  addRelocked(id);
  // Lock wins over a fresh gate: only this note's own gate opens it now.
  const fresh = readFreshGates();
  if (fresh.includes(id)) writeSessionList(FRESH_GATES_KEY, fresh.filter((x) => x !== id));
}

/**
 * Shut a note until the next unlock, whatever the window says: a note just
 * protected, or the copy of a note the PIN guards right now.
 */
export function gateUntilUnlock(id: string): void {
  const wasLocked = readRelocked().includes(id) && !readFreshGates().includes(id);
  addRelocked(id);
  if (wasLocked) return;
  const fresh = readFreshGates();
  if (!fresh.includes(id)) writeSessionList(FRESH_GATES_KEY, [...fresh, id]);
}

/** An unlock: the notes `gateUntilUnlock` shut follow the window again. */
export function openFreshGates(): void {
  const fresh = readFreshGates();
  if (!fresh.length) return;
  writeSessionList(RELOCKED_KEY, readRelocked().filter((x) => !fresh.includes(x)));
  writeSessionList(FRESH_GATES_KEY, []);
}

/** The note was shut with Lock and the PIN has not opened it since. */
export function isNoteRelocked(id: string): boolean {
  return readRelocked().includes(id);
}

/** The PIN opened this note: it follows the shared window again. */
export function clearNoteRelock(id: string): void {
  writeSessionList(RELOCKED_KEY, readRelocked().filter((x) => x !== id));
  const fresh = readFreshGates();
  if (fresh.includes(id)) writeSessionList(FRESH_GATES_KEY, fresh.filter((x) => x !== id));
}

/**
 * "Lock now" on a protected section: the twin of `relockNote` for a whole
 * section. A fresh protect also lands here, so the switch shuts the section
 * at once.
 */
const RELOCKED_VIEWS_KEY = credentialKey('privacynotes.relockedViews');

const readRelockedViews = () => readStringList(RELOCKED_VIEWS_KEY, 'session');

export function relockView(view: string): void {
  notifyRelock();
  wipeMedia(true);
  const views = readRelockedViews();
  if (views.includes(view)) return;
  writeSessionList(RELOCKED_VIEWS_KEY, [...views, view]);
}

export function isViewRelocked(view: string): boolean {
  return readRelockedViews().includes(view);
}

/** The section's own gate opened it: it follows the shared window again. */
export function clearViewRelock(view: string): void {
  const views = readRelockedViews().filter((v) => v !== view);
  writeSessionList(RELOCKED_VIEWS_KEY, views);
}

/** End both windows: the app locked, or the PIN changed hands. */
export function clearPinUnlock(): void {
  wipeMedia(true);
  try {
    removePinStamp();
    sessionStorage.removeItem(APP_UNLOCKED_KEY);
    sessionStorage.removeItem(WINDOW_MINUTES_KEY);
    sessionStorage.removeItem(RELOCKED_KEY);
    sessionStorage.removeItem(FRESH_GATES_KEY);
    sessionStorage.removeItem(RELOCKED_VIEWS_KEY);
  } catch {
    /* ignore */
  }
  // Notify ephemeral in-memory surfaces (e.g. Canvas clipboard) on lock or sign-out.
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
    window.dispatchEvent(new Event('pn-security-clear'));
  }
}

/**
 * Whether the window on this stamp has run out. A window found run out loses
 * its stamp, so a clock set back afterwards opens nothing, and a stamp later
 * than now (the clock was set back since the unlock) counts as run out.
 */
function windowExpired(key: string, timeoutMinutes: number): boolean {
  let raw: string | null;
  let current = true;
  try {
    raw = sessionStorage.getItem(key);
    if (raw && key === UNLOCKED_KEY) {
      current = sessionStorage.getItem(WINDOW_TAG_KEY) === `${raw}:${pinWindowTag()}`;
    }
  } catch {
    return true;
  }
  if (!raw || (current && timeoutMinutes === 0)) return true;
  const last = Number(raw);
  const now = Date.now();
  const open = Number.isFinite(last) && last <= now && (timeoutMinutes < 0 || now - last <= timeoutMinutes * 60_000);
  if (current && open) return false;
  try {
    if (key === UNLOCKED_KEY) {
      removePinStamp();
      wipeMedia(true);
    } else sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
  return true;
}

/**
 * The first read with a time other than the one this tab's window ran on ends
 * a window that had run out on the old time, so no later time reopens it. An
 * open window stays open on the new time. Done here because another tab or a
 * sync can change the time.
 */
function settlePinWindow(timeoutMinutes: number): void {
  const next = String(timeoutMinutes);
  try {
    const seen = sessionStorage.getItem(WINDOW_MINUTES_KEY);
    if (seen === next) return;
    if (seen !== null) {
      const before = Number(seen);
      if (!Number.isFinite(before) || windowExpired(UNLOCKED_KEY, before)) removePinStamp();
    }
    sessionStorage.setItem(WINDOW_MINUTES_KEY, next);
  } catch {
    /* storage off: windowExpired answers true, which is the safe side */
  }
}

/**
 * True if the user should be asked for the PIN. `timeoutMinutes`: 0 = always,
 * -1 = never (this session), >0 = an idle window that input inside an open
 * protected note restamps (`pinKeepAlive.ts`). Every reader comes through here.
 */
export function shouldPromptForPin(timeoutMinutes: number): boolean {
  settlePinWindow(timeoutMinutes);
  return windowExpired(UNLOCKED_KEY, timeoutMinutes);
}

/**
 * Called before the time to ask again changes, with the present time. A
 * window that has run out stays run out whatever time is chosen next: its
 * stamp is removed, since the stamp of an unlock outlives its window. A
 * window that is still open stays open and runs on the new time.
 */
export function endExpiredPinWindow(timeoutMinutes: number): void {
  if (!shouldPromptForPin(timeoutMinutes)) return;
  try {
    removePinStamp();
  } catch {
    /* ignore */
  }
}

/** The same rule for the app lock screen, over its own stamp. */
export function shouldPromptForAppLock(timeoutMinutes: number): boolean {
  return windowExpired(APP_UNLOCKED_KEY, timeoutMinutes);
}
