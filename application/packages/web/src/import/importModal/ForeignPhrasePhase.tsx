import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { extractPhraseFromScan } from '../../qrSignIn';
import { QrScannerModal } from '../../QrScannerModal';
import { Key, LockOpen, Scan, Upload } from '../../icons';
import { Button, ButtonRow, Callout, ModalFooter, PhraseInput, Spinner } from '../../ui';

/**
 * Inline phrase prompt shown when an encrypted backup (.pnbackup or .pnbackupz)
 * fails decryption under the active vault's key (D1, GitHub #862). Lets the
 * user type, upload a QR image, or scan a QR code for the backup's own
 * recovery phrase without switching accounts. Phrase state stays local to this
 * component so it is dropped as soon as unlock completes or cancels.
 */
export function ForeignPhrasePhase({
  onBack,
  onUnlock,
}: {
  onBack: () => void;
  /** Returns an inline error string on wrong/invalid phrase, or null when the
   *  parent has transitioned out of this phase. */
  onUnlock: (phrase: string) => Promise<string | null>;
}) {
  const { t } = useTranslation('importExport');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [scanning, setScanning] = useState(false);
  const qrInputRef = useRef<HTMLInputElement | null>(null);

  async function handleSubmit() {
    const trimmed = input.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    const err = await onUnlock(trimmed);
    setBusy(false);
    if (err) setError(err);
  }

  async function handleUploadQr(file: File) {
    setScanning(true);
    setError(null);
    try {
      const mod = await import('qr-scanner');
      const QrScanner = (mod as unknown as { default?: { scanImage: (f: File) => Promise<string> }; scanImage?: (f: File) => Promise<string> }).default
        ?? (mod as unknown as { scanImage: (f: File) => Promise<string> });
      const decoded = await QrScanner.scanImage(file);
      const phrase = extractPhraseFromScan(decoded);
      if (!phrase) {
        setError(t('auth:qrScanner.imageNotSignInCode'));
        return;
      }
      setInput(phrase);
    } catch {
      setError(t('auth:qrScanner.imageUnreadable'));
    } finally {
      setScanning(false);
      if (qrInputRef.current) qrInputRef.current.value = '';
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-title font-semibold text-pn">
          <Key className="text-accent" aria-hidden="true" />
          <span>{t('restoreForeign.title')}</span>
        </div>
        <p className="text-body text-pn-soft leading-relaxed">
          {t('restoreForeign.body')}
        </p>
      </div>

      <PhraseInput
        value={input}
        onChange={(next) => {
          setInput(next);
          setError(null);
        }}
        placeholder={t('auth:importPhrase.placeholder')}
        disabled={busy}
        autoFocus
      />

      <ButtonRow>
        <Button
          icon={<Upload aria-hidden="true" />}
          onClick={() => qrInputRef.current?.click()}
          disabled={scanning || busy}
        >
          {scanning ? t('auth:qrScanner.readingImage') : t('auth:importPhrase.uploadQr')}
        </Button>
        <Button
          icon={<Scan aria-hidden="true" />}
          onClick={() => setShowScanner(true)}
          disabled={busy}
        >
          {t('auth:importPhrase.scanQr')}
        </Button>
      </ButtonRow>

      <input
        ref={qrInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleUploadQr(file);
        }}
      />

      {error && <Callout tone="danger">{error}</Callout>}

      <ModalFooter>
        <Button action="back" onClick={onBack} disabled={busy} />
        <Button
          variant="primary"
          icon={busy ? <Spinner size={15} /> : <LockOpen aria-hidden="true" />}
          onClick={() => void handleSubmit()}
          disabled={!input.trim() || busy}
        >
          {t('restoreForeign.unlock')}
        </Button>
      </ModalFooter>

      {showScanner && (
        <QrScannerModal
          onScanned={(phrase) => {
            setInput(phrase);
            setError(null);
            setShowScanner(false);
          }}
          onClose={() => setShowScanner(false)}
        />
      )}
    </div>
  );
}
