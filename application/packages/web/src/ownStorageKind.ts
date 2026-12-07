/**
 * Rules of a person's own storage that differ by kind, S3 or WebDAV
 * (docs/contrib/own-storage.md, PR 5), kept in one module for the modules
 * that would each ask the kind on their own: what names a storage of each kind, which kind
 * a page reaches, which answers say "not there" and "the secret was refused",
 * and the file and object stores a storage opens over one transport. Other
 * kind branches remain in the setting, the restore screen and the form checks
 * (own-storage.md, PR 5, "As built (2026-12-03)").
 *
 * No import of its own at load (types only): the adapters load on demand in
 * `openStores`, so a screen that only reads a storage's settings pulls in none
 * of them.
 */
import type { BlobBackend } from './blobStore';
import type { Fields, Kind } from './ownStorageForm';
import type { RestoreStorageRequest, StorageAnswer, StorageRequest } from './ownStorageNative';
import type { ObjectStore } from './ownStorageObjects';
import type { SignedTarget } from './s3SignedTransport';
import type { S3Transport } from './s3Transport';

/** What names a storage, by kind: no account, no state, never the secret. A record and a request both carry it. */
export type StorageSettings = RestoreStorageRequest;
type S3Settings = Extract<StorageSettings, { kind: 's3' }>;

/** The settings the setup's fields name, trimmed as the command takes them (an S3 endpoint without its trailing slashes). */
export function settingsOfFields(f: Fields, style: 'path' | 'host' = 'path'): StorageSettings {
  return f.kind === 'webdav'
    ? { kind: 'webdav', address: f.address.trim(), user: f.user.trim() }
    : { kind: 's3', endpoint: f.endpoint.trim().replace(/\/+$/, ''), bucket: f.bucket.trim(), region: f.region.trim(), style, keyId: f.keyId.trim() };
}

/** The settings alone of a record or a request, as they are (no field trimmed). */
export function settingsOf(of: StorageSettings): StorageSettings {
  return of.kind === 'webdav' ? { kind: 'webdav', address: of.address, user: of.user } : { kind: 's3', ...s3Target(of) };
}

/** The request the app's commands take for a storage of `account`. */
export function requestOf(of: StorageSettings, account: string): StorageRequest {
  return of.kind === 'webdav' ? { kind: 'webdav', account, address: of.address, user: of.user } : { kind: 's3', account, ...s3Target(of) };
}

/** What a page's signer needs of an S3 storage (s3SignedTransport.ts). */
export function s3Target(of: S3Settings): SignedTarget {
  return { endpoint: of.endpoint, bucket: of.bucket, region: of.region, style: of.style, keyId: of.keyId };
}

/** Whether a page reaches a storage of this kind with a secret typed on it: S3 only; WebDAV runs only through the app's command (PR 5). */
export function pageReaches<T extends { kind: Kind }>(of: T): of is Extract<T, { kind: 's3' }> {
  return of.kind === 's3';
}

/** A 404 that says the object is not there: any on WebDAV, `NoSuchKey` on S3 (a bucket that is gone answers 404 with a code of its own). */
export function isGone(kind: Kind, a: StorageAnswer): boolean {
  return a.status === 404 && (kind === 'webdav' || a.s3Code === 'NoSuchKey');
}

/** An answer that says the storage refused this device's secret: 401 on WebDAV (rule 15), 403 `SignatureDoesNotMatch` on S3. */
export function secretRefused(kind: Kind, a: StorageAnswer): boolean {
  return kind === 'webdav' ? a.status === 401 : a.status === 403 && a.s3Code === 'SignatureDoesNotMatch';
}

/** A storage's file store and step 3 object store, over the same transport. */
export async function openStores(kind: Kind, account: string, transport: S3Transport): Promise<{ files: BlobBackend; objects: ObjectStore }> {
  if (kind === 'webdav') {
    const [{ webdavBackend }, { objectStore }] = await Promise.all([import('./webdavBackend'), import('./ownStorageObjects')]);
    return { files: webdavBackend(account, transport), objects: objectStore(transport, account, 'webdav') };
  }
  const [{ s3Backend }, { objectStore }] = await Promise.all([import('./s3Backend'), import('./ownStorageObjects')]);
  return { files: s3Backend(account, transport), objects: objectStore(transport, account, 's3') };
}
