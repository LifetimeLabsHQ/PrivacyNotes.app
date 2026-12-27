/** The removal check while locked, where sync does not run: without it a
 *  removed phone keeps its sealed notes and the PIN wrap of the phrase until
 *  somebody unlocks it. It writes nothing: a heartbeat would let a thief who
 *  keeps the locked app online hold off the dead man's switch. Only an explicit
 *  `false` wipes; a failed call does not. A device kept offline is out of
 *  reach of any remote wipe. */
import type { SupabaseClient } from '@notes/shared';
import { isDemoMode } from './demo';
import { isUnsyncedLocalVault } from './localOnly';
import { deviceRegistered, getDeviceId } from './devices';
import { jwtPayloadPubkey, ownsLocalData } from './authStorage';
import { logAuthEvent } from './authDiag';
import { announceSignOut, beginSignOutMark, endLiveSignIn } from './liveSignIn';
import { finishInterruptedSignOut, signOutFinishSettled } from './signOutFinish';
import { stopBridge } from './bridge/bridgeNative';
import { dropPendingTotpAsync } from './lockReload';

/** Whether the owner removed this device: the server's explicit no, for the
 *  session this device stores and the account that owns its data. */
export async function removedWhileLocked(supabase: SupabaseClient): Promise<boolean> {
  if (isDemoMode() || isUnsyncedLocalVault()) return false;
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    const pubkey = token ? jwtPayloadPubkey(token) : null;
    if (!pubkey || !ownsLocalData(pubkey)) return false;
    return !(await deviceRegistered(supabase, getDeviceId(pubkey), pubkey));
  } catch {
    return false;
  }
}

/**
 * The wipe of a removed device behind the lock: the forced sign-out's local
 * half, through the same steps a start runs for a sign-out that did not end.
 * With a live sign-in under the lock, its own forced sign-out runs instead.
 */
export async function wipeRemovedWhileLocked(forceSignOut: (() => Promise<void>) | null): Promise<void> {
  void stopBridge();
  logAuthEvent('auth:locked-device-removed');
  if (forceSignOut) {
    await dropPendingTotpAsync('signedOut');
    await forceSignOut();
    return;
  }
  endLiveSignIn();
  announceSignOut();
  beginSignOutMark('signout');
  finishInterruptedSignOut();
  await Promise.all([signOutFinishSettled(), dropPendingTotpAsync('signedOut')]);
}
