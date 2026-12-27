import { isDemoMode } from '../demo';

// A version upgrade waits for every older connection to close. Only the
// window that actually upgrades owns this empty database until it closes.
// Unlike a timer lease it cannot expire halfway through a long backup.
async function claim(wait: boolean): Promise<IDBDatabase | null> {
  const name = isDemoMode() ? 'privacynotes-backup-run-demo' : 'privacynotes-backup-run';
  const version = await new Promise<number>((resolve, reject) => {
    const read = indexedDB.open(name);
    read.onerror = () => reject(read.error);
    read.onsuccess = () => {
      read.result.close();
      resolve(read.result.version);
    };
  });
  return new Promise<IDBDatabase | null>((resolve, reject) => {
    const request = indexedDB.open(name, version + 1);
    let acquired = false;
    let skipped = false;
    request.onblocked = () => {
      if (wait) return;
      skipped = true;
      resolve(null);
    };
    request.onupgradeneeded = () => {
      if (skipped) request.transaction?.abort();
      else acquired = true;
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      if (acquired) return resolve(request.result);
      // Two contenders read the same version. Only one saw upgradeneeded.
      request.result.close();
      resolve(wait ? claim(true) : null);
    };
  });
}

export async function withBackupLock<T>(work: () => Promise<T>, wait = false): Promise<T | null> {
  const connection = await claim(wait).catch(() => null);
  if (!connection) return null;
  try {
    return await work();
  } finally {
    connection.close();
  }
}
