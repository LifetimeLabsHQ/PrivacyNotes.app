// The phrase change on this device, in the auth provider: sending a prepared change, moving
// this device to the new phrase, and finishing a change that stopped halfway.
// The functions are the provider's own. AuthProvider (auth.tsx) calls buildPhraseChange on every
// render, so each function closes over that render. The hold and the stage are the provider's refs.
// Imported only by auth.tsx and the modules split out of it.
import type { SupabaseClient } from '@notes/shared';
import { forgetResolveAnswers } from './identity';
import { holdPhraseReplacedReports, reportPhraseReplaced } from './phraseReplaced';
import { currentKeyEpoch } from './keyRing';
import type { ChangeActor, ChangeState, KeepList, PreparedChange } from './phraseChange';
import { suspendSync, resumeSync } from './sync';
import { isDemoMode } from './demo';
import { isTrustedDevice } from './trustStorage';
import { announceSignOut, endLiveSignIn, signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';
import {
  PUBKEY_OWNER_KEY,
  jwtPayloadPubkey,
  jwtPayloadSessionId,
  hasPendingPhraseChange,
  ownsLocalData,
  removePendingPhraseChange,
} from './authStorage';
import { logAuthEvent } from './authDiag';
import { queueReplacedSettingsObject } from './authOwnStorage';
import { phraseChangeModule } from './authLoaders';
import type { buildPhraseSignIn } from './authPhraseSignIn';
import type { AuthState, PhraseChangeOutcome } from './auth';

export type ChangeStage = 'unknown' | 'doors' | 'sign_in' | { detached: boolean } | null;

/** The phrase change's calls for this render of the provider. */
export function buildPhraseChange(deps: {
  authStateRef: { current: AuthState };
  changeHoldRef: { current: (() => void) | null };
  changeStageRef: { current: ChangeStage };
  cancelRemintRetry: () => void;
  releaseChangeHold: () => void;
  signInWithPhrase: ReturnType<typeof buildPhraseSignIn>['signInWithPhrase'];
  supabase: SupabaseClient;
}) {
  const {
    authStateRef,
    changeHoldRef,
    changeStageRef,
    cancelRemintRetry,
    releaseChangeHold,
    signInWithPhrase,
    supabase,
  } = deps;

  async function phraseChangeActor(): Promise<ChangeActor | null> {
    const open = authStateRef.current;
    if (open.status !== 'authenticated' || isDemoMode()) return null;
    const { data } = await supabase.auth.getSession();
    const session = data.session;
    if (!session || jwtPayloadPubkey(session.access_token) !== open.pubkey) return null;
    const sessionId = jwtPayloadSessionId(session.access_token);
    if (!sessionId) return null;
    return {
      supabase,
      accessToken: session.access_token,
      authUid: session.user.id,
      sessionId,
      accountId: open.pubkey,
      epoch: currentKeyEpoch(),
      phrase: open.phrase,
      signingPrivateKey: open.signingPrivateKey,
      encryptionKey: open.encryptionKey,
    };
  }

  const overtaken = { ok: false, reason: 'refused', code: 'account_auth_required' } as const;

  function stillOpen(account: string): boolean {
    const open = authStateRef.current;
    return open.status === 'authenticated' && open.pubkey === account;
  }

  function changeIsCurrent(prepared: PreparedChange, since: SignInStamp): boolean {
    return !signedOutSince(since) && stillOpen(prepared.accountId) && ownsLocalData(prepared.accountId);
  }

  async function changePhrase(prepared: PreparedChange, keep: KeepList, state: ChangeState): Promise<PhraseChangeOutcome> {
    if (changeStageRef.current !== null || hasPendingPhraseChange()) return { ok: false, reason: 'refused', code: 'phrase_change_in_progress' };
    return runChange(prepared, { keep, state });
  }

  async function continuePhraseChange(prepared: PreparedChange): Promise<PhraseChangeOutcome> {
    if (typeof changeStageRef.current !== 'string') return { ok: false, reason: 'refused', code: 'phrase_change_not_sent' };
    return runChange(prepared);
  }

  async function runChange(prepared: PreparedChange, first?: { keep: KeepList; state: ChangeState }): Promise<PhraseChangeOutcome> {
    const startedAt = signInStamp();
    const previous = changeStageRef.current;
    const attempt = { detached: false };
    changeStageRef.current = attempt;
    let landed = previous === 'sign_in' || previous === 'doors';
    let retrySignIn = previous === 'sign_in';
    let pending: 'unknown' | 'doors' | 'sign_in' | null = null;
    try {
      const pc = await phraseChangeModule();
      const current = () => changeStageRef.current === attempt && changeIsCurrent(prepared, startedAt);
      if (!current()) return overtaken;
      let epoch = prepared.toEpoch;
      if (!landed) {
        const actor = first && await phraseChangeActor();
        if (!current() || (first && (!actor || actor.accountId !== prepared.accountId || attempt.detached))) return overtaken;
        if (actor) {
          if (hasPendingPhraseChange()) return { ok: false, reason: 'refused', code: 'phrase_change_in_progress' };
          releaseChangeHold();
          changeStageRef.current = attempt;
          changeHoldRef.current = holdPhraseReplacedReports();
          suspendSync();
          cancelRemintRetry();
        }
        let sent: Awaited<ReturnType<typeof pc.sendChange>>;
        try {
          const open = () => stillOpen(prepared.accountId);
          sent = first && actor
            ? await pc.sendChange(actor, prepared, first.keep, first.state, undefined, startedAt, open)
            : await pc.confirmPendingChange(supabase, prepared, startedAt, open);
        } catch (err) {
          if (!current()) return overtaken;
          releaseChangeHold();
          resumeSync();
          return { ok: false, reason: 'refused', code: err instanceof pc.PhraseChangeError ? err.code : 'phrase_change_unavailable_now' };
        }
        if (!current()) return overtaken;
        if (sent.status === 'unknown') {
          pending = 'unknown';
          return { ok: false, reason: 'unknown' };
        }
        landed = true;
        epoch = sent.epoch;
      }
      let signInAt = startedAt;
      if (!retrySignIn) {
        const committed = await finishChangeHere(prepared, startedAt, pc);
        if (!committed) {
          pending = 'doors';
          return { ok: false, reason: 'sign_in', error: '' };
        }
        if ('ok' in committed) return committed;
        signInAt = committed;
        retrySignIn = true;
      }
      const result = await signInAfterChange(prepared, epoch, signInAt, pc);
      if (!result.ok && result.reason === 'sign_in') pending = 'sign_in';
      return result;
    } catch {
      if (changeStageRef.current !== attempt || !stillOpen(prepared.accountId) || !ownsLocalData(prepared.accountId)) return overtaken;
      if (landed) {
        pending = retrySignIn ? 'sign_in' : 'doors';
        return { ok: false, reason: 'sign_in', error: '' };
      }
      if (!first) { pending = 'unknown'; return { ok: false, reason: 'unknown' }; }
      return overtaken;
    } finally {
      if (changeStageRef.current === attempt) {
        if (pending === null) releaseChangeHold();
        else {
          changeStageRef.current = pending;
          if (attempt.detached) leavePhraseChange();
        }
      }
    }
  }

  /**
   * The change landed (6.6), in order: the old phrase stops being the live
   * sign-in so no running pass writes it back, the new doors land under a
   * later stamp, older tabs hear the sign-out notice, and the new phrase signs
   * in after it. The handover record goes once it is live.
   */
  async function finishChangeHere(
    prepared: PreparedChange, startedAt: SignInStamp, pc: Awaited<ReturnType<typeof phraseChangeModule>>,
  ): Promise<SignInStamp | typeof overtaken | null> {
    if (!changeIsCurrent(prepared, startedAt)) return overtaken;
    if (!pc.ownsHandover(prepared.accountId, prepared.newSigningPubkey)) return null;
    endLiveSignIn();
    const doorsAt = signInStamp();
    if (doorsAt.announced !== startedAt.announced) return overtaken;
    // A failed local write cannot undo a confirmed rotation. Retry the doors before sign-in.
    if (!pc.commitLocalDoors(prepared, doorsAt, prepared.newSigningPubkey)) {
      return changeIsCurrent(prepared, doorsAt) ? null : overtaken;
    }
    // The binding record, before the sign-in that would write it: a sign-in
    // that fails here still leaves an armed lock that knows the new phrase.
    await pc.bindNewPhrase(prepared.newPhrase, { accountId: prepared.accountId, signingPubkey: prepared.newSigningPubkey, epoch: prepared.toEpoch });
    if (!changeIsCurrent(prepared, doorsAt) || !pc.ownsHandover(prepared.accountId, prepared.newSigningPubkey)) return overtaken;
    announceSignOut();
    const announcedAt = signInStamp();
    forgetResolveAnswers();
    // The session the change revoked is not reused for the new phrase.
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      /* the password grant below replaces it */
    }
    return announcedAt;
  }

  async function signInAfterChange(
    prepared: PreparedChange, epoch: number, startedAt: SignInStamp, pc: Awaited<ReturnType<typeof phraseChangeModule>>,
  ): Promise<PhraseChangeOutcome> {
    const current = () => {
      const state = authStateRef.current;
      return (state.status === 'authenticated' || state.status === 'device_limit_reached')
        && state.pubkey === prepared.accountId && !signedOutSince(startedAt) && ownsLocalData(prepared.accountId)
        && pc.ownsHandover(prepared.accountId, prepared.newSigningPubkey);
    };
    if (!stillOpen(prepared.accountId) || !current()) return overtaken;
    const finish = async () => {
      if (!current()) return;
      await queueReplacedSettingsObject(supabase, prepared.accountId, prepared.settingsObject?.observedNonce);
      if (current()) removePendingPhraseChange();
    };
    const result = await signInWithPhrase(prepared.newPhrase, isTrustedDevice(), false, undefined, true, {
      ...startedAt, expectedOwner: prepared.accountId, stillCurrent: current, afterLimit: finish,
    });
    if (!current()) return overtaken;
    if (!result.ok) return { ok: false, reason: 'sign_in', error: result.error };
    if (!result.parked) await finish();
    releaseChangeHold();
    logAuthEvent('auth:phrase-changed', { epoch });
    return { ok: true, epoch };
  }

  /** The wizard left while its change waited. At `doors` or `sign_in` the change landed:
   * the replaced screen (or the PIN) finishes it from the handover record, and
   * sync stays stopped so the old phrase cannot write. At `unknown` sync
   * resumes: a change that landed meets the tab at its next request. The
   * handover record stays for the boot to settle. */
  function leavePhraseChange(): void {
    const stage = changeStageRef.current;
    if (stage === null) return;
    if (typeof stage === 'object') { stage.detached = true; return; }
    releaseChangeHold();
    if (stage !== 'unknown') reportPhraseReplaced('sign-in');
    else resumeSync();
  }

  async function finishPhraseChangeWithPin(pin: string) {
    const startedAt = signInStamp();
    const open = authStateRef.current;
    let initialOwner: string | null = 'pubkey' in open ? open.pubkey : null;
    try { initialOwner ??= localStorage.getItem(PUBKEY_OWNER_KEY); } catch { /* the open account still guards the change */ }
    let pendingAccount: string | undefined;
    const current = () => !signedOutSince(startedAt) && authStateRef.current === open
      && (initialOwner === null || ownsLocalData(initialOwner))
      && (pendingAccount === undefined || ownsLocalData(pendingAccount));
    if (!hasPendingPhraseChange()) return null;
    let phrase: string | null = null;
    try {
      const pc = await phraseChangeModule();
      if (!current()) return null;
      phrase = await pc.finishPendingPhraseChange(supabase, {
        pin, startedAt,
        stillCurrent: (account) => {
          pendingAccount = account;
          return current() && (!('pubkey' in open) || open.pubkey === account);
        },
      });
      if (!current()) return null;
    } catch {
      return null;
    }
    // Older tabs still hold the replaced phrase; the unlock's sign-in takes
    // its stamp after this notice (6.6).
    if (!phrase || !pendingAccount) return null;
    const expectedOwner = pendingAccount;
    announceSignOut();
    return { phrase, startedAt: { ...signInStamp(), expectedOwner, stillCurrent: () => ownsLocalData(expectedOwner) } };
  }

  return { phraseChangeActor, changePhrase, continuePhraseChange, leavePhraseChange, finishPhraseChangeWithPin };
}
