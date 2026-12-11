import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { logAuthEvent } from '../authDiag';
import { SignIn, WarningCircle } from '../icons';
import { Button, Modal, ModalFooter } from '../ui';

/**
 * Hard-block modal for an expired session or revoked device. Not escapable,
 * and its button does not sign out directly: `signOut()` erases the phrase,
 * its wrapped blobs and the local database, so a user without a written
 * phrase would lose the vault. The caller uses the phrase-backup confirm.
 */
export function SessionExpiredModal({ onSignOut }: { onSignOut: () => void }) {
  const { t } = useTranslation('notesChrome');
  // Anchors the breadcrumb timeline to the moment the user saw the
  // modal - mount fires once per shown modal, so no dedupe needed.
  useEffect(() => {
    logAuthEvent('ui:session-expired-modal');
  }, []);
  return (
    <Modal title={t('sessionExpired.title')} icon={<WarningCircle />} layer="z-[70]" className="max-w-sm p-6 space-y-4">
        <p className="text-body text-pn-muted leading-relaxed">
          {t('sessionExpired.body')}
        </p>
        <ModalFooter>
          <Button variant="primary" icon={<SignIn aria-hidden="true" />} onClick={onSignOut}>
            {t('sessionExpired.signInAgain')}
          </Button>
        </ModalFooter>
    </Modal>
  );
}
