import { useTranslation } from 'react-i18next';
import { DEMO_APP_URL } from './demo';
import { withSource } from './campaignSource';
import { Lock, UserPlus } from './icons';
import { Banner, FeedbackButton } from './ui';

type Props = {
  onDismiss: () => void;
};

/**
 * Demo banner, the first child of NotesView's h-dvh flex column: a bar in the
 * flow, so the panes below reflow around it and it covers nothing. Closing it
 * for the session hides no warning: the footer's SyncStatus keeps "Not saved".
 * That row's bottom position varies by note length via mt-auto.
 */
export function DemoBanner({ onDismiss }: Props) {
  const { t } = useTranslation('shell');
  return (
    <Banner
      tone="success"
      icon={Lock}
      compactMobile
      action={
        <FeedbackButton icon={<UserPlus aria-hidden="true" />} href={withSource(DEMO_APP_URL)}>
          {t('security:demoTeaser.createAccount')}
        </FeedbackButton>
      }
      onDismiss={onDismiss}
      dismissLabel={t('common:updateToast.dismiss')}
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
