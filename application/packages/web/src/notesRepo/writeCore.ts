import Dexie from 'dexie';
import { db, openRawDb, reopenDb, requestPersistence, type LocalNote, type ReplacedCopy } from '../db';
import { startAutoLocation } from '../autoLocation';
import { bumpNotesCreated } from '../notesCreated';
import { perfSpan } from '../perf';
import { changesContent } from '../editStamp';
import { recordLedgerWrite, type LedgerWrite } from '../dayLedger';
import { withoutSourceIdentity } from '../schedule';
import { withHealthClearMarks } from '../healthSyncTypes';

/**
 * Stamp for an edit to an EXISTING row: the wall clock, unless that would not
 * be strictly newer than the row's current stamp (a second edit in the same
 * millisecond, a clock that stepped back, a pulled server stamp from a skewed
 * peer) - then one millisecond past the current stamp. Strictly monotonic
 * per-row generations mean the pull-apply skip never sees two of THIS
 * device's generations carrying an equal stamp (#156), and the merge's
 * later-stamp rule for a detail both devices changed reads a true order.
 */
/** `stamp`, or the row's current one when `stamp` reads earlier. */
function notBefore(stamp: string, current: string): string {
  const at = Date.parse(stamp);
  const cur = Date.parse(current);
  return Number.isFinite(at) && Number.isFinite(cur) && at < cur ? current : stamp;
}

export function nextStamp(current: string | undefined): string {
  const now = Date.now();
  const cur = current ? Date.parse(current) : NaN;
  return new Date(Number.isFinite(cur) && cur >= now ? cur + 1 : now).toISOString();
}

/**
 * Read-modify-write for single-note flag changes: bumps `updatedAt`
 * monotonically off the row's current stamp and flags it dirty, inside one
 * transaction so a concurrent writer can't interleave between the read and
 * the write. A flag is not an edit, so the "last edited" date is written as
 * it stands, which also fixes it on a row from before that field.
 * No-op when the note doesn't exist.
 */
export async function touchNote(
  id: string,
  patch: Partial<LocalNote>
): Promise<void> {
  await db.transaction('rw', db.notes, async () => {
    const current = await db.notes.get(id);
    if (!current) return;
    await db.notes.update(id, {
      ...patch,
      updatedAt: nextStamp(current.updatedAt),
      editedAt: current.editedAt ?? current.updatedAt,
      dirty: 1,
    });
  });
}

/**
 * Return all notes that still exist locally (not hard-deleted tombstones).
 * Callers can filter for trashed / starred views themselves - it's cheap
 * enough to do in JS and keeps this function simple.
 */
export async function listNotes(): Promise<LocalNote[]> {
  const end = perfSpan('listNotes');
  const read = () =>
    db.notes.where('deleted').equals(0).reverse().sortBy('updatedAt');
  try {
    return await read();
  } catch {
    // iOS standalone: the IndexedDB connection may have been severed
    // while the app was backgrounded. Reopen and retry once before
    // surfacing the failure to the caller. (#112)
    await reopenDb();
    return await read();
  } finally {
    end();
  }
}

/**
 * The notes of the given types that still exist locally (not tombstones),
 * in the order the dropped `type` index gave: by type, then by id. The type
 * is sealed at rest, so this filters the live notes in memory; the unseal
 * memo makes every read after the first a compare per row.
 */
export async function liveNotesOfType(types: readonly LocalNote['type'][]): Promise<LocalNote[]> {
  if (types.length === 0) return [];
  const want = new Set(types);
  const rows = (await db.notes.where('deleted').equals(0).toArray()).filter((n) => want.has(n.type));
  return rows.sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export async function getNote(id: string): Promise<LocalNote | undefined> {
  return db.notes.get(id);
}

/** Notes written here this session (GitHub #824): one made to type in opens
 *  for editing even when this device opens notes read-only. */
const createdHereIds = new Set<string>();

export function createdHere(id: string): boolean {
  return createdHereIds.has(id);
}

export async function createNote(
  title = '',
  body = '',
  tags?: string[],
  starred = false,
  type: import('@notes/shared').NoteType = 'note',
  folderId: string | null = null,
  /** False for content brought in from elsewhere (a conflict copy, a
   *  Markdown-folder copy, a share from another app): it is not writing done
   *  here, so neither the day ledger nor the created-item counter moves. */
  {
    counted = true,
    id,
    pinProtected = false,
    trackers,
  }: {
    counted?: boolean;
    /** A derived id, for an item every device must create under the same
     *  id (an extension clip). The caller checks that none exists. */
    id?: string;
    /** Initial PIN gate set atomically at creation (never unguarded in IndexedDB). */
    pinProtected?: boolean;
    /** Initial trackers map set atomically at creation (so custom fields / extra URLs never need a second write). */
    trackers?: Record<string, unknown>;
  } = {},
): Promise<LocalNote> {
  // First real write is the contextual moment to ask for persistent
  // storage (no-op after the first call / in demo). See db.ts.
  void requestPersistence();
  const now = new Date().toISOString();
  const note: LocalNote = {
    id: id ?? crypto.randomUUID(),
    title,
    body,
    tags: tags ?? [],
    createdAt: now,
    updatedAt: now,
    editedAt: now,
    dirty: 1,
    deleted: 0,
    trashed: 0,
    starred: starred ? 1 : 0,
    locked: 0,
    pinProtected: pinProtected ? 1 : 0,
    type,
    folderId,
    ...(trackers ? { trackers } : {}),
  };
  await db.notes.put(note);
  // Count the create for milestones and the ledger. The importer writes rows
  // directly, and the callers that bring content in pass `counted: false`.
  // Templates never count toward writing stats or auto-location.
  if (counted && type !== 'template') {
    createdHereIds.add(note.id);
    bumpNotesCreated();
    recordLedgerWrite({ kind: 'create', body });
    // The person's own new note or journal entry, on a phone with the switch on.
    startAutoLocation(note.id, type);
  }
  return note;
}

/**
 * Write a patch to one note. Returns true when the row was written, and false
 * when nothing was: there is no such note, or the patch changes the title, the
 * body or a login's custom fields of a read-only note. "Read-only" promises no edits until the
 * switch is turned off, so that refusal belongs to this write rather than to
 * the routes into it; a read-only note still takes its tags, folder, type and
 * journal trackers.
 *
 * The "last edited" date moves to the new stamp when the patch changes the
 * content (noteMerge.ts changesContent) and no explicit stamp is passed. An
 * explicit stamp is the app's own bookkeeping, as is `edit: false`, which
 * still moves `updatedAt`; `editedAt` names the time of a content change made
 * earlier.
 */
export async function updateNote(
  id: string,
  patch: NotePatch,
  /** Pass an explicit timestamp to avoid bumping updatedAt (e.g. derived-title commit). */
  updatedAt?: string,
  opts?: UpdateOpts,
): Promise<boolean> {
  void requestPersistence();
  const ledger: LedgerSlot = {};
  // A patch that turns the PIN on marks the note's copies in the same write.
  const pin = patch.pinProtected === 1;
  const written = await db.transaction('rw', pin ? [db.notes, db.replacedCopies] : [db.notes], async () => {
    const current = await db.notes.get(id);
    if (!current) return false;
    if (!(await writePatch(current, patch, updatedAt, opts, ledger))) return false;
    if (pin) await markCopiesPinProtected([id]);
    return true;
  });
  // After the transaction, so a count can never hold up or undo the write.
  if (ledger.write) recordLedgerWrite(ledger.write);
  return written;
}

type NotePatch = Partial<Pick<LocalNote, 'title' | 'body' | 'tags' | 'type' | 'trackers' | 'folderId' | 'starred' | 'pinProtected'>>;

type UpdateOpts = {
  edit?: false;
  editedAt?: string;
  /** When false, skip recording writing stats in dayLedger (e.g. agent edits). */
  counted?: boolean;
  /** Told the stamps the write stored, inside its transaction. */
  onWrite?: (stored: { updatedAt: string; editedAt: string }) => void;
};

/**
 * updateNote with the patch built from the row as it stands inside the write's
 * own transaction, for a change that rewrites a field from its current value
 * (moving a journal entry rewrites its whole tracker object). A write landing
 * between a separate read and this one would otherwise be overwritten.
 * `build` returns null to write nothing. Returns the patch written, or null
 * when nothing was, a refusal by the read-only rule included.
 */
export async function updateNoteFrom(
  id: string,
  build: (current: LocalNote) => NotePatch | null,
  opts?: UpdateOpts,
): Promise<NotePatch | null> {
  void requestPersistence();
  const ledger: LedgerSlot = {};
  // With the replaced copies: a patch that turns the PIN flag on (an
  // extension edit, extensionSync.ts) marks the note's copies in the same write.
  const written = await db.transaction('rw', db.notes, db.replacedCopies, async () => {
    const current = await db.notes.get(id);
    if (!current) return null;
    const patch = build(current);
    if (!patch) return null;
    if (!(await writePatch(current, patch, undefined, opts, ledger))) return null;
    if (patch.pinProtected === 1) await markCopiesPinProtected([id]);
    return patch;
  });
  if (ledger.write) recordLedgerWrite(ledger.write);
  return written;
}

/** Restore a split and remove its child in one transaction, only while both
 * still match the split. */
export async function undoNoteSplit({
  noteId, newId, head, tail, original, newUpdatedAt,
}: {
  noteId: string;
  newId: string;
  head: string;
  tail: string;
  original: string;
  newUpdatedAt: string;
}): Promise<boolean> {
  if (noteId === newId) return false;
  const ledger: LedgerSlot = {};
  const restored = await db.transaction('rw', db.notes, async () => {
    const current = await db.notes.get(noteId);
    const child = await db.notes.get(newId);
    if (!current || !child || current.body !== head || child.body !== tail || child.updatedAt !== newUpdatedAt ||
      [current, child].some((n) => n.deleted === 1 || n.trashed === 1 || n.locked === 1 || n.pinProtected === 1)) return false;
    if (!(await writePatch(current, { body: original }, undefined, undefined, ledger))) return false;
    await db.notes.update(newId, {
      trashed: 1, deleted: 1, dirty: 1,
      updatedAt: nextStamp(child.updatedAt),
      editedAt: child.editedAt ?? child.updatedAt,
    });
    return true;
  });
  if (ledger.write) recordLedgerWrite(ledger.write);
  if (restored) await db.editorDocCache.delete(newId).catch(() => { /* best-effort */ });
  return restored;
}

/** Where writePatch leaves the day-ledger count for its caller to record. */
export type LedgerSlot = { write?: LedgerWrite };

/** The write behind updateNote and updateNoteFrom, inside their transaction. */
export async function writePatch(current: LocalNote, patch: NotePatch, updatedAt: string | undefined, opts: UpdateOpts | undefined, ledger: LedgerSlot): Promise<boolean> {
  // A synced Health Sync value the person removes gets its clear mark here,
  // so the phone never writes it again (healthSyncTypes.ts withHealthClearMarks).
  if (patch.trackers !== undefined) patch = { ...patch, trackers: withHealthClearMarks(current.trackers, patch.trackers) };
  const changesText =
    (patch.title !== undefined && patch.title !== current.title) ||
    (patch.body !== undefined && patch.body !== current.body) ||
    // A vault item's custom fields (and extra websites) are content, not metadata.
    (patch.trackers !== undefined && (
      (current.type === 'login' && JSON.stringify(patch.trackers?.login) !== JSON.stringify(current.trackers?.login)) ||
      (current.type === 'card' && JSON.stringify(patch.trackers?.card) !== JSON.stringify(current.trackers?.card)) ||
      (current.type === 'ssh-key' && JSON.stringify(patch.trackers?.ssh) !== JSON.stringify(current.trackers?.ssh)) ||
      (current.type === 'identity' && JSON.stringify(patch.trackers?.identity) !== JSON.stringify(current.trackers?.identity)) ||
      (current.type === 'persona' && JSON.stringify(patch.trackers?.persona) !== JSON.stringify(current.trackers?.persona))
    ));
  if (current.locked === 1 && changesText) return false;
  // A write that keeps a stamp it read earlier (a derived title, a title
  // repair from React state) never sends one older than the row's own: the
  // row's stamp never goes backward, which a reader's rollback check needs.
  const stamp = updatedAt === undefined ? nextStamp(current.updatedAt) : notBefore(updatedAt, current.updatedAt);
  const edited = updatedAt === undefined && opts?.edit !== false && changesContent(current, patch);
  const editedAt = edited ? (opts?.editedAt ?? stamp) : (current.editedAt ?? current.updatedAt);
  await db.notes.update(current.id, { ...patch, updatedAt: stamp, editedAt, dirty: 1 });
  opts?.onWrite?.({ updatedAt: stamp, editedAt });
  // The day ledger counts writing: a changed title, body or tag set, by the
  // person. A tracker, folder or type change alone is not writing (a pill tap
  // is not), and neither is the app's bookkeeping (an explicit stamp or
  // `edit: false`).
  const writing =
    updatedAt === undefined && opts?.edit !== false &&
    ((patch.title !== undefined && patch.title !== current.title) ||
      (patch.body !== undefined && patch.body !== current.body) ||
      (patch.tags !== undefined && JSON.stringify(patch.tags) !== JSON.stringify(current.tags)));
  if (writing && opts?.counted !== false && current.type !== 'template' && (patch.type ?? current.type) !== 'template') {
    ledger.write = { kind: 'edit', prevBody: current.body, nextBody: patch.body ?? current.body };
  }
  return true;
}

/**
 * Create a copy of an existing note - same body, tags, and starred flag,
 * new id and fresh timestamps. The copy's title is suffixed with
 * "(copy)" so it's easy to spot in the list. Returns the new note so the
 * caller can select it immediately.
 */
export async function duplicateNote(id: string): Promise<LocalNote | null> {
  const src = await db.notes.get(id);
  if (!src || src.deleted === 1) return null;
  const now = new Date().toISOString();
  const baseTitle = (src.title ?? '').trim();
  const newTitle = baseTitle ? `${baseTitle} (copy)` : '';
  const copy: LocalNote = {
    id: crypto.randomUUID(),
    title: newTitle,
    body: src.body,
    tags: [...src.tags],
    createdAt: now,
    updatedAt: now,
    // A new note: its last edit is its creation.
    editedAt: now,
    dirty: 1,
    deleted: 0,
    trashed: 0,
    starred: src.starred,
    // Carry over pinProtected so sensitive data doesn't leak into
    // an unprotected copy. Read-only flag is NOT carried
    // over: the user is about to edit the duplicate.
    locked: 0,
    pinProtected: src.pinProtected,
    type: src.type ?? 'note',
    // The duplicate stays in the source note's folder, and in the archive.
    folderId: src.folderId ?? null,
    ...(src.archived === 1 ? { archived: 1 } : {}),
    // Deep-copy tracker data so journal duplicates preserve mood/sleep/etc.
    // The copy is another event, so it leaves the source identity behind.
    ...(src.trackers ? { trackers: structuredClone(withoutSourceIdentity(src.trackers)) } : {}),
  };
  await db.notes.put(copy);
  return copy;
}

/**
 * Split an occurrence off a repeating event: a copy of the item with other
 * tracker values (the occurrence a "This occurrence" or "This and following"
 * edit splits off) and the series' new tracker values, both built from the
 * row as it is stored and written in one transaction, so a change synced
 * after the screen last read it, or between the two writes, is never undone.
 * The copy keeps title, body, tags, folder and PIN protection; never
 * read-only. Null when `build` refuses or the series write does not land.
 */
export async function splitOffCopy(
  id: string,
  build: (src: LocalNote) => { copy: Record<string, unknown>; series: Record<string, unknown> } | null,
): Promise<{ copy: LocalNote; series: NotePatch } | null> {
  const ledger: LedgerSlot = {};
  const done = await db.transaction('rw', db.notes, async () => {
    const src = await db.notes.get(id);
    if (!src || src.deleted === 1) return null;
    const built = build(src);
    if (!built) return null;
    const series: NotePatch = { trackers: built.series };
    if (!(await writePatch(src, series, undefined, { edit: false }, ledger))) return null;
    const now = new Date().toISOString();
    const copy: LocalNote = {
      id: crypto.randomUUID(), title: src.title, body: src.body, tags: [...src.tags],
      createdAt: now, updatedAt: now, editedAt: now, dirty: 1, deleted: 0, trashed: 0,
      starred: src.starred, locked: 0, pinProtected: src.pinProtected, type: src.type ?? 'note',
      folderId: src.folderId ?? null, trackers: structuredClone(withoutSourceIdentity(built.copy)),
    };
    await db.notes.put(copy);
    return { copy, series };
  });
  if (ledger.write) recordLedgerWrite(ledger.write);
  return done;
}

/** Toggle or set the starred flag on a note. */
export async function setStarred(id: string, starred: boolean): Promise<void> {
  await touchNote(id, { starred: starred ? 1 : 0 });
}

/** Move a note into the archive, or back out. The pin is kept either way. */
export async function setArchived(id: string, archived: boolean): Promise<void> {
  // A flag set here is known from now on (sync.ts archiveUnknownOf).
  await touchNote(id, { archived: archived ? 1 : 0, archivedUnknown: undefined });
}

/**
 * Pro: toggle the "read-only" flag. Editor treats locked=1 as
 * read-only. The flag is encrypted in the payload and
 * syncs like any other per-note bit.
 */
export async function setLocked(id: string, locked: boolean): Promise<void> {
  await touchNote(id, { locked: locked ? 1 : 0 });
}

/**
 * Pro: toggle the "PIN-protect" flag. Opening a protected note
 * requires a PIN unlock (shared with the phrase view via the
 * sessionStorage unlock timer + user-configurable timeout).
 */
export async function setPinProtected(
  id: string,
  pinProtected: boolean
): Promise<void> {
  if (!pinProtected) {
    await touchNote(id, { pinProtected: 0 });
    return;
  }
  await db.transaction('rw', db.notes, db.replacedCopies, async () => {
    await touchNote(id, { pinProtected: 1 });
    await markCopiesPinProtected([id]);
  });
}

/**
 * Mark every copy this device keeps of these notes (replacedCopies.ts) as
 * behind the PIN, so a copy restored from the Trash asks for it. Called by
 * each writer that turns a note's PIN flag on, inside its own transaction,
 * which must include `db.replacedCopies`. Only ever sets the mark: a copy is
 * never unmarked, so a copy kept before the PIN went on is covered too.
 *
 * Never fails over a copy: the keys come from the index (no sealed value is
 * read) and each copy opens on its own, so one that does not open is passed
 * by and the write that turns the PIN on still lands. Such a copy cannot be
 * listed or restored while it does not open; it gets the mark on its raw row,
 * past the seal and without opening it, once this write commits, and the
 * at-rest sweep marks it too (localSweep.ts). It never restores without the PIN.
 */
export async function markCopiesPinProtected(noteIds: readonly string[]): Promise<void> {
  if (noteIds.length === 0) return;
  const keys = await db.replacedCopies.where('noteId').anyOf([...noteIds]).primaryKeys();
  const unmarked: ReplacedCopy[] = [];
  const skipped: string[] = [];
  for (const key of keys) {
    let copy: ReplacedCopy | undefined;
    try {
      copy = await db.replacedCopies.get(key);
    } catch {
      skipped.push(key);
      continue;
    }
    if (copy && copy.pinProtected !== true) unmarked.push({ ...copy, pinProtected: true });
  }
  if (unmarked.length > 0) await db.replacedCopies.bulkPut(unmarked);
  // Not awaited, and outside this transaction: the raw connection's write
  // waits for this one to finish, and marks even if it rolls back, which
  // only ever adds a PIN.
  if (skipped.length > 0) Dexie.ignoreTransaction(() => void markRawCopiesPinProtected(skipped).catch(() => {}));
}

/** The PIN mark on copies as stored, past the seal: the blob stays as it is
 *  and is never opened. A failure leaves the mark to the at-rest sweep. */
async function markRawCopiesPinProtected(ids: string[]): Promise<void> {
  const raw = openRawDb();
  try {
    await raw.transaction('rw', raw.replacedCopies, async () => {
      const rows = await raw.replacedCopies.bulkGet(ids);
      const marked = rows.flatMap((r) => (r && r.pinProtected !== true ? [{ ...r, pinProtected: true as const }] : []));
      if (marked.length > 0) await raw.replacedCopies.bulkPut(marked);
    });
  } finally {
    raw.close();
  }
}
