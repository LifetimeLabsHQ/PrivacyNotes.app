import { useTranslation } from 'react-i18next';
import type { ModalLink } from './LinksList';
import { useCopyToClipboard } from './clipboard';
import { APEX_ORIGIN, APP_STORE_URL, PLAY_STORE_URL } from './hosts';
import { activeLocale } from './i18n';
import { META } from './marketingMeta';
import { AppleLogo, ArrowsLeftRight, ChatsCircle, Export, GithubLogo, GooglePlayLogo, Heart, ShieldCheck, SquaresFour, Star } from './icons';
import { Button, ButtonRow, SectionEyebrow } from './ui';
import { useIsMobile } from './useIsMobile';

/**
 * The review platforms where a public rating helps discovery.
 *
 * Two surfaces render this list: the Rate modal off the sidebar footer, and
 * the About modal's Rate or share tab. It lives here so adding a platform is
 * one edit rather than two that drift.
 */
export function useRateLinks(): ModalLink[] {
  const { t } = useTranslation('landing');

  return [
    {
      href: 'https://alternativeto.net/software/privacynotes/about/',
      label: 'AlternativeTo.net',
      desc: t('rate.descAlternativeTo'),
      rel: 'noopener noreferrer',
      icon: <ArrowsLeftRight weight="fill" className="shrink-0" />,
    },
    {
      // A star costs one click and needs no account setup or review text, so it is the
      // cheapest ask on the list.
      href: 'https://github.com/LifetimeLabsHQ/PrivacyNotes.app',
      label: 'GitHub.com',
      desc: t('rate.descGithub'),
      rel: 'noopener noreferrer',
      icon: <GithubLogo weight="fill" className="shrink-0" />,
    },
    {
      href: PLAY_STORE_URL,
      label: 'Google Play',
      desc: t('rate.descPlay'),
      rel: 'noopener noreferrer',
      icon: <GooglePlayLogo weight="fill" className="shrink-0" />,
    },
    {
      // `action=write-review` opens the review sheet straight away on iOS;
      // on any other device it lands on the listing.
      href: `${APP_STORE_URL}?action=write-review`,
      label: 'App Store',
      desc: t('rate.descAppStore'),
      rel: 'noopener noreferrer',
      icon: <AppleLogo weight="fill" className="shrink-0" />,
    },
    {
      href: 'https://privacytools.io/app/privacynotes',
      label: 'PrivacyTools.io',
      desc: t('rate.descPrivacyTools'),
      rel: 'noopener noreferrer',
      icon: <ShieldCheck weight="fill" className="shrink-0" />,
    },
    {
      href: 'https://www.saashub.com/privacynotes-alternatives',
      label: 'SaaSHub.com',
      desc: t('rate.descSaasHub'),
      rel: 'noopener noreferrer',
      icon: <SquaresFour weight="fill" className="shrink-0" />,
    },
    {
      href: 'https://www.capterra.com/p/10050664/PrivacyNotes/',
      label: 'Capterra.com',
      desc: t('rate.descCapterra'),
      rel: 'noopener noreferrer',
      icon: <Star weight="fill" className="shrink-0" />,
    },
  ];
}

/**
 * The closing line under the platform list. The heart is a filled Phosphor
 * mark rather than an emoji, so it matches the star in the title and renders
 * the same on every platform. The project ships no emojis; the heart is a
 * deliberate exception for this one line, and it ships as a mark rather than
 * a character.
 * It follows the last word inline, so it never orphans onto its own line.
 */
export function RateOutro() {
  const { t } = useTranslation('landing');
  return (
    <>
      {t('rate.outro')}
      <Heart
        weight="fill"
        className="ms-1.5 inline-block align-[-0.1em] text-red-500"
        aria-hidden="true"
      />
    </>
  );
}

/**
 * "Tell a friend", above the rating cards on both surfaces: the homepage's
 * browser title in the app language and the site link, to copy or to hand to
 * the phone's share sheet. The title comes from `marketingMeta.ts`, so the
 * message is already in every language and never drifts from the homepage.
 * A phone with a share sheet gets Share and Copy (a canceled sheet stays
 * silent, any other failure copies instead); everywhere else one Copy
 * message. It ends with the heading of the rating cards that follow, so the
 * two surfaces stack the sections the same way. A share or a copy counts as
 * giving back, like opening a rating link (`onShared`).
 */
export function TellAFriend({ onShared }: { onShared?: () => void } = {}) {
  const { t } = useTranslation('landing');
  // The phone test of the Burn after reading share (BurnShareModal).
  const canShare = useIsMobile() && typeof navigator.share === 'function';
  const { copy, copied } = useCopyToClipboard();
  const line = (META[activeLocale()] ?? META.en!).title;
  const copyMessage = () => {
    copy(`${line} ${APEX_ORIGIN}`, 'message');
    onShared?.();
  };

  async function share() {
    try {
      await navigator.share({ text: line, url: APEX_ORIGIN });
      onShared?.();
    } catch (e: unknown) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      copyMessage();
    }
  }

  const copiedLabel = copied ? t('auth:createPhrase.copied') : undefined;
  return (
    <>
      <SectionEyebrow icon={ChatsCircle} className="mb-2">{t('rate.shareHeading')}</SectionEyebrow>
      <p className="rounded-lg border border-divider px-3 py-3 text-body">
        {line}{' '}
        <span dir="ltr" className="text-accent">{APEX_ORIGIN}</span>
      </p>
      <ButtonRow className="mt-2">
        {canShare ? (
          <>
            <Button variant="primary" icon={<Export aria-hidden="true" />} onClick={() => void share()}>
              {t('shell:noteOptionsMenu.share')}
            </Button>
            <Button action="copy" onClick={copyMessage}>{copiedLabel}</Button>
          </>
        ) : (
          <Button action="copy" variant="primary" onClick={copyMessage}>
            {copiedLabel ?? t('rate.copyMessage')}
          </Button>
        )}
      </ButtonRow>
      <SectionEyebrow icon={Star} className="mt-5 mb-2">{t('rate.ratingsHeading')}</SectionEyebrow>
    </>
  );
}
