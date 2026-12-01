/**
 * The emptying of an account's own storage (docs/contrib/own-storage.md O3,
 * 8.2 S10, 8.10; step 3's PR 7a, D7): the files and every kind of step 3
 * (notes, history, settings, the lists), of this account only. One function
 * for the two places that empty a storage:
 * - deleting the account (DangerZone.tsx), after `delete-account` answered;
 * - the dead man's switch (ownStorageUse.ts, `startEmptying`), on the first
 *   device that sees the wipe, only when the person armed it for the storage:
 *   a job of its own there, which calls this again until a pass is done.
 *
 * It never names anything outside the account's folder: the file backend and
 * the object store both build every name under the account. What it could
 * not remove is counted, so the caller can say it or try again; `left` is
 * null when the storage did not list, so nothing can be said of what stayed.
 *
 * Imported lazily behind the literal `import.meta.env.DEV` (decision 8).
 */
import type { BlobBackend } from './blobStore';
import { emptyRun, listAll } from './ownStorageMove';
import type { StorageFolder } from './ownStorageNative';
import type { ObjectStore } from './ownStorageObjects';

export type EmptyTarget = { files: BlobBackend; objects: ObjectStore };
/** `done`: nothing of the account is left. `left`: how many names stayed, null when not known. */
export type EmptyEnd = { done: boolean; left: number | null };

/** A store with no call of its own for it: each folder listed, each object removed. */
async function removeByFolder(objects: ObjectStore, stopped: () => boolean): Promise<{ left: number } | null> {
  const folders: StorageFolder[] = [{ kind: 'settings' }, { kind: 'lists' }];
  for (const kind of ['notes', 'history'] as const) {
    const shards = await objects.listShards(kind).catch(() => null);
    if (shards === null) return null;
    for (const shard of shards) folders.push({ kind, shard });
  }
  let left = 0;
  for (const folder of folders) {
    if (stopped()) return null;
    const entries = await objects.list(folder).catch(() => null);
    if (entries === null) return null;
    for (const entry of entries) {
      try {
        await objects.remove(entry.object);
      } catch {
        left++;
      }
    }
  }
  return { left };
}

export async function emptyAccountStorage(target: EmptyTarget, stopped: () => boolean = () => false): Promise<EmptyEnd> {
  // Step 3's kinds, then the files (D7).
  let kinds: { left: number } | null;
  try {
    kinds = target.objects.removeAll ? await target.objects.removeAll(stopped) : await removeByFolder(target.objects, stopped);
  } catch {
    kinds = null;
  }
  if (stopped()) return { done: false, left: null };
  await emptyRun(target.files).catch(() => null);
  // What the files' listing still holds after the removal: a refused delete is counted here.
  const files = (await listAll(target.files).catch(() => null))?.length ?? null;
  const left = kinds === null || files === null ? null : kinds.left + files;
  return { done: left === 0, left };
}
