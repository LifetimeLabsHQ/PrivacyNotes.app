// The phrase sign-in of the auth provider: a phrase typed, scanned or unwrapped by the lock
// screen, the trust choice, and the one write of the phrase at rest that follows it.
// The function is the provider's own. AuthProvider (auth.tsx) calls buildPhraseSignIn on every
// render, so it closes over that render. No state, no hook and no client is created here.
// Imported only by auth.tsx and the modules split out of it (tests/authModules.test.ts).
// Seams and traps: docs/internal/refactor-auth.md
import { isValidPhrase, type SupabaseClient } from '@notes/shared';
import { phraseSignsFor, PhraseReplacedError } from './identity';
import i18n from './i18n';
import { CaptchaRequiredError } from './sync';
import { isDemoMode } from './demo';
import { dismissMfaPrompt } from './mfaStep';
import { trustAwareStorage, setTrustedDevice } from './trustStorage';
import { holdSessionSeal, sealedName } from './sessionSeal';
import { holdLocalDataLock } from './localDataLock';
import { appLockArmed, persistStoredPhrase } from './phraseAtRest';
import { signOutFinishSettled } from './signOutFinish';
import { signInStamp } from './liveSignIn';
import { OAUTH_FLAG_KEY, jwtPayloadPubkey, jwtPayloadAal } from './authStorage';
import { logAuthEvent } from './authDiag';
import { isRefusedPhrase } from './refusedPhrases';
import { withBackendNetworkAllowed } from './localOnly';
import type { buildHandshake } from './authHandshake';
import type { buildReplacedState } from './authPhraseReplaced';

/** `signInWithPhrase` for this render of the provider. */
export function buildPhraseSignIn(deps: {
  userAuthGen: { current: number };
  authenticateWithPhrase: ReturnType<typeof buildHandshake>['authenticateWithPhrase'];
  enterPhraseReplacedFor: ReturnType<typeof buildReplacedState>['enterPhraseReplacedFor'];
  supabase: SupabaseClient;
  AUTH_STORAGE_KEY: string;
}) {
  const {
    userAuthGen,
    authenticateWithPhrase,
    enterPhraseReplacedFor,
    supabase,
    AUTH_STORAGE_KEY,
  } = deps;

  /**
   * `freshVault` must be passed explicitly by the caller that knows the
   * phrase was just generated (Onboarding's create flow). It used to be
   * inferred here from the ambient `privacynotes.phraseImport` session
   * marker, which only Onboarding ever sets - so every other caller
   * (lock-screen unlock, QR sign-in, the domain-move handoff) read the
   * absent marker as "fresh vault" and re-seeded the onboarding notes
   * into an established account. The seed ids are deterministic per
   * pubkey, so that resurrected welcome notes the user had deleted and
   * overwrote edits they had made to them. The default is false so a
   * new call site can only ever be too conservative, never destructive.
   */
  async function signInWithPhrase(
    phrase: string,
    trust: boolean,
    freshVault = false,
    captchaToken?: string,
    byHand = true,
  ) {
    return withBackendNetworkAllowed(async () => {
    // The demo authenticates itself from a fixed phrase and holds no server
    // session, so every server call it could make is guarded at its own site.
    // This one is guarded here instead, because the demo can reach it: `?demo=1`
    // runs on the same origin as a real install, an app lock armed there
    // survives an in-tab refresh, and an unlock that completes before the
    // demo's own asynchronous authentication lands falls through to the
    // sign-in path. A successful call would claim the pubkey-owner marker
    // this origin shares with the real account.
    if (isDemoMode()) {
      return { ok: false as const, error: 'Sign-in is disabled in the demo.' };
    }
    // Before the first await. The lock screen's unlock runs this in the
    // background behind an app that is already open, so a sign-out can land
    // while the key derivation and the session lookup below are still
    // running, and the authentication they lead into must not go live.
    const startedAt = signInStamp();
    const trimmed = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!isValidPhrase(trimmed)) {
      return {
        ok: false as const,
        error: 'Invalid phrase. Check spelling and word order.',
      };
    }
    if (await isRefusedPhrase(trimmed)) {
      return { ok: false as const, error: i18n.t('auth:signIn.publicPhrase') };
    }
    await signOutFinishSettled();
    // Before the session lookup below: the phrase opens the session the app
    // lock sealed (sessionSeal.ts). It seals only once this sign-in is live.
    holdSessionSeal(trimmed);
    try {
      // Mark this as a user-initiated sign-in so a still-pending OAuth
      // hydration aborts instead of signing out / setAuth-ing over the
      // handshake this call is about to run. See userAuthGen.
      dismissMfaPrompt();
      userAuthGen.current++;
      // The local data lock is asked for before the flag is written, so a
      // start wipe that ends now sees this sign-in waiting and keeps the flag
      // it is about to write (localDataLock.ts).
      void holdLocalDataLock();
      // Flip the trust flag BEFORE we authenticate so every supabase-js
      // write that happens during sign-in (session row, refresh token)
      // lands in the correct backing store from the first write.
      setTrustedDevice(trust);
      // Keep a live OAuth session when this phrase belongs to it.
      //
      // hydrateFromOAuthSession branch (b) routes a self-custody OAuth
      // user here to unlock with their phrase. Passing no session made
      // _authenticateWithPhrase treat them as a phrase-only caller: on
      // a device whose PUBKEY_OWNER_KEY held a different vault,
      // wipePrior fires, the `if (!oauthSession)` guard runs
      // signOut({scope:'local'}) on the very session they just created,
      // getSession() then finds nothing, and it falls through to
      // signInAnonymously. The user signed in with Google and landed on
      // an anonymous session, with their pubkey linked to a fresh
      // auth.users row - so one pubkey spanned two accounts and
      // everything keyed on auth_uid (custodial storage, devices,
      // quotas) pointed at the anonymous one. Backlog #115.
      //
      // Deliberately narrow: the session is reused ONLY when its
      // app_metadata.pubkey already equals the pubkey this phrase
      // derives, i.e. the phrase provably belongs to the signed-in
      // account. That is exactly branch (b)'s case. Any other
      // combination (different vault's phrase typed under someone's
      // OAuth session, QR handoff, domain move) keeps the old
      // anonymous path rather than re-pointing a live OAuth account's
      // app_metadata at a different vault.
      let oauthSession: { accessToken: string; authUid: string } | undefined;
      // The session reused is a provider login's (not a connected account's
      // phrase session): this is that account signing in, so it signs in as
      // the provider login it is, and its custody stays as the server says.
      // The unlock of a locked custodial device runs here.
      // Spec: docs/internal/plans/custodial-release-hardening.md (section 3.2)
      let reusesProviderLogin = false;
      try {
        const { data } = await supabase.auth.getSession();
        const session = data.session;
        // The phrase signs for the account this session carries: its own key
        // until a phrase change, the device's record or the server after one.
        // Spec: docs/internal/plans/phrase-change.md (4.6)
        const claim = session?.access_token ? jwtPayloadPubkey(session.access_token) : null;
        const phraseIsAccount = claim !== null && (await phraseSignsFor(trimmed, claim, true));
        const provider = session?.user?.app_metadata?.provider;
        const isOAuth =
          provider === 'google' || provider === 'apple' || provider === 'github';
        // A connected account signs in as the vault's own phrase account,
        // so its session names no provider. When that session already
        // passed two-factor verification for this vault, a password grant
        // here would replace it with an unverified one and ask for a second
        // code. The server confirms the session is still live first.
        const verifiedForVault = Boolean(session?.access_token && !isOAuth &&
          jwtPayloadAal(session.access_token) === 'aal2' &&
          phraseIsAccount &&
          (await supabase.auth.getUser()).data.user?.id === session.user?.id);
        if (
          session?.access_token &&
          session.user?.id &&
          (isOAuth || verifiedForVault) &&
          phraseIsAccount
        ) {
          oauthSession = {
            accessToken: session.access_token,
            authUid: session.user.id,
          };
          reusesProviderLogin = isOAuth;
        }
      } catch {
        // Offline, unreadable session, whatever: fall back to the
        // pre-existing behaviour rather than blocking sign-in.
      }
      // A provider login whose session the app lock sealed, and that this
      // phrase does not open: the phrase holds no credential of that login,
      // so a mint would make an anonymous user. It takes the provider path
      // ("OAuth session lost", sign in with the provider again) instead.
      // Spec: docs/internal/specs/session-under-app-lock.md (section 2.4)
      const sealedProviderLost = !oauthSession && trustAwareStorage.getItem(OAUTH_FLAG_KEY) === '1'
        && trustAwareStorage.getItem(AUTH_STORAGE_KEY) === null
        && (() => { try { return localStorage.getItem(sealedName(AUTH_STORAGE_KEY)) !== null; } catch { return false; } })();
      if (sealedProviderLost) logAuthEvent('auth:sealed-provider-session-unopened');

      // A fresh vault seeds its onboarding notes during authentication
      // (see _authenticateWithPhrase). NotesView's post-pull seed gate
      // still consumes the phraseImport marker separately - that gate is
      // safe because it runs after the pull, when the client knows
      // whether the server actually had data.
      const ran = await authenticateWithPhrase(trimmed, reusesProviderLogin || sealedProviderLost ? 'oauth' : 'phrase', reusesProviderLogin ? undefined : false, oauthSession, freshVault, captchaToken, startedAt, byHand);
      // A swallowed call (mutex held by a concurrent handshake) must
      // not read as success: the persist below writes shared storage
      // over whatever that handshake is signing in, and the caller
      // would report a sign-in that never happened - the QR / domain-
      // move confirm would close over nothing. Same discipline as
      // completeCustodyChoice (v0.262.3).
      if (!ran) {
        return {
          ok: false as const,
          error: 'Sign-in is already in progress. Please try again.',
        };
      }
      // Persist as a wrapped envelope - with ONE exception. When app
      // lock is armed (the setting on and a PIN or biometric wrap
      // present), the stored copy was deliberately stripped when the
      // lock was enabled, and this call is the post-unlock re-sign-in.
      // Writing the phrase back here silently un-did the lock's whole
      // promise on the first unlock, permanently (pre-launch audit
      // 2026-08-28, finding 8). The phrase stays memory-only; the next
      // boot goes through the lock screen again, which is the promise.
      // The same test now runs on the OAuth custodial path, which
      // reaches this write too. See appLockArmed in phraseAtRest.ts.
      if (appLockArmed()) {
        logAuthEvent('auth:phrase-persist-skipped-applock');
      } else {
        // Named because a write landing here AFTER a sign-out is how an
        // install ends up holding a phrase it is not using, and the log is
        // the only place that race is visible.
        // Spec: docs/internal/plans/oauth-redirect-binding-handoff.md (section 8.8)
        logAuthEvent('auth:phrase-persisted', { by: 'authenticate' });
        await persistStoredPhrase(trimmed);
      }
      // A phrase-sign-in clears any stale OAuth flag - someone can
      // legitimately sign out of OAuth and back in with the phrase, and
      // we want the sign-out reminder to come back. A provider login that
      // reused its own session keeps it.
      if (reusesProviderLogin) trustAwareStorage.setItem(OAUTH_FLAG_KEY, '1');
      else trustAwareStorage.removeItem(OAUTH_FLAG_KEY);
      return { ok: true as const };
    } catch (err) {
      // The account replaced this phrase: the screen that asks for the new
      // one takes over, with this device's notes kept. A phrase of an account
      // deleted after a change only says so.
      if (err instanceof PhraseReplacedError) {
        if (err.status === 'deleted') return { ok: false as const, error: i18n.t('auth:phraseReplaced.accountDeleted') };
        await enterPhraseReplacedFor(trimmed, 'phrase', startedAt);
        return { ok: false as const, error: i18n.t('auth:phraseReplaced.title'), phraseReplaced: true };
      }
      // Surface "the server wants a CAPTCHA token" as a flag rather than
      // a message: the sign-in screens react to it by mounting the
      // Turnstile widget, and matching on error text would break the
      // moment the server rewords itself.
      return {
        ok: false as const,
        error: (err as Error).message,
        captchaRequired: err instanceof CaptchaRequiredError,
      };
    }
    });
  }

  return { signInWithPhrase };
}
