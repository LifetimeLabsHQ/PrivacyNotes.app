// Keep raw localDataKey and fillAppSubkey off Tauri IPC. JS opens app.wrap
// with D_app. Importing this from pin.ts would pull fill_* into AboutWindow.
// Preserve the strongest pending clear across retries to prevent stale logins.
import { privateAutofillSpaces, loginFolders, excludedPhoneSpaces } from './security/autofillSpaces';
import { loadLocalSettings } from './userSettings';
import { buildQuickTypeIdentities } from './phoneFillCopyQuickType';
import {
  collectPhoneAliasConfig,
  computeFillSnapshotHash,
  extractFillCardsAndIdentities,
  sealPhoneFillBundle,
  type FillCopyBundle,
} from './security/phoneFillCopyBundle';
import type { CopyEntry, LoginCopyEntry } from '@notes/shared/extension';
import { bytesToBase64, phraseToSeed } from '@notes/shared';
import { db, PHONE_EDIT_VERIFIER_PREFIX } from './db';
import { credentialKey, isDemoMode } from './demo';
import { currentKeyEpoch } from './keyRing';
import { localDataKeyCopy } from './localKey';
import { registerExtraUnsyncedCounter } from './neverBackedUp';
import { verifyPin } from './pin';
import { isPhoneAutofillPlatform, isPhoneAutofillShown } from './phoneAutofillRelease';
import {
  buildAppWrapInJs,
  peekAppWrapEpoch,
  randomBytes,
  tauriInvoke,
  unwrapPhoneFillKeyFromWrap,
} from './phoneFillCopyWrap';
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
  blockedBrowserPackages?: string[];
  quickTypeEnabled: boolean;
  biometryType?: PhoneFillBiometryType | null;
  secretKind?: SecretKind | null;
  account?: string | null;
  appWrapJson?: string | null;
  outboxWritersIdle?: boolean;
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
export { buildQuickTypeIdentities, unwrapPhoneFillKeyFromWrap };
export type { QuickTypeIdentity } from './phoneFillCopyQuickType';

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

async function collectFillLogins(entries: readonly CopyEntry[]): Promise<LoginCopyEntry[]> {
  const logins: LoginCopyEntry[] = [];
  for (const e of entries) {
    if (e.kind !== 'login') continue;
    logins.push({
      v: e.v,
      kind: 'login',
      item: e.item,
      ...(e.moveRestricted ? { moveRestricted: true } : {}),
      ...(e.spaceId ? { spaceId: e.spaceId } : {}),
      name: e.name,
      pinned: e.pinned,
      username: e.username,
      password: e.password,
      totp: e.totp,
      urls: e.urls,
      ...(e.passkeys?.length ? { passkeys: e.passkeys } : {}),
      ...(e.extrasV === 1 ? { extrasV: 1 as const } : {}),
      ...(e.notes ? { notes: e.notes } : {}),
      ...(e.notesOmitted ? { notesOmitted: true as const } : {}),
      ...(e.fields?.length ? { fields: e.fields } : {}),
      ...(e.fieldsOmitted ? { fieldsOmitted: true as const } : {}),
      ...(e.signIn ? { signIn: e.signIn } : {}),
      ...(e.expires ? { expires: e.expires } : {}),
    });
  }
  return logins;
}

async function collectFillBundle(isPro: boolean, account?: string, phrase?: string): Promise<FillCopyBundle> {
  const { vaultCopy } = await import('./extensionSync');
  const settings = loadLocalSettings();
  const spaces = privateAutofillSpaces(settings, isPro);
  const excluded = excludedPhoneSpaces();
  const entries = await vaultCopy(spaces.length ? loginFolders(settings) : undefined);
  const items = (await collectFillLogins(entries)).filter(item => !excluded.has(item.spaceId ?? 'personal'));
  if (isPro && !isDemoMode()) {
    const { readSharedSpaceList } = await import('./collab/sharedSpacesIndex');
    if (readSharedSpaceList().some(s => s.autofillDevice)) {
      const { sharedAutofillCopy } = await import('./collab/autofill');
      const shared = await sharedAutofillCopy(account, phrase);
      if (shared.spaces.length && !spaces.length) {
        spaces.push(...privateAutofillSpaces({ ...settings, spaces: true }, true).slice(0, 1));
      }
      spaces.push(...shared.spaces);
      items.push(...shared.items);
    }
  }
  const { cards, identities } = extractFillCardsAndIdentities(entries);
  const aliasConfig = await collectPhoneAliasConfig();
  return { items, cards, identities, ...(spaces.length ? { spaces } : {}), ...(aliasConfig ? { aliasConfig } : {}) };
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

// A resume and a background refresh can both read the same initial status.
// Keep the final iOS status read, write and cache update together (phoneFillCopy.test.ts).
let copyPublished: Promise<void> | null = null;

function publishFillCopy<T>(
  account: string,
  bundle: FillCopyBundle,
  fillKey: Uint8Array,
  write: (copy: { copyBinB64: string; itemCount: number; updatedAt: number }) => Promise<T>,
): Promise<T> {
  const publish = async () => {
    const { sealFillCopy } = await import('@notes/shared/phone-fill');
    const status = __PN_BUILD_PLATFORM__ === 'ios' ? await getPhoneFillStatus(account) : null;
    const updatedAt = status ? Math.max(Date.now(), (status.updatedAt ?? 0) + 1) : Date.now();
    if (!Number.isSafeInteger(updatedAt)) throw new Error('bad-arg');
    const copyBin = sealPhoneFillBundle(sealFillCopy, account, updatedAt, bundle, fillKey);
    return write({ copyBinB64: bytesToBase64(copyBin), itemCount: bundle.items.length, updatedAt });
  };
  if (__PN_BUILD_PLATFORM__ !== 'ios') return publish();
  const result = (copyPublished ?? Promise.resolve()).then(publish);
  const finish = () => {
    if (copyPublished === tail) copyPublished = null;
  };
  const tail = result.then(finish, finish);
  copyPublished = tail;
  return result;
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
  const fillKey = randomBytes(32);
  try {
    assertFillGeneration(gen);
    const appWrapJson = await buildAppWrapInJs(account, fillKey, localDataKey, currentKeyEpoch(), true);
    const inboxPublicB64 = await deriveCurrentInboxPublicB64(opts.phrase);
    const bundle = await collectFillBundle(opts.isPro, account, opts.phrase);
    const identities = buildQuickTypeIdentities(bundle.items, opts.isPro);
    return await publishFillCopy(account, bundle, fillKey, async (copy) => {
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
          ...copy,
          identities,
        },
      });
      cachedQuickTypePref = opts.quickTypeEnabled;
      lastFillHash = await computeFillSnapshotHash(
        bundle,
        opts.isPro,
        opts.quickTypeEnabled,
        inboxPublicB64,
        Boolean(status.systemEnabled),
      );
      return status;
    });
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
    const bundle = await collectFillBundle(opts.isPro, account, opts.phrase);
    const hash = await computeFillSnapshotHash(
      bundle,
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
      !copyPublished && lastFillHash === hash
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
      if (!opts.force && !clearPending && !status.suspendedByPhraseChange && !copyPublished && lastFillHash === hash) {
        return 'skipped';
      }

      const identities = buildQuickTypeIdentities(bundle.items, opts.isPro);
      return await publishFillCopy<SyncPhoneFillResult>(account, bundle, fillKey, async (copy) => {
        if (clearGeneration !== gen) return 'skipped';
        await tauriInvoke('fill_copy_write', {
          args: { account, ...copy, isPro: opts.isPro, quickTypeEnabled, inboxPublicB64, clearPending, identities },
        });
        cachedQuickTypePref = quickTypeEnabled;
        lastFillHash = hash;
        return status.suspendedByPhraseChange && !verifiedStagedSecret ? 'resumed-needs-secret' : 'updated';
      });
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
          const bundle = await collectFillBundle(opts.isPro, account, opts.phrase);
          const identities = buildQuickTypeIdentities(bundle.items, opts.isPro);
          const refreshed = await publishFillCopy(account, bundle, fillKey, async (copy) => {
            assertFillGeneration(gen);
            await tauriInvoke('fill_copy_write', {
              args: {
                account,
                ...copy,
                isPro: opts.isPro,
                quickTypeEnabled: opts.quickTypeEnabled,
                inboxPublicB64,
                clearPending: drainedKept === 0,
                identities,
              },
            });
            cachedQuickTypePref = opts.quickTypeEnabled;
            const next = await getPhoneFillStatus(account);
            lastFillHash = await computeFillSnapshotHash(
              bundle,
              opts.isPro,
              opts.quickTypeEnabled,
              inboxPublicB64,
              Boolean(next?.systemEnabled ?? status.systemEnabled),
            );
            return next;
          });
          if (refreshed) return refreshed;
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

// Each setup uses a different fill key. A second disable must not overwrite
// the verifier for an earlier batch still waiting for acknowledgment.
export function pendingPhoneVerifiers(account: string) {
  return db.kv.where('key').startsWith(`${PHONE_EDIT_VERIFIER_PREFIX}${account.toLowerCase()}:`);
}

// Snapshot the handles before asking about providers. A session that still
// holds the old key can publish an edit after any earlier empty list.
export async function retirePhoneVerifiers(account: string, isCurrent?: () => boolean): Promise<void> {
  const keys = await pendingPhoneVerifiers(account).primaryKeys();
  if (!keys.length || teardownsRunning || pendingPhoneFillClearMode()) return;
  const status = await getPhoneFillStatus(account);
  if (status?.outboxWritersIdle !== true) return;
  const remaining = await listPhoneFillOutbox();
  if (remaining.length === 0 && (!isCurrent || isCurrent())) await db.kv.bulkDelete(keys);
}

async function savePhoneVerifier(account: string): Promise<void> {
  const fillKey = await unwrapPhoneFillKey(account);
  if (!fillKey) return;
  try {
    const { phoneEditVerifier } = await import('@notes/shared/phone-fill');
    const key = `${PHONE_EDIT_VERIFIER_PREFIX}${account.toLowerCase()}:${crypto.randomUUID()}`;
    await db.kv.put({ key, value: await phoneEditVerifier(fillKey) });
  } finally {
    fillKey.fill(0);
  }
}

/**
 * A full wipe without a drain also wipes VaultInbox/. Voluntary disable
 * and local PIN removal supply a drain so only acknowledged files go;
 * 'keep-outbox' keeps it (forced sign-out with `keepUnsyncedNotes`). Failures
 * retry via `privacynotes.phoneFillClearPending` before any vault opens.
 */
export async function clearPhoneAutofill(opts: {
  mode: PhoneFillClearMode;
  disableAccount?: string;
  isCurrent?: () => boolean;
  drainFirst?: () => Promise<void | { kept: number }>;
}): Promise<boolean> {
  if (opts.isCurrent && !opts.isCurrent()) return false;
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
  const cleared = await runFillTeardown(() => clearPhoneAutofillNow(opts), fromSyncPass);
  if (cleared && opts.disableAccount && (!opts.isCurrent || opts.isCurrent())) await retirePhoneVerifiers(opts.disableAccount, opts.isCurrent).catch(() => {});
  return cleared;
}

async function clearPhoneAutofillNow(opts: Parameters<typeof clearPhoneAutofill>[0]): Promise<boolean> {
  if (opts.isCurrent && !opts.isCurrent()) return false;
  // A save can arrive after the last list, even when that list was empty.
  // Only the drain acknowledges individual IDs. A retry must keep this mode.
  const keepOutbox = opts.mode === 'keep-outbox' || !!opts.drainFirst;
  if (opts.mode === 'all' && opts.drainFirst) {
    try {
      await opts.drainFirst();
    } catch {
      // Disable the provider even when the queue cannot be read.
    }
  }

  const account = opts.mode === 'all' && opts.drainFirst ? opts.disableAccount : undefined;
  // Save before native clear deletes app.wrap, even if the last list was empty.
  // If persistence fails, still disable and use the existing safe separate-login fallback.
  if (opts.isCurrent && !opts.isCurrent()) return false;
  if (account) await savePhoneVerifier(account).catch(() => {});

  if (opts.isCurrent && !opts.isCurrent()) return false;
  const effectiveMode: PhoneFillClearMode = keepOutbox ? 'keep-outbox' : 'all';
  markPhoneFillClearPending(effectiveMode);

  try {
    await tauriInvoke('fill_clear', { keepOutbox });
    if (!keepOutbox) {
      await db.kv.where('key').startsWith(PHONE_EDIT_VERIFIER_PREFIX).delete().catch(() => {});
    }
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
  return tauriInvoke<FillOutboxSummary[]>('fill_outbox_list');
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
