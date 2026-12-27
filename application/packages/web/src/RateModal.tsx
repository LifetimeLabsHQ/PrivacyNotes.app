import { useTranslation } from 'react-i18next';
import { LinksModal } from './LinksModal';
import { nativeStoreChannel, RateOutro, StoreRateHero, TellAFriend, useRateLinks } from './rateLinks';
import { RatingStar } from './RatingStar';

type Props = {
  onClose: () => void;
  /** Fired when the user opens one of the platforms. The milestone-driven
   *  ask uses it to stop asking: they did the thing we asked for. */
  onRated?: () => void;
  isPro?: boolean;
};

// "Tell a friend" and the review platforms where a public rating helps
// discovery. Opened from the Help menu; the About modal's Rate or share tab
// renders the same strings, share block and list, all from `rateLinks.tsx`.
export function RateModal({ onClose, onRated, isPro = false }: Props) {
  const { t } = useTranslation('landing');
  const links = useRateLinks();
  const hasStoreHero = nativeStoreChannel() !== null;

  return (
    <LinksModal
      title={t('rate.title')}
      titleIcon={<RatingStar size={17} />}
      intro={t(isPro ? 'rate.introPro' : 'rate.intro')}
      aboveLinks={(
        <>
          <StoreRateHero onRated={onRated} />
          <TellAFriend onShared={onRated} secondary={hasStoreHero} />
        </>
      )}
      links={links}
      outro={<RateOutro />}
      onLinkClick={onRated}
      grid
      onClose={onClose}
    />
  );
}
