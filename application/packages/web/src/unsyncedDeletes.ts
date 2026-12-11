/**
 * Notes deleted here that the server never held, so the push found no row to
 * tombstone. An extension inbox row would rebuild such a note at the next pass;
 * the inbox pass reads this list instead. A sign-out clears it (ACCOUNT_KV_KEYS).
 */
import { db } from './db';

const UNSYNCED_DELETES_KEY = 'unsyncedDeletes';
// Section 3.3 step 5, the 500-row inbox cap and the 90-day purge.
// Every waiting row may be a `tabs` row of 200 items (INBOX_TABS_LIMITS.tabs),
// so the list keeps 500 * 200 ids: a delete is never forgotten while its row
// waits. Full, it is about 5.5 MB of JSON, rewritten at each push that deletes
// such notes; it fills only when many notes are deleted before they sync.
const MAX_IDS = 500 * 200;
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;

async function readList(): Promise<Record<string, number>> {
  try {
    const raw = (await db.kv.get(UNSYNCED_DELETES_KEY))?.value;
    const parsed = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** Add ids to the list, newest kept. Call it inside a transaction on
 *  db.kv when the delete it records is written in the same one. */
export async function rememberUnsyncedDeletes(ids: string[], now: number = Date.now()): Promise<void> {
  if (!ids.length) return;
  const list = await readList();
  for (const id of ids) list[id] = now;
  const kept = Object.entries(list)
    .filter(([, at]) => typeof at === 'number' && now - at < KEEP_MS)
    .sort((x, y) => y[1] - x[1])
    .slice(0, MAX_IDS);
  await db.kv.put({ key: UNSYNCED_DELETES_KEY, value: JSON.stringify(Object.fromEntries(kept)) });
}

/** The ids of the list that are still in date. */
export async function unsyncedDeletes(now: number = Date.now()): Promise<Set<string>> {
  return new Set(Object.entries(await readList()).filter(([, at]) => now - at < KEEP_MS).map(([id]) => id));
}
