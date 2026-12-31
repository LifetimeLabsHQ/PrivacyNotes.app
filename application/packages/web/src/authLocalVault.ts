// The local-only vault of the auth provider: creating one with no backend traffic, registering
// it when sync is turned on, and leaving a registration that met the device limit.
// The functions are the provider's own. AuthProvider (auth.tsx) calls buildLocalVault on every
// render, so each function closes over that render. No state, no hook and no client is created here.
// Imported only by auth.tsx and the modules split out of it.
import type { Dispatch, SetStateAction } from 'react';
import {
  phraseToSeed,
  deriveSigningKey,
  deriveEncryptionKey,
  deriveLocalDataKey,
  deriveFpPepper,
  bytesToHex,
  isValidPhrase,
  type SupabaseClient,
} from '@notes/shared';
import { registerLocalDataKey } from './localKey';
import { clearMassDeleteState } from './massDelete';
import { clearLocalDatabase } from './notesRepo';
import i18n from './i18n';
import { suspendSync, resumeSync } from './sync';
import { clearLocalSettings, loadLocalSettings, saveLocalSettings } from './userSettings';
import { isDemoMode } from './demo';
import { dismissMfaPrompt } from './mfaStep';
import { trustAwareStorage, setTrustedDevice } from './trustStorage';
import { adoptSessionSeal, dropSessionSeal } from './sessionSeal';
import { beginLocalDataUse, retainLocalDataLock, waitForLocalDataLock } from './localDataLock';
import { getDeviceId } from './devices';
import { clearPanelCache } from './accountPanelCache';
import { removeBiometricCredential, removePinWrappedPhrase } from './biometric';
import { appLockArmed, persistStoredPhrase } from './phraseAtRest';
import { clearPhoneShareInbox, flushPendingShareInbox, signOutFinishSettled } from './signOutFinish';
import { adoptLiveSignIn, cancelAccountLookups, isLivePhrase, signOutMarkLeft, signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';
import { clearPinCache } from './pin';
import {
  OAUTH_FLAG_KEY,
  PHRASE_STORAGE_KEY,
  PUBKEY_OWNER_KEY,
  clearAccountScopedUiState,
  discardStoredChange,
  clearPriorAccountChoices,
  hasLocalAccountState,
  readCachedAccountFlags,
  writeCachedAccountFlags,
  clearCachedAccountFlags,
  clearRegistrationMarker,
  clearSupabaseAuthKeys,
  readOwnerMirror,
  writeOwnerMirror,
  clearReplacedAccount,
} from './authStorage';
import { resetAppearance, setFavicons } from './theme';
import { logAuthEvent } from './authDiag';
import { isRefusedPhrase } from './refusedPhrases';
import { setSyncPaused } from './syncPause';
import { keepRestoredIdentity, restoredVaultOf, type RestoredVault } from './authOwnStorage';
import {
  clearLocalOnlyFlagsSync,
  clearNeverSynced,
  isLocalOnly,
  markLocalOnlyVault,
  withBackendNetworkAllowed,
} from './localOnly';
import { LOCAL_DATA_LOCK_WAIT_MS, cancelPhoneReminders, dropMeaningIndex, seedOnboardingNotes } from './authLoaders';
import type { buildHandshake } from './authHandshake';
import type { AuthState } from './auth';

/** `createLocalVault`, `graduateLocalVault` and `cancelLocalOnlyGraduation` for this render of the provider. */
export function buildLocalVault(deps: {
  authInFlight: { current: boolean };
  authStateRef: { current: AuthState };
  authenticatingRef: { current: { stamp: SignInStamp; pubkey: string | null } | null };
  pendingGraduation: { current: { pubkey: string; enableSync: boolean; createdToken: string | null } | null };
  sessionRef: { current: { accessToken: string; authUid: string } | null };
  userAuthGen: { current: number };
  setAuth: Dispatch<SetStateAction<AuthState>>;
  setRevalidationExpired: Dispatch<SetStateAction<boolean>>;
  authenticateWithPhrase: ReturnType<typeof buildHandshake>['authenticateWithPhrase'];
  releaseChangeHold: () => void;
  supabase: SupabaseClient;
}) {
  const {
    authInFlight,
    authStateRef,
    authenticatingRef,
    pendingGraduation,
    sessionRef,
    userAuthGen,
    setAuth,
    setRevalidationExpired,
    authenticateWithPhrase,
    releaseChangeHold,
    supabase,
  } = deps;

  async function createLocalVault(
    phrase: string,
    /** `restored`: a restore from the person's own storage filled this device for that account (own-storage.md, S6). */
    opts?: { restored?: RestoredVault },
  ): Promise<{ ok: true; enter?: () => void } | { ok: false; error: string }> {
    if (isDemoMode()) {
      return { ok: false, error: 'Sign-in is disabled in the demo.' };
    }
    const trimmed = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!isValidPhrase(trimmed)) {
      return {
        ok: false,
        error: 'Invalid phrase. Check spelling and word order.',
      };
    }
    if (await isRefusedPhrase(trimmed)) {
      return { ok: false, error: i18n.t('auth:signIn.publicPhrase') };
    }
    await signOutFinishSettled();
    const finishUse = beginLocalDataUse();
    if (!(await waitForLocalDataLock(LOCAL_DATA_LOCK_WAIT_MS))) {
      finishUse();
      logAuthEvent('auth:local-data-lock-waiting');
      return { ok: false, error: i18n.t('auth:signIn.failedUnexpectedly') };
    }
    if (authInFlight.current) {
      finishUse();
      return { ok: false, error: 'Sign-in is already in progress. Please try again.' };
    }
    authInFlight.current = true;
    try {
      resumeSync();
      dismissMfaPrompt();
      userAuthGen.current++;
      const since = signInStamp();
      const seed = phraseToSeed(trimmed);
      const { privateKey: signingPrivateKey, publicKey } = await deriveSigningKey(seed);
      const encryptionKey = deriveEncryptionKey(seed);
      const fpPepper = deriveFpPepper(seed);
      const signingPubkey = bytesToHex(publicKey);
      // A restored vault is the account's whose folder the restore opened: its
      // account id, which a phrase change keeps and the phrase in hand need
      // not derive. Null in a release build (authOwnStorage.ts).
      const restored = restoredVaultOf(opts);
      const pubkey = restored ? restored.accountId : signingPubkey;
      const localKey = deriveLocalDataKey(seed);
      authenticatingRef.current = { stamp: since, pubkey };

      let priorOwner: string | null = null;
      let ownerReadFailed = false;
      try { priorOwner = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { ownerReadFailed = true; }
      const ownerUnknown = ownerReadFailed || priorOwner === null;
      let wipePrior = priorOwner !== null && priorOwner !== pubkey;
      if (!wipePrior && ownerUnknown) {
        const mirror = await readOwnerMirror();
        if (mirror !== null && mirror !== pubkey) {
          wipePrior = true;
        } else if (mirror === null) {
          wipePrior = (await hasLocalAccountState()) || signOutMarkLeft() !== null;
        }
      }
      if (wipePrior) {
        cancelAccountLookups();
        suspendSync();
        clearRegistrationMarker();
        clearSupabaseAuthKeys();
        trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
        dropSessionSeal();
        await cancelPhoneReminders();
        if (!(await clearPhoneShareInbox('device'))) throw new Error('share_inbox_not_cleared');
        await import('./phoneFillCopy').then((m) => m.clearPhoneAutofill({ mode: 'all' })).catch(() => {});
        await clearLocalDatabase();
        await import('./collab/collabStore').then((m) => m.clearCollabStore()).catch(() => {});
        await import('./collab/sharedSpacesIndex').then((m) => m.clearSharedSpaceList()).catch(() => {});
        clearLocalSettings();
        clearCachedAccountFlags();
        clearReplacedAccount();
        clearLocalOnlyFlagsSync();
        clearPanelCache();
        clearPinCache();
        discardStoredChange();
        removeBiometricCredential('account-switch');
        removePinWrappedPhrase();
        await clearAccountScopedUiState();
        clearMassDeleteState();
        resetAppearance();
        const forgetAsked = performance.now();
        await Promise.all([
          import('./autoBackup/runner').then((m) => m.forgetAutoBackup()).catch(() => {}),
          import('./ownStorageNative').then((m) => m.forgetStorage(forgetAsked, priorOwner)).catch(() => {}),
          import('./markdownFolder/folderMemory').then((m) => m.forgetFolder()).catch(() => {}),
        ]);
        clearPriorAccountChoices();
        dropMeaningIndex();
        try { localStorage.removeItem('privacynotes.lastSync'); } catch { /* ignore */ }
        try { sessionStorage.removeItem('privacynotes.lastSync'); } catch { /* ignore */ }
        resumeSync();
      } else {
        if (!(await flushPendingShareInbox())) throw new Error('share_inbox_not_cleared');
        clearSupabaseAuthKeys();
      }

      // Establish live sign-in and session seal BEFORE persistStoredPhrase
      // (persistStoredPhrase refuses writes whose phrase is not live).
      if (!adoptLiveSignIn(trimmed, since, pubkey)) {
        logAuthEvent('auth:signin-overtaken');
        return { ok: false, error: i18n.t('auth:signIn.failedUnexpectedly') };
      }
      registerLocalDataKey(localKey);
      adoptSessionSeal(trimmed);
      releaseChangeHold();
      setTrustedDevice(true);

      try { localStorage.setItem(PUBKEY_OWNER_KEY, pubkey); } catch { /* ignore */ }
      await writeOwnerMirror(pubkey);
      await markLocalOnlyVault(pubkey);
      setSyncPaused(true);
      // Default website icons off on new local-only vaults (AFTER any
      // appearance reset in wipePrior above, which resets them to true).
      setFavicons(false);
      trustAwareStorage.removeItem(OAUTH_FLAG_KEY);

      // Before the phrase is kept: the next start opens this vault with the
      // phrase alone, and after a phrase change only this record says whose it is.
      if (restored) await keepRestoredIdentity(seed, signingPubkey, pubkey);

      if (appLockArmed()) {
        logAuthEvent('auth:phrase-persist-skipped-applock');
      } else {
        const saved = await persistStoredPhrase(trimmed, { startedAt: since });
        if (signedOutSince(since) || !isLivePhrase(trimmed)) {
          logAuthEvent('auth:signin-overtaken');
          return { ok: false, error: i18n.t('auth:signIn.failedUnexpectedly') };
        }
        if (saved) {
          logAuthEvent('auth:phrase-persisted', { by: 'local-only-create' });
        } else {
          // Wrap/storage failure leaves the vault memory-only (PhraseNotSavedBanner);
          // ensure no leftover stored phrase from before a switch survives on disk.
          if (wipePrior) trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
          logAuthEvent('auth:phrase-persist-failed', { by: 'local-only-create' });
        }
      }

      writeCachedAccountFlags({
        pubkey,
        isPro: false,
        isEarlySupporter: false,
        isCustodial: false,
      });

      try {
        // A vault a restore filled holds the person's own notes: it gets no welcome note, now or later.
        if (!restored) await seedOnboardingNotes(pubkey, since);
        saveLocalSettings({ ...loadLocalSettings(), welcomeNoteSeeded: true }, since);
      } catch (err) {
        console.warn('[auth] local-only seed failed:', err);
      }

      const deviceId = getDeviceId(pubkey);
      const enter = () => {
        setRevalidationExpired(false);
        setAuth({
          status: 'authenticated',
          method: 'phrase',
          phrase: trimmed,
          pubkey,
          signingPubkey,
          encryptionKey,
          signingPrivateKey,
          fpPepper,
          deviceId,
          isPro: false,
          isEarlySupporter: false,
          isCustodial: false,
          localOnly: true,
        });
      };
      // A restored vault is kept for the next start from here on; the app
      // itself opens when the restore's end screen, with its counts, is left.
      retainLocalDataLock();
      if (restored) return { ok: true, enter };
      enter();
      return { ok: true };
    } catch (err) {
      const message = (err as Error).message;
      if (message === 'share_inbox_not_cleared') {
        console.warn('[auth] local vault failure:', message);
        return { ok: false, error: i18n.t('auth:signIn.failedUnexpectedly') };
      }
      return { ok: false, error: message || i18n.t('auth:signIn.failedUnexpectedly') };
    } finally {
      authInFlight.current = false;
      authenticatingRef.current = null;
      finishUse();
    }
  }

  async function graduateLocalVault(opts: {
    enableSync: boolean;
  }): Promise<{ ok: true } | { ok: false; error: string }> {
    const current = authStateRef.current;
    if (current.status !== 'authenticated') {
      return { ok: false, error: i18n.t('auth:signIn.failedUnexpectedly') };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, error: i18n.t('settings:sync.localOnlyOfflineError') };
    }
    if (authInFlight.current) {
      return { ok: false, error: 'Sign-in is already in progress. Please try again.' };
    }
    if (opts.enableSync) {
      // Flush any recently deleted blobs still inside the 24h local grace
      // window BEFORE unpausing sync so deleted files never upload to R2.
      try {
        const { sweepLocalOnlyBlobGC } = await import('./imageGC');
        await sweepLocalOnlyBlobGC(Date.now(), 0);
      } catch {
        /* best-effort pre-graduation sweep */
      }
    }
    if (!current.localOnly) {
      if (opts.enableSync) {
        await clearNeverSynced();
        setSyncPaused(false);
      }
      return { ok: true };
    }
    return withBackendNetworkAllowed(async () => {
      try {
        const ran = await authenticateWithPhrase(
          current.phrase,
          current.method,
          false,
          undefined,
          false,
          undefined,
          undefined,
          true,
          { skipPasswordRemint: true, commitGraduation: { enableSync: opts.enableSync } },
        );
        if (ran === 'skipped' || ran === 'revoked') {
          return { ok: false as const, error: 'Sign-in is already in progress. Please try again.' };
        }
        if (pendingGraduation.current?.pubkey === current.pubkey) {
          return { ok: false as const, error: i18n.t('security:deviceLimit.title') };
        }
        if (isLocalOnly()) {
          clearSupabaseAuthKeys();
          return { ok: false as const, error: i18n.t('auth:signIn.failedUnexpectedly') };
        }
        return { ok: true as const };
      } catch (err) {
        pendingGraduation.current = null;
        clearSupabaseAuthKeys();
        return {
          ok: false as const,
          error: (err as Error).message || i18n.t('auth:signIn.failedUnexpectedly'),
        };
      }
    });
  }

  function cancelLocalOnlyGraduation(): void {
    const current = authStateRef.current;
    if (current.status !== 'device_limit_reached' || !current.localOnly) return;
    const grad = pendingGraduation.current;
    pendingGraduation.current = null;
    const token = grad?.pubkey === current.pubkey ? grad.createdToken : null;
    dismissMfaPrompt();
    sessionRef.current = null;
    clearSupabaseAuthKeys();
    if (token && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      void withBackendNetworkAllowed(() =>
        supabase.auth.admin.signOut(token, 'local').catch(() => {}),
      );
    }
    const cached = readCachedAccountFlags(current.pubkey);
    const nextAuth: AuthState = {
      status: 'authenticated',
      method: current.method,
      phrase: current.phrase,
      pubkey: current.pubkey,
      signingPubkey: current.signingPubkey,
      encryptionKey: current.encryptionKey,
      signingPrivateKey: current.signingPrivateKey,
      fpPepper: current.fpPepper,
      deviceId: current.deviceId,
      isPro: cached?.isPro ?? false,
      isEarlySupporter: cached?.isEarlySupporter ?? false,
      isCustodial: cached?.isCustodial === true,
      localOnly: true,
    };
    authStateRef.current = nextAuth;
    setAuth((prev) =>
      prev.status === 'device_limit_reached' && prev.pubkey === current.pubkey
        ? nextAuth
        : prev,
    );
  }

  return { createLocalVault, graduateLocalVault, cancelLocalOnlyGraduation };
}
