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
import { formatBytes } from './formatBytes';
import i18n from './i18n';

/** Per-file size limits in bytes (decimal SI, matching formatBytes and server caps). */
const FILE_SIZE_LIMIT_FREE = 5 * 1000 * 1000;            // 5 MB
const FILE_SIZE_LIMIT_PRO_WEB = 2 * 1000 * 1000 * 1000;  // 2 GB
// Spec: docs/internal/plans/r2-migration-spec.md (section 8: Phase A3 multipart ceiling)
export const FILE_SIZE_LIMIT_PRO_APP = 5 * 1000 * 1000 * 1000; // 5 GB
/** WebDAV has no S3 multipart upload, so Own Storage over WebDAV stays capped at 100 MB. */
export const FILE_SIZE_LIMIT_WEBDAV = 100 * 1000 * 1000;       // 100 MB

export interface PerFileLimitOptions {
  /** Override platform detection (defaults to `inNativeShell()`). */
  native?: boolean;
  /** True when the active Own Storage target is WebDAV (single-PUT only). */
  webdav?: boolean;
}

/** Resolve the per-file size limit for a user's tier and platform.
 *  Pro (with or without a storage add-on, and Own Storage on S3) gets 5 GB in
 *  desktop/mobile apps and 2 GB in browsers; Free stays at 5 MB. Total vault
 *  storage still caps any upload to the remaining quota. */
export function perFileLimit(isPro: boolean, _hasStorageSub = false, opts: PerFileLimitOptions = {}): number {
  if (!isPro) return FILE_SIZE_LIMIT_FREE;
  if (opts.webdav) return FILE_SIZE_LIMIT_WEBDAV;
  const isNative = opts.native ?? inNativeShell();
  return isNative ? FILE_SIZE_LIMIT_PRO_APP : FILE_SIZE_LIMIT_PRO_WEB;
}

/** Clean whole-unit label for size limits ("5 MB", "100 MB", "2 GB", "5 GB"). */
export function formatFileLimit(bytes: number): string {
  if (bytes >= 1000 * 1000 * 1000 && bytes % (1000 * 1000 * 1000) === 0) return `${bytes / (1000 * 1000 * 1000)} GB`;
  if (bytes >= 1000 * 1000 && bytes % (1000 * 1000) === 0) return `${bytes / (1000 * 1000)} MB`;
  return formatBytes(bytes);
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

/**
 * Alias of formatBytes. One decimal formatter is the single source of truth
 * for every size the user sees, so per-file sizes and the storage quota can
 * never drift apart. Kept as a named export for existing call sites.
 */
export const formatFileSize = formatBytes;
