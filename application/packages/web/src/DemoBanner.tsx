import { useTranslation } from 'react-i18next';
import { DEMO_APP_URL } from './demo';
import { withSource } from './campaignSource';
import { UserPlus } from './icons';
import { Banner, FeedbackButton } from './ui';

/**
 * Demo banner, an in-flow bar atop NotesView. No close, warning tone: a
 * visitor who keeps the demo as a daily notebook loses it all on tab close.
 */
export function DemoBanner() {
  const { t } = useTranslation('shell');
  return (
    <Banner
      tone="warning"
      compactMobile
      action={
        <FeedbackButton icon={<UserPlus aria-hidden="true" />} href={withSource(DEMO_APP_URL)}>
          {t('security:demoTeaser.createAccount')}
        </FeedbackButton>
      }
    >
      <span className="font-semibold sm:hidden">{t('demoBanner.shortTitle')}</span>
      <span className="hidden sm:inline font-semibold">{t('demoBanner.title')}</span>
      {/* Mini on phones: the description drops, leaving icon + short title + CTA on one row. */}
      <span className="hidden sm:inline text-pn-soft">
        {' '}
        {t('demoBanner.description')}
      </span>
    </Banner>
  );
}
