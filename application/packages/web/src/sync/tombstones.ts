import { db, type LocalNote } from '../db';
import { buildSyncBase, compareStamps, fieldsEqual, fieldsOfLocal, titleChangedSinceBase } from '../noteMerge';
import { healthDeleteTokensOf, rememberDeletedHealthSyncIds } from '../notesRepo';
import { SCHEDULE_KEYS } from '../schedule';
import { isRecord } from '../isRecord';
import { hasManualTrackers } from '../trackerTypes';
import { countRestoredDeletes, heldTombstones, holdTombstones, noteRefusedDelete, releaseTombstoneHold } from '../massDelete';
import { checkTombstoneSeal, type SealVerdict } from '../tombstoneSeal';
import { noteBaseOf, sentBack } from './state';
import { copyUnderNewId, KEPT_GENERATION, sentStampOf, type RemoteRow } from './types';

/** True when a local row is purely an automatically created/updated Health Sync
 *  journal entry with no manual writing, rename, tags, star, folder, schedule,
 *  location, or manual tracker edits. A server tombstone drops it cleanly
 *  instead of resurrecting a copy under a random ID. */
function isAutoHealthJournal(local: LocalNote): boolean {
  const t = local.trackers;
  if (titleChangedSinceBase(local.title, noteBaseOf(local))) return false;
  return (
    local.type === 'journal'
    && local.body.trim() === ''
    && local.tags.length === 0
    && local.starred !== 1
    && local.folderId == null
    && isRecord(t)
    && isRecord(t.healthSync)
    && !hasManualTrackers(t, true)
    && t.location === undefined
    && !SCHEDULE_KEYS.some((k) => k !== 'journalDate' && t[k] !== undefined)
  );
}

/**
 * The local row a tombstone deletes is kept as a new note under a fresh id (the
 * resurrection guard drops writes to the old one) when it holds an unsent edit.
 * A trashed row, a local delete and a pure automatic Health Sync shell go even when dirty.
 */
function tombstoneCopy(local: LocalNote | undefined): LocalNote | null {
  if (!local || (local.dirty !== 1 && local.dirty !== 2) || local.deleted === 1 || local.trashed === 1) return null;
  if (isAutoHealthJournal(local)) return null;
  return copyUnderNewId(local);
}

/** A note this device holds, shown or in the Trash, that a tombstone would
 *  remove with no copy kept: the only kind judged by its seal and counted by
 *  the mass delete guard (massDelete.ts). A note in the Trash is judged too: a
 *  session with no key could replay a trashed payload over every row, then
 *  tombstone them, and every device let them go unasked. */
function removedByTombstone(local: LocalNote | undefined): boolean {
  return local !== undefined && local.deleted !== 1 && tombstoneCopy(local) === null;
}

/** Delete tombstoned rows, keeping each unsynced edit as a new note. Call it
 *  inside a transaction on db.notes and db.kv, so no autosave lands between
 *  the read and the delete and deleted Health Sync IDs are remembered atomically. */
export async function applyTombstones(ids: string[], check?: () => void): Promise<void> {
  const rows = await db.notes.bulkGet(ids);
  check?.();
  const copies: LocalNote[] = [];
  const deletedHealthTokens: string[] = [];
  for (const r of rows) {
    if (!r) continue;
    const copy = tombstoneCopy(r);
    if (copy) copies.push(copy);
    else deletedHealthTokens.push(...healthDeleteTokensOf(r));
  }
  if (copies.length > 0) await db.notes.bulkAdd(copies);
  check?.();
  if (deletedHealthTokens.length > 0) await rememberDeletedHealthSyncIds(deletedHealthTokens);
  check?.();
  await db.notes.bulkDelete(ids);
  check?.();
}

/**
 * The tombstones of one pull, by their seals (tombstoneSeal.ts). A bad seal
 * was not made with this account's key: the note stays and goes back under
 * a shared restore id. No seal meets the mass delete guard. Run it inside a db.notes txn.
 */
export async function settleTombstones(
  pubkey: string, ids: string[], seals: ReadonlyMap<string, SealVerdict>, appliedOut?: string[], check?: () => void,
): Promise<number> {
  const rows = await db.notes.bulkGet(ids);
  check?.();
  const removable = ids.filter((_, i) => removedByTombstone(rows[i]));
  const refused = new Set(removable.filter((id) => seals.get(id) === 'bad'));
  const unsealed = removable.filter((id) => (seals.get(id) ?? 'none') === 'none');
  const held = new Set(holdTombstones(pubkey, unsealed));
  if (refused.size > 0) {
    await keepUnderKeptIds([...refused], check);
    check?.();
    noteRefusedDelete(pubkey, refused.size);
  }
  const now = ids.filter((id) => !held.has(id) && !refused.has(id));
  if (now.length > 0) await applyTombstones(now, check);
  if (appliedOut) appliedOut.push(...now);
  return now.length + refused.size;
}

// A late tombstone needs the same verdict and daily count as one in the pull.
export async function settlePushTombstone(
  pubkey: string, id: string, row: Pick<RemoteRow, 'delete_seal' | 'changed_at'>, key: Uint8Array, ownsNow: () => boolean,
): Promise<boolean> {
  const verdict = checkTombstoneSeal(row.delete_seal, pubkey, id, key, Date.parse(row.changed_at));
  const applied: string[] = [];
  // Cancel the whole transaction if the owner leaves while an unsent edit is being copied.
  const canceled = new Error('Tombstone settlement canceled');
  const check = () => { if (!ownsNow()) throw canceled; };
  await db.transaction('rw', db.notes, db.kv, async () => {
    check();
    await settleTombstones(pubkey, [id], new Map([[id, verdict]]), applied, check);
  }).catch((error) => { if (error !== canceled) throw error; });
  return ownsNow() && applied.length > 0;
}

/**
 * The id a kept note takes: the old id with each hex digit moved up by one.
 * Every device that answers Keep for the same note computes the same id, so
 * two restores are one note, which the push merges as any other, never two.
 * Plain string work, so it runs inside the Dexie transaction.
 */
function keptId(id: string): string {
  return id.toLowerCase().replace(/[0-9a-f]/g, (d) => ((parseInt(d, 16) + 1) % 16).toString(16));
}

/** A held note restored under keptId, its base its own content. */
function keptCopy(n: LocalNote): LocalNote {
  return {
    ...copyUnderNewId(n),
    id: keptId(n.id),
    syncedNonce: KEPT_GENERATION,
    syncBase: buildSyncBase(fieldsOfLocal(n), KEPT_GENERATION),
  };
}

/**
 * "Keep my notes": each held note goes back as a new note under keptId (the
 * server refuses writes to a tombstoned id). If another device's restore is
 * already here under that id, the same content goes without a copy and a
 * differing one is kept beside it under a fresh id.
 */
export async function keepHeldNotes(pubkey: string): Promise<void> {
  const ids = heldTombstones(pubkey);
  if (ids.length > 0) await db.transaction('rw', db.notes, () => keepUnderKeptIds(ids));
  if (ids.length) countRestoredDeletes(pubkey);
  releaseTombstoneHold();
}

/** Put tombstoned notes back as new notes under keptId (keepHeldNotes) and
 *  remove the tombstoned ids. Call it inside a transaction on db.notes. */
async function keepUnderKeptIds(ids: string[], check?: () => void): Promise<void> {
  const held = (await db.notes.bulkGet(ids)).filter((n): n is LocalNote => n !== undefined && n.deleted !== 1);
  const there = await db.notes.bulkGet(held.map((n) => keptId(n.id)));
  check?.();
  const copies: LocalNote[] = [];
  held.forEach((n, i) => {
    const other = there[i];
    if (n.syncedNonce === KEPT_GENERATION) copies.push(copyUnderNewId(n));
    else if (!other) copies.push(keptCopy(n));
    else if (other.deleted === 1 || !fieldsEqual(fieldsOfLocal(other), fieldsOfLocal(n))) copies.push(copyUnderNewId(n));
  });
  if (copies.length > 0) await db.notes.bulkAdd(copies);
  check?.();
  await db.notes.bulkDelete(ids);
}

/** "Delete them here too": the held tombstones go as any other does, an
 *  edit made while the question waited kept as a new note. */
export async function deleteHeldNotes(pubkey: string): Promise<void> {
  const ids = heldTombstones(pubkey);
  if (ids.length > 0) await db.transaction('rw', db.notes, db.kv, () => applyTombstones(ids));
  releaseTombstoneHold();
}

/**
 * The server holds an older generation than the clean copy here: a rollback.
 * Send this copy back over that generation only, so a newer write goes to the
 * conflict read. Stamps compare in the form the server holds (sentStampOf).
 */
export async function sendBackOver(rows: Array<{ id: string; nonce: string; updatedAt: string }>, ownsNow: () => boolean): Promise<void> {
  await db.transaction('rw', db.notes, async () => {
    const current = await db.notes.bulkGet(rows.map((r) => r.id));
    for (const [i, r] of rows.entries()) {
      if (!ownsNow()) return;
      const c = current[i];
      if (!c || c.dirty !== 0 || c.deleted === 1 || c.syncedNonce === r.nonce) continue;
      if (compareStamps(sentStampOf(c), r.updatedAt) <= 0) continue;
      await db.notes.update(r.id, {
        syncedNonce: r.nonce,
        syncBase: buildSyncBase(fieldsOfLocal(c), r.nonce, sentStampOf(c)),
        dirty: 1,
      });
      if (ownsNow()) sentBack.add(r.id);
    }
  });
}
