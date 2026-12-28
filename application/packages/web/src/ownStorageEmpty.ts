/**
 * Empties an account's own storage, files and step 3 kinds
 * ; every name is built under the account. Used by account deletion
 * (DangerZone.tsx) and the dead man's switch (emptying.ts), which calls again until a pass is
 * done. `left` is null when the storage did not list. Imported lazily behind `import.meta.env.DEV`.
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
    if (stopped()) return null;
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
      if (stopped()) return null;
      try {
        await objects.remove(entry.object, () => { if (stopped()) throw new Error('Emptying stopped'); });
      } catch {
        left++;
      }
    }
  }
  return { left };
}

export async function emptyAccountStorage(target: EmptyTarget, stopped: () => boolean = () => false): Promise<EmptyEnd> {
  if (stopped()) return { done: false, left: null };
  // Step 3's kinds, then the files (D7).
  let kinds: { left: number } | null;
  try {
    kinds = target.objects.removeAll ? await target.objects.removeAll(stopped) : await removeByFolder(target.objects, stopped);
  } catch {
    kinds = null;
  }
  if (stopped()) return { done: false, left: null };
  await emptyRun(target.files, stopped).catch(() => null);
  if (stopped()) return { done: false, left: null };
  // What the files' listing still holds after the removal: a refused delete is counted here.
  const files = (await listAll(target.files, stopped).catch(() => null))?.length ?? null;
  // A surviving WebDAV file can still own its parts. S3 uploads are independent of completed files.
  const parts = !stopped() && target.files.cleanupParts && (files === 0 || !target.files.multipart?.partChunks)
    ? await target.files.cleanupParts('empty', () => { if (stopped()) throw new Error('Emptying stopped'); }, Date.now()).catch(() => null)
    : 0;
  const left = stopped() || kinds === null || files === null || parts === null ? null : kinds.left + files + parts;
  return { done: left === 0, left };
}
