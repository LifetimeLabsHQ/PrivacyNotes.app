/**
 * The .pnbackup format, [24-byte nonce][xchacha20poly1305 ciphertext] over the plain backup's JSON, kept pure
 * (no DOM, no i18n) so tools/backup-kat.mjs tests the real path. Its golden files are the contract: a past
 * .pnbackup must keep decrypting, so a changed golden expectation is a broken backup, never a test to update.
 */

import { encryptBlob, decryptBlob } from './blob.js';
import { encryptJson, decryptJson } from './crypto.js';
import type { NoteType } from './types.js';

/** Format version written by buildBackupPayload. Restore-side handling of
 *  unknown versions belongs to the caller, which can show UI. */
export const BACKUP_VERSION = 3;

/** Stable error code thrown by decodeBackup for inputs too short to hold a
 *  nonce plus any ciphertext. A code, not prose, so UI layers can translate. */
export const BACKUP_TOO_SMALL = 'BACKUP_TOO_SMALL';

/** The note fields a backup carries. Structurally satisfied by the web
 *  client's LocalNote, so callers pass their rows straight in. */
export interface BackupNote {
  id: string;
  title: string;
  body: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  starred?: number;
  /** Written only when 1, so an untrashed note keeps the bytes the backup KATs pin.
   *  Without it a restore brings trashed notes back as live rows. */
  trashed?: number;
  type?: NoteType;
  locked?: number;
  pinProtected?: number;
  trackers?: Record<string, unknown>;
  folderId?: string | null;
  /** Written sparsely, like `trashed`: present only when 1. */
  archived?: number;
  /** The "last edited" date. Written sparsely, only when the row has one, so
   *  a note without it encodes exactly as before. */
  editedAt?: string;
}

export interface BackupPayload {
  version: number;
  exportedAt: string;
  notes: BackupNote[];
  /** v3+: folder definitions. The restore flow validates these with
   *  validateFolders() before merging; this module treats them as opaque. */
  folders?: unknown;
  /** Folder and tag looks, the `itemStyles` settings map. Optional, so the
   *  version stays 3: an older restore ignores a field it does not know. The
   *  restore flow validates it with validateItemStyles(); opaque here. */
  itemStyles?: unknown;
  /** The custom color themes, the `customThemes` settings map. Optional in
   *  the same way; the restore validates it with validateCustomThemes(). */
  customThemes?: unknown;
  /** User-uploaded custom icons, the `customIcons` settings map. Optional in
   *  the same way; the restore validates it with validateCustomIcons(). */
  customIcons?: unknown;
  /** Artwork keyed by custom theme id, independent of folder and tag icons. */
  themeIcons?: unknown;
  /** The person's own factor names, the `factors` settings list. Optional in
   *  the same way; the restore reads it with readFactors(). */
  factors?: unknown;
  /** The person's own habit questions, the `customHabits` settings list.
   *  Optional in the same way; the restore reads it with readCustomHabits(). */
  customHabits?: unknown;
  /** Custom space slot names, icons, and on/off state (`spaceSlots`). Optional
   *  in the same way; omitted when empty to preserve pre-feature bytes. */
  spaceSlots?: unknown;
}

/**
 * Assemble the version-3 backup payload. `type` defaults to 'note'; `folderId`, `trackers` and every empty
 * optional section are left out rather than written empty, so old and new payloads stay byte-compatible.
 * `exportedAt` is injectable so tests can build deterministic payloads.
 */
export function buildBackupPayload(
  notes: BackupNote[],
  folders: unknown[] = [],
  exportedAt: string = new Date().toISOString(),
  itemStyles: Record<string, unknown> = {},
  customThemes: Record<string, unknown> = {},
  factors: unknown[] = [],
  customHabits: unknown[] = [],
  customIcons: Record<string, unknown> = {},
  spaceSlots: Record<string, unknown> = {},
  themeIcons: Record<string, unknown> = {},
): BackupPayload {
  return {
    version: BACKUP_VERSION,
    exportedAt,
    notes: notes.map((n) => ({
      id: n.id,
      title: n.title,
      body: n.body,
      tags: n.tags,
      createdAt: n.createdAt,
      updatedAt: n.updatedAt,
      starred: n.starred,
      ...(n.trashed ? { trashed: 1 } : {}),
      type: n.type || 'note',
      locked: n.locked,
      pinProtected: n.pinProtected,
      ...(n.folderId ? { folderId: n.folderId } : {}),
      ...(n.archived ? { archived: 1 } : {}),
      ...(n.trackers && Object.keys(n.trackers).length > 0 ? { trackers: n.trackers } : {}),
      ...(n.editedAt ? { editedAt: n.editedAt } : {}),
    })),
    ...(folders.length > 0 ? { folders } : {}),
    ...(Object.keys(itemStyles).length > 0 ? { itemStyles } : {}),
    ...(Object.keys(customThemes).length > 0 ? { customThemes } : {}),
    ...(Object.keys(customIcons).length > 0 ? { customIcons } : {}),
    ...(Object.keys(themeIcons).length > 0 ? { themeIcons } : {}),
    ...(factors.length > 0 ? { factors } : {}),
    ...(customHabits.length > 0 ? { customHabits } : {}),
    ...(Object.keys(spaceSlots).length > 0 ? { spaceSlots } : {}),
  };
}

/**
 * The .pnbackupz format: a full-backup ZIP sealed as one blob under the sync key, [24-byte nonce][ciphertext].
 * The zip inside is the plain full backup, so a restore decrypts and hands it to the zip importer. It is not a
 * change to .pnbackup, which the backup KATs pin and which must keep opening with the phrase alone.
 */
export function encodeZipBackup(zipBytes: Uint8Array, key: Uint8Array): Uint8Array {
  return encryptBlob(zipBytes, key);
}

/** Throws BACKUP_TOO_SMALL for a truncated file; an authentication
 *  failure (wrong account key or damaged file - indistinguishable by
 *  design) propagates for the UI layer to translate, exactly like
 *  decodeBackup. */
export function decodeZipBackup(bytes: Uint8Array, key: Uint8Array): Uint8Array {
  if (bytes.length < 41) {
    const err = new Error(BACKUP_TOO_SMALL);
    err.name = BACKUP_TOO_SMALL;
    throw err;
  }
  return decryptBlob(bytes, key);
}

/** Encrypt a payload into .pnbackup bytes: [24-byte nonce][ciphertext]. */
export function encodeBackup(
  payload: BackupPayload,
  encryptionKey: Uint8Array,
): Uint8Array {
  const { ciphertext, nonce } = encryptJson(payload, encryptionKey);
  const out = new Uint8Array(nonce.length + ciphertext.length);
  out.set(nonce, 0);
  out.set(ciphertext, nonce.length);
  return out;
}

/**
 * Decrypt .pnbackup bytes with the user's encryption key.
 * Throws Error(BACKUP_TOO_SMALL) on truncated input; wrong keys and tampered
 * ciphertexts throw from the Poly1305 authentication check in decryptJson.
 */
export function decodeBackup(
  data: Uint8Array,
  encryptionKey: Uint8Array,
): BackupPayload {
  if (data.length < 25) {
    throw new Error(BACKUP_TOO_SMALL);
  }
  const nonce = data.slice(0, 24);
  const ciphertext = data.slice(24);
  return decryptJson<BackupPayload>(ciphertext, nonce, encryptionKey);
}
