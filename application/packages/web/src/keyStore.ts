import { isDemoMode } from './demo';

/**
 * A small IndexedDB database of one object store, outside the app's Dexie
 * one, with its own database for the demo (same origin as a real install).
 * Each call opens it, runs one request and closes it; any failure (private
 * mode, blocked storage) reads as null.
 */
export function createKeyStore(name: string, demoName: string, store: string) {
  return async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
    try {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(isDemoMode() ? demoName : name, 1);
        let blocked = false;
        req.onupgradeneeded = () => {
          if (blocked) {
            req.transaction?.abort();
            return;
          }
          if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store);
        };
        req.onblocked = () => {
          blocked = true;
          reject(new Error('Store blocked'));
        };
        req.onsuccess = () => {
          if (blocked) req.result.close();
          else resolve(req.result);
        };
        req.onerror = () => reject(req.error);
      });
      return await new Promise<T | null>((resolve) => {
        let closed = false;
        const close = () => {
          if (!closed) db.close();
          closed = true;
        };
        db.onversionchange = close;
        let tx: IDBTransaction | undefined;
        try {
          tx = db.transaction(store, mode);
          const fail = () => { close(); resolve(null); };
          tx.onabort = tx.onerror = fail;
          const req = fn(tx.objectStore(store));
          let result: T | null = null;
          // Folder memory queues more writes in its own success handler.
          // The entire transaction can still roll back (markdownFolderForgetScope.test.ts).
          req.addEventListener('error', fail);
          req.addEventListener('success', () => { result = req.result ?? null; });
          tx.oncomplete = () => { close(); resolve(result); };
        } catch {
          close();
          tx?.abort();
          resolve(null);
        }
      });
    } catch {
      return null;
    }
  };
}
