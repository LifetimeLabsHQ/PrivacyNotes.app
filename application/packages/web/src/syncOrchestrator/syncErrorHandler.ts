import type { Dispatch, SetStateAction } from 'react';
import type { SupabaseClient } from '@notes/shared';
import { logAuthEvent } from '../authDiag';
import { deviceRegistered } from '../devices';
import { reportIfPhraseReplaced } from '../identity';
import { ensureLevel2, isMfaRefusal, MfaUnavailableError } from '../mfaStep';
import { PhraseReplacedError } from '../phraseReplaced';
import { verifyExpiredSession } from '../sessionCheck';
import { CaptchaRequiredError, DeviceRevokedError, SessionExpiredError } from '../sync';
import { isSessionUnboundRefusal, reportSessionUnbound } from '../sessionUnbound';
import { recordSyncPass } from '../syncLog';
import type { Authed } from './types';

export async function handleSyncPassError({
  err,
  auth,
  supabase,
  tickPhrase,
  liveNow,
  runSync,
  forceSignOut,
  setSessionExpired,
}: {
  err: unknown;
  auth: Authed;
  supabase: SupabaseClient;
  tickPhrase: string;
  liveNow: () => boolean;
  runSync: () => Promise<void>;
  forceSignOut: (reason?: string) => Promise<void>;
  setSessionExpired: Dispatch<SetStateAction<boolean>>;
}): Promise<void> {
  if (!liveNow()) return;
  // A pass that threw still gets a log entry - the activity list is
  // where "why is nothing syncing" gets answered.
  recordSyncPass({ at: Date.now(), ms: 0, ok: false, up: 0, down: 0 });
  // A device revoked elsewhere wipes the local session and IndexedDB copy and
  // returns to onboarding; any other error is just logged. A phrase change
  // revokes every session, and a revoked managed session meets the two-factor
  // gate, then dies at refresh. Neither refusal names the change, so the
  // server is asked about the phrase first.
  const replacedHere = async () => (await reportIfPhraseReplaced(tickPhrase, 'sign-in')) || !liveNow();
  // A session with no device binding past its grace (migration 0205): no
  // code repairs it, a registration does. auth.tsx registers this device
  // again in the background, and the pass runs once that bound the session.
  // A removed device hears its removal there, as at any start.
  if (isSessionUnboundRefusal(err)) {
    void reportSessionUnbound().then((bound) => { if (bound && liveNow()) void runSync(); });
    return;
  }
  // The server refuses the session of a removed device at the same gate
  // as a missing factor, and a pass can meet that refusal (the dead man's
  // switch question, a flush) before its heartbeat. So the removal is
  // asked about first: only the server's explicit no counts, and an
  // error reads as "still registered", as for the heartbeat.
  const removed = isMfaRefusal(err) && !(await deviceRegistered(supabase, auth.deviceId));
  if (!liveNow()) return;
  if (isMfaRefusal(err) && !removed) {
    if (await replacedHere()) return;
    if (!liveNow()) return;
    // A missing factor pauses server access, never the local vault.
    // Dismissal preserves notes and suppresses repeated background prompts.
    void ensureLevel2(supabase, { allowLocalUse: true, background: true }).then(
      () => { if (liveNow()) void runSync(); },
      () => { /* dismissed or unreachable: the next sync retries the check */ },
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
