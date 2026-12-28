// The custody choice of a new provider account, in the auth provider: the phrase is generated,
// signed in, and stored with us only when the person chose that.
// The function is the provider's own. AuthProvider (auth.tsx) calls buildCustodyChoice on every
// render, so it closes over that render.
// Imported only by auth.tsx and the modules split out of it.
import type { Dispatch, SetStateAction } from 'react';
import { generatePhrase, type SupabaseClient } from '@notes/shared';
import { isTrustedDevice, setTrustedDevice, tabSecrets, trustAwareStorage } from './trustStorage';
import { adoptCustodyServer } from './devices';
import { persistStoredPhrase } from './phraseAtRest';
import { isLivePhrase, signedOutSince, signInStamp } from './liveSignIn';
import {
  OAUTH_FLAG_KEY,
  SHOW_PHRASE_ONCE_KEY,
  getPendingCustodyPhrase,
  patchCachedCustodial,
  setPendingCustodyPhrase,
  switchWouldWipe,
  takePendingCustodyPhrase,
} from './authStorage';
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
   * Server encrypts the phrase with AES-256-GCM, key held outside the database.
   */
  async function completeCustodyChoice(
    choice: 'custodial' | 'self-custody',
    words: 12 | 24 = 12,
    syncOn?: boolean,
  ): Promise<{ ok: true; phrase: string } | { ok: false; error: string }> {
    return withBackendNetworkAllowed(async () => {
    if (auth.status !== 'oauth_custody_choice') {
      return { ok: false, error: 'Not in custody choice state.' };
    }
    const { accessToken, authUid } = auth;
    const isCustodial = choice === 'custodial';
    // Before the first await: the Back button signs out from this screen.
    const startedAt = { ...signInStamp(), syncOn };

    try {
      // The length is the person's choice on the self-custody path; a
      // custodial account keeps the default (phrase-change.md, 2.2).
      const retry = getPendingCustodyPhrase(auth)?.phrase;
      if (retry && !isLivePhrase(retry)) throw new Error('');
      const phrase = retry ?? generatePhrase(isCustodial ? 12 : words);
      // A phrase generated this second owns nothing, so this asks
      // whether the account already on the device may be cleared. An
      // empty error is a decline rather than a failure: the choice
      // screen stays as it was and says nothing.
      if (await switchWouldWipe(phrase) && !(await askAccountSwitch())) {
        return { ok: false, error: '' };
      }
      const requireLive = () => {
        if (signedOutSince(startedAt) || !isLivePhrase(phrase)) throw new Error('');
      };
      let storeFailure = '';
      // Only a registered handshake can run this callback. A skipped attempt
      // must never store its words against another sign-in's session.
      const authenticated = await authenticateWithPhrase(phrase, 'oauth', false, {
        accessToken: retry && sessionRef.current?.authUid === authUid ? sessionRef.current.accessToken : accessToken,
        authUid,
        async finishCustody(registered) {
          requireLive();
          setTrustedDevice(isTrustedDevice());
          trustAwareStorage.setItem(SHOW_PHRASE_ONCE_KEY, registered.pubkey);
          if (trustAwareStorage.getItem(SHOW_PHRASE_ONCE_KEY) !== registered.pubkey) {
            tabSecrets.setItem(SHOW_PHRASE_ONCE_KEY, registered.pubkey);
          }
          const saved = await persistStoredPhrase(phrase, { startedAt });
          requireLive();
          if (saved) logAuthEvent('auth:phrase-persisted', { by: 'oauth-custody' });
          trustAwareStorage.setItem(OAUTH_FLAG_KEY, '1');

          if (isCustodial) {
            try {
              // Linking can refresh the token. Use the key and account the
              // handshake proved, while it still owns the session.
              await adoptCustodyServer({
                supabase,
                accessToken: sessionRef.current?.accessToken ?? accessToken,
                authUid: sessionRef.current?.authUid ?? authUid,
                account: registered.pubkey,
                signingPrivateKey: registered.signingPrivateKey,
                phrase,
              });
            } catch (storeErr) {
              requireLive();
              setPendingCustodyPhrase(auth, phrase, registered.pubkey);
              storeFailure = `Failed to store custodial phrase: ${storeErr instanceof Error ? storeErr.message : String(storeErr)}`;
              return;
            }
            requireLive();
            if (trustAwareStorage.getItem(SHOW_PHRASE_ONCE_KEY) === registered.pubkey) {
              trustAwareStorage.removeItem(SHOW_PHRASE_ONCE_KEY);
            }
            patchCachedCustodial(registered.pubkey, true);
          }
          takePendingCustodyPhrase(auth);
          setAuth(isCustodial ? { ...registered, isCustodial: true } : registered);
        },
      }, true, undefined, startedAt, true);
      if (authenticated !== 'authenticated') {
        throw new Error('Sign-in is already in progress. Please try again.');
      }
      requireLive();
      if (storeFailure) return { ok: false, error: storeFailure };
      return { ok: true, phrase };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
    });
  }

  return { completeCustodyChoice };
}
