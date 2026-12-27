import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMoveToApp } from './MoveScreen';
import { isApexHost } from './hosts';
import { isDemoMode } from './demo';
import { detectPlatform } from './devices';
import type { NoteConflict } from './sync';
import { Banner, FeedbackButton, Spinner } from './ui';

/**
 * The apex's move banner, an in-flow bar so it cannot occlude anything. Its
 * button leaves only after a full sync leaves no dirty rows; nothing on the apex is wiped.
 */

const DISMISS_KEY = 'pn:moveBannerDismissed';

/** Retirement banner on the apex: a button to the app host behind a forced sync. */
export function MoveBanner({ onConflict }: { onConflict: (conflict: NoteConflict) => void }) {
  const { t } = useTranslation('notesChrome');
  const move = useMoveToApp(onConflict);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (dismissed) return null;
  if (!isApexHost() || isDemoMode() || detectPlatform() !== 'web') return null;
  if (!move) return null;
  const { state, handleMove } = move;

  function handleDismiss() {
    try {
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* ignore */
    }
    setDismissed(true);
  }

  const showFeedback = state === 'error' || state === 'conflict';
  const tone = state === 'error' ? 'danger' : state === 'conflict' ? 'warning' : 'info';

  return (
    <Banner
      tone={tone}
      action={
        state === 'syncing' ? (
          <FeedbackButton icon={<Spinner size={14} />} disabled>
            {t('moveBanner.syncing')}
          </FeedbackButton>
        ) : (
          <FeedbackButton action="next" onClick={() => void handleMove()}>
            {t('moveBanner.cta')}
          </FeedbackButton>
        )
      }
      onDismiss={handleDismiss}
      dismissLabel={t('common:updateToast.dismiss')}
    >
      <span className={showFeedback ? 'hidden sm:inline font-semibold' : 'font-semibold'}>
        {t('moveScreen.title')}
      </span>
      {/* Mini on phones: the description drops, leaving title + CTA.
          Error/conflict feedback instead REPLACES the title there and
          is allowed to wrap - feedback inside the hidden span made a
          failed move look like a dead button on phones. */}
      <span className={`${showFeedback ? 'inline' : 'hidden sm:inline'} ${state === 'error' ? 'text-danger' : 'text-pn-soft'}`}>
        {' '}
        {state === 'conflict'
          ? t('moveBanner.conflict')
          : state === 'error'
            ? t('moveBanner.error')
            : t('moveBanner.bodySignIn', { scanQr: t('importPhrase.scanQr', { ns: 'auth' }) })}
      </span>
    </Banner>
  );
}
