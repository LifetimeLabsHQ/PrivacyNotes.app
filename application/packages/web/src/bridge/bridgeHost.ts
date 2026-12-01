/**
 * Web-view host for the local CLI/MCP desktop bridge (GitHub #1035).
 *
 * Runs requests pulled from Rust strictly one at a time, enforces live policy
 * against stored rows inside each database transaction, keeps pre-burst History
 * backups, enforces rate limits, records the sealed activity log, and triggers
 * UI refresh + sync after every write.
 *
 * Spec: docs/internal/plans/cli-local-access.md (sections 3 and 5)
 */
import { hashHex, inboxNoteTitle } from '@notes/shared/extension';
import { db, type LocalNote } from '../db';
import { folderNamePath, type FolderDef } from '../folders';
import { effectiveNoteTags, extractInlineTags, noteHasTag } from '../inlineTags';
import { createNote, getNote, nextStamp, normalizeTag, updateNoteFrom } from '../notesRepo';
import { deriveExcerpt, editedAtOf } from '../notesViewUtils';
import { keepCurrentText } from '../replacedCopies';
import { loadLocalSettings } from '../userSettings';
import type { UserSettings } from '../userSettingsShape';
import {
  BRIDGE_DEFAULT_PAGE_SIZE,
  BRIDGE_MAX_BATCH_IDS,
  BRIDGE_MAX_BODY_BYTES,
  BRIDGE_MAX_PAGE_SIZE,
  BRIDGE_MAX_TAGS_PER_NOTE,
  BRIDGE_PREVIEW_CHARS,
  BRIDGE_TRASH_PER_10_MIN,
  BRIDGE_WRITES_PER_MINUTE,
} from './bridgeLimits';
import {
  listenBridgePending,
  listenBridgeStopped,
  onBridgeStopping,
  replyBridgeRequest,
  startBridge,
  stopBridge,
  takeBridgeRequests,
  type BridgePendingRequest,
} from './bridgeNative';
import {
  actionAllowed,
  allowedFolderIds,
  buildBridgeRouter,
  effectiveBridgeSettings,
  folderInScope,
  restorableNote,
  usableNote,
  type BridgeRoute,
  type BridgeSettings,
} from './bridgePolicy';
import {
  appendBridgeLog,
  readBridgeRevs,
  readBridgeSettings,
  writeBridgeRevs,
} from './bridgeStore';

const utf8 = new TextEncoder();
const utf8Bytes = (s: string): number => utf8.encode(s).length;

/** Synchronous 16-hex SHA-256 revision tag of a note body (section 3.2). */
export function bodyRev(body: string): string {
  return hashHex(utf8.encode(body)).slice(0, 16);
}

/** Structured refusal returned as `{ ok: false, error: { code, ...extra } }`. */
class BridgeError extends Error {
  constructor(
    readonly code: string,
    readonly extra?: Record<string, unknown>,
  ) {
    super(code);
  }
}

export interface BridgeHostCallbacks {
  account: string;
  isPro: () => boolean;
  /** True once the first local read finished and the search index is built (5.2). */
  isReady: () => boolean;
  /** The notes array the last `refresh()` loaded, used only as candidate ids (5.4). */
  candidateNotes: () => LocalNote[];
  /** Shared list search returning candidate ids in relevance order (5.4). */
  searchCandidates: (query: string, notes: LocalNote[]) => string[];
  /** Reload notes from IndexedDB into React state and return the loaded array. */
  refresh: () => Promise<LocalNote[]>;
  scheduleSync: () => void;
  /** Ids of notes currently shown in the main pane or side pane (5.5 step 1). */
  openNoteIds: () => Set<string>;
  /** True when `editingBodyRef` holds buffered typing for `id`. */
  hasBufferedTyping: (id: string) => boolean;
  flushEditingBody: () => void;
  recordEdit: (id: string, before: LocalNote | undefined, bodyAfter?: string) => void;
  /** Read current synced settings (defaults to `loadLocalSettings()`). */
  readAppSettings?: () => Pick<UserSettings, 'folders' | 'protectedViews'>;
  now?: () => number;
  onStopped?: () => void;
  onActivity?: () => void;
}

interface CallCtx {
  host: BridgeHost;
  req: BridgePendingRequest;
  app: Pick<UserSettings, 'folders' | 'protectedViews'>;
  settings: BridgeSettings;
  now: number;
}

function asString(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function asStringArray(v: unknown): string[] | null {
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) return null;
  return v as string[];
}

function resolveFolderParam(
  raw: string,
  settings: BridgeSettings,
  folders: readonly FolderDef[],
  allowed: ReadonlySet<string>,
): string | null {
  const trimmed = raw.trim();
  if (trimmed === '/' || trimmed === '') {
    if (!folderInScope(null, settings, folders, allowed)) throw new BridgeError('not_found');
    return null;
  }
  // Exact folder id first.
  if (folders.some((f) => f.id === trimmed)) {
    if (!allowed.has(trimmed)) throw new BridgeError('not_found');
    return trimmed;
  }
  // Match by full folder path among in-scope folders only.
  const norm = trimmed.replace(/^\/+|\/+$/g, '');
  const mutable = folders as FolderDef[];
  const inScopeFolders = folders.filter((f) => allowed.has(f.id));
  const exact = inScopeFolders.filter((f) => folderNamePath(mutable, f.id).join('/') === norm);
  if (exact.length === 1) return exact[0]!.id;
  if (exact.length > 1) {
    throw new BridgeError('bad_request', { message: 'More than one folder has that path; use the folder id.' });
  }
  const lower = norm.toLowerCase();
  const ci = inScopeFolders.filter((f) => folderNamePath(mutable, f.id).join('/').toLowerCase() === lower);
  if (ci.length === 1) return ci[0]!.id;
  if (ci.length > 1) {
    throw new BridgeError('bad_request', { message: 'More than one folder has that path; use the folder id.' });
  }
  throw new BridgeError('not_found');
}

function wireFolder(folderId: string | null, folders: readonly FolderDef[]): { id: string | null; path: string } {
  if (!folderId) return { id: null, path: '' };
  const path = folderNamePath(folders as FolderDef[], folderId).join('/');
  if (!path) return { id: null, path: '' };
  return { id: folderId, path };
}

function wireNoteBase(n: LocalNote, folders: readonly FolderDef[]) {
  return {
    id: n.id,
    title: n.title,
    type: n.type ?? 'note',
    tags: [...(n.tags ?? [])],
    inlineTags: extractInlineTags(n.body),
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
  const preview = deriveExcerpt(n, true).slice(0, BRIDGE_PREVIEW_CHARS);
  return {
    ...wireNoteBase(n, folders),
    preview,
    bytes: utf8Bytes(n.body),
  };
}

function wireFullNote(n: LocalNote, folders: readonly FolderDef[]) {
  return {
    ...wireNoteBase(n, folders),
    markdown: n.body,
  };
}

const ROUTES: readonly BridgeRoute<CallCtx>[] = [
  {
    method: 'status',
    needs: 'none',
    handler: async (_params, ctx) => {
      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const mutable = ctx.app.folders as FolderDef[];
      return {
        account: ctx.host.cb.account.slice(0, 8),
        on: ctx.settings.on,
        home: wireFolder(ctx.settings.home, ctx.app.folders),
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
      if (!row || !usableNote(row, ctx.settings, ctx.app.folders, protectedViews)) {
        throw new BridgeError('not_found');
      }
      await ctx.host.logAction(ctx, 'notes.read', [row.id], 'ok', 1);
      return wireFullNote(row, ctx.app.folders);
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

      // Candidates sorted newest edit first (`editedAt`, else `updatedAt`), tie-break by id.
      const candidates = [...ctx.host.cb.candidateNotes()].sort((a, b) => {
        const cmp = editedAtOf(b).localeCompare(editedAtOf(a));
        return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
      });

      const matchesRow = (row: LocalNote): boolean => {
        const ok = wantTrashed
          ? restorableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed)
          : usableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed);
        if (!ok) return false;
        if (!wantArchived && row.archived === 1) return false;
        if (filterFolderSet === null && (row.folderId ?? null) !== null) return false;
        if (filterFolderSet && (!row.folderId || !filterFolderSet.has(row.folderId))) return false;
        if (filterTag && !noteHasTag(row, filterTag)) return false;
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
      const hitIds = ctx.host.cb.searchCandidates(query, ctx.host.cb.candidateNotes());

      const rows: ReturnType<typeof wireListRow>[] = [];
      for (let i = 0; i < hitIds.length && rows.length < limit; i += 100) {
        const fetched = await db.notes.bulkGet(hitIds.slice(i, i + 100));
        for (const row of fetched) {
          if (!row) continue;
          if (!usableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed)) continue;
          if (!wantArchived && row.archived === 1) continue;
          rows.push(wireListRow(row, ctx.app.folders));
          if (rows.length >= limit) break;
        }
      }

      await ctx.host.logAction(ctx, 'notes.search', [], 'ok', rows.length);
      return { notes: rows };
    },
  },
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

      // Dynamic import outside Dexie transaction so the transaction stays synchronous.
      const { inboxNoteBody } = await import('@notes/clipper');
      const body = inboxNoteBody(markdown);
      if (body === null) throw new BridgeError('too_large');

      ctx.host.assertAlive(ctx.req);
      let created: LocalNote | null = null;
      await db.transaction('rw', db.notes, db.kv, async () => {
        created = await createNote(title, body, tags, false, 'note', folderId, { counted: false });
        await appendBridgeLog(ctx.host.cb.account, {
          at: new Date(ctx.now).toISOString(),
          method: 'notes.create',
          ids: [created.id],
          outcome: 'ok',
          client: ctx.req.client,
        });
      });

      ctx.host.recordWriteRate(ctx.now, 1);
      await ctx.host.afterWrite();
      const note = created!;
      return {
        noteId: note.id,
        title: note.title,
        tags: note.tags,
        folder: wireFolder(note.folderId ?? null, ctx.app.folders),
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
      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const protectedViews = ctx.app.protectedViews ?? [];
      const targetFolder = resolveFolderParam(to, ctx.settings, ctx.app.folders, allowed);
      ctx.host.checkWriteRate(ctx.now, 1);

      ctx.host.assertAlive(ctx.req);
      const failed: string[] = [];
      await db.transaction('rw', db.notes, db.kv, async () => {
        const fetched = await db.notes.bulkGet(uniqueIds);
        const live: LocalNote[] = [];
        for (let i = 0; i < uniqueIds.length; i++) {
          const row = fetched[i];
          if (!row || !usableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed)) {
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
        await appendBridgeLog(ctx.host.cb.account, {
          at: new Date(ctx.now).toISOString(),
          method: 'notes.move',
          ids: uniqueIds,
          outcome: 'ok',
          client: ctx.req.client,
        });
      });

      ctx.host.recordWriteRate(ctx.now, 1);
      await ctx.host.afterWrite();
      return { ids: uniqueIds, folder: wireFolder(targetFolder, ctx.app.folders) };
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
      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const protectedViews = ctx.app.protectedViews ?? [];
      ctx.host.checkWriteRate(ctx.now, 1);

      ctx.host.assertAlive(ctx.req);
      const inlineKept = new Set<string>();
      await db.transaction('rw', db.notes, db.kv, async () => {
        const fetched = await db.notes.bulkGet(uniqueIds);
        const failed: string[] = [];
        const updates: { row: LocalNote; nextTags: string[] }[] = [];
        for (let i = 0; i < uniqueIds.length; i++) {
          const row = fetched[i];
          if (!row || !usableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed)) {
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
        await appendBridgeLog(ctx.host.cb.account, {
          at: new Date(ctx.now).toISOString(),
          method: 'notes.tag',
          ids: uniqueIds,
          outcome: 'ok',
          client: ctx.req.client,
        });
      });

      ctx.host.recordWriteRate(ctx.now, 1);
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
      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const protectedViews = ctx.app.protectedViews ?? [];

      ctx.host.assertAlive(ctx.req);
      let beforeRow: LocalNote | undefined;
      let nextBody = '';
      let nextRev = '';

      await db.transaction('rw', db.notes, db.replacedCopies, db.kv, async () => {
        const row = await db.notes.get(id);
        if (!row || !usableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed)) {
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
        if (nextBody !== row.body) {
          // Step 5: keep pre-burst History copy unless the row's body is already the
          // bridge's own last write (durable in `bridgeRevs`, 5.5 step 5).
          const revs = await readBridgeRevs(ctx.host.cb.account, ctx.now);
          if (revs[id]?.rev !== currentRev) {
            await keepCurrentText(row, ctx.now, { by: 'bridge' });
          }

          // Step 6: write via updateNoteFrom (joins this transaction; counted: false
          // so agent edits are never booked as the person's writing stats).
          const written = await updateNoteFrom(id, () => ({ body: nextBody }), { counted: false });
          if (!written) throw new BridgeError('read_only');

          nextRev = bodyRev(nextBody);
          revs[id] = { rev: nextRev, at: ctx.now };
          await writeBridgeRevs(ctx.host.cb.account, revs, ctx.now);
        } else {
          nextRev = currentRev;
        }
        await appendBridgeLog(ctx.host.cb.account, {
          at: new Date(ctx.now).toISOString(),
          method: 'notes.edit',
          ids: [id],
          outcome: 'ok',
          client: ctx.req.client,
        });
      });

      // Step 7: server version schedule + UI refresh + sync.
      ctx.host.recordWriteRate(ctx.now, 1);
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

      ctx.host.checkWriteRate(ctx.now, 1);
      ctx.host.checkTrashRate(ctx.now, uniqueIds.length);

      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const protectedViews = ctx.app.protectedViews ?? [];

      ctx.host.assertAlive(ctx.req);
      await db.transaction('rw', db.notes, db.kv, async () => {
        const fetched = await db.notes.bulkGet(uniqueIds);
        const open = ctx.host.cb.openNoteIds();
        const notFound: string[] = [];
        const openHit: string[] = [];
        const readOnly: string[] = [];
        const live: LocalNote[] = [];
        for (let i = 0; i < uniqueIds.length; i++) {
          const row = fetched[i];
          if (!row || !usableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed)) {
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
        await appendBridgeLog(ctx.host.cb.account, {
          at: new Date(ctx.now).toISOString(),
          method: 'notes.trash',
          ids: uniqueIds,
          outcome: 'ok',
          client: ctx.req.client,
        });
      });

      ctx.host.recordWriteRate(ctx.now, 1);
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

      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const protectedViews = ctx.app.protectedViews ?? [];

      ctx.host.assertAlive(ctx.req);
      await db.transaction('rw', db.notes, db.kv, async () => {
        const fetched = await db.notes.bulkGet(uniqueIds);
        const notFound: string[] = [];
        const rows: LocalNote[] = [];
        for (let i = 0; i < uniqueIds.length; i++) {
          const row = fetched[i];
          if (!row || !restorableNote(row, ctx.settings, ctx.app.folders, protectedViews, allowed)) {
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
        await appendBridgeLog(ctx.host.cb.account, {
          at: new Date(ctx.now).toISOString(),
          method: 'notes.restore',
          ids: uniqueIds,
          outcome: 'ok',
          client: ctx.req.client,
        });
      });

      ctx.host.recordWriteRate(ctx.now, 1);
      await ctx.host.afterWrite();
      return { ids: uniqueIds };
    },
  },
];

const ROUTER = buildBridgeRouter(ROUTES);

/** Serialized request processor owned by a mounted `NotesView` (or unit test). */
export class BridgeHost {
  private closed = false;
  private queue: Promise<void> = Promise.resolve();
  private writeStamps: number[] = [];
  private trashStamps: number[] = [];

  constructor(readonly cb: BridgeHostCallbacks) {}

  close(): void {
    this.closed = true;
  }

  isClosed(): boolean {
    return this.closed;
  }

  assertAlive(req: BridgePendingRequest): void {
    const now = this.cb.now?.() ?? Date.now();
    if (this.closed || now >= req.deadlineMs) {
      throw new BridgeError('closed');
    }
  }

  checkWriteRate(now: number, count: number): void {
    const cutoff = now - 60_000;
    this.writeStamps = this.writeStamps.filter((t) => t > cutoff);
    if (this.writeStamps.length + count > BRIDGE_WRITES_PER_MINUTE) {
      const oldest = this.writeStamps[0] ?? now;
      const retryAfter = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1000));
      throw new BridgeError('rate_limited', { retryAfter });
    }
  }

  recordWriteRate(now: number, count: number): void {
    for (let i = 0; i < count; i++) this.writeStamps.push(now);
  }

  checkTrashRate(now: number, count: number): void {
    const cutoff = now - 10 * 60_000;
    this.trashStamps = this.trashStamps.filter((t) => t > cutoff);
    if (this.trashStamps.length + count > BRIDGE_TRASH_PER_10_MIN) {
      const oldest = this.trashStamps[0] ?? now;
      const retryAfter = Math.max(1, Math.ceil((oldest + 10 * 60_000 - now) / 1000));
      throw new BridgeError('rate_limited', { retryAfter });
    }
  }

  recordTrashRate(now: number, count: number): void {
    for (let i = 0; i < count; i++) this.trashStamps.push(now);
  }

  async logAction(ctx: CallCtx, method: string, ids: string[], outcome: string, count?: number): Promise<void> {
    await appendBridgeLog(this.cb.account, {
      at: new Date(ctx.now).toISOString(),
      method,
      ids,
      ...(count !== undefined ? { count } : {}),
      outcome,
      client: ctx.req.client,
    });
    this.cb.onActivity?.();
  }

  async afterWrite(): Promise<void> {
    await this.cb.refresh();
    this.cb.scheduleSync();
    this.cb.onActivity?.();
  }

  /** Wait until first local read + search index ready, within request deadline (5.2). */
  private async waitReady(req: BridgePendingRequest): Promise<boolean> {
    while (!this.cb.isReady()) {
      const now = this.cb.now?.() ?? Date.now();
      if (this.closed || now >= req.deadlineMs) return false;
      await new Promise((r) => setTimeout(r, 25));
    }
    return !this.closed && (this.cb.now?.() ?? Date.now()) < req.deadlineMs;
  }

  private stopAfterReply = false;

  /** Handle one request, returning the JSON line to send back (or null if closed/expired). */
  async handleOne(req: BridgePendingRequest): Promise<string | null> {
    if (!(await this.waitReady(req))) return null;
    const now = this.cb.now?.() ?? Date.now();
    const params = req.params && typeof req.params === 'object' && !Array.isArray(req.params) ? req.params : {};

    try {
      // Account check runs FIRST for `notes.create` (3.5 step 2) and any call that names an account.
      if (params.account !== undefined) {
        if (typeof params.account !== 'string') throw new BridgeError('bad_request');
        if (params.account !== this.cb.account) throw new BridgeError('wrong_account');
      }
      if (!this.cb.isPro()) {
        throw new BridgeError('not_pro');
      }
      const route = ROUTER.get(req.method);
      if (!route) throw new BridgeError('bad_request');

      const app = this.cb.readAppSettings ? this.cb.readAppSettings() : loadLocalSettings();
      const rawSettings = await readBridgeSettings(this.cb.account);
      const settings = effectiveBridgeSettings(rawSettings, app.folders);
      // When `home` no longer names a folder while stored `on` was true, defer
      // stopping the listener until AFTER we send back the `not_allowed` reply
      // so the client gets a clean refusal rather than `timeout` (5.1).
      if (rawSettings.on && !settings.on) {
        this.stopAfterReply = true;
      }
      if (route.needs !== 'none' && !actionAllowed(route.needs, settings)) {
        throw new BridgeError('not_allowed');
      }

      const ctx: CallCtx = { host: this, req, app, settings, now };
      const result = await route.handler(params, ctx);
      if (this.closed || (this.cb.now?.() ?? Date.now()) >= req.deadlineMs) return null;
      return JSON.stringify({ ok: true, result });
    } catch (err) {
      if (err instanceof BridgeError && err.code === 'closed') return null;
      if (this.closed || (this.cb.now?.() ?? Date.now()) >= req.deadlineMs) return null;
      if (err instanceof BridgeError) {
        return JSON.stringify({ ok: false, error: { code: err.code, ...(err.extra ?? {}) } });
      }
      return JSON.stringify({ ok: false, error: { code: 'internal' } });
    }
  }

  /** Enqueue a batch of requests to run strictly one at a time in FIFO order (5.2). */
  enqueueBatch(requests: BridgePendingRequest[], sendReply: (id: string, json: string) => Promise<void>): Promise<void> {
    const run = this.queue.then(async () => {
      for (const req of requests) {
        if (this.closed) return;
        const reply = await this.handleOne(req);
        if (reply !== null && !this.closed && (this.cb.now?.() ?? Date.now()) < req.deadlineMs) {
          await sendReply(req.id, reply);
        }
        if (this.stopAfterReply) {
          this.stopAfterReply = false;
          void stopBridge();
          return;
        }
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

export type BridgeRuntimeStatus = 'off' | 'on' | 'stopped' | 'error';

export interface BridgeController {
  status: () => BridgeRuntimeStatus;
  lastError: () => string | null;
  syncListener: (opts?: { manual?: boolean }) => Promise<void>;
  dispose: () => void;
}

/** Mount a live desktop bridge host tied to `NotesView`'s lifetime (5.2). */
export function mountBridgeHost(cb: BridgeHostCallbacks, onStatusChange?: (status: BridgeRuntimeStatus, error: string | null) => void): BridgeController {
  let disposed = false;
  let host: BridgeHost | null = null;
  let status: BridgeRuntimeStatus = 'off';
  let lastError: string | null = null;
  let unlistenPending: (() => void) | null = null;
  let unlistenStopped: (() => void) | null = null;
  let pulling = false;
  let pullAgain = false;
  let syncInFlight: Promise<void> | null = null;
  let syncAgain = false;
  let syncAgainManual = false;

  const setStatus = (next: BridgeRuntimeStatus, err: string | null = null) => {
    status = next;
    lastError = err;
    onStatusChange?.(next, err);
  };

  const drain = async () => {
    const activeHost = host;
    if (disposed || !activeHost || activeHost.isClosed()) return;
    if (pulling) {
      pullAgain = true;
      return;
    }
    pulling = true;
    try {
      do {
        pullAgain = false;
        const reqs = await takeBridgeRequests();
        if (reqs.length > 0 && !disposed && host === activeHost && !activeHost.isClosed()) {
          await activeHost.enqueueBatch(reqs, replyBridgeRequest);
        }
      } while (pullAgain && !disposed && host === activeHost && !activeHost.isClosed());
    } finally {
      pulling = false;
    }
  };

  const unsubStop = onBridgeStopping(() => {
    host?.close();
    host = null;
  });

  const runSyncOnce = async (manual: boolean) => {
    if (disposed) return;
    if (!cb.isPro()) {
      await stopBridge();
      setStatus('off');
      return;
    }
    const app = cb.readAppSettings ? cb.readAppSettings() : loadLocalSettings();
    const raw = await readBridgeSettings(cb.account);
    const eff = effectiveBridgeSettings(raw, app.folders);
    if (!eff.on) {
      await stopBridge();
      setStatus('off');
      return;
    }
    // After the three-timeout stop, nothing restarts the listener by itself;
    // only an explicit switch toggle (`manual: true`) restarts it (4.4).
    if (status === 'stopped' && !manual) return;
    if (status === 'on' && host && !host.isClosed()) return;
    if (!unlistenPending) {
      const fn = await listenBridgePending(() => {
        if (disposed) return;
        void drain();
      });
      if (disposed) {
        fn?.();
        return;
      }
      unlistenPending = fn;
    }
    if (!unlistenStopped) {
      const fn = await listenBridgeStopped(() => {
        if (disposed) return;
        host?.close();
        host = null;
        setStatus('stopped');
        cb.onStopped?.();
      });
      if (disposed) {
        fn?.();
        return;
      }
      unlistenStopped = fn;
    }
    if (disposed) return;
    const nextHost = new BridgeHost(cb);
    host = nextHost;
    const res = await startBridge();
    if (disposed) {
      nextHost.close();
      await stopBridge();
      return;
    }
    if (host !== nextHost) {
      // Another stop (e.g. pn-bridge-stopped or explicit stopBridge) occurred mid-start.
      nextHost.close();
      return;
    }
    if (res.ok) {
      setStatus('on');
    } else {
      nextHost.close();
      host = null;
      setStatus('error', res.error);
    }
  };

  // Serialize syncListener calls so overlapping mount/effect/toggle calls never
  // clobber each other or issue a spurious global stopBridge().
  const syncListener = (opts?: { manual?: boolean }): Promise<void> => {
    if (disposed) return Promise.resolve();
    const manual = opts?.manual === true;
    if (syncInFlight) {
      syncAgain = true;
      if (manual) syncAgainManual = true;
      return syncInFlight;
    }
    syncInFlight = (async () => {
      let nextManual = manual;
      try {
        for (;;) {
          await runSyncOnce(nextManual);
          if (!syncAgain || disposed) break;
          syncAgain = false;
          nextManual = syncAgainManual;
          syncAgainManual = false;
        }
      } finally {
        syncInFlight = null;
      }
    })();
    return syncInFlight;
  };

  const dispose = () => {
    disposed = true;
    host?.close();
    host = null;
    unsubStop();
    unlistenPending?.();
    unlistenStopped?.();
    unlistenPending = null;
    unlistenStopped = null;
    void stopBridge();
  };

  return {
    status: () => status,
    lastError: () => lastError,
    syncListener,
    dispose,
  };
}
