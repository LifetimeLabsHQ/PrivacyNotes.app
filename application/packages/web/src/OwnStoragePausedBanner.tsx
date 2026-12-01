/**
 * Own storage step 3 (docs/contrib/own-storage.md 8.4; fig 16 of the
 * screens): the banner of an account whose notes are in its own storage
 * while that storage does not answer. In step 2 only the files waited; with
 * the notes there the whole sync of the account pauses, so it stands where
 * the "Not saved" banner stands. Nothing is lost: what is written stays on
 * this device and goes up when the storage is back. `notesSyncPaused` in
 * ownStorageUse.ts says when.
 *
 * Loaded only in a developer build (NotesView reads the literal, decision 8).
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
