import { useTranslation } from 'react-i18next';
import { LinksModal } from './LinksModal';
import { useRateLinks, RateOutro, TellAFriend } from './rateLinks';
import { RatingStar } from './RatingStar';

type Props = {
  onClose: () => void;
  /** Fired when the user opens one of the platforms. The milestone-driven
   *  ask uses it to stop asking: they did the thing we asked for. */
  onRated?: () => void;
};

// "Tell a friend" and the review platforms where a public rating helps
// discovery. Opened from the Help menu; the About modal's Rate or share tab
// renders the same strings, share block and list, all from `rateLinks.tsx`.
export function RateModal({ onClose, onRated }: Props) {
  const { t } = useTranslation('landing');
  const links = useRateLinks();

  return (
    <LinksModal
      title={t('rate.title')}
      titleIcon={<RatingStar size={17} />}
      intro={t('rate.intro')}
      aboveLinks={<TellAFriend onShared={onRated} />}
      links={links}
      outro={<RateOutro />}
      onLinkClick={onRated}
      grid
      onClose={onClose}
    />
  );
}
