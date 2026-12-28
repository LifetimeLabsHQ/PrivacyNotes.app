// Resolve identity and required verification before device registration or
// account replacement so a canceled sign-in cannot displace the current vault.
// Each handshake closes over one AuthProvider render.
import type { Dispatch, SetStateAction } from 'react';
import { deriveLocalDataKey, phraseToSeed, type SupabaseClient } from '@notes/shared';
import { stopBridge } from './bridge/bridgeNative';
import { registerLocalDataKey } from './localKey';
import { writeIdentityBinding } from './identity';
import { clearMassDeleteState } from './massDelete';
import { clearLocalDatabase } from './notesRepo';
import i18n from './i18n';
import { suspendSync, resumeSync } from './sync';
import { clearLocalSettings, loadLocalSettings, saveLocalSettings } from './userSettings';
import { ensureLevel2, isMfaRefusal, MfaRequiredError, MfaCancelledError, mfaSessionIdentity } from './mfaStep';
import { trustAwareStorage } from './trustStorage';
import { adoptSessionSeal, holdSessionSeal, openSessionWith, sealedName, sealKeyCopy, sessionSealKeyFor } from './sessionSeal';
import { beginLocalDataUse, retainLocalDataLock, waitForLocalDataLock } from './localDataLock';
import { getDeviceId, prefetchRegisterStamp, registerDevice, type RegisterResult } from './devices';
import { clearPanelCache } from './accountPanelCache';
import { removeBiometricCredential, removePinWrappedPhrase } from './biometric';
import { removeMatchingCopies } from './credentialCopies';
import { clearPhoneShareInbox, flushPendingShareInbox, signOutFinishSettled } from './signOutFinish';
import { adoptLiveSignIn, cancelAccountLookups, signOutMarkLeft, signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';
import { clearPinCache } from './pin';
import {
  discardStoredChange, PHRASE_STORAGE_KEY, PUBKEY_OWNER_KEY, clearAccountScopedUiState, clearPriorAccountChoices, hasLocalAccountState,
  readCachedAccountFlags, writeCachedAccountFlags, clearCachedAccountFlags, hasRecentRegistration, markRegistered,
  clearRegistrationMarker, jwtPayloadPubkey, readOwnerMirror, writeOwnerMirror, clearReplacedAccount,
} from './authStorage';
import { dropProThemes, resetAppearance } from './theme';
import { logAuthEvent } from './authDiag';
import { checkEarlySupporter, markFreshProVerdict } from './authProStatus';
import { setSyncPaused } from './syncPause';
import { commitLocalOnlyGraduation, isLocalOnly, isUnsyncedLocalVault } from './localOnly';
import { LOCAL_DATA_LOCK_WAIT_MS, cancelPhoneReminders, dropMeaningIndex, seedOnboardingNotes } from './authLoaders';
import type { AuthMethod, AuthState } from './auth';
import type { HandshakeLocalOnlyOpts, HandshakeOAuthSession, HandshakeSessionState, WithSessionLease } from './authHandshake/types';
import { bindHandshakeKeyEpoch, resolveHandshakeIdentity } from './authHandshake/identityAndEpoch';
import { establishHandshakeSession } from './authHandshake/session';
import { linkHandshakePubkey } from './authHandshake/linkPubkey';

type OAuthSession = HandshakeOAuthSession & {
  finishCustody?: (registered: Extract<AuthState, { status: 'authenticated' }>) => Promise<void>;
};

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
    oauthSession?: OAuthSession,
    freshVault = false,
    captchaToken?: string,
    /** The stamp the caller took before its own first await. A caller with
     *  work of its own ahead of this call passes it, so a sign-out during
     *  that work still stops this authentication going live. */
    startedAt?: SignInStamp & { afterRegistration?: () => Promise<void>; syncOn?: boolean; onProviderProof?: (clear: () => void) => void },
    /** A sign-in the person made on this device by hand: the phrase typed or
     *  scanned, a provider sign-in they started. Only then does a device the
     *  owner removed come back (register-device `reactivate`). */
    byHand?: boolean,
    /** Internal graduation options for moving a local-only vault online. */
    localOnlyOpts?: HandshakeLocalOnlyOpts,
  ) {
    // Every path that opens the vault holds the local data lock first, so the
    // start wipe of another tab never runs under it, and this waits for one
    // that runs (untrustedLeftover.ts). Before the mutex: a wipe that holds
    // the lock long fails this attempt, and a retry is not "in progress".
    await signOutFinishSettled();
    const signal = startedAt?.bootSignal;
    signal?.throwIfAborted();
    const finishUse = beginLocalDataUse();
    let ownsMutex = false;
    let releaseOpener: ((park?: boolean) => void) | undefined;
    let parked = false;
    let finished = false;
    // A timed-out boot may settle after a retry. Release only its own
    // lease and never clear the retry's refs from the late finally.
    const deferAbort = () => signal?.removeEventListener('abort', finish);
    const finish = () => {
      if (finished) return;
      finished = true;
      deferAbort();
      releaseOpener?.(parked);
      if (ownsMutex) {
        ownRefusalHold.current?.();
        ownRefusalHold.current = null;
        authInFlight.current = false;
        authenticatingRef.current = null;
      }
      finishUse();
    };
    // The SDK can persist even during getSession or getUser (automatic refresh).
    // A timeout must not admit cleanup or a retry until that call settles.
    const withSessionLease: WithSessionLease = async (operation) => {
      signal?.throwIfAborted();
      deferAbort();
      try {
        const result = await operation();
        signal?.throwIfAborted();
        return result;
      } finally {
        signal?.addEventListener('abort', finish);
      }
    };
    signal?.addEventListener('abort', finish);
    try {
      if (!(await waitForLocalDataLock(LOCAL_DATA_LOCK_WAIT_MS))) {
        logAuthEvent('auth:local-data-lock-waiting');
        throw new Error(i18n.t('auth:signIn.failedUnexpectedly'));
      }
      signal?.throwIfAborted();
      if (authInFlight.current) return 'skipped' as const;
      authInFlight.current = true;
      ownsMutex = true;
      releaseOpener = holdSessionSeal(phrase, 'open');
      const outcome = await _authenticateWithPhrase(phrase, method, custodial, oauthSession, freshVault, captchaToken, startedAt, byHand, localOnlyOpts, deferAbort, signal ? withSessionLease : undefined);
      signal?.throwIfAborted();
      parked = outcome === 'device_limit_reached';
      retainLocalDataLock();
      setRevalidationExpired(false);
      return outcome;
    } finally {
      finish();
    }
  }

  async function _authenticateWithPhrase(
    phrase: string,
    method: AuthMethod,
    /** Tri-state; see the wrapper above. */
    custodial?: boolean,
    oauthSession?: OAuthSession,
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
    startedAt?: SignInStamp & { afterRegistration?: () => Promise<void>; syncOn?: boolean; onProviderProof?: (clear: () => void) => void },
    /** See the wrapper above. */
    byHand?: boolean,
    /** See the wrapper above. */
    localOnlyOpts?: HandshakeLocalOnlyOpts,
    deferAbort?: () => void,
    withSessionLease: WithSessionLease = (operation) => operation(),
  ) {
    // Taken before the first await, unless the caller took one earlier. A
    // revalidation or a sign-in can still be running when the person signs
    // out, and it must not go live after: the signed-out screen would turn
    // back into the open vault, and the phrase would be writable again
    // (liveSignIn.ts).
    const since = startedAt ?? signInStamp();
    const requireHandover = () => {
      since.bootSignal?.throwIfAborted();
      if ((since.expectedOwner || since.stillCurrent) && signedOutSince(since)) throw new Error(i18n.t('auth:signIn.failedUnexpectedly'));
    };
    requireHandover();
    // A previous sign-out (or stale-tab bailout) may have suspended
    // sync; a new authentication always re-enables it, so a failed
    // sign-out can never leave the next session unable to sync.
    resumeSync();
    authenticatingRef.current = { stamp: since, pubkey: null };
    // The key that seals what this pass writes: this phrase's, or the live
    // sign-in's when this pass is not live yet (sessionSeal.ts).
    const passSealKey = sealKeyCopy();
    const applySyncChoice = () => {
      if (startedAt?.syncOn !== undefined && !signedOutSince(since)) setSyncPaused(!startedAt.syncOn);
    };
    const goLive = async () => {
      requireHandover();
      if (adoptLiveSignIn(phrase, since, pubkey)) {
        // A sign-in that goes live ends a change this tab held open: its
        // wizard may be gone (an idle re-lock), and the record stays for the
        // next start.
        releaseChangeHold();
        return;
      }
      logAuthEvent('auth:signin-overtaken');
      await dropCreatedSession();
      requireHandover();
      sessionRef.current = null;
      // The breadcrumb above carries the reason. This text reaches a sign-in
      // screen only when another tab signs out mid-sign-in.
      throw new Error(i18n.t('auth:signIn.failedUnexpectedly'));
    };
    const seed = phraseToSeed(phrase);
    const {
      signingPrivateKey, encryptionKey, fpPepper, signingPubkey, ownerHint,
      identity, holdOwnRefusals, pubkey, ring,
    } = await resolveHandshakeIdentity({ supabase, seed, oauthSession, freshVault, since, authenticatingRef, ownRefusalHold });
    requireHandover();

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
    let retainedOwner = priorOwner;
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
        retainedOwner = mirror;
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
      requireHandover();
      const localPause = isUnsyncedLocalVault();
      cancelAccountLookups();
      // Stop the desktop local bridge listener first so no request can land
      // against the outgoing account while local state is cleared (5.2).
      void stopBridge();
      // The prior account's reminders on a phone, while the map that names
      // them exists: clearAccountScopedUiState below removes it.
      await cancelPhoneReminders();
      if (!(await clearPhoneShareInbox('device'))) throw new Error('share_inbox_not_cleared');
      await import('./phoneFillCopy').then((m) => m.clearPhoneAutofill({ mode: 'all' })).catch(() => {});
      requireHandover();
      await clearLocalDatabase();
      await import('./collab/collabStore').then((m) => m.clearCollabStore()).catch(() => {});
      await import('./collab/sharedSpacesIndex').then((m) => m.clearSharedSpaceList()).catch(() => {});
      requireHandover();
      clearLocalSettings();
      clearCachedAccountFlags();
      clearReplacedAccount();
      // Drop the settings-panel figures (device list, quota, storage
      // subs) alongside the other account-scoped caches. Keyed by pubkey
      // so a stale entry could not be read by another account anyway,
      // but leaving it would keep a signed-out account's numbers on
      // disk for no reason. See accountPanelCache.ts.
      clearPanelCache();
      // Invariant: the prior account's PIN cache and its biometric and PIN wraps, which hold its
      // master phrase, go with the switch.
      clearPinCache();
      discardStoredChange();
      removeBiometricCredential('account-switch');
      removePinWrappedPhrase();
      await clearAccountScopedUiState();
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
      // The Markdown folder too: the restore runs for whoever is signed in,
      // and would lead the arriving account to the prior one's files
      // (beta.privacynotes.app #214 item 2). The prior account's own storage
      // and its secret go the same way (own-storage.md, PR 4, rule 10).
      const forgetAsked = performance.now();
      await Promise.all([
        import('./autoBackup/runner').then((m) => m.forgetAutoBackup()).catch(() => {}),
        import('./ownStorageNative').then((m) => m.forgetStorage(forgetAsked, priorOwner)).catch(() => {}),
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
      requireHandover();
      try { localStorage.setItem(PUBKEY_OWNER_KEY, pubkey); } catch { /* ignore */ }
      since.ownerWritten?.(pubkey);
      await writeOwnerMirror(pubkey);
      if (localPause && startedAt?.syncOn === undefined && !signedOutSince(since)) setSyncPaused(false);
      // Lift the suspension only now. The generation stays bumped, so
      // the prior account's pass remains stripped while new passes may
      // start.
      resumeSync();
    };

    // A handover has no account-switch confirmation, even with an unreadable marker.
    if (since.expectedOwner && wipePrior) throw new Error(i18n.t('auth:signIn.failedUnexpectedly'));
    requireHandover();
    if (wipePrior) {
      // Invalidate in-flight pushes and cursor writes before the session changes.
      // Until the wipe completes, a new sync could send the prior account's rows
      // under the arriving account. A failed switch must leave sync suspended.
      suspendSync();
      // The registration marker belongs to the prior account's session
      // rather than to its data, so it goes now. Clearing it only forces
      // the full link and register pass below, which is what an arriving
      // account needs anyway.
      clearRegistrationMarker();
      // Drop the cached anon session - it carries the prior user's
      // app_metadata.pubkey claim until link-pubkey overwrites it.
      // Forcing a fresh sign-in below keeps the auth state coherent.
      // Local sign-out also revokes the server session OAuth needs for linking
      // and registration. Background OAuth checks pass no oauthSession, so the
      // method must protect that session too.
      if (!oauthSession && method !== 'oauth') {
        await withSessionLease(() => supabase.auth.signOut({ scope: 'local' })).catch(() => {});
      }
    } else {
      // Same owner: the marker and its mirror are refreshed here, which
      // is what repairs a localStorage eviction before anything reads it.
      requireHandover();
      try { localStorage.setItem(PUBKEY_OWNER_KEY, pubkey); } catch { /* ignore */ }
      since.ownerWritten?.(pubkey);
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
    const sessionState: HandshakeSessionState = {
      mintedThisPass: false,
      authUid: undefined,
      accessToken: undefined,
      // The auth user behind that session as last read. It says whether the
      // link below can attach the phrase credential, which decides how the
      // session continues after the link.
      linkedUser: undefined,
      // Every session this pass creates: a mint, or the password grant after
      // the link. Recorded at creation, never re-read, because a session read
      // back later can be one another tab signed in meanwhile.
      createdSession: null,
      createdToken: null,
    };
    // A session this pass created can land after a sign-out swept the auth
    // keys, and it would stay on disk with this account's claim: it opens
    // no note, but it can still delete or overwrite the account's rows. It
    // is revoked by its own token, so a session another tab installs during
    // that request is never the one that goes, and it is removed here only
    // while it is still the stored one. One this pass merely read was the
    // sign-out's to end.
    const revokeCreatedSession = async () => {
      const { createdSession, createdToken } = sessionState;
      if (!createdSession || !createdToken) return;
      sessionState.createdSession = null;
      await supabase.auth.admin.signOut(createdToken, 'local').catch(() => {});
      if (since.bootSignal?.aborted) return;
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
      if (passKeys.length && !since.bootSignal?.aborted) {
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
      if (since.bootSignal?.aborted) return;
      if (trustAwareStorage.getItem(PHRASE_STORAGE_KEY)) return;
      await revokeCreatedSession();
    };

    requireHandover();
    try {
    const { verifiedSessionKept, remintSession } = await establishHandshakeSession({
      requireHandover, withSessionLease,
      supabase, AUTH_STORAGE_KEY, pubkey, seed, signingPubkey, signingPrivateKey, identity,
      method, oauthSession, freshVault, captchaToken, localOnlyOpts, holdOwnRefusals, sessionState,
    });

    requireHandover();
    const deviceId = getDeviceId(pubkey);

    // Any failure past this point leaves a half-completed handshake:
    // the session may exist but carry no usable pubkey link, and the
    // device may already be registered. If that state survives into a
    // retry, the user ends up "authenticated" with a session RLS
    // rejects - a vault that can never sync until browser data is
    // cleared. Reset the retry-relevant state so the next attempt
    // starts from a clean session and a full link + register pass.
    const failHandshake = async (err: Error): Promise<never> => {
      requireHandover();
      clearRegistrationMarker();
      // Cached and OAuth sessions can retry a transient failure. The claim
      // gate blocks sync until the link is repaired. Revoke a fresh phrase
      // session by its own token so another tab's sign-in survives
      if (!oauthSession && method !== 'oauth' && sessionState.mintedThisPass) {
        await revokeCreatedSession();
        requireHandover();
        sessionRef.current = null;
      }
      throw err;
    };

    await linkHandshakePubkey({
      requireHandover, withSessionLease,
      supabase, pubkey, deviceId, seed, signingPrivateKey, method, oauthSession, freshVault,
      captchaToken, sessionState, holdOwnRefusals, verifiedSessionKept, remintSession, failHandshake,
    });

    requireHandover();
    // Throttled: when this (pubkey, deviceId) registered successfully in
    // the last 24 h AND cached account flags exist, skip the edge
    // function entirely and reuse the cached Pro flags. See
    // DEVICE_REGISTERED_KEY above for why this is safe.
    const throttledFlags = hasRecentRegistration(pubkey, deviceId)
      ? readCachedAccountFlags(pubkey)
      : null;

    // Overlap the stateless register-device stamp request with MFA and
    // key-epoch checks. If MFA upgrades the token, registerDevice ignores
    // this stamp and asks for a fresh one under the upgraded token.
    const prefetchedStamp = !throttledFlags && sessionState.accessToken
      ? prefetchRegisterStamp(supabase, sessionState.accessToken)
      : null;

    // Verify once the session is final: a password grant above creates an
    // AAL1 token. Never route a pending/dismissed challenge through the
    // cleanup in failHandshake.
    try {
      await ensureLevel2(supabase, { withSessionLease, allowLocalUse: vaultOpenRef.current, background: vaultOpenRef.current });
    } catch (err) {
      // A sign-out dismisses the prompt, and the session this pass created
      // before it would otherwise stay behind.
      if (signedOutSince(since)) await dropCreatedSession();
      throw err;
    }
    requireHandover();
    const verifiedSession = (await withSessionLease(() => supabase.auth.getSession())).data.session;
    requireHandover();
    if (!verifiedSession || jwtPayloadPubkey(verifiedSession.access_token) !== pubkey) {
      throw new MfaCancelledError();
    }
    const accessToken = verifiedSession.access_token;
    const authUid = verifiedSession.user.id;
    sessionRef.current = { accessToken, authUid };

    const installLocalKey = async (keySeed: Uint8Array) => {
      if (signedOutSince(since)) throw new MfaCancelledError();
      const localKey = deriveLocalDataKey(keySeed);
      if (identity.epoch === 1) registerLocalDataKey(localKey);
      else if (ring.install) await ring.install(localKey);
      else throw new MfaCancelledError();
      requireHandover();
      if (method === 'oauth' && !wipePrior && identity.epoch > 1) {
        startedAt?.onProviderProof?.(() => discardStoredChange({ account: pubkey, signingPubkey }));
      }
    };
    await bindHandshakeKeyEpoch({
      requireHandover, signal: since.bootSignal,
      supabase, accessToken, authUid, pubkey, signingPrivateKey, encryptionKey, ring,
      identity, wipePrior, ownerHint, ownRefusalHold, failHandshake,
    });

    requireHandover();
    // Register this device. For free-tier users past the 2-device limit
    // this comes back with the current device list so we can park in
    // the `device_limit_reached` state and let the user choose.
    let isPro: boolean;
    let earlySup: boolean;
    let revoked = false;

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
          prefetchedStamp,
        });
      } catch (err) {
        if (isMfaRefusal(err) || (err as Error).message === 'register-device failed: mfa_required') throw new MfaRequiredError();
        return failHandshake(new Error(
          `Device registration failed: ${(err as Error).message}`,
        ));
      }

      requireHandover();
      if (registerResult.status === 'limit_reached') {
        seed.fill(0);
        parkedByHand.current = byHand === true;
        await goLive();
        requireHandover();
        // The prior account's data stays until this device registers, which
        // from here happens only in doRetryRegistrationFromLimit.
        pendingSwitchWipe.current = wipePrior ? { pubkey, priorOwner, wipe: wipePriorLocalData } : null;
        pendingGraduation.current = localOnlyOpts?.commitGraduation
          ? { pubkey, enableSync: localOnlyOpts.commitGraduation.enableSync, createdToken: sessionState.createdToken }
          : null;
        void import('./mobileWidgets')
          .then((m) => m.clearBlockedMobileSurfaces())
          .catch(() => {});
        setAuth({
          status: 'device_limit_reached',
          priorOwner: wipePrior ? retainedOwner : null,
          afterRegistration: async () => {
            if (signedOutSince(since)) throw new MfaCancelledError();
            const retrySeed = phraseToSeed(phrase);
            try { await installLocalKey(retrySeed); }
            finally { retrySeed.fill(0); }
            applySyncChoice();
            await startedAt?.afterRegistration?.();
          },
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
        return 'device_limit_reached' as const;
      }

      // Registration succeeding does NOT prove this session can pass
      // RLS: register-device authenticates via its own ed25519
      // challenge, not the JWT pubkey claim. Assert the live session
      // actually carries the claim before declaring the vault healthy -
      // a mismatch here is exactly the "registered but every write
      // 401s" state a half-linked retry used to produce.
      const live = await withSessionLease(() => supabase.auth.getSession());
      requireHandover();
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
        revoked = true;
        revokedAtRegister.current = pubkey;
      } else {
        markRegistered(pubkey, deviceId);
        markFreshProVerdict(pubkey);
        isPro = registerResult.isPro;
        // A fresh server answer, never the cached flags: a refunded account
        // loses the Pro theme it had picked.
        if (!isPro) dropProThemes();
        earlySup = isPro ? await checkEarlySupporter(supabase, pubkey) : false;
      }
    }

    requireHandover();
    // The arriving account is proved, so this is where the prior one's
    // data goes. It runs before the fresh-vault seed below, which the
    // wipe would otherwise take with it.
    // Once the local switch starts, keep the lock and mutex through its
    // final owner write. A retry cannot use a half-cleared database.
    if (wipePrior) deferAbort?.();
    if (wipePrior) await wipePriorLocalData();
    else if (!(await flushPendingShareInbox())) {
      return failHandshake(new Error('share_inbox_not_cleared'));
    }
    // The device keeps what the server said about this phrase, sealed under
    // the phrase's own local key, so its next boot knows the account without
    // asking. bind-session above verified this phrase's signature under the
    // account's current key.
    requireHandover();
    if (!signedOutSince(since)) await installLocalKey(seed);
    if (identity.source === 'server') await writeIdentityBinding(seed, identity);

    // Only a newly generated vault can safely seed before the first read.
    // NotesView waits for a pull on imported phrases and retries failed seeds.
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
    requireHandover();
    // Atomically clear localOnly (and neverSynced + syncPaused when turning
    // sync on) before publishing the registered AuthState, while still inside
    // withBackendNetworkAllowed so React effects firing on the state change
    // see the settled flags.
    pendingGraduation.current = null;
    if (localOnlyOpts?.commitGraduation) {
      await commitLocalOnlyGraduation(localOnlyOpts.commitGraduation.enableSync);
      if (localOnlyOpts.commitGraduation.enableSync) setSyncPaused(false);
    } else if (isLocalOnly()) {
      await commitLocalOnlyGraduation(true);
    }
    requireHandover();
    applySyncChoice();
    // Refresh the fast-boot cache so the next reload can render
    // immediately with up-to-date flags.
    writeCachedAccountFlags({
      pubkey,
      isPro,
      isEarlySupporter: earlySup,
      isCustodial: resolvedCustodial,
    });
    if (!revoked) adoptSessionSeal(phrase);
    const registered: AuthState = {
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
    };
    // Keep the mutex until the choice can publish the vault with its recovery
    // path ready. Revocation still goes straight to the removal effect.
    if (!revoked && oauthSession?.finishCustody) await oauthSession.finishCustody(registered);
    else setAuth(registered);
    return revoked ? 'revoked' as const : 'authenticated' as const;
    } catch (err) {
      // Only this attempt's session can be retired after another owner took over.
      if ((since.expectedOwner || since.stillCurrent) && signedOutSince(since)) await dropCreatedSession();
      throw err;
    }
  }

  return { authenticateWithPhrase };
}
