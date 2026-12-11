// Session lookup, behind-clock refresh and phrase-credential / anonymous re-mint for authHandshake.ts.
// No state, no hook and no client is created here. Imported only by authHandshake.ts.
import { deriveAuthPassword, authEmailForPubkey } from '@notes/shared';
import { clearIdentityBinding, PhraseReplacedError, resolveSigningKey } from '../identity';
import { isRateLimitError, CaptchaRequiredError, RateLimitedError } from '../sync';
import { mfaSessionIdentity } from '../mfaStep';
import { trustAwareStorage } from '../trustStorage';
import { storedAccessToken } from '../credentialCopies';
import { jwtPayloadPubkey, sessionBelongsElsewhere, jwtPayloadAal } from '../authStorage';
import { logAuthEvent } from '../authDiag';
import type { EstablishHandshakeSessionArgs, HandshakeLinkedUser, HandshakeSessionHelpers } from './types';

export async function establishHandshakeSession(
  args: EstablishHandshakeSessionArgs,
): Promise<HandshakeSessionHelpers> {
  const {
    supabase,
    AUTH_STORAGE_KEY,
    pubkey,
    seed,
    signingPubkey,
    signingPrivateKey,
    identity,
    method,
    oauthSession,
    freshVault,
    captchaToken,
    localOnlyOpts,
    holdOwnRefusals,
    sessionState,
  } = args;

  // A refresh that failed on the network answers no session, and auth-js keeps the stored
  // one. If that one passed a two-factor code for this vault, a mint would replace it with
  // an unverified one and ask again, so the pass fails as an offline pass does: this returns
  // the error to throw, or null when a mint may go ahead.
  const verifiedSessionKept = (readError: { name?: string; message?: string } | null): Error | null => {
    if (readError?.name !== 'AuthRetryableFetchError') return null;
    const stored = trustAwareStorage.getItem(AUTH_STORAGE_KEY);
    const storedToken = stored ? storedAccessToken(stored) : null;
    if (!storedToken || jwtPayloadAal(storedToken) !== 'aal2' || jwtPayloadPubkey(storedToken) !== pubkey) return null;
    logAuthEvent('auth:verified-session-kept');
    return new Error(`Sign-in failed: ${readError.message}`);
  };

  // auth-js judges expiry by the device clock, so with a clock behind it never refreshes and
  // getUser() sends a token the server refuses (403 bad_jwt). One forced refresh keeps the
  // session, its two-factor level and its server row. 'kept': this vault's session, to link.
  // 'refused': a verdict. 'unsettled': no verdict (network, 429, a discarded refresh, another
  // session now stored): nothing is adopted and nothing is signed out.
  const refreshRefusedToken = async (
    status: number,
    cachedUserId: string,
    cachedToken: string,
  ): Promise<'kept' | 'refused' | 'unsettled'> => {
    // A refusal concerns the token it was about. When storage holds
    // another one by then (another tab signed in meanwhile), the sign-out
    // that follows a refusal would revoke that healthy session instead.
    const refusedFor = (token: string): 'refused' | 'unsettled' => {
      const stored = trustAwareStorage.getItem(AUTH_STORAGE_KEY);
      const storedToken = stored ? storedAccessToken(stored) : null;
      return storedToken && storedToken !== token ? 'unsettled' : 'refused';
    };
    try {
      const refreshed = await supabase.auth.refreshSession();
      if (refreshed.error) {
        const refreshStatus = (refreshed.error as { status?: number }).status;
        const refused =
          refreshed.error.name === 'AuthSessionMissingError' ||
          (refreshed.error.name === 'AuthApiError' &&
            (refreshStatus === 400 || refreshStatus === 401 || refreshStatus === 403));
        return refused ? refusedFor(cachedToken) : 'unsettled';
      }
      const session = refreshed.data?.session;
      if (!session?.access_token || session.user?.id !== cachedUserId || sessionBelongsElsewhere(session, pubkey)) {
        return 'unsettled';
      }
      const { data: again, error: againError } = await supabase.auth.getUser();
      const againStatus = (againError as { status?: number } | null)?.status;
      if (againError?.name === 'AuthApiError' && (againStatus === 401 || againStatus === 403)) {
        return refusedFor(session.access_token);
      }
      logAuthEvent('auth:getUser-refused-refreshed', { status, recheck: againError?.name ?? 'ok' });
      // A recheck that never reached the server is no verdict on the
      // session the refresh just returned, as the unreachable branch below.
      sessionState.authUid = session.user.id;
      sessionState.accessToken = session.access_token;
      sessionState.linkedUser = !againError && again.user?.id === session.user.id ? again.user : session.user;
      return 'kept';
    } catch {
      return 'unsettled';
    }
  };

  if (oauthSession) {
    // Trust the caller - session was already validated by getUser()
    // in hydrateFromOAuthSession or completeCustodyChoice.
    sessionState.authUid = oauthSession.authUid;
    sessionState.accessToken = oauthSession.accessToken;
  } else {
    const cached = await supabase.auth.getSession();
    if (cached.data.session && sessionBelongsElsewhere(cached.data.session, pubkey)) {
      // Another account's login, typically a provider login whose
      // two-factor prompt was dismissed. Linking through it would bind
      // this vault to that account, so it ends and a session is minted
      // from the phrase below. The OAuth method gets the same check: its
      // flag is set only after its own link, so its own session carries
      // the claim, and without one the boot stops at "session lost".
      logAuthEvent('auth:foreign-session-dropped');
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    } else if (cached.data.session) {
      // Validate the cached session is still live server-side (user may
      // have been deleted via dashboard purge, etc).
      const { data: userCheck, error: userCheckError } =
        await supabase.auth.getUser();
      const checkStatus = (userCheckError as { status?: number } | null)
        ?.status;
      if (!userCheckError && userCheck.user?.id) {
        sessionState.authUid = userCheck.user.id;
        sessionState.accessToken = cached.data.session.access_token;
        sessionState.linkedUser = userCheck.user;
      } else if (userCheckError?.name === 'AuthSessionMissingError') {
        // The session vanished between getSession and getUser (a
        // concurrent sign-out or wipe won the race - seen when HMR
        // revalidations overlap). Nothing left to revoke; fall
        // through to the no-session handling below.
        logAuthEvent('auth:getUser-session-missing');
      } else if (
        userCheckError?.name === 'AuthApiError' &&
        (checkStatus === 401 || checkStatus === 403)
      ) {
        const outcome = await refreshRefusedToken(
          checkStatus,
          cached.data.session.user.id,
          cached.data.session.access_token,
        );
        if (outcome === 'unsettled') {
          // No verdict either way: fail this attempt as an offline pass
          // does, keep whatever storage holds, and let the next one ask.
          logAuthEvent('auth:getUser-refused-unsettled', { status: checkStatus });
          throw new Error('Sign-in failed: the session could not be checked.');
        }
        if (outcome === 'refused') {
          // The ONLY branch that may destroy a session: an explicit server "no" (user purged,
          // session revoked, banned). An allowlist on purpose: a 429 (AuthApiError, not
          // retryable in auth-js) or an unparseable proxy page (AuthUnknownError) must never
          // land here and destroy a healthy session.
          logAuthEvent('auth:getUser-failed', {
            name: userCheckError.name,
            status: checkStatus,
            code: (userCheckError as { code?: string } | null)?.code,
            message: userCheckError.message,
          });
          await supabase.auth.signOut({ scope: 'local' });
        }
      } else {
        // Anything else (network failure, 5xx, 429, an unparseable response) is no verdict on
        // the session, as with sync's claim gate. Proceed on the cached session: later calls
        // handle their own failures, and a really dead session escalates through the claim
        // gate. A wipe here would destroy a healthy session on a transient NetworkError.
        logAuthEvent('auth:getUser-unreachable', {
          name: userCheckError?.name,
          status: checkStatus,
          message: userCheckError?.message,
        });
        sessionState.authUid = cached.data.session.user.id;
        sessionState.accessToken = cached.data.session.access_token;
        sessionState.linkedUser = cached.data.session.user;
      }
    } else {
      logAuthEvent('auth:no-cached-session', {
        name: cached.error?.name,
        message: cached.error?.message,
      });
      const kept = verifiedSessionKept(cached.error);
      if (kept) throw kept;
    }
  }

  // Mint a provably fresh session from the phrase. Returning users take the password grant
  // against the credential link-pubkey attached (one request, no new auth user, the roomy
  // password cap instead of the tight per-IP anonymous one); new accounts, accounts without
  // the credential and the provider-toggle-off window fall through to an anonymous mint.
  // Throws on a definitive refusal; callers set mintedThisPass. The stale-token retry reuses it.
  const remintSession = async (): Promise<{ authUid: string; accessToken: string; user: HandshakeLinkedUser | undefined }> => {
    holdOwnRefusals();
    if (!freshVault && !localOnlyOpts?.skipPasswordRemint) {
      // Skipped when the caller KNOWS the vault is brand new: the
      // credential cannot exist yet, so the grant would be a guaranteed
      // 400.
      const { data: pwData, error: pwError } =
        await supabase.auth.signInWithPassword({
          email: authEmailForPubkey(pubkey),
          password: deriveAuthPassword(seed),
          ...(captchaToken ? { options: { captchaToken } } : {}),
        });
      if (!pwError && pwData.session?.user?.id && pwData.session.access_token) {
        return {
          authUid: pwData.session.user.id,
          accessToken: pwData.session.access_token,
          user: pwData.session.user,
        };
      }
      const pwCode = (pwError as { code?: string } | null)?.code ?? '';
      // Same taxonomy as the anonymous path below, same reasons.
      if (pwCode === 'captcha_failed' || /captcha/i.test(pwError?.message ?? '')) {
        throw new CaptchaRequiredError();
      }
      if (isRateLimitError(pwError)) {
        throw new RateLimitedError(
          `Sign-in failed: ${pwError?.message ?? 'rate limit reached'}`,
        );
      }
      // Invariant: only invalid_credentials or email_provider_disabled reach the anonymous mint, or a
      // banned user re-enters through a fresh identity.
      if (pwCode !== 'invalid_credentials' && pwCode !== 'email_provider_disabled') {
        throw new Error(
          `Sign-in failed: ${pwError?.message ?? 'no session returned'}`,
        );
      }
      // The credential is refused. A phrase its account replaced, or of an account deleted
      // after a change, never gets an account of its own, so the server is asked before an
      // anonymous user exists (the answer is remembered for a minute).
      // No answer (a blip, a 503) takes the anonymous mint, where link-pubkey refuses a replaced
      // key; failing here would cost an account with no stored credential its re-mint for nothing.
      if (pwCode === 'invalid_credentials' && identity.source === 'own') {
        const answer = await resolveSigningKey(supabase, signingPubkey, signingPrivateKey);
        if (answer?.status === 'retired' || answer?.status === 'deleted') throw new PhraseReplacedError(answer.status);
        if (answer?.status === 'current') throw new Error('Sign-in failed: the account of this phrase is not the one this device holds.');
      }
      // The record of a phrase this device adopted outlives a later change
      // made elsewhere: the account changed its phrase again, and the
      // server says so the same way.
      // A retired phrase keeps its record: it still signed for this account,
      // and the screen of a replaced phrase finds the account's notes by it.
      // A deleted account takes it.
      if (pwCode === 'invalid_credentials' && identity.source === 'record') {
        const answer = await resolveSigningKey(supabase, signingPubkey, signingPrivateKey);
        if (answer?.status === 'retired' || answer?.status === 'deleted') {
          if (answer.status === 'deleted') await clearIdentityBinding();
          throw new PhraseReplacedError(answer.status);
        }
      }
    }

    const { data: signInData, error: signInError } =
      await supabase.auth.signInAnonymously(
        captchaToken ? { options: { captchaToken } } : undefined,
      );
    if (
      signInError ||
      !signInData.session?.user?.id ||
      !signInData.session.access_token
    ) {
      // A CAPTCHA rejection is a definitive server response: with Attack Protection on, a
      // tokenless re-mint is refused and only an interactive sign-in with the widget recovers.
      // A SessionExpiredError lets callers tell "needs re-auth" from "offline".
      const code = (signInError as { code?: string } | null)?.code ?? '';
      if (code === 'captcha_failed' || /captcha/i.test(signInError?.message ?? '')) {
        // CaptchaRequiredError extends SessionExpiredError, so background revalidation treats
        // it as "needs re-auth", and the sign-in screen narrows to it to mount the Turnstile
        // widget. GoTrue answers this only when the dashboard CAPTCHA toggle is on by mistake;
        // the real gate is in link-pubkey.
        throw new CaptchaRequiredError();
      }
      // A quota refusal is a definitive "not now", never a definitive
      // "no" - RateLimitedError's doc in sync.ts carries the taxonomy.
      // Its own class so the background caller can back off and retry
      // instead of demoting the session to the re-auth prompt.
      if (isRateLimitError(signInError)) {
        throw new RateLimitedError(
          `Sign-in failed: ${signInError?.message ?? 'rate limit reached'}`,
        );
      }
      throw new Error(
        `Sign-in failed: ${signInError?.message ?? 'no session returned'}`,
      );
    }
    return {
      authUid: signInData.session.user.id,
      accessToken: signInData.session.access_token,
      user: signInData.session.user,
    };
  };

  if (!sessionState.authUid || !sessionState.accessToken) {
    // OAuth must never fall through to anonymous sign-in: here the OAuth session was lost, and
    // an anonymous user would bind the pubkey to the wrong uid and silently break custodial
    // phrase storage.
    if (method === 'oauth') {
      logAuthEvent('auth:oauth-session-lost');
      throw new Error(
        'OAuth session lost before pubkey link. Please sign in again.',
      );
    }
    const minted = await remintSession();
    sessionState.authUid = minted.authUid;
    sessionState.accessToken = minted.accessToken;
    sessionState.linkedUser = minted.user;
    sessionState.mintedThisPass = true;
    sessionState.createdSession = mfaSessionIdentity({ access_token: minted.accessToken, user: { id: minted.authUid } });
    sessionState.createdToken = minted.accessToken;
  }

  return { verifiedSessionKept, remintSession };
}
