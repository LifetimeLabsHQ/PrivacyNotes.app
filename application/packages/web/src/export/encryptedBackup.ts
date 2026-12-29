import type { RegisterMap } from '../registers';
import type { CustomHabitDef } from '../habitList';
import {
  buildBackupPayload, encodeBackup, decodeBackup, decodeZipBackup, BACKUP_TOO_SMALL, phraseToSeed,
  deriveEncryptionKey, isValidPhrase, sealZipBackup, zipBackupLayout, zipBackupReader, ZipBackupFrameError,
  ZIP_BACKUP_CHUNK_BYTES, ZIP_BACKUP_FRAME_BYTES, ZIP_BACKUP_HEADER_BYTES,
} from '@notes/shared';
import { createSha256HexHasher } from '@notes/shared/chunked-blob';
import { readBlobBytes, readBlobRange } from '../attachment/readBlob';
import type { BackupPayload } from '@notes/shared';
import i18n from '../i18n';
import { openWithRing } from '../keyRing';
import { saveBlob, type SaveSignal } from '../saveFile';
import { onSessionWipe } from '../localKey';
import type { LocalNote } from '../db';
import { toLocalIso } from '../notesViewUtils';
import type { FolderDef } from '../folders';
import type { ItemStyles } from '../itemStyles';
import type { CustomThemes } from '../customThemes';
import type { CustomIcons } from '../customIcons';
import type { FactorDef } from '../trackerTypes';
import type { ImageStore, AttachmentStore } from './blobs';
import { downloadBlob, type ExportStep, type BulkExportResult } from './save';
import { backupZipStream, saveBackupStream, type BackupSettings } from './backupZip';

type FullBackupArgs = [
  notes: LocalNote[], imageStore: ImageStore | null, attachmentStore: AttachmentStore | null,
  encryptionKey: Uint8Array, onProgress?: (at: ExportStep) => void, folders?: FolderDef[],
  settings?: BackupSettings, signal?: SaveSignal,
];

function sealedZip(args: FullBackupArgs, hash?: ReturnType<typeof createSha256HexHasher>) {
  const [notes, images, files, encryptionKey, progress, folders, settings, signal] = args;
  const zip = backupZipStream(notes, images, files, progress, folders, settings, signal);
  const key = sealingKeyCopy(encryptionKey);
  async function* plain() {
    for await (const bytes of zip.chunks) {
      hash?.update(bytes);
      yield bytes;
    }
  }
  async function* frames() {
    try {
      for await (const bytes of sealZipBackup(plain(), key)) {
        signal?.throwIfAborted();
        yield bytes;
      }
    } finally {
      key.fill(0);
    }
  }
  return { frames: frames(), missing: zip.missing, signal };
}

const mime = 'application/octet-stream';

export async function exportEncryptedFullBackup(...args: FullBackupArgs): Promise<BulkExportResult> {
  const { frames, missing, signal } = sealedZip(args);
  const filename = `privacynotes-backup-${toLocalIso(new Date())}.pnbackupz`;
  try {
    const first = (await frames.next()).value!;
    signal?.throwIfAborted();
    if (first.length < ZIP_BACKUP_HEADER_BYTES + ZIP_BACKUP_FRAME_BYTES) {
      const saved = await saveBlob(new Blob([first], { type: mime }), filename, signal);
      if (!saved.ok && saved.reason === 'failed') throw saved.error;
      return saved.ok ? { missing, savedPath: saved.path } : { missing, cancelled: true };
    }
    async function* allFrames() {
      yield first;
      yield* frames;
    }
    return await saveBackupStream(filename, mime, allFrames(), missing, signal);
  } finally {
    await frames.return();
  }
}

// Byte-oriented callers explicitly request both arrays. Neither save path
// needs this materialization.
export async function buildEncryptedFullBackup(...args: FullBackupArgs) {
  const key = sealingKeyCopy(args[3]);
  try {
    const { frames, missing } = sealedZip(args);
    const parts: Uint8Array[] = [];
    for await (const frame of frames) parts.push(frame);
    const sealed = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const part of parts) { sealed.set(part, at); at += part.length; }
    parts.length = 0;
    return { sealed, zip: decodeZipBackup(sealed, key), missing };
  } finally {
    key.fill(0);
  }
}

/**
 * A copy of the sealing key that is the caller's own, refused when the key is
 * all zero: a file sealed with a cleared key opens for anyone.
 */
function sealingKeyCopy(encryptionKey: Uint8Array): Uint8Array {
  // Empty keys are vacuously all-zero under .every().
  if (encryptionKey.every((byte) => byte === 0)) throw new Error('backup key unavailable');
  return Uint8Array.from(encryptionKey);
}

// ─── Encrypted backup export/import ───────────────────────────────────
// Format: [24-byte nonce][xchacha20poly1305 ciphertext] of the exportAllJson
// structure. The .pnbackup extension keeps it apart from plaintext .json.
// The format lives in packages/shared/src/backup.ts so tools/backup-kat.mjs
// can test the real code headlessly; this file is the browser glue: file
// download and translated error messages.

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
  themeIcons: CustomIcons = {},
): Promise<void> {
  const out = buildEncryptedTextBackup(notes, encryptionKey, folders, itemStyles, customThemes, factors, customHabits, customIcons, spaceSlots, themeIcons);

  const stamp = toLocalIso(new Date());
  await downloadBlob(
    new Blob([out as BlobPart], { type: 'application/octet-stream' }),
    `privacynotes-backup-${stamp}.pnbackup`
  );
}

/** The manual and automatic text backups use the same bytes. */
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
  themeIcons: CustomIcons = {},
): Uint8Array {
  const key = sealingKeyCopy(encryptionKey);
  try {
    return encodeBackup(buildBackupPayload(notes, folders, undefined, itemStyles, customThemes, factors, customHabits, customIcons, spaceSlots, themeIcons), key);
  } finally {
    key.fill(0);
  }
}

/** Decoded .pnbackup contents. Alias of the shared format type. */
export type DecryptedBackup = BackupPayload;

/** Decrypt errors are translated: a tag that does not verify cannot say wrong
 *  key or damaged file, so the message names both and leads with the likelier
 *  one, restoring into the wrong account. */
/** Typed decryption error for encrypted backups whose authentication tag did
 *  not verify under the active vault key (most commonly a backup exported
 *  from another account or local-only device). */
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
  return withForeignKey(phrase, key => {
    try {
      return decodeBackup(data, key);
    } catch (err) {
      if (err instanceof Error && (err.message === BACKUP_TOO_SMALL || err.message.includes('tagLength'))) {
        throw new Error(i18n.t('importExport:decryptErrors.tooSmall', { size: data.length }));
      }
      throw new BackupWrongKeyError(i18n.t('importExport:restoreForeign.wrongPhrase'));
    }
  });
}

type ZipReader = ReturnType<typeof zipBackupReader>;

function checkZipLayout(header: Uint8Array, size: number) {
  const layout = zipBackupLayout(header, size);
  if (layout === BACKUP_TOO_SMALL) throw new Error(i18n.t('importExport:decryptErrors.tooSmall', { size }));
  if (layout === 'unsupported') throw new Error(i18n.t('notes:editor.unknownType'));
  return layout;
}

function unlockZip<T>(key: Uint8Array | string, open: (candidate: Uint8Array) => T, legacy = false) {
  const select = (candidate: Uint8Array) => {
    try {
      return open(candidate);
    } catch (err) {
      // A later frame proves the key already worked. Stop the ring even if an
      // earlier epoch opened frame zero. See streamingBackupAndRestore.test.ts.
      if (err instanceof ZipBackupFrameError && err.index !== 0) return null;
      if (!legacy && !(err instanceof ZipBackupFrameError)) throw err;
      throw new BackupWrongKeyError(i18n.t(typeof key === 'string'
        ? 'importExport:restoreForeign.wrongPhrase' : 'importExport:decryptErrors.notThisAccount'));
    }
  };
  const result = typeof key === 'string' ? withForeignKey(key, select) : openWithRing('sync', key, select);
  if (result === null) throw new Error(i18n.t('importLog:zipEntry.unreadable'));
  return result;
}

// inspectZip and the large-file path of openZip only read Blob ranges. Keep
// the encrypted source and a stream-specific key through preview, so no
// plaintext archive has to be staged on disk.
class ZipRanges extends File {
  check?: () => void;

  constructor(private source: Blob, private reader: ZipReader) {
    super([], 'backup.zip', { type: 'application/zip' });
  }

  override get size() { return this.reader.size; }

  async frame(index: number, signal?: SaveSignal) {
    this.check?.();
    const { start, end } = this.reader.range(index);
    const bytes = await readBlobRange(this.source, start, end, signal);
    this.check?.();
    return this.reader.open(index, bytes);
  }

  override slice(start = 0, end = this.size) {
    const read = async () => {
      const out = new Uint8Array(end - start);
      for (let at = start; at < end;) {
        const frame = await this.frame(Math.floor(at / ZIP_BACKUP_CHUNK_BYTES));
        const offset = at % ZIP_BACKUP_CHUNK_BYTES;
        const take = Math.min(end - at, frame.length - offset);
        out.set(frame.subarray(offset, offset + take), at - start);
        at += take;
      }
      return out.buffer;
    };
    return new class extends Blob {
      override get size() { return end - start; }
      override arrayBuffer = read;
      override async text() { return new TextDecoder().decode(await read()); }
    }();
  }

  override arrayBuffer() { return this.slice().arrayBuffer(); }
  releaseBackup() { this.check = undefined; this.reader.destroy(); }
}

export function claimBackupFile(file: File | null, check: () => void) {
  if (file instanceof ZipRanges) file.check = check;
}

export function releaseBackupFile(file: File | null) {
  if (file && 'releaseBackup' in file && typeof file.releaseBackup === 'function') file.releaseBackup();
}

async function openFrames(
  file: Blob, header: Uint8Array, key: Uint8Array, phrase?: string,
  verify?: ReturnType<typeof createSha256HexHasher>, signal?: SaveSignal,
) {
  // Select the key synchronously on the first tag. A ring key or a foreign
  // phrase's temporary key is wiped as soon as the callback returns.
  const first = await readBlobRange(file, header.length, header.length + ZIP_BACKUP_FRAME_BYTES, signal);
  const select = (candidate: Uint8Array) => {
    const reader = zipBackupReader(header, file.size, candidate);
    try {
      return { reader, bytes: reader.open(0, first) };
    } catch (err) {
      reader.destroy();
      throw err;
    }
  };
  const { reader, bytes } = verify ? select(key) : unlockZip(phrase ?? key, select);
  const zip = new ZipRanges(file, reader);
  // JSZip uses a native FileReader for small files. Above that threshold
  // openZip uses authenticated slices, as does inspectZip for every size.
  const parts = !verify && reader.size <= 64 * 1024 * 1024 ? [] as Blob[] : null;
  try {
    for (let i = 0; i < reader.count; i++) {
      const plain = i === 0 ? bytes : await zip.frame(i, signal);
      verify?.update(plain);
      parts?.push(new Blob([plain as BlobPart]));
    }
    if (!parts) return zip;
    zip.releaseBackup();
    return new File(parts, zip.name, { type: zip.type });
  } catch (err) {
    zip.releaseBackup();
    throw err;
  }
}

// The vault's decrypt callback accepts only a File and an optional phrase.
// Bind cancellation to this opening without retaining a key in the dialog.
const previewSignals = new WeakMap<File, AbortSignal>();
export async function openBackupPreview(
  file: File, signal: AbortSignal, decrypt: (file: File, phrase?: string) => Promise<File>, phrase?: string,
) {
  signal.throwIfAborted();
  if (previewSignals.has(file)) file = new File([file], file.name, { type: file.type });
  previewSignals.set(file, signal);
  try {
    return await (phrase === undefined ? decrypt(file) : decrypt(file, phrase));
  } finally {
    previewSignals.delete(file);
  }
}

export async function decryptFullBackupFile(
  file: File, key: Uint8Array, phrase?: string, preview = previewSignals.get(file),
): Promise<File> {
  const abort = new AbortController();
  const unsubscribe = onSessionWipe(() => abort.abort());
  const signal = { throwIfAborted() { abort.signal.throwIfAborted(); preview?.throwIfAborted(); } };
  try {
    const header = await readBlobRange(file, 0, ZIP_BACKUP_HEADER_BYTES, signal);
    if (checkZipLayout(header, file.size) === 'legacy') {
      const bytes = await readBlobBytes(file, signal);
      const zip = phrase === undefined ? decryptFullBackupZip(bytes, key) : decryptFullBackupZipWithForeignPhrase(bytes, phrase);
      return new File([zip as BlobPart], 'backup.zip', { type: 'application/zip' });
    }
    try {
      return await openFrames(file, header, key, phrase, undefined, signal);
    } catch (err) {
      if (err instanceof ZipBackupFrameError) throw new Error(i18n.t('importLog:zipEntry.unreadable'));
      throw err;
    }
  } finally {
    unsubscribe();
  }
}

// Automatic runs may retry a name or skip a duplicate partial after building.
// Retain only immutable ciphertext, then authenticate and hash each opened
// frame before inspecting the directory and manifest.
export async function checkedFullBackup(...args: FullBackupArgs) {
  const hash = createSha256HexHasher();
  const { frames, missing, signal } = sealedZip(args, hash);
  const parts: Blob[] = [];
  let small: Uint8Array | undefined;
  for await (const frame of frames) {
    small = parts.length ? undefined : frame;
    parts.push(new Blob([frame]));
  }
  const file = new Blob(parts, { type: mime });
  const opened = createSha256HexHasher();
  const header = await readBlobRange(file, 0, ZIP_BACKUP_HEADER_BYTES, signal);
  let zip: File | null = null;
  try {
    zip = await openFrames(file, header, args[3], undefined, opened, signal);
    if (opened.digestHex() !== hash.digestHex()) return null;
    const { inspectZip } = await import('../import/zipOpen');
    const manifest = await (await inspectZip(zip, 64 * 1024 * 1024)).text('manifest.json');
    if (!manifest || JSON.parse(manifest).noteCount !== args[0].length) return null;
    return { bytes: small ?? { blob: file, length: file.size }, missing };
  } catch (err) {
    signal?.throwIfAborted();
    if (err instanceof DOMException) throw err;
    return null;
  } finally {
    releaseBackupFile(zip);
  }
}

/** Decrypt a .pnbackupz file into the plain full-backup zip, which the
 *  restore then reads like any zip. The same translated errors as
 *  decryptBackup, and the same key ring: a backup made under an earlier
 *  phrase opens with no extra step. */
export function decryptFullBackupZip(bytes: Uint8Array, encryptionKey: Uint8Array): Uint8Array {
  return unlockZipBytes(bytes, encryptionKey);
}

/** Decrypt a .pnbackupz file using a recovery phrase supplied for that backup
 *  alone (bypassing the active vault's keyRing). Zeroes both the derived seed
 *  and temporary key before returning or throwing. */
export function decryptFullBackupZipWithForeignPhrase(
  bytes: Uint8Array,
  phrase: string,
): Uint8Array {
  return unlockZipBytes(bytes, phrase);
}

function unlockZipBytes(bytes: Uint8Array, key: Uint8Array | string) {
  const layout = checkZipLayout(bytes, bytes.length);
  return unlockZip(key, candidate => decodeZipBackup(bytes, candidate), layout === 'legacy');
}

function withForeignKey<T>(phrase: string, open: (key: Uint8Array) => T): T {
  const trimmed = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!isValidPhrase(trimmed)) {
    throw new BackupWrongKeyError(i18n.t('auth:importPhrase.invalidPhrase'));
  }
  const seed = phraseToSeed(trimmed);
  const tempKey = deriveEncryptionKey(seed);
  try {
    return open(tempKey);
  } finally {
    seed.fill(0);
    tempKey.fill(0);
  }
}
