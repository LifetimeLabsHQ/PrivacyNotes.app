/**
 * Step 3's notes, history and settings in the person's own storage, as a sync
 * pass saves and reads them (docs/contrib/sync-protocol.md section 9;
 * own-storage.md 8.3, 8.4, 8.5, 8.6 and 8.8): the objects they live under,
 * their names in the removal queue, bounded parallel reads, which refusals of
 * our server are certain, and the queue's one write a pass.
 *
 * Callers load this module behind the literal `import.meta.env.DEV` when an
 * account's notes are in the storage, so a release build holds none of it
 * (decision 8).
 */
import { base64ToBytes, bytesToHex, UUID_SHAPE, type SupabaseClient } from '@notes/shared';
import type { StorageObject } from './ownStorageNative';
import type { ObjectStore } from './ownStorageObjects';
import { objectKey, parseObjectName } from './ownStorageNames';
import { recordSyncFault } from './syncFaults';

export { sameBytes } from './blobUploadRecovery';

/** 1 MB base64 cap matching `notes` and `note_versions` (migration 0187) so move-back always fits. */
export const HISTORY_MAX_STORED_BYTES = 1_048_576;

function nonceHex(nonceB64: string): string | null {
  let nonce: Uint8Array;
  try {
    nonce = base64ToBytes(nonceB64);
  } catch {
    return null;
  }
  return nonce.length === 24 ? bytesToHex(nonce) : null;
}

function relativeName(account: string, object: StorageObject | null): string | null {
  if (!object) return null;
  try {
    return objectKey(account, object).slice(account.length + 1);
  } catch {
    return null;
  }
}

/** The object a note's version is under (8.3): its id and the row's nonce as hex; null for a nonce of another length. */
export function versionObject(id: string, nonceB64: string): StorageObject | null {
  const nonce = nonceHex(nonceB64);
  return nonce ? { kind: 'note', id, nonce } : null;
}

/** The version's name under the account's folder, as the removal queue holds it; null for one that names no object of 8.3. */
export function versionName(account: string, id: string, nonceB64: string): string | null {
  return relativeName(account, versionObject(id, nonceB64));
}

/** The object a history version is under (8.3): its UUID and the row's nonce as hex; null for a bad id or nonce. */
export function historyObject(id: string, nonceB64: string): StorageObject | null {
  if (!UUID_SHAPE.test(id)) return null;
  const nonce = nonceHex(nonceB64);
  return nonce ? { kind: 'history', id, nonce } : null;
}

/** The history version's name under the account's folder, as the removal queue holds it; null for an invalid id or nonce. */
export function historyName(account: string, id: string, nonceB64: string): string | null {
  return relativeName(account, historyObject(id, nonceB64));
}

/** The object a settings blob is under (8.3): the blob's nonce as hex; null for a nonce of another length. */
export function settingsObject(nonceB64: string): StorageObject | null {
  const nonce = nonceHex(nonceB64);
  return nonce ? { kind: 'settings', nonce } : null;
}

/** The settings object's name under the account's folder, as the removal queue holds it; null for an invalid nonce. */
export function settingsName(account: string, nonceB64: string): string | null {
  return relativeName(account, settingsObject(nonceB64));
}

/** The object a device's current version list is under (8.3): its nonce as hex; null for a nonce of another length. */
export function listObject(nonceB64: string): StorageObject | null {
  const nonce = nonceHex(nonceB64);
  return nonce ? { kind: 'list', nonce } : null;
}

/** The version list object's name under the account's folder, as the removal queue holds it; null for an invalid nonce. */
export function listName(account: string, nonceB64: string): string | null {
  return relativeName(account, listObject(nonceB64));
}

/** Run an async task over `items` with at most `concurrency` calls in flight at once. */
export async function runBounded<T>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let index = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed) {
      const i = index++;
      if (i >= items.length) return;
      try {
        await fn(items[i]!);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
}

/**
 * Whether our server answered a write and refused it: an error with a code of
 * Postgres or PostgREST. A write with no answer (a dropped connection, a lost
 * reply, a gateway's page) may have landed, so the object it named may be the
 * row's now and is never queued.
 */
export function refusedForSure(err: { code?: string } | null | undefined): boolean {
  return typeof err?.code === 'string' && err.code.length > 0;
}

/**
 * The names a pass leaves for removal, in one write (8.6): objects it uploaded
 * that no row names, and versions a landed write superseded. A name queued
 * already keeps its time. A write that fails leaves them to the folder sweep.
 */
/** Our server refused a write because the account is deleted (migration 0136: `account_deleted`, PT403). */
export function accountGone(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && error.code === 'PT403' && /account_deleted/.test(error.message ?? '');
}

/**
 * Names for the removal queue (8.6). Answers 'gone' when our server refused
 * them because the account is deleted: nobody would ever remove them, so with
 * `objects` they are removed from the storage at once (a device still open
 * after an account deletion emptied the storage, PR 7a's web run).
 */
export async function queueNames(
  supabase: SupabaseClient,
  account: string,
  names: string[],
  step: 'push' | 'settings' = 'push',
  objects?: ObjectStore,
): Promise<'queued' | 'gone' | 'failed'> {
  if (names.length === 0) return 'queued';
  const { error, status } = await supabase
    .from('pending_storage_gc')
    .upsert(names.map((name) => ({ user_pubkey: account, name })), { onConflict: 'user_pubkey,name', ignoreDuplicates: true });
  if (!error) return 'queued';
  if (accountGone(error)) {
    for (const name of names) {
      const object = parseObjectName(name);
      if (objects && object) await objects.remove(object).catch(() => {});
    }
    return 'gone';
  }
  recordSyncFault({ step, status, code: error.code || 'storage-queue' });
  return 'failed';
}
