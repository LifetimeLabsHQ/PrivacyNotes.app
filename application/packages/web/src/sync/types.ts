import { bindStamp, notePlaintext, type NoteBind } from '@notes/shared';
import type { LocalNote } from '../db';
import { fieldsEqual, fieldsOfLocal, serverStamp, type MergeSide, type SyncBase } from '../noteMerge';

/* ── Conflict types ─────────────────────────────────────────────── */

/** A body or custom field needs a choice between the two versions. */
export interface NoteConflict {
  noteId: string;
  localNote: LocalNote;
  /** The server's version, decrypted: the generation the push met. */
  serverTitle: string;
  serverBody: string;
  serverTags: string[];
  serverTrackers?: Record<string, unknown>;
  /** Empty when the older base cannot identify the affected custom fields. */
  fieldConflicts?: string[];
  serverStarred: boolean;
  serverTrashed: boolean;
  serverLocked: boolean;
  serverPinProtected: boolean;
  serverType: import('@notes/shared').NoteType;
  serverFolderId: string | null;
  serverArchived: boolean;
  /** True when the server's payload carried no `archived` (a writer before
   *  Archive): an answer from a device that does not know the flag either
   *  leaves it out (archiveUnknownOf). */
  serverArchiveAbsent?: boolean;
  serverUpdatedAt: string;
  /** The server version's creation timestamp (`notes.created_at`). */
  serverCreatedAt?: string;
  /** The server version's "last edited" stamp, when its payload carries one. */
  serverEditedAt?: string;
  /** The encrypted row from the server (for re-push after resolution). */
  /** `ciphertext` is null for a version in the person's own storage (step 3). */
  serverRow: { ciphertext: string | null; nonce: string; created_at?: string; updated_at: string; changed_at?: string; key_epoch?: number };
}

/**
 * The guard a push uses for a row that records no server generation. It
 * matches no nonce, so the conditional update always misses and the conflict
 * read decides: an insert when the server lacks the row, a merge with no base
 * when it holds one. Such a row never writes over a version it has not seen.
 */
export const UNRECORDED_GENERATION = 'unrecorded';

/** Cursor at the very beginning of time, before any row exists. */
export const EPOCH_CURSOR = '1970-01-01T00:00:00Z';

/**
 * The cursor is stored as `<changed_at>|<id>` so the sweep can resume
 * mid-tie. A bare timestamp reads as "start of that instant, no id", which
 * re-reads that instant harmlessly (re-applying a row is idempotent), where
 * guessing an id could skip one.
 */
export function parseCursor(raw: string): [string, string | null] {
  const bar = raw.indexOf('|');
  if (bar === -1) return [raw, null];
  return [raw.slice(0, bar), raw.slice(bar + 1)];
}

export function formatCursor(at: string, id: string | null): string {
  return id === null ? at : `${at}|${id}`;
}

/**
 * The row on disk is still the copy a pass read: the same stamp and fields.
 * The stamp alone is not enough, since some writes keep it on purpose (a
 * derived title), and the pass would mark such a row clean unsent.
 */
export function unchangedSince(current: LocalNote, read: LocalNote): boolean {
  return current.updatedAt === read.updatedAt && current.createdAt === read.createdAt && fieldsEqual(fieldsOfLocal(current), fieldsOfLocal(read));
}

export function copyUnderNewId(local: LocalNote): LocalNote {
  const { syncedNonce: _nonce, ...rest } = local;
  return { ...rest, id: crypto.randomUUID(), dirty: 1, syncBase: undefined };
}

/**
 * The generation a kept note records until its first push: never a real
 * nonce, so its conditional update always misses and the conflict read
 * decides (pushOne). Its base is its own content.
 */
export const KEPT_GENERATION = 'kept';

/** A local row as one side of a merge. */
export function localSide(row: LocalNote): MergeSide {
  const newJournal = row.type === 'journal' && row.dirty === 1
    && (row.autoUpdatedAt ?? row.createdAt) === row.updatedAt
    && row.syncedNonce === undefined && row.syncBase === undefined;
  return { fields: fieldsOfLocal(row), updatedAt: row.updatedAt, editedAt: row.editedAt, newJournal };
}

/** Whether this device writes the note without an archive flag: it took
 *  the row from a writer before Archive and has not learned the flag since. */
export function archiveUnknownOf(note: Pick<LocalNote, 'archived' | 'archivedUnknown'>): boolean {
  return note.archivedUnknown === 1 && note.archived !== 1;
}

/** The server's per-row ceiling: `octet_length(ciphertext) <= 1048576`.
 * The column holds base64, which is ASCII, so a JavaScript string length
 * counts the same bytes the CHECK does. Measuring the row here keeps a
 * note the server can only refuse off the wire entirely.
 * Spec: packages/supabase/migrations/history/0009_abuse_limits.sql */
export const NOTE_MAX_STORED_BYTES = 1_048_576;

/** What the push's conflict read selects of the server's row (in the person's storage, `in_storage` too). */
export const CONFLICT_READ = 'ciphertext, nonce, created_at, updated_at, deleted_at, changed_at, key_epoch, delete_seal';

/** What a push encrypts for a note: the one place the row's payload is built. */
export function rowPayloadOf(note: LocalNote) {
  return { ...fieldsOfLocal(note), ...(archiveUnknownOf(note) ? { archived: undefined } : {}), editedAt: note.editedAt };
}

/** The `updated_at` a push sends for the note, in the one form its binding
 *  seals, so the two always match. */
export function sentStampOf(note: Pick<LocalNote, 'updatedAt'>): string {
  return bindStamp(serverStamp(note.updatedAt));
}

/** The binding a push seals for the note: its row and the stamp it sends. */
export function rowBindOf(note: Pick<LocalNote, 'id' | 'updatedAt'>): NoteBind {
  return { id: note.id, kind: 'note', at: sentStampOf(note) };
}

/** Sent with every write of a note's content: this app seals the row
 *  binding. The server's gate (0173, `notes_client_bind`) refuses a content
 *  write without it once the switch is on, so an old app that writes no
 *  binding cannot sync a note then. The server never stores it. */
export const CLIENT_BIND = { client_bind: 1 } as const;

/** The exact length of the base64 ciphertext a push sends for the note, the
 *  number the server's CHECK compares, without encrypting it: the sealed JSON
 *  plus the 16-byte tag, then base64. */
export function storedNoteBytes(note: LocalNote): number {
  const sealed = notePlaintext(rowPayloadOf(note), rowBindOf(note)).length + 16;
  return 4 * Math.ceil(sealed / 3);
}

/** Surfaced via onPushError when a note exceeds the 1 MB per-note size
 * limit. pushFailures.ts matches this exact string to mark the note
 * "not backed up" in the pill, the ID & Sync list and the editor. */
export const NOTE_TOO_LARGE_MSG = 'a note is over the 1 MB size limit';

export type RemoteRow = {
  id: string;
  user_pubkey: string;
  /** Migration 0187: null for a row whose version is in the person's own storage. */
  ciphertext: string | null;
  nonce: string;
  /** Migration 0187: the version is the object this nonce names in the person's storage (step 3). Absent on a server without it. */
  in_storage?: boolean;
  created_at: string;
  updated_at: string;
  /** Tombstone timestamp. NULL = live row. Set by client on permanent delete. */
  deleted_at: string | null;
  /** Migration 0130: the seal of a tombstone (tombstoneSeal.ts). Absent on a
   *  server without 0130, NULL on a live row or an unsealed tombstone. */
  delete_seal?: string | null;
  /**
   * Server-assigned arrival time (DEFAULT now(), never sent by the client).
   * Distinct from updated_at, which is client-authoritative and can be
   * backdated by importers preserving the source app's dates.
   * Spec: packages/supabase/migrations/history/0063_note_ingested_at.sql
   */
  ingested_at: string;
  /**
   * Server-assigned change clock, set by trigger on every INSERT and UPDATE.
   * The key the pull sorts and pages on. Pure server time keeps the sweep
   * safe: no client clock can land a change behind a cursor that passed it.
   * Spec: packages/supabase/migrations/history/0066_notes_changed_at_server_assigned.sql
   */
  changed_at: string;
  /**
   * The key epoch the row's ciphertext was written under (keyRing.ts).
   * Absent before the column existed, which is epoch 1 like its default.
   * Spec: packages/supabase/migrations/history/0118_key_epoch.sql
   */
  key_epoch?: number;
};

/**
 * What a `sync()` call actually did. A caller that decides from post-sync
 * local state (e.g. the welcome-note seed gate) must check `ran` and
 * `pullOk`: a skipped or failed-pull pass leaves IndexedDB unrepresentative
 * of the server, and acting on it gives a false "fresh vault" verdict.
 */
export type SyncResult = {
  /** False when the call was a no-op (demo mode, below the release floor,
   *  deletion in flight, or another sync already running). */
  ran: boolean;
  /** A flush returned before the push phase. A flush never performs a pull. */
  pushSkipped?: true;
  busy?: true;
  importDeferred?: boolean;
  /** True when the pull phase completed without errors. Only meaningful
   *  when `ran` is true. */
  pullOk: boolean;
  /** Rows the server accepted this pass (0 when skipped): inserts and
   *  updates it confirmed, merges that landed, deletes it confirmed. A row
   *  it refused, a conflict left for the dialog and a row never sent are
   *  not counted. */
  pushed?: number;
  /** Rows plus tombstones the pull phase applied locally this pass. */
  pulled?: number;
  /** True when the pass wrote this device's notes: rows pulled or applied,
   *  or a push that marked a row clean, deleted one or merged one. A poll
   *  tick that wrote nothing reports false, a dirty note that cannot push
   *  included, so callers can skip vault-sized post-pass work. */
  changed: boolean;
  /** Set when the push stopped before it reached every dirty row. The stop
   *  raises no per-note error, so this is the only record the pass keeps
   *  of the rows it left behind. */
  halted?: PushHalt;
  /** True when the server refused one or more note writes on the account's
   *  storage limit. The pass still ran to its end, so the caller shows the
   *  "Storage full" banner and goes on with the rest of its pass. The
   *  refused rows stay dirty for the next pass. */
  quotaRefused?: true;
  /** Which quota refused the write when `quotaRefused` is true. */
  quotaRefusedReason?: 'storage' | 'noteCount';
  /** Up to 500 note ids written locally during this pass, so the UI can patch
   *  those rows in place instead of re-reading and unsealing the whole vault. */
  touchedIds?: string[];
  /** True when more than 500 rows (or a tombstone/conflict fork) changed,
   *  telling the caller to do a full `refresh()`. */
  touchedOverflow?: boolean;
};

/** How a push phase stopped short of its queue. */
export type PushHalt = {
  /** 'refused': the server refused a write under row-level security, a
   *  verdict about this session that no retry of the same rows changes.
   *  'aborted': the account changed under the pass (the session claim,
   *  the owner marker or the sync generation), so the rows belong to
   *  whoever owns the storage at that point. 'blocked': the release floor
   *  or the user's pause arrived during the pass. */
  reason: 'refused' | 'aborted' | 'blocked';
  /** Dirty rows the stop left off the server: the rows of the refused
   *  write, and every row the pass had not sent yet. All stay dirty for
   *  the next pass. */
  unreached: number;
};

/** A pulled row as processBatch writes it. */
export type PulledRow = {
  id: string; title: string; body: string; tags: string[];
  createdAt: string; updatedAt: string;
  dirty: 0 | 1; deleted: 0 | 1; trashed: 0 | 1; starred: 0 | 1;
  locked: 0 | 1; pinProtected: 0 | 1;
  type: import('@notes/shared').NoteType;
  trackers?: Record<string, unknown>;
  folderId: string | null;
  archived: 0 | 1;
  editedAt?: string;
  syncedNonce: string;
  syncBase: SyncBase;
};
