import { useTranslation } from 'react-i18next';
import { activeLocale } from '../i18n';
import { HardDrives } from '../icons';
import { FREE_MAX_NOTES, PRO_MAX_NOTES } from '../pricing';
import { IconUpgrade } from '../proMark';
import { Banner, FeedbackButton } from '../ui';

/**
 * Account-quota warning banner pinned below the header. Four states:
 *  - Sync frozen (90+ days over storage): red, non-dismissable
 *  - Grace period (1..89 days):           amber, with a remaining-days hint
 *  - Live item count limit reached:       amber, Trash/upgrade guidance (no 24h file-GC delay note)
 *  - Just-now storage full:               amber, generic storage message + 24h file-GC note
 *
 * Copy and CTA adapt to whether the storage add-on is purchasable
 * (`storageConfigured`). When Paddle isn't wired (self-host, dev, env
 * vars missing), the banner stops suggesting "re-subscribe" - there's
 * nothing to subscribe to - and points users at trimming notes
 * instead. See gap #25.
 *
 * Visibility is owned by the parent (NotesView) so dismissal can flip
 * the same state that drives the read.
 */
export function QuotaExceededBanner({
  quotaExceededSince,
  reason = 'storage',
  isPro = false,
  storageConfigured,
  onManageStorage,
  onOpenUpgrade,
  onDismiss,
}: {
  quotaExceededSince: string | null;
  reason?: 'storage' | 'noteCount';
  isPro?: boolean;
  storageConfigured: boolean;
  onManageStorage: () => void;
  onOpenUpgrade?: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation(['notesChrome', 'settings']);
  const graceDaysRemaining = quotaExceededSince
    ? Math.max(0, 90 - Math.floor((Date.now() - new Date(quotaExceededSince).getTime()) / 86400000))
    : null;
  const syncFrozen = graceDaysRemaining !== null && graceDaysRemaining <= 0;
  const isGracePeriod = graceDaysRemaining !== null && graceDaysRemaining > 0;
  const isItemLimit = reason === 'noteCount' && !syncFrozen && !isGracePeriod;

  const message = (() => {
    if (syncFrozen) {
      return storageConfigured
        ? t('quota.frozen.configured')
        : t('quota.frozen.unconfigured');
    }
    if (isGracePeriod) {
      return storageConfigured
        ? t('quota.grace.configured', { count: graceDaysRemaining })
        : t('quota.grace.unconfigured', { count: graceDaysRemaining });
    }
    if (isItemLimit) {
      const fmt = new Intl.NumberFormat(activeLocale());
      return isPro
        ? t('quota.itemLimit.pro', { proLimit: fmt.format(PRO_MAX_NOTES) })
        : t('quota.itemLimit.free', {
            freeLimit: fmt.format(FREE_MAX_NOTES),
            proLimit: fmt.format(PRO_MAX_NOTES),
          });
    }
    return storageConfigured
      ? t('quota.full.configured')
      : t('quota.full.unconfigured');
  })();

  const showUpgradeCta = isItemLimit && !isPro && Boolean(onOpenUpgrade);
  const ctaLabel = showUpgradeCta
    ? t('settings:plan.upgradeToPro')
    : isItemLimit
      ? t('quota.viewUsage')
      : storageConfigured
        ? t('quota.manageStorage')
        : t('quota.viewUsage');

  return (
    <Banner
      tone={syncFrozen ? 'danger' : 'warning'}
      action={
        <FeedbackButton
          icon={showUpgradeCta ? <IconUpgrade size={14} /> : <HardDrives aria-hidden="true" />}
          onClick={showUpgradeCta ? onOpenUpgrade : onManageStorage}
        >
          {ctaLabel}
        </FeedbackButton>
      }
      onDismiss={syncFrozen ? undefined : onDismiss}
      dismissLabel={t('common:updateToast.dismiss')}
    >
      {/* The server counts a deleted file until its object is removed, a day
          later (imageGC.ts, BLOB_GC_GRACE_MS; beta #204 item 3). Emptying Trash
          frees item-count slots immediately, so omit the delay note there. */}
      {isItemLimit ? message : `${message} ${t('quota.deletedSpace')}`}
    </Banner>
  );
}
