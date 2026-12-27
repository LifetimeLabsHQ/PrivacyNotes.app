import { BRIDGE_TRASH_SPLIT, inboxNoteTitle } from '@notes/shared/extension';
import { db, type LocalNote } from '../db';
import { extractInlineTags } from '../inlineTags';
import { createNote, nextStamp, normalizeTag } from '../notesRepo';
import { inSection } from '../sectionLock';
import {
  asString,
  asStringArray,
  BLOB_SCHEME_RE,
  bodyRev,
  BridgeError,
  finishNoteAccess,
  resolveFolderParam,
  utf8Bytes,
  wireFolder,
  writeBridgeNoteBody,
  type CallCtx,
} from './bridgeHostShared';
import {
  BRIDGE_MAX_BATCH_IDS,
  BRIDGE_MAX_BODY_BYTES,
  BRIDGE_MAX_TAGS_PER_NOTE,
  BRIDGE_TRASH_PER_10_MIN,
} from './bridgeLimits';
import {
  allowedFolderIds,
  folderInScope,
  restorableNote,
  usableNote,
  type BridgeRoute,
} from './bridgePolicy';

async function replyFolder(ctx: CallCtx, ids: string[], folderId: string | null) {
  return db.transaction('r', db.notes, db.kv, async () => {
    const rows = await db.notes.bulkGet(ids);
    const { app, settings } = await ctx.host.livePolicy(ctx.req);
    const allowed = allowedFolderIds(settings, app.folders);
    if (!folderInScope(folderId, settings, app.folders, allowed) ||
      (ctx.req.method === 'notes.create' && ctx.req.params.folder == null && folderId !== settings.home) ||
      rows.some((row) => !row || (row.folderId ?? null) !== folderId ||
        !usableNote(row, settings, app.folders, app.protectedViews ?? [], allowed))) {
      throw new BridgeError('not_found');
    }
    return wireFolder(folderId, app.folders);
  });
}

export const BRIDGE_NOTE_WRITE_ROUTES: readonly BridgeRoute<CallCtx>[] = [
  {
    method: 'notes.create',
    needs: 'add',
    handler: async (params, ctx) => {
      ctx.host.checkWriteRate(ctx.now, 1);
      const markdown = asString(params.markdown);
      if (markdown === null || !markdown.trim()) throw new BridgeError('bad_request');
      if (utf8Bytes(markdown) > BRIDGE_MAX_BODY_BYTES) throw new BridgeError('too_large');
      const rawTitle = params.title === undefined ? undefined : asString(params.title);
      if (params.title !== undefined && rawTitle === null) throw new BridgeError('bad_request');
      const title = (rawTitle !== undefined && rawTitle !== null ? rawTitle.trim() : inboxNoteTitle(markdown)).trim();
      if ([...title].length > 200) throw new BridgeError('bad_request');
      const rawTags = params.tags === undefined ? [] : asStringArray(params.tags);
      if (!rawTags) throw new BridgeError('bad_request');
      const tags = [...new Set(rawTags.map(normalizeTag).filter(Boolean))];
      if (tags.length > BRIDGE_MAX_TAGS_PER_NOTE) throw new BridgeError('bad_request');

      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      let folderId: string | null;
      if (params.folder !== undefined && params.folder !== null) {
        const fStr = asString(params.folder);
        if (fStr === null) throw new BridgeError('bad_request');
        folderId = resolveFolderParam(fStr, ctx.settings, ctx.app.folders, allowed);
      } else {
        folderId = ctx.settings.home;
        if (!folderInScope(folderId, ctx.settings, ctx.app.folders, allowed)) {
          throw new BridgeError('not_found');
        }
      }
      // The new row is a live note, so it would sit in the Notes section. A
      // protected section is absent for the bridge, and not_found keeps
      // `privacynotes save` off its cloud fallback (plan L6, 3.5 rule 3).
      if (inSection({ type: 'note', trashed: 0 }, ctx.app.protectedViews ?? [])) {
        throw new BridgeError('not_found');
      }

      // Dynamic import outside Dexie transaction so the transaction stays synchronous.
      // `inboxNoteBody` parses the AST via `isSafeInboxMarkdown` (refusing escaped
      // `pn\:img\/` and HTML-entity schemes), and defanging raw `pn:img/`/`pn:file/`
      // prevents `extractImageIds` (`gcOnNoteDelete`) from seeing fake refs in `fencedText`.
      const { inboxNoteBody } = await import('@notes/clipper');
      const cleanedMarkdown = markdown.replace(BLOB_SCHEME_RE, 'pn-ref/');
      const body = inboxNoteBody(cleanedMarkdown);
      if (body === null) throw new BridgeError('too_large');

      ctx.host.assertAlive(ctx.req);
      let created: LocalNote | null = null;
      await db.transaction('rw', db.notes, db.kv, async () => {
        const { app, settings } = await ctx.host.livePolicy(ctx.req);
        if (
          !folderInScope(folderId, settings, app.folders) ||
          (params.folder == null && folderId !== settings.home) ||
          inSection({ type: 'note', trashed: 0 }, app.protectedViews ?? [])
        ) throw new BridgeError('not_found');
        created = await createNote(title, body, tags, false, 'note', folderId, { counted: false });
        await finishNoteAccess(ctx, [created], folderId);
      });

      ctx.host.recordCommittedWrite(ctx);
      await ctx.host.afterWrite();
      const note = created!;
      return {
        noteId: note.id,
        title: note.title,
        tags: note.tags,
        folder: await replyFolder(ctx, [note.id], folderId),
        rev: bodyRev(note.body),
        bytes: utf8Bytes(note.body),
        via: 'app',
      };
    },
  },
  {
    method: 'notes.move',
    needs: 'organize',
    handler: async (params, ctx) => {
      const ids = asStringArray(params.ids);
      const to = asString(params.to);
      if (!ids || ids.length === 0 || ids.length > BRIDGE_MAX_BATCH_IDS || to === null) {
        throw new BridgeError('bad_request');
      }
      const uniqueIds = [...new Set(ids)];
      const targetFolder = resolveFolderParam(to, ctx.settings, ctx.app.folders, allowedFolderIds(ctx.settings, ctx.app.folders));
      ctx.host.checkWriteRate(ctx.now, 1);

      ctx.host.assertAlive(ctx.req);
      const failed: string[] = [];
      await db.transaction('rw', db.notes, db.kv, async () => {
        const fetched = await db.notes.bulkGet(uniqueIds);
        const { app, settings } = await ctx.host.livePolicy(ctx.req);
        const allowed = allowedFolderIds(settings, app.folders);
        const protectedViews = app.protectedViews ?? [];
        if (!folderInScope(targetFolder, settings, app.folders, allowed)) throw new BridgeError('not_found');
        const live: LocalNote[] = [];
        for (let i = 0; i < uniqueIds.length; i++) {
          const row = fetched[i];
          if (!row || !usableNote(row, settings, app.folders, protectedViews, allowed)) {
            failed.push(uniqueIds[i]!);
          } else {
            live.push(row);
          }
        }
        if (failed.length > 0) throw new BridgeError('not_found', { ids: failed });
        for (const row of live) {
          if ((row.folderId ?? null) === targetFolder) continue;
          await db.notes.update(row.id, {
            folderId: targetFolder,
            updatedAt: nextStamp(row.updatedAt),
            editedAt: row.editedAt ?? row.updatedAt,
            dirty: 1,
          });
        }
        await finishNoteAccess(ctx, live, targetFolder);
      });

      ctx.host.recordCommittedWrite(ctx);
      await ctx.host.afterWrite();
      return { ids: uniqueIds, folder: await replyFolder(ctx, uniqueIds, targetFolder) };
    },
  },
  {
    method: 'notes.tag',
    needs: 'organize',
    handler: async (params, ctx) => {
      const ids = asStringArray(params.ids);
      const addRaw = params.add === undefined ? [] : asStringArray(params.add);
      const removeRaw = params.remove === undefined ? [] : asStringArray(params.remove);
      if (!ids || ids.length === 0 || ids.length > BRIDGE_MAX_BATCH_IDS || !addRaw || !removeRaw) {
        throw new BridgeError('bad_request');
      }
      const addTags = [...new Set(addRaw.map(normalizeTag).filter(Boolean))];
      const removeLower = new Set(removeRaw.map((t) => normalizeTag(t).toLowerCase()).filter(Boolean));
      if (addTags.length === 0 && removeLower.size === 0) throw new BridgeError('bad_request');

      const uniqueIds = [...new Set(ids)];
      ctx.host.checkWriteRate(ctx.now, 1);

      ctx.host.assertAlive(ctx.req);
      const inlineKept = new Set<string>();
      await db.transaction('rw', db.notes, db.kv, async () => {
        const fetched = await db.notes.bulkGet(uniqueIds);
        const { app, settings } = await ctx.host.livePolicy(ctx.req);
        const allowed = allowedFolderIds(settings, app.folders);
        const protectedViews = app.protectedViews ?? [];
        const failed: string[] = [];
        const updates: { row: LocalNote; nextTags: string[] }[] = [];
        for (let i = 0; i < uniqueIds.length; i++) {
          const row = fetched[i];
          if (!row || !usableNote(row, settings, app.folders, protectedViews, allowed)) {
            failed.push(uniqueIds[i]!);
            continue;
          }
          // Check inline tags that the caller asked to remove (cannot remove inline tags, 3.2).
          if (removeLower.size > 0) {
            for (const inTag of extractInlineTags(row.body)) {
              if (removeLower.has(inTag.toLowerCase())) inlineKept.add(inTag);
            }
          }
          const seen = new Set<string>();
          const nextTags: string[] = [];
          for (const raw of row.tags ?? []) {
            const t = normalizeTag(raw);
            if (!t) continue;
            const k = t.toLowerCase();
            if (removeLower.has(k) || seen.has(k)) continue;
            seen.add(k);
            nextTags.push(t);
          }
          for (const t of addTags) {
            const k = t.toLowerCase();
            if (seen.has(k)) continue;
            seen.add(k);
            nextTags.push(t);
          }
          if (nextTags.length > BRIDGE_MAX_TAGS_PER_NOTE) {
            throw new BridgeError('bad_request', { ids: [row.id], message: 'A note holds 20 tags at most.' });
          }
          updates.push({ row, nextTags });
        }
        if (failed.length > 0) throw new BridgeError('not_found', { ids: failed });
        for (const { row, nextTags } of updates) {
          if (JSON.stringify(row.tags ?? []) === JSON.stringify(nextTags)) continue;
          await db.notes.update(row.id, {
            tags: nextTags,
            updatedAt: nextStamp(row.updatedAt),
            editedAt: row.editedAt ?? row.updatedAt,
            dirty: 1,
          });
        }
        await finishNoteAccess(ctx, updates.map(({ row }) => row));
      });

      ctx.host.recordCommittedWrite(ctx);
      await ctx.host.afterWrite();
      return { ids: uniqueIds, ...(inlineKept.size ? { inline: [...inlineKept] } : {}) };
    },
  },
  {
    method: 'notes.edit',
    needs: 'edit',
    handler: async (params, ctx) => {
      const id = asString(params.id)?.trim();
      const markdown = asString(params.markdown);
      const mode = params.mode === 'append' ? 'append' : params.mode === undefined || params.mode === 'replace' ? 'replace' : null;
      const base = params.base === undefined ? undefined : asString(params.base);
      if (!id || markdown === null || !mode) throw new BridgeError('bad_request');
      if (mode === 'replace' && (!base || base.length !== 16)) throw new BridgeError('bad_request');
      if (mode === 'append' && !markdown.trim()) throw new BridgeError('bad_request');
      if (utf8Bytes(markdown) > BRIDGE_MAX_BODY_BYTES) throw new BridgeError('too_large');

      ctx.host.checkWriteRate(ctx.now, 1);

      // Flush any leftover typing buffer for a closed note (5.5 step 1).
      if (!ctx.host.cb.openNoteIds().has(id) && ctx.host.cb.hasBufferedTyping(id)) {
        ctx.host.cb.flushEditingBody();
      }

      // Dynamic import outside the Dexie transaction.
      const { editKeeps, appendKeeps } = await import('@notes/clipper');

      ctx.host.assertAlive(ctx.req);
      let beforeRow: LocalNote | undefined;
      let nextBody = '';
      let nextRev = '';

      await db.transaction('rw', db.notes, db.replacedCopies, db.kv, async () => {
        const row = await db.notes.get(id);
        const { app, settings } = await ctx.host.livePolicy(ctx.req);
        const allowed = allowedFolderIds(settings, app.folders);
        const protectedViews = app.protectedViews ?? [];
        if (!row || !usableNote(row, settings, app.folders, protectedViews, allowed)) {
          throw new BridgeError('not_found');
        }
        // Check open/buffered state AFTER usableNote so out-of-scope or protected
        // open notes still answer `not_found` (section 3.3, L14).
        if (ctx.host.cb.openNoteIds().has(id) || ctx.host.cb.hasBufferedTyping(id)) {
          throw new BridgeError('in_use');
        }
        if (row.locked === 1) throw new BridgeError('read_only');
        const currentRev = bodyRev(row.body);
        if (mode === 'replace' && currentRev !== base) {
          throw new BridgeError('conflict', { rev: currentRev });
        }

        if (mode === 'replace') {
          if (!editKeeps(row.body, markdown)) throw new BridgeError('bad_markdown');
          nextBody = markdown;
        } else {
          const check = appendKeeps(row.body, markdown);
          if (!check.ok) throw new BridgeError('bad_markdown');
          nextBody = check.joined;
        }

        beforeRow = { ...row };
        nextRev = await writeBridgeNoteBody(ctx.host.cb.account, row, nextBody, ctx.now);
        await finishNoteAccess(ctx, [row]);
      });

      // Step 7: server version schedule + UI refresh + sync.
      ctx.host.recordCommittedWrite(ctx);
      ctx.host.cb.recordEdit(id, beforeRow, nextBody);
      await ctx.host.afterWrite();
      return { id, rev: nextRev, bytes: utf8Bytes(nextBody) };
    },
  },
  {
    method: 'notes.trash',
    needs: 'trash',
    handler: async (params, ctx) => {
      const ids = asStringArray(params.ids);
      if (!ids || ids.length === 0 || ids.length > BRIDGE_MAX_BATCH_IDS) throw new BridgeError('bad_request');
      const uniqueIds = [...new Set(ids)];
      if (uniqueIds.length > BRIDGE_TRASH_PER_10_MIN) {
        throw new BridgeError('rate_limited', { message: BRIDGE_TRASH_SPLIT });
      }

      ctx.host.checkWriteRate(ctx.now, 1);
      ctx.host.checkTrashRate(ctx.now, uniqueIds.length);

      ctx.host.assertAlive(ctx.req);
      await db.transaction('rw', db.notes, db.kv, async () => {
        const fetched = await db.notes.bulkGet(uniqueIds);
        const { app, settings } = await ctx.host.livePolicy(ctx.req);
        const allowed = allowedFolderIds(settings, app.folders);
        const protectedViews = app.protectedViews ?? [];
        const open = ctx.host.cb.openNoteIds();
        const notFound: string[] = [];
        const openHit: string[] = [];
        const readOnly: string[] = [];
        const live: LocalNote[] = [];
        for (let i = 0; i < uniqueIds.length; i++) {
          const row = fetched[i];
          // A trashed row lands in the Trash: refuse it there too when the
          // Trash is a protected section (plan L6).
          if (
            !row ||
            !usableNote(row, settings, app.folders, protectedViews, allowed) ||
            inSection({ type: row.type, trashed: 1 }, protectedViews)
          ) {
            notFound.push(uniqueIds[i]!);
          } else if (open.has(row.id)) {
            openHit.push(row.id);
          } else if (row.locked === 1) {
            readOnly.push(uniqueIds[i]!);
          } else {
            live.push(row);
          }
        }
        if (notFound.length > 0) throw new BridgeError('not_found', { ids: notFound });
        if (openHit.length > 0) throw new BridgeError('in_use', { ids: openHit });
        if (readOnly.length > 0) throw new BridgeError('read_only', { ids: readOnly });
        for (const row of live) {
          await db.notes.update(row.id, {
            trashed: 1,
            updatedAt: nextStamp(row.updatedAt),
            editedAt: row.editedAt ?? row.updatedAt,
            dirty: 1,
          });
        }
        await finishNoteAccess(ctx, live);
      });

      ctx.host.recordCommittedWrite(ctx);
      ctx.host.recordTrashRate(ctx.now, uniqueIds.length);
      await ctx.host.afterWrite();
      return { ids: uniqueIds };
    },
  },
  {
    method: 'notes.restore',
    needs: 'trash',
    handler: async (params, ctx) => {
      const ids = asStringArray(params.ids);
      if (!ids || ids.length === 0 || ids.length > BRIDGE_MAX_BATCH_IDS) throw new BridgeError('bad_request');
      const uniqueIds = [...new Set(ids)];
      ctx.host.checkWriteRate(ctx.now, 1);

      ctx.host.assertAlive(ctx.req);
      await db.transaction('rw', db.notes, db.kv, async () => {
        const fetched = await db.notes.bulkGet(uniqueIds);
        const { app, settings } = await ctx.host.livePolicy(ctx.req);
        const allowed = allowedFolderIds(settings, app.folders);
        const protectedViews = app.protectedViews ?? [];
        const notFound: string[] = [];
        const rows: LocalNote[] = [];
        for (let i = 0; i < uniqueIds.length; i++) {
          const row = fetched[i];
          if (!row || !restorableNote(row, settings, app.folders, protectedViews, allowed)) {
            notFound.push(uniqueIds[i]!);
          } else {
            rows.push(row);
          }
        }
        if (notFound.length > 0) throw new BridgeError('not_found', { ids: notFound });
        for (const row of rows) {
          await db.notes.update(row.id, {
            trashed: 0,
            updatedAt: nextStamp(row.updatedAt),
            editedAt: row.editedAt ?? row.updatedAt,
            dirty: 1,
          });
        }
        await finishNoteAccess(ctx, rows);
      });

      ctx.host.recordCommittedWrite(ctx);
      await ctx.host.afterWrite();
      return { ids: uniqueIds };
    },
  },
];
