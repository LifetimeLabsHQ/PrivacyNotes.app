/**
 * Step 3's notes, history and settings in the person's own storage, as a sync pass saves
 * and reads them: object
 * names, the removal queue (one write a pass), bounded parallel reads, which refusals of our
 * server are certain. Callers load it behind the literal `import.meta.env.DEV` (decision 8).
 */
import { diagnosticWriter } from './syncDiagnostics';
import { base64ToBytes, bytesToHex, UUID_SHAPE, type SupabaseClient } from '@notes/shared';
import type { StorageObject } from './ownStorageNative';
import type { ObjectStore } from './ownStorageObjects';
import { storageSighting } from './ownStorageUse';
import { objectKey } from './ownStorageNames';
import { recordSyncFault } from './syncFaults';

export { sameBytes } from './blobUploadRecovery';

/** 1 MB base64 cap matching `notes` and `note_versions` (migration 0187) so move-back always fits. */
export const HISTORY_MAX_STORED_BYTES = 1_048_576;

export function nonceHex(nonceB64: string): string | null {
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
  if (!UUID_SHAPE.test(id)) return null;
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

/** Our server refused a write because the account is deleted (migration 0136: `account_deleted`, PT403). */
export function accountGone(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && error.code === 'PT403' && /account_deleted/.test(error.message ?? '');
}

// A queue refusal cannot authorize a deletion in the person's storage.
// Leave unqueued objects to the folder sweep (ownStorageNotes.test.ts).
export async function queueNames(
  supabase: SupabaseClient,
  account: string,
  names: string[],
  step: 'push' | 'settings' = 'push',
  objects?: ObjectStore,
  stillCurrent?: () => boolean,
): Promise<'queued' | 'gone' | 'failed'> {
  const reportFault = diagnosticWriter(recordSyncFault, account);
  if (names.length === 0) return 'queued';
  if (stillCurrent?.() === false) return 'failed';
  const sighting = objects && storageSighting(account, objects);
  const { error, status } = await supabase
    .from('pending_storage_gc')
    .upsert(names.map((name) => ({ user_pubkey: account, name })), { onConflict: 'user_pubkey,name', ignoreDuplicates: true });
  if (!error) {
    if (sighting) {
      const current = () => sighting.current() && stillCurrent?.() !== false;
      await import('./ownStorageCleanupState')
        .then(({ mergeSweepFirstSeen }) => mergeSweepFirstSeen(account, [{ orphanNames: names }], Date.now(), current, sighting.nonce))
        .catch(() => {});
    }
    return 'queued';
  }
  if (accountGone(error)) return 'gone';
  reportFault({ step, status, code: error.code || 'storage-queue' });
  return 'failed';
}
