/** A synced purge is final. Wait for a clean pull with settings and skip
 *  dirty rows so a stale copy cannot undo a restore. Every trash write
 *  stamps updatedAt. Also time the stay
 *  under that stamp locally so another device's clock cannot shorten it */
import { hasLiveSignIn, signedOutSince, signInStamp } from './liveSignIn';
import { db, type LocalNote } from './db';
import { unopenedRowIds } from './unopenedRows';
import { waitingCount } from './waitingVersions';
import { healthDeleteTokensOf, nextStamp, rememberDeletedHealthSyncIds } from './notesRepo';

const DAY_MS = 86_400_000;

/** When this device first saw each trashed note, by its own clock, and the
 *  row's stamp then: note id -> `{ at: epoch ms, stamp: updatedAt }`, as JSON
 *  in `db.kv`. An entry of the older shape (a bare number) has no stamp and
 *  starts again. */
const TRASH_SEEN_KEY = 'trashSeenAt';

type Seen = { at: number; stamp: string; pendingNonce?: string };

/** The rows a purge with this day count takes at `now`. `seenAt`, when given,
 *  also holds each row back until this device has seen it in the Trash for
 *  the day count. */
export function selectExpiredTrash<
  T extends Pick<LocalNote, 'id' | 'trashed' | 'deleted' | 'dirty' | 'updatedAt'>,
>(rows: readonly T[], days: number, now: number, demo: boolean, seenAt?: Readonly<Record<string, number>>): T[] {
  if (!(days > 0)) return [];
  const cutoff = now - days * DAY_MS;
  return rows.filter(
    (n) =>
      n.trashed === 1 &&
      n.deleted === 0 &&
      // A demo row never syncs, so it never stops being dirty.
      (demo || n.dirty === 0) &&
      Date.parse(n.updatedAt) < cutoff &&
      (seenAt === undefined || (seenAt[n.id] ?? now) < cutoff),
  );
}

function readSeenAt(raw: unknown): Record<string, Seen> {
  if (typeof raw !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, Seen> = {};
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      const { at, stamp, pendingNonce } = (entry ?? {}) as Partial<Seen>;
      if (typeof at === 'number' && Number.isFinite(at) && typeof stamp === 'string') {
        out[id] = { at, stamp, pendingNonce: typeof pendingNonce === 'string' ? pendingNonce : undefined };
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Whether a finished sync pass opens the purge: it ran, its notes pull
 *  completed, and it read the settings from the server (syncUserSettings'
 *  report.readServer for this pass). */
export function pullOpensTrashPurge(
  pass: { ran: boolean; pullOk: boolean },
  settingsRead: boolean,
): boolean {
  return pass.ran && pass.pullOk && settingsRead;
}

/** Whether the purge may run: a pass has opened it, or this is the demo. */
export function trashPurgeMayRun(opened: boolean, demo: boolean): boolean {
  return opened || demo;
}

// Keep the intent off the note. An older tab treats every dirty tombstone
// as a manual delete, and a normal pull must still be able to apply a restore.
export async function pendingTrashPurges(): Promise<{ notes: LocalNote[]; days: number } | null> {
  const seen = readSeenAt((await db.kv.get(TRASH_SEEN_KEY))?.value);
  const ids = Object.keys(seen).filter((id) => seen[id]!.pendingNonce);
  if (!ids.length) return null;
  const { loadLocalSettings } = await import('./userSettings');
  const days = loadLocalSettings().autoDeleteTrashDays;
  const rows = await db.notes.bulkGet(ids);
  const unchanged = rows.filter((n): n is LocalNote => !!n && n.updatedAt === seen[n.id]?.stamp &&
    n.syncedNonce === seen[n.id]?.pendingNonce);
  const ages = Object.fromEntries(ids.map((id) => [id, seen[id]!.at]));
  return { notes: selectExpiredTrash(unchanged, days, Date.now(), false, ages), days };
}

// Retire a confirmed batch together so idle pulls do not keep looking up
// missing notes. A newer stay recorded by another tab still owns its clock.
export async function forgetPurgedTrash(notes: LocalNote[]): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const seen = readSeenAt((await db.kv.get(TRASH_SEEN_KEY))?.value);
    for (const n of notes) {
      if (seen[n.id]?.pendingNonce === n.syncedNonce) delete seen[n.id];
    }
    await db.kv.put({ key: TRASH_SEEN_KEY, value: JSON.stringify(seen) });
  });
}

type PurgeRows = Array<{ id: string; body: string }>;

/** A blocked check purges nothing. Notify the hook so it can retry on a later pull. */
export async function purgeExpiredTrash(
  days: number,
  demo: boolean,
  now: number = Date.now(),
  onBlocked?: () => void,
): Promise<PurgeRows> {
  if (!(days > 0)) return [];
  const stamp = signInStamp();
  const settings = demo ? null : await import('./userSettings');
  const purged = await db.transaction('rw', db.notes, db.kv, async () => {
    const trashed = await db.notes.where('trashed').equals(1).toArray();
    const before = readSeenAt((await db.kv.get(TRASH_SEEN_KEY))?.value);
    // Rows that left the Trash drop out; a row seen for the first time, or
    // with another stamp than the one seen, starts its count now.
    const seen: Record<string, Seen> = {};
    for (const n of trashed) {
      if (n.deleted !== 0) continue;
      const was = before[n.id];
      seen[n.id] = was && was.stamp === n.updatedAt ? was : { at: now, stamp: n.updatedAt };
    }
    const seenAt = Object.fromEntries(Object.entries(seen).map(([id, e]) => [id, e.at]));
    if (settings && ((await unopenedRowIds()).length || await waitingCount() ||
        settings.trashPolicyNonce(days) === undefined)) return null;
    const expired = selectExpiredTrash(trashed, days, now, demo, seenAt).filter((n) => demo || !!n.syncedNonce);
    const healthTokens: string[] = [];
    for (const n of expired) {
      if (!demo) {
        seen[n.id]!.pendingNonce = n.syncedNonce;
        continue;
      }
      delete seen[n.id];
      healthTokens.push(...healthDeleteTokensOf(n));
      if (n.syncedNonce == null) await db.notes.delete(n.id);
      else await db.notes.update(n.id, { deleted: 1, updatedAt: nextStamp(n.updatedAt), dirty: 1 });
    }
    if (healthTokens.length > 0) await rememberDeletedHealthSyncIds(healthTokens);
    if (!demo && (!hasLiveSignIn() || signedOutSince(stamp))) return [];
    await db.kv.put({ key: TRASH_SEEN_KEY, value: JSON.stringify(seen) });
    return expired.map((n) => ({ id: n.id, body: n.body }));
  });
  if (!purged) {
    onBlocked?.();
    return [];
  }
  if (!demo) return purged;
  // Parsed-doc cache rows are disposable, so they go outside the transaction.
  await db.editorDocCache.bulkDelete(purged.map((n) => n.id)).catch(() => { /* best-effort */ });
  return purged;
}
