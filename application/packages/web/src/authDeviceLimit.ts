// The device limit of the auth provider: from `device_limit_reached`, remove a device or
// register again after a purchase, and finish the sign-in that parked there.
// AuthProvider (auth.tsx) calls buildDeviceLimit on every render with its state, refs and
// auth client, so each function closes over that render; the single-flight promise is its
// ref (limitRetryInFlight). Imported only by auth.tsx and its split modules
import type { Dispatch, SetStateAction } from 'react';
import type { SupabaseClient } from '@notes/shared';
import { resumeSync } from './sync';
import { ensureLevel2, MfaCancelledError } from './mfaStep';
import { registerDevice, revokeDevice } from './devices';
import { flushPendingShareInbox } from './signOutFinish';
import { adoptSessionSeal, holdSessionSeal } from './sessionSeal';
import { acceptSwitchWipe, isLivePhrase } from './liveSignIn';
import {
  PUBKEY_OWNER_KEY,
  readCachedAccountFlags,
  writeCachedAccountFlags,
  markRegistered,
  jwtPayloadPubkey,
} from './authStorage';
import { checkEarlySupporter } from './authProStatus';
import { setSyncPaused } from './syncPause';
import { commitLocalOnlyGraduation, isLocalOnly, markLocalOnlyVault, withBackendNetworkAllowed } from './localOnly';
import type { buildLocalVault } from './authLocalVault';
import type { buildSignOut } from './authSignOut';
import type { AuthState } from './auth';

/** `resolveDeviceLimit` and `retryRegistrationFromLimit` for this render of the provider. */
export function buildDeviceLimit(deps: {
  auth: AuthState;
  authStateRef: { current: AuthState };
  limitRetryInFlight: { current: Promise<{ ok: true } | { ok: false; error: string }> | null };
  parkedByHand: { current: boolean };
  pendingGraduation: { current: { pubkey: string; enableSync: boolean; createdToken: string | null } | null };
  pendingSwitchWipe: { current: { pubkey: string; priorOwner: string | null; wipe: () => Promise<void> } | null };
  sessionRef: { current: { accessToken: string; authUid: string } | null };
  vaultOpenRef: { current: boolean };
  setAuth: Dispatch<SetStateAction<AuthState>>;
  cancelLocalOnlyGraduation: ReturnType<typeof buildLocalVault>['cancelLocalOnlyGraduation'];
  forceSignOut: ReturnType<typeof buildSignOut>['forceSignOut'];
  supabase: SupabaseClient;
}) {
  const {
    auth,
    authStateRef,
    limitRetryInFlight,
    parkedByHand,
    pendingGraduation,
    pendingSwitchWipe,
    sessionRef,
    vaultOpenRef,
    setAuth,
    cancelLocalOnlyGraduation,
    forceSignOut,
    supabase,
  } = deps;

  async function verifiedDeviceSession(pubkey: string) {
    const pending = authStateRef.current;
    if (pending.status !== 'device_limit_reached' || pending.pubkey !== pubkey) throw new MfaCancelledError();
    const release = holdSessionSeal(pending.phrase, 'open');
    try {
      await ensureLevel2(supabase, { allowLocalUse: vaultOpenRef.current });
      const live = (await supabase.auth.getSession()).data.session;
      if (!live || jwtPayloadPubkey(live.access_token) !== pubkey) throw new MfaCancelledError();
      const session = { accessToken: live.access_token, authUid: live.user.id };
      sessionRef.current = session;
      return session;
    } finally {
      release();
    }
  }

  async function resolveDeviceLimit(
    targetDeviceId: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const target = authStateRef?.current ?? auth;
    if (target.status !== 'device_limit_reached') {
      return { ok: false, error: 'No pending device-limit state.' };
    }
    const session = sessionRef.current;
    if (!session) {
      return { ok: false, error: 'Session token unavailable; sign in again.' };
    }

    const run = async (): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        const verified = await verifiedDeviceSession(target.pubkey);
        await revokeDevice({
          supabase,
          accessToken: verified.accessToken,
          authUid: verified.authUid,
          account: target.pubkey,
          signingPrivateKey: target.signingPrivateKey,
          targetDeviceId,
        });
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
      return retryRegistrationFromLimit();
    };
    return target.localOnly || isLocalOnly() ? withBackendNetworkAllowed(run) : run();
  }

  function retryRegistrationFromLimit(): Promise<
    { ok: true } | { ok: false; error: string }
  > {
    if (limitRetryInFlight.current) return limitRetryInFlight.current;
    const run = doRetryRegistrationFromLimit().finally(() => {
      limitRetryInFlight.current = null;
    });
    limitRetryInFlight.current = run;
    return run;
  }

  async function doRetryRegistrationFromLimit(): Promise<
    { ok: true } | { ok: false; error: string }
  > {
    const target = authStateRef?.current ?? auth;
    if (target.status !== 'device_limit_reached') {
      return { ok: false, error: 'No pending device-limit state.' };
    }
    const session = sessionRef.current;
    if (!session) {
      return { ok: false, error: 'Session token unavailable; sign in again.' };
    }
    const stillAtLimit = () => {
      const cur = authStateRef?.current ?? auth;
      return cur.status === 'device_limit_reached' && cur.pubkey === target.pubkey;
    };

    const run = async (): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        const verified = await verifiedDeviceSession(target.pubkey);
        if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
          return { ok: false, error: 'No pending device-limit state.' };
        }
        const retry = await registerDevice({
          supabase,
          accessToken: verified.accessToken,
          authUid: verified.authUid,
          pubkey: target.pubkey,
          signingPrivateKey: target.signingPrivateKey,
          fpPepper: target.fpPepper,
          reactivate: parkedByHand.current,
        });
        if (!stillAtLimit()) {
          return { ok: false, error: 'No pending device-limit state.' };
        }

        // The owner removed this device meanwhile, and the sign-in that parked
        // here was not made by hand: the removed-device sign-out, from here.
        if (retry.status === 'revoked') {
          if (target.localOnly || pendingGraduation.current?.pubkey === target.pubkey) {
            cancelLocalOnlyGraduation();
            return { ok: false, error: 'Device registration failed: device_revoked' };
          }
          await forceSignOut('device_revoked');
          return { ok: false, error: '' };
        }

        // Both setAuth calls below are functional updates guarded on the
        // device-limit state still standing for this pubkey: the register
        // call above awaited, and the user may have signed out (or a
        // concurrent caller may have resolved the limit) meanwhile - an
        // unguarded write would resurrect the dismissed state.
        if (retry.status === 'limit_reached') {
          // Shouldn't happen (a slot was just freed or the cap was just
          // lifted), but if it does - re-surface the new list so the UI
          // stays consistent.
          setAuth((prev) =>
            prev.status === 'device_limit_reached' && prev.pubkey === target.pubkey
              ? {
                  status: 'device_limit_reached',
                  priorOwner: target.priorOwner,
                  afterRegistration: target.afterRegistration,
                  method: target.method,
                  phrase: target.phrase,
                  pubkey: target.pubkey,
                  signingPubkey: target.signingPubkey,
                  encryptionKey: target.encryptionKey,
                  signingPrivateKey: target.signingPrivateKey,
                  fpPepper: target.fpPepper,
                  deviceId: target.deviceId,
                  limit: retry.limit,
                  devices: retry.devices,
                  ...(target.localOnly ? { localOnly: true } : {}),
                }
              : prev,
          );
          return { ok: false, error: 'Limit still reached. Try again.' };
        }

        // A sign-out, here or in another tab, or another account taking the
        // storage ended this sign-in during the requests above: the screen this
        // would open is gone, and the storage is not this account's.
        if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
          return { ok: false, error: 'No pending device-limit state.' };
        }
        // The switch into this account met the limit and kept the prior
        // account's data. The device is registered now, so that data goes
        // before the vault opens over rows its key cannot read, with sync off.
        // A switch another tab finished meanwhile left only sync to turn on.
        const pending = pendingSwitchWipe.current;
        if (pending?.pubkey === target.pubkey) {
          let owner: string | null = null;
          try { owner = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { /* unreadable: the unknown owner a switch can find */ }
          if (owner !== pending.priorOwner && owner !== target.pubkey) {
            return { ok: false, error: 'No pending device-limit state.' };
          }
          // Both recovery paths must finish pending share and widget wipes before admitting the owner.
          if (owner === pending.priorOwner) await pending.wipe();
          else {
            if (!(await flushPendingShareInbox())) {
              return { ok: false, error: 'share_inbox_not_cleared' };
            }
            resumeSync();
          }
          pendingSwitchWipe.current = null;
          if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
            return { ok: false, error: 'No pending device-limit state.' };
          }
          acceptSwitchWipe(target.pubkey);
        } else {
          if (!(await flushPendingShareInbox())) {
            return { ok: false, error: 'share_inbox_not_cleared' };
          }
          if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
            return { ok: false, error: 'No pending device-limit state.' };
          }
        }

        const earlySup2 = retry.isPro ? await checkEarlySupporter(supabase, target.pubkey) : false;
        if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
          return { ok: false, error: 'No pending device-limit state.' };
        }
        const grad = pendingGraduation.current;
        if (target.localOnly) {
          if (grad?.pubkey !== target.pubkey) {
            return { ok: false, error: 'No pending device-limit state.' };
          }
          pendingGraduation.current = null;
          await commitLocalOnlyGraduation(grad.enableSync);
          if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
            const cur = authStateRef?.current ?? auth;
            if (cur.status === 'authenticated' && cur.localOnly && cur.pubkey === target.pubkey) {
              await markLocalOnlyVault(target.pubkey);
            }
            return { ok: false, error: 'No pending device-limit state.' };
          }
          if (grad.enableSync) setSyncPaused(false);
        } else if (isLocalOnly()) {
          await commitLocalOnlyGraduation(true);
          if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
            return { ok: false, error: 'No pending device-limit state.' };
          }
        }
        adoptSessionSeal(target.phrase);
        await target.afterRegistration?.();
        if (!stillAtLimit() || !isLivePhrase(target.phrase)) {
          return { ok: false, error: 'No pending device-limit state.' };
        }
        markRegistered(target.pubkey, target.deviceId);
        // A custodial OAuth user can hit the device limit like anyone
        // else, so carry the cached answer rather than assuming.
        const custodial2 = readCachedAccountFlags(target.pubkey)?.isCustodial === true;
        writeCachedAccountFlags({
          pubkey: target.pubkey,
          isPro: retry.isPro,
          isEarlySupporter: earlySup2,
          isCustodial: custodial2,
        });
        setAuth((prev) =>
          prev.status === 'device_limit_reached' && prev.pubkey === target.pubkey
            ? {
                status: 'authenticated',
                method: target.method,
                phrase: target.phrase,
                pubkey: target.pubkey,
                signingPubkey: target.signingPubkey,
                encryptionKey: target.encryptionKey,
                signingPrivateKey: target.signingPrivateKey,
                fpPepper: target.fpPepper,
                deviceId: target.deviceId,
                isPro: retry.isPro,
                isEarlySupporter: earlySup2,
                isCustodial: custodial2,
                localOnly: false,
              }
            : prev,
        );
        return { ok: true };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    };
    return target.localOnly || isLocalOnly() ? withBackendNetworkAllowed(run) : run();
  }

  return { resolveDeviceLimit, retryRegistrationFromLimit };
}
