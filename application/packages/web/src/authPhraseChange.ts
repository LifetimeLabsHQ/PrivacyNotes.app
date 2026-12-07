// The phrase change on this device, in the auth provider: sending a prepared change, moving
// this device to the new phrase, and finishing a change that stopped halfway.
// The functions are the provider's own. AuthProvider (auth.tsx) calls buildPhraseChange on every
// render, so each function closes over that render. The hold and the stage are the provider's refs.
// Imported only by auth.tsx and the modules split out of it (tests/authModules.test.ts).
// Seams and traps: docs/internal/refactor-auth.md
import type { SupabaseClient } from '@notes/shared';
import { forgetResolveAnswers } from './identity';
import { holdPhraseReplacedReports, reportPhraseReplaced } from './phraseReplaced';
import { currentKeyEpoch } from './keyRing';
import type { ChangeActor, ChangeState, KeepList, PreparedChange } from './phraseChange';
import { suspendSync, resumeSync } from './sync';
import { isDemoMode } from './demo';
import { isTrustedDevice } from './trustStorage';
import { announceSignOut, endLiveSignIn, signInStamp } from './liveSignIn';
import {
  jwtPayloadPubkey,
  jwtPayloadSessionId,
  hasPendingPhraseChange,
  removePendingPhraseChange,
} from './authStorage';
import { logAuthEvent } from './authDiag';
import { queueReplacedSettingsObject } from './authOwnStorage';
import { phraseChangeModule } from './authLoaders';
import type { buildPhraseSignIn } from './authPhraseSignIn';
import type { AuthState, PhraseChangeOutcome } from './auth';

/** The phrase change's calls for this render of the provider. */
export function buildPhraseChange(deps: {
  authStateRef: { current: AuthState };
  changeHoldRef: { current: (() => void) | null };
  changeStageRef: { current: 'unknown' | 'sign_in' | null };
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

  async function changePhrase(prepared: PreparedChange, keep: KeepList, state: ChangeState): Promise<PhraseChangeOutcome> {
    const pc = await phraseChangeModule();
    // A handover record left by a change the wizard gave up on: the boot or
    // the replaced screen settles that one first.
    if (changeStageRef.current !== null || hasPendingPhraseChange()) return { ok: false, reason: 'refused', code: 'phrase_change_in_progress' };
    const actor = await phraseChangeActor();
    if (!actor || actor.accountId !== prepared.accountId) return { ok: false, reason: 'refused', code: 'account_auth_required' };
    // Nothing more goes out under the replaced phrase from this tab, and the
    // server's answers to this tab's own change are not news of another's.
    releaseChangeHold();
    changeHoldRef.current = holdPhraseReplacedReports();
    suspendSync();
    cancelRemintRetry();
    let sent: Awaited<ReturnType<typeof pc.sendChange>>;
    try {
      sent = await pc.sendChange(actor, prepared, keep, state);
    } catch (err) {
      releaseChangeHold();
      resumeSync();
      return { ok: false, reason: 'refused', code: err instanceof pc.PhraseChangeError ? err.code : 'phrase_change_unavailable_now' };
    }
    if (sent.status === 'unknown') {
      changeStageRef.current = 'unknown';
      return { ok: false, reason: 'unknown' };
    }
    return finishChangeHere(prepared, sent.epoch);
  }

  /**
   * The change landed: the sequence of 6.6. The replaced phrase stops being
   * the live sign-in (a pass still running cannot write it back), the doors
   * of the new phrase land under a stamp taken after that, older tabs hear
   * the sign-out notice and leave, and the new phrase signs in with a stamp
   * taken after the notice. The handover record goes once it is live.
   */
  async function finishChangeHere(prepared: PreparedChange, epoch: number): Promise<PhraseChangeOutcome> {
    const pc = await phraseChangeModule();
    endLiveSignIn();
    pc.commitLocalDoors(prepared, signInStamp(), prepared.newSigningPubkey);
    // The binding record, before the sign-in that would write it: a sign-in
    // that fails here still leaves an armed lock that knows the new phrase.
    await pc.bindNewPhrase(prepared.newPhrase, { accountId: prepared.accountId, signingPubkey: prepared.newSigningPubkey, epoch: prepared.toEpoch });
    announceSignOut();
    forgetResolveAnswers();
    // The session the change revoked is not reused for the new phrase.
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      /* the password grant below replaces it */
    }
    return signInAfterChange(prepared, epoch);
  }

  async function signInAfterChange(prepared: PreparedChange, epoch: number): Promise<PhraseChangeOutcome> {
    const result = await signInWithPhrase(prepared.newPhrase, isTrustedDevice());
    if (!result.ok) {
      changeStageRef.current = 'sign_in';
      return { ok: false, reason: 'sign_in', error: result.error };
    }
    await queueReplacedSettingsObject(supabase, prepared.accountId, prepared.settingsObject?.observedNonce);
    removePendingPhraseChange();
    releaseChangeHold();
    logAuthEvent('auth:phrase-changed', { epoch });
    return { ok: true, epoch };
  }

  /**
   * The wizard left while its change waited (review of v0.763.2, finding 12).
   * At `sign_in` the change landed: the hold goes and the tab reports its
   * phrase replaced, so the replaced screen finishes the change from the
   * handover record (or the PIN does, under an armed lock). Sync stays
   * stopped, as the replaced phrase must not write. At `unknown` the answer
   * was lost: the hold goes and sync resumes, so a change that landed meets
   * the tab at its next request or heartbeat, and one that did not leaves the
   * tab as it was. The handover record stays for the boot to settle.
   */
  function leavePhraseChange(): void {
    const stage = changeStageRef.current;
    if (stage === null) return;
    releaseChangeHold();
    if (stage === 'sign_in') reportPhraseReplaced('sign-in');
    else resumeSync();
  }

  async function finishPhraseChangeWithPin(pin: string): Promise<string | null> {
    if (!hasPendingPhraseChange()) return null;
    let phrase: string | null = null;
    try {
      phrase = await (await phraseChangeModule()).finishPendingPhraseChange(supabase, { pin });
    } catch {
      return null;
    }
    // Older tabs still hold the replaced phrase; the unlock's sign-in takes
    // its stamp after this notice (6.6).
    if (phrase) announceSignOut();
    return phrase;
  }

  async function continuePhraseChange(prepared: PreparedChange): Promise<PhraseChangeOutcome> {
    const pc = await phraseChangeModule();
    if (changeStageRef.current === 'sign_in') return signInAfterChange(prepared, prepared.toEpoch);
    if (changeStageRef.current !== 'unknown') return { ok: false, reason: 'refused', code: 'phrase_change_not_sent' };
    let sent: Awaited<ReturnType<typeof pc.confirmPendingChange>>;
    try {
      sent = await pc.confirmPendingChange(supabase, prepared);
    } catch (err) {
      releaseChangeHold();
      resumeSync();
      return { ok: false, reason: 'refused', code: err instanceof pc.PhraseChangeError ? err.code : 'phrase_change_unavailable_now' };
    }
    if (sent.status === 'unknown') return { ok: false, reason: 'unknown' };
    changeStageRef.current = null;
    return finishChangeHere(prepared, sent.epoch);
  }

  return { phraseChangeActor, changePhrase, continuePhraseChange, leavePhraseChange, finishPhraseChangeWithPin };
}
