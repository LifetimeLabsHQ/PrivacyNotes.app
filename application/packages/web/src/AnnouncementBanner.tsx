import { useTranslation } from 'react-i18next';
import { GithubLogo } from './icons';
import { ANNOUNCEMENTS, type Announcement } from './announcements';
import { Banner, CloseButton, FeedbackButton } from './ui';

type Props = {
  surface: 'app' | 'site';
  dismissedIds: readonly string[];
  onDismiss: (id: string) => void;
};

/**
 * Wears the DemoBanner green: green reads as good news in both themes, where
 * amber reads as a warning in dark mode. In-flow in the app so it cannot
 * occlude editor controls; LandingPage reads its dismissal before paint.
 */
export function AnnouncementBanner({ surface, dismissedIds, onDismiss }: Props) {
  const { t } = useTranslation('landing');
  const active: Announcement | undefined = ANNOUNCEMENTS.find(
    (a) =>
      (a.surface === surface || a.surface === 'both') &&
      !dismissedIds.includes(a.id)
  );
  if (!active) return null;

  // Below md (768) the narrow copy takes over and may wrap, so no copy is cut;
  // from md the wide copy fits on one line.
  const text = (
    <>
      <span className="hidden md:inline">{t(active.textKey)}</span>
      <span className="md:hidden">{t(active.textNarrowKey)}</span>
    </>
  );

  const cta = (
    <FeedbackButton
      action="open"
      href={active.href}
      target="_blank"
      rel="noopener noreferrer"
    >
      <span className="hidden md:inline">{t(active.ctaKey)}</span>
      <span className="md:hidden">{t(active.ctaNarrowKey)}</span>
    </FeedbackButton>
  );

  if (surface === 'site') {
    return (
      <div className="border-b border-success/30 bg-success/10">
        <div className="mx-auto max-w-5xl xl:max-w-7xl px-5 sm:px-8 py-2.5 flex items-center gap-3">
          <GithubLogo weight="fill" className="shrink-0 text-success" aria-hidden="true" />
          <p className="min-w-0 flex-1 md:truncate text-body leading-snug text-pn">{text}</p>
          {cta}
          <CloseButton onClick={() => onDismiss(active.id)} label={t('announcement.dismiss')} />
        </div>
      </div>
    );
  }

  return (
    <Banner
      tone="success"
      icon={GithubLogo}
      action={cta}
      onDismiss={() => onDismiss(active.id)}
      dismissLabel={t('announcement.dismiss')}
    >
      {text}
    </Banner>
  );
}
