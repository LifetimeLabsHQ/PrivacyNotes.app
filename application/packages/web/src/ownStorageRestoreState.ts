/**
 * The record that ties a restore's mark to the local database the mark
 * vouches for (ownStorageRestore.ts; docs/contrib/own-storage.md, 8.2 S6).
 *
 * A restore sets a mark in localStorage before its first write, and from
 * then on everything local is the restore's until its vault has opened. The
 * mark alone can outlive that: a sign-in in another tab wipes the database
 * and leaves localStorage's mark, and a start much later would take the mark
 * for a restore left half done and wipe an account's kept notes. So the
 * restore writes the mark's random token here too, into the database itself,
 * and every wipe of the database takes this record with it (`notesRepo.ts`,
 * `clearLocalDatabase`, a forced sign-out's included). A mark whose token is
 * not in the database it finds vouches for nothing.
 *
 * Imports only `./db`, with no top-level side effect, and is imported
 * statically behind the literal `import.meta.env.DEV`, so a release build
 * drops every byte of it (decision 8).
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
