import { useOfferClock } from './useProOffer';
import { useTranslation } from 'react-i18next';
import { isNativeStoreBuild } from './billing';
import { isBetaPricing } from './paddle';
import { EARLY_PRICE, PRO_PRICE, earlyPriceDaysLeft } from './pricing';
import { IconUpgrade } from './proMark';
import { Badge, Banner, FeedbackButton } from './ui';

type Props = {
  onUpgrade: () => void;
  onDismiss: () => void;
};

/**
 * Banner for Free accounts announcing the Early Adopter price cutoff. Dismissal
 * syncs across devices via `userSettings.dismissedAnnouncements`; it hides
 * itself once `earlyPriceDaysLeft()` returns null at the cutoff.
 */
export function EarlyPriceBanner({ onUpgrade, onDismiss }: Props) {
  const priceTime = useOfferClock();
  const { t } = useTranslation('billing');
  const nativeStore = isNativeStoreBuild();
  const daysLeft = (isBetaPricing() || nativeStore) ? earlyPriceDaysLeft(priceTime) : null;
  if (daysLeft === null) return null;

  return (
    <Banner
      tone="warning"
      action={
        <FeedbackButton icon={<IconUpgrade size={14} />} onClick={onUpgrade}>
          {t('settings:plan.upgradeToPro')}
        </FeedbackButton>
      }
      onDismiss={onDismiss}
      dismissLabel={t('common:updateToast.dismiss')}
    >
      <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <Badge tone="warning" size="md" solid>
          <span className="tabular-nums">
            {t('upgrade.earlyPriceLimited')} · {t('upgrade.earlyPriceDaysLeft', { count: daysLeft })}
          </span>
        </Badge>
        <span className="font-semibold">{t('upgrade.earlyPriceBarHeadline')}</span>
        <span className="font-medium text-pn">
          {nativeStore
            ? t('upgrade.earlyPriceEndsStore')
            : t('upgrade.earlyPriceEndsPrice', { early: EARLY_PRICE, price: PRO_PRICE })}
        </span>
      </span>
    </Banner>
  );
}
