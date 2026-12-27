/**
 * The versions of notes in the person's own storage that this device's pull
 * met before the storage held them.
 * A row names its version by its nonce, and a storage can show a
 * new object later than our server shows the row that names it, or a device
 * can be unable to reach the storage for a while: such a version is not
 * damage. The pull leaves this device's copy of the note as it is, moves its
 * cursor on, and puts the row here; every pass fetches the rows here again by
 * id until each opens, moves to another version, or becomes a tombstone.
 *
 * A list of its own in the local kv table, never the retry list (whose cap
 * drops ids and pairs it with the damage list) nor the list of rows this
 * device cannot open: no cap, one entry per note. Not sealed: ids and nonces
 * are what our server holds already. While any version waits, neither file
 * sweep runs (imageGC.ts): a waiting version may name files this device has
 * not seen. Every sign-out removes it (notesRepo.ts, clearLocalDatabase).
 * Loaded behind the literal `import.meta.env.DEV` (decision 8).
 */
import { db } from './db';

/** The `db.kv` key of the list. */
export const WAITING_VERSIONS_KEY = 'waitingVersions';

export type WaitingVersion = { id: string; nonce: string };

function parse(raw: unknown): WaitingVersion[] {
  try {
    const list: unknown = typeof raw === 'string' ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list.filter(
      (r): r is WaitingVersion => !!r && typeof r === 'object' && typeof (r as WaitingVersion).id === 'string' && typeof (r as WaitingVersion).nonce === 'string',
    ).map((r) => ({ id: r.id, nonce: r.nonce }));
  } catch {
    return [];
  }
}

async function write(list: WaitingVersion[]): Promise<void> {
  if (list.length === 0) await db.kv.delete(WAITING_VERSIONS_KEY);
  else await db.kv.put({ key: WAITING_VERSIONS_KEY, value: JSON.stringify(list) });
}

/** Every waiting version, first met first. */
export async function waitingList(): Promise<WaitingVersion[]> {
  return parse((await db.kv.get(WAITING_VERSIONS_KEY))?.value);
}

export async function waitingCount(): Promise<number> {
  return (await waitingList()).length;
}

/** Versions a pull could not fetch: a note already here takes the version its row names now. */
export async function addWaiting(rows: WaitingVersion[], current = () => true): Promise<void> {
  if (rows.length === 0) return;
  await db.transaction('rw', db.kv, async () => {
    const byId = new Map((await waitingList()).map((r) => [r.id, r]));
    for (const r of rows) byId.set(r.id, { id: r.id, nonce: r.nonce });
    if (current()) await write([...byId.values()]);
  });
}

/** Notes whose row opened, became a tombstone, went, or turned out to be damage: they wait no more. */
export async function dropWaiting(ids: Iterable<string>, current = () => true): Promise<void> {
  const gone = new Set(ids);
  if (gone.size === 0) return;
  await db.transaction('rw', db.kv, async () => {
    const list = await waitingList();
    const kept = list.filter((r) => !gone.has(r.id));
    if (kept.length !== list.length && current()) await write(kept);
  });
}

/** Every sign-out: the list is this account's. */
export async function clearWaiting(): Promise<void> {
  await db.kv.delete(WAITING_VERSIONS_KEY);
}
