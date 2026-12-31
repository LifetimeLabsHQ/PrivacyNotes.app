import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ModalLink } from './LinksList';
import { useCopyToClipboard } from './clipboard';
import { detectPlatform, isNativeStoreBuild } from './devices';
import { APEX_ORIGIN, APP_STORE_URL, PLAY_STORE_URL } from './hosts';
import { AppleLogo, ArrowsLeftRight, ChatsCircle, Export, GithubLogo, GooglePlayLogo, Heart, ShieldCheck, SquaresFour, Star } from './icons';
import { openExternal } from './openExternal';
import { RatingStar } from './RatingStar';
import { Button, ButtonRow, Callout, SectionEyebrow } from './ui';
import { useIsMobile } from './useIsMobile';

type NativeStoreChannel = 'ios' | 'play';

/**
 * Which mobile store distributed this build, or null on web, desktop and the
 * direct Android APK. Drives the store-first rating card and hides mobile
 * store rows from the secondary list.
 */
export function nativeStoreChannel(): NativeStoreChannel | null {
  const platform = detectPlatform();
  if (platform === 'ios') return 'ios';
  if (platform === 'android' && isNativeStoreBuild()) return 'play';
  return null;
}

/** Direct store review destination for a native store build. */
function storeReviewUrl(store: NativeStoreChannel): string {
  return store === 'ios' ? `${APP_STORE_URL}?action=write-review` : PLAY_STORE_URL;
}

/**
 * Primary rating card shown at the top of the Rate window and About > Rate or
 * share tab on iOS App Store and Google Play builds. Uses `{ browser: true }`
 * so iOS hands off directly to the App Store write-review sheet rather than
 * trapping the listing inside SFSafariViewController.
 */
export function StoreRateHero({ onRated }: { onRated?: () => void } = {}) {
  const { t } = useTranslation('landing');
  const store = nativeStoreChannel();
  if (!store) return null;

  const isIos = store === 'ios';
  const openStore = () => {
    openExternal(storeReviewUrl(store), { browser: true });
    onRated?.();
  };

  return (
    <div className="mb-5 rounded-lg border border-divider bg-track/50 p-4 text-center">
      <div className="mb-2 flex items-center justify-center gap-1" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((n) => (
          <RatingStar key={n} size={20} />
        ))}
      </div>
      <p className="mb-3 text-small text-pn-soft">
        {t(isIos ? 'rate.descAppStore' : 'rate.descPlay')}
      </p>
      <Button
        variant="primary"
        icon={isIos ? <AppleLogo weight="fill" aria-hidden="true" /> : <GooglePlayLogo weight="fill" aria-hidden="true" />}
        onClick={openStore}
        className="w-full"
      >
        {t(isIos ? 'rate.ctaAppStore' : 'rate.ctaPlay')}
      </Button>
    </div>
  );
}

/**
 * The review platforms where a public rating helps discovery.
 *
 * Two surfaces render this list: the Rate modal off the sidebar footer, and
 * the About modal's Rate or share tab. It lives here so adding a platform is
 * one edit rather than two that drift.
 */
export function useRateLinks(): ModalLink[] {
  const { t } = useTranslation('landing');
  const store = nativeStoreChannel();

  const all: ModalLink[] = [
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
      openInBrowser: true,
    },
    {
      // `action=write-review` opens the review sheet straight away on iOS;
      // on any other device it lands on the listing.
      href: `${APP_STORE_URL}?action=write-review`,
      label: 'App Store',
      desc: t('rate.descAppStore'),
      rel: 'noopener noreferrer',
      icon: <AppleLogo weight="fill" className="shrink-0" />,
      openInBrowser: true,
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

  // Store builds lead with StoreRateHero above, so drop both mobile store
  // rows from the secondary grid (no duplicate, and no Google Play link on iOS).
  if (store !== null) {
    return all.filter((l) => l.href !== PLAY_STORE_URL && l.href !== `${APP_STORE_URL}?action=write-review`);
  }
  return all;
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
        className="ms-1.5 inline-block align-[-0.1em] text-danger"
        aria-hidden="true"
      />
    </>
  );
}

/**
 * "Tell a friend", above the rating cards on both surfaces: a short share
 * message in the app language (`rate.shareMessage`) and the site link, to copy
 * or to hand to the phone's share sheet. A phone with a share sheet gets Share
 * and Copy (a canceled sheet stays silent, any other failure copies instead);
 * everywhere else one Copy message. It ends with the heading of the rating
 * cards that follow, so the two surfaces stack the sections the same way. A
 * share or a copy counts as giving back, like opening a rating link (`onShared`).
 */
export function TellAFriend({ onShared, secondary = false }: { onShared?: () => void; secondary?: boolean } = {}) {
  const { t } = useTranslation('landing');
  // The phone test of the Burn after reading share (BurnShareModal).
  const canShare = useIsMobile() && typeof navigator.share === 'function';
  const [copyFailed, setCopyFailed] = useState(false);
  const { copy, copied } = useCopyToClipboard((failed) => {
    setCopyFailed(failed);
    if (!failed) onShared?.();
  });
  const line = t('rate.shareMessage');
  const copyMessage = () => copy(`${line} ${APEX_ORIGIN}`, 'message');

  async function share() {
    try {
      await navigator.share({ text: line, url: APEX_ORIGIN });
      setCopyFailed(false);
      onShared?.();
    } catch (e: unknown) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      copyMessage();
    }
  }

  const copiedLabel = copied ? t('auth:createPhrase.copied') : undefined;
  const actionVariant = secondary ? 'secondary' : 'primary';
  return (
    <>
      <SectionEyebrow icon={ChatsCircle} className="mb-2">{t('rate.shareHeading')}</SectionEyebrow>
      <p className="rounded-lg border border-divider px-3 py-3 text-body">
        {line}{' '}
        <span dir="ltr" className="text-accent">{APEX_ORIGIN}</span>
      </p>
      {copyFailed && <Callout tone="danger" className="mt-2">{t('common:ninja.lorem.copyFailed')}</Callout>}
      <ButtonRow className="mt-2">
        {canShare ? (
          <>
            <Button variant={actionVariant} icon={<Export aria-hidden="true" />} onClick={() => void share()}>
              {t('shell:noteOptionsMenu.share')}
            </Button>
            <Button action="copy" onClick={copyMessage}>{copiedLabel}</Button>
          </>
        ) : (
          <Button action="copy" variant={actionVariant} onClick={copyMessage}>
            {copiedLabel ?? t('rate.copyMessage')}
          </Button>
        )}
      </ButtonRow>
      <SectionEyebrow icon={Star} className="mt-5 mb-2">
        {t(secondary ? 'rate.moreRatingsHeading' : 'rate.ratingsHeading')}
      </SectionEyebrow>
    </>
  );
}
