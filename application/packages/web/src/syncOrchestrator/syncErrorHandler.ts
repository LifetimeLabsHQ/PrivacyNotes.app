import type { Dispatch, SetStateAction } from 'react';
import type { SupabaseClient } from '@notes/shared';
import { logAuthEvent } from '../authDiag';
import { jwtPayloadAal } from '../authStorage';
import { deviceRegistered } from '../devices';
import { reportIfPhraseReplaced } from '../identity';
import { ensureLevel2, getMfaPrompt, isMfaRefusal, mfaSessionIdentity, MfaUnavailableError } from '../mfaStep';
import { PhraseReplacedError } from '../phraseReplaced';
import { verifyExpiredSession } from '../sessionCheck';
import { CaptchaRequiredError, DeviceRevokedError, SessionExpiredError } from '../sync';
import { isSessionUnboundRefusal, reportSessionUnbound } from '../sessionUnbound';
import { recordSyncPass } from '../syncLog';
import type { Authed } from './types';

export async function syncMfaSession(supabase: SupabaseClient, pubkey: string) {
  try {
    const { data: { session }, error } = await supabase.auth.getSession();
    if (!error && session?.user.app_metadata.pubkey === pubkey) {
      return { identity: mfaSessionIdentity(session), aal: jwtPayloadAal(session.access_token) };
    }
  } catch {
    // Unknown identity cannot authorize a deferral or a verification retry.
  }
  return null;
}

export async function handleSyncPassError({
  err,
  reportPass = recordSyncPass,
  auth,
  supabase,
  tickPhrase,
  liveNow,
  runSync,
  forceSignOut,
  setSessionExpired,
  timerDismissal,
  onMfaDismissed,
}: {
  err: unknown;
  timerDismissal?: string;
  onMfaDismissed?: (identity: string | null) => void;
  reportPass?: typeof recordSyncPass;
  auth: Authed;
  supabase: SupabaseClient;
  tickPhrase: string;
  liveNow: () => boolean;
  runSync: (challengeId?: number) => Promise<void>;
  forceSignOut: (reason?: string) => Promise<void>;
  setSessionExpired: Dispatch<SetStateAction<boolean>>;
}): Promise<void> {
  if (!liveNow()) return;
  // A pass that threw still gets a log entry - the activity list is
  // where "why is nothing syncing" gets answered.
  reportPass({ at: Date.now(), ms: 0, ok: false, up: 0, down: 0 });
  // A device revoked elsewhere wipes the local session and IndexedDB copy and
  // returns to onboarding; any other error is just logged. A phrase change
  // revokes every session, and a revoked managed session meets the two-factor
  // gate, then dies at refresh. Neither refusal names the change, so the
  // server is asked about the phrase first.
  const replacedHere = async () => (await reportIfPhraseReplaced(tickPhrase, 'sign-in')) || !liveNow();
  // The server refuses the session of a removed device at the same gate
  // as a missing factor, and a pass can meet that refusal (the dead man's
  // switch question, a flush) before its heartbeat. So the removal is
  // asked about first: only the server's explicit no counts, and an
  // error reads as "still registered", as for the heartbeat.
  const registration: { error?: unknown } | undefined = timerDismissal ? {} : undefined;
  const removed = isMfaRefusal(err) && !(await deviceRegistered(supabase, auth.deviceId, auth.pubkey, registration));
  if (!liveNow()) return;
  // A session with no device binding past its grace (migration 0205): no
  // code repairs it, a registration does. auth.tsx registers this device
  // again in the background, and the pass runs once that bound the session.
  // A removed device hears its removal there, as at any start.
  if (isSessionUnboundRefusal(err) || isSessionUnboundRefusal(registration?.error)) {
    void reportSessionUnbound().then((bound) => { if (bound && liveNow()) void runSync(); });
    return;
  }
  if (isMfaRefusal(err) && !removed) {
    if (await replacedHere()) return;
    // Never move the removal check behind a speculative request. Only the
    // redundant status read can wait, after a fresh refusal on this login.
    if (timerDismissal && isMfaRefusal(registration?.error)) {
      const current = await syncMfaSession(supabase, auth.pubkey);
      if (current?.identity === timerDismissal && current.aal === 'aal1' && !getMfaPrompt()) return;
      if (current && current.identity !== timerDismissal && liveNow()) onMfaDismissed?.(null);
    }
    if (!liveNow()) return;
    let challengeId: number | undefined;
    void ensureLevel2(supabase, {
      allowLocalUse: true, background: true,
      onChallenge: (id) => { challengeId = id; },
      onBackgroundDismiss: (identity) => { if (liveNow()) onMfaDismissed?.(identity); },
    }).then(
      () => { if (liveNow()) void runSync(challengeId); },
      () => { /* Local use continues. A later pass can retry the check. */ },
    );
    return;
  }
  if (err instanceof MfaUnavailableError) return;
  // The account changed its recovery phrase and this device holds an
  // earlier one. The pass reported it before it stopped, and auth.tsx
  // takes it from there: sync stops and the screen asks for the new
  // phrase. Every unsynced edit stays for the pass after it.
  if (err instanceof PhraseReplacedError) return;
  if (removed || err instanceof DeviceRevokedError) {
    if (!liveNow()) return;
    await forceSignOut('device revoked');
    return;
  }
  if (err instanceof SessionExpiredError) {
    // A CAPTCHA demand is a definitive server "no" that only the
    // widget-bearing re-auth flow can answer - never verify it away.
    if (err instanceof CaptchaRequiredError) {
      setSessionExpired(true);
      return;
    }
    try {
      const verdict = await verifyExpiredSession(supabase, auth.pubkey);
      if (!liveNow()) return;
      if ((verdict === 'dead' || verdict === 'claim-mismatch') && !(await replacedHere())) setSessionExpired(true);
      return;
    } catch {
      // The verification itself blew up (offline mid-call): no
      // verdict, no modal, next pass re-checks.
      logAuthEvent('sync:session-expired-unverifiable', {
        name: 'exception',
      });
      return;
    }
  }
  console.error('[sync]', err);
}
