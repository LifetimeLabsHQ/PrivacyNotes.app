/**
 * The record that ties a restore's mark to the database it vouches for
 * A mark alone can outlive its database:
 * a sign-in in another tab wipes it, and a later start would wipe kept notes.
 * So the token is stored here too, and every wipe takes it.
 */
import { db } from './db';

const RESTORE_RECORD_KEY = 'restoreUnfinished';

export async function writeRestoreRecord(token: string): Promise<void> {
  await db.kv.put({ key: RESTORE_RECORD_KEY, value: token });
}

/** The token of the restore this database was filled by and that has not opened yet, or null. Throws when the database does not read. */
export async function readRestoreRecord(): Promise<string | null> {
  const value = (await db.kv.get(RESTORE_RECORD_KEY))?.value;
  return typeof value === 'string' ? value : null;
}

export async function clearRestoreRecord(): Promise<void> {
  await db.kv.delete(RESTORE_RECORD_KEY);
}
