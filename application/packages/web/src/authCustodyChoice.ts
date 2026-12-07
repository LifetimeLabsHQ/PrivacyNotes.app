// The custody choice of a new provider account, in the auth provider: the phrase is generated,
// signed in, and stored with us only when the person chose that.
// The function is the provider's own. AuthProvider (auth.tsx) calls buildCustodyChoice on every
// render, so it closes over that render. No state, no hook and no client is created here.
// Imported only by auth.tsx and the modules split out of it (tests/authModules.test.ts).
// Seams and traps: docs/internal/refactor-auth.md
import type { Dispatch, SetStateAction } from 'react';
import { phraseToSeed, deriveSigningKey, bytesToHex, generatePhrase, type SupabaseClient } from '@notes/shared';
import { trustAwareStorage } from './trustStorage';
import { adoptCustodyServer } from './devices';
import { persistStoredPhrase } from './phraseAtRest';
import { signInStamp } from './liveSignIn';
import { OAUTH_FLAG_KEY, SHOW_PHRASE_ONCE_KEY, switchWouldWipe, patchCachedCustodial } from './authStorage';
import { logAuthEvent } from './authDiag';
import { withBackendNetworkAllowed } from './localOnly';
import type { buildHandshake } from './authHandshake';
import type { AuthState } from './auth';

/** `completeCustodyChoice` for this render of the provider. */
export function buildCustodyChoice(deps: {
  auth: AuthState;
  sessionRef: { current: { accessToken: string; authUid: string } | null };
  setAuth: Dispatch<SetStateAction<AuthState>>;
  askAccountSwitch: () => Promise<boolean>;
  authenticateWithPhrase: ReturnType<typeof buildHandshake>['authenticateWithPhrase'];
  supabase: SupabaseClient;
}) {
  const {
    auth,
    sessionRef,
    setAuth,
    askAccountSwitch,
    authenticateWithPhrase,
    supabase,
  } = deps;

  /**
   * Complete the custody choice for a new OAuth user.
   * Called from the KeyCustodyChoice onboarding component.
   * Spec: docs/contrib/custodial-key-spec.md (server encrypts the phrase with AES-256-GCM, key held outside the database)
   */
  async function completeCustodyChoice(
    choice: 'custodial' | 'self-custody',
    words: 12 | 24 = 12,
  ): Promise<{ ok: true; phrase: string } | { ok: false; error: string }> {
    return withBackendNetworkAllowed(async () => {
    if (auth.status !== 'oauth_custody_choice') {
      return { ok: false, error: 'Not in custody choice state.' };
    }
    const { accessToken, authUid } = auth;
    const isCustodial = choice === 'custodial';
    // Before the first await: the Back button signs out from this screen.
    const startedAt = signInStamp();

    try {
      // The length is the person's choice on the self-custody path; a
      // custodial account keeps the default (phrase-change.md, 2.2).
      const phrase = generatePhrase(isCustodial ? 12 : words);
      // A phrase generated this second owns nothing, so this asks
      // whether the account already on the device may be cleared. An
      // empty error is a decline rather than a failure: the choice
      // screen stays as it was and says nothing.
      if (await switchWouldWipe(phrase) && !(await askAccountSwitch())) {
        return { ok: false, error: '' };
      }
      // Pass the OAuth session explicitly so _authenticateWithPhrase
      // never falls through to signInAnonymously (#131). The phrase was
      // generated this second, so this is a fresh vault: seed during
      // authentication instead of after the first sync round trip.
      //
      // Self-custody until the server confirms it holds the phrase. The
      // custodial flag says the account can be recovered without the
      // phrase, and a flag raised before a store that then fails leaves
      // that claim on the device with nothing behind it: the phrase is
      // never shown and the sign-out reminder stays quiet. The store needs
      // the linked pubkey this call creates, so the order cannot be the
      // other way round; the flag is raised below, after the store, the
      // way adoptCustody in authCustody.ts does it.
      const authenticated = await authenticateWithPhrase(phrase, 'oauth', false, {
        accessToken,
        authUid,
      }, true, undefined, startedAt, true);
      // A swallowed call (mutex held by a concurrent handshake) must not
      // read as success: sessionRef would still carry the OTHER
      // handshake's token, and the store-custodial-phrase call below
      // derives its target account from exactly that token - overwriting
      // an unrelated account's custodial phrase with this one and
      // locking that account out of 1-click sign-in permanently.
      if (!authenticated) {
        throw new Error('Sign-in is already in progress. Please try again.');
      }
      logAuthEvent('auth:phrase-persisted', { by: 'oauth-custody' });
      await persistStoredPhrase(phrase);
      trustAwareStorage.setItem(OAUTH_FLAG_KEY, '1');

      if (isCustodial) {
        // Store phrase server-side for 1-click sign-in on future devices.
        // Use the refreshed access token from sessionRef (link-pubkey may
        // have triggered a session refresh during authenticateWithPhrase).
        const storeToken = sessionRef.current?.accessToken ?? accessToken;
        const storeUid = sessionRef.current?.authUid ?? authUid;
        // link-pubkey ran inside authenticateWithPhrase above, so the
        // pubkey is linked and the signature the endpoint now demands
        // can be produced. Derive the signing key from the phrase
        // rather than plumbing it out of the auth state.
        // The phrase was generated this second, so it is its own account
        // (identity.ts, freshVault): its key is the account id the cache
        // and the state below are keyed on, and the server checks that the
        // stored phrase derives the account's current signing key.
        // Spec: docs/internal/plans/phrase-change.md (4.6)
        const { privateKey: storeSigningKey, publicKey: storePublicKey } = await deriveSigningKey(
          phraseToSeed(phrase),
        );
        try {
          await adoptCustodyServer({
            supabase,
            accessToken: storeToken,
            authUid: storeUid,
            // A fresh phrase is its own account (see above).
            account: bytesToHex(storePublicKey),
            signingPrivateKey: storeSigningKey,
            phrase,
          });
        } catch (storeErr) {
          // The account is self-custody, because that is what it is: the
          // server holds no phrase, so a new device has nothing to sign in
          // with but the words (#131). The choice screen is gone by now,
          // so the phrase is shown the way the self-custody branch shows
          // it, and the one copy in existence gets seen.
          trustAwareStorage.setItem(SHOW_PHRASE_ONCE_KEY, '1');
          throw new Error(
            `Failed to store custodial phrase: ${(storeErr as Error).message}`,
          );
        }
        const storedPubkey = bytesToHex(storePublicKey);
        patchCachedCustodial(storedPubkey, true);
        setAuth((prev) =>
          prev.status === 'authenticated' && prev.pubkey === storedPubkey
            ? { ...prev, isCustodial: true }
            : prev,
        );
      } else {
        // Self-custody: show phrase once so user can write it down.
        trustAwareStorage.setItem(SHOW_PHRASE_ONCE_KEY, '1');
      }

      return { ok: true, phrase };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
    });
  }

  return { completeCustodyChoice };
}
