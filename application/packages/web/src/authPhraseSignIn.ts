// The phrase sign-in of the auth provider: a phrase typed, scanned or unwrapped by the lock
// screen, the trust choice, and the one write of the phrase at rest that follows it.
// The function is the provider's own. AuthProvider (auth.tsx) calls buildPhraseSignIn on every
// render, so it closes over that render. No state, no hook and no client is created here.
// Imported only by auth.tsx and the modules split out of it.
import { isValidPhrase, type SupabaseClient } from '@notes/shared';
import { phraseSignsFor, PhraseReplacedError } from './identity';
import i18n from './i18n';
import { CaptchaRequiredError } from './sync';
import { isDemoMode } from './demo';
import { dismissMfaPrompt } from './mfaStep';
import { trustAwareStorage, isTrustedDevice, setTabTrust, setTrustedDevice } from './trustStorage';
import { holdSessionSeal, sealedName } from './sessionSeal';
import { beginLocalDataUse } from './localDataLock';
import { appLockArmed, persistStoredPhrase } from './phraseAtRest';
import { signOutFinishSettled } from './signOutFinish';
import { isLivePhrase, signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';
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
   * `freshVault` is passed only by the caller that just generated the phrase
   * (Onboarding's create flow). A wrong true re-seeds the onboarding notes
   * into an established account (deterministic ids: deleted notes return,
   * edits are overwritten), so the default is false.
   */
  async function signInWithPhrase(
    phrase: string,
    trust: boolean,
    freshVault = false,
    captchaToken?: string,
    byHand = true,
    handover?: SignInStamp & { afterLimit?: () => Promise<void> },
    syncOn?: boolean,
  ) {
    return withBackendNetworkAllowed(async () => {
    // Invariant: the demo never signs in here (a demo app lock unlock can reach it); it would claim
    // the owner marker this origin shares with the real account.
    if (isDemoMode()) {
      return { ok: false as const, error: 'Sign-in is disabled in the demo.' };
    }
    // Before the first await. The lock screen's unlock runs this in the
    // background behind an app that is already open, so a sign-out can land
    // while the key derivation and the session lookup below are still
    // running, and the authentication they lead into must not go live.
    let clearHandover: (() => void) | undefined;
    const onProviderProof = (clear: () => void) => { clearHandover = clear; };
    const startedAt = { ...(handover ?? signInStamp()), afterRegistration: persist, onProviderProof, syncOn };
    let reusesProviderLogin = false;
    const current = () => !signedOutSince(startedAt) && isLivePhrase(trimmed);
    const overtaken = () => handover !== undefined && signedOutSince(handover);
    const refused = { ok: false as const, error: i18n.t('auth:signIn.failedUnexpectedly') };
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
    if (overtaken()) return refused;
    // Before the session lookup below: the phrase opens the session the app
    // lock sealed (sessionSeal.ts). It seals only once this sign-in is live.
    const releaseOpener = holdSessionSeal(trimmed, 'open');
    const priorTrust = isTrustedDevice();
    let keepTrust = false;
    let parked = false;
    const generation = ++userAuthGen.current;
    const finishUse = beginLocalDataUse();
    try {
      // Mark this as a user-initiated sign-in so a still-pending OAuth
      // hydration aborts instead of signing out / setAuth-ing over the
      // handshake this call is about to run. See userAuthGen.
      dismissMfaPrompt();
      setTabTrust(trust);
      // Keep a live OAuth session when this phrase belongs to it (branch (b)
      // of hydrateFromOAuthSession): without it a device that held another
      // vault signs that session out and falls to signInAnonymously, splitting
      // one pubkey across two auth users. Reused only when the session's
      // pubkey is the phrase's, so another vault's phrase never re-points a
      // live OAuth account at a different vault.
      let oauthSession: { accessToken: string; authUid: string } | undefined;
      // The session reused is a provider login's (not a connected account's
      // phrase session): this is that account signing in, so it signs in as
      // the provider login it is, and its custody stays as the server says.
      // The unlock of a locked custodial device runs here.
      try {
        const { data } = await supabase.auth.getSession();
        const session = data.session;
        // The phrase signs for the account this session carries: its own key
        // until a phrase change, the device's record or the server after one.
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
        // Offline or an unreadable session: take the plain phrase path
        // rather than block sign-in.
      }
      // A provider login whose session the app lock sealed, and that this
      // phrase does not open: the phrase holds no credential of that login,
      // so a mint would make an anonymous user. It takes the provider path
      // ("OAuth session lost", sign in with the provider again) instead.
      const sealedProviderLost = !oauthSession && trustAwareStorage.getItem(OAUTH_FLAG_KEY) === '1'
        && trustAwareStorage.getItem(AUTH_STORAGE_KEY) === null
        && (() => { try { return localStorage.getItem(sealedName(AUTH_STORAGE_KEY)) !== null; } catch { return false; } })();
      if (sealedProviderLost) logAuthEvent('auth:sealed-provider-session-unopened');

      // A fresh vault seeds its onboarding notes during authentication
      // (see _authenticateWithPhrase). NotesView's post-pull seed gate
      // still consumes the phraseImport marker separately - that gate is
      // safe because it runs after the pull, when the client knows
      // whether the server actually had data.
      if (overtaken()) return refused;
      const ran = await authenticateWithPhrase(trimmed, reusesProviderLogin || sealedProviderLost ? 'oauth' : 'phrase', reusesProviderLogin ? undefined : false, oauthSession, freshVault, captchaToken, startedAt, byHand);
      if (overtaken()) return refused;
      // A swallowed call (another handshake holds the mutex) must not read
      // as success: the persist below would write over that handshake's
      // account, and the QR or domain-move confirm would close over nothing.
      if (ran === 'skipped') {
        return {
          ok: false as const,
          error: 'Sign-in is already in progress. Please try again.',
        };
      }
      if (ran === 'device_limit_reached') {
        keepTrust = true;
        parked = true;
        return { ok: true as const, parked };
      }
      if (ran !== 'authenticated' || !current()) return refused;
      keepTrust = true;
      await persist();
      if (!current()) return refused;
      return { ok: true as const };
    } catch (err) {
      if (overtaken()) return refused;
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
      const message = (err as Error).message;
      if (message === 'share_inbox_not_cleared') {
        console.warn('[auth] sign-in failure:', message);
        return {
          ok: false as const,
          error: i18n.t('auth:signIn.failedUnexpectedly'),
          captchaRequired: false,
        };
      }
      return {
        ok: false as const,
        error: message,
        captchaRequired: err instanceof CaptchaRequiredError,
      };
    } finally {
      releaseOpener();
      if (!keepTrust && generation === userAuthGen.current && !signedOutSince(startedAt)) setTabTrust(priorTrust);
      finishUse();
    }

    async function persist() {
      if (!current()) return;
      setTrustedDevice(trust);
      // Persist as a wrapped envelope, unless the app lock is armed: arming
      // strips the stored copy, and writing it back on the post-unlock
      // sign-in would silently undo the lock. The phrase then stays in
      // memory and the next boot goes through the lock screen (appLockArmed).
      if (appLockArmed()) {
        logAuthEvent('auth:phrase-persist-skipped-applock');
      } else {
        // Named because a write landing here AFTER a sign-out is how an
        // install ends up holding a phrase it is not using, and the log is
        // the only place that race is visible.
        logAuthEvent('auth:phrase-persisted', { by: 'authenticate' });
        const saved = await persistStoredPhrase(trimmed, { startedAt });
        if (!current()) return;
        if (saved) clearHandover?.();
      }
      // A phrase-sign-in clears any stale OAuth flag - someone can
      // legitimately sign out of OAuth and back in with the phrase, and
      // we want the sign-out reminder to come back. A provider login that
      // reused its own session keeps it.
      if (reusesProviderLogin) trustAwareStorage.setItem(OAUTH_FLAG_KEY, '1');
      else trustAwareStorage.removeItem(OAUTH_FLAG_KEY);
      if (parked && current()) await handover?.afterLimit?.();
    }
    });
  }

  return { signInWithPhrase };
}
