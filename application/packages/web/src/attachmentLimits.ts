import { formatBytes } from './formatBytes';

/** Per-file size limits in bytes (decimal SI, matching formatBytes and server caps). */
export const FILE_SIZE_LIMIT_FREE = 5 * 1000 * 1000;            // 5 MB
export const FILE_SIZE_LIMIT_PRO_WEB = 2 * 1000 * 1000 * 1000;  // 2 GB
export const FILE_SIZE_LIMIT_PRO_APP = 5 * 1000 * 1000 * 1000; // 5 GB
/** The old whole-buffer fallback for local vaults and single-request targets. */
export const FILE_SIZE_LIMIT_WHOLE = 100 * 1000 * 1000;       // 100 MB

/** Clean whole-unit label for size limits ("5 MB", "100 MB", "2 GB", "5 GB"). */
export function formatFileLimit(bytes: number): string {
  if (bytes >= 1000 * 1000 * 1000 && bytes % (1000 * 1000 * 1000) === 0) return `${bytes / (1000 * 1000 * 1000)} GB`;
  if (bytes >= 1000 * 1000 && bytes % (1000 * 1000) === 0) return `${bytes / (1000 * 1000)} MB`;
  return formatBytes(bytes);
}

// A transaction abort can wrap a quota error even after every put succeeded.
export function isLocalQuotaError(err: unknown): boolean {
  const seen = new Set<object>();
  function matches(value: unknown): boolean {
    if (!value || typeof value !== 'object' || seen.has(value)) return false;
    const error = value as { name?: unknown; inner?: unknown; cause?: unknown; failures?: unknown };
    if (error.name === 'QuotaExceededError') return true;
    seen.add(value);
    return matches(error.inner) || matches(error.cause)
      || (error.name === 'BulkError' && Array.isArray(error.failures) && error.failures.some(matches));
  }
  return matches(err);
}
