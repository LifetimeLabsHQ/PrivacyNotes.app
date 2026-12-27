import type { LocalNote } from '../db';
import { formatBytes, parseSizeToBytes } from '../formatBytes';
import { contactPhotoBytes } from '../contactBody';
import { attachmentLinks } from '../fileNames';
import { utf8ByteLength } from '../vaultStorage';

// ── Server-cost estimation ────────────────────────────────────────
//
// The storage bar reads server-tracked counters (total_bytes, image_bytes).
// To make per-note sizes sum to the bar, we estimate the same values
// client-side.

/** Estimate base64(encrypt(json)) byte count - what the server stores
 *  in the `ciphertext` text column and measures with octet_length(). */
function estimateCiphertextBytes(payload: Record<string, unknown>): number {
  const jsonBytes = utf8ByteLength(JSON.stringify(payload));
  const encrypted = jsonBytes + 16; // xchacha20poly1305 auth tag
  return Math.ceil(encrypted / 3) * 4; // base64 encoding
}

/** Estimate encrypted blob size for an image or attachment as Storage
 *  measures it (stored as binary, not base64): the 24-byte nonce
 *  encryptBlob prepends plus the 16-byte poly1305 auth tag.
 *  Spec: packages/shared/src/blob.ts (encryptBlob output layout). */
export function estimateBlobBytes(originalSize: number): number {
  return originalSize + 24 + 16;
}

/** Sum estimated server-side blob costs for all pn:file/ attachments
 *  referenced in a note body. Images (pn:img/) don't carry size
 *  metadata in the body so they're excluded - their cost is tracked
 *  separately by adjust_blob_bytes RPCs on upload. */
function sumAttachmentBlobBytes(body: string): number {
  let total = 0;
  for (const { size } of attachmentLinks(body, { acrossLines: true })) {
    total += estimateBlobBytes(parseSizeToBytes(size.trim()));
  }
  return total;
}

/**
 * Estimate the server-side `total_bytes` cost of one note: the
 * base64(encrypted json) ciphertext the notes table stores. The payload
 * shape mirrors sync's buildRow - keep the two in step or the estimate
 * drifts from what the server measures (within ~3% of octet_length(ciphertext)).
 */
function estimateNoteCiphertextBytes(n: LocalNote): number {
  const payload: Record<string, unknown> = {
    title: n.title, body: n.body, tags: n.tags,
    trashed: n.trashed === 1, starred: n.starred === 1,
    locked: n.locked === 1, pinProtected: n.pinProtected === 1,
    type: n.type ?? 'note',
  };
  if (n.trackers) payload.trackers = n.trackers;
  // encryptNote OMITS folderId when unset - mirror that, or every unfiled
  // note is overestimated by the bytes of '"folderId":null'.
  if (n.folderId) payload.folderId = n.folderId;
  payload.archived = n.archived === 1;
  if (n.editedAt) payload.editedAt = n.editedAt;
  // The row binding every push seals (payload-row-binding.md, section 2).
  // Its stamp is always 24 characters (bindStamp in @notes/shared).
  payload.bind = { id: n.id, kind: 'note', at: '2026-01-01T00:00:00.000Z' };
  return estimateCiphertextBytes(payload);
}

/**
 * Estimate the stored ciphertext cost of a bare title/body/tags triple -
 * the import pre-flight's per-note unit. Same payload shape as
 * encryptNote with default flags; attachment blobs are NOT included
 * (importers count staged blob bytes separately).
 */
export function estimateNoteStoredBytes(
  title: string, body: string, tags: string[],
): number {
  return estimateCiphertextBytes({
    title, body, tags,
    trashed: false, starred: false, locked: false, pinProtected: false,
    type: 'note', archived: false,
    bind: { id: '00000000-0000-4000-8000-000000000000', kind: 'note', at: '2026-01-01T00:00:00.000Z' },
  });
}

/**
 * Estimate total server-side storage cost of a note:
 * base64(encrypted ciphertext) + encrypted attachment blobs.
 * Matches the server's total_bytes + image_bytes accounting.
 */
export function computeNoteTotalSize(n: LocalNote): number {
  const body = n.body ?? '';
  // A contact's photo is an image blob, and the body records its size.
  const photo = n.type === 'contact' ? contactPhotoBytes(body) : 0;
  return estimateNoteCiphertextBytes(n) + sumAttachmentBlobBytes(body) + (photo > 0 ? estimateBlobBytes(photo) : 0);
}

/**
 * `computeNoteTotalSize`, memoized per note object. The ONE size measure: the
 * row and the size sort must agree, or visible sizes are not in order.
 * Cached because the sort calls it O(n log n) times; `displayNotes` keeps the
 * note OBJECT stable until it changes, so an edited note recomputes.
 */
const noteSizeCache = new WeakMap<LocalNote, number>();
export function noteSizeBytes(n: LocalNote): number {
  const hit = noteSizeCache.get(n);
  if (hit !== undefined) return hit;
  const total = computeNoteTotalSize(n);
  noteSizeCache.set(n, total);
  return total;
}

/**
 * Estimate server-side storage cost from a note snapshot (version
 * history). Only title/body/tags are available - other fields use
 * zero-defaults, so the estimate is off by a few bytes at most.
 */
export function computeSnapshotTotalSize(
  title: string, body: string, tags: string[],
): number {
  const payload: Record<string, unknown> = {
    title, body, tags,
    trashed: false, starred: false, locked: false, pinProtected: false,
    type: 'note',
  };
  return estimateCiphertextBytes(payload) + sumAttachmentBlobBytes(body);
}

/**
 * A note's total storage size (ciphertext + attachment blobs) as a formatted
 * string, or '' when it rounds to nothing. The SAME measure Files and the
 * storage meter use, so one note never reads as two sizes. A Markdown file is
 * not measured here: `MarkdownItem` sets its size on disk.
 */
function deriveNoteSize(n: LocalNote): string {
  const total = noteSizeBytes(n);
  return total > 0 ? formatBytes(total) : '';
}

/**
 * The size a list row or grid tile shows, or '' for none. One rule, so the row
 * and the tile cannot drift. A note shows its size only while the list is
 * sorted by size, where it is the only way to see why the rows are in order.
 */
export function rowSizeLabel(n: LocalNote, sortField: string): string {
  return sortField === 'size' ? deriveNoteSize(n) : '';
}
