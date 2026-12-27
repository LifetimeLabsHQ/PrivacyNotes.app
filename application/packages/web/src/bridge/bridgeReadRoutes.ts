import { readableTask, taskReading, taskWire, checkTaskReply } from './bridgeTaskRoutes';
import { db, type LocalNote } from '../db';
import { folderNamePath, type FolderDef } from '../folders';
import { effectiveNoteTags, extractInlineTags, noteHasTag } from '../inlineTags';
import { getNote } from '../notesRepo';
import { deriveExcerpt, editedAtOf } from '../notesViewUtils';
import {
  asString,
  bodyRev,
  BridgeError,
  resolveFolderParam,
  utf8Bytes,
  wireFolder,
  type CallCtx,
} from './bridgeHostShared';
import {
  BRIDGE_DEFAULT_PAGE_SIZE,
  BRIDGE_MAX_PAGE_SIZE,
  BRIDGE_PREVIEW_CHARS,
} from './bridgeLimits';
import {
  allowedFolderIds,
  restorableNote,
  usableNote,
  type BridgeRoute,
} from './bridgePolicy';

function wireNoteBase(n: LocalNote, folders: readonly FolderDef[]) {
  return {
    id: n.id,
    title: n.title,
    type: n.type ?? 'note',
    tags: [...(n.tags ?? [])],
    inlineTags: n.type === 'taskItem' ? [] : extractInlineTags(n.body),
    ...(n.type === 'taskItem' && { task: taskWire(n) }),
    folder: wireFolder(n.folderId ?? null, folders),
    createdAt: n.createdAt,
    editedAt: editedAtOf(n),
    rev: bodyRev(n.body),
    readOnly: n.locked === 1,
    pinned: n.starred === 1,
    archived: n.archived === 1,
    trashed: n.trashed === 1,
  };
}

function wireListRow(n: LocalNote, folders: readonly FolderDef[]) {
  const preview = (n.type === 'taskItem' ? taskReading(n) : deriveExcerpt(n, true)).slice(0, BRIDGE_PREVIEW_CHARS);
  return {
    ...wireNoteBase(n, folders),
    preview,
    bytes: utf8Bytes(n.body),
  };
}

function wireFullNote(n: LocalNote, folders: readonly FolderDef[], images: { id: string; alt: string }[]) {
  return {
    ...wireNoteBase(n, folders),
    markdown: n.body,
    images,
  };
}

// The one order of `notes.list` and `notes.search`: newest edit first
// (`editedAt`, else `updatedAt`), then id. It reads only each row's own stamps.
function newestEditFirst(notes: readonly LocalNote[]): LocalNote[] {
  return [...notes].sort((a, b) => {
    const cmp = editedAtOf(b).localeCompare(editedAtOf(a));
    return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
  });
}

export const BRIDGE_READ_ROUTES: readonly BridgeRoute<CallCtx>[] = [
  {
    method: 'status',
    needs: 'none',
    handler: async (_params, ctx) => {
      const allowed = ctx.settings.on ? allowedFolderIds(ctx.settings, ctx.app.folders) : [];
      const mutable = ctx.app.folders as FolderDef[];
      return {
        account: ctx.settings.on ? ctx.host.cb.account.slice(0, 8) : '',
        on: ctx.settings.on,
        home: ctx.settings.on ? wireFolder(ctx.settings.home, ctx.app.folders) : null,
        scope: {
          all: ctx.settings.scope.all,
          unfiled: ctx.settings.scope.unfiled,
          folders: [...allowed].map((id) => ({ id, path: folderNamePath(mutable, id).join('/') })),
        },
        can: { read: ctx.settings.on, ...ctx.settings.can },
      };
    },
  },
  {
    method: 'folders.list',
    needs: 'read',
    handler: async (_params, ctx) => {
      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const mutable = ctx.app.folders as FolderDef[];
      const folders = ctx.app.folders
        .filter((f) => allowed.has(f.id))
        .map((f) => ({
          id: f.id,
          name: f.name,
          parentId: f.parentId,
          path: folderNamePath(mutable, f.id).join('/'),
        }))
        .sort((a, b) => a.path.localeCompare(b.path) || a.id.localeCompare(b.id));
      await ctx.host.logAction(ctx, 'folders.list', [], 'ok', folders.length);
      return {
        folders,
        unfiled: ctx.settings.scope.all || ctx.settings.scope.unfiled,
      };
    },
  },
  {
    method: 'tags.list',
    needs: 'read',
    handler: async (_params, ctx) => {
      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const protectedViews = ctx.app.protectedViews ?? [];
      const candidateIds = ctx.host.cb.candidateNotes().map((n) => n.id);
      const counts = new Map<string, number>();
      for (let i = 0; i < candidateIds.length; i += 200) {
        const rows = await db.notes.bulkGet(candidateIds.slice(i, i + 200));
        for (const row of rows) {
          if (!row || !usableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed)) continue;
          for (const tag of effectiveNoteTags(row)) {
            counts.set(tag, (counts.get(tag) ?? 0) + 1);
          }
        }
      }
      const tags = [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([tag, count]) => ({ tag, count }));
      await ctx.host.logAction(ctx, 'tags.list', [], 'ok', tags.length);
      return { tags };
    },
  },
  {
    method: 'notes.read',
    needs: 'read',
    handler: async (params, ctx) => {
      const id = asString(params.id)?.trim();
      if (!id) throw new BridgeError('bad_request');
      const row = await getNote(id);
      const protectedViews = ctx.app.protectedViews ?? [];
      if (row && readableTask(row, ctx)) {
        await ctx.host.logAction(ctx, 'notes.read', [row.id], 'ok', 1);
        await checkTaskReply(ctx, [{ id: row.id, rev: bodyRev(row.body) }]);
        return { ...wireNoteBase(row, ctx.app.folders), task: taskWire(row, true), markdown: taskReading(row), images: [] };
      }
      if (!row || !usableNote(row, ctx.settings, ctx.app.folders, protectedViews)) {
        throw new BridgeError('not_found');
      }
      const { extractLiveImages } = await import('@notes/clipper');
      await ctx.host.logAction(ctx, 'notes.read', [row.id], 'ok', 1);
      return wireFullNote(row, ctx.app.folders, extractLiveImages(row.body));
    },
  },
  {
    method: 'notes.list',
    needs: 'read',
    handler: async (params, ctx) => {
      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const protectedViews = ctx.app.protectedViews ?? [];
      const wantTrashed = params.trashed === true;
      const wantArchived = params.archived === true;
      const rawLimit = typeof params.limit === 'number' && Number.isFinite(params.limit) ? Math.floor(params.limit) : BRIDGE_DEFAULT_PAGE_SIZE;
      if (rawLimit < 1 || rawLimit > BRIDGE_MAX_PAGE_SIZE) throw new BridgeError('bad_request');
      const limit = rawLimit;
      const cursor = asString(params.cursor) ?? null;

      let filterFolderSet: Set<string> | null | undefined;
      if (params.folder !== undefined && params.folder !== null) {
        const fStr = asString(params.folder);
        if (fStr === null) throw new BridgeError('bad_request');
        const resolved = resolveFolderParam(fStr, ctx.settings, ctx.app.folders, allowed);
        if (resolved === null) {
          filterFolderSet = null; // explicitly unfiled
        } else {
          filterFolderSet = allowedFolderIds({ ...ctx.settings, scope: { all: false, unfiled: false, folders: [resolved] } }, ctx.app.folders);
        }
      }
      const filterTag = params.tag !== undefined && params.tag !== null ? asString(params.tag) : null;
      if (params.tag !== undefined && params.tag !== null && filterTag === null) throw new BridgeError('bad_request');
      const filterType = params.type !== undefined && params.type !== null ? asString(params.type) : null;
      if (params.type !== undefined && params.type !== null && filterType === null) throw new BridgeError('bad_request');

      if (params.completed !== undefined && (filterType !== 'taskItem' || typeof params.completed !== 'boolean')) {
        throw new BridgeError('bad_request');
      }
      const candidates = newestEditFirst(ctx.host.cb.candidateNotes());

      const matchesRow = (row: LocalNote): boolean => {
        const ok = wantTrashed
          ? restorableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed)
          : usableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed) ||
            readableTask(row, ctx, params.completed === true, allowed);
        if (!ok) return false;
        if (!wantArchived && row.archived === 1) return false;
        if (filterFolderSet === null && (row.folderId ?? null) !== null) return false;
        if (filterFolderSet && (!row.folderId || !filterFolderSet.has(row.folderId))) return false;
        if (filterTag && !noteHasTag(row.type === 'taskItem' ? { ...row, body: '' } : row, filterTag)) return false;
        if (filterType && (row.type ?? 'note') !== filterType) return false;
        return true;
      };

      let startIdx = 0;
      if (cursor) {
        // Validate cursor against the live DB row and same filter so hidden,
        // protected, or out-of-scope note ids return the same `bad_request` as
        // nonexistent ids (section 3.3).
        const cursorRow = await db.notes.get(cursor);
        if (!cursorRow || !matchesRow(cursorRow)) throw new BridgeError('bad_request');
        const pos = candidates.findIndex((n) => n.id === cursor);
        if (pos < 0) throw new BridgeError('bad_request');
        startIdx = pos + 1;
      }

      const rows: ReturnType<typeof wireListRow>[] = [];
      let nextCursor: string | null = null;
      // Read stored rows in chunks and apply policy BEFORE limit; stop immediately
      // once we see one matching row past the page (section 5.4).
      for (let i = startIdx; i < candidates.length && nextCursor === null; i += 100) {
        const slice = candidates.slice(i, i + 100).map((n) => n.id);
        const fetched = await db.notes.bulkGet(slice);
        for (const row of fetched) {
          if (!row || !matchesRow(row)) continue;
          if (rows.length === limit) {
            nextCursor = rows[rows.length - 1]!.id;
            break;
          }
          rows.push(wireListRow(row, ctx.app.folders));
        }
      }

      await ctx.host.logAction(ctx, 'notes.list', [], 'ok', rows.length);
      await checkTaskReply(ctx, rows.filter(n => n.type === 'taskItem'));
      return { notes: rows, nextCursor };
    },
  },
  {
    method: 'notes.search',
    needs: 'read',
    handler: async (params, ctx) => {
      const query = asString(params.query)?.trim();
      if (!query) throw new BridgeError('bad_request');
      const wantArchived = params.archived === true;
      const rawLimit = typeof params.limit === 'number' && Number.isFinite(params.limit) ? Math.floor(params.limit) : BRIDGE_DEFAULT_PAGE_SIZE;
      if (rawLimit < 1 || rawLimit > BRIDGE_MAX_PAGE_SIZE) throw new BridgeError('bad_request');
      const limit = rawLimit;

      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const protectedViews = ctx.app.protectedViews ?? [];
      // The hits are a set only: the index scores every note in the vault, so
      // its order would tell a caller about rows outside the scope.
      const all = ctx.host.cb.candidateNotes();
      const hits = new Set(ctx.host.cb.searchCandidates(query, all));
      const hitIds = newestEditFirst(all.filter((n) => hits.has(n.id))).map((n) => n.id);

      const rows: ReturnType<typeof wireListRow>[] = [];
      for (let i = 0; i < hitIds.length && rows.length < limit; i += 100) {
        const fetched = await db.notes.bulkGet(hitIds.slice(i, i + 100));
        for (const row of fetched) {
          if (!row) continue;
          if (!usableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed) && !readableTask(row, ctx, false, allowed)) continue;
          if (!wantArchived && row.archived === 1) continue;
          rows.push(wireListRow(row, ctx.app.folders));
          if (rows.length >= limit) break;
        }
      }

      await ctx.host.logAction(ctx, 'notes.search', [], 'ok', rows.length);
      await checkTaskReply(ctx, rows.filter(n => n.type === 'taskItem'));
      return { notes: rows };
    },
  },
];
