import type { Transaction } from 'dexie';
import { currentOwner, ownsLocalData } from '../authStorage';
import { isDemoMode } from '../demo';
import { hasLiveSignIn, mayWriteUnstamped, signedOutSince, signInStamp } from '../liveSignIn';
import { onLocalDataKeyCleared, onLocalDataKeyReplaced } from '../localKey';
import { syncState } from '../sync/state';

// A wipe must not wait for a large IndexedDB batch to finish. Only active
// transactions need a listener.
let generation = 0;
const writes = new Set<Transaction>();
function cancelWrites() {
  generation++;
  for (const tx of writes) tx.abort();
}
onLocalDataKeyCleared(cancelWrites);
onLocalDataKeyReplaced(cancelWrites);

export function importSession(owner?: string, active = () => true) {
  const start = generation;
  const sync = syncState.syncGeneration;
  const local = currentOwner();
  const live = !!owner || hasLiveSignIn();
  const ownsStorage = () => generation === start && sync === syncState.syncGeneration &&
    (isDemoMode() || (local === currentOwner() && (!owner || ownsLocalData(owner)) && (live ? hasLiveSignIn() : mayWriteUnstamped())));
  // Closing the window cancels work, but its new folders still need cleanup.
  const ownerStamp = { ...signInStamp(), stillCurrent: ownsStorage };
  const mayUndo = () => !signedOutSince(ownerStamp);
  const stamp = { ...ownerStamp, stillCurrent: () => active() && ownsStorage() };
  const current = () => !signedOutSince(stamp);
  const check = () => {
    if (!current()) throw new DOMException('', 'AbortError');
  };
  async function write(tx: Transaction, work: () => Promise<void>) {
    check();
    writes.add(tx);
    try {
      await work();
      check();
    } finally {
      writes.delete(tx);
    }
  }
  return { stamp, current, check, write, mayUndo };
}
