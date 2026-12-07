// The local-first start of the auth provider: a returning device opens its own notes from the
// stored phrase with no network call, and the app lock's local unlock does the same.
// The functions are the provider's own. AuthProvider (auth.tsx) calls buildFastBoot on every
// render, so each function closes over that render. No state and no hook is created here.
// Imported only by auth.tsx and the modules split out of it (tests/authModules.test.ts).
// Seams and traps: docs/internal/refactor-auth.md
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
import { waitForLocalDataLock } from './localDataLock';
import { getDeviceId } from './devices';
import { flushPendingShareInbox, signOutFinishSettled } from './signOutFinish';
import { adoptLiveSignIn, signInStamp, type SignInStamp } from './liveSignIn';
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
   * Local-first fast boot. For a returning trusted user whose notes are
   * already in IndexedDB, derive the keys from the stored phrase and mark
   * the session authenticated WITHOUT waiting for any network call. The
   * full auth path (session validation, register-device, fresh Pro flags)
   * still runs in the background and updates the state when it lands.
   *
   * Eligibility (all must hold, otherwise fall back to the slow path):
   *   - PUBKEY_OWNER_KEY matches the derived pubkey (same account owns
   *     the local IndexedDB - no cross-account leak possible)
   *   - cached account flags exist for that pubkey (written on the last
   *     successful server registration)
   *   - IndexedDB actually has notes (a wiped DB means a full pull is
   *     needed anyway, so the loading state is honest)
   *
   * Security: identical to the offline case that already exists - the
   * notes are on disk and the phrase decrypts them locally. A revoked
   * device is still caught by the heartbeat on the first sync and gets
   * force-signed-out; it just sees its own local data a moment sooner.
   *
   * Returns true if the fast boot rendered an authenticated state.
   */
  async function tryFastBoot(phrase: string, method: AuthMethod, startedAt?: SignInStamp): Promise<boolean> {
    // Same rule as _authenticateWithPhrase: no going live after a sign-out.
    // The boot passes the stamp it took before opening the envelope.
    const since = startedAt ?? signInStamp();
    try {
      await signOutFinishSettled();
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
      // the account id. Spec: docs/internal/plans/phrase-change.md (4.6)
      // A local vault a restore built (authOwnStorage.ts) is the account's whose
      // folder was opened, which this device knows from the restore alone.
      const identity = (await readIdentityBinding(seed, signingPubkey))
        ?? (await restoredIdentityHere(seed, signingPubkey))
        ?? ownIdentity(signingPubkey);
      const pubkey = identity.accountId;
      // A changed account opens only with the key ring this device keeps,
      // installed with its key in one step (keyRingStore.ts); without one the
      // full sign-in takes it from the server. Spec: docs/internal/plans/phrase-change.md (6.1)
      const localKey = deriveLocalDataKey(seed);
      if (identity.epoch === 1) {
        registerLocalDataKey(localKey);
      } else if (!(await takeCachedKeyRing({ account: pubkey, epoch: identity.epoch, syncKey: encryptionKey, localKey }))) {
        logAuthEvent('auth:fast-boot-no-key-ring');
        return false;
      }

      let owner: string | null = null;
      let ownerReadFailed = false;
      try { owner = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { ownerReadFailed = true; }
      if (owner === null || ownerReadFailed) {
        // No marker, but that is not the same as no owner. Safari and
        // iOS clear localStorage after seven days without a visit and
        // leave Dexie alone, so the notes outlive the thing that says
        // whose they are. The mirror lives WITH the data it vouches
        // for, which is why wipePrior already trusts it for the far
        // more destructive call. Both absent still reads as unknown,
        // and unknown never boots.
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
        // Ownership is settled by this point, so these notes are
        // certainly this user's and only the Pro answer is missing -
        // which an install whose flags predate the mirror loses to the
        // same eviction. Refusing the boot over that trades "your notes
        // are unreachable" for "your Pro badge is a few seconds late",
        // which is the wrong way round. The handshake writes the real
        // answer when it lands, and reconcileCustody fixes custody off
        // the JWT claim.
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

      if (!(await flushPendingShareInbox())) {
        return false;
      }

      if (!adoptLiveSignIn(phrase, since)) {
        logAuthEvent('auth:signin-overtaken');
        return false;
      }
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
    }
  }

  /**
   * The app-lock screen's local door. See the context type for why it
   * exists; `tryFastBoot` above owns the eligibility rules and the
   * security reasoning, and this adds only the breadcrumb, so a report
   * of "the lock let me in with no network" names its own cause.
   */
  async function unlockLocally(phrase: string): Promise<boolean> {
    const booted = await tryFastBoot(phrase, 'phrase');
    logAuthEvent(booted ? 'auth:applock-local-unlock' : 'auth:applock-local-unlock-unavailable');
    return booted;
  }

  return { tryFastBoot, unlockLocally };
}
