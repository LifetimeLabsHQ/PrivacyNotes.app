import Dexie from 'dexie';
import type { SupabaseClient } from '@notes/shared';
import { db, IDENTITY_BINDING_KEY, KEY_RING_CACHE_KEY, notesWriteCount, openRawDb, QUICK_NOTE_INBOX_KEY, reopenDb, requestPersistence, type LocalNote, type ReplacedCopy } from './db';
import { isRecord } from './isRecord';
import { startAutoLocation } from './autoLocation';
import { bumpNotesCreated } from './notesCreated';
import { perfSpan } from './perf';
import { clearFaviconCache } from './faviconQueue';
import { resetPulledClean } from './pullState';
import { hasMedia, stripMediaReferencesTo } from './imageProcessing';
import { changesContent } from './editStamp';
import { recordLedgerWrite, type LedgerWrite } from './dayLedger';
import { withoutSourceIdentity } from './schedule';
import { withHealthClearMarks } from './healthSyncTypes';
import { storedHoldIds } from './massDelete';
import { UNOPENED_ROWS_KEY, unopenedRowIds } from './unopenedRows';
// Step 3's list of versions that wait on the person's storage: every use behind the literal.
import { clearWaiting } from './waitingVersions';
import { clearHistoryBlobRefs } from './historyBlobRefs';
import { clearLastNotesSyncMode, clearVersionListState, readLastNotesSyncMode } from './ownStorageVersionListState';
import { clearCleanupState } from './ownStorageCleanupState';
import { clearRestoreRecord } from './ownStorageRestoreState';
import { clipGraphemes } from './clipText';
import { isDemoMode } from './demo';
import { isLocalTruthOnly, LOCAL_ONLY_OWNER_KEY, NEVER_SYNCED_OWNER_KEY } from './localOnly';
import { BRIDGE_LOG_KEY, BRIDGE_REVS_KEY, BRIDGE_SETTINGS_KEY } from './bridge/bridgeKeys';
import { MARKDOWN_NOTE_TYPES } from './noteTypes';
import {
  extractInlineTags,
  noteHasInlineTag,
  noteHasTag,
  renameInlineTagInBody,
  stripInlineTagInBody,
} from './inlineTags';

/**
 * Pure Dexie CRUD. No network, and no crypto of its own: wire
 * encryption happens at the sync boundary, and the Dexie middleware in
 * localSeal.ts seals note content at rest underneath these calls.
 * These functions are what the UI calls.
 */

/** Max characters allowed in a single tag. Prevents layout blowouts and abuse. */
export const TAG_MAX_LENGTH = 30;

/** The comma a keyboard types between tags: the Latin one, the Arabic one,
 *  and the ideographic and full-width ones of the ja and zh keyboards. */
export const TAG_COMMA = /[,،、，]/;
/** A run of tag separators: any of those commas, or the hash of an inline tag. */
export const TAG_SEPARATOR_RUN = /[,،、，#]+/;

/**
 * Normalize a tag string: trim, strip leading #, remove control chars
 * and delimiters (the commas of every keyboard, #), collapse whitespace,
 * enforce the length limit without cutting an emoji in half.
 * Preserves case and allows most printable characters (spaces, dots,
 * @, etc.) so tags from imports (Standard Notes, Obsidian) survive
 * without mangling.
 */
export function normalizeTag(raw: string): string {
  const clean = raw
    .trim()
    .replace(/^#+/, '')
    .split(TAG_SEPARATOR_RUN).join('') // strip delimiters
    .replace(/[\x00-\x1f\x7f]/g, '') // strip control chars
    .replace(/\s+/g, ' ')           // collapse whitespace runs
    .trim();                         // re-trim after stripping
  return clipGraphemes(clean, TAG_MAX_LENGTH);
}

export { sortTags } from './tagOrder';

/**
 * Tags out of a YAML front-matter block, in the three shapes Obsidian writes.
 *
 *   tags: [one, two]
 *   tags:
 *     - one
 *     - two
 *   tag: one
 *
 * Lives here rather than in either caller because both the Obsidian importer
 * and the Markdown folder adapter need exactly this, and had a line-walking
 * copy each. They are allowed to disagree about the BODY - the importer
 * rewrites it, the folder must not touch it - but the front matter is the same
 * grammar in both, and two parsers for one grammar drift.
 *
 * Takes the block WITHOUT its `---` fences. Values are normalized, so callers
 * get tags already trimmed, lowercased and length-capped.
 */
export function parseYamlTags(block: string): string[] {
  const tags: string[] = [];
  let inList = false;

  for (const line of block.split('\n')) {
    const trimmed = line.trim();

    // Continuation of a list under `tags:`.
    if (inList) {
      if (trimmed.startsWith('- ')) {
        const tag = normalizeTag(trimmed.slice(2).trim().replace(/^["']|["']$/g, ''));
        if (tag) tags.push(tag);
        continue;
      }
      inList = false;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx < 0) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    if (key !== 'tags' && key !== 'tag') continue;

    const rawVal = line.slice(colonIdx + 1).trim();
    if (!rawVal) {
      inList = true;
    } else if (rawVal.startsWith('[')) {
      for (const t of rawVal.replace(/^\[/, '').replace(/\]$/, '').split(',')) {
        const tag = normalizeTag(t.trim().replace(/^["']|["']$/g, ''));
        if (tag) tags.push(tag);
      }
    } else {
      const tag = normalizeTag(rawVal.replace(/^["']|["']$/g, ''));
      if (tag) tags.push(tag);
    }
  }
  return tags;
}

export { extractInlineTags };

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
async function touchNote(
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
 * Spec: docs/internal/specs/row-type-seal.md (5)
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
 * journal trackers. Tested in tests/lockGateWrites.test.ts.
 *
 * The "last edited" date moves to the new stamp when the patch changes the
 * content (noteMerge.ts changesContent) and no explicit stamp is passed. An
 * explicit stamp is the app's own bookkeeping, as is `edit: false`, which
 * still moves `updatedAt`; `editedAt` names the time of a content change made
 * earlier. Tested in tests/editStamp.test.ts.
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

/** `db.kv` key holding opaque UUIDs and `day:YYYY-MM-DD` tokens of permanently
 *  deleted Health Sync journal entries so Empty Trash / cross-device deletes
 *  (both derived-ID and check-in-created random-ID entries) never resurrect
 *  once sync removes the local tombstone row. Contains zero note text or health
 *  values and is cleared in ACCOUNT_KV_KEYS on sign-out. */
const HEALTH_SYNC_DELETED_IDS_KEY = 'healthSyncDeletedIds';
const HEALTH_SYNC_DELETED_IDS_CAP = 2000;

/** Extract deletion-memory tokens (`[note.id, 'day:YYYY-MM-DD']`) for a
 *  journal row carrying Health Sync provenance. */
export function healthDeleteTokensOf(note: LocalNote): string[] {
  if (note.type !== 'journal' || !isRecord(note.trackers?.healthSync)) return [];
  const out = [note.id];
  const jd = note.trackers.journalDate;
  if (typeof jd === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(jd)) {
    out.push(`day:${jd}`);
  }
  return out;
}

async function readDeletedHealthSyncIds(): Promise<Set<string>> {
  const raw = (await db.kv.get(HEALTH_SYNC_DELETED_IDS_KEY))?.value;
  if (typeof raw !== 'string') return new Set();
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

/** Remember opaque IDs of permanently deleted Health Sync journal entries so
 *  later Health Sync passes never recreate them. Call inside a Dexie
 *  transaction that includes `db.kv`. */
export async function rememberDeletedHealthSyncIds(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const prev = [...(await readDeletedHealthSyncIds())];
  const seen = new Set(prev);
  let added = false;
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      prev.push(id);
      added = true;
    }
  }
  if (!added) return;
  const kept = prev.length > HEALTH_SYNC_DELETED_IDS_CAP ? prev.slice(prev.length - HEALTH_SYNC_DELETED_IDS_CAP) : prev;
  await db.kv.put({ key: HEALTH_SYNC_DELETED_IDS_KEY, value: JSON.stringify(kept) });
}

export type HealthSyncBatchDecision =
  | { kind: 'noop' }
  | { kind: 'update'; id: string; trackers: Record<string, unknown> }
  | { kind: 'create'; id: string; title: string; trackers: Record<string, unknown>; editedAt: string }
  | { kind: 'tombstone'; id: string; trackers: Record<string, unknown> };

export interface HealthSyncBatchResult {
  created: Array<{ day: string; id: string }>;
  updated: Array<{ id: string; trackers: Record<string, unknown>; updatedAt: string }>;
  tombstoned: Array<{ day: string; id: string }>;
  quotaStopped: boolean;
}

/** Lightweight ID-only journal index reused across chunks of one Health Sync
 *  run so multi-chunk backfills avoid rescanning every note body inside an
 *  `rw` transaction while `notesWriteCount()` stays unchanged. */
export interface HealthJournalIndex {
  writeCount: number;
  idsByDay: Map<string, string[]>;
}

/**
 * Commit one chunk of Health Sync journal changes atomically inside a single
 * Dexie `rw` transaction, reusing `writePatch` (`edit: false`) so `editedAt`
 * and version history stay untouched on existing entries, and never inflating
 * `dayLedger`, `notesCreated`, or `startAutoLocation` on newly created rows.
 * Deterministic HMAC IDs must be precomputed BEFORE calling this function.
 * Spec: docs/internal/plans/health-sync.md (section 4.3)
 */
export async function applyHealthSyncBatch(params: {
  days: readonly string[];
  derivedIds: Readonly<Record<string, string>>;
  maxLiveNotes: number;
  isPersonal: (n: LocalNote) => boolean;
  pickEntry: (candidates: readonly LocalNote[], day: string) => LocalNote | undefined;
  journalDayOf: (n: LocalNote) => string | null;
  isStillActive: () => boolean;
  journalIndex?: HealthJournalIndex;
  decide: (
    day: string,
    ctx: {
      existing: LocalNote | undefined;
      anyJournalOnDay: boolean;
      derivedIdExists: boolean;
      canCreateMore: boolean;
    },
  ) => HealthSyncBatchDecision;
}): Promise<HealthSyncBatchResult> {
  void requestPersistence();
  const created: Array<{ day: string; id: string }> = [];
  const updated: Array<{ id: string; trackers: Record<string, unknown>; updatedAt: string }> = [];
  const tombstoned: Array<{ day: string; id: string }> = [];
  let quotaStopped = false;

  // Build or refresh the lightweight ID-only journal index OUTSIDE the `rw`
  // transaction so typing saves are never blocked by a full-vault scan.
  let preparedIndex: { writeCount: number; idsByDay: Map<string, string[]> } | null = null;
  if (params.journalIndex && params.journalIndex.writeCount === notesWriteCount()) {
    preparedIndex = {
      writeCount: params.journalIndex.writeCount,
      idsByDay: params.journalIndex.idsByDay,
    };
  } else {
    const wcBefore = notesWriteCount();
    const liveScan = await db.notes.where('deleted').equals(0).toArray();
    if (!params.isStillActive()) return { created, updated, tombstoned, quotaStopped };
    if (notesWriteCount() === wcBefore) {
      const idsByDay = new Map<string, string[]>();
      for (const n of liveScan) {
        if (n.type !== 'journal') continue;
        const d = params.journalDayOf(n);
        if (!d) continue;
        let bucket = idsByDay.get(d);
        if (!bucket) { bucket = []; idsByDay.set(d, bucket); }
        bucket.push(n.id);
      }
      preparedIndex = { writeCount: wcBefore, idsByDay };
    }
  }

  let beforeTxWrites = notesWriteCount();
  let mutated = false;
  const ABORTED = Symbol('health-sync-aborted');

  try {
    await db.transaction('rw', db.notes, db.kv, async () => {
      if (!params.isStillActive()) throw ABORTED;
      beforeTxWrites = notesWriteCount();
      const idList = Object.values(params.derivedIds);
      const existingDerivedIds = await readDeletedHealthSyncIds();
      const anyOnDay = new Set<string>();
      const personalByDay = new Map<string, LocalNote[]>();
      let liveCount = 0;

      const indexLive = preparedIndex !== null && preparedIndex.writeCount === beforeTxWrites;
      if (indexLive && preparedIndex) {
        // Fast path: index-only live count + bulkGet of ONLY this chunk's journal
        // rows and derived IDs (zero non-journal note bodies read inside `rw`).
        liveCount = await db.notes.where('deleted').equals(0).count();
        const fetchSet = new Set<string>(idList);
        for (const day of params.days) {
          const ids = preparedIndex.idsByDay.get(day);
          if (ids) for (const id of ids) fetchSet.add(id);
        }
        const fetchIds = [...fetchSet];
        const fetched = fetchIds.length > 0 ? await db.notes.bulkGet(fetchIds) : [];
        const derivedSet = new Set(idList);
        for (const r of fetched) {
          if (!r) continue;
          if (derivedSet.has(r.id)) existingDerivedIds.add(r.id);
          if (r.deleted !== 0 || r.type !== 'journal') continue;
          const d = params.journalDayOf(r);
          if (!d) continue;
          anyOnDay.add(d);
          if (r.trashed === 0 && r.archived !== 1 && params.isPersonal(r)) {
            let bucket = personalByDay.get(d);
            if (!bucket) { bucket = []; personalByDay.set(d, bucket); }
            bucket.push(r);
          }
        }
      } else {
        // Fallback when an external write landed between the read-only scan and
        // the write lock: full atomic scan inside `rw`.
        const allLive = await db.notes.where('deleted').equals(0).toArray();
        const derivedRows = idList.length > 0 ? await db.notes.bulkGet(idList) : [];
        for (const r of derivedRows) if (r) existingDerivedIds.add(r.id);
        liveCount = allLive.length;
        const rebuiltIdsByDay = new Map<string, string[]>();
        for (const n of allLive) {
          if (n.type !== 'journal') continue;
          const d = params.journalDayOf(n);
          if (!d) continue;
          anyOnDay.add(d);
          let idBucket = rebuiltIdsByDay.get(d);
          if (!idBucket) { idBucket = []; rebuiltIdsByDay.set(d, idBucket); }
          idBucket.push(n.id);
          if (n.trashed === 0 && n.archived !== 1 && params.isPersonal(n)) {
            let bucket = personalByDay.get(d);
            if (!bucket) { bucket = []; personalByDay.set(d, bucket); }
            bucket.push(n);
          }
        }
        preparedIndex = { writeCount: beforeTxWrites, idsByDay: rebuiltIdsByDay };
      }

      const now = new Date().toISOString();
      const ledger: LedgerSlot = {};
      const tombstonedIds: string[] = [];

      for (const day of params.days) {
        if (!params.isStillActive()) throw ABORTED;
        const candidates = personalByDay.get(day) ?? [];
        const existing = candidates.length > 0 ? params.pickEntry(candidates, day) : undefined;
        const derivedId = params.derivedIds[day];
        const derivedIdExists = (derivedId ? existingDerivedIds.has(derivedId) : false) || existingDerivedIds.has(`day:${day}`);
        const canCreateMore = liveCount < params.maxLiveNotes;

        const decision = params.decide(day, {
          existing,
          anyJournalOnDay: anyOnDay.has(day),
          derivedIdExists,
          canCreateMore,
        });

        if (decision.kind === 'noop') continue;

        if (decision.kind === 'create') {
          if (liveCount >= params.maxLiveNotes) {
            quotaStopped = true;
            continue;
          }
          if (existingDerivedIds.has(decision.id) || existingDerivedIds.has(`day:${day}`)) continue;
          const note: LocalNote = {
            id: decision.id,
            title: decision.title,
            body: '',
            tags: [],
            createdAt: now,
            updatedAt: now,
            editedAt: decision.editedAt,
            dirty: 1,
            deleted: 0,
            trashed: 0,
            starred: 0,
            locked: 0,
            pinProtected: 0,
            type: 'journal',
            folderId: null,
            trackers: decision.trackers,
          };
          await db.notes.add(note);
          existingDerivedIds.add(note.id);
          anyOnDay.add(day);
          if (preparedIndex) {
            let idBucket = preparedIndex.idsByDay.get(day);
            if (!idBucket) { idBucket = []; preparedIndex.idsByDay.set(day, idBucket); }
            idBucket.push(note.id);
          }
          liveCount += 1;
          mutated = true;
          created.push({ day, id: note.id });
          continue;
        }

        if (decision.kind === 'update' && existing && existing.id === decision.id) {
          let writtenStamp = existing.updatedAt;
          const ok = await writePatch(
            existing,
            { trackers: decision.trackers },
            undefined,
            { edit: false, onWrite: (s) => { writtenStamp = s.updatedAt; } },
            ledger,
          );
          if (ok) {
            mutated = true;
            updated.push({ id: existing.id, trackers: decision.trackers, updatedAt: writtenStamp });
          }
          continue;
        }

        if (decision.kind === 'tombstone' && existing && existing.id === decision.id) {
          await db.notes.update(existing.id, {
            deleted: 1,
            trashed: 1,
            dirty: 1,
            trackers: decision.trackers,
            updatedAt: nextStamp(existing.updatedAt),
            editedAt: existing.editedAt ?? existing.updatedAt,
          });
          liveCount = Math.max(0, liveCount - 1);
          mutated = true;
          tombstonedIds.push(existing.id);
          if (preparedIndex) {
            const idBucket = preparedIndex.idsByDay.get(day);
            if (idBucket) {
              const next = idBucket.filter((id) => id !== existing.id);
              if (next.length > 0) preparedIndex.idsByDay.set(day, next);
              else preparedIndex.idsByDay.delete(day);
            }
          }
          tombstoned.push({ day, id: existing.id });
        }
      }

      if (tombstonedIds.length > 0) {
        await rememberDeletedHealthSyncIds(tombstonedIds);
      }
    });
  } catch (err) {
    if (err === ABORTED) {
      if (params.journalIndex) params.journalIndex.writeCount = -1;
      return { created: [], updated: [], tombstoned: [], quotaStopped: false };
    }
    throw err;
  }

  if (params.journalIndex) {
    const afterTxWrites = notesWriteCount();
    const expectedWrites = mutated ? beforeTxWrites + 1 : beforeTxWrites;
    if (preparedIndex && afterTxWrites === expectedWrites) {
      params.journalIndex.writeCount = afterTxWrites;
      params.journalIndex.idsByDay = preparedIndex.idsByDay;
    } else {
      params.journalIndex.writeCount = -1;
    }
  }

  return { created, updated, tombstoned, quotaStopped };
}

/** Restore a split and remove its child in one transaction, only while both
 * still match the split. Tested in tests/splitUndo.test.ts. */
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
type LedgerSlot = { write?: LedgerWrite };

/** The write behind updateNote and updateNoteFrom, inside their transaction. */
async function writePatch(current: LocalNote, patch: NotePatch, updatedAt: string | undefined, opts: UpdateOpts | undefined, ledger: LedgerSlot): Promise<boolean> {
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
  // Spec: docs/internal/plans/payload-row-binding.md (section 2)
  const stamp = updatedAt === undefined ? nextStamp(current.updatedAt) : notBefore(updatedAt, current.updatedAt);
  const edited = updatedAt === undefined && opts?.edit !== false && changesContent(current, patch);
  const editedAt = edited ? (opts?.editedAt ?? stamp) : (current.editedAt ?? current.updatedAt);
  await db.notes.update(current.id, { ...patch, updatedAt: stamp, editedAt, dirty: 1 });
  opts?.onWrite?.({ updatedAt: stamp, editedAt });
  // The day ledger counts writing: a changed title, body or tag set, by the
  // person. A tracker, folder or type change alone is not writing (a pill tap
  // is not), and neither is the app's bookkeeping (an explicit stamp or
  // `edit: false`). Spec: docs/internal/specs/wellness-statistics.md (section 20)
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
 * Move a note to the trash. Does NOT delete it on the server - the note
 * is just flagged `trashed=1` and the flag is synced across devices.
 */
export async function trashNote(id: string): Promise<void> {
  await touchNote(id, { trashed: 1 });
}

/**
 * Move a draft the person left empty to the trash, deciding "empty" on the
 * row inside the write's own transaction. A transaction queues behind every
 * one requested before it, so a save the open editor started (its flush on
 * New or Close) lands first and is seen here; a separate read ahead of the
 * write could run before that save and trash a draft whose typing then lands
 * in the trashed row. A row already trashed or tombstoned is left alone, so
 * a second pass is a no-op. Returns true when the row was trashed. Tested in
 * tests/draftDiscard.test.ts.
 */
export async function trashIfEmpty(id: string, isEmpty: (n: LocalNote) => boolean): Promise<boolean> {
  return db.transaction('rw', db.notes, async () => {
    const current = await db.notes.get(id);
    if (!current || current.trashed === 1 || current.deleted === 1 || !isEmpty(current)) return false;
    await db.notes.update(id, {
      trashed: 1,
      updatedAt: nextStamp(current.updatedAt),
      editedAt: current.editedAt ?? current.updatedAt,
      dirty: 1,
    });
    return true;
  });
}

/** Restore a trashed note. */
export async function restoreNote(id: string): Promise<void> {
  await touchNote(id, { trashed: 0 });
}

/**
 * Permanently delete a single note from the trash. Sets the `deleted=1`
 * tombstone so the next sync removes it from the server and then purges it
 * locally. A tombstone is final on every device, so the row is re-read inside
 * the write: one that is not in the trash (a pull restored it since the
 * caller looked) or is already a tombstone is left alone. Returns the row
 * this call tombstoned, the only body the blob GC may take, or null when it
 * wrote nothing.
 */
export async function permanentlyDelete(id: string): Promise<{ id: string; body: string } | null> {
  const deleted = await db.transaction('rw', db.notes, db.kv, async () => {
    const current = await db.notes.get(id);
    if (!current || current.trashed !== 1 || current.deleted === 1) return null;
    const tokens = healthDeleteTokensOf(current);
    if (tokens.length > 0) {
      await rememberDeletedHealthSyncIds(tokens);
    }
    if ((isDemoMode() || isLocalTruthOnly()) && current.syncedNonce == null) {
      await db.notes.delete(id);
    } else {
      await db.notes.update(id, { deleted: 1, updatedAt: nextStamp(current.updatedAt), dirty: 1 });
    }
    return { id, body: current.body };
  });
  // Drop the parsed-doc cache row (#150) - stale rows are harmless (exact
  // body match) but a big note's row is ~3x its body in disk.
  if (deleted) await db.editorDocCache.delete(id).catch(() => { /* best-effort */ });
  return deleted;
}

/** Hard-delete every trashed note. Used by the "Empty trash" button.
 *  One Dexie transaction reads the trash and writes the tombstones, so a
 *  force-close mid-way can't leave the trash half-emptied (#91) and no write
 *  can land between the read and the tombstones: a note a pull restored is
 *  not in the set. Returns the rows it tombstoned, the only ones the blob GC
 *  may take. */
export async function emptyTrash(): Promise<Array<{ id: string; body: string }>> {
  const emptied = await db.transaction('rw', db.notes, db.kv, async () => {
    const trashed = await db.notes
      .where('trashed')
      .equals(1)
      .and((n) => n.deleted === 0)
      .toArray();
    const localTruth = isDemoMode() || isLocalTruthOnly();
    const healthTokens: string[] = [];
    for (const n of trashed) {
      healthTokens.push(...healthDeleteTokensOf(n));
      if (localTruth && n.syncedNonce == null) {
        await db.notes.delete(n.id);
      } else {
        await db.notes.update(n.id, { deleted: 1, updatedAt: nextStamp(n.updatedAt), dirty: 1 });
      }
    }
    if (healthTokens.length > 0) await rememberDeletedHealthSyncIds(healthTokens);
    return trashed.map((n) => ({ id: n.id, body: n.body }));
  });
  // Same parsed-doc cache cleanup as permanentlyDelete (#150); outside the
  // transaction on purpose - cache rows are disposable, note tombstones are not.
  await db.editorDocCache.bulkDelete(emptied.map((n) => n.id)).catch(() => { /* best-effort */ });
  return emptied;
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
 * Spec: docs/internal/specs/calendar-pillar-spec.md (step 6)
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
 * Pro: move several notes into a folder in one transaction. Used by
 * folder deletion (reparent contents), the Move dialog and a drop on a
 * sidebar folder. A note already in the folder is skipped, as `bulkAddTag`
 * skips a note that has the tag, so a move to where a note is writes and
 * syncs nothing. Returns the number of notes modified.
 */
export async function bulkMoveToFolder(ids: string[], folderId: string | null): Promise<number> {
  if (ids.length === 0) return 0;
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      if ((note.folderId ?? null) === folderId) continue;
      await db.notes.update(id, { folderId, updatedAt: nextStamp(note.updatedAt), editedAt: note.editedAt ?? note.updatedAt, dirty: 1 });
      count++;
    }
  });
  return count;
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
 * Spec: docs/contrib/sync-protocol.md (section 3, replaced copies)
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

/**
 * Bulk variants for the multi-select toolbar. Each runs inside a single
 * Dexie transaction so the UI sees one consistent post-state (and sync
 * pushes one batch of dirty rows rather than N sequential updates).
 */
export async function bulkTrash(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      // A read-only note stays out of the trash. The callers filter first,
      // because only they can say how many items were skipped, but the
      // check belongs to the write rather than to one route into it.
      if (note.locked === 1) continue;
      await db.notes.update(id, { trashed: 1, updatedAt: nextStamp(note.updatedAt), editedAt: note.editedAt ?? note.updatedAt, dirty: 1 });
      count++;
    }
  });
  return count;
}

export async function bulkRestore(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      await db.notes.update(id, { trashed: 0, updatedAt: nextStamp(note.updatedAt), editedAt: note.editedAt ?? note.updatedAt, dirty: 1 });
      count++;
    }
  });
  return count;
}

/** permanentlyDelete for a selection, in one transaction, with the same
 *  re-read: rows not in the trash are left alone. Returns the rows it
 *  tombstoned, the only ones the blob GC may take. */
export async function bulkPermanentlyDelete(ids: string[]): Promise<Array<{ id: string; body: string }>> {
  if (ids.length === 0) return [];
  const deleted = await db.transaction('rw', db.notes, db.kv, async () => {
    const out: Array<{ id: string; body: string }> = [];
    const healthTokens: string[] = [];
    const localTruth = isDemoMode() || isLocalTruthOnly();
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note || note.trashed !== 1 || note.deleted === 1) continue;
      healthTokens.push(...healthDeleteTokensOf(note));
      if (localTruth && note.syncedNonce == null) {
        await db.notes.delete(id);
      } else {
        await db.notes.update(id, { deleted: 1, updatedAt: nextStamp(note.updatedAt), dirty: 1 });
      }
      out.push({ id, body: note.body });
    }
    if (healthTokens.length > 0) await rememberDeletedHealthSyncIds(healthTokens);
    return out;
  });
  await db.editorDocCache.bulkDelete(deleted.map((n) => n.id)).catch(() => { /* best-effort */ });
  return deleted;
}

/**
 * Set the read-only flag on every id. The caller decides the target: the
 * menus turn a selection off only when every item in it is already on,
 * which is the same rule the pin toggle follows.
 */
export async function bulkSetLocked(ids: string[], locked: boolean): Promise<number> {
  if (ids.length === 0) return 0;
  const value: 0 | 1 = locked ? 1 : 0;
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      await db.notes.update(id, { locked: value, updatedAt: nextStamp(note.updatedAt), editedAt: note.editedAt ?? note.updatedAt, dirty: 1 });
      count++;
    }
  });
  return count;
}

/**
 * Set the PIN-protect flag on every id. Both directions are gated before
 * this runs: turning protection on needs a PIN to exist, and taking it
 * off needs the PIN entered, the same bar a single note asks for.
 */
export async function bulkSetPinProtected(ids: string[], pinProtected: boolean): Promise<number> {
  if (ids.length === 0) return 0;
  const value: 0 | 1 = pinProtected ? 1 : 0;
  const written: string[] = [];
  await db.transaction('rw', db.notes, db.replacedCopies, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      await db.notes.update(id, { pinProtected: value, updatedAt: nextStamp(note.updatedAt), editedAt: note.editedAt ?? note.updatedAt, dirty: 1 });
      written.push(id);
    }
    if (value === 1) await markCopiesPinProtected(written);
  });
  return written.length;
}

/** Duplicate every id through the single-note path, so a copy made from a
 *  selection is the same copy the per-note action makes. */
export async function bulkDuplicate(ids: string[]): Promise<number> {
  let count = 0;
  for (const id of ids) {
    if (await duplicateNote(id)) count++;
  }
  return count;
}

/**
 * Set starred on every id. If any id in the set is currently unstarred
 * we star them all; only when every id is already starred do we unstar.
 * Caller decides the target value - this just applies it.
 */
export async function bulkSetStarred(ids: string[], starred: boolean): Promise<number> {
  return bulkSetFlag(ids, 'starred', starred);
}

/** Archive or unarchive several notes in one transaction. The pins stay. */
export async function bulkSetArchived(ids: string[], archived: boolean): Promise<number> {
  return bulkSetFlag(ids, 'archived', archived);
}

async function bulkSetFlag(ids: string[], field: 'starred' | 'archived', on: boolean): Promise<number> {
  if (ids.length === 0) return 0;
  const value: 0 | 1 = on ? 1 : 0;
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      const patch: Partial<LocalNote> = field === 'starred' ? { starred: value } : { archived: value, archivedUnknown: undefined };
      await db.notes.update(id, { ...patch, updatedAt: nextStamp(note.updatedAt), editedAt: note.editedAt ?? note.updatedAt, dirty: 1 });
      count++;
    }
  });
  return count;
}

/**
 * Rewrite the body of each note in `ids`, in ONE transaction, from the row as
 * it stands inside it: `rewrite` returns the new body, or null to leave the
 * row alone. A body a pull stored after the caller looked is the one
 * rewritten, never overwritten with a rewrite of the body before it (#497).
 *
 * The rename pass (`useNoteEditing.handleTitleBlur`) is the caller: pointing
 * note-links at a renamed note can touch many notes at once, and a separate
 * `updateNote` per note is a separate transaction per note. Same shape and
 * same reasoning as the bulk helpers above. Returns the bodies written.
 * Nobody edited these notes, so their "last edited" date stays.
 */
export async function bulkRewriteBody(
  ids: string[],
  rewrite: (current: LocalNote) => string | null,
): Promise<Array<{ id: string; body: string }>> {
  if (ids.length === 0) return [];
  void requestPersistence();
  return db.transaction('rw', db.notes, async () => {
    const written: Array<{ id: string; body: string }> = [];
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      const body = rewrite(note);
      if (body === null || body === note.body) continue;
      await db.notes.update(id, {
        body,
        updatedAt: nextStamp(note.updatedAt),
        editedAt: note.editedAt ?? note.updatedAt,
        dirty: 1,
      });
      written.push({ id, body });
    }
    return written;
  });
}

/**
 * Add a tag to every note in `ids` (idempotent - skips notes that
 * already have the tag). Returns the number of notes actually modified.
 */
export async function bulkAddTag(ids: string[], tag: string): Promise<number> {
  if (ids.length === 0 || !tag) return 0;
  const lower = tag.toLowerCase();
  let count = 0;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      if (note.tags.some((t) => t.toLowerCase() === lower)) continue;
      await db.notes.update(id, {
        tags: [...note.tags, tag],
        updatedAt: nextStamp(note.updatedAt),
        editedAt: note.editedAt ?? note.updatedAt,
        dirty: 1,
      });
      count++;
    }
  });
  return count;
}

/**
 * Remove a tag from every note in `ids` (header tags case-insensitively, plus
 * inline `#tag` markers on unlocked, editable markdown notes - stripping only
 * `#` so prose keeps the word). Read-only notes (`locked === 1`) and notes
 * behind a closed PIN gate (`isLocked`) keep their body untouched.
 */
export async function bulkRemoveTag(
  ids: string[],
  tag: string,
  isLocked: (note: LocalNote) => boolean = (n) => n.pinProtected === 1,
): Promise<{ count: number; bodyChanged: boolean }> {
  if (ids.length === 0 || !tag) return { count: 0, bodyChanged: false };
  const lower = tag.toLowerCase();
  let count = 0;
  let anyBodyChanged = false;
  await db.transaction('rw', db.notes, async () => {
    for (const id of ids) {
      const note = await db.notes.get(id);
      if (!note) continue;
      const hasHeader = note.tags.some((t) => t.toLowerCase() === lower);
      const lockedPin = isLocked(note);
      // Read-only notes, PIN-locked notes, and non-markdown items keep their body untouched.
      const canStripInline =
        !lockedPin &&
        note.locked !== 1 &&
        MARKDOWN_NOTE_TYPES.includes(note.type ?? 'note') &&
        note.body.includes('#');
      const inlineMatches = canStripInline
        ? extractInlineTags(note.body).filter((t) => t.toLowerCase() === lower)
        : [];
      if (!hasHeader && inlineMatches.length === 0) continue;

      let nextBody = note.body;
      let bodyChanged = false;
      for (const inlineTag of inlineMatches) {
        const res = stripInlineTagInBody(nextBody, inlineTag);
        if (res.changed) {
          nextBody = res.body;
          bodyChanged = true;
        }
      }

      if (!hasHeader && !bodyChanged) continue;

      const patch: Partial<LocalNote> = {
        updatedAt: nextStamp(note.updatedAt),
        editedAt: note.editedAt ?? note.updatedAt,
        dirty: 1,
      };
      if (hasHeader) patch.tags = note.tags.filter((t) => t.toLowerCase() !== lower);
      if (bodyChanged) {
        patch.body = nextBody;
        anyBodyChanged = true;
      }

      await db.notes.update(id, patch);
      count++;
    }
  });
  return { count, bodyChanged: anyBodyChanged };
}

/**
 * Rename a tag across every note that carries it. If the target slug
 * is already present on a note, the rename degenerates into a remove
 * for that note (we don't want duplicate slugs in a single note's
 * `tags` array - set semantics). If the target slug ALREADY EXISTS as
 * a separate tag in the user's vault, this acts as a merge: all notes
 * previously tagged `oldTag` end up tagged `newTag` instead.
 *
 * Each touched note's `updatedAt` bumps and `dirty` gets set so the
 * next sync pushes the change to the server like any other edit.
 *
 * `inScope` limits this and the two tag writes below to the open space;
 * without it every note is read. Spec: docs/internal/specs/spaces.md (section 8)
 *
 * Returns the number of notes modified.
 */
export async function renameTagEverywhere(
  oldTag: string,
  newTag: string,
  inScope?: (note: LocalNote) => boolean,
  isLocked: (note: LocalNote) => boolean = (n) => n.pinProtected === 1,
): Promise<number> {
  let modifiedCount = 0;
  // Full table scan + filter in JS: `tags` isn't a multi-entry index
  // on the Dexie store, and we'd rather not bump the schema version
  // just for this. Hundreds of notes is instant in practice.
  await db.transaction('rw', db.notes, async () => {
    const all = await db.notes.toArray();
    for (const note of all) {
      if (inScope && !inScope(note)) continue;
      const hasHeader = note.tags.includes(oldTag);
      const lockedPin = isLocked(note);
      const hasInline = noteHasInlineTag(note, oldTag, lockedPin);
      if (!hasHeader && !hasInline) continue;

      let nextBody = note.body;
      let bodyChanged = false;
      let demotedToHeader = false;
      // Read-only notes keep their body untouched.
      if (hasInline && note.locked !== 1) {
        const res = renameInlineTagInBody(note.body, oldTag, newTag);
        nextBody = res.body;
        bodyChanged = res.changed;
        demotedToHeader = res.demotedToHeader;
      }

      if (!hasHeader && !bodyChanged) continue;

      const nextTags: string[] = [];
      for (const t of note.tags) {
        if (t === oldTag) {
          // Collapse into the target slug, avoiding duplicates.
          if (!nextTags.includes(newTag)) nextTags.push(newTag);
        } else if (!nextTags.includes(t)) {
          nextTags.push(t);
        }
      }
      if (demotedToHeader && !nextTags.includes(newTag)) {
        nextTags.push(newTag);
      }

      const patch: Partial<LocalNote> = {
        updatedAt: nextStamp(note.updatedAt),
        editedAt: note.editedAt ?? note.updatedAt,
        dirty: 1,
      };
      if (hasHeader || demotedToHeader) patch.tags = nextTags;
      if (bodyChanged) patch.body = nextBody;

      await db.notes.update(note.id, patch);
      modifiedCount++;
    }
  });
  return modifiedCount;
}

/**
 * Trash every active (non-trashed, non-deleted) note that carries the
 * given tag (note-level or inline on unlocked notes). Used by the "Delete
 * tag and notes" action in the tag menu.
 * A read-only note keeps the tag and stays where it is.
 * Returns the number of notes sent to trash.
 */
export async function trashNotesWithTag(
  tag: string,
  inScope?: (note: LocalNote) => boolean,
  isLocked: (note: LocalNote) => boolean = (n) => n.pinProtected === 1,
): Promise<number> {
  let trashedCount = 0;
  await db.transaction('rw', db.notes, async () => {
    const all = await db.notes.toArray();
    for (const note of all) {
      if (note.deleted === 1 || note.trashed === 1) continue;
      if (note.locked === 1) continue;
      if (inScope && !inScope(note)) continue;
      if (!noteHasTag(note, tag, isLocked(note))) continue;
      await db.notes.update(note.id, {
        trashed: 1,
        updatedAt: nextStamp(note.updatedAt),
        editedAt: note.editedAt ?? note.updatedAt,
        dirty: 1,
      });
      trashedCount++;
    }
  });
  return trashedCount;
}

/**
 * Strip a tag from every note that carries it (header tags and inline `#tag`
 * markers on unlocked, editable notes - stripping only `#` so prose keeps the
 * word). Does NOT trash or delete the notes themselves.
 * Returns the number of notes modified.
 */
export async function deleteTagEverywhere(
  tag: string,
  inScope?: (note: LocalNote) => boolean,
  isLocked: (note: LocalNote) => boolean = (n) => n.pinProtected === 1,
): Promise<number> {
  let modifiedCount = 0;
  await db.transaction('rw', db.notes, async () => {
    const all = await db.notes.toArray();
    for (const note of all) {
      if (inScope && !inScope(note)) continue;
      const hasHeader = note.tags.includes(tag);
      const lockedPin = isLocked(note);
      const hasInline = noteHasInlineTag(note, tag, lockedPin);
      if (!hasHeader && !hasInline) continue;

      let nextBody = note.body;
      let bodyChanged = false;
      if (hasInline && note.locked !== 1) {
        const res = stripInlineTagInBody(note.body, tag);
        nextBody = res.body;
        bodyChanged = res.changed;
      }

      if (!hasHeader && !bodyChanged) continue;

      const patch: Partial<LocalNote> = {
        updatedAt: nextStamp(note.updatedAt),
        editedAt: note.editedAt ?? note.updatedAt,
        dirty: 1,
      };
      if (hasHeader) patch.tags = note.tags.filter((t) => t !== tag);
      if (bodyChanged) patch.body = nextBody;

      await db.notes.update(note.id, patch);
      modifiedCount++;
    }
  });
  return modifiedCount;
}

/** The `db.kv` records of one account that each wipe deletes, by the module
 *  that writes them. The owner mirror, the phrase wrap key and the sweep stamp
 *  belong to the install and stay. tests/signOutLeftovers.test.ts holds each
 *  name to its module's constant. */
const ACCOUNT_KV_KEYS = [
  'trashSeenAt', // trashPurge.ts
  'imageSizesByUuid', // imageStore.ts
  'pullRetryIds', // sync.ts
  'unsyncedDeletes', // unsyncedDeletes.ts
  'pullCursorEpoch', // sync.ts
  'reencryptPassDone', // reencryptPass.ts
  'reencryptFilesDone', // reencryptPass.ts
  'atRestResealedEpoch', // localSweep.ts
  HEALTH_SYNC_DELETED_IDS_KEY, // notesRepo.ts
  LOCAL_ONLY_OWNER_KEY, // localOnly.ts
  NEVER_SYNCED_OWNER_KEY, // localOnly.ts
  BRIDGE_SETTINGS_KEY, // bridge/bridgeStore.ts
  BRIDGE_LOG_KEY, // bridge/bridgeStore.ts
  BRIDGE_REVS_KEY, // bridge/bridgeStore.ts
];

/**
 * Abort the large uploads this device began and did not finish, for a
 * sign-out that is about to forget their resume rows (`clearLocalDatabase`
 * clears `db.multipartUploads`): a storage with no lifecycle rule keeps the
 * parts of an upload nobody aborts, and no listing of the app names them
 * again. Run while the account's storage is still known, before the sign-out
 * forgets it. Best effort: it never throws, never waits past `ms`, and makes
 * no request when no upload is open. The rows stay for the wipe.
 * Spec: docs/internal/plans/r2-migration-spec.md (section 8.3)
 */
export async function abortOpenUploads(supabase: SupabaseClient, pubkey: string, ms: number): Promise<void> {
  if (isDemoMode()) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = (async () => {
    const rows = await db.multipartUploads.toArray();
    if (rows.length === 0) return;
    const mp = (await import('./blobStore')).blobBackend(supabase, pubkey).multipart;
    if (!mp) return;
    await Promise.allSettled(rows.map(async (r) => mp.abort(r.uuid, r.uploadId)));
  })().catch(() => {});
  await Promise.race([work, new Promise<void>((done) => { timer = setTimeout(done, ms); })]);
  clearTimeout(timer);
}

/**
 * Wipe the notes table plus the decrypted blob caches that ride
 * alongside it. Used on sign-out and on pubkey-mismatch sign-in.
 *
 * Clears each table in place rather than calling db.delete() so the
 * Dexie instance stays usable - no reopen, no reload required. The
 * schema and version pointer survive.
 *
 * Cache tables (imageCache, attachmentCache, *Dedup) are wiped
 * because they carry the prior session's blobs and content hashes.
 * The blob bytes seal at rest, and rows written before the seal stay
 * plaintext until the sweep converts them, but either way they are
 * the prior account's data: leaving them also lets
 * processPendingUploads on the next sign-in re-encrypt cached blobs
 * under the new user's key (cross-account leak).
 */
export async function clearLocalDatabase(opts?: { keepUnsyncedNotes?: boolean; chosen?: boolean }): Promise<void> {
  // From here the copy stops holding what the last pull brought, so a restore
  // of our own backup waits for the next one (pullState.ts).
  resetPulledClean();
  // The identity binding record goes with every wipe, a forced one too: one
  // that outlives its account would skip the server question at the next
  // sign-in. Rebuilding it costs one request.
  // Spec: docs/internal/plans/phrase-change.md (4.6)
  await db.kv.delete(IDENTITY_BINDING_KEY);
  // The key ring this device kept goes with it: the next sign-in takes it
  // from the server again. Spec: docs/internal/plans/phrase-change.md (6.1)
  await db.kv.delete(KEY_RING_CACHE_KEY);
  if (opts?.keepUnsyncedNotes) {
    // Forced sign-outs (device revoked, session expired) preserve rows
    // the server has not confirmed (either dirty value, pending
    // tombstones included): they exist nowhere else, so clearing them is
    // permanent data loss the user never chose. A same-pubkey
    // re-sign-in keeps them (the pubkey-owner check skips the mismatch
    // wipe) and the next sync pushes them; a different user signing in
    // still wipes them via the owner-mismatch path in auth.tsx.
    // Keys-only deletion, deliberately: this wipe runs AFTER sign-out
    // zeroes the local data key, and streaming row VALUES through the
    // seal middleware would throw on any sealed row. Index reads,
    // primaryKeys() and bulkDelete never touch values. Both dirty
    // values are unsynced data (2 = sealed, invisible to old bundles).
    // Spec: docs/internal/specs/local-at-rest.md (3.3, the key-free wipe)
    // So are the notes the mass delete guard holds: the server deleted
    // them and the question waits (massDelete.ts), and the notes whose
    // server row this device could not open: this copy may be the only
    // good one left (unopenedRows.ts, beta #203). Their list stays too.
    const allNoteIds = await db.notes.toCollection().primaryKeys();
    // And the notes whose last typing waits in the flush stash: their rows
    // are clean, and the replay at the next sign-in needs them.
    const { stashedNoteIds } = await import('./flushStash');
    const keepNotes = new Set([
      ...(await db.notes.where('dirty').anyOf(1, 2).primaryKeys()),
      ...storedHoldIds(),
      ...(await unopenedRowIds()),
      ...stashedNoteIds(),
    ]);
    // Own storage step 3 (docs/contrib/own-storage.md section 8; Matt,
    // 2026-11-28): a device whose last pass ran with the account's notes in
    // its own storage keeps EVERY note through a forced sign-out. A clean
    // row here may be the only readable copy of its version: the row our
    // server holds only names an object, and the storage's copy may be gone
    // or out of reach (a move back this device did not see). A forced
    // sign-out has no session to write such a version back with first, as
    // the chosen one does (signOutUpload.ts). The mark of that mode stays
    // with the notes (below), so the first pass after the next sign-in of
    // the same person finds the rows only this device can heal and writes
    // them back (sync.ts, the straggler scan), or pushes them as it does
    // any note; another person's sign-in still wipes all of it. The read is
    // of db.kv, which needs no key, like the lists above.
    // A sign-out the person chose (finished at the next start) already wrote such versions back: it keeps only unsent rows.
    const keepAll = !opts?.chosen ? (await readLastNotesSyncMode().catch(() => null)) === 'storage' : false;
    if (!keepAll) await db.notes.bulkDelete(allNoteIds.filter((id) => !keepNotes.has(id)));
    // Blobs that never reached the server (pendingUpload=1, or 2 when the
    // server refused them for good) are the same class of data: the cache
    // is their only copy. Keep the dedup record AND its cached bytes
    // together - processPendingUploads needs both to finish the upload
    // after the same user signs back in (a dedup row without bytes is
    // deleted as an orphan on init, losing the blob). Everything the
    // server already has is wiped as usual. The dedup tables are never
    // sealed, so value filters are safe THERE; the cache tables are
    // deleted by key for the same reason as the notes above.
    const onlyCopy = (r: { pendingUpload?: number }) => r.pendingUpload === 1 || r.pendingUpload === 2;
    const pendingImg = await db.imageDedup.filter(onlyCopy).toArray();
    const keepImg = new Set(pendingImg.map((r) => r.uuid));
    const imgIds = await db.imageCache.toCollection().primaryKeys();
    await db.imageCache.bulkDelete(imgIds.filter((id) => !keepImg.has(id)));
    await db.imageDedup.filter((r) => !onlyCopy(r)).delete();
    const pendingAtt = await db.attachmentDedup.filter(onlyCopy).toArray();
    const keepAtt = new Set(pendingAtt.map((r) => r.uuid));
    const attIds = await db.attachmentCache.toCollection().primaryKeys();
    await db.attachmentCache.bulkDelete(attIds.filter((id) => !keepAtt.has(id)));
    await db.attachmentDedup.filter((r) => !onlyCopy(r)).delete();
    // The parsed-doc cache holds note bodies (sealed at rest like the
    // notes) and is rebuildable derived data - clear it on every
    // sign-out, kept dirty rows included (they re-cache on next open).
    await db.editorDocCache.clear();
    // Every queue entry is deferred-deletion metadata for a blob already
    // gone from the note body. One that was still waiting to upload keeps
    // its bytes and dedup row through the rule above, so once its queue
    // row is cleared here it uploads after the next sign-in, and if
    // nothing references it by then the orphan reconcile reclaims it with
    // its local rows. Cleared unconditionally like the wipe below.
    await db.blobGC.clear();
    await db.multipartUploads.clear();
    // Favicons are derived, never unsynced user data, so a forced sign-out
    // clears them like any other sign-out.
    await clearFaviconCache();
    await db.kv.bulkDelete(ACCOUNT_KV_KEYS);
    // Step 3: versions that wait on the person's storage are rows our server
    // holds, not unsynced notes, so a forced sign-out takes them too.
    await clearWaiting();
    await clearHistoryBlobRefs();
    await clearVersionListState();
    // Kept with the notes it marks (above): the next sign-in's pass reads it.
    if (!keepAll) await clearLastNotesSyncMode();
    await clearCleanupState();
    // A restore's record goes with every wipe, this one too: its mark then vouches for nothing here (ownStorageRestoreState.ts).
    await clearRestoreRecord();
    return;
  }
  await db.notes.clear();
  await db.kv.delete(UNOPENED_ROWS_KEY);
  await clearWaiting();
  await clearHistoryBlobRefs();
  await clearVersionListState();
  await clearLastNotesSyncMode();
  await clearCleanupState();
  await clearRestoreRecord();
  await db.imageCache.clear();
  await db.imageDedup.clear();
  await db.attachmentCache.clear();
  await db.attachmentDedup.clear();
  await db.blobGC.clear();
  await db.multipartUploads.clear();
  await db.editorDocCache.clear();
  // The day ledger is this account's writing history on this device. A forced
  // sign-out keeps it with the unsynced notes, for the same returning owner.
  await db.dayLedger.clear();
  // History versions still waiting are this account's; a forced sign-out
  // keeps them with the unsynced notes, for the same returning owner.
  await db.versionQueue.clear();
  // The text sync pulls replaced (replacedCopies.ts) is this account's too, and
  // a forced sign-out keeps it the same way: it may be the only copy left.
  await db.replacedCopies.clear();
  // Quick notes the Ninja box kept while the app was locked, and the key it
  // sealed them to. A forced sign-out keeps both, like the unsynced notes;
  // the rows name their account, so another one never adds them.
  // Spec: docs/internal/specs/quick-note-694.md (section 5.2 step 8)
  await db.quickNotes.clear();
  await db.kv.delete(QUICK_NOTE_INBOX_KEY);
  // Which extension inbox rows this device already applied (`loginedit`).
  // The rows name their account, but nothing of a signed-out account stays.
  // Spec: docs/contrib/passkeys.md (section 6, Adoption)
  await db.appliedInbox.clear();
  // Account kv mirrors (including localOnlyOwner) go after the data tables so
  // an interrupted local-only sign-out still sees the mirror on the next boot.
  await db.kv.bulkDelete(ACCOUNT_KV_KEYS);
  // The favicon cache is a separate IndexedDB, so it is not covered by any
  // db.*.clear() above. It holds a per-domain record derived from the user's
  // links, so it must go on sign-out too. See clearFaviconCache.
  await clearFaviconCache();
}

/**
 * A chosen sign-out destroys every picture and file the server does not hold
 * (the full wipe above takes the blob caches). The notes that point at them
 * have synced, so without this they come back on the next sign-in as entries
 * that can never open. Run before the sign-out's final flush: it removes each
 * such reference, and tombstones a Files entry left with no media at all, so
 * the flush carries the removal to the server. Returns the rows it wrote.
 */
export async function dropReferencesToBlobsOnlyHere(): Promise<number> {
  const onlyHere = (r: { pendingUpload?: number }) => r.pendingUpload === 1 || r.pendingUpload === 2;
  const lost = new Set([
    ...(await db.imageDedup.filter(onlyHere).toArray()).map((r) => r.uuid),
    ...(await db.attachmentDedup.filter(onlyHere).toArray()).map((r) => r.uuid),
  ]);
  if (lost.size === 0) return 0;
  return db.transaction('rw', db.notes, async () => {
    const rows = await db.notes.where('deleted').equals(0).toArray();
    let written = 0;
    for (const n of rows) {
      const body = stripMediaReferencesTo(n.body, lost);
      if (body === n.body) continue;
      const updatedAt = nextStamp(n.updatedAt);
      // A read-only note is edited too: the content it points at is gone
      // whatever the switch says. The person did not make that edit, so the
      // "last edited" date stays.
      if (n.type === 'file' && !hasMedia(body)) {
        await db.notes.update(n.id, { deleted: 1, updatedAt, dirty: 1 });
      } else {
        await db.notes.update(n.id, { body, updatedAt, editedAt: n.editedAt ?? n.updatedAt, dirty: 1 });
      }
      written++;
    }
    return written;
  });
}

/** Count of local rows with unsynced changes (either dirty value),
 * pending tombstones included. Sign-out uses this to decide how hard
 * to try flushing before the wipe. */
export async function countUnsyncedNotes(): Promise<number> {
  const dirty = new Set(await db.notes.where('dirty').anyOf(1, 2).primaryKeys());
  // A note the mass delete guard holds exists nowhere else either.
  const held = await db.notes.where('id').anyOf(storedHoldIds()).primaryKeys();
  return dirty.size + held.filter((id) => !dirty.has(id)).length;
}

/**
 * Nuclear wipe: delete the entire IndexedDB database (all tables -
 * notes, imageCache, imageDedup, attachmentCache, attachmentDedup).
 * Used for account deletion. After this, the Dexie instance is dead
 * and the page must reload.
 */
export async function deleteEntireLocalDatabase(opts?: { keepAutoOpen?: boolean }): Promise<void> {
  resetPulledClean();
  // db.delete() drops the Dexie database only; the favicon cache is its own
  // IndexedDB and would outlive account deletion by up to 90 days without this.
  await clearFaviconCache();
  await db.delete({ disableAutoOpen: !opts?.keepAutoOpen });
}
