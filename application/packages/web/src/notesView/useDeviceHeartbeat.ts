import { useEffect } from 'react';
import { isUnsyncedLocalVault } from '../localOnly';
import { hasLiveSignIn, signInStamp, signedOutSince, isLivePhrase } from '../liveSignIn';
import { heartbeat } from '../devices';
import { reportIfPhraseReplaced } from '../identity';
import { reportSessionUnbound } from '../sessionUnbound';
import type { Authed } from './shellTypes';
import type { SupabaseClient } from '@notes/shared';

/**
 * The heartbeat poller: asks the server every 30 seconds, and at once when the app comes to the front, whether this
 * device is still signed in, and signs out a revoked one. Its demo guard is inside heartbeat() in devices.ts.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useDeviceHeartbeat(args: {
  unsyncedLocal: boolean;
  auth: Authed;
  supabase: SupabaseClient;
  forceSignOut: (reason?: string) => Promise<void>;
}) {
  const { unsyncedLocal, auth, supabase, forceSignOut } = args;
  // Periodic revocation check - catches idle devices that aren't syncing.
  // Runs every 30s on a timer + on visibilitychange (tab/app foregrounded).
  // The timer uses the default throttled heartbeat; visibilitychange forces
  // an immediate server check so revoked devices sign out the instant the
  // user switches to the tab - no 60s throttle delay. Fix: GitHub #32.
  // Ticks are skipped while hidden, same as the sync poll above: the Android
  // app left foreground with the screen off keeps webview timers running, and
  // an unguarded tick fired a device_heartbeat RPC (radio wakeup) every minute
  // all night (GitHub #189). Revocation is still caught the moment the app is
  // foregrounded again via the forced visibilitychange check below.
  useEffect(() => {
    if (unsyncedLocal || isUnsyncedLocalVault()) return;
    const check = async (force = false) => {
      if (!navigator.onLine || !hasLiveSignIn()) return;
      const signedInAt = signInStamp();
      const livePhrase = auth.phrase;
      const ok = await heartbeat(supabase, auth.deviceId, force, auth.pubkey);
      if (!hasLiveSignIn() || signedOutSince(signedInAt) || !isLivePhrase(livePhrase)) return;
      if (!ok) await forceSignOut('device revoked');
      // The 2FA gate refused this session: it may be one a phrase change
      // deleted. Asked here too, because the throttle lets only one of this
      // timer and the sync pass send the heartbeat.
      else if (ok === 'mfa_required') await reportIfPhraseReplaced(livePhrase, 'heartbeat');
      // A session with no device binding past its grace: register again.
      else if (ok === 'session_unbound') void reportSessionUnbound();
    };
    const interval = setInterval(() => {
      if (!document.hidden) void check();
    }, 30_000);
    const onVisibility = () => {
      if (!document.hidden) void check(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onVisibility);
    };
  }, [supabase, auth.deviceId, auth.pubkey, auth.phrase, unsyncedLocal, forceSignOut]);
}
