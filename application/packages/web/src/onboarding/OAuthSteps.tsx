import { Suspense, useState, useEffect } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Check, Key } from '../icons';
import { useAuth } from '../auth';
import type { OAuthProvider } from '../auth';
import { LoadingScreen } from '../LoadingScreen';
import { PHRASE_CHANGE_PREVIEW } from '../phraseLaunch';
import { isSyncPaused, setSyncPaused } from '../syncPause';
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
    // The pause is set before the account opens, so the first sync never
    // runs for a local choice; a failed sign-up puts the old value back.
    const pausedBefore = isSyncPaused();
    setSyncPaused(!syncOn);
    if (choice === 'self-custody') {
      // Generate phrase and authenticate, then show backup screen.
      setBusy(true);
      setError(null);
      const result = await completeCustodyChoice('self-custody', words);
      setBusy(false);
      if (!result.ok) {
        setSyncPaused(pausedBefore);
        setError(result.error);
        return;
      }
      // User is now authenticated but we want them to see their phrase.
      // The auth state is 'authenticated' with showPhraseOnce flag set.
      // NotesView will pop the phrase tab. Nothing more to do here.
      return;
    }

    // Custodial path: authenticate + store phrase server-side.
    setBusy(true);
    setError(null);
    const result = await completeCustodyChoice('custodial');
    setBusy(false);
    if (!result.ok) {
      setSyncPaused(pausedBefore);
      setError(result.error);
    }
    // On success, auth state transitions to 'authenticated' and
    // App.tsx renders NotesView. No phrase reveal needed.
  }

  if (busy || provider === undefined) {
    return <LoadingScreen inline />;
  }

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

      {/* Custodial option */}
      <label
        className={`block w-full text-start rounded-xl p-4 cursor-pointer transition ${
          choice === 'custodial'
            ? 'border-2 border-accent bg-[var(--wl-bg)]'
            : 'border border-[var(--wl-line)] bg-[var(--wl-bg)]'
        }`}
      >
        <input
          type="radio"
          name="custody-choice"
          checked={choice === 'custodial'}
          onChange={() => setChoice('custodial')}
          className="sr-only"
        />
        <div className="flex items-start gap-3">
          <div className={`w-5 h-5 rounded-full border-2 mt-0.5 flex items-center justify-center shrink-0 ${
            choice === 'custodial' ? 'border-accent' : 'border-[var(--wl-muted)]/60'
          }`}>
            {choice === 'custodial' && (
              <div className="w-2.5 h-2.5 rounded-full bg-accent-fill" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="font-medium text-body text-[var(--wl-ink)]">
                {t('custody.simpleTitle')}
              </div>
              {/* The chips the comparison ladder gives these two options
                  (PrivacyLadder.tsx), not "Recommended": that word on the
                  least private option read as advice to pick it. */}
              <Badge tone="info">{t('ladder.easyRecovery')}</Badge>
            </div>
            <div className="text-small text-[var(--wl-sub)] mt-1 leading-relaxed">
              {t('custody.simpleBody')}
            </div>
          </div>
        </div>
      </label>

      {/* Self-custody option */}
      <label
        className={`block w-full text-start rounded-xl p-4 cursor-pointer transition ${
          choice === 'self-custody'
            ? 'border-2 border-accent bg-[var(--wl-bg)]'
            : 'border border-[var(--wl-line)] bg-[var(--wl-bg)]'
        }`}
      >
        <input
          type="radio"
          name="custody-choice"
          checked={choice === 'self-custody'}
          onChange={() => setChoice('self-custody')}
          className="sr-only"
        />
        <div className="flex items-start gap-3">
          <div className={`w-5 h-5 rounded-full border-2 mt-0.5 flex items-center justify-center shrink-0 ${
            choice === 'self-custody' ? 'border-accent' : 'border-[var(--wl-muted)]/60'
          }`}>
            {choice === 'self-custody' && (
              <div className="w-2.5 h-2.5 rounded-full bg-accent-fill" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="font-medium text-body text-[var(--wl-ink)]">
                {t('custody.maxSecurityTitle')}
              </div>
              <Badge tone="success">{t('ladder.zeroKnowledge')}</Badge>
            </div>
            <div className="text-small text-[var(--wl-sub)] mt-1 leading-relaxed">
              {t('custody.maxSecurityBody')}
            </div>
          </div>
        </div>
      </label>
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
