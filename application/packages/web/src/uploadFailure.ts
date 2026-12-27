import { isPermanentUploadError } from './blobStore';
import i18n from './i18n';

/** Only a saved note with a local copy can promise a retry in the background.
 * A provider's quota has no connection to the account's storage add-on. */
export function uploadFailure(err: unknown, own: boolean, saved = false): {
  error: string;
  errorCode?: 'storage-full' | 'storage-full-kept';
} {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const { kind, status, refusedForGood } = (err ?? {}) as { kind?: string; status?: number; refusedForGood?: boolean };
  const t = i18n.t.bind(i18n);
  if ((err as { name?: unknown } | null)?.name === 'QuotaExceededError') return { error: t('importExport:upload.deviceFull') };
  if (message === 'attachment_header_too_large') return { error: t('importExport:upload.metadataTooLarge') };
  if (message === 'strong ETag required') return { error: t('importExport:upload.providerTags') };
  if (message === 'multipart_unavailable') return { error: t('importExport:upload.connectStorage') };
  if (message.startsWith('Sync is paused')) return { error: t('importExport:upload.resumeSync') };
  if (message.startsWith('Uploads are paused until connected to Wi-Fi')) return { error: t('importExport:upload.waitForWifi') };
  if (kind === 'quota' || status === 507 || message === 'HTTP 507' || /quota exceeded/i.test(message)) {
    if (own) return { error: saved ? t('importExport:upload.providerFullKept') : t('importExport:upload.providerFull') };
    return saved
      ? { error: t('importExport:upload.errorStorageFullKept'), errorCode: 'storage-full-kept' }
      : { error: t('importExport:upload.errorStorageFull'), errorCode: 'storage-full' };
  }
  if (status === 413 || kind === 'too_large' || refusedForGood || isPermanentUploadError(message)) {
    return { error: own ? t('ownStorage:app.uploadRefused') : t('importExport:upload.requestTooLarge') };
  }
  if (own && (status === 401 || status === 403 || /^HTTP 40[13]$/.test(message))) {
    return { error: t('importExport:upload.checkAccess') };
  }
  if (status === 412 || kind === 'exists') return { error: t('importExport:upload.storageChanged') };
  if (kind === 'upload_limit') return { error: t('importExport:upload.dailyLimit') };
  if (status === 429 || kind === 'rate_limited') return { error: t('importExport:upload.tryLater') };
  if (own && saved) return { error: t('ownStorage:app.uploadKept') };
  if (saved) return { error: t('importExport:upload.localCopy') };
  return { error: t('importExport:upload.interrupted') };
}
