// The sign-in handshake of the auth provider: a phrase becomes a session of its account, the
// account's key is linked, this device is registered, and only then does the vault go live.
// The functions are the provider's own. AuthProvider (auth.tsx) calls buildHandshake on every
// render and hands in its refs, setters and the one auth client, so each function closes over
// that render. No state, no hook and no client is created here.
// Imported only by auth.tsx and the modules split out of it (tests/authModules.test.ts).
// Seams and traps: docs/internal/refactor-auth.md
import type { Dispatch, SetStateAction } from 'react';
import {
  phraseToSeed,
  deriveSigningKey,
  deriveEncryptionKey,
  deriveLocalDataKey,
  deriveFpPepper,
  deriveAuthPassword,
  authEmailForPubkey,
  bytesToHex,
  signLinkChallenge,
  type SupabaseClient,
} from '@notes/shared';
import { registerLocalDataKey } from './localKey';
import { stopBridge } from './bridge/bridgeNative';
import {
  bindSessionEpoch,
  BindRefusedError,
  clearIdentityBinding,
  forgetResolveAnswers,
  identityForSignIn,
  PhraseReplacedError,
  resolveSigningKey,
  writeIdentityBinding,
  type SignInIdentity,
} from './identity';
import { holdPhraseReplacedReports, reportPhraseReplaced } from './phraseReplaced';
import { clearMassDeleteState } from './massDelete';
import { clearLocalDatabase } from './notesRepo';
import i18n from './i18n';
import { suspendSync, resumeSync, isRateLimitError, CaptchaRequiredError, RateLimitedError } from './sync';
import { clearLocalSettings, loadLocalSettings, saveLocalSettings } from './userSettings';
import { ensureLevel2, isMfaRefusal, MfaRequiredError, MfaCancelledError, mfaSessionIdentity } from './mfaStep';
import { seedOnboardingNotes } from './welcomeNote';
import { trustAwareStorage } from './trustStorage';
import {
  adoptSessionSeal,
  holdSessionSeal,
  openSessionWith,
  sealedName,
  sealKeyCopy,
  sessionSealKeyFor,
} from './sessionSeal';
import { waitForLocalDataLock } from './localDataLock';
import {
  fetchChallengeStamp,
  getDeviceId,
  invokeFnWithRetry,
  registerDevice,
  readFnErrorBody,
  isStaleTokenLinkError,
  isAuthUnreachableLinkError,
  isAuthRateLimitedLinkError,
  isMissingBearerLinkError,
  type FnError,
  type RegisterResult,
} from './devices';
import { clearStoredSource, detectChannel, getStoredSource } from './campaignSource';
import { clearPanelCache } from './accountPanelCache';
import { removeBiometricCredential, removePinWrappedPhrase } from './biometric';
import { removeMatchingCopies, storedAccessToken } from './credentialCopies';
import { clearPhoneShareInbox, flushPendingShareInbox, signOutFinishSettled } from './signOutFinish';
import { adoptLiveSignIn, signOutMarkLeft, signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';
import { clearPinCache } from './pin';
import {
  PHRASE_STORAGE_KEY,
  PUBKEY_OWNER_KEY,
  clearAccountScopedUiState,
  clearPriorAccountChoices,
  hasLocalAccountState,
  readCachedAccountFlags,
  writeCachedAccountFlags,
  clearCachedAccountFlags,
  hasRecentRegistration,
  markRegistered,
  clearRegistrationMarker,
  jwtPayloadPubkey,
  jwtPayloadSessionId,
  sessionBelongsElsewhere,
  jwtPayloadAal,
  readOwnerMirror,
  writeOwnerMirror,
  wasReplacedAccount,
  clearReplacedAccount,
} from './authStorage';
import { dropProThemes, resetAppearance } from './theme';
import { logAuthEvent } from './authDiag';
import { checkEarlySupporter } from './authProStatus';
import { setSyncPaused } from './syncPause';
import { restoredSignInEnds } from './authOwnStorage';
import { commitLocalOnlyGraduation, isLocalOnly } from './localOnly';
import {
  LOCAL_DATA_LOCK_WAIT_MS,
  takeCachedKeyRing,
  takeKeyRing,
  cancelPhoneReminders,
  dropMeaningIndex,
} from './authLoaders';
import type { AuthMethod, AuthState } from './auth';

/** `authenticateWithPhrase`, the one door to `_authenticateWithPhrase`, for this render of the provider. */
export function buildHandshake(deps: {
  authInFlight: { current: boolean };
  authenticatingRef: { current: { stamp: SignInStamp; pubkey: string | null } | null };
  ownRefusalHold: { current: (() => void) | null };
  parkedByHand: { current: boolean };
  pendingGraduation: { current: { pubkey: string; enableSync: boolean; createdToken: string | null } | null };
  pendingSwitchWipe: { current: { pubkey: string; priorOwner: string | null; wipe: () => Promise<void> } | null };
  revokedAtRegister: { current: string | null };
  sessionRef: { current: { accessToken: string; authUid: string } | null };
  vaultOpenRef: { current: boolean };
  setAuth: Dispatch<SetStateAction<AuthState>>;
  setRevalidationExpired: Dispatch<SetStateAction<boolean>>;
  releaseChangeHold: () => void;
  supabase: SupabaseClient;
  AUTH_STORAGE_KEY: string;
}) {
  const {
    authInFlight,
    authenticatingRef,
    ownRefusalHold,
    parkedByHand,
    pendingGraduation,
    pendingSwitchWipe,
    revokedAtRegister,
    sessionRef,
    vaultOpenRef,
    setAuth,
    setRevalidationExpired,
    releaseChangeHold,
    supabase,
    AUTH_STORAGE_KEY,
  } = deps;

  async function authenticateWithPhrase(
    phrase: string,
    method: AuthMethod,
    /**
     * Tri-state on purpose. `true`/`false` assert what the caller
     * knows (the OAuth hydrate and custody-choice paths do). Omitting
     * it means "unknown": the stored-phrase boot paths run on every
     * reload and have no way to tell, so they must NOT stomp a known
     * custodial session down to self-custody. Undefined resolves from
     * the cached flag, then from the JWT claim via reconcileCustody.
     */
    custodial?: boolean,
    oauthSession?: { accessToken: string; authUid: string },
    freshVault = false,
    captchaToken?: string,
    /** The stamp the caller took before its own first await. A caller with
     *  work of its own ahead of this call passes it, so a sign-out during
     *  that work still stops this authentication going live. */
    startedAt?: SignInStamp,
    /** A sign-in the person made on this device by hand: the phrase typed or
     *  scanned, a provider sign-in they started. Only then does a device the
     *  owner removed come back (register-device `reactivate`). */
    byHand?: boolean,
    /** Internal graduation options for moving a local-only vault online. */
    localOnlyOpts?: { skipPasswordRemint?: boolean; commitGraduation?: { enableSync: boolean } },
  ) {
    // Returns false when the StrictMode/concurrency mutex swallowed the
    // call, so a caller that goes on to persist something derived from
    // the authentication can tell "did not run" from "ran fine". Callers
    // that only care about the side effects can keep ignoring it.
    // Every path that opens the vault holds the local data lock first, so the
    // start wipe of another tab never runs under it, and this waits for one
    // that runs (untrustedLeftover.ts). Before the mutex: a wipe that holds
    // the lock long fails this attempt, and a retry is not "in progress".
    await signOutFinishSettled();
    if (!(await waitForLocalDataLock(LOCAL_DATA_LOCK_WAIT_MS))) {
      logAuthEvent('auth:local-data-lock-waiting');
      throw new Error(i18n.t('auth:signIn.failedUnexpectedly'));
    }
    if (authInFlight.current) return false;
    authInFlight.current = true;
    try {
      await _authenticateWithPhrase(phrase, method, custodial, oauthSession, freshVault, captchaToken, startedAt, byHand, localOnlyOpts);
      // Any successful full authentication proves the session is live
      // again - clear the boot-revalidation flag so the modal never
      // outlives the problem. #118
      setRevalidationExpired(false);
      return true;
    } finally {
      ownRefusalHold.current?.();
      ownRefusalHold.current = null;
      authInFlight.current = false;
      authenticatingRef.current = null;
    }
  }

  async function _authenticateWithPhrase(
    phrase: string,
    method: AuthMethod,
    /** Tri-state; see the wrapper above. */
    custodial?: boolean,
    oauthSession?: { accessToken: string; authUid: string },
    /**
     * True only when the phrase was generated seconds ago in this
     * onboarding flow (create-vault or OAuth custody choice). A fresh
     * pubkey cannot have existing server data, so the onboarding seeds
     * are inserted right here - before the app renders - instead of
     * after the first full sync round trip. Imported phrases always
     * pass false and keep the strict post-pull seed gate in NotesView.
     */
    freshVault = false,
    /** One-shot Turnstile token - see the signInWithPhrase context
     *  type for the contract. Consumed by the link-pubkey gate below
     *  (and still threaded to GoTrue as `captchaToken` for the
     *  misclick case). OAuth callers never need it: the gate exempts
     *  users carrying a real provider email. */
    captchaToken?: string,
    /** See the wrapper above. */
    startedAt?: SignInStamp,
    /** See the wrapper above. */
    byHand?: boolean,
    /** See the wrapper above. */
    localOnlyOpts?: { skipPasswordRemint?: boolean; commitGraduation?: { enableSync: boolean } },
  ) {
    // A previous sign-out (or stale-tab bailout) may have suspended
    // sync; a new authentication always re-enables it, so a failed
    // sign-out can never leave the next session unable to sync.
    resumeSync();
    // Taken before the first await, unless the caller took one earlier. A
    // revalidation or a sign-in can still be running when the person signs
    // out, and it must not go live after: the signed-out screen would turn
    // back into the open vault, and the phrase would be writable again
    // (liveSignIn.ts).
    const since = startedAt ?? signInStamp();
    authenticatingRef.current = { stamp: since, pubkey: null };
    holdSessionSeal(phrase);
    // The key that seals what this pass writes: this phrase's, or the live
    // sign-in's when this pass is not live yet (sessionSeal.ts).
    const passSealKey = sealKeyCopy();
    const goLive = async () => {
      if (adoptLiveSignIn(phrase, since)) {
        adoptSessionSeal(phrase);
        // A sign-in that goes live ends a change this tab held open: its
        // wizard may be gone (an idle re-lock), and the record stays for the
        // next start. Spec: docs/internal/plans/phrase-change.md (6.6)
        releaseChangeHold();
        return;
      }
      logAuthEvent('auth:signin-overtaken');
      await dropCreatedSession();
      sessionRef.current = null;
      // The breadcrumb above carries the reason. This text reaches a sign-in
      // screen only when another tab signs out mid-sign-in.
      throw new Error(i18n.t('auth:signIn.failedUnexpectedly'));
    };
    const seed = phraseToSeed(phrase);
    const { privateKey: signingPrivateKey, publicKey } = await deriveSigningKey(seed);
    const encryptionKey = deriveEncryptionKey(seed);
    // Spec: docs/internal/specs/device-fingerprint-hash.md (derived client-side from the seed, never sent to the server)
    const fpPepper = deriveFpPepper(seed);
    const signingPubkey = bytesToHex(publicKey);
    // The account this phrase signs in as. For every account that never
    // changed its phrase it is the phrase's own key, and a returning device,
    // a new vault and a provider session carrying that key settle it with no
    // request. Otherwise the device's record or the server answers, and a
    // replaced phrase throws here, before anything is minted or wiped.
    // `pubkey` is the account id from here on: the owner marker, the session
    // claim, the device id and every cache are keyed on it.
    // Spec: docs/internal/plans/phrase-change.md (4.3, 4.6)
    // The marker, then its IndexedDB mirror, as the wipe below reads them: a
    // phrase whose key is the account the data here belongs to asks nothing,
    // so no server answer can make a device take its own data for another
    // account's.
    let ownerHint: string | null = null;
    try { ownerHint = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { /* unread: the mirror answers */ }
    if (ownerHint === null) ownerHint = await readOwnerMirror();
    const sessionClaim = oauthSession ? jwtPayloadPubkey(oauthSession.accessToken) : null;
    const identity: SignInIdentity = await identityForSignIn({
      supabase,
      seed,
      signingPubkey,
      signingPrivateKey,
      owner: sessionClaim === signingPubkey ? signingPubkey : ownerHint,
      freshVault,
    });
    // A changed account's new session is refused by the key-epoch gate until
    // bind-session below proves the current key, and the refusal reads as a
    // replaced phrase. A vault already open (the background check after a fast
    // boot, a remint retry) keeps syncing meanwhile, so the refusals of the
    // session this pass mints are its own: reports are held from the first mint
    // attempt until the bind lands, or the pass ends (the wrapper releases). A
    // phrase really replaced is refused again at the next sync pass, which
    // reports it, or meets this pass's resolve or a refused bind, which say so.
    // Spec: docs/internal/plans/phrase-change.md (section 7)
    const holdOwnRefusals = () => {
      if (identity.epoch >= 2 && !ownRefusalHold.current) ownRefusalHold.current = holdPhraseReplacedReports();
    };
    // A local vault restored from the person's own storage for an account that
    // changed its phrase (authOwnStorage.ts): only our server can say that this
    // phrase signs for it. With no such answer the phrase would read as its
    // own account here, and the sign-in would take the restored notes for
    // another account's and wipe them. It ends instead, before anything is
    // minted or wiped, and the local vault stays as it is. When our server
    // clearly knows no account for the phrase, the sign-in says that the
    // account is gone and the restored notes stay; nothing is created.
    if (identity.source === 'own') {
      const ends = await restoredSignInEnds(supabase, seed, signingPubkey, signingPrivateKey);
      if (ends) throw new Error(i18n.t(ends === 'gone' ? 'auth:signIn.accountGone' : 'auth:signIn.failedUnexpectedly'));
    }
    const pubkey = identity.accountId;
    authenticatingRef.current = { stamp: since, pubkey };
    // The local-data key is registered before anything here reads or writes
    // local data, not at setAuth: the fresh-vault seed writes notes before
    // the auth state exists, and those writes must already be sealable.
    // Spec: docs/internal/specs/local-at-rest.md (section 3.1)
    // A changed account's key comes with its key ring, in one step, so no
    // reader meets the new key without the ring (keyRingStore.ts): the ring
    // this device keeps opens now, else the server's once the session is
    // bound below. Until then the key this device held stays, so a sign-in
    // that fails on the way leaves every local row readable, and exportable,
    // under it. Spec: docs/internal/plans/phrase-change.md (6.1, 6.6)
    const localKey = deriveLocalDataKey(seed);
    let ringTaken = identity.epoch === 1;
    if (ringTaken) registerLocalDataKey(localKey);
    else ringTaken = await takeCachedKeyRing({ account: pubkey, epoch: identity.epoch, syncKey: encryptionKey, localKey });

    // Pubkey-owner check: if a different user's data is sitting in
    // IndexedDB, wipe it before we touch sync. Catches phrase swap
    // without signOut, OAuth swap on a shared device, and the family-
    // laptop handoff case. Without this, dirty rows from the prior
    // user push under the new pubkey on the first sync, and cached
    // blobs from imageCache / imageDedup leak across accounts.
    let priorOwner: string | null = null;
    let ownerReadFailed = false;
    try { priorOwner = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { ownerReadFailed = true; }
    // A null owner is "unknown", not "safe". Wipe on a proven mismatch,
    // and also when the owner key is absent or unreadable but
    // account-scoped local state is present - that null-owner state is
    // what let a prior account's settings blob (PIN hash, wrapped
    // phrase, folders) be adopted by the freshVault seed and pushed
    // under the new pubkey, the same class as the PIN-cache leak. The
    // hasLocalAccountState() call only runs when the owner is unknown
    // (rare: predating install or an evicted/throwing localStorage), so
    // the normal same-owner reload path never pays for it.
    const ownerUnknown = ownerReadFailed || priorOwner === null;
    let wipePrior = priorOwner !== null && priorOwner !== pubkey;
    if (!wipePrior && ownerUnknown) {
      // Before treating "unknown owner + local state" as foreign,
      // consult the IndexedDB owner mirror (authStorage.ts): it lives
      // WITH the data it vouches for, so a localStorage eviction that
      // took the marker but left the notes no longer reads as an
      // account switch. That false positive destroyed the user's own
      // wrapped phrase and unsynced rows.
      const mirror = await readOwnerMirror();
      if (mirror === pubkey) {
        logAuthEvent('auth:owner-marker-restored');
      } else if (mirror !== null) {
        wipePrior = true;
      } else {
        // No mirror (pre-v12 install or unreadable DB): the legacy
        // rule stands - unknown owner with account-scoped state
        // present wipes, because adopting a prior account's settings
        // blob is the worse failure. The mirror written below shrinks
        // this window to one boot per legacy install.
        wipePrior = (await hasLocalAccountState()) || signOutMarkLeft() !== null;
      }
    }
    /**
     * The prior account's data. Runs only once the arriving account is
     * proved: session minted, pubkey linked, device registered and the
     * live token carrying the claim.
     *
     * Two things hold the line until it runs, and either alone is
     * enough. Sync refuses to start a pass at all while suspended, and
     * the owner marker still names the PRIOR account, so `ownsLocalData`
     * refuses every push and cursor write for the arriving pubkey.
     *
     * The blob stores read that same marker before each server write,
     * to stop an instance captured by an in-flight upload spending the
     * arriving account's quota. That check is open during this window,
     * and no path reaches it: a sweep needs NotesView mounted, the boot
     * and sign-in paths have no NotesView, and the one way this state
     * arrives on a mounted app is another tab taking the marker, which
     * drops this tab to the signed-out screen and unmounts it.
     */
    const wipePriorLocalData = async () => {
      // Stop the desktop local bridge listener first so no request can land
      // against the outgoing account while local state is cleared (5.2).
      void stopBridge();
      // The prior account's reminders on a phone, while the map that names
      // them exists: clearAccountScopedUiState below removes it.
      await cancelPhoneReminders();
      if (!(await clearPhoneShareInbox())) throw new Error('share_inbox_not_cleared');
      await import('./phoneFillCopy').then((m) => m.clearPhoneAutofill({ mode: 'all' })).catch(() => {});
      await clearLocalDatabase();
      clearLocalSettings();
      clearCachedAccountFlags();
      clearReplacedAccount();
      // Drop the settings-panel figures (device list, quota, storage
      // subs) alongside the other account-scoped caches. Keyed by pubkey
      // so a stale entry could not be read by another account anyway,
      // but leaving it would keep a signed-out account's numbers on
      // disk for no reason. See accountPanelCache.ts.
      clearPanelCache();
      // Account-scoped secret material must not survive the switch:
      // the PIN hash/salt cache (the legacy-PIN migration used to
      // adopt it into the NEW account's synced settings - a
      // cross-account PIN leak), plus the biometric- and PIN-wrapped
      // phrase blobs (they hold the PRIOR user's master phrase,
      // recoverable offline; sign-out already wipes them, so the
      // no-sign-out account switch must too).
      clearPinCache();
      removeBiometricCredential('account-switch');
      removePinWrappedPhrase();
      clearAccountScopedUiState();
      clearMassDeleteState();
      // The appearance axes (light/dark, palette, text size, editor
      // width, spell check, website icons, invisibles) are device-local
      // and survive a sign-out by design - the same person coming back
      // wants their own setup. A new owner is the case they must not
      // survive: they described the previous account's taste, and the
      // palette among them can be a Pro one the arriving account has
      // not paid for.
      resetAppearance();
      // Automatic backups go with them: one account never writes into
      // another account's folder. Loaded on demand, off the boot path.
      // Spec: docs/internal/plans/auto-backup.md (section 9, Whose backups)
      // The Markdown folder too: the restore runs for whoever is signed in,
      // and would lead the arriving account to the prior one's files
      // (beta.privacynotes.app #214 item 2). The prior account's own storage
      // and its secret go the same way (own-storage.md, PR 4, rule 10).
      const forgetAsked = performance.now();
      await Promise.all([
        import('./autoBackup/runner').then((m) => m.forgetAutoBackup()).catch(() => {}),
        import('./ownStorageNative').then((m) => m.forgetStorage(forgetAsked)).catch(() => {}),
        import('./markdownFolder/folderMemory').then((m) => m.forgetFolder()).catch(() => {}),
      ]);
      // Switches the arriving account never chose: the place on new notes,
      // and Smart connections and the other plugins, whose model would load
      // or download for it (beta #214 items 5 and 6). The Smart connections
      // index in memory is the prior account's notes (item 4).
      clearPriorAccountChoices();
      dropMeaningIndex();
      try { localStorage.removeItem('privacynotes.lastSync'); } catch { /* ignore */ }
      try { sessionStorage.removeItem('privacynotes.lastSync'); } catch { /* ignore */ }
      // The marker moves with the data it describes. A marker naming the
      // arriving account over the prior account's rows is the one state
      // that lets those rows push under the new pubkey, and a device
      // that dies between here and there wakes with a marker, a stored
      // phrase and a database that all still name the prior account,
      // which is the state a failed switch should leave behind.
      try { localStorage.setItem(PUBKEY_OWNER_KEY, pubkey); } catch { /* ignore */ }
      await writeOwnerMirror(pubkey);
      // Lift the suspension only now. The generation stays bumped, so
      // the prior account's pass remains stripped while new passes may
      // start.
      resumeSync();
    };

    if (wipePrior) {
      // A pass from the PRIOR account can be in flight right now (the
      // 30 s poll, a visibility tick). Bumping the generation strips it
      // of every remaining write: the push boundaries and the cursor
      // persist in sync.ts re-check it. Without this, that pass kept
      // pushing the old account's rows against the session this
      // authenticate is about to mint - server RLS refused each one,
      // and that refusal was the only thing containing it (2026-08-31).
      //
      // Sync stays off for the whole window in which this device holds
      // one account's rows and mints another account's session. Only
      // the wipe lifts it, so a handshake that fails anywhere below
      // leaves sync off until the next authentication's resumeSync()
      // at the top of this function. That is the safe direction: a
      // suspended sync loses nothing, and a resumed one would push the
      // prior account's rows under the arriving pubkey.
      suspendSync();
      // The registration marker belongs to the prior account's session
      // rather than to its data, so it goes now. Clearing it only forces
      // the full link and register pass below, which is what an arriving
      // account needs anyway.
      clearRegistrationMarker();
      // Drop the cached anon session - it carries the prior user's
      // app_metadata.pubkey claim until link-pubkey overwrites it.
      // Forcing a fresh sign-in below keeps the auth state coherent.
      //
      // OAuth callers are the exception: signOut({ scope: 'local' })
      // revokes the CURRENT session server-side (it hits GoTrue
      // /logout?scope=local), and we are about to reuse that session's
      // access token for link-pubkey and register-device. Current GoTrue
      // rejects tokens whose session_id no longer exists ("session_not_
      // found"), so revoking here 401s the entire OAuth onboarding. The
      // local-data wipe is sufficient for OAuth; the signOut is only
      // needed by the phrase path before it calls signInAnonymously below.
      // The method check matters as much as the param check (same class
      // as failHandshake below): an
      // OAuth-method BACKGROUND revalidation carries no oauthSession
      // param, and an owner-unknown false positive (evicted
      // PUBKEY_OWNER_KEY with the user's own IndexedDB intact) would
      // otherwise revoke the one session an OAuth user cannot re-mint.
      if (!oauthSession && method !== 'oauth') {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      }
    } else {
      // Same owner: the marker and its mirror are refreshed here, which
      // is what repairs a localStorage eviction before anything reads it.
      try { localStorage.setItem(PUBKEY_OWNER_KEY, pubkey); } catch { /* ignore */ }
      await writeOwnerMirror(pubkey);
    }

    // Resolve a valid session. OAuth callers pass their session
    // explicitly to avoid re-reading from storage (which may be empty
    // after the pubkey-owner signOut above). Phrase-based callers fall
    // back to signInAnonymously as before.
    // True only when THIS pass created the session (password re-mint or
    // anonymous mint). failHandshake keys off it: a half-linked fresh
    // mint may be dropped for a clean retry, a cached session that was
    // healthy before this pass must never die to a transient handshake
    // failure.
    let mintedThisPass = false;
    let authUid: string | undefined;
    let accessToken: string | undefined;
    // The auth user behind that session as last read. It says whether the
    // link below can attach the phrase credential, which decides how the
    // session continues after the link.
    let linkedUser: { email?: string | null; is_anonymous?: boolean } | undefined;
    // Every session this pass creates: a mint, or the password grant after
    // the link. Recorded at creation, never re-read, because a session read
    // back later can be one another tab signed in meanwhile.
    let createdSession: string | null = null;
    let createdToken: string | null = null;
    // A session this pass created can land after a sign-out swept the auth
    // keys, and it would stay on disk with this account's claim: it opens
    // no note, but it can still delete or overwrite the account's rows. It
    // is revoked by its own token, so a session another tab installs during
    // that request is never the one that goes, and it is removed here only
    // while it is still the stored one. One this pass merely read was the
    // sign-out's to end.
    const revokeCreatedSession = async () => {
      if (!createdSession || !createdToken) return;
      await supabase.auth.admin.signOut(createdToken, 'local').catch(() => {});
      await removeMatchingCopies(AUTH_STORAGE_KEY, (value) => {
        try {
          return mfaSessionIdentity(JSON.parse(value)) === createdSession;
        } catch {
          return false;
        }
      });
      // A session this pass created under an armed lock was stored sealed,
      // under this phrase's key (sessionSeal.ts).
      const passKeys = [sessionSealKeyFor(phrase), passSealKey].filter((k): k is Uint8Array => k !== null);
      if (passKeys.length) {
        await removeMatchingCopies(sealedName(AUTH_STORAGE_KEY), (value) => {
          try {
            const opened = passKeys.map((k) => openSessionWith(AUTH_STORAGE_KEY, value, k)).find((v) => v !== null) ?? null;
            return opened !== null && mfaSessionIdentity(JSON.parse(opened)) === createdSession;
          } catch {
            return false;
          }
        });
      }
    };
    const dropCreatedSession = async () => {
      // A phrase on disk means a sign-in after the sign-out, perhaps in
      // another tab, and that sign-in may be using this very session.
      if (trustAwareStorage.getItem(PHRASE_STORAGE_KEY)) return;
      await revokeCreatedSession();
    };

    // A refresh that failed on the network answers no session, and auth-js
    // keeps the stored one for its next try. When that stored session passed
    // a two-factor code for this vault, a mint would put an unverified one in
    // its place and ask for the code again. A network failure is no verdict
    // on it, so the pass fails as any offline pass does: this answers the
    // error to throw, or null when a mint may go ahead. A stored session of
    // another vault, or one that never passed a code, does not stop a mint.
    // tests/authHandlers.test.ts (a verified two-factor session survives the handshake)
    const verifiedSessionKept = (readError: { name?: string; message?: string } | null): Error | null => {
      if (readError?.name !== 'AuthRetryableFetchError') return null;
      const stored = trustAwareStorage.getItem(AUTH_STORAGE_KEY);
      const storedToken = stored ? storedAccessToken(stored) : null;
      if (!storedToken || jwtPayloadAal(storedToken) !== 'aal2' || jwtPayloadPubkey(storedToken) !== pubkey) return null;
      logAuthEvent('auth:verified-session-kept');
      return new Error(`Sign-in failed: ${readError.message}`);
    };

    // A token the server refuses can still belong to a live session: auth-js
    // judges expiry by the device clock, so on a device whose clock runs
    // behind it never refreshes and getUser() sends a token the server
    // already refuses (403 bad_jwt). One forced refresh, which ignores the
    // clock, keeps the session, its two-factor level and its server row.
    // 'kept': the session is this vault's and is now the one to link.
    // 'refused': the server said no to the refresh too, a verdict.
    // 'unsettled': no verdict (network, 429, a refresh auth-js discarded, or
    // storage now holding another session, perhaps another tab's sign-in):
    // nothing is adopted and nothing is signed out.
    // tests/authHandlers.test.ts (refreshes a token the server refuses)
    const refreshRefusedToken = async (
      status: number,
      cachedUserId: string,
      cachedToken: string,
    ): Promise<'kept' | 'refused' | 'unsettled'> => {
      // A refusal concerns the token it was about. When storage holds
      // another one by then (another tab signed in meanwhile), the sign-out
      // that follows a refusal would revoke that healthy session instead.
      const refusedFor = (token: string): 'refused' | 'unsettled' => {
        const stored = trustAwareStorage.getItem(AUTH_STORAGE_KEY);
        const storedToken = stored ? storedAccessToken(stored) : null;
        return storedToken && storedToken !== token ? 'unsettled' : 'refused';
      };
      try {
        const refreshed = await supabase.auth.refreshSession();
        if (refreshed.error) {
          const refreshStatus = (refreshed.error as { status?: number }).status;
          const refused =
            refreshed.error.name === 'AuthSessionMissingError' ||
            (refreshed.error.name === 'AuthApiError' &&
              (refreshStatus === 400 || refreshStatus === 401 || refreshStatus === 403));
          return refused ? refusedFor(cachedToken) : 'unsettled';
        }
        const session = refreshed.data?.session;
        if (!session?.access_token || session.user?.id !== cachedUserId || sessionBelongsElsewhere(session, pubkey)) {
          return 'unsettled';
        }
        const { data: again, error: againError } = await supabase.auth.getUser();
        const againStatus = (againError as { status?: number } | null)?.status;
        if (againError?.name === 'AuthApiError' && (againStatus === 401 || againStatus === 403)) {
          return refusedFor(session.access_token);
        }
        logAuthEvent('auth:getUser-refused-refreshed', { status, recheck: againError?.name ?? 'ok' });
        // A recheck that never reached the server is no verdict on the
        // session the refresh just returned, as the unreachable branch below.
        authUid = session.user.id;
        accessToken = session.access_token;
        linkedUser = !againError && again.user?.id === session.user.id ? again.user : session.user;
        return 'kept';
      } catch {
        return 'unsettled';
      }
    };

    if (oauthSession) {
      // Trust the caller - session was already validated by getUser()
      // in hydrateFromOAuthSession or completeCustodyChoice.
      authUid = oauthSession.authUid;
      accessToken = oauthSession.accessToken;
    } else {
      const cached = await supabase.auth.getSession();
      if (cached.data.session && sessionBelongsElsewhere(cached.data.session, pubkey)) {
        // Another account's login, typically a provider login whose
        // two-factor prompt was dismissed. Linking through it would bind
        // this vault to that account, so it ends and a session is minted
        // from the phrase below. The OAuth method gets the same check: its
        // flag is set only after its own link, so its own session carries
        // the claim, and without one the boot stops at "session lost".
        logAuthEvent('auth:foreign-session-dropped');
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      } else if (cached.data.session) {
        // Validate the cached session is still live server-side (user may
        // have been deleted via dashboard purge, etc).
        const { data: userCheck, error: userCheckError } =
          await supabase.auth.getUser();
        const checkStatus = (userCheckError as { status?: number } | null)
          ?.status;
        if (!userCheckError && userCheck.user?.id) {
          authUid = userCheck.user.id;
          accessToken = cached.data.session.access_token;
          linkedUser = userCheck.user;
        } else if (userCheckError?.name === 'AuthSessionMissingError') {
          // The session vanished between getSession and getUser (a
          // concurrent sign-out or wipe won the race - seen when HMR
          // revalidations overlap). Nothing left to revoke; fall
          // through to the no-session handling below.
          logAuthEvent('auth:getUser-session-missing');
        } else if (
          userCheckError?.name === 'AuthApiError' &&
          (checkStatus === 401 || checkStatus === 403)
        ) {
          const outcome = await refreshRefusedToken(
            checkStatus,
            cached.data.session.user.id,
            cached.data.session.access_token,
          );
          if (outcome === 'unsettled') {
            // No verdict either way: fail this attempt as an offline pass
            // does, keep whatever storage holds, and let the next one ask.
            logAuthEvent('auth:getUser-refused-unsettled', { status: checkStatus });
            throw new Error('Sign-in failed: the session could not be checked.');
          }
          if (outcome === 'refused') {
            // The ONLY branch that may destroy a session: an explicit
            // server "no" (user purged via dashboard, session revoked,
            // banned). Allowlisted on purpose - the wipe used to be the
            // catch-all else, and a review confirmed
            // that a 429 (AuthApiError, not retryable in auth-js 2.112)
            // and an unparseable proxy page (AuthUnknownError) landed
            // here and destroyed healthy sessions.
            logAuthEvent('auth:getUser-failed', {
              name: userCheckError.name,
              status: checkStatus,
              code: (userCheckError as { code?: string } | null)?.code,
              message: userCheckError.message,
            });
            await supabase.auth.signOut({ scope: 'local' });
          }
        } else {
          // Everything else - network failure, 5xx, 429 rate limit,
          // unparseable response - is not a verdict on the session,
          // the same discipline sync's claim gate documents. Proceed
          // on the cached session: every later call has its own
          // failure handling, and a genuinely dead session escalates
          // through the claim gate instead. The catch-all used to be
          // the wipe, which destroyed a healthy session on a transient
          // NetworkError - breadcrumb-proven on 2026-08-25.
          logAuthEvent('auth:getUser-unreachable', {
            name: userCheckError?.name,
            status: checkStatus,
            message: userCheckError?.message,
          });
          authUid = cached.data.session.user.id;
          accessToken = cached.data.session.access_token;
          linkedUser = cached.data.session.user;
        }
      } else {
        logAuthEvent('auth:no-cached-session', {
          name: cached.error?.name,
          message: cached.error?.message,
        });
        const kept = verifiedSessionKept(cached.error);
        if (kept) throw kept;
      }
    }

    // Mint a provably-fresh session from the phrase. Returning users take
    // the password grant against the credential link-pubkey attached on a
    // previous handshake (one request, no new auth user, and the roomy
    // password-grant cap instead of the tight per-IP anonymous one);
    // genuinely new accounts, accounts predating the credential, and the
    // provider-toggle-off window fall through to an anonymous mint. Throws
    // on a definitive refusal (captcha, rate limit, or an unexpected GoTrue
    // error) rather than returning a session; callers set mintedThisPass on
    // the result. Reused by the stale-token retry in the link step below.
    // Spec: docs/internal/design-decisions.md (phrase-derived auth credential)
    const remintSession = async (): Promise<{ authUid: string; accessToken: string; user: typeof linkedUser }> => {
      holdOwnRefusals();
      if (!freshVault && !localOnlyOpts?.skipPasswordRemint) {
        // Skipped when the caller KNOWS the vault is brand new: the
        // credential cannot exist yet, so the grant would be a guaranteed
        // 400.
        const { data: pwData, error: pwError } =
          await supabase.auth.signInWithPassword({
            email: authEmailForPubkey(pubkey),
            password: deriveAuthPassword(seed),
            ...(captchaToken ? { options: { captchaToken } } : {}),
          });
        if (!pwError && pwData.session?.user?.id && pwData.session.access_token) {
          return {
            authUid: pwData.session.user.id,
            accessToken: pwData.session.access_token,
            user: pwData.session.user,
          };
        }
        const pwCode = (pwError as { code?: string } | null)?.code ?? '';
        // Same taxonomy as the anonymous path below, same reasons.
        if (pwCode === 'captcha_failed' || /captcha/i.test(pwError?.message ?? '')) {
          throw new CaptchaRequiredError();
        }
        if (isRateLimitError(pwError)) {
          throw new RateLimitedError(
            `Sign-in failed: ${pwError?.message ?? 'rate limit reached'}`,
          );
        }
        // Fall through to the anonymous mint ONLY when the server said the
        // credential does not work here: not attached yet
        // (invalid_credentials) or the provider toggle is off
        // (email_provider_disabled). Every other failure - network down,
        // banned user, GoTrue surprise - throws, because an anonymous retry
        // would either fail identically (offline) or paper over a state that
        // should surface (a banned user must not quietly re-enter through a
        // fresh anonymous identity).
        if (pwCode !== 'invalid_credentials' && pwCode !== 'email_provider_disabled') {
          throw new Error(
            `Sign-in failed: ${pwError?.message ?? 'no session returned'}`,
          );
        }
        // The credential is refused. A phrase its account replaced, or the
        // phrase of an account deleted after a change, never gets an account
        // of its own, so the server is asked before an anonymous user exists
        // (once: the answer is remembered for a minute).
        // Spec: docs/internal/plans/phrase-change.md (4.3)
        // No answer (a blip, a 503) is today's path: the anonymous mint, and
        // link-pubkey refuses a replaced key there. Failing here instead would
        // cost a legacy account with no stored credential its re-mint and
        // buy no security.
        if (pwCode === 'invalid_credentials' && identity.source === 'own') {
          const answer = await resolveSigningKey(supabase, signingPubkey, signingPrivateKey);
          if (answer?.status === 'retired' || answer?.status === 'deleted') throw new PhraseReplacedError(answer.status);
          if (answer?.status === 'current') throw new Error('Sign-in failed: the account of this phrase is not the one this device holds.');
        }
        // The record of a phrase this device adopted outlives a later change
        // made elsewhere: the account changed its phrase again, and the
        // server says so the same way.
        // A retired phrase keeps its record: it still signed for this account,
        // and the screen of a replaced phrase finds the account's notes by it.
        // A deleted account takes it.
        if (pwCode === 'invalid_credentials' && identity.source === 'record') {
          const answer = await resolveSigningKey(supabase, signingPubkey, signingPrivateKey);
          if (answer?.status === 'retired' || answer?.status === 'deleted') {
            if (answer.status === 'deleted') await clearIdentityBinding();
            throw new PhraseReplacedError(answer.status);
          }
        }
      }

      const { data: signInData, error: signInError } =
        await supabase.auth.signInAnonymously(
          captchaToken ? { options: { captchaToken } } : undefined,
        );
      if (
        signInError ||
        !signInData.session?.user?.id ||
        !signInData.session.access_token
      ) {
        // A CAPTCHA rejection is a definitive server response (never a
        // network failure): with Attack Protection enforced, a tokenless
        // re-mint is refused and only an interactive, widget-bearing
        // sign-in can recover. Throw the sync layer's SessionExpiredError
        // so callers can tell "needs re-auth" from "offline" (#118).
        const code = (signInError as { code?: string } | null)?.code ?? '';
        if (code === 'captcha_failed' || /captcha/i.test(signInError?.message ?? '')) {
          // CaptchaRequiredError extends SessionExpiredError, so the
          // background-revalidation branch keeps treating this as "needs
          // re-auth" exactly as before. The sign-in screen narrows to the
          // subtype to mount the Turnstile widget instead of a dead end.
          // (GoTrue only answers this when the dashboard CAPTCHA toggle is
          // misclicked on - the real gate lives in link-pubkey below.)
          throw new CaptchaRequiredError();
        }
        // A quota refusal is a definitive "not now", never a definitive
        // "no" - RateLimitedError's doc in sync.ts carries the taxonomy.
        // Its own class so the background caller can back off and retry
        // instead of demoting the session to the re-auth prompt.
        if (isRateLimitError(signInError)) {
          throw new RateLimitedError(
            `Sign-in failed: ${signInError?.message ?? 'rate limit reached'}`,
          );
        }
        throw new Error(
          `Sign-in failed: ${signInError?.message ?? 'no session returned'}`,
        );
      }
      return {
        authUid: signInData.session.user.id,
        accessToken: signInData.session.access_token,
        user: signInData.session.user,
      };
    };

    if (!authUid || !accessToken) {
      // OAuth must never fall through to anonymous sign-in. If we got
      // here with method === 'oauth', the OAuth session was lost -
      // creating an anonymous user would bind the pubkey to the wrong
      // uid and silently break custodial phrase storage (#131).
      if (method === 'oauth') {
        logAuthEvent('auth:oauth-session-lost');
        throw new Error(
          'OAuth session lost before pubkey link. Please sign in again.',
        );
      }
      const minted = await remintSession();
      authUid = minted.authUid;
      accessToken = minted.accessToken;
      linkedUser = minted.user;
      mintedThisPass = true;
      createdSession = mfaSessionIdentity({ access_token: minted.accessToken, user: { id: minted.authUid } });
      createdToken = minted.accessToken;
    }

    const deviceId = getDeviceId(pubkey);

    // Any failure past this point leaves a half-completed handshake:
    // the session may exist but carry no usable pubkey link, and the
    // device may already be registered. If that state survives into a
    // retry, the user ends up "authenticated" with a session RLS
    // rejects - a vault that can never sync until browser data is
    // cleared. Reset the retry-relevant state so the next attempt
    // starts from a clean session and a full link + register pass.
    const failHandshake = async (err: Error): Promise<never> => {
      clearRegistrationMarker();
      // Phrase path only: drop the (possibly poisoned) anon session.
      // OAuth sessions must never be revoked here - see the pubkey-
      // owner wipe comment above for why signOut({scope:'local'})
      // would 401 the whole OAuth onboarding. The method check matters
      // as much as the param check: an OAuth-method BACKGROUND
      // revalidation carries no oauthSession param, so the param alone
      // let a transient link/register failure wipe a healthy OAuth
      // session - the same self-inflicted modal as the getUser wipe
      // above (2026-08-25). Only the phrase path can hold an anon
      // session, so only the phrase path may drop one - and only a
      // session MINTED THIS PASS: a cached session that was healthy
      // before this handshake began must survive a transient link or
      // register failure (the claim gate makes a claimless session
      // harmless, and the next revalidation repairs the link on the
      // same session). It goes by its own token,
      // never as whatever session is stored now, which on a trusted device
      // can be one another tab signed in meanwhile.
      if (!oauthSession && method !== 'oauth' && mintedThisPass) {
        await revokeCreatedSession();
        sessionRef.current = null;
      }
      throw err;
    };

    // Fast path: skip link-pubkey + refreshSession for returning users
    // whose JWT already carries the correct pubkey claim. link-pubkey is
    // idempotent (re-writes the same value) and refreshSession would
    // return a JWT with the same claim - both are redundant here.
    // Security: getUser() already validated the session server-side,
    // register-device still runs its own ed25519 challenge, and RLS
    // policies see the existing JWT claim. No auth boundary is weakened.
    //
    // The fast path only applies while the registration marker is
    // fresh: without a marker (first sign-in, a cleared marker after a
    // failed handshake, or an RLS rejection observed by sync) the full
    // link runs even if the JWT claim looks right, so a claim/link
    // divergence server-side gets repaired instead of trusted.
    const jwtPubkey = jwtPayloadPubkey(accessToken);
    const needsLink = jwtPubkey !== pubkey || !hasRecentRegistration(pubkey, deviceId);

    if (needsLink) {
      // Sign `link:<uid>` with ed25519 private key. The edge function verifies
      // the signature, then writes pubkey into app_metadata (the only claim
      // RLS trusts - user_metadata is user-writable).
      //
      // Two attempts on purpose, covering the two ways this call fails
      // with a healthy-looking client (auth-session-audit section 8):
      //
      // 1. STALE TOKEN. When getUser was unreachable above we adopted the
      //    cached session's access token WITHOUT a server check (a
      //    transient error is not a verdict).
      //    That token can be dead server-side - its session revoked by a
      //    rotation-reuse, a sign-out in another tab, or an admin - while
      //    still unexpired locally, so getSession hands it over and only
      //    link-pubkey's own getUser catches it, returning 401 "invalid or
      //    expired JWT". The same answer comes for a token the session has
      //    already moved past: getUser above refreshes an expired token
      //    after the read this pass captured, and a token can expire during
      //    the retries. So the session is read again first. A newer token
      //    of this vault is the device's own session, possibly one that
      //    passed a two-factor code, and the link retries ONCE with it.
      //    Only a token that comes back unchanged, or no session, is the
      //    dead one: then mint a provably-fresh session from the phrase
      //    and retry the link ONCE. Phrase-only: OAuth never reaches the
      //    cached-adopt branch and must never be re-minted anonymously.
      //
      // 2. FRESH TOKEN, TRANSIENT SERVER REFUSAL. A token minted THIS
      //    pass cannot be stale, so a 401 on it is the auth backend
      //    misfiring (a platform-side JWT rejection, seen in
      //    production), and a 503
      //    `auth_unreachable` is the function saying it could not reach
      //    auth at all. Re-minting cannot help and burns the tight
      //    anonymous cap; retry the SAME token once after a short pause.
      //
      // One extra attempt total, then the failure is real and surfaces.
      let linkError: FnError | null = null;
      let linkBody: unknown = null;
      // The credential the link attaches, which the stamped text also signs.
      const linkCredential = method === 'oauth' ? null : deriveAuthPassword(seed);
      for (let attempt = 0; attempt < 2; attempt++) {
        // The server's stamp for this token, which the signature ends in and
        // the function takes for two minutes. Asked again on every
        // attempt, with the token that attempt links with. The stamp call
        // verifies the token as the link does, so its refusal (a dead token, a
        // rate limit, a removed header) goes through the same handling below.
        // Spec: docs/internal/plans/challenge-expiry.md (section 3.3)
        // A null stamp is a function before the stamp, which takes the old
        // `link:<uid>`: the app signs that, so a deploy after the app breaks
        // no sign-in.
        let stamp: string | null = null;
        let stampFailure: { fnError?: FnError; fnBody?: unknown; message?: string } | null = null;
        try {
          stamp = await fetchChallengeStamp(supabase, 'link-pubkey', accessToken, true);
        } catch (err) {
          stampFailure = err as { fnError?: FnError; fnBody?: unknown; message?: string };
        }
        const signature = stampFailure ? null
          : await signLinkChallenge(signingPrivateKey, authUid, stamp === null ? undefined : { stamp, authPassword: linkCredential });

        // Pass Authorization header explicitly to avoid auth-state race.
        // Phrase sessions ride the credential along with the link, so the
        // server can attach it to this auth user and every FUTURE re-mint
        // becomes a password grant instead of a fresh anonymous user. The
        // server only acts on it for anonymous, email-less users, so an
        // already-credentialed user re-linking is a no-op and OAuth
        // sessions (which never send it) are untouchable either way.
        // Spec: docs/internal/design-decisions.md (phrase-derived auth credential)
        const linkResult = !signature ? {
          data: null,
          error: stampFailure?.fnError ?? new Error(stampFailure?.message ?? 'link-pubkey failed: stamp_unavailable'),
        } : await invokeFnWithRetry(supabase, 'link-pubkey', {
          body: {
            pubkey,
            signature: bytesToHex(signature),
            ...(stamp === null ? {} : { stamp }),
            ...(linkCredential === null ? {} : { authPassword: linkCredential }),
            ...(captchaToken ? { captchaToken } : {}),
            // Attribution, ONLY on a brand-new vault. link-pubkey runs on
            // every sign-in (the returning-device self-heal, the 24h
            // marker refresh), so sending these unconditionally would tag
            // months-old accounts as fresh arrivals and corrupt every
            // cohort number. freshVault is true only when the phrase was
            // generated seconds ago in this onboarding flow.
            // Spec: docs/internal/plans/partner-attribution.md (section 6e)
            ...(freshVault
              ? { channel: detectChannel(), ...(getStoredSource() ? { source: getStoredSource() } : {}) }
              : {}),
          },
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        linkError = (linkResult.error as FnError | null) ?? null;
        if (!linkError) break;
        // A refused stamp call's body was read once already.
        linkBody = stampFailure ? (stampFailure.fnBody ?? null) : await readFnErrorBody(linkError);
        if (attempt > 0) break;
        // The stamp aged past its two minutes on a slow link: nothing was
        // written, and the next attempt asks for a new one.
        if ((linkBody as { error?: unknown } | null)?.error === 'stamp_invalid') continue;
        const staleVerdict = isStaleTokenLinkError(linkError, linkBody);
        if (staleVerdict && !mintedThisPass && method !== 'oauth') {
          // Failure shape 1. A session that moved on since the capture is
          // retried as it is; a refresh that failed on the network keeps a
          // verified session of this vault (verifiedSessionKept).
          // tests/authHandlers.test.ts (a verified two-factor session survives the handshake)
          const current = await supabase.auth.getSession();
          const now = current.data.session;
          if (now && now.access_token !== accessToken && !sessionBelongsElsewhere(now, pubkey)) {
            logAuthEvent('auth:link-stale-token-moved-on');
            authUid = now.user.id;
            accessToken = now.access_token;
            linkedUser = now.user;
            continue;
          }
          const kept = verifiedSessionKept(current.error);
          if (kept) return failHandshake(kept);
          // The cached token is dead server-side. Re-mint from the phrase
          // and retry with a token we KNOW is live; register below then
          // rides the same fresh session.
          logAuthEvent('auth:link-stale-token-remint');
          const minted = await remintSession();
          authUid = minted.authUid;
          accessToken = minted.accessToken;
          linkedUser = minted.user;
          mintedThisPass = true;
          createdSession = mfaSessionIdentity({ access_token: minted.accessToken, user: { id: minted.authUid } });
          createdToken = minted.accessToken;
          continue;
        }
        // A rate limit is the one refusal that must NOT be retried: the
        // backend reached us and asked for less traffic, so another attempt
        // a second later spends more of the same allowance and delays the
        // moment it clears.
        if (isAuthRateLimitedLinkError(linkError, linkBody)) break;
        if (staleVerdict || isAuthUnreachableLinkError(linkError, linkBody)) {
          // Failure shape 2: the token cannot be stale (fresh mint or
          // OAuth), so the refusal is the auth backend misfiring. Same
          // token, one more try.
          logAuthEvent('auth:link-transient-retry', {
            status: linkError.context?.status,
          });
          await new Promise((resolve) => setTimeout(resolve, 1200));
          continue;
        }
        break;
      }
      if (linkError) {
        // The web-only Turnstile gate refused: no token, or a spent or
        // invalid one. Deliberately NOT failHandshake - the session stays
        // cached, so the retry that carries a fresh token resumes at the
        // cached-session path above and re-invokes only this link instead
        // of minting a second anonymous user against the per-IP cap.
        // Spec: docs/internal/design-decisions.md (Turnstile is web-only, enforced at link-pubkey)
        const fnCode = (linkBody as { error?: string } | null)?.error;
        if (fnCode === 'captcha_required' || fnCode === 'captcha_failed') {
          throw new CaptchaRequiredError();
        }
        // Admin flipped the abuse-watchdog kill switch: new phrase
        // links are refused server-side. Readable copy instead of the
        // raw function error - onboarding shows this string as-is.
        if (fnCode === 'signups_paused') {
          return failHandshake(new Error(i18n.t('auth:signIn.signupsPaused')));
        }
        // The server refuses phrases that are printed in public. A current
        // client stops these before the network; this reaches a person when
        // the server list is newer than the client's.
        if (fnCode === 'phrase_refused') {
          return failHandshake(new Error(i18n.t('auth:signIn.publicPhrase')));
        }
        // A provider login with no note but a live device (beta #181 item 2):
        // the app offered a new phrase, and the server keeps the key the
        // device holds. The raw function error told the person nothing.
        if (fnCode === 'account_key_in_use') {
          return failHandshake(new Error(i18n.t('auth:signIn.accountKeyInUse')));
        }
        // Same treatment as the pause above: the raw function error says
        // nothing a person can act on, and waiting is the whole answer.
        if (fnCode === 'auth_rate_limited') {
          logAuthEvent('auth:link-rate-limited');
          return failHandshake(new Error(i18n.t('auth:signIn.rateLimited')));
        }
        // The link call carried no Authorization header, which this client
        // cannot do: it sets one explicitly, from a token already proven
        // non-empty. Something on the device or the network removed it, and
        // a content filter with HTTPS filtering is the known cause.
        //
        // Neither failHandshake nor a retry fits. The session is healthy, so
        // dropping it only spends another anonymous mint against the per-IP
        // cap, and enough attempts turn the real cause into a rate-limit
        // message that points somewhere else. The registration marker still
        // has to go: leaving a fresh one lets the next attempt take the fast
        // path and skip the very link that is failing, which reads as a
        // signed-in app that never syncs.
        // Spec: docs/internal/design-decisions.md (a filter that removes the Authorization header)
        if (isMissingBearerLinkError(linkError, linkBody)) {
          logAuthEvent('auth:link-bearer-stripped');
          clearRegistrationMarker();
          throw new Error(i18n.t('auth:signIn.authHeaderStripped'));
        }
        if (isMfaRefusal(linkBody)) {
          clearRegistrationMarker();
          throw new MfaRequiredError();
        }
        const detail = linkBody ? `${linkError.message} - ${JSON.stringify(linkBody)}` : linkError.message;
        return failHandshake(new Error(`link-pubkey failed: ${detail}`));
      }

      // The two words reached the server (or this was not a signup).
      // Either way this tab is done carrying them, and the promise is
      // that nothing durable is left on the app host.
      if (freshVault) clearStoredSource();

      // Pick up the new claim. The linked auth user decides how:
      // - No credential yet (anonymous, no email, or unknown): the link
      //   can attach one, which SETS A PASSWORD on this auth user, and
      //   GoTrue revokes the user's refresh tokens on any password change
      //   - the anonymous session this handshake is holding dies with it.
      //   refreshSession() then comes back "Refresh Token Not Found"
      //   (broke every first-attach boot in live testing), so mint the
      //   post-link session with the credential itself. When the attach
      //   did NOT take (old function still deployed, provider toggle off,
      //   or the email already lives on another auth user), the grant
      //   fails or signs in to the auth user that holds the credential; a
      //   failed grant leaves the refreshSession() fallback, and this
      //   session's refresh token was never revoked.
      // - Credential already held: the link sets no password, so this
      //   session goes on. A grant would replace it with a new session at
      //   the first assurance level and ask a two-factor user for a code
      //   on every daily link. It is kept as it is when its token already
      //   carries this vault's claim, and refreshed when it does not.
      // - OAuth: no credential, no password change, plain refresh.
      // Spec: docs/internal/design-decisions.md (phrase-derived auth credential)
      // tests/authHandlers.test.ts (a verified two-factor session survives the handshake)
      const holdsCredential = Boolean(linkedUser?.email) || linkedUser?.is_anonymous === false;
      let sessionEstablished = false;
      if (method !== 'oauth' && !oauthSession) {
        if (!holdsCredential) {
          holdOwnRefusals();
          const { data: postLink, error: postLinkErr } =
            await supabase.auth.signInWithPassword({
              email: authEmailForPubkey(pubkey),
              password: deriveAuthPassword(seed),
            });
          if (!postLinkErr && postLink.session?.access_token) {
            accessToken = postLink.session.access_token;
            authUid = postLink.session.user.id;
            sessionEstablished = true;
            createdSession = mfaSessionIdentity(postLink.session);
            createdToken = postLink.session.access_token;
          }
        } else if (jwtPayloadPubkey(accessToken) === pubkey) {
          sessionEstablished = true;
        }
      }
      if (!sessionEstablished) {
        const { error: refreshError } = await supabase.auth.refreshSession();
        if (refreshError) return failHandshake(new Error(`Session refresh failed: ${refreshError.message}`));

        // The refreshed session has a new access token - use that for the
        // device-registration call (and stash it for any future retry).
        const { data: refreshed } = await supabase.auth.getSession();
        accessToken = refreshed.session?.access_token ?? accessToken;
      }
    }

    // Verify once the session is final: a password grant above creates an
    // AAL1 token. Never route a pending/dismissed challenge through the
    // cleanup in failHandshake. tests/mfaIntegration.test.ts.
    try {
      await ensureLevel2(supabase, { allowLocalUse: vaultOpenRef.current, background: vaultOpenRef.current });
    } catch (err) {
      // A sign-out dismisses the prompt, and the session this pass created
      // before it would otherwise stay behind.
      if (signedOutSince(since)) await dropCreatedSession();
      throw err;
    }
    const verifiedSession = (await supabase.auth.getSession()).data.session;
    if (!verifiedSession || jwtPayloadPubkey(verifiedSession.access_token) !== pubkey) {
      throw new MfaCancelledError();
    }
    accessToken = verifiedSession.access_token;
    authUid = verifiedSession.user.id;
    sessionRef.current = { accessToken, authUid };

    // A changed account writes only from a session that proved its current
    // signing key (the key-epoch write gate); a refresh keeps the binding.
    // Every account that never changed its phrase has nothing to bind and
    // makes no request for it. Spec: docs/internal/plans/phrase-change.md (4.4)
    if (identity.epoch >= 2) {
      const sessionId = jwtPayloadSessionId(accessToken);
      try {
        if (!sessionId) throw new Error('bind-session failed: the session carries no id');
        await bindSessionEpoch(supabase, { accessToken, authUid, sessionId, accountId: pubkey }, signingPrivateKey, identity.epoch);
        ownRefusalHold.current?.();
        ownRefusalHold.current = null;
      } catch (err) {
        // A record the server no longer stands behind goes, and so does any
        // remembered answer, so the next sign-in asks again instead of trusting either.
        if (err instanceof BindRefusedError) {
          forgetResolveAnswers();
          if (identity.source === 'record') await clearIdentityBinding();
          // The account moved past this phrase while the pass ran. The hold
          // above dropped the refusals that would have told an open vault, and
          // the session goes with the failed pass, so tell it here (a vault
          // not open yet ignores the report).
          if (err.code === 'phrase_replaced' || err.code === 'epoch_mismatch') {
            ownRefusalHold.current?.();
            ownRefusalHold.current = null;
            reportPhraseReplaced('sign-in');
          }
        }
        return failHandshake(err as Error);
      }
    }
    // The ring the server gives a bound session, when this device keeps none.
    // A ring that does not open fails the handshake with nothing swapped.
    if (!ringTaken) {
      try {
        await takeKeyRing({ supabase, account: pubkey, epoch: identity.epoch, syncKey: encryptionKey, localKey });
      } catch (err) {
        return failHandshake(err as Error);
      }
    }
    // This device held the account's data under a phrase the account
    // replaced, met the change, and now proved the new one (section 7). Its
    // biometric record and its PIN wrap hold the replaced phrase, and opening
    // either would only sign that phrase in again, so both go, as in
    // adoptWithProvider. The account's PIN wrap arrives with the settings
    // row at the first pass (syncPinWrap).
    // Spec: docs/internal/plans/phrase-change.md (6.5, section 7)
    // Only on a device that met the change for this account: a lost record
    // alone also gives a server identity, and its biometric record can wrap
    // the current phrase. Any sign-in of the account that gets this far
    // proved its current phrase, so the mark goes with it either way.
    if (wasReplacedAccount(pubkey)) {
      if (identity.source === 'server' && !wipePrior && ownerHint === pubkey) {
        logAuthEvent('auth:phrase-adopted', { epoch: identity.epoch });
        removeBiometricCredential('phrase-adopted');
        removePinWrappedPhrase();
      }
      clearReplacedAccount();
    }

    // Register this device. For free-tier users past the 2-device limit
    // this comes back with the current device list so we can park in
    // the `device_limit_reached` state and let the user choose.
    //
    // Throttled: when this (pubkey, deviceId) registered successfully in
    // the last 24 h AND cached account flags exist, skip the edge
    // function entirely and reuse the cached Pro flags. See
    // DEVICE_REGISTERED_KEY above for why this is safe.
    const throttledFlags = hasRecentRegistration(pubkey, deviceId)
      ? readCachedAccountFlags(pubkey)
      : null;

    let isPro: boolean;
    let earlySup: boolean;

    if (throttledFlags) {
      isPro = throttledFlags.isPro;
      earlySup = throttledFlags.isEarlySupporter;
    } else {
      let registerResult: RegisterResult;
      try {
        registerResult = await registerDevice({
          supabase,
          accessToken,
          authUid,
          pubkey,
          signingPrivateKey,
          fpPepper,
          reactivate: byHand === true,
        });
      } catch (err) {
        if (isMfaRefusal(err) || (err as Error).message === 'register-device failed: mfa_required') throw new MfaRequiredError();
        return failHandshake(new Error(
          `Device registration failed: ${(err as Error).message}`,
        ));
      }

      if (registerResult.status === 'limit_reached') {
        parkedByHand.current = byHand === true;
        await goLive();
        // The prior account's data stays until this device registers, which
        // from here happens only in doRetryRegistrationFromLimit.
        pendingSwitchWipe.current = wipePrior ? { pubkey, priorOwner, wipe: wipePriorLocalData } : null;
        pendingGraduation.current = localOnlyOpts?.commitGraduation
          ? { pubkey, enableSync: localOnlyOpts.commitGraduation.enableSync, createdToken }
          : null;
        setAuth({
          status: 'device_limit_reached',
          method,
          phrase,
          pubkey,
          signingPubkey,
          encryptionKey,
          signingPrivateKey,
          fpPepper,
          deviceId,
          limit: registerResult.limit,
          devices: registerResult.devices,
          ...(localOnlyOpts?.commitGraduation ? { localOnly: true } : {}),
        });
        return;
      }

      // Registration succeeding does NOT prove this session can pass
      // RLS: register-device authenticates via its own ed25519
      // challenge, not the JWT pubkey claim. Assert the live session
      // actually carries the claim before declaring the vault healthy -
      // a mismatch here is exactly the "registered but every write
      // 401s" state a half-linked retry used to produce.
      const live = await supabase.auth.getSession();
      const liveToken = live.data.session?.access_token;
      if (!liveToken || jwtPayloadPubkey(liveToken) !== pubkey) {
        return failHandshake(new Error(
          'Session is missing the account link after registration. Please try again.',
        ));
      }

      if (registerResult.status === 'revoked') {
        if (localOnlyOpts?.commitGraduation) {
          return failHandshake(new Error('Device registration failed: device_revoked'));
        }
        // The owner removed this device, and this start was not a sign-in made
        // on it by hand. It goes live only so the removed-device sign-out can
        // run as a false heartbeat runs it, with the unsynced notes kept
        // (the effect on revokedAtRegister below).
        const cached = readCachedAccountFlags(pubkey);
        isPro = cached?.isPro ?? false;
        earlySup = cached?.isEarlySupporter ?? false;
        revokedAtRegister.current = pubkey;
      } else {
        markRegistered(pubkey, deviceId);
        isPro = registerResult.isPro;
        // A fresh server answer, never the cached flags: a refunded account
        // loses the Pro theme it had picked.
        if (!isPro) dropProThemes();
        earlySup = isPro ? await checkEarlySupporter(supabase, pubkey) : false;
      }
    }

    // The arriving account is proved, so this is where the prior one's
    // data goes. It runs before the fresh-vault seed below, which the
    // wipe would otherwise take with it.
    if (wipePrior) await wipePriorLocalData();
    else if (!(await flushPendingShareInbox())) {
      return failHandshake(new Error('share_inbox_not_cleared'));
    }
    // The device keeps what the server said about this phrase, sealed under
    // the phrase's own local key, so its next boot knows the account without
    // asking. bind-session above verified this phrase's signature under the
    // account's current key. Spec: docs/internal/plans/phrase-change.md (4.6)
    if (identity.source === 'server') await writeIdentityBinding(seed, identity);

    // Fresh vault: seed the onboarding notes NOW, before setAuth, so
    // NotesView's very first Dexie read already contains them - no
    // empty-vault stare while the first sync round trip (two edge
    // functions + several REST calls) completes. Safe because a
    // freshly generated pubkey cannot have existing server data; the
    // strict post-pull gate in NotesView remains the path for imported
    // phrases and the backstop if this fails (welcomeNoteSeeded stays
    // false then). A real account gets no example medication and no
    // starter factors: those are the demo's (GitHub #708).
    if (freshVault) {
      try {
        // Before the sign-in goes live, so the settings writes carry its
        // stamp and a sign-out meanwhile refuses them.
        await seedOnboardingNotes(pubkey, since);
        saveLocalSettings({ ...loadLocalSettings(), welcomeNoteSeeded: true }, since);
      } catch (err) {
        console.warn('[auth] fresh-vault seed failed (sync gate will retry):', err);
      }
    }

    // Custody: an explicit argument wins (the caller just made or just
    // read the decision). Otherwise carry the cached answer forward -
    // the stored-phrase boot paths pass nothing and would otherwise
    // demote a custodial session to self-custody on every reload,
    // hiding the "switch to self-custody" action from exactly the
    // users it exists for. reconcileCustody corrects both against the
    // JWT claim once a session is available.
    const resolvedCustodial =
      custodial ?? readCachedAccountFlags(pubkey)?.isCustodial ?? false;

    await goLive();
    // Atomically clear localOnly (and neverSynced + syncPaused when turning
    // sync on) before publishing the registered AuthState, while still inside
    // withBackendNetworkAllowed so React effects firing on the state change
    // see the settled flags. Spec: docs/internal/specs/local-only-862.md (7)
    pendingGraduation.current = null;
    if (localOnlyOpts?.commitGraduation) {
      await commitLocalOnlyGraduation(localOnlyOpts.commitGraduation.enableSync);
      if (localOnlyOpts.commitGraduation.enableSync) setSyncPaused(false);
    } else if (isLocalOnly()) {
      await commitLocalOnlyGraduation(true);
    }
    // Refresh the fast-boot cache so the next reload can render
    // immediately with up-to-date flags.
    writeCachedAccountFlags({
      pubkey,
      isPro,
      isEarlySupporter: earlySup,
      isCustodial: resolvedCustodial,
    });
    setAuth({
      status: 'authenticated',
      method,
      phrase,
      pubkey,
      signingPubkey,
      encryptionKey,
      signingPrivateKey,
      fpPepper,
      deviceId,
      isPro,
      isEarlySupporter: earlySup,
      isCustodial: resolvedCustodial,
      localOnly: false,
    });
  }

  return { authenticateWithPhrase };
}
