import Dexie, { type EntityTable } from 'dexie';
import { UUID_SHAPE, type NoteType } from '@notes/shared';
import type { AttachmentMeta } from './attachmentStore';
import type { SyncBase } from './noteMerge';
import { isDemoMode, DEMO_DB_NAME } from './demo';
import { localSealMiddleware } from './localSeal';
import { syncBaseCaptureMiddleware } from './syncBaseCapture';
import { normalizeJournalTrackers } from './trackerTypes';
import type { LedgerRow } from './dayLedger';

/**
 * Local shape of a note - decrypted, ready for the UI to use.
 * Mirrors DecryptedNote from @notes/shared plus sync bookkeeping.
 *
 * `dirty`, `deleted`, `trashed`, `starred`, `locked`, `pinProtected`
 * are numbers (0 / 1) because Dexie's indexing is happier with
 * numeric booleans than real booleans.
 *
 * Field meanings:
 * - `dirty = 1`        → has unsynced local changes
 * - `deleted = 1`      → hard-delete tombstone; sync will remove from server
 *                         and from the local DB. Used when user "empties trash".
 * - `trashed = 1`      → in the trash bin. Still synced; hidden from the main
 *                         notes list until user restores or empties trash.
 * - `starred = 1`      → marked favorite; appears in the Starred view.
 * - `locked = 1`       → Pro: note is read-only. Toggle off in note options to edit again.
 * - `pinProtected = 1` → Pro: note is gated behind the user's PIN.
 * - `archived = 1`     → kept but out of sight; listed only in the Archive
 *                         view. Absent on rows written before the field, so
 *                         read it as `archived === 1`, never `=== 0`.
 */
export interface LocalNote {
  id: string;
  title: string;
  body: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  dirty: number;
  deleted: number;
  trashed: number;
  starred: number;
  locked: number;
  pinProtected: number;
  /** Note type discriminator. 'note' = standard markdown, 'login' = password entry.
   *  Not indexed since schema version 19; sealed at rest while
   *  `rowTypeSealActive()` (localSeal.ts). */
  type: NoteType;
  /** Mood & wellness tracker data for journal entries. */
  trackers?: Record<string, unknown>;
  /** Pro: id of the folder this note lives in, or null when unfiled. */
  folderId: string | null;
  /** Not indexed, so the field needed no schema version. */
  archived?: number;
  /**
   * 1 when this device took the row from a payload with no `archived` (a
   * writer before Archive) and held no row of its own to keep the flag
   * from. Its writes then leave the flag out instead of stating "not
   * archived", so a device that holds the flag restates it. Cleared once the
   * flag is set here or a payload states it. Not indexed.
   */
  archivedUnknown?: 1;
  /**
   * When the title, the body or a tracker value last changed (ISO instant):
   * the date the lists call "Modified". `updatedAt` stays the sync clock.
   * Plain at rest like `updatedAt`, and not indexed, so it needed no schema
   * version. Absent on rows written before the field: read it through
   * `editedAtOf()` in notesViewUtils.
   */
  editedAt?: string;
  /** Local only. The last automatic update before any manual change
   * or recorded generation. A manual edit advances updatedAt alone. */
  autoUpdatedAt?: string;
  /**
   * Nonce (base64) of the server generation this row is known to match -
   * recorded on push success and on pull apply. Lets the pull tell its own
   * echo from a foreign row carrying an EQUAL updated_at stamp (#156):
   * same stamp + same nonce = our own push coming back, skip; same stamp +
   * different nonce = another device won an equal-stamp race, apply it.
   * The per-note push is guarded by it. Absent on rows that never synced
   * from this device, whose push always meets the conflict read.
   */
  syncedNonce?: string;
  /** Device-local generation of the current standalone reminder. */
  taskAlertId?: string;
  /**
   * What this device last synced of the note, field by field (noteMerge.ts),
   * bound to the generation `syncedNonce` names; the conflict path merges
   * against it. Recorded wherever `syncedNonce` is. Written in this plain
   * form, but at rest the seal keeps it in an envelope beside the row
   * (localSeal.ts), so a read finds it only through `noteBaseOf` in sync.ts.
   * Absent on rows that never synced from this device.
   */
  syncBase?: SyncBase;
}

/**
 * Cached decrypted image blob. Stored locally so opening a note
 * with images doesn't re-download every time. Keyed by image UUID.
 */
interface CachedImage {
  id: string;
  data: Uint8Array;
  cachedAt: string;
}

/**
 * Content-hash → UUID dedup index. When the same image is pasted
 * twice, we skip the upload and reuse the existing UUID.
 * Keyed by SHA-256 hex of the processed (pre-encryption) WebP bytes.
 */
interface ImageDedup {
  hash: string;
  uuid: string;
  /** Encrypted blob size in bytes (for image_bytes quota tracking). */
  encryptedSize?: number;
  /** 1 = cached locally and not yet uploaded; 2 = the server refused it for
   *  good, so the cache is its only copy and the GC keeps it while the retry
   *  sweep skips it; 0 or absent = uploaded. */
  pendingUpload?: number;
  /** 1 = pending upload known not to fit the storage quota. The retry
   *  sweep skips it without touching the wire and the status surfaces
   *  say "doesn't fit" instead of "uploading" (backlog #143). */
  quotaBlocked?: number;
  /** When an instance claimed the removal of its own just-uploaded object;
   *  a settle does not clear the row while it stands (blobUploadRecovery.ts). */
  removingAt?: number;
}

/** Offline restore parts share the sealed cache but never a whole file's key. */
export const restoredPartPrefix = (uuid: string, attempt?: string) =>
  'restored:' + uuid + ':' + (attempt ? attempt + ':' : '');
export const attachmentCacheKeys = (uuid: string) => [uuid, restoredPartPrefix(uuid) + 0];

export function cachedMediaCount(id: string, image: boolean) {
  return image ? db.imageCache.where(':id').equals(id).count()
    : db.attachmentCache.where(':id').anyOf(attachmentCacheKeys(id)).count();
}

export function attachmentCacheUuid(id: string): string {
  return id.startsWith('restored:') ? id.split(':', 2)[1]! : id;
}

/** Enumerate only keys. Reading the rows before deletion can open gigabytes of sealed media. */
export async function deleteCachedAttachments(uuids: string[]): Promise<void> {
  const ranges = uuids.filter(id => UUID_SHAPE.test(id)).map(id => [restoredPartPrefix(id), restoredPartPrefix(id) + '\uffff'] as const);
  const parts = ranges.length ? await db.attachmentCache.where('id').inAnyRange(ranges).primaryKeys() : [];
  await db.attachmentCache.bulkDelete([...uuids, ...parts]);
}

/**
 * Cached decrypted attachment blob. Same pattern as CachedImage but
 * includes metadata (filename, MIME, size) alongside the raw bytes.
 */
interface CachedAttachment {
  id: string;
  meta: AttachmentMeta & { restoreAttempt?: string };
  data: Uint8Array;
  cachedAt: string;
}

/**
 * Content-hash → UUID dedup index for attachments.
 * Keyed by SHA-256 hex of the raw file bytes (pre-encryption).
 */
interface AttachmentDedup {
  hash: string;
  uuid: string;
  encryptedSize?: number;
  /** 1 = cached locally and not yet uploaded; 2 = the server refused it for
   *  good, so the cache is its only copy and the GC keeps it while the retry
   *  sweep skips it; 0 or absent = uploaded. */
  pendingUpload?: number;
  /** 1 = pending upload known not to fit the storage quota - see ImageDedup. */
  quotaBlocked?: number;
  /** A removal claim - see ImageDedup. */
  removingAt?: number;
}

/**
 * Deferred blob GC queue. A row means the local cache/dedup rows for
 * this blob are already gone and quota was already decremented, but
 * the Supabase Storage object itself has NOT been removed yet - see
 * imageGC.ts sweepBlobGC() for why. Keyed by blob uuid.
 */
interface BlobGCEntry {
  uuid: string;
  kind: 'image' | 'attachment';
  size: number;
  /** ISO timestamp of when the blob was enqueued for deletion. */
  enqueuedAt: string;
}

/**
 * Parsed-doc cache for big notes (#150). Parsing megabytes of markdown into
 * a ProseMirror doc blocks the main thread for seconds; rebuilding the same
 * doc from its JSON takes milliseconds. Validated by EXACT body-string
 * equality (no hashing), so a stale row can never surface wrong content -
 * any body difference is a miss and falls back to the normal parse.
 * Local-only derived data; never synced. See editorDocCache.ts.
 */
interface EditorDocCacheEntry {
  noteId: string;
  /** The exact markdown body the cached doc was parsed from. */
  body: string;
  /** The ProseMirror doc as TipTap JSON. */
  json: unknown;
  /** EDITOR_PARSE_VERSION of the parse that made `json`; absent on older rows. */
  parser?: number;
  /** Epoch ms, for pruning the oldest rows. */
  cachedAt: number;
}

/**
 * One note-history snapshot in the public DEMO.
 *
 * The real feature stores encrypted snapshots server-side, which demo
 * cannot do and must not do: it holds no session and promises zero server
 * calls. So demo keeps its snapshots here, in the throwaway demo database,
 * in the same plaintext form the notes themselves are stored in locally.
 * They die with the tab session like everything else in that database.
 */
interface DemoNoteVersion {
  type?: NoteType;
  id: string;
  noteId: string;
  /** ISO, matching the server column the real path reads. */
  createdAt: string;
  title: string;
  body: string;
  tags: string[];
  /** A vault item's extras, as noteVersions.ts records them. Unindexed. */
  login?: unknown;
  card?: unknown;
  ssh?: unknown;
  identity?: unknown;
  wifi?: unknown;
  persona?: unknown;
  custom?: unknown;
  vaultExpiry?: unknown;
  vaultExpiryAlerts?: unknown;
  /** A journal entry's tracker values, as noteVersions.ts records them. Unindexed. */
  trackers?: Record<string, unknown>;
}

/**
 * Tiny key-value store for facts that must survive localStorage
 * eviction. First tenant: the pubkey-owner mirror (`ownerPubkey`) -
 * the localStorage owner marker can be evicted while the notes in
 * IndexedDB survive, and that asymmetry made the owner-unknown wipe
 * destroy the user's own credentials.
 * Second tenant: the phrase wrap key (`phraseWrapKey`) - a
 * NON-EXTRACTABLE CryptoKey persisted as an object via structured
 * clone, never as exported bytes (phraseAtRest.ts). Third tenant:
 * `deviceKeyMissing`, set while the app shell has no device key, so the
 * boot does not ask it at every start (phraseAtRest.ts). No schema change:
 * Dexie only declares the primary key, and IndexedDB clones CryptoKey
 * natively.
 */
/** A History version that could not reach the server yet, already encrypted
 *  with the account key in the form the server row takes (noteVersions.ts). */
interface QueuedVersion {
  id?: number;
  noteId: string;
  /** The content hash of the state (useNoteEditing), so a later send of the
   *  same state removes it. */
  hash: string;
  ciphertext: string;
  nonce: string;
  queuedAt: string;
  /** The key epoch of the sync key that sealed it, absent at epoch 1: a
   *  version queued before a phrase change goes out under its own epoch. */
  key_epoch?: number;
  /** Step 3: client-generated version UUID so retries after a lost reply reuse the same id and nonce. */
  versionId?: string;
}

/** A quick note the Ninja box saved while the app was locked: sealed to the
 *  inbox public key, so it is never sealed at rest a second time. */
interface QueuedQuickNote {
  id: string;
  /** The account whose inbox key sealed it, hex. */
  account: string;
  payload: string;
  created: string;
}

export const PHONE_EDIT_VERIFIER_PREFIX = 'phoneEditVerifier:';

// Retired History generations and unresolved deletes follow the offline queue through a forced sign-out.
export const HISTORY_GENERATION_PREFIX = 'historyGeneration:';

/** The `db.kv` key of the inbox public key the Ninja box seals to. */
export const QUICK_NOTE_INBOX_KEY = 'quickNoteInbox';

/** The `db.kv` key of the identity binding record (identity.ts). */
export const IDENTITY_BINDING_KEY = 'identityBinding';

/** The `db.kv` key of the key ring this device keeps: the server's
 *  ciphertext, which only the current phrase opens (keyRingStore.ts). */
export const KEY_RING_CACHE_KEY = 'keyRingCache';

/**
 * The text of a clean note as it was before a sync pull replaced its title or
 * body (replacedCopies.ts). A pull cannot tell another device's edit from a
 * replayed older ciphertext, so this device keeps what it showed and the
 * note's History window offers it back. The content fields are sealed at
 * rest like a note's; the rest stays plain for the indexes and the purge.
 */
/**
 * An inbox row of kind `loginedit` this device applied to the Vault: the row
 * id, the account, the login it changed or made, and when. A row is applied
 * once: a later pass only settles it, once that login is on the server, so an
 * edit the user made after it is never written over by the same row again.
 * No note text, so the at-rest seal does not cover the table.
 */
interface AppliedInboxRow {
  id: string;
  account: string;
  item: string;
  /** This device's clock, ISO. */
  at: string;
  /** The row's `created_at` (the server's clock), so an older row that runs
   *  later can tell a newer edit of its login ran first (beta #198). Absent on
   *  a record from before it. */
  rowAt?: string;
  /** Only verified phone edits participate in local ordering. No field values. */
  phoneEdit?: { sequence: number; fields: string[] };
}

export interface ReplacedCopy {
  id: string;
  noteId: string;
  /** When the pull replaced it, this device's clock (ISO). */
  at: string;
  /** The replaced row's own `updatedAt`. */
  was: string;
  title: string;
  body: string;
  tags: string[];
  trackers?: Record<string, unknown>;
  /** The note's type, so a copy of a note that is gone comes back as what it
   *  was (the Trash list). Absent on copies kept before the field. */
  type?: NoteType;
  /** True when the note was behind the PIN, so a restore of a gone note's
   *  copy is too. Absent on copies kept before the field. */
  pinProtected?: true;
  /** Restored structured rows retain the original edit lock. */
  locked?: true;
  /** Set when kept before a local bridge or 2FA key edit. */
  by?: 'bridge' | 'totp';
}

interface KvEntry {
  key: string;
  value: string | CryptoKey;
}

export interface MultipartUploadPart {
  partNumber: number;
  /** HMAC under the local data key of the part's plaintext SHA-256, bound to the uuid and part number; never the bare hash. */
  plainSha256: string;
  sealedSha256?: string;
  etag?: string;
  receipt?: string;
}

/**
 * Resumable state for an in-progress format 2 multipart upload (>50 MB).
 * Stores zero user filenames or MIME types, and no value a copy of the
 * device can test a known file against: the key and the part digests are
 * HMACs under the local data key, the rest is the blob uuid, the server
 * upload id, random per-file salt/noncePrefix, sizes and receipts. Not sealed.
 */
export interface MultipartUploadState {
  /** `k1:` + HMAC of name|size|lastModified|mime under the local data key; `reencrypt:<uuid>` for a rewrite's row. A bare 64-hex key (v0.927.0) is dropped unread. */
  fingerprint: string;
  uuid: string;
  uploadId: string;
  saltHex: string;
  prefixHex: string;
  plainSize: number;
  sealedSize: number;
  partSize: number;
  totalParts: number;
  headerLen: number;
  /** The key epoch current when the row was made; a resume under another epoch starts again (spec 8.3). Not indexed, so no schema version. */
  keyEpoch?: number;
  parts: MultipartUploadPart[];
  updatedAt: number;
}

/** Text read out of a stored file for search inside files (a PDF's text
 *  layer, OCR, a transcript), kept only while the person has it on
 *  (search/attachmentTextIndex.ts). Keyed by the blob, never the note: one
 *  file two notes share has one row. Sealed: only `blobId` and `updatedAt`
 *  are readable (localSeal.ts). */
export interface AttachmentTextRow {
  blobId: string;
  /** Every page's text, joined. */
  text: string;
  /** A PDF's text by page (1-based), the pages with no text left out. */
  pages?: { page: number; text: string }[];
  source: 'pdf' | 'ocr' | 'voice';
  /** The file's name, or '' for a picture that records none. */
  filename: string;
  /** Epoch ms. */
  updatedAt: number;
}

class NotesDb extends Dexie {
  notes!: EntityTable<LocalNote, 'id'>;
  demoVersions!: EntityTable<DemoNoteVersion, 'id'>;
  imageCache!: EntityTable<CachedImage, 'id'>;
  imageDedup!: EntityTable<ImageDedup, 'hash'>;
  attachmentCache!: EntityTable<CachedAttachment, 'id'>;
  attachmentDedup!: EntityTable<AttachmentDedup, 'hash'>;
  blobGC!: EntityTable<BlobGCEntry, 'uuid'>;
  editorDocCache!: EntityTable<EditorDocCacheEntry, 'noteId'>;
  kv!: EntityTable<KvEntry, 'key'>;
  dayLedger!: EntityTable<LedgerRow, 'date'>;
  versionQueue!: EntityTable<QueuedVersion, 'id'>;
  quickNotes!: EntityTable<QueuedQuickNote, 'id'>;
  replacedCopies!: EntityTable<ReplacedCopy, 'id'>;
  appliedInbox!: EntityTable<AppliedInboxRow, 'id'>;
  multipartUploads!: EntityTable<MultipartUploadState, 'fingerprint'>;
  attachmentTextCache!: EntityTable<AttachmentTextRow, 'blobId'>;

  constructor(raw = false) {
    // Demo mode uses a separate, throwaway database so demo data never
    // shares storage with a real install. See demo.ts.
    super(isDemoMode() ? DEMO_DB_NAME : 'privacynotes');

    // Sealed rows (localSeal.ts) can sit in a database at version 13 or later:
    // the seal shipped with no version bump. Every upgrade declared after 13
    // runs when such a database opens, and the app opens it at boot, before
    // the phrase has given the local data key. So an upgrade after 13 never
    // reads or backfills the rows of notes, editorDocCache, imageCache or
    // attachmentCache: through the seal middleware the read throws
    // LocalSealKeyMissing and the app cannot open its database, and on the raw
    // rows the sealed fields are absent, and a default written beside the
    // blob is dropped by the next sealed write. The v2, v5, v7, v8 and v9
    // upgrades read or backfill content and are safe only because they run
    // below 13. A change to sealed
    // content runs after unlock instead, the way the sweep does.
    // v1 - original schema.
    this.version(1).stores({
      notes: 'id, updatedAt, dirty, deleted',
    });

    // v2 - add trashed + starred.
    // Existing rows get back-filled with 0/0 by the upgrade function.
    this.version(2)
      .stores({
        notes: 'id, updatedAt, dirty, deleted, trashed, starred',
      })
      .upgrade(async (tx) => {
        await tx
          .table<LocalNote>('notes')
          .toCollection()
          .modify((n) => {
            if (typeof n.trashed !== 'number') n.trashed = 0;
            if (typeof n.starred !== 'number') n.starred = 0;
          });
      });

    // v3 - add imageCache table for decrypted image blobs.
    this.version(3).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred',
      imageCache: 'id, cachedAt',
    });

    // v4 - add imageDedup table for content-hash deduplication.
    // `locked` and `pinProtected` joined the note shape (Pro release)
    // without a migration: existing rows back-fill on their next write
    // (via notesRepo defaults) or on the initial sync pull (decryptNote
    // defaults both flags to false).
    this.version(4).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
    });

    // v5 - add `type` field. Migrate existing #login-tagged notes to
    // type='login' and strip the tag so it no longer serves as a type
    // discriminator. All other notes get type='note'.
    this.version(5)
      .stores({
        notes: 'id, updatedAt, dirty, deleted, trashed, starred, type',
        imageCache: 'id, cachedAt',
        imageDedup: 'hash, uuid',
      })
      .upgrade(async (tx) => {
        await tx
          .table<LocalNote>('notes')
          .toCollection()
          .modify((n) => {
            if (n.tags.includes('login')) {
              n.type = 'login';
              n.tags = n.tags.filter((t) => t !== 'login');
              n.dirty = 1; // re-sync so the server gets the updated payload
            } else {
              n.type = 'note';
            }
          });
      });

    // v6 - add attachmentCache + attachmentDedup tables for file attachments.
    this.version(6).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, type',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
    });

    // v7 - migrate journal entries from #journal tag to type='journal'.
    // Same pattern as v5 login migration. Strip the tag so pillar
    // membership is driven by type, not user-removable metadata.
    this.version(7)
      .stores({
        notes: 'id, updatedAt, dirty, deleted, trashed, starred, type',
        imageCache: 'id, cachedAt',
        imageDedup: 'hash, uuid',
        attachmentCache: 'id, cachedAt',
        attachmentDedup: 'hash, uuid',
      })
      .upgrade(async (tx) => {
        await tx
          .table<LocalNote>('notes')
          .toCollection()
          .modify((n) => {
            if (n.tags.includes('journal')) {
              n.type = 'journal';
              n.tags = n.tags.filter((t) => t !== 'journal');
              n.dirty = 1;
            }
          });
      });

    // v8 - strict note type classification: add type='task'.
    // Body-sniffing (HAS_TASKS_RE) is removed from icon logic; the
    // icon now follows the type field. Migrate notes whose body is
    // predominantly a checklist (>50% task lines) to type='task'.
    // Prose notes with incidental checklists keep type='note'.
    this.version(8)
      .stores({
        notes: 'id, updatedAt, dirty, deleted, trashed, starred, type',
        imageCache: 'id, cachedAt',
        imageDedup: 'hash, uuid',
        attachmentCache: 'id, cachedAt',
        attachmentDedup: 'hash, uuid',
      })
      .upgrade(async (tx) => {
        const TASK_LINE = /^- \[[ x]\] /;
        await tx
          .table<LocalNote>('notes')
          .toCollection()
          .modify((n) => {
            if (n.type !== 'note') return;
            const lines = n.body.split('\n').filter((l) => l.trim());
            if (lines.length === 0) return;
            const taskLines = lines.filter((l) => TASK_LINE.test(l)).length;
            // >50% task lines → this is a task note, not prose with a checklist
            if (taskLines / lines.length > 0.5) {
              n.type = 'task';
              // Don't mark dirty - avoids a sync storm on migration.
              // The type change is cosmetic (icon); it syncs naturally
              // when the user next edits the note.
            }
          });
      });

    // v9 - add `folderId` (Pro folders). Indexed so folder filtering is
    // fast. Existing rows back-fill to null (unfiled); no dirty flag -
    // null is the implicit default in every ciphertext, so there is
    // nothing to push.
    this.version(9)
      .stores({
        notes: 'id, updatedAt, dirty, deleted, trashed, starred, type, folderId',
        imageCache: 'id, cachedAt',
        imageDedup: 'hash, uuid',
        attachmentCache: 'id, cachedAt',
        attachmentDedup: 'hash, uuid',
      })
      .upgrade(async (tx) => {
        await tx
          .table<LocalNote>('notes')
          .toCollection()
          .modify((n) => {
            if (n.folderId === undefined) n.folderId = null;
          });
      });

    // v10 - add blobGC table for the deferred blob-deletion queue (#125).
    // New table, no upgrade function needed - nothing to back-fill.
    this.version(10).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, type, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
    });

    // v11 - parsed-doc cache for big notes (#150).
    this.version(11).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, type, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
      editorDocCache: 'noteId, cachedAt',
    });

    // v12 - kv store (owner-pubkey mirror). New table, nothing to
    // back-fill; the mirror is written on the next successful auth.
    this.version(12).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, type, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
      editorDocCache: 'noteId, cachedAt',
      kv: 'key',
    });

    // v13 - note-history snapshots for the public demo. The real feature is
    // server-backed and demo makes no server calls, so demo keeps its own
    // snapshots here. The table is declared on both databases because Dexie
    // versions the schema, not the instance; only demo ever writes to it.
    this.version(13).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, type, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
      editorDocCache: 'noteId, cachedAt',
      demoVersions: 'id, noteId, createdAt',
      kv: 'key',
    });

    // v14 - the day ledger (dayLedger.ts): counts per local day, never note
    // text, so it is not sealed. New table, nothing to back-fill.
    this.version(14).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, type, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
      editorDocCache: 'noteId, cachedAt',
      demoVersions: 'id, noteId, createdAt',
      kv: 'key',
      dayLedger: 'date',
    });

    // v15 - History versions waiting for the server (noteVersions.ts). The
    // rows are already encrypted with the account key, as the server's are,
    // so the at-rest seal does not cover the table. New table, nothing to
    // back-fill.
    this.version(15).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, type, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
      editorDocCache: 'noteId, cachedAt',
      demoVersions: 'id, noteId, createdAt',
      kv: 'key',
      dayLedger: 'date',
      versionQueue: '++id, noteId, hash',
    });

    // v16 - quick notes the Ninja box saved behind the lock screen
    // (quickNoteQueue.ts). Already sealed to the inbox key, so the at-rest
    // seal does not cover the table. New table, nothing to back-fill.
    this.version(16).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, type, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
      editorDocCache: 'noteId, cachedAt',
      demoVersions: 'id, noteId, createdAt',
      kv: 'key',
      dayLedger: 'date',
      versionQueue: '++id, noteId, hash',
      quickNotes: 'id, account',
    });

    // v17 - the copies a sync pull replaced (replacedCopies.ts). Sealed at rest
    // like the notes (localSeal.ts). New table, nothing to back-fill, so no
    // upgrade reads a sealed row (see the rule above).
    this.version(17).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, type, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
      editorDocCache: 'noteId, cachedAt',
      demoVersions: 'id, noteId, createdAt',
      kv: 'key',
      dayLedger: 'date',
      versionQueue: '++id, noteId, hash',
      quickNotes: 'id, account',
      replacedCopies: 'id, noteId, at',
    });

    // v18 - the `loginedit` inbox rows this device applied (extensionSync.ts).
    // Ids and a time, no note text, so not sealed. New table, nothing to
    // back-fill, so no upgrade reads a sealed row.
    this.version(18).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, type, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
      editorDocCache: 'noteId, cachedAt',
      demoVersions: 'id, noteId, createdAt',
      kv: 'key',
      dayLedger: 'date',
      versionQueue: '++id, noteId, hash',
      quickNotes: 'id, account',
      replacedCopies: 'id, noteId, at',
      appliedInbox: 'id, account, at',
    });

    // v19 - the `type` index goes (GitHub #795 point 8): it kept a sorted copy
    // of which rows are Vault logins, readable in a copy of the database. The
    // row type moves into the at-rest seal (localSeal.ts `lateFields`), and
    // the two lists that read the index filter in memory (`liveNotesOfType` in
    // notesRepo.ts). No upgrade function: deleting an index reads no row, so
    // it needs no key (the rule above). The rows are rewritten after the
    // unlock, by the sweep. A bundle that predates this version adds the
    // index back when it opens the database (Dexie moves it to native version
    // 191); it then holds no entry for a row whose type is sealed, and the seal
    // stops moving types in while it is there (`rowTypeSealActive`).
    this.version(19).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
      editorDocCache: 'noteId, cachedAt',
      demoVersions: 'id, noteId, createdAt',
      kv: 'key',
      dayLedger: 'date',
      versionQueue: '++id, noteId, hash',
      quickNotes: 'id, account',
      replacedCopies: 'id, noteId, at',
      appliedInbox: 'id, account, at',
    });

    // v20 - the same stores as v19, declared in the release that turns
    // ROW_TYPE_SEALED_IN_PRODUCTION on: opening at v20 removes a `type`
    // index that a bundle older than v19 added back, so the row type seal's
    // gate (`rowTypeSealActive`) opens again. No upgrade function, no key.
    this.version(20).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
      editorDocCache: 'noteId, cachedAt',
      demoVersions: 'id, noteId, createdAt',
      kv: 'key',
      dayLedger: 'date',
      versionQueue: '++id, noteId, hash',
      quickNotes: 'id, account',
      replacedCopies: 'id, noteId, at',
      appliedInbox: 'id, account, at',
    });

    // v21 - resumable state for format 2 multipart uploads (chunkedUpload.ts).
    // Holds opaque upload ids, random per-file salt/prefix, and part digests
    // and a row key that are HMACs under the local data key (bare SHA-256 in
    // v0.927.0, dropped by chunkedUpload.ts); never user filenames or MIME
    // types, so not sealed at rest.
    // New table, no upgrade function, no key needed at boot.
    this.version(21).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
      editorDocCache: 'noteId, cachedAt',
      demoVersions: 'id, noteId, createdAt',
      kv: 'key',
      dayLedger: 'date',
      versionQueue: '++id, noteId, hash',
      quickNotes: 'id, account',
      replacedCopies: 'id, noteId, at',
      appliedInbox: 'id, account, at',
      multipartUploads: 'fingerprint, uuid, updatedAt',
    });

    // v22 - the text read out of files for search inside files
    // (search/attachmentTextIndex.ts). Sealed at rest like the notes; keyed by
    // the blob with no note id, so a copy of the database never says which
    // note holds which file. New table, no upgrade function, so no upgrade
    // reads a sealed row (the rule above).
    this.version(22).stores({
      notes: 'id, updatedAt, dirty, deleted, trashed, starred, folderId',
      imageCache: 'id, cachedAt',
      imageDedup: 'hash, uuid',
      attachmentCache: 'id, cachedAt',
      attachmentDedup: 'hash, uuid',
      blobGC: 'uuid, enqueuedAt',
      editorDocCache: 'noteId, cachedAt',
      demoVersions: 'id, noteId, createdAt',
      kv: 'key',
      dayLedger: 'date',
      versionQueue: '++id, noteId, hash',
      quickNotes: 'id, account',
      replacedCopies: 'id, noteId, at',
      appliedInbox: 'id, account, at',
      multipartUploads: 'fingerprint, uuid, updatedAt',
      attachmentTextCache: 'blobId, updatedAt',
    });

    // The at-rest seal layer. Read surfaces open sealed rows wherever
    // they exist; writes stay plaintext until the writer release turns
    // sealed writes on. Inert in demo mode. The raw escape hatch below
    // skips it for exactly two callers with a legitimate need to see
    // stored bytes: the sweep's scan and its conversions.
    if (!raw) this.use(localSealMiddleware());

    // The synced body of a text note while it holds an unsynced body edit,
    // for the line merge of a body conflict. Above the seal (level 20), so
    // the base it writes goes into the sealed envelope, never to disk plain.
    if (!raw) this.use(syncBaseCaptureMiddleware());

    // A journal entry's trackers come out in the shape every reader assumes,
    // whatever an import or an older build stored: one wrong-typed field in
    // one entry otherwise stops the app from starting on every device. Here,
    // after the seal opens the row, so it covers every read and the demo.
    if (!raw) {
      // A read of an id with no row hands the hook undefined.
      this.notes.hook('reading', (note: LocalNote | undefined) => {
        if (note?.type === 'journal' && note.trackers) note.trackers = normalizeJournalTrackers(note.trackers);
        return note as LocalNote;
      });
    }
  }
}

export const db = new NotesDb();

let notesWrites = 0;
// Dexie fires this when a write transaction commits, in this tab and, through
// a BroadcastChannel, for a commit in another tab of the same origin.
Dexie.on('storagemutated', (parts) => {
  if (Object.keys(parts).some((k) => k.startsWith(`idb://${db.name}/notes/`))) notesWrites++;
});

/** Counts the committed writes to the notes table, in this tab and in other
 *  tabs, so a periodic job can tell that nothing changed without reading the
 *  whole vault (issue #643). */
export function notesWriteCount(): number {
  return notesWrites;
}

/**
 * A second connection WITHOUT the seal middleware. For the sweep only:
 * it must SEE the sealed-or-not state of stored rows, and it converts
 * plaintext rows without paying an unseal round trip. Everything else
 * reads through `db` and the middleware.
 */
export function openRawDb(): NotesDb {
  return new NotesDb(true);
}

/**
 * Close and reopen the Dexie/IndexedDB handle. iOS WebKit can sever the
 * IndexedDB connection when a home-screen (standalone) web app is
 * backgrounded or killed, after which reads reject with
 * InvalidStateError / DatabaseClosedError. Reopening re-establishes the
 * connection without a full page reload, which a soft reload alone does
 * not fix. (#112)
 */
export async function reopenDb(): Promise<void> {
  try {
    db.close();
  } catch {
    /* already closed - ignore */
  }
  await db.open();
}

/**
 * Ask the browser to mark this origin's storage as persistent so the
 * user's encrypted notes can't be silently evicted under storage
 * pressure. Best-effort and idempotent:
 *
 * - Chrome / Safari decide silently from engagement heuristics (no prompt).
 * - Firefox shows a one-time permission prompt. We only reach this from a
 *   real save (see notesRepo), never on app boot, so the ask is contextual.
 * - A denial is harmless: IndexedDB keeps working, the data is just
 *   evictable - the same state every origin is in by default. Sync to the
 *   server stays the real durability backstop.
 *
 * Runs at most once per tab session and never in demo mode (demo storage
 * is intentionally throwaway - see demo.ts).
 */
let persistenceRequested = false;
export async function requestPersistence(): Promise<void> {
  if (persistenceRequested) return;
  persistenceRequested = true;
  if (isDemoMode()) return;
  try {
    if (!navigator.storage?.persist) return;
    if (await navigator.storage.persisted()) return;
    await navigator.storage.persist();
  } catch {
    /* best-effort - ignore unsupported / blocked */
  }
}
