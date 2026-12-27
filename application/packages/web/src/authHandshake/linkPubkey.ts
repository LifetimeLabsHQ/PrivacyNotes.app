// Pubkey claim linking, retry taxonomy and post-link claim establishment for authHandshake.ts.
// No state, no hook and no client is created here. Imported only by authHandshake.ts.
import { deriveAuthPassword, authEmailForPubkey, bytesToHex, signLinkChallenge } from '@notes/shared';
import i18n from '../i18n';
import { CaptchaRequiredError } from '../sync';
import { isMfaRefusal, MfaRequiredError, mfaSessionIdentity } from '../mfaStep';
import {
  fetchChallengeStamp,
  invokeFnWithRetry,
  readFnErrorBody,
  isStaleTokenLinkError,
  isAuthUnreachableLinkError,
  isAuthRateLimitedLinkError,
  isMissingBearerLinkError,
  type FnError,
} from '../devices';
import { clearStoredSource, detectChannel, getStoredSource } from '../campaignSource';
import { hasRecentRegistration, clearRegistrationMarker, jwtPayloadPubkey, sessionBelongsElsewhere } from '../authStorage';
import { logAuthEvent } from '../authDiag';
import type { LinkHandshakePubkeyArgs } from './types';

export async function linkHandshakePubkey(args: LinkHandshakePubkeyArgs): Promise<void> {
  const {
    supabase, withSessionLease,
    pubkey,
    deviceId,
    seed,
    signingPrivateKey,
    method,
    oauthSession,
    freshVault,
    captchaToken,
    sessionState,
    holdOwnRefusals,
    verifiedSessionKept,
    remintSession,
    failHandshake,
  } = args;

  // Fast path: a JWT that already carries this pubkey claim, while the registration marker is fresh,
  // skips link-pubkey and refreshSession (the link would write the same claim, the refresh return it).
  // Without a fresh marker the full link runs, so a claim/link divergence server-side gets repaired,
  // not trusted. No other step is sure to re-check: getUser() did not vouch for a passed OAuth session
  // or one adopted while it was unreachable, and register-device is skipped too while cached flags
  // exist. What holds is the claim itself: server-written app_metadata, which RLS reads.
  const jwtPubkey = jwtPayloadPubkey(sessionState.accessToken!);
  const needsLink = jwtPubkey !== pubkey || !hasRecentRegistration(pubkey, deviceId);

  if (needsLink) {
    // Sign `link:<uid>` with ed25519 private key. The edge function verifies
    // the signature, then writes pubkey into app_metadata (the only claim
    // RLS trusts - user_metadata is user-writable).
    //
    // Two attempts on purpose, covering the two ways this call fails
    // with a healthy-looking client (auth-session-audit section 8):
    //
    // 1. STALE TOKEN. When getUser was unreachable above we adopted the
    //    cached session's access token WITHOUT a server check (a
    //    transient error is not a verdict).
    //    That token can be dead server-side - its session revoked by a
    //    rotation-reuse, a sign-out in another tab, or an admin - while
    //    still unexpired locally, so getSession hands it over and only
    //    link-pubkey's own getUser catches it, returning 401 "invalid or
    //    expired JWT". The same answer comes for a token the session has
    //    already moved past: getUser above refreshes an expired token
    //    after the read this pass captured, and a token can expire during
    //    the retries. So the session is read again first. A newer token
    //    of this vault is the device's own session, possibly one that
    //    passed a two-factor code, and the link retries ONCE with it.
    //    Only a token that comes back unchanged, or no session, is the
    //    dead one: then mint a provably-fresh session from the phrase
    //    and retry the link ONCE. Phrase-only: an OAuth session is
    //    never re-minted.
    //
    // 2. FRESH TOKEN, TRANSIENT SERVER REFUSAL. A token minted THIS
    //    pass cannot be stale, so a 401 on it is the auth backend
    //    misfiring (a platform-side JWT rejection, seen in
    //    production), and a 503
    //    `auth_unreachable` is the function saying it could not reach
    //    auth at all. Re-minting cannot help and burns the tight
    //    anonymous cap; retry the SAME token once after a short pause.
    //
    // One extra attempt total, then the failure is real and surfaces.
    let linkError: FnError | null = null;
    let linkBody: unknown = null;
    // The credential the link attaches, which the stamped text also signs.
    const linkCredential = method === 'oauth' ? null : deriveAuthPassword(seed);
    for (let attempt = 0; attempt < 2; attempt++) {
      // The server's stamp for this token, which the signature ends in and
      // the function takes for two minutes. Asked again on every
      // attempt, with the token that attempt links with. The stamp call
      // verifies the token as the link does, so its refusal (a dead token, a
      // rate limit, a removed header) goes through the same handling below.
      // A null stamp is a function before the stamp, which takes the old
      // `link:<uid>`: the app signs that, so a deploy after the app breaks
      // no sign-in.
      let stamp: string | null = null;
      let stampFailure: { fnError?: FnError; fnBody?: unknown; message?: string } | null = null;
      try {
        stamp = await fetchChallengeStamp(supabase, 'link-pubkey', sessionState.accessToken!, true);
      } catch (err) {
        stampFailure = err as { fnError?: FnError; fnBody?: unknown; message?: string };
      }
      const signature = stampFailure ? null
        : await signLinkChallenge(signingPrivateKey, sessionState.authUid!, stamp === null ? undefined : { stamp, authPassword: linkCredential });

      // Pass Authorization header explicitly to avoid auth-state race.
      // Phrase sessions ride the credential along with the link, so the
      // server can attach it to this auth user and every FUTURE re-mint
      // becomes a password grant instead of a fresh anonymous user. The
      // server only acts on it for anonymous, email-less users, so an
      // already-credentialed user re-linking is a no-op and OAuth
      // sessions (which never send it) are untouchable either way.
      args.requireHandover();
      const linkResult = !signature ? {
        data: null,
        error: stampFailure?.fnError ?? new Error(stampFailure?.message ?? 'link-pubkey failed: stamp_unavailable'),
      } : await invokeFnWithRetry(supabase, 'link-pubkey', {
        body: {
          pubkey,
          signature: bytesToHex(signature),
          ...(stamp === null ? {} : { stamp }),
          ...(linkCredential === null ? {} : { authPassword: linkCredential }),
          ...(captchaToken ? { captchaToken } : {}),
          // Attribution, ONLY on a brand-new vault. link-pubkey runs on
          // every sign-in (the returning-device self-heal, the 24h
          // marker refresh), so sending these unconditionally would tag
          // months-old accounts as fresh arrivals and corrupt every
          // cohort number. freshVault is true only when the phrase was
          // generated seconds ago in this onboarding flow.
          ...(freshVault
            ? { channel: detectChannel(), ...(getStoredSource() ? { source: getStoredSource() } : {}) }
            : {}),
        },
        headers: { Authorization: `Bearer ${sessionState.accessToken}` },
      });
      args.requireHandover();
      linkError = (linkResult.error as FnError | null) ?? null;
      if (!linkError) break;
      // A refused stamp call's body was read once already.
      linkBody = stampFailure ? (stampFailure.fnBody ?? null) : await readFnErrorBody(linkError);
      if (attempt > 0) break;
      // The stamp aged past its two minutes on a slow link: nothing was
      // written, and the next attempt asks for a new one.
      if ((linkBody as { error?: unknown } | null)?.error === 'stamp_invalid') continue;
      const staleVerdict = isStaleTokenLinkError(linkError, linkBody);
      if (staleVerdict && !sessionState.mintedThisPass && method !== 'oauth') {
        // Failure shape 1. A session that moved on since the capture is
        // retried as it is; a refresh that failed on the network keeps a
        // verified session of this vault (verifiedSessionKept).
        const current = await withSessionLease(() => supabase.auth.getSession());
        const now = current.data.session;
        if (now && now.access_token !== sessionState.accessToken && !sessionBelongsElsewhere(now, pubkey)) {
          logAuthEvent('auth:link-stale-token-moved-on');
          sessionState.authUid = now.user.id;
          sessionState.accessToken = now.access_token;
          sessionState.linkedUser = now.user;
          continue;
        }
        const kept = verifiedSessionKept(current.error);
        if (kept) return failHandshake(kept);
        // The cached token is dead server-side. Re-mint from the phrase
        // and retry with a token we KNOW is live; register below then
        // rides the same fresh session.
        logAuthEvent('auth:link-stale-token-remint');
        const minted = await remintSession();
        sessionState.authUid = minted.authUid;
        sessionState.accessToken = minted.accessToken;
        sessionState.linkedUser = minted.user;
        sessionState.mintedThisPass = true;
        sessionState.createdSession = mfaSessionIdentity({ access_token: minted.accessToken, user: { id: minted.authUid } });
        sessionState.createdToken = minted.accessToken;
        continue;
      }
      // A rate limit is the one refusal that must NOT be retried: the
      // backend reached us and asked for less traffic, so another attempt
      // a second later spends more of the same allowance and delays the
      // moment it clears.
      if (isAuthRateLimitedLinkError(linkError, linkBody)) break;
      if (staleVerdict || isAuthUnreachableLinkError(linkError, linkBody)) {
        // Failure shape 2: the token cannot be stale (fresh mint or
        // OAuth), so the refusal is the auth backend misfiring. Same
        // token, one more try.
        logAuthEvent('auth:link-transient-retry', {
          status: linkError.context?.status,
        });
        await new Promise((resolve) => setTimeout(resolve, 1200));
        continue;
      }
      break;
    }
    if (linkError) {
      // The web-only Turnstile gate refused: no token, or a spent or
      // invalid one. Deliberately NOT failHandshake - the session stays
      // cached, so the retry that carries a fresh token resumes at the
      // cached-session path above and re-invokes only this link instead
      // of minting a second anonymous user against the per-IP cap.
      const fnCode = (linkBody as { error?: string } | null)?.error;
      if (fnCode === 'captcha_required' || fnCode === 'captcha_failed') {
        throw new CaptchaRequiredError();
      }
      // Admin flipped the abuse-watchdog kill switch: new phrase
      // links are refused server-side. Readable copy instead of the
      // raw function error - onboarding shows this string as-is.
      if (fnCode === 'signups_paused') {
        return failHandshake(new Error(i18n.t('auth:signIn.signupsPaused')));
      }
      // The server refuses phrases that are printed in public. A current
      // client stops these before the network; this reaches a person when
      // the server list is newer than the client's.
      if (fnCode === 'phrase_refused') {
        return failHandshake(new Error(i18n.t('auth:signIn.publicPhrase')));
      }
      // A provider login with no note but a live device (beta #181 item 2):
      // the app offered a new phrase, and the server keeps the key the
      // device holds. The raw function error told the person nothing.
      if (fnCode === 'account_key_in_use') {
        return failHandshake(new Error(i18n.t('auth:signIn.accountKeyInUse')));
      }
      // Same treatment as the pause above: the raw function error says
      // nothing a person can act on, and waiting is the whole answer.
      if (fnCode === 'auth_rate_limited') {
        logAuthEvent('auth:link-rate-limited');
        return failHandshake(new Error(i18n.t('auth:signIn.rateLimited')));
      }
      // The link call carried no Authorization header, which this client
      // cannot do: it sets one explicitly, from a token already proven
      // non-empty. Something on the device or the network removed it, and
      // a content filter with HTTPS filtering is the known cause.
      //
      // Neither failHandshake nor a retry fits. The session is healthy, so
      // dropping it only spends another anonymous mint against the per-IP
      // cap, and enough attempts turn the real cause into a rate-limit
      // message that points somewhere else. The registration marker still
      // has to go: leaving a fresh one lets the next attempt take the fast
      // path and skip the very link that is failing, which reads as a
      // signed-in app that never syncs.
      if (isMissingBearerLinkError(linkError, linkBody)) {
        logAuthEvent('auth:link-bearer-stripped');
        clearRegistrationMarker();
        throw new Error(i18n.t('auth:signIn.authHeaderStripped'));
      }
      if (isMfaRefusal(linkBody)) {
        clearRegistrationMarker();
        throw new MfaRequiredError();
      }
      const detail = linkBody ? `${linkError.message} - ${JSON.stringify(linkBody)}` : linkError.message;
      return failHandshake(new Error(`link-pubkey failed: ${detail}`));
    }

    // The two words reached the server (or this was not a signup).
    // Either way this tab is done carrying them, and the promise is
    // that nothing durable is left on the app host.
    if (freshVault) clearStoredSource();

    // Pick up the new claim. The linked auth user decides how:
    // - No credential yet (anonymous, no email, or unknown): the link
    //   can attach one, which SETS A PASSWORD on this auth user, and
    //   GoTrue revokes the user's refresh tokens on any password change
    //   - the anonymous session this handshake is holding dies with it.
    //   refreshSession() then comes back "Refresh Token Not Found"
    //   (broke every first-attach boot in live testing), so mint the
    //   post-link session with the credential itself. When the attach
    //   did NOT take (old function still deployed, provider toggle off,
    //   or the email already lives on another auth user), the grant
    //   fails or signs in to the auth user that holds the credential; a
    //   failed grant leaves the refreshSession() fallback, and this
    //   session's refresh token was never revoked.
    // - Credential already held: the link sets no password, so this
    //   session goes on. A grant would replace it with a new session at
    //   the first assurance level and ask a two-factor user for a code
    //   on every daily link. It is kept as it is when its token already
    //   carries this vault's claim, and refreshed when it does not.
    // - OAuth: no credential, no password change, plain refresh.
    const holdsCredential = Boolean(sessionState.linkedUser?.email) || sessionState.linkedUser?.is_anonymous === false;
    let sessionEstablished = false;
    if (method !== 'oauth' && !oauthSession) {
      if (!holdsCredential) {
        args.requireHandover();
        holdOwnRefusals();
        const { data: postLink, error: postLinkErr } =
          await withSessionLease(() => supabase.auth.signInWithPassword({
            email: authEmailForPubkey(pubkey),
            password: deriveAuthPassword(seed),
          }));
        if (!postLinkErr && postLink.session?.access_token) {
          const prior = sessionState.createdToken;
          const priorUid = sessionState.authUid;
          sessionState.mintedThisPass = true;
          sessionState.accessToken = postLink.session.access_token;
          sessionState.authUid = postLink.session.user.id;
          sessionEstablished = true;
          sessionState.createdSession = mfaSessionIdentity(postLink.session);
          sessionState.createdToken = postLink.session.access_token;
          // A different login held the credential. Retire only this pass's provisional session.
          if (prior && priorUid && priorUid !== sessionState.authUid && prior !== sessionState.createdToken) {
            void Promise.resolve().then(() => supabase.auth.admin.signOut(prior, 'local')).catch(() => {});
          }
        }
      } else if (jwtPayloadPubkey(sessionState.accessToken!) === pubkey) {
        sessionEstablished = true;
      }
    }
    if (!sessionEstablished) {
      args.requireHandover();
      const { error: refreshError } = await withSessionLease(() => supabase.auth.refreshSession());
      if (refreshError) return failHandshake(new Error(`Session refresh failed: ${refreshError.message}`));

      // The refreshed session has a new access token - use that for the
      // device-registration call (and stash it for any future retry).
      const { data: refreshed } = await withSessionLease(() => supabase.auth.getSession());
      sessionState.accessToken = refreshed.session?.access_token ?? sessionState.accessToken;
    }
  }
}
