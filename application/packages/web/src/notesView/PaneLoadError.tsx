import { useTranslation } from 'react-i18next';
import { Callout, FeedbackButton } from '../ui/feedback';
import { useOnlineStatus } from '../useOnlineStatus';

export function PaneLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation(['shell', 'auth']);
  const online = useOnlineStatus();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      <Callout
        tone="danger"
        action={<FeedbackButton action="retry" onClick={onRetry}>{t('auth:signIn.tryAgain')}</FeedbackButton>}
      >
        {online ? t('shell:offline.chunkBlocked') : t('shell:offline.notLoaded')}
      </Callout>
    </div>
  );
}
