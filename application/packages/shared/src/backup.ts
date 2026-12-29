/**
 * The .pnbackup format, [24-byte nonce][xchacha20poly1305 ciphertext] over the plain backup's JSON, kept pure
 * (no DOM, no i18n) so tools/backup-kat.mjs tests the real path. Its golden files are the contract: a past
 * .pnbackup must keep decrypting, so a changed golden expectation is a broken backup, never a test to update.
 */

import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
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

// The ZIP envelope is independent of the text payload and ZIP manifest versions.
const ZIP_MAGIC = new TextEncoder().encode('PrivacyNotesZIP');
const ZIP_VERSION = 4;
export const ZIP_BACKUP_HEADER_BYTES = ZIP_MAGIC.length + 1 + 16;
export const ZIP_BACKUP_CHUNK_BYTES = 4 * 1024 * 1024;
const TAG_BYTES = 16;
export const ZIP_BACKUP_FRAME_BYTES = ZIP_BACKUP_CHUNK_BYTES + TAG_BYTES;

export function isChunkedZipBackup(header: Uint8Array): boolean {
  return ZIP_MAGIC.every((byte, i) => header[i] === byte);
}

function streamKey(header: Uint8Array, key: Uint8Array) {
  if (key.length !== 32 || header.length !== ZIP_BACKUP_HEADER_BYTES ||
      !isChunkedZipBackup(header) || header[ZIP_MAGIC.length] !== ZIP_VERSION) throw new Error('Invalid backup header');
  return hkdf(sha256, key, header.subarray(-16), header.subarray(0, -16), 32);
}

// Derive the index from position and finality from EOF. A shortened file,
// including one cut at an exact frame boundary, must fail authentication.
function frameCipher(header: Uint8Array, key: Uint8Array, index: number, final: boolean) {
  if (!Number.isSafeInteger(index) || index < 0) throw new RangeError('Invalid backup frame');
  const aad = new Uint8Array(ZIP_BACKUP_HEADER_BYTES + 9);
  aad.set(header);
  new DataView(aad.buffer).setBigUint64(header.length, BigInt(index));
  aad[aad.length - 1] = Number(final);
  const nonce = aad.subarray(header.length - 16, header.length + 8);
  return xchacha20poly1305(key, nonce, aad);
}

/** Hold a full frame until the next byte proves it is not the last one. */
export async function* sealZipBackup(chunks: AsyncIterable<Uint8Array>, key: Uint8Array) {
  const header = new Uint8Array(ZIP_BACKUP_HEADER_BYTES);
  header.set(ZIP_MAGIC);
  header[ZIP_MAGIC.length] = ZIP_VERSION;
  header.set(randomBytes(16), ZIP_MAGIC.length + 1);
  const secret = streamKey(header, key);
  const plain = new Uint8Array(ZIP_BACKUP_CHUNK_BYTES);
  let used = 0;
  let index = 0;
  const seal = (final: boolean) => {
    const prefix = index === 0 ? header.length : 0;
    const out = new Uint8Array(prefix + used + TAG_BYTES);
    if (prefix) out.set(header);
    frameCipher(header, secret, index++, final).encrypt(plain.subarray(0, used), out.subarray(prefix));
    used = 0;
    return out;
  };
  try {
    for await (const chunk of chunks) {
      for (let at = 0; at < chunk.length;) {
        if (used === plain.length) yield seal(false);
        const take = Math.min(plain.length - used, chunk.length - at);
        plain.set(chunk.subarray(at, at + take), used);
        used += take;
        at += take;
      }
    }
    if (!used) throw new Error(BACKUP_TOO_SMALL);
    yield seal(true);
  } finally {
    secret.fill(0);
    plain.fill(0);
  }
}

/** Check the public envelope before selecting a key or asking for a phrase. */
export function zipBackupLayout(header: Uint8Array, size: number) {
  if (!Number.isSafeInteger(size) || size < 41) return BACKUP_TOO_SMALL;
  if (!isChunkedZipBackup(header)) return 'legacy';
  if (header.length < ZIP_BACKUP_HEADER_BYTES) return BACKUP_TOO_SMALL;
  if (header[ZIP_MAGIC.length] !== ZIP_VERSION) return 'unsupported';
  const payload = size - ZIP_BACKUP_HEADER_BYTES;
  const count = Math.ceil(payload / ZIP_BACKUP_FRAME_BYTES);
  if (payload - (count - 1) * ZIP_BACKUP_FRAME_BYTES <= TAG_BYTES) return BACKUP_TOO_SMALL;
  return { count, size: payload - count * TAG_BYTES };
}

export class ZipBackupFrameError extends Error {
  constructor(readonly index: number) {
    super('Backup frame authentication failed');
  }
}

/** Sync byte callers and bounded file reads must agree on every frame boundary. */
export function zipBackupReader(header: Uint8Array, size: number, key: Uint8Array) {
  const layout = zipBackupLayout(header, size);
  if (typeof layout === 'string') throw new Error(layout === BACKUP_TOO_SMALL ? layout : 'Invalid backup header');
  const { count } = layout;
  let secret: Uint8Array | undefined = streamKey(header, key);
  const range = (index: number) => {
    if (!secret) throw new Error('Backup reader closed');
    if (!Number.isSafeInteger(index) || index < 0 || index >= count) throw new RangeError('Invalid backup frame');
    const start = ZIP_BACKUP_HEADER_BYTES + index * ZIP_BACKUP_FRAME_BYTES;
    return { start, end: Math.min(size, start + ZIP_BACKUP_FRAME_BYTES) };
  };
  return {
    ...layout, range,
    open(index: number, frame: Uint8Array) {
      if (!secret) throw new Error('Backup reader closed');
      const { start, end } = range(index);
      if (frame.length !== end - start) throw new Error('Short backup frame');
      const cipher = frameCipher(header, secret, index, index === count - 1);
      try {
        return cipher.decrypt(frame);
      } catch {
        throw new ZipBackupFrameError(index);
      }
    },
    destroy() { secret?.fill(0); secret = undefined; },
  };
}

/** The original one-seal format for callers that exchange legacy bytes. */
export function encodeZipBackup(zipBytes: Uint8Array, key: Uint8Array): Uint8Array {
  return encryptBlob(zipBytes, key);
}

/** Throws BACKUP_TOO_SMALL for a truncated file; an authentication
 *  failure (wrong account key or damaged file - indistinguishable by
 *  design) propagates for the UI layer to translate, exactly like
 *  decodeBackup. */
export function decodeZipBackup(bytes: Uint8Array, key: Uint8Array): Uint8Array {
  const layout = zipBackupLayout(bytes, bytes.length);
  if (layout === BACKUP_TOO_SMALL) {
    const err = new Error(BACKUP_TOO_SMALL);
    err.name = BACKUP_TOO_SMALL;
    throw err;
  }
  if (layout === 'legacy') return decryptBlob(bytes, key);
  const reader = zipBackupReader(bytes.subarray(0, ZIP_BACKUP_HEADER_BYTES), bytes.length, key);
  try {
    const out = new Uint8Array(reader.size);
    for (let i = 0; i < reader.count; i++) {
      const { start, end } = reader.range(i);
      out.set(reader.open(i, bytes.subarray(start, end)), i * ZIP_BACKUP_CHUNK_BYTES);
    }
    return out;
  } finally {
    reader.destroy();
  }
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
