/**
 * File size validation for attachments.
 *
 * The encrypted vault stores the user's own files as opaque, client-side
 * encrypted blobs - the server never sees file names, types, or contents,
 * and vault files are never shared externally. Any file type is therefore
 * allowed; the only limit is per-file size (a quota/cost constraint, not a
 * security one). A file input that takes everything therefore carries no
 * `accept` attribute at all, which is the only portable way to say so.
 */

import { inNativeShell } from './appShell';
import { isDemoMode } from './demo';
import { isUnsyncedLocalVault } from './localOnly';
import { liveAccount } from './liveSignIn';
import { ownStorageNow } from './ownStorageUse';
import { formatBytes as formatFileSize } from './formatBytes';
import i18n from './i18n';
import { FILE_SIZE_LIMIT_FREE, FILE_SIZE_LIMIT_PRO_WEB, FILE_SIZE_LIMIT_PRO_APP, FILE_SIZE_LIMIT_WHOLE, formatFileLimit } from './attachmentLimits';
export { FILE_SIZE_LIMIT_PRO_APP, formatFileLimit } from './attachmentLimits';
export { formatFileSize };

export interface PerFileLimitOptions {
  /** Override platform detection (defaults to `inNativeShell()`). */
  native?: boolean;
}

/** Display only a limit that the current backend can accept. Add-ons
 * increase total space, while the per-file limit stays the same. */
export function perFileLimit(isPro: boolean, _hasStorageSub = false, opts: PerFileLimitOptions = {}): number {
  if (!isPro) return FILE_SIZE_LIMIT_FREE;
  if (isDemoMode() || isUnsyncedLocalVault()) return FILE_SIZE_LIMIT_WHOLE;
  const account = liveAccount();
  const storage = account && ownStorageNow(account);
  if (storage && (storage.use === 'closed' ||
    (storage.use === 'bucket' && (!storage.backend.multipart || storage.backend.multipart.overwriteOnly)))) return FILE_SIZE_LIMIT_WHOLE;
  const isNative = opts.native ?? inNativeShell();
  return isNative ? FILE_SIZE_LIMIT_PRO_APP : FILE_SIZE_LIMIT_PRO_WEB;
}

export type ValidationResult =
  | { ok: true }
  | { ok: false; error: string };

export function validateAttachment(
  file: { size: number },
  isPro: boolean,
  hasStorageSub = false,
  opts: PerFileLimitOptions = {},
): ValidationResult {
  const limit = perFileLimit(isPro, hasStorageSub, opts);
  if (file.size > limit) {
    if (formatFileSize(file.size) === formatFileSize(limit)) {
      return { ok: false, error: i18n.t('importExport:upload.errorOverLimit', { limit: formatFileLimit(limit) }) };
    }
    if (!isPro) {
      return {
        ok: false,
        error: i18n.t('importExport:upload.errorTooLargeFree', {
          size: formatFileSize(file.size),
          limit: limit / (1000 * 1000),
        }),
      };
    }
    return {
      ok: false,
      error: i18n.t('importExport:upload.errorTooLargeSize', {
        size: formatFileSize(file.size),
        limit: formatFileLimit(limit),
      }),
    };
  }

  return { ok: true };
}

/**
 * Check if a file is an image type that should be handled by the
 * existing image pipeline (processImage → EncryptedImage node)
 * rather than the generic attachment pipeline.
 */
export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/');
}
