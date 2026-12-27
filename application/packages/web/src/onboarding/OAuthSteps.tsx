import { Suspense, useState, useEffect } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Check, Key } from '../icons';
import { useAuth } from '../auth';
import type { OAuthProvider } from '../auth';
import { LoadingScreen } from '../LoadingScreen';
import { PHRASE_CHANGE_PREVIEW } from '../phraseLaunch';
import { Badge, Button, IconTile } from '../ui';
import { OAUTH_META, OAUTH_ORDER, PhraseLengthChoice, SyncCheckbox } from './shared';

/**
 * The provider the OAuth session carries (`app_metadata.provider`, the claim
 * Settings reads): undefined while the read is in flight, null when it names
 * no provider offered here. Never a guess: a wrong name can send the reader to
 * a different, empty account on their next device.
 */
function useSessionProvider(): OAuthProvider | null | undefined {
  const { supabase } = useAuth();
  const [provider, setProvider] = useState<OAuthProvider | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void supabase.auth.getSession().then(
      ({ data }) => {
        const claim = data.session?.user?.app_metadata?.provider;
        if (!cancelled) setProvider(OAUTH_ORDER.find((p) => p === claim) ?? null);
      },
      () => {
        if (!cancelled) setProvider(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [supabase]);
  return provider;
}

/**
 * Shown inside OAuthSetupScreen for returning OAuth users whose data
 * is locked behind a phrase. Extracted from ChooseMode so the handoff
 * flow lives entirely at the Onboarding level.
 */
export function OAuthHandoffStep({ onEnterPhrase, onBack }: { onEnterPhrase: () => void; onBack: () => void }) {
  const { t } = useTranslation('auth');
  const provider = useSessionProvider();
  if (provider === undefined) return <LoadingScreen inline />;
  return (
    <div className="space-y-5">
      {/* Success confirmation */}
      <div className="text-center space-y-1">
        <div className="flex justify-center">
          <IconTile tone="success">
            <Check aria-hidden="true" />
          </IconTile>
        </div>
        <h3 className="text-heading font-bold text-[var(--wl-ink)] mt-3">
          {provider
            ? t('oauthHandoff.verifiedTitle', { provider: OAUTH_META[provider].name })
            : t('oauthHandoff.verifiedTitleGeneric')}
        </h3>
        <p className="text-body text-[var(--wl-sub)] leading-relaxed">
          {t('oauthHandoff.verifiedBody')}
        </p>
      </div>

      <Button
        variant="primary"
        icon={<Key aria-hidden="true" />}
        onClick={onEnterPhrase}
        className="w-full py-3"
      >
        {t('oauthHandoff.enterPhrase')}
      </Button>

      <p className="text-body text-[var(--wl-sub)] text-center leading-relaxed">
        <Trans i18nKey="auth:oauthHandoff.noPhraseHint" components={{ strong: <strong /> }} />
      </p>

      <button
        type="button"
        onClick={onBack}
        className="w-full text-body text-[var(--wl-sub)] hover:text-[var(--wl-ink)] transition py-1"
      >
        {t('oauthHandoff.backToOptions')}
      </button>
    </div>
  );
}

/**
 * Key custody choice screen for new OAuth users.
 * "Keep it simple & convenient" (custodial) vs "Maximum security & privacy" (self-custody).
 * One-way: custodial can upgrade later, self-custody cannot downgrade.
 */
export function KeyCustodyChoice({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation('auth');
  const { completeCustodyChoice } = useAuth();
  const [choice, setChoice] = useState<'custodial' | 'self-custody'>('custodial');
  // The phrase length, for self-custody only: a custodial person never
  // writes the phrase down, so the default 12 words serve them.
  const [words, setWords] = useState<12 | 24>(12);
  // A provider login starts with sync on: its login restores the notes only
  // while they sync.
  const [syncOn, setSyncOn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const provider = useSessionProvider();

  async function handleContinue() {
    setBusy(true);
    setError(null);
    const result = await completeCustodyChoice(choice, choice === 'self-custody' ? words : undefined, syncOn);
    setBusy(false);
    if (!result.ok) setError(result.error);
  }

  if (busy || provider === undefined) {
    return <LoadingScreen inline />;
  }

  // Match PrivacyLadder's badges so neither custody choice reads as a recommendation.
  const options = [
    {
      value: 'custodial',
      title: t('custody.simpleTitle'),
      badge: <Badge tone="info">{t('ladder.easyRecovery')}</Badge>,
      body: t('custody.simpleBody'),
    },
    {
      value: 'self-custody',
      title: t('custody.maxSecurityTitle'),
      badge: <Badge tone="success">{t('ladder.zeroKnowledge')}</Badge>,
      body: t('custody.maxSecurityBody'),
    },
  ] as const;

  const tradeoffText = choice === 'custodial'
    ? t('custody.tradeoffCustodial')
    : t('custody.tradeoffSelfCustody');

  return (
    <div className="space-y-5">
      {/* Welcome header */}
      <div className="text-center space-y-1">
        <div className="flex justify-center">
          <IconTile tone="success">
            <Check aria-hidden="true" />
          </IconTile>
        </div>
        <h3 className="text-heading font-bold text-[var(--wl-ink)] mt-3">
          {provider
            ? t('custody.signedIn', { provider: OAUTH_META[provider].name })
            : t('custody.signedInGeneric')}
        </h3>
        <p className="text-body text-[var(--wl-sub)]">
          {t('custody.intro')}
        </p>
      </div>

      {options.map(({ value, title, badge, body }) => {
        const selected = choice === value;
        return (
          <label
            key={value}
            className={`block w-full text-start rounded-xl p-4 cursor-pointer transition ${
              selected
                ? 'border-2 border-accent bg-[var(--wl-bg)]'
                : 'border border-[var(--wl-line)] bg-[var(--wl-bg)]'
            }`}
          >
            <input
              type="radio"
              name="custody-choice"
              checked={selected}
              onChange={() => setChoice(value)}
              className="sr-only"
            />
            <div className="flex items-start gap-3">
              <div className={`w-5 h-5 rounded-full border-2 mt-0.5 flex items-center justify-center shrink-0 ${
                selected ? 'border-accent' : 'border-[var(--wl-muted)]/60'
              }`}>
                {selected && (
                  <div className="w-2.5 h-2.5 rounded-full bg-accent-fill" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-medium text-body text-[var(--wl-ink)]">
                    {title}
                  </div>
                  {badge}
                </div>
                <div className="text-small text-[var(--wl-sub)] mt-1 leading-relaxed">
                  {body}
                </div>
              </div>
            </div>
          </label>
        );
      })}
      {choice === 'self-custody' && PHRASE_CHANGE_PREVIEW && (
        <Suspense fallback={null}><PhraseLengthChoice words={words} onChange={setWords} /></Suspense>
      )}

      <SyncCheckbox syncOn={syncOn} onSyncOnChange={setSyncOn} restoreBy={choice === 'custodial' ? 'login' : 'phrase'} />

      {error && (
        <p className="text-body text-danger">{error}</p>
      )}

      <Button
        action="next"
        variant="primary"
        onClick={handleContinue}
        className="w-full py-3"
      >
        {t('continue')}
      </Button>

      <p className="text-small text-[var(--wl-muted)] text-center leading-relaxed">
        {tradeoffText}
      </p>

      <button
        type="button"
        onClick={onBack}
        className="w-full text-body text-[var(--wl-sub)] hover:text-[var(--wl-ink)] transition py-1"
      >
        {t('oauthHandoff.backToOptions')}
      </button>
    </div>
  );
}
