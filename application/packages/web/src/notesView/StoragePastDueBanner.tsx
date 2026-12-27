import { useTranslation } from 'react-i18next';
import { Banner, FeedbackButton } from '../ui';

export function StoragePastDueBanner({
  onDismiss,
  onManageStorage,
}: {
  onDismiss: () => void;
  onManageStorage: () => void;
}) {
  const { t } = useTranslation('notes');
  return (
    <Banner
      tone="warning"
      action={
        <FeedbackButton action="open" onClick={onManageStorage}>
          {t('common:storageBar.open')}
        </FeedbackButton>
      }
      onDismiss={onDismiss}
      dismissLabel={t('common:updateToast.dismiss')}
    >
      {t('banner.storagePastDue')}
    </Banner>
  );
}
