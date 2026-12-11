/**
 * The banner for an account whose own storage does not answer
 * The whole sync pauses, in the "Not saved" banner's place. Nothing is lost:
 * writes stay on this device and go up when the storage is back.
 */
import { useTranslation } from 'react-i18next';
import { ArrowsClockwise } from './icons';
import { Banner, Button } from './ui';

export function OwnStoragePausedBanner({ onTryNow }: { onTryNow: () => void }) {
  const { t } = useTranslation('ownStorage');
  return (
    <Banner tone="warning" action={<Button icon={<ArrowsClockwise aria-hidden="true" />} onClick={onTryNow}>{t('move.tryNow')}</Button>}>
      <span className="font-medium">{t('app.pausedTitle')}</span>
      <span className="ms-1 text-pn-soft">{t('app.pausedBody')}</span>
    </Banner>
  );
}
