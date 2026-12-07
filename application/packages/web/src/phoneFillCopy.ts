/**
 * Phone Autofill & Passkeys lifecycle, local encrypted copy refresh, and
 * hardware-bound wrap orchestration (iOS + Android).
 *
 * Security invariants:
 * - Raw `localDataKey` and `fillAppSubkey` NEVER cross Tauri IPC. JS derives
 *   `fillAppSubkey = HKDF(localDataKey, "privacynotes-phone-fill-app-key-v1")`
 *   and seals/opens `app.wrap` using the hardware-derived secret `D_app`
 *   returned by `fill_device_derive`.
 * - Never imported from `pin.ts` so desktop AboutWindow / NinjaWindow bundles
 *   never pull `fill_*` commands into their module graph.
 * Spec: docs/internal/plans/mobile-password-manager.md (section 3 & 4.1)
 */
import { isAppBoundLogin, type LoginCopyEntry } from '@notes/shared/extension';
import { bytesToBase64, base64ToBytes, phraseToSeed } from '@notes/shared';
import type { AppWrapEnvelope, PhoneFillCopyPayload } from '@notes/shared/phone-fill';
import { credentialKey, isDemoMode } from './demo';
import { currentKeyEpoch, holdsEpoch, openWithRingAt } from './keyRing';
import { localDataKeyCopy } from './localKey';
import { registerExtraUnsyncedCounter } from './neverBackedUp';
import { verifyPin } from './pin';
import { isPhoneAutofillPlatform, isPhoneAutofillShown } from './phoneAutofillRelease';
import type { SecretKind } from './secretKind';

export type PhoneFillBiometryType = 'faceId' | 'touchId' | 'fingerprint' | 'none';

export interface PhoneFillStatus {
  enabled: boolean;
  hasSecretWrap: boolean;
  hasBiometricWrap: boolean;
  wipedByLockout: boolean;
  suspendedByPhraseChange: boolean;
  itemCount: number;
  updatedAt: number;
  systemEnabled: boolean;
  chromeThirdPartyMode?: boolean | null;
  blockedBrowserPackage?: string | null;
  quickTypeEnabled: boolean;
  biometryType?: PhoneFillBiometryType | null;
  secretKind?: SecretKind | null;
  account?: string | null;
  appWrapJson?: string | null;
}

export interface QuickTypeIdentity {
  kind: 'password' | 'passkey' | 'totp';
  item: string;
  host: string;
  username: string;
  rpId?: string;
  userHandle?: string;
  credentialId?: string;
}

export interface FillOutboxSummary {
  id: string;
  kind: 'login' | 'loginedit';
  bytes: number;
}

export interface FillOutboxEntry {
  id: string;
  kind: 'login' | 'loginedit';
  payload: string;
}

export type PhoneFillClearMode = 'keep-outbox' | 'all';

const STAGED_SECRET_TTL_MS = 60_000;

let lastFillHash: string | null = null;
let stagedPinSecret: { value: string; expiresAt: number; timer: ReturnType<typeof setTimeout> | null } | null = null;
let cachedQuickTypePref: boolean | null = null;
let cachedInboxPublic: { phraseHash: string; publicB64: string } | null = null;

let syncInFlight: Promise<SyncPhoneFillResult> | null = null;
let queuedSyncOpts: SyncPhoneFillCopyOpts | null = null;
// Bumped by every teardown (clear, phrase-change suspension, remote PIN drop).
// A writer that started under an older value stops before its next native write.
let clearGeneration = 0;
// User-driven writers (enable, resume, PIN re-wrap, biometric re-bind) that a
// teardown waits for, so none of them lands after it and puts files back.
const mutationsInFlight = new Set<Promise<unknown>>();
// Teardowns running now. While one runs, a new sync pass is skipped and a new
// user-driven writer is refused, so nothing starts behind its back (during its
// drain, say) and lands after its native call.
let teardownsRunning = 0;

function trackFillMutation<T>(work: (gen: number) => Promise<T>): Promise<T> {
  if (teardownsRunning > 0) return Promise.reject(new Error('fill_cleared'));
  const run = work(clearGeneration);
  mutationsInFlight.add(run);
  const done = () => {
    mutationsInFlight.delete(run);
  };
  run.then(done, done);
  return run;
}

function assertFillGeneration(gen: number): void {
  if (clearGeneration !== gen) throw new Error('fill_cleared');
}

/**
 * Runs one teardown: every running writer is refused its next native write and
 * waited for, then `body` runs while new writers are held off.
 */
async function runFillTeardown<T>(body: () => Promise<T>, fromSyncPass = false): Promise<T> {
  teardownsRunning += 1;
  try {
    clearGeneration += 1;
    queuedSyncOpts = null;
    lastFillHash = null;
    clearStagedPinForFill();
    // The sync pass's own account-mismatch wipe is `syncInFlight`: waiting
    // for it would never end.
    const sync = !fromSyncPass && syncInFlight ? [syncInFlight] : [];
    await Promise.allSettled([...mutationsInFlight, ...sync]);
    return await body();
  } finally {
    teardownsRunning -= 1;
  }
}

export { isPhoneAutofillPlatform, isPhoneAutofillShown };

/** True when Phone autofill native IPC commands may run (real account on iOS/Android). */
export function isPhoneAutofillSupported(): boolean {
  return isPhoneAutofillShown() && !isDemoMode();
}

/** LocalStorage survivor key for retrying a failed clear on next foreground launch. */
export function phoneFillClearPendingKey(): string {
  return credentialKey('privacynotes.phoneFillClearPending');
}

export function pendingPhoneFillClearMode(): PhoneFillClearMode | null {
  if (isDemoMode()) return null;
  try {
    const raw = localStorage.getItem(phoneFillClearPendingKey());
    if (raw === 'all' || raw === 'keep-outbox') return raw;
    return null;
  } catch {
    return null;
  }
}

export function markPhoneFillClearPending(mode: PhoneFillClearMode): void {
  if (isDemoMode() || !isPhoneAutofillPlatform()) return;
  try {
    const prev = localStorage.getItem(phoneFillClearPendingKey());
    // Never downgrade a pending full wipe ('all') to 'keep-outbox'.
    const next: PhoneFillClearMode = prev === 'all' ? 'all' : mode;
    localStorage.setItem(phoneFillClearPendingKey(), next);
  } catch {
    /* storage unavailable */
  }
}

export function clearPhoneFillPendingMark(): void {
  try {
    localStorage.removeItem(phoneFillClearPendingKey());
  } catch {
    /* storage unavailable */
  }
}

/** Briefly holds a LockScreen-verified PIN/passcode in RAM for D3 recovery. */
export function stageUnlockedPinForFill(secret: string): void {
  if (!isPhoneAutofillSupported() || !secret) return;
  clearStagedPinForFill();
  const timer = setTimeout(() => {
    stagedPinSecret = null;
  }, STAGED_SECRET_TTL_MS);
  stagedPinSecret = { value: secret, expiresAt: Date.now() + STAGED_SECRET_TTL_MS, timer };
}

export function consumeStagedPinForFill(): string | null {
  const held = stagedPinSecret;
  clearStagedPinForFill();
  if (!held || Date.now() > held.expiresAt) return null;
  return held.value;
}

export function clearStagedPinForFill(): void {
  if (stagedPinSecret?.timer) {
    clearTimeout(stagedPinSecret.timer);
  }
  stagedPinSecret = null;
}

export function resetPhoneFillSyncCache(): void {
  lastFillHash = null;
  cachedQuickTypePref = null;
  cachedInboxPublic = null;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (isDemoMode()) throw new Error('demo_mode');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

function randomBytes(len: number): Uint8Array {
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  return buf;
}

function extractMatchableHost(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^androidapp:\/\//i.test(trimmed) || /^android:apk-key-hash:/i.test(trimmed)) return null;
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(withScheme);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.hostname.toLowerCase().replace(/\.+$/, '') || null;
  } catch {
    return null;
  }
}

/** Builds iOS QuickType identities (site domains + usernames only; never passwords/secrets). */
export function buildQuickTypeIdentities(
  items: readonly LoginCopyEntry[],
  _isPro = true,
): QuickTypeIdentity[] {
  const out: QuickTypeIdentity[] = [];
  for (const entry of items) {
    const seenHosts = new Set<string>();
    for (const rawUrl of entry.urls) {
      const host = extractMatchableHost(rawUrl);
      if (!host || seenHosts.has(host)) continue;
      seenHosts.add(host);
      if (entry.password.length > 0) {
        out.push({
          kind: 'password',
          item: entry.item,
          host,
          username: entry.username,
        });
      }
      // Built-in 2FA codes are free on every tier (owner 2026-12-05).
      if (entry.totp.trim()) {
        out.push({
          kind: 'totp',
          item: entry.item,
          host,
          username: entry.username,
        });
      }
    }
    // A passkey an Android app made is that app's alone: iOS gets no identity for it.
    if (entry.passkeys?.length && !isAppBoundLogin(entry.urls)) {
      for (const pk of entry.passkeys) {
        out.push({
          kind: 'passkey',
          item: entry.item,
          host: pk.rpId,
          username: pk.userName || entry.username,
          rpId: pk.rpId,
          userHandle: pk.userHandle,
          credentialId: pk.credentialId,
        });
      }
    }
  }
  return out;
}

async function computeSnapshotHash(
  items: readonly LoginCopyEntry[],
  isPro: boolean,
  quickTypeEnabled: boolean,
  inboxPublicB64: string,
  systemEnabled: boolean,
): Promise<string> {
  const payload = JSON.stringify({ items, isPro, quickTypeEnabled, inboxPublicB64, systemEnabled });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return bytesToBase64(new Uint8Array(digest));
}

async function collectFillLogins(): Promise<LoginCopyEntry[]> {
  const { vaultCopy } = await import('./extensionSync');
  const entries = await vaultCopy();
  const logins: LoginCopyEntry[] = [];
  for (const e of entries) {
    if (e.kind !== 'login') continue;
    // Project only the fields mobile autofill/passkeys use: strip vault notes,
    // custom fields (including hidden values), and CopyVaultExtras flags so
    // unused secrets never enter fill-copy.bin or trigger 8 MiB cap / hash churn.
    logins.push({
      v: e.v,
      kind: 'login',
      item: e.item,
      name: e.name,
      pinned: e.pinned,
      username: e.username,
      password: e.password,
      totp: e.totp,
      urls: e.urls,
      ...(e.passkeys?.length ? { passkeys: e.passkeys } : {}),
    });
  }
  return logins;
}

async function deriveCurrentInboxPublicB64(phrase: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(phrase));
  const phraseHash = bytesToBase64(new Uint8Array(digest));
  if (cachedInboxPublic && cachedInboxPublic.phraseHash === phraseHash) {
    return cachedInboxPublic.publicB64;
  }
  const { deriveInboxKeyPair } = await import('@notes/shared/extension');
  const seed = await phraseToSeed(phrase);
  try {
    const pair = deriveInboxKeyPair(seed);
    const publicB64 = bytesToBase64(pair.publicKey);
    cachedInboxPublic = { phraseHash, publicB64 };
    return publicB64;
  } finally {
    seed.fill(0);
  }
}

function peekAppWrapEpoch(appWrapJson: string): number | null {
  try {
    const parsed = JSON.parse(appWrapJson) as { keyEpoch?: unknown };
    return typeof parsed.keyEpoch === 'number' && Number.isInteger(parsed.keyEpoch) ? parsed.keyEpoch : null;
  } catch {
    return null;
  }
}

async function buildAppWrapInJs(
  account: string,
  fillKey: Uint8Array,
  localDataKey: Uint8Array,
  keyEpoch: number,
  createDeviceKeyIfMissing: boolean,
): Promise<string> {
  const phoneFill = await import('@notes/shared/phone-fill');
  const hkdfSalt = randomBytes(32);
  const derived = await tauriInvoke<{ secretB64: string; peerPubB64?: string | null }>('fill_device_derive', {
    account,
    context: 'app',
    wrapSaltB64: bytesToBase64(hkdfSalt),
    createIfMissing: createDeviceKeyIfMissing,
  });
  const dApp = base64ToBytes(derived.secretB64);
  const subkey = phoneFill.deriveFillAppSubkey(localDataKey);
  try {
    const env = phoneFill.sealAppWrap(fillKey, {
      fillAppSubkey: subkey,
      deviceDApp: dApp,
      account,
      keyEpoch,
      hkdfSalt,
      ...(derived.peerPubB64 ? { peerPub: derived.peerPubB64 } : {}),
    });
    return JSON.stringify(env);
  } finally {
    dApp.fill(0);
    subkey.fill(0);
  }
}

/**
 * Unwraps the Fill Key `F` in JS via `app.wrap` and hardware `D_app`, trying
 * the key ring across phrase-change epochs via `openWithRingAt('local', ...)`.
 */
export async function unwrapPhoneFillKeyFromWrap(
  account: string,
  appWrapJson: string,
  localDataKey: Uint8Array,
): Promise<{ fillKey: Uint8Array; epoch: number }> {
  const phoneFill = await import('@notes/shared/phone-fill');
  const env = JSON.parse(appWrapJson) as AppWrapEnvelope;
  if (env.v !== 1 || env.account !== account) {
    throw new Error('app.wrap account mismatch');
  }
  if (!Number.isSafeInteger(env.keyEpoch) || env.keyEpoch < 1 || !holdsEpoch(env.keyEpoch)) {
    throw new Error('app.wrap epoch unavailable');
  }
  const derived = await tauriInvoke<{ secretB64: string; peerPubB64?: string | null }>('fill_device_derive', {
    account,
    context: 'app',
    peerPubB64: env.peerPub ?? null,
    wrapSaltB64: env.hkdfSalt,
    createIfMissing: false,
  });
  const dApp = base64ToBytes(derived.secretB64);
  try {
    const opened = openWithRingAt(
      'local',
      localDataKey,
      (ringLocalKey) => {
        const subkey = phoneFill.deriveFillAppSubkey(ringLocalKey);
        try {
          return phoneFill.openAppWrap(env, {
            account,
            fillAppSubkey: subkey,
            deviceDApp: dApp,
          });
        } finally {
          subkey.fill(0);
        }
      },
      env.keyEpoch,
    );
    return { fillKey: opened.value, epoch: opened.epoch };
  } finally {
    dApp.fill(0);
  }
}

export async function unwrapPhoneFillKey(
  account: string,
  localDataKey?: Uint8Array | null,
): Promise<Uint8Array | null> {
  if (!isPhoneAutofillSupported()) return null;
  const owned = localDataKey ? null : localDataKeyCopy();
  const key = localDataKey ?? owned;
  if (!key) return null;
  try {
    const status = await getPhoneFillStatus(account);
    if (!status?.appWrapJson) return null;
    const { fillKey } = await unwrapPhoneFillKeyFromWrap(account, status.appWrapJson, key);
    return fillKey;
  } catch {
    return null;
  } finally {
    owned?.fill(0);
  }
}

export async function getPhoneFillStatus(
  account?: string,
  opts?: { includeChromeStatus?: boolean },
): Promise<PhoneFillStatus | null> {
  if (!isPhoneAutofillSupported()) return null;
  try {
    const status = await tauriInvoke<PhoneFillStatus>('fill_status', {
      account: account ? account.toLowerCase() : null,
      includeChromeStatus: Boolean(opts?.includeChromeStatus),
    });
    cachedQuickTypePref = status.quickTypeEnabled;
    return status;
  } catch {
    return null;
  }
}

export async function enablePhoneAutofill(
  pinOrPasscode: string,
  opts: {
    account: string;
    phrase: string;
    secretKind: SecretKind;
    useBiometric: boolean;
    quickTypeEnabled: boolean;
    isPro: boolean;
    localDataKey?: Uint8Array | null;
  },
): Promise<PhoneFillStatus> {
  if (!isPhoneAutofillSupported()) throw new Error('unsupported');
  return trackFillMutation((gen) => enablePhoneAutofillTracked(pinOrPasscode, opts, gen));
}

async function enablePhoneAutofillTracked(
  pinOrPasscode: string,
  opts: Parameters<typeof enablePhoneAutofill>[1],
  gen: number,
): Promise<PhoneFillStatus> {
  const { valid } = await verifyPin(pinOrPasscode);
  if (!valid) throw new Error('invalid_pin');

  // A clear that failed earlier would run at the next launch and wipe this
  // set-up: finish it first.
  const pendingClear = pendingPhoneFillClearMode();
  if (pendingClear) {
    assertFillGeneration(gen);
    await tauriInvoke('fill_clear', { keepOutbox: pendingClear === 'keep-outbox' });
    clearPhoneFillPendingMark();
  }

  const ownedKey = opts.localDataKey ? null : localDataKeyCopy();
  const localDataKey = opts.localDataKey ?? ownedKey;
  if (!localDataKey) throw new Error('local_key_missing');

  const account = opts.account.toLowerCase();
  const phoneFill = await import('@notes/shared/phone-fill');
  const fillKey = randomBytes(32);
  try {
    assertFillGeneration(gen);
    const appWrapJson = await buildAppWrapInJs(account, fillKey, localDataKey, currentKeyEpoch(), true);
    const inboxPublicB64 = await deriveCurrentInboxPublicB64(opts.phrase);
    const items = await collectFillLogins();
    const updatedAt = Date.now();
    const copyPayload: PhoneFillCopyPayload = { v: 1, account, updatedAt, items };
    const copyBin = phoneFill.sealFillCopy(copyPayload, fillKey, account, 'copy');
    const identities = buildQuickTypeIdentities(items, opts.isPro);

    assertFillGeneration(gen);
    const status = await tauriInvoke<PhoneFillStatus>('fill_setup', {
      args: {
        account,
        fillKeyB64: bytesToBase64(fillKey),
        appWrapJson,
        secret: pinOrPasscode,
        secretKind: opts.secretKind,
        inboxPublicB64,
        useBiometric: opts.useBiometric,
        quickTypeEnabled: opts.quickTypeEnabled,
        isPro: opts.isPro,
        copyBinB64: bytesToBase64(copyBin),
        itemCount: items.length,
        updatedAt,
        identities,
      },
    });
    cachedQuickTypePref = opts.quickTypeEnabled;
    lastFillHash = await computeSnapshotHash(
      items,
      opts.isPro,
      opts.quickTypeEnabled,
      inboxPublicB64,
      Boolean(status.systemEnabled),
    );
    return status;
  } finally {
    fillKey.fill(0);
    ownedKey?.fill(0);
  }
}

export interface SyncPhoneFillCopyOpts {
  account: string;
  phrase: string;
  isPro: boolean;
  quickTypeEnabled?: boolean;
  force?: boolean;
  clearPending?: boolean;
  secretKind?: SecretKind;
  localDataKey?: Uint8Array | null;
  onDrainOutbox?: () => Promise<void | { kept: number }>;
}

type SyncPhoneFillResult = 'skipped' | 'updated' | 'resumed-needs-secret' | 'cleared-mismatch';

export async function syncPhoneFillCopy(opts: SyncPhoneFillCopyOpts): Promise<SyncPhoneFillResult> {
  if (!isPhoneAutofillSupported() || teardownsRunning > 0) return 'skipped';
  if (syncInFlight) {
    const prev = queuedSyncOpts;
    queuedSyncOpts = prev
      ? {
          ...opts,
          force: Boolean(prev.force || opts.force),
          clearPending: Boolean(prev.clearPending || opts.clearPending),
          quickTypeEnabled: opts.quickTypeEnabled ?? prev.quickTypeEnabled,
        }
      : opts;
    return syncInFlight;
  }

  let currentOpts: SyncPhoneFillCopyOpts | null = opts;
  const run = (async (): Promise<SyncPhoneFillResult> => {
    let last: SyncPhoneFillResult = 'skipped';
    try {
      while (currentOpts) {
        const next = currentOpts;
        currentOpts = null;
        last = await runSyncPhoneFillCopy(next);
        if (queuedSyncOpts) {
          currentOpts = queuedSyncOpts;
          queuedSyncOpts = null;
        }
      }
      return last;
    } finally {
      syncInFlight = null;
      if (queuedSyncOpts) {
        const tail = queuedSyncOpts;
        queuedSyncOpts = null;
        void syncPhoneFillCopy(tail);
      }
    }
  })();

  syncInFlight = run;
  return run;
}

async function runSyncPhoneFillCopy(opts: SyncPhoneFillCopyOpts): Promise<SyncPhoneFillResult> {
  if (!isPhoneAutofillSupported() || teardownsRunning > 0) return 'skipped';
  // A clear that failed still has to run (next launch, or the next set-up):
  // until then nothing refreshes the files it is to remove.
  if (pendingPhoneFillClearMode()) return 'skipped';
  const gen = clearGeneration;
  const ownedKey = opts.localDataKey ? null : localDataKeyCopy();
  const localDataKey = opts.localDataKey ?? ownedKey;
  if (!localDataKey) return 'skipped';
  try {
    const account = opts.account.toLowerCase();
    const status = await getPhoneFillStatus(account);
    if (!status) return 'skipped';

    if (status.account && status.account.toLowerCase() !== account) {
      await clearPhoneAutofillFrom({ mode: 'all' }, true);
      return 'cleared-mismatch';
    }
    if (!status.enabled && !status.suspendedByPhraseChange) {
      lastFillHash = null;
      return 'skipped';
    }
    if (!status.appWrapJson) return 'skipped';

    // Seamless D3 recovery when user just unlocked via LockScreen PIN.
    // Re-verify against the current synced PIN hash before re-wrapping so an old
    // PIN typed against a stale cache before a remote PIN change can never be
    // put back into `secret.wrap` (undermining D3).
    let verifiedStagedSecret: string | null = null;
    if (!status.hasSecretWrap || status.suspendedByPhraseChange) {
      const candidate = consumeStagedPinForFill();
      if (candidate) {
        const check = await verifyPin(candidate).catch(() => ({ valid: false }));
        if (check.valid) {
          verifiedStagedSecret = candidate;
        }
      }
    }

    const inboxPublicB64 = await deriveCurrentInboxPublicB64(opts.phrase);
    const quickTypeEnabled = opts.quickTypeEnabled ?? cachedQuickTypePref ?? status.quickTypeEnabled ?? true;
    const items = await collectFillLogins();
    const hash = await computeSnapshotHash(
      items,
      opts.isPro,
      quickTypeEnabled,
      inboxPublicB64,
      Boolean(status.systemEnabled),
    );

    const latestEpoch = currentKeyEpoch();
    const wrapEpoch = peekAppWrapEpoch(status.appWrapJson);
    const needsEpochUpgrade = wrapEpoch === null || wrapEpoch < latestEpoch;
    let clearPending = Boolean(opts.clearPending);

    if (
      !opts.force &&
      !clearPending &&
      !status.suspendedByPhraseChange &&
      !verifiedStagedSecret &&
      !needsEpochUpgrade &&
      lastFillHash === hash
    ) {
      return 'skipped';
    }

    const { fillKey, epoch } = await unwrapPhoneFillKeyFromWrap(account, status.appWrapJson, localDataKey);
    try {
      if (clearGeneration !== gen) return 'skipped';
      // Re-wrap app.wrap under current epoch after a recovery phrase change.
      if (epoch < latestEpoch) {
        const freshAppWrap = await buildAppWrapInJs(account, fillKey, localDataKey, latestEpoch, false);
        if (clearGeneration !== gen) return 'skipped';
        await tauriInvoke('fill_app_wrap_write', {
          args: {
            account,
            appWrapJson: freshAppWrap,
            inboxPublicB64,
          },
        });
      }

      if (status.suspendedByPhraseChange && opts.onDrainOutbox) {
        try {
          const drained = await opts.onDrainOutbox();
          if (drained && typeof drained === 'object' && drained.kept > 0) {
            clearPending = false;
          }
        } catch {
          clearPending = false;
        }
      }

      if (clearGeneration !== gen) return 'skipped';
      if (verifiedStagedSecret) {
        const kind: SecretKind = opts.secretKind ?? status.secretKind ?? 'pin';
        await tauriInvoke('fill_secret_rewrap', {
          args: {
            account,
            fillKeyB64: bytesToBase64(fillKey),
            secret: verifiedStagedSecret,
            secretKind: kind,
          },
        });
      }

      if (clearGeneration !== gen) return 'skipped';
      if (!opts.force && !clearPending && !status.suspendedByPhraseChange && lastFillHash === hash) {
        return 'skipped';
      }

      const phoneFill = await import('@notes/shared/phone-fill');
      const updatedAt = Date.now();
      const copyBin = phoneFill.sealFillCopy({ v: 1, account, updatedAt, items }, fillKey, account, 'copy');
      const identities = buildQuickTypeIdentities(items, opts.isPro);

      if (clearGeneration !== gen) return 'skipped';
      await tauriInvoke('fill_copy_write', {
        args: {
          account,
          copyBinB64: bytesToBase64(copyBin),
          itemCount: items.length,
          updatedAt,
          isPro: opts.isPro,
          quickTypeEnabled,
          inboxPublicB64,
          clearPending,
          identities,
        },
      });
      cachedQuickTypePref = quickTypeEnabled;
      lastFillHash = hash;
      return status.suspendedByPhraseChange && !verifiedStagedSecret ? 'resumed-needs-secret' : 'updated';
    } finally {
      fillKey.fill(0);
    }
  } finally {
    ownedKey?.fill(0);
  }
}

/**
 * Resumes Phone autofill after a recovery phrase change without rotating Fill Key `F`
 * when `app.wrap` can still be opened across the key ring. Drains any pending outbox
 * entries first so pre-rotation saves are adopted cleanly; falls back to fresh setup
 * only if `app.wrap` is absent or unreadable.
 */
export async function resumePhoneAutofill(
  pinOrPasscode: string,
  opts: {
    account: string;
    phrase: string;
    secretKind: SecretKind;
    useBiometric: boolean;
    quickTypeEnabled: boolean;
    isPro: boolean;
    localDataKey?: Uint8Array | null;
    drainFirst?: () => Promise<void | { kept: number }>;
  },
): Promise<PhoneFillStatus> {
  if (!isPhoneAutofillSupported()) throw new Error('unsupported');
  return trackFillMutation((gen) => resumePhoneAutofillTracked(pinOrPasscode, opts, gen));
}

async function resumePhoneAutofillTracked(
  pinOrPasscode: string,
  opts: Parameters<typeof resumePhoneAutofill>[1],
  gen: number,
): Promise<PhoneFillStatus> {
  const { valid } = await verifyPin(pinOrPasscode);
  if (!valid) throw new Error('invalid_pin');

  let drainedKept = 0;
  if (opts.drainFirst) {
    try {
      const drained = await opts.drainFirst();
      if (drained && typeof drained === 'object' && drained.kept > 0) {
        drainedKept = drained.kept;
      }
    } catch {
      drainedKept = 1;
    }
  }

  // A clear that failed earlier still has to run: set up afresh, which runs it first.
  if (pendingPhoneFillClearMode()) {
    assertFillGeneration(gen);
    return enablePhoneAutofillTracked(pinOrPasscode, opts, gen);
  }

  const ownedKey = opts.localDataKey ? null : localDataKeyCopy();
  const localDataKey = opts.localDataKey ?? ownedKey;
  if (!localDataKey) throw new Error('local_key_missing');

  const account = opts.account.toLowerCase();
  try {
    const status = await getPhoneFillStatus(account);
    if (status?.appWrapJson) {
      let unwrapped: { fillKey: Uint8Array; epoch: number } | null = null;
      try {
        unwrapped = await unwrapPhoneFillKeyFromWrap(account, status.appWrapJson, localDataKey);
      } catch {
        unwrapped = null;
      }
      if (unwrapped) {
        const { fillKey, epoch } = unwrapped;
        try {
          const inboxPublicB64 = await deriveCurrentInboxPublicB64(opts.phrase);
          const latestEpoch = currentKeyEpoch();
          if (epoch < latestEpoch) {
            const freshAppWrap = await buildAppWrapInJs(account, fillKey, localDataKey, latestEpoch, false);
            assertFillGeneration(gen);
            await tauriInvoke('fill_app_wrap_write', {
              args: { account, appWrapJson: freshAppWrap, inboxPublicB64 },
            });
          }
          assertFillGeneration(gen);
          await tauriInvoke('fill_secret_rewrap', {
            args: {
              account,
              fillKeyB64: bytesToBase64(fillKey),
              secret: pinOrPasscode,
              secretKind: opts.secretKind,
            },
          });
          if (opts.useBiometric) {
            assertFillGeneration(gen);
            await tauriInvoke('fill_bio_rebind', {
              args: { account, fillKeyB64: bytesToBase64(fillKey), enabled: true },
            }).catch(() => {});
          }
          const phoneFill = await import('@notes/shared/phone-fill');
          const items = await collectFillLogins();
          const updatedAt = Date.now();
          const copyBin = phoneFill.sealFillCopy({ v: 1, account, updatedAt, items }, fillKey, account, 'copy');
          const identities = buildQuickTypeIdentities(items, opts.isPro);
          assertFillGeneration(gen);
          await tauriInvoke('fill_copy_write', {
            args: {
              account,
              copyBinB64: bytesToBase64(copyBin),
              itemCount: items.length,
              updatedAt,
              isPro: opts.isPro,
              quickTypeEnabled: opts.quickTypeEnabled,
              inboxPublicB64,
              clearPending: drainedKept === 0,
              identities,
            },
          });
          cachedQuickTypePref = opts.quickTypeEnabled;
          const next = await getPhoneFillStatus(account);
          lastFillHash = await computeSnapshotHash(
            items,
            opts.isPro,
            opts.quickTypeEnabled,
            inboxPublicB64,
            Boolean(next?.systemEnabled ?? status.systemEnabled),
          );
          if (next) return next;
        } finally {
          fillKey.fill(0);
        }
      }
    }
  } finally {
    ownedKey?.fill(0);
  }

  assertFillGeneration(gen);
  return enablePhoneAutofillTracked(pinOrPasscode, opts, gen);
}

export async function rewrapPhoneFillSecret(
  newSecret: string,
  opts: { account: string; secretKind: SecretKind; localDataKey?: Uint8Array | null },
): Promise<boolean> {
  if (!isPhoneAutofillSupported()) return false;
  const account = opts.account.toLowerCase();
  // Fail closed, as a teardown: the wrap under the old secret goes first, and
  // a writer still holding an older PIN (a sync pass with a LockScreen-staged
  // PIN) is stopped and waited for. A re-wrap that fails or is refused below
  // leaves no door for the old PIN; the next PIN unlock, or Settings > Phone
  // autofill, writes it again (the D3 path).
  await runFillTeardown(async () => {
    await tauriInvoke('fill_secret_drop', { account }).catch(() => {});
  });
  return trackFillMutation(async (gen) => {
    // Checked inside the span, so a PIN change that lands meanwhile is seen.
    const { valid } = await verifyPin(newSecret);
    if (!valid) return false;
    const status = await getPhoneFillStatus(account);
    // While suspended for a phrase change, resuming asks for the PIN and writes it.
    if (!status?.appWrapJson || !status.enabled) return false;
    return rewrapPhoneFillSecretTracked(newSecret, opts, account, status.appWrapJson, gen);
  });
}

async function rewrapPhoneFillSecretTracked(
  newSecret: string,
  opts: { secretKind: SecretKind; localDataKey?: Uint8Array | null },
  account: string,
  appWrapJson: string,
  gen: number,
): Promise<boolean> {
  const ownedKey = opts.localDataKey ? null : localDataKeyCopy();
  const localDataKey = opts.localDataKey ?? ownedKey;
  if (!localDataKey) return false;
  try {
    const { fillKey } = await unwrapPhoneFillKeyFromWrap(account, appWrapJson, localDataKey);
    try {
      assertFillGeneration(gen);
      await tauriInvoke('fill_secret_rewrap', {
        args: {
          account,
          fillKeyB64: bytesToBase64(fillKey),
          secret: newSecret,
          secretKind: opts.secretKind,
        },
      });
      return true;
    } finally {
      fillKey.fill(0);
    }
  } finally {
    ownedKey?.fill(0);
  }
}

/**
 * Enables or disables biometric unlock for Phone autofill.
 * Re-enabling always requires a fresh PIN/passcode proof via `verifyPin`
 * so an unlocked app cannot silently re-bind after a biometric enrollment
 * change.
 */
export async function rebindPhoneFillBiometric(
  pinOrPasscode: string | null,
  enabled: boolean,
  opts: { account: string; localDataKey?: Uint8Array | null },
): Promise<boolean> {
  if (!isPhoneAutofillSupported()) return false;
  return trackFillMutation(async (gen) => {
    if (enabled) {
      if (!pinOrPasscode) throw new Error('pin_required');
      const { valid } = await verifyPin(pinOrPasscode);
      if (!valid) throw new Error('invalid_pin');
    }
    const ownedKey = opts.localDataKey ? null : localDataKeyCopy();
    const localDataKey = opts.localDataKey ?? ownedKey;
    if (!localDataKey) throw new Error('local_key_missing');
    try {
      const account = opts.account.toLowerCase();
      const status = await getPhoneFillStatus(account);
      if (!status?.appWrapJson) throw new Error('not_enabled');

      const { fillKey } = await unwrapPhoneFillKeyFromWrap(account, status.appWrapJson, localDataKey);
      try {
        assertFillGeneration(gen);
        return await tauriInvoke<boolean>('fill_bio_rebind', {
          args: {
            account,
            fillKeyB64: bytesToBase64(fillKey),
            enabled,
          },
        });
      } finally {
        fillKey.fill(0);
      }
    } finally {
      ownedKey?.fill(0);
    }
  });
}

/** D3: Deletes `secret.wrap` only after a verified remote PIN change. */
export async function dropPhoneFillSecretWrap(account: string): Promise<void> {
  if (!isPhoneAutofillSupported()) return;
  // A writer that verified the old PIN before this change must not put it back.
  await runFillTeardown(async () => {
    try {
      await tauriInvoke('fill_secret_drop', { account: account.toLowerCase() });
    } catch {
      /* best effort when autofill is not enabled */
    }
  });
}

/** Phrase-replaced suspension: wipes fill copy/secret/bio/QuickType; keeps app.wrap + VaultInbox. */
export async function suspendPhoneAutofillForPhraseChange(account: string): Promise<void> {
  if (!isPhoneAutofillSupported()) return;
  // A sync pass or re-wrap already running must not write the copy or a wrap
  // back, or lift the suspension, after this point.
  await runFillTeardown(async () => {
    try {
      await tauriInvoke('fill_suspend', { account: account.toLowerCase() });
    } catch {
      /* best effort */
    }
  });
}

/**
 * Clears Phone autofill state on this device.
 * - `mode: 'all'` wipes everything including `VaultInbox/`. Pass `drainFirst`
 *   on voluntary disable, voluntary sign-out, or local PIN removal.
 * - `mode: 'keep-outbox'` wipes fill copy, wraps, and QuickType while keeping
 *   `VaultInbox/` (forced sign-out with `keepUnsyncedNotes`).
 * Backed by `privacynotes.phoneFillClearPending` so background/locked failures
 * retry before any vault opens on next launch.
 */
export async function clearPhoneAutofill(opts: {
  mode: PhoneFillClearMode;
  drainFirst?: () => Promise<void | { kept: number }>;
}): Promise<boolean> {
  return clearPhoneAutofillFrom(opts, false);
}

/** `fromSyncPass` is true only for the sync pass's own account-mismatch wipe. */
async function clearPhoneAutofillFrom(
  opts: Parameters<typeof clearPhoneAutofill>[0],
  fromSyncPass: boolean,
): Promise<boolean> {
  if (!isPhoneAutofillPlatform()) {
    clearPhoneFillPendingMark();
    return true;
  }
  if (isDemoMode()) return true;
  cachedQuickTypePref = null;
  cachedInboxPublic = null;
  // Every running writer (sync pass, enable, resume, re-wrap, re-bind) stops
  // before its next native write and is waited for, and no new one starts
  // until `fill_clear` is done, so none can put the copy, a wrap or QuickType
  // identities back after it.
  return runFillTeardown(() => clearPhoneAutofillNow(opts), fromSyncPass);
}

async function clearPhoneAutofillNow(opts: Parameters<typeof clearPhoneAutofill>[0]): Promise<boolean> {
  let keepOutbox = opts.mode === 'keep-outbox';
  if (opts.mode === 'all' && opts.drainFirst) {
    try {
      const drained = await opts.drainFirst();
      if (drained && typeof drained === 'object' && drained.kept > 0) {
        keepOutbox = true;
      }
    } catch {
      // Preserve VaultInbox/ if drain failed so newly saved passkeys or logins are never lost.
      keepOutbox = true;
    }
  }

  const effectiveMode: PhoneFillClearMode = keepOutbox ? 'keep-outbox' : 'all';
  markPhoneFillClearPending(effectiveMode);

  try {
    await tauriInvoke('fill_clear', { keepOutbox });
    clearPhoneFillPendingMark();
    return true;
  } catch {
    markPhoneFillClearPending(effectiveMode);
    return false;
  }
}

export async function flushPendingPhoneFillClear(): Promise<boolean> {
  const pending = pendingPhoneFillClearMode();
  if (!pending) return true;
  return clearPhoneAutofill({ mode: pending });
}

export async function openPhoneAutofillOsSettings(browserPackage?: string): Promise<void> {
  if (!isPhoneAutofillSupported()) return;
  await tauriInvoke(
    'fill_open_os_settings',
    browserPackage ? { browserPackage } : undefined,
  );
}

export async function listPhoneFillOutbox(): Promise<FillOutboxSummary[]> {
  if (!isPhoneAutofillSupported()) return [];
  try {
    return await tauriInvoke<FillOutboxSummary[]>('fill_outbox_list');
  } catch {
    return [];
  }
}

export async function readPhoneFillOutbox(id: string): Promise<FillOutboxEntry | null> {
  if (!isPhoneAutofillSupported()) return null;
  try {
    return await tauriInvoke<FillOutboxEntry>('fill_outbox_read', { id });
  } catch {
    return null;
  }
}

export async function removePhoneFillOutbox(id: string, clearPending = false): Promise<void> {
  if (!isPhoneAutofillSupported()) return;
  await tauriInvoke('fill_outbox_remove', { id, clearPending });
}

if (isPhoneAutofillPlatform()) {
  registerExtraUnsyncedCounter(async () => (await listPhoneFillOutbox()).length);
}
