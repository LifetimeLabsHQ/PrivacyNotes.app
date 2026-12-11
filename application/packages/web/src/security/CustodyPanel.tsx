import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CaretDown, Check, Scales, SignIn, Vault } from '../icons';
import { PrivacyLadder } from '../PrivacyLadder';
import { isValidPhrase } from '@notes/shared';
import { PhraseWordCheck, usePhraseCheck } from './PhraseWordCheck';
import { useAuth } from '../auth';
import { SectionEyebrow, SETTINGS_HELP } from '../settingsUI';
import { isDemoMode } from '../demo';
import { MfaCancelledError } from '../mfaStep';
import { useAccountLogins } from '../accountLogins';
import { Button, ButtonRow, Callout, CompareTiles, FeedbackButton, StatusLine } from '../ui';

type Mode = 'custodial' | 'self-custody';

type OAuthProviderName = 'google' | 'apple' | 'github';
type CustodySession = {
  access_token: string;
  user: { id: string; app_metadata: Record<string, unknown> };
};
type SessionState =
  | { kind: 'loading' | 'error' | 'signedOut' | 'wrongVault' }
  | { kind: 'ready'; provider: OAuthProviderName | null; identity: string };

function sessionIdentity(session: CustodySession): string | null {
  try {
    const body = session.access_token.split('.')[1];
    if (!body) return null;
    const payload = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/'))) as { session_id?: unknown };
    return typeof payload.session_id === 'string' ? `${session.user.id}:${payload.session_id}` : null;
  } catch { return null; }
}

function classifySession(session: CustodySession | null, pubkey: string | null): SessionState {
  if (!session) return { kind: 'signedOut' };
  if (!pubkey || session.user.app_metadata.pubkey !== pubkey) return { kind: 'wrongVault' };
  const identity = sessionIdentity(session);
  if (!identity) return { kind: 'error' };
  const p = session.user.app_metadata.provider;
  return { kind: 'ready', identity, provider: p === 'google' || p === 'apple' || p === 'github' ? p : null };
}

/** Brand names, deliberately not translated. */
const PROVIDER_LABEL: Record<OAuthProviderName, string> = {
  google: 'Google',
  apple: 'Apple',
  github: 'GitHub',
};

/**
 * Both custody cards carry the same rows so neither reads as the wrong answer;
 * amber only on the move to self-custody, where lost words mean permanent loss.
 * Storing a phrase needs explicit consent and a session for this exact vault.
 * Backlog #112.
 */
export function CustodyPanel({ phrase, onReleaseCheckChange, onOpenConnectedAccounts }: {
  phrase: string;
  onReleaseCheckChange: (checking: boolean) => void;
  onOpenConnectedAccounts?: () => void;
}) {
  const { t } = useTranslation('security');
  const { t: tAuth } = useTranslation('auth');
  const { auth, supabase, releaseCustody, adoptCustody } = useAuth();
  const accountLogins = useAccountLogins();

  const [selected, setSelected] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Mode | null>(null);
  const [ladderOpen, setLadderOpen] = useState(false);
  const [sessionState, setSessionState] = useState<SessionState>({ kind: 'loading' });
  const [releaseCheck, setReleaseCheck] = useState(false);
  const sessionRead = useRef(0);
  const actionEpoch = useRef(0);
  const activeIdentity = useRef<string | null>(null);
  const alive = useRef(false);
  const working = useRef(false);
  const pubkey = auth.status === 'authenticated' ? auth.pubkey : null;
  const provider = sessionState.kind === 'ready' ? sessionState.provider : null;
  const canAdopt = sessionState.kind === 'ready' && accountLogins.canAdopt === true
    && !accountLogins.loading && !accountLogins.error;
  const adoptionBlocked = auth.status !== 'authenticated' || (!auth.isCustodial && !canAdopt);

  useEffect(() => {
    if (adoptionBlocked) setSelected((previous) => previous === 'custodial' ? null : previous);
  }, [adoptionBlocked]);

  const check = usePhraseCheck(phrase);
  const resetCheck = check.reset;
  const resetRelease = useCallback(() => {
    setReleaseCheck(false);
    resetCheck();
    onReleaseCheckChange(false);
  }, [onReleaseCheckChange, resetCheck]);

  const acceptSession = useCallback((session: CustodySession | null) => {
    const next = classifySession(session, pubkey);
    const identity = next.kind === 'ready' ? next.identity : null;
    if (activeIdentity.current !== identity) {
      actionEpoch.current++;
      working.current = false;
      setBusy(false);
      setSelected(null);
      setDone(null);
      setError(null);
      resetRelease();
    }
    activeIdentity.current = identity;
    setSessionState(next);
  }, [pubkey, resetRelease]);

  const readSession = useCallback(async () => {
    const read = ++sessionRead.current;
    setSessionState({ kind: 'loading' });
    if (isDemoMode()) { acceptSession(null); return; }
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (!alive.current || read !== sessionRead.current) return;
      if (sessionError) throw sessionError;
      acceptSession(data.session);
    } catch {
      if (alive.current && read === sessionRead.current) setSessionState({ kind: 'error' });
    }
  }, [acceptSession, supabase]);

  const phraseReady = useMemo(() => isValidPhrase(phrase), [phrase]);

  useEffect(() => {
    alive.current = true;
    if (isDemoMode()) { setSessionState({ kind: 'signedOut' }); return () => { alive.current = false; }; }
    // Subscribe before the initial read. Auth events outrank older reads,
    // and the callback never enters another SDK call under its auth lock.
    const beforeSubscription = sessionRead.current;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      sessionRead.current++;
      if (alive.current) acceptSession(session);
    });
    if (sessionRead.current === beforeSubscription) void readSession();
    return () => {
      alive.current = false;
      sessionRead.current++;
      actionEpoch.current++;
      data.subscription.unsubscribe();
    };
  }, [acceptSession, readSession, supabase]);

  if (auth.status !== 'authenticated') return null;

  const current: Mode = auth.isCustodial ? 'custodial' : 'self-custody';

  const pick = selected === 'custodial' && adoptionBlocked ? current : selected ?? current;
  const changing = pick !== current;
  const allCorrect = check.correct;
  // Adoption needs a confirmed connected account; release needs the saved phrase.
  const canConfirm = changing && phraseReady && sessionState.kind === 'ready'
    && (pick === 'custodial' ? canAdopt : releaseCheck && allCorrect);

  function reset() {
    setSelected(null);
    resetRelease();
    setError(null);
  }

  async function handleConfirm() {
    if (!canConfirm || working.current || sessionState.kind !== 'ready' || isDemoMode()) return;
    const identity = sessionState.identity;
    const requested = pick;
    const epoch = ++actionEpoch.current;
    working.current = true;
    setBusy(true);
    setError(null);
    const checkSession = async () => {
      const { data, error: sessionError } = await supabase.auth.getSession();
      const latest = classifySession(data.session, pubkey);
      if (!alive.current || epoch !== actionEpoch.current || sessionError || latest.kind !== 'ready'
        || latest.identity !== identity) throw new MfaCancelledError();
      return latest;
    };
    try {
      await checkSession();
      if (requested === 'custodial') {
        const eligibility = await accountLogins.refresh();
        const currentSession = await checkSession();
        const canStore = !eligibility.deleted && !eligibility.wrong_login && (eligibility.managed
          ? eligibility.connections.some((entry) => entry.active) : Boolean(currentSession.provider));
        if (!canStore) throw new MfaCancelledError();
      }
      // The custody action owns the fresh MFA step and rechecks this binding
      // immediately before its server call, including non-UI callers.
      const result = requested === 'custodial' ? await adoptCustody() : await releaseCustody();
      if (!alive.current || epoch !== actionEpoch.current) return;
      if (result.ok) {
        setDone(requested);
        reset();
      } else setError(result.error);
    } catch (failure) {
      if (alive.current && epoch === actionEpoch.current && !(failure instanceof MfaCancelledError)) setError(t('custody.changeFailed'));
    } finally {
      if (alive.current && epoch === actionEpoch.current) { working.current = false; setBusy(false); }
    }
  }

  const ROWS: { label: string; custodial: string; self: string }[] = [
    {
      label: t('custody.rowDevice'),
      // Legacy sessions name their provider. Managed vaults may have several
      // connected accounts and use the generic account wording instead.
      custodial: provider
        ? t('custody.rowDeviceCustodialSafe', { provider: PROVIDER_LABEL[provider] })
        : t('custody.rowDeviceCustodialSafeGeneric'),
      self: accountLogins.status?.managed && accountLogins.status.connections.some((entry) => entry.active)
        ? t('custody.rowDeviceSelfConnected')
        : provider ? t('custody.rowDeviceSelfProvider', { provider: PROVIDER_LABEL[provider] }) : t('custody.rowDeviceSelf'),
    },
    {
      label: t('custody.rowLost'),
      custodial: t('custody.rowLostCustodial'),
      self: t('custody.rowLostSelf'),
    },
    {
      // Where the key sits, not who can read the notes. "Who can read
      // your notes" is present tense and asks about people, so it
      // reads as a roster of readers and invites the assumption that
      // someone is browsing. Nobody is, in either mode. The honest
      // difference is where the key is stored, and "only" carries the
      // consequence without threat language.
      label: t('custody.rowKey'),
      custodial: t('custody.rowKeyCustodial'),
      self: t('custody.rowKeySelf'),
    },
  ];

  return (
    // @container, not a viewport breakpoint: the settings pane constrains
    // these cards. Each needs 281px for its longest row value, so @xl (576px)
    // fits two in the 622px pane. Long titles in some locales wrap to two
    // lines (the radio is top-aligned for that); do not raise to @2xl, which
    // stacks the common desktop case.
    <div className="@container space-y-2.5">
      <SectionEyebrow setting="security.custody" icon={Vault}>{t('security:accountTabs.keyCustody')}</SectionEyebrow>

      {sessionState.kind === 'loading' && <StatusLine busy>{t('custody.checkingSession')}</StatusLine>}
      {sessionState.kind === 'error' && (
        <Callout
          tone="danger"
          action={<FeedbackButton action="retry" onClick={() => void readSession()} disabled={busy}>{t('custody.retrySession')}</FeedbackButton>}
        >
          {t('custody.sessionUnavailable')}
        </Callout>
      )}
      {(sessionState.kind === 'signedOut' || sessionState.kind === 'wrongVault') && (
        <p className={SETTINGS_HELP}>{t(sessionState.kind === 'wrongVault' ? 'custody.wrongVaultSession' : 'custody.signInToChange')}</p>
      )}
      {sessionState.kind === 'ready' && !auth.isCustodial && !canAdopt && (
        <p className={SETTINGS_HELP}>{t('custody.connectToStore')}</p>
      )}
      {!isDemoMode() && sessionState.kind === 'ready' && (accountLogins.loading || accountLogins.error || accountLogins.canAdopt === null) && (
        <div className="space-y-2">
          <p className={SETTINGS_HELP}>{t(accountLogins.error === 'account_setup_unavailable'
            ? 'connectedAccounts.unavailable'
            : accountLogins.error ? 'custody.connectionsUnavailable' : 'custody.checkingConnections')}</p>
          {accountLogins.error && <button type="button" className="text-body text-accent" disabled={busy || accountLogins.loading}
            onClick={() => void accountLogins.refresh().catch(() => {})}>{t('connectedAccounts.retry')}</button>}
        </div>
      )}
      <p className={SETTINGS_HELP}>{t('custody.connectingIsSeparate')}</p>
      <p className={SETTINGS_HELP}>{t('custody.mfaStillApplies')}</p>
      {onOpenConnectedAccounts && (
        <button type="button" className="inline-flex items-center gap-2 text-body text-accent hover:underline" disabled={busy} onClick={onOpenConnectedAccounts}><SignIn className="shrink-0" aria-hidden="true" />{t('custody.connectedAccounts')}</button>
      )}

      {done && (
        <p className="text-compact leading-relaxed text-pn flex items-start gap-2">
          <Check aria-hidden="true" className="shrink-0 mt-0.5 text-accent" />
          <span>
            {done === 'custodial'
              ? t('custody.adoptDone')
              : t('custody.releaseDone')}
          </span>
        </p>
      )}

      <>
          {/* Always open. This setting existed but was unreachable,
              which is the whole reason for #112; putting it behind a
              disclosure click would reproduce that in miniature. */}
          <CompareTiles
            label={t('security:accountTabs.keyCustody')}
            value={pick}
            disabled={busy}
            columnsAt="xl"
            onChange={(mode) => {
              setSelected(mode);
              setDone(null);
              resetRelease();
              setError(null);
            }}
            tiles={(['custodial', 'self-custody'] as const).map((mode) => ({
              value: mode,
              title: mode === 'custodial' ? tAuth('custody.simpleTitle') : tAuth('custody.maxSecurityTitle'),
              badge: current === mode ? { label: t('custody.current'), tone: 'neutral' } : undefined,
              disabled: mode === 'custodial' && adoptionBlocked,
              rows: ROWS.map((row) => ({
                label: row.label,
                text: mode === 'custodial' ? row.custodial : row.self,
              })),
            }))}
          />

          {changing && pick === 'self-custody' && (
            <>
              <Callout tone="warning">
                {t('custody.releaseWarning')}
              </Callout>
              {!releaseCheck ? (
                <Button
                  icon={<Vault aria-hidden="true" />}
                  disabled={busy || !phraseReady}
                  onClick={() => { setReleaseCheck(true); onReleaseCheckChange(true); check.reset(); }}
                >
                  {t('custody.checkSavedPhrase')}
                </Button>
              ) : (
                <>
                <p className={`${SETTINGS_HELP} leading-relaxed`}>{t('custody.hiddenChallengePrompt')}</p>
                <PhraseWordCheck check={check} disabled={busy} onEdit={() => setError(null)} />
                <button type="button" disabled={busy} className="text-body text-accent" onClick={resetRelease}>{t('common:actions.cancel')}</button>
                </>
              )}
            </>
          )}

          {error && (
            <Callout tone="danger">
              {error}
            </Callout>
          )}

          {/* No Cancel. With the section always open there is nothing
              to cancel back to: re-picking the card marked Current
              undoes the selection and disables this again.

              Two columns, and the second one is why: the sign-in card
              offers this comparison before signup and nothing offered it
              afterwards, so the one screen where a signed-in user can
              actually act on it could not show it. Same component, same
              strings - see PrivacyLadder.tsx. The row is @xl like the
              cards above it, so the pane's width decides, not the
              viewport's. */}
          <ButtonRow>
            <Button
              action="save"
              variant="primary"
              onClick={() => void handleConfirm()}
              disabled={!canConfirm || busy}
            >
              {/* Neutral label until a different option is actually
                  picked. Naming the destructive direction while the
                  button is disabled and nothing is pending reads as a
                  threat rather than a description. The disk stays put
                  through all three: it marks the control, the label says
                  which way the save goes. */}
              {busy
                ? t('common:state.saving')
                : !changing
                  ? t('common:actions.save')
                  : pick === 'custodial'
                    ? t('custody.adoptConfirm')
                    : t('custody.releaseConfirm')}
            </Button>
            <Button
              icon={<Scales aria-hidden="true" />}
              onClick={() => setLadderOpen((v) => !v)}
              aria-expanded={ladderOpen}
              aria-controls="pn-custody-ladder"
            >
              {tAuth('chooseMode.compareOptions')}
              <CaretDown
                aria-hidden="true"
                className={`transition-transform ${ladderOpen ? 'rotate-180' : ''}`}
              />
            </Button>
          </ButtonRow>

          {ladderOpen && <PrivacyLadder id="pn-custody-ladder" />}
      </>
    </div>
  );
}
