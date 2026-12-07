import type { CarriedSettings } from '../backupRestore';
import type { RegisterMap } from '../registers';
import type { CustomHabitDef } from '../habitList';
import { buildBackupPayload, encodeBackup, decodeBackup, encodeZipBackup, decodeZipBackup, BACKUP_TOO_SMALL, phraseToSeed, deriveEncryptionKey, isValidPhrase } from '@notes/shared';
import type { BackupPayload } from '@notes/shared';
import i18n from '../i18n';
import { openWithRing } from '../keyRing';
import { saveBlob } from '../saveFile';
import type { LocalNote } from '../db';
import { toLocalIso } from '../notesViewUtils';
import type { FolderDef } from '../folders';
import type { ItemStyles } from '../itemStyles';
import type { CustomThemes } from '../customThemes';
import type { CustomIcons } from '../customIcons';
import type { FactorDef } from '../trackerTypes';
import type { ImageStore, AttachmentStore, MissingBlob } from './blobs';
import { downloadBlob, type ExportStep, type BulkExportResult } from './save';
import { buildFullBackupZip } from './backupZip';

/**
 * The sealed backups (.pnbackup and .pnbackupz): build, save and open. The
 * format itself is in packages/shared/src/backup.ts.
 */

/**
 * The full backup, sealed: the exact zip exportAllMarkdownZip writes,
 * encrypted as one blob under the sync encryption key (.pnbackupz,
 * format in packages/shared/src/backup.ts). It opens with the phrase on
 * any device, like the .pnbackup - and unlike it, carries the blobs.
 * Returns what the zip could not include, like exportAllMarkdownZip.
 */
export async function exportEncryptedFullBackup(
  notes: LocalNote[],
  imageStore: ImageStore | null,
  attachmentStore: AttachmentStore | null,
  encryptionKey: Uint8Array,
  onProgress?: (at: ExportStep) => void,
  folders: FolderDef[] = [],
  settings: BackupSettings = {},
  signal?: AbortSignal,
): Promise<BulkExportResult> {
  const { sealed, missing } = await buildEncryptedFullBackup(notes, imageStore, attachmentStore, encryptionKey, onProgress, folders, settings, signal);
  const stamp = toLocalIso(new Date());
  // saveBlob, not downloadBlob: the replaced-phrase screen must tell a
  // dismissed Save As dialog from a written file.
  const saved = await saveBlob(
    new Blob([sealed as BlobPart], { type: 'application/octet-stream' }),
    `privacynotes-backup-${stamp}.pnbackupz`,
  );
  if (!saved.ok && saved.reason === 'failed') throw saved.error;
  return saved.ok ? { missing, savedPath: saved.path } : { missing, cancelled: true };
}

/** The settings a full backup carries beside the items. */
type BackupSettings = CarriedSettings;

/**
 * The bytes of a .pnbackupz, with no save: the manual export above and the
 * automatic backup (autoBackup/runner.ts) both build through here, so they
 * cannot drift apart. `zip` is the plain zip that went into the seal, which
 * the automatic backup compares with the seal opened again.
 */
export async function buildEncryptedFullBackup(
  notes: LocalNote[],
  imageStore: ImageStore | null,
  attachmentStore: AttachmentStore | null,
  encryptionKey: Uint8Array,
  onProgress?: (at: ExportStep) => void,
  folders: FolderDef[] = [],
  settings: BackupSettings = {},
  signal?: AbortSignal,
): Promise<{ sealed: Uint8Array; zip: Uint8Array; missing: MissingBlob[] }> {
  // The key the app hands out is the account's live array, which a sign-out
  // clears in place while this awaits the zip. Seal with a copy taken now
  // (beta #195).
  const key = sealingKeyCopy(encryptionKey);
  try {
    const { blob, missing } = await buildFullBackupZip(notes, imageStore, attachmentStore, onProgress, folders, settings, signal);
    const zip = new Uint8Array(await blob.arrayBuffer());
    return { sealed: encodeZipBackup(zip, key), zip, missing };
  } finally {
    key.fill(0);
  }
}

/**
 * A copy of the sealing key that is the caller's own, refused when the key is
 * all zero: a file sealed with a cleared key opens for anyone.
 */
function sealingKeyCopy(encryptionKey: Uint8Array): Uint8Array {
  if (encryptionKey.length === 0 || encryptionKey.every((byte) => byte === 0)) throw new Error('backup key unavailable');
  return Uint8Array.from(encryptionKey);
}

// ─── Encrypted backup export/import ───────────────────────────────────
//
// Binary format: [24-byte nonce][xchacha20poly1305 ciphertext]
// The plaintext is the same JSON structure as exportAllJson.
// Extension: .pnbackup (PrivacyNotes backup - distinct from .json
// so users don't confuse encrypted and plaintext exports).
//
// The format itself (payload assembly, encode, decode) lives in
// packages/shared/src/backup.ts so tools/backup-kat.mjs can test the real
// code headlessly; this file only adds the browser glue: file download and
// translated error messages.

/**
 * Encrypted text backup. All note metadata, no image/attachment blobs.
 *
 * Same payload structure as JSON v3 but encrypted with xchacha20poly1305.
 * Binary format: [24-byte nonce][ciphertext]. See packages/shared/src/backup.ts.
 */
export async function exportEncryptedBackup(
  notes: LocalNote[],
  encryptionKey: Uint8Array,
  /** Folder definitions (userSettings.folders) so a restore can rebuild
   *  the tree, not just the per-note membership pointers. */
  folders: FolderDef[] = [],
  /** Folder and tag looks (userSettings.itemStyles). */
  itemStyles: ItemStyles = {},
  /** The custom color themes (userSettings.customThemes). */
  customThemes: CustomThemes = {},
  /** The factor names (userSettings.factors). */
  factors: FactorDef[] = [],
  /** The person's own habit questions (userSettings.customHabits). */
  customHabits: CustomHabitDef[] = [],
  /** User-uploaded custom icons (userSettings.customIcons). */
  customIcons: CustomIcons = {},
  /** Space slot customization (userSettings.spaceSlots). */
  spaceSlots: RegisterMap = {},
): Promise<void> {
  const out = buildEncryptedTextBackup(notes, encryptionKey, folders, itemStyles, customThemes, factors, customHabits, customIcons, spaceSlots);

  const stamp = toLocalIso(new Date());
  await downloadBlob(
    new Blob([out as BlobPart], { type: 'application/octet-stream' }),
    `privacynotes-backup-${stamp}.pnbackup`
  );
}

/** The bytes of a .pnbackup, with no save; shared with the automatic backup
 *  like buildEncryptedFullBackup. */
export function buildEncryptedTextBackup(
  notes: LocalNote[],
  encryptionKey: Uint8Array,
  folders: FolderDef[] = [],
  itemStyles: ItemStyles = {},
  customThemes: CustomThemes = {},
  factors: FactorDef[] = [],
  customHabits: CustomHabitDef[] = [],
  customIcons: CustomIcons = {},
  spaceSlots: RegisterMap = {},
): Uint8Array {
  const key = sealingKeyCopy(encryptionKey);
  try {
    return encodeBackup(buildBackupPayload(notes, folders, undefined, itemStyles, customThemes, factors, customHabits, customIcons, spaceSlots), key);
  } finally {
    key.fill(0);
  }
}

/** Decoded .pnbackup contents. Alias of the shared format type; kept under
 *  the old name for existing importers. */
export type DecryptedBackup = BackupPayload;

/**
 * Decrypt a .pnbackup file with the user's encryption key.
 *
 * Every failure here is translated before it leaves. The raw ones are library
 * strings written for cryptographers - noble-ciphers says "invalid tag" for
 * both a wrong key and a damaged file - and that text was reaching users
 * verbatim in the import dialog (issue #193). Which of the two happened is not
 * knowable from the failure itself, by design: an authentication tag that does
 * not verify tells you nothing about why. So the message names both causes and
 * leads with the one that is far more common, restoring into the wrong account.
 */
/** Typed decryption error for encrypted backups whose authentication tag did
 *  not verify under the active vault key (most commonly a backup exported
 *  from another account or local-only device). Spec: docs/internal/specs/local-only-862.md (D1) */
export class BackupWrongKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupWrongKeyError';
  }
}

export function decryptBackup(
  data: Uint8Array,
  encryptionKey: Uint8Array
): DecryptedBackup {
  try {
    // A backup made under an earlier phrase opens through the key ring; the
    // error below is the current key's, as before the ring.
    return openWithRing('sync', encryptionKey, (key) => decodeBackup(data, key));
  } catch (e) {
    // Truncated below one nonce + one tag. Our own check covers < 25 bytes;
    // noble rejects the 25..39 range with a length message of its own. Both
    // mean the same thing to a user, and an empty file lands here.
    const msg = e instanceof Error ? e.message : '';
    if (msg === BACKUP_TOO_SMALL || msg.includes('tagLength')) {
      throw new Error(
        i18n.t('importExport:decryptErrors.tooSmall', { size: data.length }),
      );
    }
    throw new BackupWrongKeyError(i18n.t('importExport:decryptErrors.notThisAccount'));
  }
}

/** Decrypt a .pnbackup file using a recovery phrase supplied for that backup
 *  alone (bypassing the active vault's keyRing). Zeroes both the derived seed
 *  and temporary key before returning or throwing. */
export function decryptBackupWithForeignPhrase(
  data: Uint8Array,
  phrase: string,
): DecryptedBackup {
  const trimmed = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!isValidPhrase(trimmed)) {
    throw new BackupWrongKeyError(i18n.t('auth:importPhrase.invalidPhrase'));
  }
  const seed = phraseToSeed(trimmed);
  const tempKey = deriveEncryptionKey(seed);
  try {
    return decodeBackup(data, tempKey);
  } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (msg === BACKUP_TOO_SMALL || msg.includes('tagLength')) {
      throw new Error(
        i18n.t('importExport:decryptErrors.tooSmall', { size: data.length }),
      );
    }
    throw new BackupWrongKeyError(i18n.t('importExport:restoreForeign.wrongPhrase'));
  } finally {
    seed.fill(0);
    tempKey.fill(0);
  }
}

/** Decrypt a .pnbackupz file into the plain full-backup zip, which the
 *  restore then reads like any zip. The same translated errors as
 *  decryptBackup, and the same key ring: a backup made under an earlier
 *  phrase opens with no extra step. */
export function decryptFullBackupZip(bytes: Uint8Array, encryptionKey: Uint8Array): Uint8Array {
  try {
    return openWithRing('sync', encryptionKey, (key) => decodeZipBackup(bytes, key));
  } catch (err) {
    if (err instanceof Error && err.name === BACKUP_TOO_SMALL) {
      throw new Error(i18n.t('importExport:decryptErrors.tooSmall', { size: bytes.length }));
    }
    throw new BackupWrongKeyError(i18n.t('importExport:decryptErrors.notThisAccount'));
  }
}

/** Decrypt a .pnbackupz file using a recovery phrase supplied for that backup
 *  alone (bypassing the active vault's keyRing). Zeroes both the derived seed
 *  and temporary key before returning or throwing. */
export function decryptFullBackupZipWithForeignPhrase(
  bytes: Uint8Array,
  phrase: string,
): Uint8Array {
  const trimmed = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!isValidPhrase(trimmed)) {
    throw new BackupWrongKeyError(i18n.t('auth:importPhrase.invalidPhrase'));
  }
  const seed = phraseToSeed(trimmed);
  const tempKey = deriveEncryptionKey(seed);
  try {
    return decodeZipBackup(bytes, tempKey);
  } catch (err) {
    if (err instanceof Error && err.name === BACKUP_TOO_SMALL) {
      throw new Error(i18n.t('importExport:decryptErrors.tooSmall', { size: bytes.length }));
    }
    throw new BackupWrongKeyError(i18n.t('importExport:restoreForeign.wrongPhrase'));
  } finally {
    seed.fill(0);
    tempKey.fill(0);
  }
}
