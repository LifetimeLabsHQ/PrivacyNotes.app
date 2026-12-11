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
   * The change landed (6.6), in order: the old phrase stops being the live
   * sign-in so no running pass writes it back, the new doors land under a
   * later stamp, older tabs hear the sign-out notice, and the new phrase signs
   * in after it. The handover record goes once it is live.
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

  /** The wizard left while its change waited. At `sign_in` the change landed:
   * the replaced screen (or the PIN) finishes it from the handover record, and
   * sync stays stopped so the old phrase cannot write. At `unknown` sync
   * resumes: a change that landed meets the tab at its next request. The
   * handover record stays for the boot to settle. */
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
