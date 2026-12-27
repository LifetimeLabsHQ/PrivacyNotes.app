// A phrase the account replaced, in the auth provider: entering the `phrase_replaced` state
// (nothing is wiped) and leaving it with the new phrase or a provider sign-in.
// The functions are the provider's own. AuthProvider (auth.tsx) calls the two builders on every
// render, so each function closes over that render. No state and no hook is created here.
// Imported only by auth.tsx and the modules split out of it.
import type { Dispatch, SetStateAction } from 'react';
import {
  phraseToSeed,
  deriveSigningKey,
  deriveEncryptionKey,
  deriveLocalDataKey,
  bytesToHex,
  isValidPhrase,
  type SupabaseClient,
} from '@notes/shared';
import { retainLocalDataLock } from './localDataLock';
import { registerLocalDataKey } from './localKey';
import {
  forgetResolveAnswers,
  ownIdentity,
  phraseWasReplaced,
  readIdentityBinding,
  resolveSigningKey,
} from './identity';
import type { PhraseReplacedSource } from './phraseReplaced';
import i18n from './i18n';
import { clearPinUnlock } from './pin';
import { suspendSync } from './sync';
import { dismissMfaPrompt } from './mfaStep';
import { trustAwareStorage } from './trustStorage';
import { removeBiometricCredential, removePinWrappedPhrase } from './biometric';
import { announceSignOut, endLiveSignIn, signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';
import {
  PHRASE_STORAGE_KEY,
  PUBKEY_OWNER_KEY,
  currentOwner,
  ownsLocalData,
  switchWouldWipe,
  readCachedAccountFlags,
  readOwnerMirror,
  markReplacedAccount,
  PHRASE_CHANGE_KEY,
  removePendingPhraseChange,
} from './authStorage';
import { logAuthEvent } from './authDiag';
import type { useOAuthFlows } from './authOAuth';
import { isRefusedPhrase } from './refusedPhrases';
import { takeCachedKeyRing, phraseChangeModule } from './authLoaders';
import type { buildPhraseSignIn } from './authPhraseSignIn';
import type { AuthMethod, AuthState, OAuthProvider } from './auth';

/** Entering the state: `enterPhraseReplacedFor`, `phraseReplacedBehindVault` and `onReplacedReport` for this render. */
export function buildReplacedState(deps: {
  authStateRef: { current: AuthState };
  replacedStampRef: { current: SignInStamp | null };
  setAuth: Dispatch<SetStateAction<AuthState>>;
  setRevalidationExpired: Dispatch<SetStateAction<boolean>>;
  cancelRemintRetry: () => void;
}) {
  const {
    authStateRef,
    replacedStampRef,
    setAuth,
    setRevalidationExpired,
    cancelRemintRetry,
  } = deps;

  // ── A phrase the account replaced (phrase change, section 7) ──────
  //
  // Sync, the heartbeat and the settings pass report it (phraseReplaced.ts),
  // and so does `resolve` at sign-in (PhraseReplacedError). The vault gives
  // way to the screen that asks for the new phrase; nothing is wiped.
  type ReplacedState = Extract<AuthState, { status: 'phrase_replaced' }>;

  /** The state of an open vault whose phrase was replaced: its own keys
   *  stay registered, so its notes still read and export. */
  function replacedStateOf(open: Extract<AuthState, { status: 'authenticated' }>): ReplacedState {
    return { status: 'phrase_replaced', method: open.method, phrase: open.phrase, pubkey: open.pubkey, encryptionKey: open.encryptionKey, isCustodial: open.isCustodial };
  }

  /**
   * A replaced phrase met at sign-in, from this device's own data. The notes
   * are this phrase's only when the owner marker (or its mirror) names the
   * phrase's account. Registers nothing: the caller does, once it knows no
   * sign-out began meanwhile.
   */
  async function replacedStateFor(phrase: string, method: AuthMethod): Promise<{ state: ReplacedState; localKey: Uint8Array | null; epoch: number }> {
    const none = { state: { status: 'phrase_replaced', method, phrase, pubkey: null, encryptionKey: null, isCustodial: false } as ReplacedState, localKey: null, epoch: 1 };
    try {
      const seed = phraseToSeed(phrase);
      const { publicKey } = await deriveSigningKey(seed);
      const signingPubkey = bytesToHex(publicKey);
      const identity = (await readIdentityBinding(seed, signingPubkey)) ?? ownIdentity(signingPubkey);
      const accountId = identity.accountId;
      let owner: string | null = null;
      try { owner = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { /* unread: the mirror answers */ }
      if (owner === null) owner = await readOwnerMirror();
      if (owner !== accountId) return none;
      return {
        epoch: identity.epoch,
        state: {
          status: 'phrase_replaced',
          method,
          phrase,
          pubkey: accountId,
          encryptionKey: deriveEncryptionKey(seed),
          isCustodial: readCachedAccountFlags(accountId)?.isCustodial === true,
        },
        localKey: deriveLocalDataKey(seed),
      };
    } catch {
      return none;
    }
  }

  function enterPhraseReplaced(next: ReplacedState, source: string): void {
    logAuthEvent('auth:phrase-replaced', { source, held: next.pubkey !== null });
    // Nothing more goes out under the replaced phrase: sync stops, a pending
    // re-mint stands down, and the phrase stops being the live sign-in, so
    // work that began before this cannot write it back (liveSignIn.ts).
    clearPinUnlock();
    suspendSync();
    cancelRemintRetry();
    dismissMfaPrompt();
    setRevalidationExpired(false);
    endLiveSignIn();
    replacedStampRef.current = signInStamp();
    if (next.pubkey !== null) {
      markReplacedAccount(next.pubkey);
      void import('./phoneFillCopy')
        .then((m) => m.suspendPhoneAutofillForPhraseChange(next.pubkey!))
        .catch(() => {});
    }
    void import('./mobileWidgets')
      .then((m) => m.clearBlockedMobileSurfaces())
      .catch(() => {});
    retainLocalDataLock();
    setAuth(next);
  }

  /**
   * A tab already on the screen for this device's notes keeps that state, and
   * a sign-out during the derivation keeps the signed-out screen with no key
   * registered. Answers whether the state was entered or kept.
   */
  async function enterPhraseReplacedFor(phrase: string, method: AuthMethod, since: SignInStamp): Promise<boolean> {
    const held = authStateRef.current;
    if (held.status === 'phrase_replaced' && held.pubkey !== null) return true;
    const { state, localKey, epoch } = await replacedStateFor(phrase, method);
    if (signedOutSince(since)) return false;
    if (localKey) {
      // A phrase of a later epoch opens the earlier rows through the ring this
      // device keeps, when it keeps one; without it the rows of the phrase's
      // own epoch still open, and the screen writes nothing.
      const ringOpened = epoch >= 2 && state.pubkey !== null && state.encryptionKey !== null &&
        (await takeCachedKeyRing({ account: state.pubkey, epoch, syncKey: state.encryptionKey, localKey }));
      if (signedOutSince(since)) return false;
      if (!ringOpened) registerLocalDataKey(localKey);
    }
    enterPhraseReplaced(state, 'sign-in');
    return true;
  }

  /** A replaced phrase met by a background sign-in of the vault that is open:
   *  only while it is still that phrase's vault. */
  function phraseReplacedBehindVault(phrase: string, source: string): void {
    const open = authStateRef.current;
    if (open.status === 'authenticated' && open.phrase === phrase) enterPhraseReplaced(replacedStateOf(open), source);
  }

  /** Every report but the settings pass's is a server answer (a refused write,
   * the heartbeat, resolve). That one rests on `key_epoch`, a client-written
   * label a session without the phrase could raise (before migration 0127) to
   * end every sign-in, so it counts only once resolve says the phrase is retired;
   * meanwhile the pass stops before any write (userSettings.ts rowEpochUnknown). */
  function onReplacedReport(source: PhraseReplacedSource): void {
    const open = authStateRef.current;
    if (open.status !== 'authenticated') return;
    if (source !== 'settings') {
      enterPhraseReplaced(replacedStateOf(open), source);
      return;
    }
    void phraseWasReplaced(open.phrase).then((replaced) => {
      if (replaced) phraseReplacedBehindVault(open.phrase, source);
    });
  }

  return { enterPhraseReplacedFor, phraseReplacedBehindVault, onReplacedReport };
}

/** Leaving the state: `adoptNewPhrase` and `adoptWithProvider` for this render. */
export function buildPhraseAdoption(deps: {
  auth: AuthState;
  replacedStampRef: { current: SignInStamp | null };
  signInWithPhrase: ReturnType<typeof buildPhraseSignIn>['signInWithPhrase'];
  signInWithOAuth: ReturnType<typeof useOAuthFlows>['signInWithOAuth'];
  supabase: SupabaseClient;
}) {
  const {
    auth,
    replacedStampRef,
    signInWithPhrase,
    signInWithOAuth,
    supabase,
  } = deps;

  /**
   * Older tabs of this browser still hold the replaced phrase: the sign-out
   * notice ends them, and the sign-in that follows takes its stamp after the
   * notice, because the notice moves this tab's own stamp too (liveSignIn.ts).
   */
  function endOlderTabs(): void {
    endLiveSignIn();
    announceSignOut();
    // This tab's own notice: it still holds the account, so a failed
    // adoption can be tried again.
    replacedStampRef.current = signInStamp();
  }

  /**
   * Whether this tab still acts for the replaced phrase's account: the shared
   * storage is that account's, and no other tab signed out or adopted the new
   * phrase since this tab met the change. A stale tab must not sign another
   * account's tabs out or remove its doors.
   */
  function holdsReplacedAccount(): boolean {
    return auth.status === 'phrase_replaced' && auth.pubkey !== null && ownsLocalData(auth.pubkey) &&
      replacedStampRef.current !== null && !signedOutSince(replacedStampRef.current);
  }

  async function adoptNewPhrase(phrase: string, trust: boolean, opts?: { switchConfirmed?: () => boolean }) {
    if (auth.status !== 'phrase_replaced') return { ok: false as const, reason: 'failed' as const };
    // With this account's notes here, only while the storage is still its.
    if (opts?.switchConfirmed && !opts.switchConfirmed()) return { ok: false as const, reason: 'failed' as const };
    const owner = currentOwner();
    const record = trustAwareStorage.getItem(PHRASE_CHANGE_KEY);
    const holds = holdsReplacedAccount();
    const startedAt = signInStamp();
    const current = () => currentOwner() === owner && (holds ? holdsReplacedAccount() : !signedOutSince(startedAt));
    if (auth.pubkey !== null && !holds) return { ok: false as const, reason: 'failed' as const };
    const trimmed = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!isValidPhrase(trimmed)) return { ok: false as const, reason: 'invalid' as const };
    if (await isRefusedPhrase(trimmed)) return { ok: false as const, reason: 'invalid' as const, error: i18n.t('auth:signIn.publicPhrase') };
    // A fresh answer: the phrase must be the account's current one, and the
    // answers of a minute ago can predate the change. No answer is a retry,
    // never the switch question, which would then speak on no evidence.
    forgetResolveAnswers();
    let answer: Awaited<ReturnType<typeof resolveSigningKey>> = null;
    try {
      const { privateKey, publicKey } = await deriveSigningKey(phraseToSeed(trimmed));
      answer = await resolveSigningKey(supabase, bytesToHex(publicKey), privateKey);
    } catch {
      answer = null;
    }
    if (answer === null || !current()) return { ok: false as const, reason: 'failed' as const };
    if (answer.status === 'retired' || answer.status === 'deleted') return { ok: false as const, reason: 'replaced' as const };
    // A phrase of another account, or a new one, takes this device's data
    // away: today's account-switch question comes first, with today's words.
    const askSwitch = !opts?.switchConfirmed && await switchWouldWipe(trimmed);
    // Older tabs end only for this account's own storage.
    if (!current()) return { ok: false as const, reason: 'failed' as const };
    if (askSwitch) return { ok: false as const, reason: 'switch' as const, confirmSwitch: current };
    if (holds) endOlderTabs();
    const expectedOwner = auth.pubkey;
    let marker = owner;
    const handover = holds && expectedOwner && !opts?.switchConfirmed
      ? { ...signInStamp(), expectedOwner, stillCurrent: () => ownsLocalData(expectedOwner) }
      : {
          ...signInStamp(), stillCurrent: () => currentOwner() === marker,
          ownerWritten: (account: string) => { marker = account; },
        };
    const sameRecord = () => record !== null && current() && !signedOutSince(handover)
      && trustAwareStorage.getItem(PHRASE_CHANGE_KEY) === record;
    const finish = async () => {
      if (!sameRecord()) return;
      try {
        const pc = await phraseChangeModule();
        if (sameRecord()) pc.discardPendingPhraseChange();
      } catch {
        if (sameRecord()) removePendingPhraseChange();
      }
    };
    const result = await signInWithPhrase(trimmed, trust, false, undefined, true, { ...handover, afterLimit: finish });
    if (signedOutSince(handover)) return { ok: false as const, reason: 'failed' as const };
    if (result.ok) {
      if (!result.parked) await finish();
      return { ok: true as const };
    }
    return { ok: false as const, reason: result.phraseReplaced ? ('replaced' as const) : ('failed' as const), error: result.error };
  }

  async function adoptWithProvider(provider: OAuthProvider) {
    if (!holdsReplacedAccount()) return { ok: false as const, error: i18n.t('auth:signIn.failedUnexpectedly') };
    endOlderTabs();
    // The replaced phrase's doors open nothing the account takes, and a
    // phrase at rest is what the boot reads before a provider's return (the
    // mount order, refactor-auth.md), so they go before the redirect. The
    // notes, the settings and the owner marker stay: the provider brings the
    // new phrase from custody, and the first settings pass brings the PIN wrap.
    trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
    removeBiometricCredential('phrase-adopted');
    removePinWrappedPhrase();
    return signInWithOAuth(provider);
  }

  return { adoptNewPhrase, adoptWithProvider };
}
