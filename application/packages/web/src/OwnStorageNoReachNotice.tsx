/**
 * Own storage step 3, S5 (docs/contrib/own-storage.md 8.2; PR 7a, D4): the
 * notice a device shows in place of the vault when the account's notes are
 * in its own storage and this device cannot reach it (`notesOutOfReach` in
 * ownStorageUse.ts says when). The device keeps its local vault behind the
 * notice and sends nothing of it to our server any more, so the notice
 * offers a backup of what it holds, edits it never sent included. Sign-in,
 * the device list and billing keep working: its buttons open them, and the
 * storage setting, where an app that can reach the storage takes it.
 *
 * No close X and no Escape: it stands in place of the vault. Hidden while a
 * window it opened shows (a setting, the backup's progress).
 *
 * Loaded only in a developer build (NotesView reads the literal, decision 8),
 * and its words live in the setting's late catalog.
 */
import { useTranslation } from 'react-i18next';
import { CloudSlash, Download, HardDrives, Laptop, CreditCard } from './icons';
import { Button, Modal, ModalFooter } from './ui';

export function OwnStorageNoReachNotice({ hidden, onBackup, onOpenDevices, onOpenPlan, onOpenStorage }: {
  hidden: boolean;
  /** The encrypted full backup of every note this device holds. */
  onBackup: () => void;
  /** Settings > ID & Sync: the device list and sign-out. */
  onOpenDevices: () => void;
  onOpenPlan: () => void;
  /** Settings > Storage > Your own storage. */
  onOpenStorage: () => void;
}) {
  // The backup's button says what the dead man's switch's own dialog says: one key for one text.
  const { t } = useTranslation(['ownStorage', 'notesChrome']);
  if (hidden) return null;
  return (
    <Modal title={t('noReach.title')} icon={<CloudSlash />} className="max-w-md p-6 space-y-4">
      <p className="text-body text-pn-muted leading-relaxed">{t('noReach.body')}</p>
      <p className="text-body text-pn-muted leading-relaxed">{t('noReach.apps')}</p>
      <p className="text-body text-pn-muted leading-relaxed">{t('noReach.kept')}</p>
      <ModalFooter>
        <Button variant="primary" icon={<Download aria-hidden="true" />} onClick={onBackup}>{t('notesChrome:dms.returnBackup')}</Button>
        <Button icon={<Laptop aria-hidden="true" />} onClick={onOpenDevices}>{t('noReach.devices')}</Button>
        <Button icon={<CreditCard aria-hidden="true" />} onClick={onOpenPlan}>{t('noReach.plan')}</Button>
        <Button icon={<HardDrives aria-hidden="true" />} onClick={onOpenStorage}>{t('noReach.storage')}</Button>
      </ModalFooter>
    </Modal>
  );
}
