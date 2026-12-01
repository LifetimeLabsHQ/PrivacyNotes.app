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
 * Dismissable in-app banner for Free accounts announcing the 1 GB Pro base and
 * the Jan 1, 2027 Early Adopter price cutoff. Sits in NotesView's in-flow
 * banner stack (same slot as DemoBanner / AnnouncementBanner), syncs dismissal
 * across all devices via `userSettings.dismissedAnnouncements`, and auto-hides
 * once `earlyPriceDaysLeft()` returns null on 2027-01-01 00:00 UTC.
 */
export function EarlyPriceBanner({ onUpgrade, onDismiss }: Props) {
  const { t } = useTranslation('billing');
  const nativeStore = isNativeStoreBuild();
  const daysLeft = (isBetaPricing() || nativeStore) ? earlyPriceDaysLeft() : null;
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
