import { useCallback, useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { parseTotpScan } from '@notes/shared';
import { Upload } from './icons';
import { extractPhraseFromScan } from './qrSignIn';
import { parseCollabLinkInput } from './collab/joinLink';
import { isLinuxNative } from './devices';
import { Brand } from './Brand';
import { Button, Modal } from './ui';

import type { GoogleTransfer } from './import/googleAuthenticator';

export type QrScannerMode = 'signIn' | 'totp' | 'transfer' | 'collab';

/** Camera + image/paste QR scanner for sign-in and 2FA setup. Dynamically imports `qr-scanner`. */
export function QrScannerModal({
  mode = 'signIn',
  transfer,
  allowBareSecret = false,
  onScanned,
  onClose,
}: {
  mode?: QrScannerMode;
  transfer?: GoogleTransfer;
  /** In 'totp' mode, also accept a bare Base32 secret QR (when attaching inside an open login). */
  allowBareSecret?: boolean;
  onScanned: (value: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('auth');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const closed = useRef(false);
  const scannerRef = useRef<{ stop: () => void; destroy: () => void } | null>(
    null
  );
  // Cache the qr-scanner module after first dynamic import so the
  // "upload image" / paste path doesn't re-import (and works even when
  // the live camera path errored out).
  const qrScannerModRef = useRef<typeof import('qr-scanner').default | null>(null);
  const onScannedRef = useRef(onScanned);
  onScannedRef.current = onScanned;
  const [status, setStatus] = useState<'loading' | 'running' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  // Non-fatal hint shown under the viewfinder.
  const [hint, setHint] = useState<string | null>(null);
  const [scanningImage, setScanningImage] = useState(false);

  const validateDecoded = useCallback((decoded: string, fromImage: boolean): string | null => {
    if (mode === 'collab') {
      const parsed = parseCollabLinkInput(decoded);
      if (parsed) return decoded.trim();
      setHint(t('qrScanner.notCollabCode'));
      return null;
    }
    if (mode === 'transfer') {
      try {
        const result = transfer?.add(decoded);
        if (result?.complete) return result.complete.map(part => part.raw).join('\n');
        setHint(result ? t('qrScanner.progress', { scanned: result.count, total: result.total }) : t('qrScanner.otherBatch'));
      } catch {
        setHint(t('qrScanner.transferHint'));
      }
      return null;
    }
    if (mode === 'totp') {
      const res = parseTotpScan(decoded, { allowBareSecret });
      if (res.ok) return res.value.uri;
      if (res.reason === 'hotp_unsupported') {
        setHint(t('qrScanner.hotpUnsupported'));
      } else if (res.reason === 'migration_unsupported') {
        setHint(t('qrScanner.migrationUnsupported'));
      } else {
        setHint(t('qrScanner.notTotpCode'));
      }
      return null;
    }
    const phrase = extractPhraseFromScan(decoded);
    if (!phrase) {
      setHint(t(fromImage ? 'qrScanner.imageNotSignInCode' : 'qrScanner.notSignInCode'));
      return null;
    }
    return phrase;
  }, [mode, transfer, allowBareSecret, t]);

  async function loadQrScanner() {
    if (qrScannerModRef.current) return qrScannerModRef.current;
    const mod = await import('qr-scanner');
    const QrScanner = mod.default ?? mod;
    qrScannerModRef.current = QrScanner;
    return QrScanner;
  }

  const handleImageFile = useCallback(async (file: File) => {
    setHint(null);
    setScanningImage(true);
    try {
      const QrScanner = await loadQrScanner();
      // scanImage accepts File/Blob/HTMLImageElement and returns a string.
      const decoded: string = await QrScanner.scanImage(file);
      if (closed.current) return;
      const valid = validateDecoded(decoded, true);
      if (!valid) return;
      closed.current = true;
      // Stop the live camera before handing off so the LED turns off immediately.
      try {
        scannerRef.current?.stop();
      } catch {
        /* ignore */
      }
      onScannedRef.current(valid);
    } catch {
      // qr-scanner throws a plain Error when no code is found.
      setHint(t('qrScanner.imageUnreadable'));
    } finally {
      setScanningImage(false);
      // Reset the input so picking the same file again still fires onChange.
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }, [validateDecoded, t]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handleImageFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleImageFile]);

  useEffect(() => {
    let cancelled = false;
    closed.current = false;

    async function boot() {
      try {
        // Dynamic import so the ~30KB scanner + worker aren't pulled
        // into the critical onboarding bundle.
        const QrScanner = await loadQrScanner();
        if (cancelled) return;

        if (!videoRef.current) return;

        // The Linux app's WebKitGTK has requestVideoFrameCallback but never
        // calls it for a camera stream, and qr-scanner prefers it to
        // requestAnimationFrame when it exists, so the live scan loop would
        // never run: the picture shows and no code is ever read. Without it
        // the library falls back. Nothing else in the app uses it.
        if (isLinuxNative() && 'requestVideoFrameCallback' in HTMLVideoElement.prototype) {
          delete (HTMLVideoElement.prototype as { requestVideoFrameCallback?: unknown }).requestVideoFrameCallback;
        }

        // Fail loudly if the device has no camera at all (desktop
        // without webcam, iframe with camera permission blocked, etc).
        // We still surface the upload-image / paste fallback in this case so
        // the user isn't fully stranded.
        if (typeof QrScanner.hasCamera === 'function') {
          const hasCamera = await QrScanner.hasCamera();
          if (!hasCamera) {
            throw new Error(t('qrScanner.noCamera'));
          }
        }

        const scanner = new QrScanner(
          videoRef.current,
          (result: { data: string } | string) => {
            // Older builds pass the raw string; newer ones pass a
            // { data } object when `returnDetailedScanResult: true`.
            const decoded =
              typeof result === 'string' ? result : result?.data ?? '';
            if (cancelled || closed.current) return;
            const valid = validateDecoded(decoded, false);
            if (!valid) return;
            closed.current = true;
            // Stop the camera immediately so the camera LED turns off the
            // instant we have what we need, then hand the value up.
            try {
              scanner.stop();
            } catch {
              /* ignore - destroy() in cleanup will finish the job */
            }
            onScannedRef.current(valid);
          },
          {
            returnDetailedScanResult: true,
            highlightScanRegion: false,
            highlightCodeOutline: true,
            preferredCamera: 'environment',
          }
        );

        scannerRef.current = scanner;
        await scanner.start();
        if (cancelled) {
          scanner.destroy();
          return;
        }
        setStatus('running');
      } catch (err) {
        if (cancelled) return;
        const message =
          err instanceof Error ? err.message : t('qrScanner.startFailed');
        // Friendlier copy for the common cases.
        const friendly =
          /permission|denied|NotAllowedError/i.test(message)
            ? t('qrScanner.permissionDenied')
            : /NotFoundError|no camera|hasCamera/i.test(message)
              ? t('qrScanner.cameraNotFound')
              : /Failed to fetch dynamically imported module|Importing a module script failed/i.test(message)
                ? t('qrScanner.staleTab')
                : message;
        setError(friendly);
        setStatus('error');
      }
    }

    boot();

    return () => {
      cancelled = true;
      closed.current = true;
      const s = scannerRef.current;
      if (s) {
        try {
          s.stop();
        } catch {
          /* ignore */
        }
        try {
          s.destroy();
        } catch {
          /* ignore */
        }
      }
      scannerRef.current = null;
    };
  }, [validateDecoded, t]);

  return (
    <Modal
      onClose={onClose}
      layer={mode === 'collab' ? 'z-[70]' : undefined}
      title={t(
        mode === 'collab'
          ? 'qrScanner.collabTitle'
          : mode === 'transfer'
            ? 'qrScanner.transferTitle'
            : mode === 'totp'
              ? 'qrScanner.totpTitle'
              : 'qrScanner.title',
      )}
      header="bar"
      className="max-w-md overflow-hidden"
    >

        <div className="relative bg-black aspect-square flex items-center justify-center">
          <video
            ref={videoRef}
            className="w-full h-full object-cover"
            playsInline
            muted
          />
          {status === 'running' && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative h-52 w-52">
                <span className="absolute top-0 start-0 h-7 w-7 border-t-[3px] border-s-[3px] border-accent rounded-ss-lg" />
                <span className="absolute top-0 end-0 h-7 w-7 border-t-[3px] border-e-[3px] border-accent rounded-se-lg" />
                <span className="absolute bottom-0 start-0 h-7 w-7 border-b-[3px] border-s-[3px] border-accent rounded-es-lg" />
                <span className="absolute bottom-0 end-0 h-7 w-7 border-b-[3px] border-e-[3px] border-accent rounded-ee-lg" />
              </div>
            </div>
          )}
          {status === 'loading' && (
            <div className="absolute inset-0 flex items-center justify-center text-white text-small">
              {t('qrScanner.startingCamera')}
            </div>
          )}
          {status === 'error' && (
            <div /* theme-ok: the camera well is dark in every theme */ className="absolute inset-0 bg-neutral-900 flex flex-col items-center justify-center text-center p-6 text-body text-neutral-200">
              <div className="mb-2 text-red-400 font-medium">
                {t('qrScanner.cameraUnavailable')}
              </div>
              <div /* theme-ok: on the dark camera well */ className="text-small text-neutral-400">{error}</div>
            </div>
          )}
          {scanningImage && (
            <div className="absolute inset-0 bg-black/70 flex items-center justify-center text-white text-small">
              {t('qrScanner.readingImage')}
            </div>
          )}
        </div>

        {hint && (
          <div role="status" className="px-5 py-2 text-small text-warning bg-warning/10 border-t border-warning/30">
            {hint}
          </div>
        )}

        <div className="px-5 py-3 border-t border-divider flex items-center justify-between gap-3">
          <div className="text-small text-pn-muted leading-relaxed">
            {t(mode !== 'signIn' ? 'qrScanner.pasteOrUploadHint' : 'qrScanner.uploadHint')}
          </div>
          <Button
            icon={<Upload aria-hidden="true" />}
            onClick={() => fileInputRef.current?.click()}
            disabled={scanningImage}
            className="shrink-0"
          >
            {t('qrScanner.uploadImage')}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImageFile(file);
            }}
          />
        </div>

        <div className="px-5 py-3 border-t border-divider text-small text-pn-muted leading-relaxed">
          {mode === 'collab' ? t('qrScanner.collabFooter') : mode === 'transfer' ? t('qrScanner.transferHint') : mode === 'totp' ? (
            t('qrScanner.totpFooter')
          ) : (
            <Trans
              i18nKey="auth:qrScanner.footer"
              components={{ brand: <Brand /> }}
            />
          )}
        </div>
    </Modal>
  );
}
