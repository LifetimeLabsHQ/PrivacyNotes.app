import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PHRASE_FILE_ACCEPT, readPhraseFile } from '../../phraseFile';
import { parsePhraseInput } from '../../PhraseInput';
import { QrScannerModal } from '../../QrScannerModal';
import { Key, LockOpen } from '../../icons';
import { Button, Callout, ModalFooter, PhraseInput, Spinner } from '../../ui';

/**
 * Inline phrase prompt for an encrypted backup (.pnbackup or .pnbackupz) that
 * fails decryption under the active vault's key: type, upload a QR image or
 * scan one for the backup's own recovery phrase. Phrase state stays local so
 * it is dropped as soon as unlock completes or cancels.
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
    const trimmed = parsePhraseInput(input) ?? input.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    const err = await onUnlock(trimmed);
    setBusy(false);
    if (err) setError(err);
  }

  async function handleUploadFile(file: File) {
    setScanning(true);
    setError(null);
    try {
      const result = await readPhraseFile(file);
      if (!result.ok) {
        setError(t(`auth:${result.errorKey}`));
        return;
      }
      setInput(result.phrase);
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
        onUploadFile={() => qrInputRef.current?.click()}
        uploadingFile={scanning}
        onScanQr={() => setShowScanner(true)}
        disabled={busy}
        autoFocus
      />

      <input
        ref={qrInputRef}
        type="file"
        accept={PHRASE_FILE_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleUploadFile(file);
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
