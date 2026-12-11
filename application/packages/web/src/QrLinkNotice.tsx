import { useTranslation } from 'react-i18next';
import { Modal } from './ui';

/**
 * Sign-in notice for an old QR link (`#phrase=` holding a valid phrase). It
 * no longer signs in and the history holds it, so this says what to delete
 * and which door to use. Never says "your phrase": anyone can make such a link.
 */
export function QrLinkNotice({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('auth');
  return (
    <Modal onClose={onClose} title={t('qrLinkNotice.title')} className="max-w-md p-6 space-y-4">
      <p className="text-body text-pn-soft leading-relaxed">
        {t('qrLinkNotice.body', { scanQr: t('importPhrase.scanQr') })}
      </p>
    </Modal>
  );
}
