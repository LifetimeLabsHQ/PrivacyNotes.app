// Identity derivation, local-data key registration and key-epoch session binding for authHandshake.ts.
// No state, no hook and no client is created here. Imported only by authHandshake.ts.
import { deriveSigningKey, deriveEncryptionKey, deriveLocalDataKey, deriveFpPepper, bytesToHex } from '@notes/shared';
import { registerLocalDataKey } from '../localKey';
import {
  bindSessionEpoch,
  BindRefusedError,
  clearIdentityBinding,
  forgetResolveAnswers,
  identityForSignIn,
  type SignInIdentity,
} from '../identity';
import { holdPhraseReplacedReports, reportPhraseReplaced } from '../phraseReplaced';
import i18n from '../i18n';
import { removeBiometricCredential, removePinWrappedPhrase } from '../biometric';
import {
  PUBKEY_OWNER_KEY,
  jwtPayloadPubkey,
  jwtPayloadSessionId,
  readOwnerMirror,
  wasReplacedAccount,
  clearReplacedAccount,
} from '../authStorage';
import { logAuthEvent } from '../authDiag';
import { restoredSignInEnds } from '../authOwnStorage';
import { takeCachedKeyRing, takeKeyRing } from '../authLoaders';
import type { BindHandshakeKeyEpochArgs, ResolvedHandshakeIdentity, ResolveHandshakeIdentityArgs } from './types';

export async function resolveHandshakeIdentity(
  args: ResolveHandshakeIdentityArgs,
): Promise<ResolvedHandshakeIdentity> {
  const { supabase, seed, oauthSession, freshVault, since, authenticatingRef, ownRefusalHold } = args;
  const { privateKey: signingPrivateKey, publicKey } = await deriveSigningKey(seed);
  const encryptionKey = deriveEncryptionKey(seed);
  // Derived client-side from the seed, never sent to the server.
  const fpPepper = deriveFpPepper(seed);
  const signingPubkey = bytesToHex(publicKey);
  // The account this phrase signs in as: the phrase's own key for an account that never
  // changed its phrase, else the device's record or the server, and a replaced phrase throws
  // here, before anything is minted or wiped. `pubkey` keys everything from here on.
  // The owner marker, then its mirror: a phrase whose key owns the data here asks nothing,
  // so no server answer can make a device take its own data for another account's.
  let ownerHint: string | null = null;
  try { ownerHint = localStorage.getItem(PUBKEY_OWNER_KEY); } catch { /* unread: the mirror answers */ }
  if (ownerHint === null) ownerHint = await readOwnerMirror();
  const sessionClaim = oauthSession ? jwtPayloadPubkey(oauthSession.accessToken) : null;
  const identity: SignInIdentity = await identityForSignIn({
    supabase,
    seed,
    signingPubkey,
    signingPrivateKey,
    owner: sessionClaim === signingPubkey ? signingPubkey : ownerHint,
    freshVault,
  });
  // A changed account's new session is refused by the key-epoch gate until bind-session
  // proves the current key, and the refusal reads as a replaced phrase. An open vault keeps
  // syncing meanwhile, so reports are held from the first mint until the bind lands or the
  // pass ends; a phrase really replaced is still reported by the next sync or a refused bind.
  const holdOwnRefusals = () => {
    if (identity.epoch >= 2 && !ownRefusalHold.current) ownRefusalHold.current = holdPhraseReplacedReports();
  };
  // A vault restored from the person's own storage for an account that changed its phrase
  // (authOwnStorage.ts): only our server can say this phrase signs for it. Without that the
  // sign-in would take the restored notes for another account's and wipe them, so it ends
  // here, before anything is minted or wiped. A server that knows no account for the phrase
  // makes it say the account is gone; the restored notes stay and nothing is created.
  if (identity.source === 'own') {
    const ends = await restoredSignInEnds(supabase, seed, signingPubkey, signingPrivateKey);
    if (ends) throw new Error(i18n.t(ends === 'gone' ? 'auth:signIn.accountGone' : 'auth:signIn.failedUnexpectedly'));
  }
  const pubkey = identity.accountId;
  authenticatingRef.current = { stamp: since, pubkey };
  // The local-data key is registered here, before any local read or write, not at setAuth:
  // the fresh-vault seed writes notes before the auth state exists, and they must be sealable.
  // A changed account's key comes with its key ring in one step (keyRingStore.ts). Until
  // then the held key stays, so a failed sign-in leaves every local row readable, and exportable,
  // under it.
  const localKey = deriveLocalDataKey(seed);
  let ringTaken = identity.epoch === 1;
  if (ringTaken) registerLocalDataKey(localKey);
  else ringTaken = await takeCachedKeyRing({ account: pubkey, epoch: identity.epoch, syncKey: encryptionKey, localKey });

  return {
    signingPrivateKey,
    encryptionKey,
    fpPepper,
    signingPubkey,
    ownerHint,
    identity,
    holdOwnRefusals,
    pubkey,
    localKey,
    ringTaken,
  };
}

export async function bindHandshakeKeyEpoch(args: BindHandshakeKeyEpochArgs): Promise<void> {
  const {
    supabase,
    accessToken,
    authUid,
    pubkey,
    signingPrivateKey,
    encryptionKey,
    localKey,
    identity,
    ringTaken,
    wipePrior,
    ownerHint,
    ownRefusalHold,
    failHandshake,
  } = args;
  // A changed account writes only from a session that proved its current
  // signing key (the key-epoch write gate); a refresh keeps the binding.
  // Every account that never changed its phrase has nothing to bind and
  // makes no request for it.
  if (identity.epoch >= 2) {
    const sessionId = jwtPayloadSessionId(accessToken);
    try {
      if (!sessionId) throw new Error('bind-session failed: the session carries no id');
      await bindSessionEpoch(supabase, { accessToken, authUid, sessionId, accountId: pubkey }, signingPrivateKey, identity.epoch);
      ownRefusalHold.current?.();
      ownRefusalHold.current = null;
    } catch (err) {
      // A record the server no longer stands behind goes, and so does any
      // remembered answer, so the next sign-in asks again instead of trusting either.
      if (err instanceof BindRefusedError) {
        forgetResolveAnswers();
        if (identity.source === 'record') await clearIdentityBinding();
        // The account moved past this phrase while the pass ran. The hold
        // above dropped the refusals that would have told an open vault, and
        // the session goes with the failed pass, so tell it here (a vault
        // not open yet ignores the report).
        if (err.code === 'phrase_replaced' || err.code === 'epoch_mismatch') {
          ownRefusalHold.current?.();
          ownRefusalHold.current = null;
          reportPhraseReplaced('sign-in');
        }
      }
      return failHandshake(err as Error);
    }
  }
  // The ring the server gives a bound session, when this device keeps none.
  // A ring that does not open fails the handshake with nothing swapped.
  if (!ringTaken) {
    try {
      await takeKeyRing({ supabase, account: pubkey, epoch: identity.epoch, syncKey: encryptionKey, localKey });
    } catch (err) {
      return failHandshake(err as Error);
    }
  }
  // This device met the account's phrase change and now proved the new phrase. Its
  // biometric record and PIN wrap hold the replaced phrase and would only sign it in again,
  // so both go; the account's PIN wrap arrives with the settings row (syncPinWrap).
  // Only where it met the change: a lost record also gives a server identity, and its biometric
  // record can wrap the current phrase. Getting here proved the phrase, so the mark always goes.
  if (wasReplacedAccount(pubkey)) {
    if (identity.source === 'server' && !wipePrior && ownerHint === pubkey) {
      logAuthEvent('auth:phrase-adopted', { epoch: identity.epoch });
      removeBiometricCredential('phrase-adopted');
      removePinWrappedPhrase();
    }
    clearReplacedAccount();
  }
}
