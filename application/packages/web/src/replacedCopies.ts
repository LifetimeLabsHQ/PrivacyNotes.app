import { sameContent } from './editStamp';
import { isStandaloneType } from './tasks/standaloneType';
import { encodeStandalone, readStandalone } from './tasks/standaloneFormat';
import { silencePast } from './tasks/taskChanges';
import { projectRecord } from './tasks/standaloneProjection';
/**
 * The copies a sync pull replaced, and the login before each applied extension edit: a pull cannot tell
 * another device's edit from an older ciphertext replayed by a keyless session, so the replaced text is
 * kept 30 days, local only, 10 per note; at 10 a run of replays cannot push out the text from before it.
 */
import { db, type LocalNote, type ReplacedCopy } from './db';
import { isDemoMode } from './demo';
import { createNote } from './notesRepo';

/** How long a copy stays. */
export const REPLACED_COPY_DAYS = 30;
const KEEP_MS = REPLACED_COPY_DAYS * 24 * 60 * 60 * 1000;
/** The copies one note keeps; the oldest go first. */
const MAX_COPIES_PER_NOTE = 10;
/** A note at its cap whose newest copy is younger than this is in a run. */
const RUN_MS = 24 * 60 * 60 * 1000;

/** One pull write: the clean row it replaces and what it writes. */
export type PullReplacement = {
  old: LocalNote;
  next: Pick<LocalNote, 'title' | 'body' | 'trackers'> & Partial<Pick<LocalNote, 'id' | 'type' | 'tags'>>;
};

const cutoff = (nowMs: number) => new Date(nowMs - KEEP_MS).toISOString();

/** The copies past 30 days, by key: no sealed value is read. */
async function dropExpired(nowMs: number, check?: () => void): Promise<void> {
  const expired = await db.replacedCopies.where('at').below(cutoff(nowMs)).primaryKeys();
  check?.();
  if (expired.length > 0) await db.replacedCopies.bulkDelete(expired);
}

/** The copies that make room for one more, from a list newest first.
 *  A bridge or 2FA-replace copy replaces the oldest copy at the cap, and
 *  the same-day run branch never evicts one (cli-local-access.md section 5.5 step 5). */
function makeRoom(list: ReplacedCopy[], nowMs: number, by?: 'bridge' | 'totp'): string[] {
  if (list.length < MAX_COPIES_PER_NOTE) return [];
  const inRun = !by && !list[0]!.by && nowMs - Date.parse(list[0]!.at) < RUN_MS;
  const out = inRun ? [list[0]!, ...list.slice(MAX_COPIES_PER_NOTE)] : list.slice(MAX_COPIES_PER_NOTE - 1);
  return out.map((c) => c.id);
}

function copyOf(old: LocalNote, nowMs: number, by?: 'bridge' | 'totp'): ReplacedCopy {
  return {
    id: crypto.randomUUID(),
    noteId: old.id,
    at: new Date(nowMs).toISOString(),
    was: old.updatedAt,
    title: old.title,
    body: old.body,
    tags: [...old.tags],
    ...(old.trackers ? { trackers: old.trackers } : {}),
    type: old.type,
    ...(isStandaloneType(old.type) && old.locked === 1 ? { locked: true as const } : {}),
    ...(old.pinProtected === 1 ? { pinProtected: true as const } : {}),
    ...(by ? { by } : {}),
  };
}

function samePullContent(a: PullReplacement['next'], b: PullReplacement['next']): boolean {
  if (isStandaloneType(a.type)) {
    return sameContent(a, { ...b, type: b.type ?? a.type, id: a.id }) &&
      (b.tags === undefined || JSON.stringify(a.tags) === JSON.stringify(b.tags));
  }
  return a.title === b.title && a.body === b.body && JSON.stringify(a.trackers ?? null) === JSON.stringify(b.trackers ?? null);
}

/**
 * Keep the text and trackers each replacement takes away. Runs inside the pull's write
 * transaction, which must include `db.replacedCopies`, so a copy exists
 * exactly when its replacement commits. A change to the tags or the flags
 * alone keeps nothing.
 */
export async function keepReplacedCopies(pairs: PullReplacement[], nowMs = Date.now(), check?: () => void): Promise<void> {
  if (isDemoMode()) return;
  const changed = pairs.filter(({ old, next }) => !samePullContent(old, next));
  if (changed.length === 0) return;
  await dropExpired(nowMs, check);
  check?.();
  const kept = await db.replacedCopies.where('noteId').anyOf(changed.map((p) => p.old.id)).toArray();
  const byNote = new Map<string, ReplacedCopy[]>();
  for (const c of kept) byNote.set(c.noteId, [...(byNote.get(c.noteId) ?? []), c]);
  const add: ReplacedCopy[] = [];
  const drop: string[] = [];
  for (const { old } of changed) {
    const list = (byNote.get(old.id) ?? []).sort((a, b) => b.at.localeCompare(a.at));
    if (list.some((c) => samePullContent(c, old))) continue;
    add.push(copyOf(old, nowMs));
    drop.push(...makeRoom(list, nowMs));
  }
  check?.();
  if (drop.length > 0) await db.replacedCopies.bulkDelete(drop);
  check?.();
  if (add.length > 0) await db.replacedCopies.bulkAdd(add);
}

/**
 * Keep the note's text as it is now, before something replaces it: a
 * restore of a copy on an account with no server History, or an applied
 * extension edit of a login. The change is then never the only copy of
 * what it replaces. Skip an identical restorable copy.
 */
export async function keepCurrentText(
  note: LocalNote, nowMs = Date.now(), opts?: { by?: 'bridge' | 'totp'; isCurrent?: () => boolean },
): Promise<void> {
  if (isDemoMode()) return;
  // Roll back any pruning too if the phone edit lost its account during a write.
  const interrupted = new Error('History update canceled');
  const check = () => {
    if (opts?.isCurrent && !opts.isCurrent()) throw interrupted;
  };
  await db.transaction('rw', db.replacedCopies, async () => {
    await dropExpired(nowMs, check);
    const list = (await db.replacedCopies.where('noteId').equals(note.id).toArray()).sort((a, b) => b.at.localeCompare(a.at));
    check();
    const trackersKey = JSON.stringify(note.trackers ?? null);
    if (list.some((c) => c.title === note.title && c.body === note.body &&
      (c.type ?? 'note') === note.type && !!c.pinProtected === (note.pinProtected === 1) &&
      c.tags.length === note.tags.length && c.tags.every((tag, i) => tag === note.tags[i]) &&
      JSON.stringify(c.trackers ?? null) === trackersKey)) return;
    const drop = makeRoom(list, nowMs, opts?.by);
    if (drop.length > 0) {
      await db.replacedCopies.bulkDelete(drop);
      check();
    }
    await db.replacedCopies.add(copyOf(note, nowMs, opts?.by));
    check();
  }).catch((error) => {
    if (error !== interrupted) throw error;
  });
}

/** A note's copies within 30 days, newest first. */
export async function listReplacedCopies(noteId: string, nowMs = Date.now()): Promise<ReplacedCopy[]> {
  if (isDemoMode()) return [];
  const since = cutoff(nowMs);
  const list = await db.replacedCopies.where('noteId').equals(noteId).toArray();
  return list.filter((c) => c.at >= since).sort((a, b) => b.at.localeCompare(a.at));
}

/** Delete one kept copy from its note's History. Local, on every plan. */
export async function deleteReplacedCopy(id: string): Promise<void> {
  await db.replacedCopies.delete(id);
}

/** Delete every copy this device keeps of a note: its History's "Delete
 *  all". Copies other devices kept stay there until they expire. */
export async function deleteReplacedCopies(noteId: string): Promise<void> {
  await db.replacedCopies.where('noteId').equals(noteId).delete();
}

/**
 * The copies within 30 days whose note is gone, newest first: the Trash lists them,
 * because History opens only from a note, and a tombstone deletes the server History.
 */
export async function listCopiesOfGoneNotes(nowMs = Date.now()): Promise<ReplacedCopy[]> {
  if (isDemoMode()) return [];
  const since = cutoff(nowMs);
  const recent = await db.replacedCopies.where('at').aboveOrEqual(since).toArray();
  if (recent.length === 0) return [];
  const noteIds = [...new Set(recent.map((c) => c.noteId))];
  const notes = await db.notes.bulkGet(noteIds);
  const originals = new Map(notes.map((n, i) => [noteIds[i]!, n]));
  const gone: ReplacedCopy[] = [];
  for (const copy of recent) {
    const original = originals.get(copy.noteId);
    if (original && !original.deleted) continue;
    // Deleting an unopened row without a local copy creates a blank
    // 'note' marker. It says nothing about the original section.
    const placeholder = original?.type === 'note' && !original.title && !original.body && !original.tags.length;
    gone.push({
      ...copy,
      ...(original && !placeholder && !copy.type ? { type: original.type } : {}),
      ...(isStandaloneType(copy.type) && original?.locked === 1 ? { locked: true } : {}),
      ...(original?.pinProtected === 1 ? { pinProtected: true } : {}),
    });
  }
  return gone.sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * Bring a copy of a gone note back as a new note, under a new id (the old
 * one is a tombstone on the server). The copy stays, so a second restore
 * still works; it goes after 30 days like every copy. Answers the new note.
 */
export async function restoreCopyAsNote(copy: ReplacedCopy): Promise<LocalNote> {
  if (isStandaloneType(copy.type)) {
    const decoded = readStandalone({ ...copy, id: copy.noteId });
    const id = crypto.randomUUID();
    const row = await createNote(copy.title, '', copy.tags, false, copy.type, null, {
      id, counted: false, pinProtected: copy.pinProtected === true,
    });
    const body = decoded.kind === 'group'
      ? encodeStandalone(row, { v: 1, spaceId: decoded.value.spaceId })
      : decoded.kind === 'task'
        ? encodeStandalone(row, silencePast({ ...decoded.value, groupId: null, sectionId: undefined, order: undefined, suppression: undefined }, new Date()))
        : copy.body;
    const restored = projectRecord({ ...row, body, locked: copy.locked ? 1 : 0 });
    await db.notes.put(restored);
    return restored;
  }
  return createNote(copy.title, copy.body, copy.tags, false, copy.type ?? 'note', null, {
    counted: false, pinProtected: copy.pinProtected === true, trackers: copy.trackers,
  });
}
