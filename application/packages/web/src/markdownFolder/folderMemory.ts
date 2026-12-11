/**
 * Remembering the chosen folder across reloads, in its OWN IndexedDB database:
 * the Markdown pillar must not be able to reach the app's encrypted store.
 */

import { createKeyStore } from '../keyStore';

const DB_NAME = 'privacynotes-markdown';
// `?demo=1` runs on the same origin as a real install, so the demo keeps its
// folder in a database of its own, the way DEMO_DB_NAME keeps its notes: a
// demo tab can neither reopen the real remembered folder nor forget it.
const DEMO_DB = 'privacynotes-markdown-demo';
const STORE = 'folder';
const KEY = 'last';

export type StoredFolder =
  /** The path opens while the fs scope holds it, which
   *  `tauri-plugin-persisted-scope` restores at start, so it reopens silently.
   *  A folder the saved scope lacks is a one-click re-pick (`useFolderRestore`). */
  | { kind: 'path'; path: string }
  /** The handle survives a reload but its permission does not, and
   *  `requestPermission` needs a user gesture, so reopening is one click. An
   *  installed PWA may keep the grant. */
  | { kind: 'handle'; handle: FileSystemDirectoryHandle };

// A failed read or write forgets the folder: a downgrade, never a failure,
// the picker still works.
const withStore = createKeyStore(DB_NAME, DEMO_DB, STORE);

export async function rememberFolder(folder: StoredFolder): Promise<void> {
  await withStore('readwrite', (s) => s.put(folder, KEY) as IDBRequest<unknown>);
}

export async function recallFolder(): Promise<StoredFolder | null> {
  return withStore<StoredFolder>('readonly', (s) => s.get(KEY) as IDBRequest<StoredFolder>);
}

/**
 * Forget the folder. On desktop its grant leaves the fs scope that
 * `tauri-plugin-persisted-scope` restores at start too (`forget_folder_scope`,
 * src-tauri/src/folder_scope.rs): otherwise the folder of an account that
 * left stays reachable after every restart. Only a desktop stores a path.
 */
export async function forgetFolder(): Promise<void> {
  const folder = await recallFolder();
  await withStore('readwrite', (s) => s.delete(KEY) as IDBRequest<unknown>);
  if (folder?.kind !== 'path') return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('forget_folder_scope', { path: folder.path });
  } catch {
    /* The grant ends with the run; a failed call is no reason to keep the record. */
  }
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
