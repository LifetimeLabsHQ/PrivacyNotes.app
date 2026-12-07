import { parseTotpScan, type ParsedTotpUri } from '@notes/shared';

export type TotpQrFileOutcome =
  | { ok: true; value: ParsedTotpUri }
  | {
      ok: false;
      errorKey:
        | 'qrScanner.hotpUnsupported'
        | 'qrScanner.migrationUnsupported'
        | 'qrScanner.notTotpCode'
        | 'qrScanner.imageUnreadable';
    };

type QrScannerModule = {
  scanImage: (
    img: File | Blob,
    options?: { returnDetailedScanResult?: boolean },
  ) => Promise<{ data: string } | string>;
};

/**
 * Decode a 2FA QR image file (upload or pasted screenshot) without opening the
 * camera. Lazily imports `qr-scanner` so it stays off the app boot path.
 */
export async function decodeTotpQrFile(
  file: File | Blob,
  opts?: { allowBareSecret?: boolean },
): Promise<TotpQrFileOutcome> {
  let decoded = '';
  try {
    const mod = await import('qr-scanner');
    const scanner = ((mod as { default?: QrScannerModule }).default ?? mod) as unknown as QrScannerModule;
    const raw = await scanner.scanImage(file, { returnDetailedScanResult: true });
    decoded = typeof raw === 'string' ? raw : raw?.data ?? '';
  } catch {
    return { ok: false, errorKey: 'qrScanner.imageUnreadable' };
  }

  const res = parseTotpScan(decoded, opts);
  if (res.ok) return { ok: true, value: res.value };
  if (res.reason === 'hotp_unsupported') return { ok: false, errorKey: 'qrScanner.hotpUnsupported' };
  if (res.reason === 'migration_unsupported') return { ok: false, errorKey: 'qrScanner.migrationUnsupported' };
  return { ok: false, errorKey: 'qrScanner.notTotpCode' };
}
