import { Suspense, useState, useRef } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { generatePhrase } from '@notes/shared';
import { Check, Copy, EyeSlash, FileText, QrCode } from '../icons';
import { QRCodeCanvas } from 'qrcode.react';
import { clearClipboardSupported, copySecretText } from '../clipboard';
import { buildPhraseFile, PHRASE_FILE_NAME } from '../phraseFile';
import { buildSignInCode } from '../qrSignIn';
import { saveBlob } from '../saveFile';
import { useSecretOnScreen } from '../privacyScreen';
import { RevealGate } from '../RevealGate';
import { PHRASE_CHANGE_PREVIEW } from '../phraseLaunch';
import { Button, ButtonRow, Callout, Checkbox } from '../ui';
import { isInstalledApp, PhraseLengthChoice, SyncCheckbox, TrustDeviceCheckbox } from './shared';

export function CreatePhrase({
  initialPhrase,
  onReady,
  onBack,
  trustDevice,
  onTrustDeviceChange,
  syncOn,
  onSyncOnChange,
}: {
  initialPhrase?: string;
  onReady: (phrase: string) => void;
  onBack: () => void;
  trustDevice: boolean;
  onTrustDeviceChange: (v: boolean) => void;
  syncOn: boolean;
  onSyncOnChange: (v: boolean) => void;
}) {
  const { t } = useTranslation('auth');
  const [phrase, setPhrase] = useState(() => initialPhrase || generatePhrase());
  const [visibility, setVisibility] = useState<'unseen' | 'visible' | 'hidden'>('unseen');
  const sealed = visibility !== 'visible';
  const canConfirm = visibility !== 'unseen';
  // The new phrase is on screen only while revealed: no capture of it.
  useSecretOnScreen(!sealed);
  const [confirmed, setConfirmed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  // The phrase files whose last save failed. A failed native save can leave an
  // empty or partial file, so a file's message stays until that same file
  // saves; a dismissed dialog changes nothing.
  const [failedFiles, setFailedFiles] = useState<ReadonlySet<string>>(() => new Set());
  const qrWrapperRef = useRef<HTMLDivElement | null>(null);

  const words = phrase.split(' ');

  // A new phrase of the picked length, in place: nothing was saved under the
  // one on screen, so what the person confirmed or saved starts over.
  function switchLength(length: 12 | 24) {
    if (length === words.length) return;
    setPhrase(generatePhrase(length));
    if (sealed) setVisibility('unseen');
    setConfirmed(false);
    setCopied(false);
    setCopyFailed(false);
    setFailedFiles(new Set());
  }

  async function copyPhrase() {
    try {
      await copySecretText(phrase);
      setCopyFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
      setCopyFailed(clearClipboardSupported());
    }
  }

  // Download only. Never route the phrase through `navigator.share` -
  // it decrypts the entire vault. Direct local save only (same rule as
  // PhraseView's Save QR).
  async function savePhraseFile(blob: Blob, filename: string) {
    // Direct local save only (web download / native Save As).
    const saved = await saveBlob(blob, filename);
    if (!saved.ok && saved.reason === 'cancelled') return;
    setFailedFiles((files) => {
      const next = new Set(files);
      if (saved.ok) next.delete(filename);
      else next.add(filename);
      return next;
    });
  }

  async function handleDownloadTxt() {
    const text = buildPhraseFile(phrase, {
      title: t('createPhrase.txtTitle'),
      oneLine: t('createPhrase.txtOneLine', { count: phrase.split(' ').length }),
      footer: t('createPhrase.txtFooter', { count: phrase.split(' ').length }),
    });
    await savePhraseFile(new Blob([text], { type: 'text/plain' }), PHRASE_FILE_NAME);
  }

  async function handleDownloadQR() {
    const canvas = qrWrapperRef.current?.querySelector('canvas');
    if (!canvas) return;
    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((b) => resolve(b), 'image/png');
      } catch {
        resolve(null);
      }
    });
    if (!blob) return;
    await savePhraseFile(blob, 'privacynotes-phrase-qr.png');
  }

  return (
    <div className="space-y-3 sm:space-y-4">
      <Callout tone="warning">
        <Trans i18nKey="auth:createPhrase.warning" components={{ strong: <strong /> }} />
      </Callout>

      {PHRASE_CHANGE_PREVIEW && <Suspense fallback={null}><PhraseLengthChoice words={words.length} onChange={switchLength} /></Suspense>}

      {sealed ? (
        <RevealGate
          compact
          tone="warning"
          glyph={EyeSlash}
          heading={t('security:phraseView.sealedHeading')}
          body={t('security:phraseView.sealedBody', { count: words.length })}
          actionLabel={t('security:phraseView.sealedReveal')}
          onReveal={() => setVisibility('visible')}
        />
      ) : (
        <>
          {/* Two columns below sm: at 375px a three-column cell holds 69px of
              content, and an eight-letter word plus its index needs 87px, so
              the longest words in the BIP-39 list painted over the cell border
              and into the next one. */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" dir="ltr">
            {/* rtl-ok: BIP-39 phrase words, always LTR */}
            {words.map((w, i) => (
              <div
                key={i}
                className="rounded-md bg-[var(--wl-bg)] border border-[var(--wl-line)] text-[var(--wl-ink)] px-3 py-2 text-body font-mono"
              >
                <span className="text-[var(--wl-muted)] text-small me-1">{i + 1}.</span>
                {w}
              </div>
            ))}
          </div>

          <Button
            variant="primary"
            icon={<EyeSlash aria-hidden="true" />}
            onClick={() => setVisibility('hidden')}
            className="w-full"
          >
            {t('security:phraseView.hidePhrase')}
          </Button>

          <ButtonRow>
            <Button
              variant={copied ? 'primary' : 'secondary'}
              icon={copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              onClick={copyPhrase}
            >
              {copied ? t('createPhrase.copied') : t('common:actions.copy')}
            </Button>
            <Button
              icon={<FileText aria-hidden="true" />}
              onClick={() => { void handleDownloadTxt(); }}
            >
              {t('createPhrase.downloadTxt')}
            </Button>
            <Button
              icon={<QrCode aria-hidden="true" />}
              onClick={() => { void handleDownloadQR(); }}
            >
              {t('createPhrase.downloadQr')}
            </Button>
          </ButtonRow>
        </>
      )}

      {copyFailed && <Callout tone="danger">{t('common:ninja.lorem.copyFailed')}</Callout>}
      {failedFiles.size > 0 && (
        <p className="text-body text-danger">{t('createPhrase.saveFailed')}</p>
      )}

      {/* Hidden QR canvas: stays mounted so Download QR can always read
          it. marginSize=4 bakes a spec-compliant quiet zone into the
          canvas pixels (see PhraseView for the full rationale). */}
      <div className="hidden" ref={qrWrapperRef} aria-hidden="true">
        <QRCodeCanvas value={buildSignInCode(phrase)} size={320} level="M" marginSize={4} />
      </div>

      <Checkbox
        card
        disabled={!canConfirm}
        checked={confirmed}
        onChange={(e) => setConfirmed(e.target.checked)}
        label={<span className="font-medium">{t('createPhrase.stored')}</span>}
      />

      {(() => {
        const installed = isInstalledApp();
        const localOnly = !syncOn && installed;
        return (
          <>
            <SyncCheckbox syncOn={syncOn} onSyncOnChange={onSyncOnChange} restoreBy="phrase" localOnly={installed} />
            <TrustDeviceCheckbox
              trustDevice={localOnly ? true : trustDevice}
              onTrustDeviceChange={onTrustDeviceChange}
              disabled={localOnly}
              description={localOnly ? t('trustDevice.lockedLocalOnly') : undefined}
            />
          </>
        );
      })()}

      <ButtonRow>
        <Button action="back" onClick={onBack}>
          {t('createPhrase.oneClickInstead')}
        </Button>
        <Button
          action="next"
          variant="primary"
          onClick={() => onReady(phrase)}
          disabled={!canConfirm || !confirmed}
        >
          {t('continue')}
        </Button>
      </ButtonRow>

    </div>
  );
}
