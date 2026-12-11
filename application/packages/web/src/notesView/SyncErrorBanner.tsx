import { useTranslation } from 'react-i18next';
import { Banner } from '../ui';

/**
 * Shown when notes failed to push for a non-quota, non-auth reason in the last
 * sync. They stay `dirty=1` and retry; the banner keeps a novel server reject
 * visible. Size rejections never reach it (no retry can succeed): pushFailures.ts
 * shows them as the persistent "Not backed up" state. NotesView owns visibility.
 */
export function SyncErrorBanner({
  count,
  lastMessage,
  onDismiss,
}: {
  count: number;
  lastMessage: string;
  onDismiss: () => void;
}) {
  const { t } = useTranslation('notesChrome');
  return (
    <Banner tone="warning" onDismiss={onDismiss} dismissLabel={t('common:updateToast.dismiss')}>
      <span>{t('syncError.failed', { count })}</span>
      {lastMessage && (
        <span className="ms-1 text-pn-soft">{t('syncError.lastError', { message: lastMessage })}</span>
      )}
    </Banner>
  );
}
