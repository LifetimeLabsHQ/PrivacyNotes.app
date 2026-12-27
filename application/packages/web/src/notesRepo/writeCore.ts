import Dexie from 'dexie';
import { db, openRawDb, reopenDb, requestPersistence, type LocalNote, type ReplacedCopy } from '../db';
import { isStandaloneType } from '../tasks/standaloneType';
import { localSealLifetime, trackNotePage } from '../localSeal';
import { wipeGenerationNow } from '../pullState';
import { signedOutSince, signInStamp, signOutMarkLeft, isWipeSignOutActive } from '../liveSignIn';
import { readLocation } from '../noteLocation';
import { startAutoLocation } from '../autoLocation';
import { bumpNotesCreated } from '../notesCreated';
import { perfSpan } from '../perf';
import { nextTask } from '../nextTask';
import { changesContent } from '../editStamp';
import { canEditCreatedAt, isTextMergeableType } from '../noteTypes';
import { inSection, protectedSections } from '../sectionLock';
import { settingsLocalKey } from '../settingsLocalKey';
import { readSealedSettings, settingsSealOn } from '../settingsSeal';
import { isVaultItemType } from '../vaultExpiry';
import type { View } from '../views';
import { recordLedgerWrite, type LedgerWrite } from '../dayLedger';
import { withoutSourceIdentity } from '../schedule';
import { withHealthClearMarks } from '../healthSyncTypes';

/** `stamp`, or the row's current one when `stamp` reads earlier. */
function notBefore(stamp: string, current: string): string {
  const at = Date.parse(stamp);
  const cur = Date.parse(current);
  return Number.isFinite(at) && Number.isFinite(cur) && at < cur ? current : stamp;
}

// Pull and merge need strictly ordered edits to the same row, even when
// two edits share a millisecond or the clock moves backward.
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
    if (isStandaloneType(current.type) || isStandaloneType(patch.type)) throw new Error('Use a task command');
    await db.notes.update(id, {
      ...patch,
      updatedAt: nextStamp(current.updatedAt),
      editedAt: current.editedAt ?? current.updatedAt,
      dirty: 1,
    });
  });
}

const LIST_CHUNK_ROWS = 10_000;

/**
 * Return all notes that still exist locally (not hard-deleted tombstones),
 * ordered newest `updatedAt` first. Reads in bounded keyset pages so a 200k+
 * sealed vault never holds all raw ciphertexts and all unsealed rows in RAM
 * simultaneously and never blocks the main thread for a multi-second pass.
 */
export async function listNotes({ snapshot = false, onSnapshot }: {
  snapshot?: boolean;
  onSnapshot?: (rows: LocalNote[]) => void;
} = {}): Promise<LocalNote[]> {
  const end = perfSpan('listNotes');
  const signedInAt = signInStamp();
  const wipe = wipeGenerationNow();
  const lifetime = localSealLifetime();
  const current = () => wipe === wipeGenerationNow() && lifetime === localSealLifetime() && !signedOutSince(signedInAt);
  const check = () => {
    if (!current()) throw new DOMException('Note list interrupted', 'AbortError');
  };
  // Resolve projection before opening the IndexedDB read transaction.
  const tasks = await Dexie.waitFor(import('../tasks/standaloneProjection'));
  const read = async (): Promise<LocalNote[]> => {
    const out: LocalNote[] = [];
    const scan = { failures: 0, sealed: 0, size: 0, lastId: '' };
    let lastId: string | null = null;

    for (;;) {
      check();
      const page: LocalNote[] = await db.transaction('r', db.notes, (tx) => {
        trackNotePage(tx.idbtrans, scan);
        const rows = lastId === null ? db.notes.orderBy(':id') : db.notes.where(':id').above(lastId);
        return rows.limit(LIST_CHUNK_ROWS).toArray();
      });
      check();
      if (page.length === 0) break;
      lastId = scan.lastId || page[page.length - 1]!.id;
      for (let i = 0; i < page.length; i++) {
        const row = page[i]!;
        if (row.deleted !== 0) continue;
        out.push(isStandaloneType(row.type) ? tasks.projectRecord(row) : row);
      }
      if ((scan.size || page.length) < LIST_CHUNK_ROWS) break;
      // A task boundary closes IndexedDB's read transaction between pages.
      if (!snapshot) await nextTask();
    }
    out.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
    return out;
  };
  let visited = false;
  const run = () => snapshot ? db.transaction('r', db.notes, async () => {
    const rows = await read();
    check();
    // Keep writers behind the read until the synchronous checkpoint finishes.
    visited = true;
    onSnapshot?.(rows);
    return rows;
  }) : read();
  try {
    const rows = await run();
    check();
    return rows;
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    if (visited || (name !== 'InvalidStateError' && name !== 'DatabaseClosedError') ||
        !current() || db.hasBeenClosed() || signOutMarkLeft() || isWipeSignOutActive()) throw err;
    // iOS standalone: the IndexedDB connection may have been severed
    // while the app was backgrounded. Reopen and retry once before
    // surfacing the failure to the caller. (#112)
    await reopenDb();
    check();
    const rows = await run();
    check();
    return rows;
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
    wroteText,
    createdAt,
    id,
    pinProtected = false,
    trackers,
    owner,
  }: {
    owner?: { pubkey: string; current: () => boolean };
    counted?: boolean;
    /** Drafts and templates can contain generated text before anyone writes. */
    wroteText?: boolean;
    createdAt?: string;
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
  const note = newRow(title, body, tags, starred, type, folderId, id, pinProtected, trackers, createdAt);
  if (owner) {
    // A clip can finish while another vault is opening. Roll back even a
    // cancellation during the put (accountDownloads.test.ts).
    await db.transaction('rw', db.notes, db.kv, async () => {
      const mirror = (await db.kv.get('ownerPubkey'))?.value;
      if (!owner.current() || (mirror && mirror !== owner.pubkey)) throw new Error('cancelled');
      await db.notes.put(note);
      if (!owner.current()) throw new Error('cancelled');
    });
  } else await db.notes.put(note);
  if (counted && (!owner || owner.current())) recordCreation(note, true, wroteText);
  return note;
}

export function newRow(
  title: string, body: string, tags: string[] | undefined, starred: boolean, type: LocalNote['type'],
  folderId: string | null, id?: string, pinProtected = false, trackers?: Record<string, unknown>,
  now = new Date().toISOString(),
): LocalNote {
  return {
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
}

/** Read protectedViews without pulling userSettings.ts browser-only globals into Node tests (notesCreated.ts).
 *  Returns null when a sealed settings cache is locked so ledger recording fails closed. */
function readProtectedViewsForLedger(): View[] | null {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(settingsLocalKey());
    const parsed = raw ? (JSON.parse(raw) as { settings?: { protectedViews?: unknown }; split?: unknown } | null) : null;
    if (parsed?.split || settingsSealOn()) {
      const sealed = readSealedSettings();
      if (sealed.state === 'locked') return null;
      if (sealed.state === 'open') {
        const list = sealed.fields.protectedViews;
        return Array.isArray(list) ? protectedSections(list.filter((v): v is View => typeof v === 'string')) : [];
      }
    }
    const list = parsed?.settings?.protectedViews;
    return Array.isArray(list) ? protectedSections(list.filter((v): v is View => typeof v === 'string')) : [];
  } catch {
    return [];
  }
}

// Side effects must wait for the entire split to commit.
export function recordCreation(note: LocalNote, captureLocation = true, wroteText?: boolean) {
  if (note.type === 'template') return;
  createdHereIds.add(note.id);
  bumpNotesCreated();
  const protectedViews = readProtectedViewsForLedger();
  const inProtectedSection = protectedViews === null || (protectedViews.length > 0 && inSection(note, protectedViews));
  // Keep PIN-protected, section-protected, and Vault items out of persistent writing stats and Rewind (dayLedger.test.ts).
  if (!isStandaloneType(note.type) && note.pinProtected !== 1 && !isVaultItemType(note.type) && !inProtectedSection) {
    // One-line captures are title-only. A new journal's date title is automatic.
    const text = wroteText ?? (!!note.body.trim() || (note.type === 'note' && !!note.title.trim()));
    recordLedgerWrite({ kind: 'create', body: note.body, wroteText: isTextMergeableType(note.type) && text });
  }
  if (captureLocation) startAutoLocation(note.id, note.type);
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

type NotePatch = Partial<Pick<LocalNote, 'title' | 'body' | 'tags' | 'type' | 'trackers' | 'folderId' | 'starred' | 'pinProtected' | 'createdAt'>>;

type UpdateOpts = {
  edit?: false;
  automaticRefresh?: true;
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
  opts?: UpdateOpts & { stageImage?: () => Promise<void> },
): Promise<NotePatch | null> {
  void requestPersistence();
  const ledger: LedgerSlot = {};
  // With the replaced copies: a patch that turns the PIN flag on (an
  // extension edit, extensionSync.ts) marks the note's copies in the same write.
  const tables = opts?.stageImage ? [db.notes, db.replacedCopies, db.imageCache, db.imageDedup] : [db.notes, db.replacedCopies];
  const written = await db.transaction('rw', tables, async () => {
    const current = await db.notes.get(id);
    if (!current) return null;
    const patch = build(current);
    if (!patch) return null;
    if (!(await writePatch(current, patch, undefined, opts, ledger))) return null;
    // The retry sweep must never see a picture without its contact.
    await opts?.stageImage?.();
    if (patch.pinProtected === 1) await markCopiesPinProtected([id]);
    return patch;
  });
  if (ledger.write) recordLedgerWrite(ledger.write);
  return written;
}

// The medication card can edit several journals with one tap. Validate
// every owner before writing, and publish the edits only after commit.
export async function updateTrackersFrom(
  ids: string[],
  build: (row: LocalNote) => Record<string, unknown> | null,
) {
  void requestPersistence();
  return db.transaction('rw', db.notes, async () => {
    const changes: { row: LocalNote; trackers: Record<string, unknown> }[] = [];
    for (const row of await db.notes.bulkGet(ids)) {
      if (!row || row.locked || row.deleted || row.trashed) return [];
      const trackers = build(row);
      if (!trackers) return [];
      changes.push({ row, trackers });
    }
    for (const { row, trackers } of changes) {
      await writePatch(row, { trackers }, undefined, undefined, {});
    }
    return changes;
  });
}

export async function splitNote(
  source: LocalNote, head: string, title: string, tail: string, stillCurrent: (current: LocalNote) => boolean,
): Promise<LocalNote | null> {
  const ledger: LedgerSlot = {};
  const child = await db.transaction('rw', db.notes, async () => {
    const row = await db.notes.get(source.id);
    if (!row || row.deleted || row.updatedAt !== source.updatedAt || row.body !== source.body || !stillCurrent(row)) return null;
    if (!(await writePatch(row, { body: head }, undefined, undefined, ledger))) return null;
    const copy = newRow(title, tail, row.tags, false, 'note', row.folderId ?? null);
    const location = readLocation(row.trackers);
    if (location) copy.trackers = { location };
    await db.notes.add(copy);
    return copy;
  });
  if (child) {
    recordCreation(child, false);
    if (ledger.write) recordLedgerWrite(ledger.write);
  }
  return child;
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
  if (isStandaloneType(current.type) || isStandaloneType(patch.type)) throw new Error('Use a task command');
  if (patch.createdAt !== undefined) {
    if (!canEditCreatedAt(current.type)) return false;
    const ms = Date.parse(patch.createdAt);
    if (!Number.isFinite(ms)) return false;
    const year = new Date(ms).getUTCFullYear();
    if (year < 1 || year > 9999) return false;
    patch = { ...patch, createdAt: new Date(ms).toISOString() };
  }
  // A synced Health Sync value the person removes gets its clear mark here,
  // so the phone never writes it again (healthSyncTypes.ts withHealthClearMarks).
  if (patch.trackers !== undefined) patch = { ...patch, trackers: withHealthClearMarks(current.trackers, patch.trackers) };
  const changesText =
    (patch.title !== undefined && patch.title !== current.title) ||
    (patch.body !== undefined && patch.body !== current.body) ||
    (patch.createdAt !== undefined && patch.createdAt !== current.createdAt) ||
    // A vault item's custom fields (and extra websites) are content, not metadata.
    (patch.trackers !== undefined && (
      (current.type === 'login' && JSON.stringify(patch.trackers?.login) !== JSON.stringify(current.trackers?.login)) ||
      (current.type === 'card' && JSON.stringify(patch.trackers?.card) !== JSON.stringify(current.trackers?.card)) ||
      (current.type === 'ssh-key' && JSON.stringify(patch.trackers?.ssh) !== JSON.stringify(current.trackers?.ssh)) ||
      (current.type === 'identity' && JSON.stringify(patch.trackers?.identity) !== JSON.stringify(current.trackers?.identity)) ||
      (current.type === 'wifi' && JSON.stringify(patch.trackers?.wifi) !== JSON.stringify(current.trackers?.wifi)) ||
      (current.type === 'persona' && JSON.stringify(patch.trackers?.persona) !== JSON.stringify(current.trackers?.persona))
    ));
  if (current.locked === 1 && changesText) return false;
  // A write that keeps a stamp it read earlier (a derived title, a title
  // repair from React state) never sends one older than the row's own: the
  // row's stamp never goes backward, which a reader's rollback check needs.
  let stamp = updatedAt === undefined ? nextStamp(current.updatedAt) : notBefore(updatedAt, current.updatedAt);
  // Keep createdAt distinct from updatedAt so editing creation date never trips the untouched-draft check.
  if (patch.createdAt !== undefined && stamp === patch.createdAt) stamp = nextStamp(stamp);
  const edited = updatedAt === undefined && opts?.edit !== false && changesContent(current, patch);
  let editedAt = edited ? (opts?.editedAt ?? stamp) : (current.editedAt ?? current.updatedAt);
  // Moving Created past an older Last modified keeps the timeline consistent.
  if (patch.createdAt !== undefined) {
    const cMs = Date.parse(patch.createdAt);
    const eMs = Date.parse(editedAt);
    if (Number.isFinite(cMs) && Number.isFinite(eMs) && cMs > eMs) editedAt = patch.createdAt;
  }
  // A manual write breaks the chain, even if a later refresh sees only
  // default flags again.
  const automatic = opts?.automaticRefresh && current.dirty === 1
    && current.syncedNonce === undefined && current.syncBase === undefined
    && (current.autoUpdatedAt ?? current.createdAt) === current.updatedAt;
  await db.notes.update(current.id, {
    ...patch, updatedAt: stamp, editedAt, dirty: 1,
    ...(automatic ? { autoUpdatedAt: stamp } : {}),
  });
  opts?.onWrite?.({ updatedAt: stamp, editedAt });
  // The day ledger counts writing: a changed title, body or tag set, by the
  // person. A tracker, folder or type change alone is not writing (a pill tap
  // is not), and neither is the app's bookkeeping (an explicit stamp or
  // `edit: false`).
  const textChanged = (patch.title !== undefined && patch.title !== current.title) ||
    (patch.body !== undefined && patch.body !== current.body);
  const writing = updatedAt === undefined && opts?.edit !== false &&
    (textChanged || (patch.tags !== undefined && JSON.stringify(patch.tags) !== JSON.stringify(current.tags)));
  const nextType = patch.type ?? current.type;
  const protectedViews = readProtectedViewsForLedger();
  const inProtectedSection =
    protectedViews === null ||
    (protectedViews.length > 0 &&
      (inSection(current, protectedViews) || inSection({ ...current, type: nextType }, protectedViews)));
  const protectedOrVault =
    current.pinProtected === 1 || patch.pinProtected === 1 ||
    isVaultItemType(current.type) || isVaultItemType(nextType) ||
    inProtectedSection;
  if (writing && opts?.counted !== false && !protectedOrVault && current.type !== 'template' && nextType !== 'template') {
    const wroteText = textChanged && isTextMergeableType(nextType);
    ledger.write = { kind: 'edit', prevBody: current.body, nextBody: patch.body ?? current.body, wroteText };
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
    // Deliberate copies of empty lists and journals are never untouched drafts.
    updatedAt: src.type === 'task' || src.type === 'journal' ? nextStamp(now) : now,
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
  content?: Partial<Pick<LocalNote, 'title' | 'body' | 'folderId'>>,
): Promise<{ copy: LocalNote; series: NotePatch } | null> {
  const ledger: LedgerSlot = {};
  const done = await db.transaction('rw', db.notes, async () => {
    const src = await db.notes.get(id);
    if (!src || src.deleted === 1) return null;
    if (src.locked && (content?.title !== undefined || content?.body !== undefined)) return null;
    const built = build(src);
    if (!built) return null;
    const series: NotePatch = { trackers: built.series };
    if (!(await writePatch(src, series, undefined, { edit: false }, ledger))) return null;
    const now = new Date().toISOString();
    const copy: LocalNote = {
      id: crypto.randomUUID(), title: content?.title ?? src.title, body: content?.body ?? src.body, tags: [...src.tags],
      createdAt: now, updatedAt: now, editedAt: now, dirty: 1, deleted: 0, trashed: 0,
      starred: src.starred, locked: 0, pinProtected: src.pinProtected, type: src.type ?? 'note',
      folderId: content?.folderId === undefined ? src.folderId ?? null : content.folderId,
      trackers: structuredClone(withoutSourceIdentity(built.copy)),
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
