import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { APP_ORIGIN } from './hosts';
import { Banner, FeedbackButton } from './ui';
import { VERSION } from './version';

const DISMISSED_KEY = 'privacynotes.betaBannerDismissed';

function dismissedForThisVersion(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === VERSION;
  } catch {
    return false;
  }
}

/**
 * Beta host bar, in NotesView's banner column beside DemoBanner. Closing it
 * lasts until the next beta build, so a visitor who keeps the beta as a daily
 * notebook is reminded with every new version that it runs untested code.
 */
export function BetaBanner() {
  const { t } = useTranslation('shell');
  const [dismissed, setDismissed] = useState(dismissedForThisVersion);
  if (dismissed) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(DISMISSED_KEY, VERSION);
    } catch {
      /* the bar still closes for this page */
    }
    setDismissed(true);
  };
  return (
    <Banner
      tone="warning"
      compactMobile
      action={
        <FeedbackButton action="open" href={APP_ORIGIN}>
          {t('betaBanner.stableApp')}
        </FeedbackButton>
      }
      onDismiss={dismiss}
      dismissLabel={t('common:updateToast.dismiss')}
    >
      <span className="font-semibold sm:hidden">{t('betaBanner.shortTitle')}</span>
      <span className="hidden sm:inline font-semibold">{t('betaBanner.title')}</span>
      <span className="hidden sm:inline text-pn-soft">
        {' '}
        {t('betaBanner.description')}
      </span>
    </Banner>
  );
}
