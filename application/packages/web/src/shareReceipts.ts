import { db } from './db';

export interface ShareSource {
  acknowledge?: () => Promise<void>;
  account: string;
  id: string;
}

// A paused or resumed upload still owns the native file. Snapshot before
// listing so completion during the native read cannot reopen its approval.
export const reservedShares = new Set<ShareSource>();

function key({ account, id }: ShareSource, pending = false) {
  return `share:${account}:${pending ? 'pending' : 'done'}:${id}`;
}

export async function committedShares(account: string, ids: string[]) {
  return db.appliedInbox.bulkGet(ids.map((id) => key({ account, id })));
}

export async function forgetShare(source: ShareSource) {
  await db.appliedInbox.bulkDelete([key(source), key(source, true)]);
}

// For commands that already own the write transaction, reserve the receipt
// in that transaction. A competing adoption must abort, including its row.
export async function recordTaskShare(source: ShareSource, item: string) {
  await db.appliedInbox.add({ id: key(source), account: source.account, item, at: new Date().toISOString() });
}

// Keep only source and destination IDs. Native removal can fail independently
// of IndexedDB, including after a resumed upload. See shareAdoption.test.ts.
export async function commitShare(
  sources: ShareSource[],
  write: (destination?: string) => Promise<string | null>,
  pending: ShareSource[] = [],
): Promise<string | null> {
  if (!sources.length) return write();
  const result = await db.transaction('rw', db.notes, db.replacedCopies, db.appliedInbox, async () => {
    const done = await db.appliedInbox.bulkGet(sources.map((s) => key(s)));
    if (done.some(Boolean)) return done.every(Boolean) ? done[0]!.item : null;
    const previous = await db.appliedInbox.get(key(sources[0]!, true));
    const item = await write(previous?.item);
    if (!item) return null;
    const at = new Date().toISOString();
    const row = (s: ShareSource, waiting: boolean) => ({ id: key(s, waiting), account: s.account, item, at });
    await db.appliedInbox.bulkPut([...sources.map((s) => row(s, false)), ...pending.map((s) => row(s, true))]);
    return item;
  });
  if (result) {
    for (const source of sources) await source.acknowledge?.().catch(() => {});
  }
  return result;
}

export function shareSources(files: { source?: ShareSource }[]) {
  return files.flatMap((file) => file.source ? [file.source] : []);
}
