/**
 * Remembering the chosen folder across reloads, in its OWN IndexedDB database:
 * the Markdown pillar must not be able to reach the app's encrypted store.
 */

import { invoke } from '@tauri-apps/api/core';
import { createKeyStore } from '../keyStore';
import { isDemoMode } from '../demo';
import { isTrustedDevice } from '../trustStorage';

const DB_NAME = 'privacynotes-markdown';
// `?demo=1` runs on the same origin as a real install, so the demo keeps its
// folder in a database of its own, the way DEMO_DB_NAME keeps its notes: a
// demo tab can neither reopen the real remembered folder nor forget it.
const DEMO_DB = 'privacynotes-markdown-demo';
const STORE = 'folder';
const KEY = 'last';

export type StoredFolder =
  /** The path opens silently while the saved fs scope holds it.
   *  A folder the saved scope lacks is a one-click re-pick (`useFolderRestore`). */
  | { kind: 'path'; path: string }
  /** The handle survives a reload but its permission does not, and
   *  `requestPermission` needs a user gesture, so reopening is one click. An
   *  installed PWA may keep the grant. */
  | { kind: 'handle'; handle: FileSystemDirectoryHandle };

// A failed read or write forgets the folder: a downgrade, never a failure,
// the picker still works.
const withStore = createKeyStore(DB_NAME, DEMO_DB, STORE);

// A switch and its removal list must commit together. Never retire the
// active path on an aborted switch, or lose a failed removal on Close.
const RETRY = 'retire';
let pending = Promise.resolve();

export function canRememberFolder(): boolean {
  return isDemoMode() || isTrustedDevice();
}

export function rememberFolder(folder: StoredFolder): Promise<void> {
  if (canRememberFolder()) return replaceFolder(folder);
  return folder.kind === 'path' ? releaseUnusedPick(folder) : Promise.resolve();
}

export async function recallFolder(): Promise<StoredFolder | null> {
  if (!canRememberFolder()) {
    await forgetFolder();
    return null;
  }
  await replaceFolder();
  if (!canRememberFolder()) return null;
  return withStore<StoredFolder>('readonly', (s) => s.get(KEY) as IDBRequest<StoredFolder>);
}

export function forgetFolder(): Promise<void> {
  return replaceFolder(null);
}

// A desktop pick grants access before its scan succeeds.
export function releaseUnusedPick(pick: StoredFolder) {
  return replaceFolder(undefined, pick);
}

function replaceFolder(next?: StoredFolder | null, unused?: StoredFolder) {
  pending = pending.then(() => updateFolder(next, unused));
  return pending;
}

async function updateFolder(next?: StoredFolder | null, unused?: StoredFolder, retryClose = true) {
  const retire = new Set<string>();
  let keep: string | undefined;
  const committed = await withStore('readwrite', (store) => {
    const last = store.get(KEY) as IDBRequest<StoredFolder | undefined>;
    const retry = store.getAll(RETRY) as IDBRequest<string[][]>;
    retry.onsuccess = () => {
      const previous = last.result;
      for (const path of retry.result[0] ?? []) retire.add(path);
      if (previous?.kind === 'path') retire.add(previous.path);
      if (unused?.kind === 'path') retire.add(unused.path);
      const current = next === undefined ? previous : next;
      if (current?.kind === 'path') {
        keep = current.path;
        retire.delete(keep);
      }
      if (next) store.put(next, KEY);
      else if (next === null) store.delete(KEY);
      if (retire.size) store.put([...retire], RETRY);
      else if (retry.result.length) store.delete(RETRY);
    };
    return retry;
  });
  if (!committed) {
    // An abandoned pick can still carry a grant even if its record failed.
    if (next?.kind === 'path') await updateFolder(undefined, next);
    if (next === null && retryClose) await updateFolder(null, undefined, false);
    return;
  }
  if (!retire.size) return;
  for (const path of retire) {
    try {
      await invoke('forget_folder_scope', keep ? { path, keep } : { path });
      retire.delete(path);
    } catch { /* Retry on the next switch or Close. */ }
  }
  await withStore('readwrite', (s) => retire.size
    ? s.put([...retire], RETRY) as IDBRequest<unknown>
    : s.delete(RETRY) as IDBRequest<unknown>);
}

/** Whether a remembered handle can be used without asking again. */
export type HandlePermission = 'granted' | 'needs-click' | 'lost';

/**
 * Ask the browser whether a stored handle is still usable. `prompt` is not a
 * failure: the handle is valid and one click re-grants. Only a throw means it
 * is gone (folder deleted, or the browser dropped it).
 */
export async function checkHandle(handle: FileSystemDirectoryHandle): Promise<HandlePermission> {
  try {
    const h = handle as unknown as {
      queryPermission?: (d: { mode: string }) => Promise<PermissionState>;
    };
    if (!h.queryPermission) return 'needs-click';
    const state = await h.queryPermission({ mode: 'readwrite' });
    return state === 'granted' ? 'granted' : 'needs-click';
  } catch {
    return 'lost';
  }
}

/** Re-grant a stored handle. MUST be called from a user gesture - the browser
 *  rejects it otherwise, which is exactly why this cannot happen on load. */
export async function requestHandle(handle: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    const h = handle as unknown as {
      requestPermission?: (d: { mode: string }) => Promise<PermissionState>;
    };
    if (!h.requestPermission) return false;
    return (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
  } catch {
    return false;
  }
}
