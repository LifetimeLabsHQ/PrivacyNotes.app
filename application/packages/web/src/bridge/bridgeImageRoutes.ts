import { base64ToBytes, UUID_SHAPE } from '@notes/shared';
import { db, type LocalNote } from '../db';
import { IMAGE_FORMAT_MIME, readImageDimensions, sniffImageFormat } from '../imageMetadata';
import {
  asString,
  BLOB_SCHEME_RE,
  BridgeError,
  finishNoteAccess,
  CONTROL_CHARS_RE,
  utf8Bytes,
  writeBridgeNoteBody,
  type CallCtx,
} from './bridgeHostShared';
import {
  BRIDGE_MAX_ALT_CHARS,
  BRIDGE_MAX_BODY_BYTES,
  BRIDGE_MAX_IMAGE_BYTES,
  BRIDGE_MAX_IMAGE_DIM,
  BRIDGE_MAX_IMAGE_PIXELS,
} from './bridgeLimits';
import { allowedFolderIds, usableNote, type BridgeRoute } from './bridgePolicy';

const isImageUuid = (s: string): boolean => UUID_SHAPE.test(s.toLowerCase());
const IMAGE_PREFIX = 'pn:img/';
const PLACEHOLDER_IMAGE_REF = 'pn:img/00000000-0000-4000-8000-000000000000';
const MAX_BASE64_IMAGE_CHARS = Math.ceil((BRIDGE_MAX_IMAGE_BYTES * 4) / 3) + 64;

/** Chunked base64 encoder so 10 MB images avoid char-by-char string concat. */
function encodeBase64Chunked(bytes: Uint8Array): string {
  const CHUNK = 32_768;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function sanitizeImageAlt(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  const str = asString(raw);
  if (str === null) throw new BridgeError('bad_request');
  // Normalize line breaks/tabs to spaces first, then strip control chars and
  // brackets/backslashes, then iteratively remove `pn:img/` and `pn:file/`
  // until fixed point so nested or control/bracket-split inputs like
  // `pn:pn:img/img/` or `pn\u0000:img/` cannot reconstruct a blob scheme.
  let cleaned = str
    .replace(/[\r\n\t]+/g, ' ')
    .replace(CONTROL_CHARS_RE, '')
    .replace(/[[\]\\]/g, '');
  for (;;) {
    const next = cleaned.replace(BLOB_SCHEME_RE, ' ');
    if (next === cleaned) break;
    cleaned = next;
  }
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  return [...cleaned].slice(0, BRIDGE_MAX_ALT_CHARS).join('');
}

function buildAttachBody(existingBody: string, imgMd: string): string {
  return existingBody.trim().length === 0 ? imgMd : `${existingBody.replace(/\s+$/, '')}\n\n${imgMd}`;
}

async function currentImageNote(
  ctx: CallCtx, noteId: string, imageId: string, extract: typeof import('@notes/clipper').extractLiveImages,
): Promise<LocalNote> {
  const row = await db.notes.get(noteId);
  const { settings, app } = await ctx.host.livePolicy(ctx.req);
  if (!row || !usableNote(row, settings, app.folders, app.protectedViews ?? []) ||
    !extract(row.body).some((img) => img.id === imageId)) throw new BridgeError('not_found');
  return row;
}

export const BRIDGE_IMAGE_ROUTES: readonly BridgeRoute<CallCtx>[] = [
  {
    method: 'notes.readImage',
    needs: 'pictures',
    handler: async (params, ctx) => {
      const noteId = asString(params.noteId)?.trim();
      const imageId = asString(params.imageId)?.trim();
      if (!noteId || !imageId || !isImageUuid(imageId)) throw new BridgeError('bad_request');

      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const protectedViews = ctx.app.protectedViews ?? [];
      const row = await db.transaction('r', db.notes, () => db.notes.get(noteId));
      if (!row || !usableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed)) {
        throw new BridgeError('not_found');
      }
      const normalizedImageId = imageId.toLowerCase();
      const { extractLiveImages } = await import('@notes/clipper');
      const liveIds = new Set(extractLiveImages(row.body).map((img) => img.id));
      if (!liveIds.has(normalizedImageId)) {
        throw new BridgeError('not_found');
      }
      if (!ctx.host.cb.readImage) throw new BridgeError('not_found');
      let bytes: Uint8Array | null;
      try {
        bytes = await ctx.host.cb.readImage(normalizedImageId);
      } catch {
        throw new BridgeError('internal');
      }
      if (!bytes || bytes.length === 0) throw new BridgeError('not_found');
      if (bytes.length > BRIDGE_MAX_IMAGE_BYTES) throw new BridgeError('too_large');

      const format = sniffImageFormat(bytes);
      const mimeType = IMAGE_FORMAT_MIME[format];
      if (!mimeType) throw new BridgeError('not_found');

      const data = encodeBase64Chunked(bytes);
      await db.transaction('rw', db.notes, db.kv, async () => {
        const current = await currentImageNote(ctx, noteId, normalizedImageId, extractLiveImages);
        await finishNoteAccess(ctx, [current]);
      });
      ctx.host.cb.onActivity?.();
      await db.transaction('r', db.notes, db.kv, () =>
        currentImageNote(ctx, noteId, normalizedImageId, extractLiveImages));
      return {
        noteId: row.id,
        imageId: normalizedImageId,
        mimeType,
        bytes: bytes.length,
        data,
      };
    },
  },
  {
    method: 'notes.attachImage',
    needs: 'attach',
    handler: async (params, ctx) => {
      ctx.host.checkWriteRate(ctx.now, 1);
      ctx.host.checkImageRate(ctx.now, 1);
      const protectedViews = ctx.app.protectedViews ?? [];

      const noteId = asString(params.noteId)?.trim();
      const rawData = asString(params.data);
      if (!noteId || rawData === null) throw new BridgeError('bad_request');
      if (rawData.length > MAX_BASE64_IMAGE_CHARS) throw new BridgeError('too_large');

      const safeAlt = sanitizeImageAlt(params.alt);

      let safeFilename: string | undefined;
      if (params.filename !== undefined && params.filename !== null) {
        const rawFilename = asString(params.filename);
        if (rawFilename === null) throw new BridgeError('bad_request');
        const cleaned = rawFilename.replace(CONTROL_CHARS_RE, '').replace(/[/\\]/g, '').trim();
        if (cleaned) safeFilename = cleaned;
      }

      const attach = ctx.host.cb.attachImage;
      if (!attach) throw new BridgeError('internal');

      // Flush any leftover typing buffer for a closed note (5.5 step 1).
      if (!ctx.host.cb.openNoteIds().has(noteId) && ctx.host.cb.hasBufferedTyping(noteId)) {
        ctx.host.cb.flushEditingBody();
      }

      // Pre-check note visibility, open/read-only state, and Markdown AST safety
      // BEFORE decoding up to 10 MB of base64 or uploading any blob.
      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const preRow = await db.notes.get(noteId);
      if (!preRow || !usableNote(preRow, ctx.settings, ctx.app.folders, protectedViews, allowed)) {
        throw new BridgeError('not_found');
      }
      if (ctx.host.cb.openNoteIds().has(noteId) || ctx.host.cb.hasBufferedTyping(noteId)) {
        throw new BridgeError('in_use');
      }
      if (preRow.locked === 1) throw new BridgeError('read_only');

      const { attachKeeps, extractLiveImages } = await import('@notes/clipper');
      const placeholderMd = `![${safeAlt}](${PLACEHOLDER_IMAGE_REF})`;
      const candidateBody = buildAttachBody(preRow.body, placeholderMd);
      if (utf8Bytes(candidateBody) > BRIDGE_MAX_BODY_BYTES) throw new BridgeError('too_large');
      if (!attachKeeps(preRow.body, candidateBody, PLACEHOLDER_IMAGE_REF)) {
        throw new BridgeError('bad_markdown');
      }

      const cleanB64 = rawData.replace(/\s+/g, '');
      if (cleanB64.length === 0 || cleanB64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanB64)) {
        throw new BridgeError('bad_request');
      }
      let rawBytes: Uint8Array;
      try {
        rawBytes = base64ToBytes(cleanB64);
      } catch {
        throw new BridgeError('bad_request');
      }
      if (rawBytes.length === 0) throw new BridgeError('bad_request');
      if (rawBytes.length > BRIDGE_MAX_IMAGE_BYTES) throw new BridgeError('too_large');

      const format = sniffImageFormat(rawBytes);
      if (format !== 'png' && format !== 'jpeg' && format !== 'gif' && format !== 'webp') {
        throw new BridgeError('bad_request', { message: 'Only PNG, JPEG, GIF and WebP pictures are supported.' });
      }
      const dims = readImageDimensions(rawBytes);
      if (
        !dims ||
        dims.width > BRIDGE_MAX_IMAGE_DIM ||
        dims.height > BRIDGE_MAX_IMAGE_DIM ||
        dims.width * dims.height > BRIDGE_MAX_IMAGE_PIXELS
      ) {
        throw new BridgeError('bad_request', { message: 'Picture dimensions are invalid or too large.' });
      }
      const detectedMime = IMAGE_FORMAT_MIME[format]!;

      ctx.host.assertAlive(ctx.req);
      // Book the image upload attempt before uploading so aborted/raced writes
      // cannot produce uncounted blobs past the 10-minute cap.
      ctx.host.recordImageRate(ctx.now, 1);
      const uploaded = await attach(rawBytes, detectedMime, safeFilename);
      if (!uploaded) throw new BridgeError('internal');
      if ('failure' in uploaded) {
        if (uploaded.failure === 'storage') throw new BridgeError('quota_exceeded');
        throw new BridgeError('bad_request', {
          message: uploaded.message || 'Picture could not be processed.',
        });
      }
      if (typeof uploaded.uuid !== 'string' || !isImageUuid(uploaded.uuid)) {
        throw new BridgeError('internal');
      }
      const normalizedUuid = uploaded.uuid.toLowerCase();

      ctx.host.assertAlive(ctx.req);
      const ref = `${IMAGE_PREFIX}${normalizedUuid}`;
      const imgMd = `![${safeAlt}](${ref})`;
      let beforeRow: LocalNote | undefined;
      let nextBody = '';
      let nextRev = '';

      await db.transaction('rw', db.notes, db.replacedCopies, db.kv, async () => {
        const row = await db.notes.get(noteId);
        const { settings, app } = await ctx.host.livePolicy(ctx.req);
        if (!row || !usableNote(row, settings, app.folders, app.protectedViews ?? [])) {
          throw new BridgeError('not_found');
        }
        if (ctx.host.cb.openNoteIds().has(noteId) || ctx.host.cb.hasBufferedTyping(noteId)) {
          throw new BridgeError('in_use');
        }
        if (row.locked === 1) throw new BridgeError('read_only');

        nextBody = buildAttachBody(row.body, imgMd);
        if (utf8Bytes(nextBody) > BRIDGE_MAX_BODY_BYTES) throw new BridgeError('too_large');
        if (!attachKeeps(row.body, nextBody, ref)) throw new BridgeError('bad_markdown');

        beforeRow = { ...row };
        nextRev = await writeBridgeNoteBody(ctx.host.cb.account, row, nextBody, ctx.now);
        await finishNoteAccess(ctx, [row]);
      });

      ctx.host.recordCommittedWrite(ctx);
      ctx.host.cb.recordEdit(noteId, beforeRow, nextBody);
      await ctx.host.afterWrite();
      await db.transaction('r', db.notes, db.kv, () =>
        currentImageNote(ctx, noteId, normalizedUuid, extractLiveImages));
      return {
        noteId,
        imageId: normalizedUuid,
        ref,
        rev: nextRev,
        mimeType: uploaded.mimeType || detectedMime,
        bytes: uploaded.bytes,
      };
    },
  },
];
