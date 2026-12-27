// The local-first start of the auth provider: a returning device opens its own notes from the
// stored phrase with no network call, and the app lock's local unlock does the same.
// The functions are the provider's own. AuthProvider (auth.tsx) calls buildFastBoot on every
// render, so each function closes over that render. No state and no hook is created here.
// Imported only by auth.tsx and the modules split out of it.
import type { Dispatch, SetStateAction } from 'react';
import {
  phraseToSeed,
  deriveSigningKey,
  deriveEncryptionKey,
  deriveLocalDataKey,
  deriveFpPepper,
  bytesToHex,
} from '@notes/shared';
import { registerLocalDataKey } from './localKey';
import { ownIdentity, readIdentityBinding } from './identity';
import { db } from './db';
import { adoptSessionSeal, holdSessionSeal } from './sessionSeal';
import { beginLocalDataUse, retainLocalDataLock, waitForLocalDataLock } from './localDataLock';
import { getDeviceId } from './devices';
import { flushPendingShareInbox, signOutFinishSettled } from './signOutFinish';
import { adoptLiveSignIn, signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';
import {
  PUBKEY_OWNER_KEY,
  readCachedAccountFlags,
  clearSupabaseAuthKeys,
  readOwnerMirror,
  readAccountFlagsMirror,
} from './authStorage';
import { setFavicons } from './theme';
import { logAuthEvent } from './authDiag';
import { setSyncPaused } from './syncPause';
import { restoredIdentityHere } from './authOwnStorage';
import { isLocalOnlyFor, isNeverSyncedFor, setLocalOnlyFlags } from './localOnly';
import { LOCAL_DATA_LOCK_WAIT_MS, takeCachedKeyRing } from './authLoaders';
import type { AuthMethod, AuthState } from './auth';

/** `tryFastBoot` and `unlockLocally` for this render of the provider. */
export function buildFastBoot(deps: {
  setAuth: Dispatch<SetStateAction<AuthState>>;
  releaseChangeHold: () => void;
}) {
  const {
    setAuth,
    releaseChangeHold,
  } = deps;

  /**
   * Local-first fast boot (true once it rendered), the handshake behind it. Only when the
   * owner marker (or its mirror) names the derived pubkey, so no account sees another's
   * notes, and IndexedDB has notes or the vault never synced. As offline, the phrase opens
   * notes on disk: a revoked device gains only its own local data until the first heartbeat.
   */
  async function tryFastBoot(phrase: string, method: AuthMethod, startedAt?: SignInStamp): Promise<boolean> {
    // Same rule as _authenticateWithPhrase: no going live after a sign-out.
    // The boot passes the stamp it took before opening the envelope.
    const since = startedAt ?? signInStamp();
    let finishUse: (() => void) | undefined;
    try {
      await signOutFinishSettled();
      finishUse = beginLocalDataUse();
      // As authenticateWithPhrase: the vault opens under the local data lock,
      // and a wipe that holds it long sends the boot to the full sign-in.
      if (!(await waitForLocalDataLock(LOCAL_DATA_LOCK_WAIT_MS))) return false;
      // The phrase opens the session the app lock sealed (sessionSeal.ts).
      holdSessionSeal(phrase);
      const seed = phraseToSeed(phrase);
      const { privateKey: signingPrivateKey, publicKey } = await deriveSigningKey(seed);
      const encryptionKey = deriveEncryptionKey(seed);
      const fpPepper = deriveFpPepper(seed);
      const signingPubkey = bytesToHex(publicKey);
      // Offline, as this whole path is: this device's record of a phrase
      // change, else the phrase's own key. The owner checks below compare
      // the account id.
      // A local vault a restore built (authOwnStorage.ts) is the account's whose
      // folder was opened, which this device knows from the restore alone.
      const identity = (await readIdentityBinding(seed, signingPubkey))
        ?? (await restoredIdentityHere(seed, signingPubkey))
        ?? ownIdentity(signingPubkey);
      const pubkey = identity.accountId;
      if (since.expectedOwner && (since.expectedOwner !== pubkey || signedOutSince(since))) return false;
      let owner: string | null = null;
      let ownerReadFailed = false;
      try { owner = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { ownerReadFailed = true; }
      if (owner === null || ownerReadFailed) {
        // Invariant: no marker is not no owner (Safari evicts localStorage, not Dexie); only a mirror
        // naming this pubkey boots, or another account's notes open here.
        const mirror = await readOwnerMirror();
        if (mirror !== pubkey) return false;
        logAuthEvent('auth:fast-boot-owner-from-mirror');
      } else if (owner !== pubkey) {
        // A marker naming somebody else is a real answer, not a gap.
        return false;
      }

      // Same eviction, same fallback: these two gates share a storage
      // area, so mirroring one without the other would still strand
      // the boot on the network path.
      const cached = readCachedAccountFlags(pubkey) ?? (await readAccountFlagsMirror(pubkey));
      if (!cached) {
        // Ownership is settled, so only the Pro answer is missing (lost to the same
        // eviction). Refusing the boot would make the notes unreachable to save a few
        // seconds of a late Pro badge; the handshake writes the real flags when it
        // lands, and reconcileCustody fixes custody from the JWT claim.
        logAuthEvent('auth:fast-boot-flags-defaulted');
      }
      const flags = cached ?? { pubkey, isPro: false, isEarlySupporter: false };

      const localOnly = await isLocalOnlyFor(pubkey);
      const neverSynced = localOnly || (await isNeverSyncedFor(pubkey));

      const localCount = await db.notes.count();
      if (localCount === 0 && !neverSynced) {
        // The one exit that genuinely has nothing to show. The boot
        // path's demote reads this as the only reason fast boot ever
        // declines, so say it in the log rather than leaving the next
        // reader to infer it.
        logAuthEvent('auth:fast-boot-no-local-notes');
        return false;
      }

      // A protected share or widget outbox can outlive a sign-out while the phone is locked.
      if (!(await flushPendingShareInbox())) {
        return false;
      }

      let install: ((localKey: Uint8Array) => Promise<void> | void) | undefined;
      if (identity.epoch !== 1) await takeCachedKeyRing({
        account: pubkey, epoch: identity.epoch, syncKey: encryptionKey, stage: apply => { install = apply; },
      });
      if (identity.epoch !== 1 && !install) {
        logAuthEvent('auth:fast-boot-no-key-ring');
        return false;
      }
      // The owner can change while the inbox or ring loads (authHandlers.accountSwitch.test.ts).
      try {
        const now = localStorage.getItem(PUBKEY_OWNER_KEY);
        if (now !== null && now !== pubkey) return false;
      } catch { /* the mirror supplied the owner */ }
      if (!adoptLiveSignIn(phrase, since, pubkey)) {
        logAuthEvent('auth:signin-overtaken');
        return false;
      }
      const localKey = deriveLocalDataKey(seed);
      if (install) void install(localKey);
      else registerLocalDataKey(localKey);
      adoptSessionSeal(phrase);
      releaseChangeHold();
      // Repair localStorage flags from Dexie mirrors before setAuth so a
      // localStorage eviction cannot open the transport gate or unpause sync.
      if (neverSynced) {
        if (localOnly) clearSupabaseAuthKeys();
        try { localStorage.setItem(PUBKEY_OWNER_KEY, pubkey); } catch { /* ignore */ }
        setLocalOnlyFlags(localOnly ? { localOnly: true, neverSynced: true } : { neverSynced: true });
        setSyncPaused(true);
        try {
          if (localStorage.getItem('privacynotes.favicons') === null) setFavicons(false);
        } catch { /* ignore */ }
      }
      retainLocalDataLock();
      setAuth({
        status: 'authenticated',
        method,
        phrase,
        pubkey,
        signingPubkey,
        encryptionKey,
        signingPrivateKey,
        fpPepper,
        deviceId: getDeviceId(pubkey),
        isPro: flags.isPro,
        isEarlySupporter: flags.isEarlySupporter,
        // Carry the cached answer. Absent (flags written before the
        // field existed) reads as self-custody, and reconcileCustody
        // corrects it from the JWT claim a moment later.
        isCustodial: flags.isCustodial === true,
        localOnly,
      });
      return true;
    } catch (err) {
      console.warn('[auth] fast boot failed, falling back to full auth:', err);
      return false;
    } finally {
      finishUse?.();
    }
  }

  /**
   * The app-lock screen's local door. See the context type for why it
   * exists; `tryFastBoot` above owns the eligibility rules and the
   * security reasoning, and this adds only the breadcrumb, so a report
   * of "the lock let me in with no network" names its own cause.
   */
  async function unlockLocally(phrase: string, startedAt?: SignInStamp): Promise<boolean> {
    const booted = await tryFastBoot(phrase, 'phrase', startedAt);
    logAuthEvent(booted ? 'auth:applock-local-unlock' : 'auth:applock-local-unlock-unavailable');
    return booted;
  }

  return { tryFastBoot, unlockLocally };
}
