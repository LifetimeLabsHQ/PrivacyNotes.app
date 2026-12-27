import { db } from '../db';
import {
  canCreateChild,
  createFolder,
  deleteFolder,
  findNamedFolder,
  folderNamePath,
  normalizeFolderName,
  renameFolder,
  type FolderDef,
} from '../folders';
import { dropFolderLooks } from '../itemStyles';
import { inSection } from '../sectionLock';
import {
  asString,
  BridgeError,
  CONTROL_CHARS_RE,
  resolveFolderParam,
  type CallCtx,
} from './bridgeHostShared';
import { BRIDGE_MAX_FOLDER_DEPTH, BRIDGE_MAX_FOLDERS } from './bridgeLimits';
import { allowedFolderIds, effectiveBridgeSettings, type BridgeRoute, type BridgeSettings } from './bridgePolicy';

function parseFolderSegmentName(raw: unknown): string {
  const str = asString(raw);
  if (str === null) throw new BridgeError('bad_request');
  const stripped = str.replace(CONTROL_CHARS_RE, '');
  if (stripped.includes('/')) {
    throw new BridgeError('bad_request', { message: 'Folder names cannot contain /.' });
  }
  const clean = normalizeFolderName(stripped);
  if (!clean) throw new BridgeError('bad_request');
  return clean;
}

function checkFolderChange(
  settings: BridgeSettings,
  app: CallCtx['app'],
  id: string | null,
  action: 'create' | 'rename' | 'delete',
): void {
  const live = effectiveBridgeSettings(settings, app.folders);
  if (!live.on) throw new BridgeError('not_allowed');
  if (inSection({ type: 'note', trashed: 0 }, app.protectedViews ?? []) ||
    (id === null ? !live.scope.all : !allowedFolderIds(live, app.folders).has(id))) {
    throw new BridgeError('not_found');
  }
  if (action !== 'create' && id && (live.home === id || (!live.scope.all && live.scope.folders.includes(id)))) {
    const message = action === 'rename'
      ? 'The Agent folder and shared root folders cannot be renamed.'
      : 'The Agent folder and shared root folders cannot be deleted.';
    throw new BridgeError('bad_request', { message });
  }
}

function checkDefaultParent(params: Record<string, unknown>, parent: string | null, settings: BridgeSettings): void {
  if (params.parent == null && parent !== (settings.scope.all ? null : settings.home)) throw new BridgeError('not_found');
}

function folderCreateError(folders: FolderDef[], name: string, parentId: string | null): BridgeError | null {
  if (folders.length >= BRIDGE_MAX_FOLDERS) {
    return new BridgeError('bad_request', { message: 'Folder limit reached.' });
  }
  if (findNamedFolder(folders, name, parentId)) return new BridgeError('already_exists');
  if (!canCreateChild(folders, parentId) ||
    (parentId !== null && folderNamePath(folders, parentId).length >= BRIDGE_MAX_FOLDER_DEPTH)) {
    return new BridgeError('bad_request', { message: 'Folder nesting limit reached.' });
  }
  return null;
}

function resolveMutableFolder(params: Record<string, unknown>, ctx: CallCtx, action: 'rename' | 'delete'): FolderDef {
  if (inSection({ type: 'note', trashed: 0 }, ctx.app.protectedViews ?? [])) throw new BridgeError('not_found');
  const raw = asString(params.folder)?.trim();
  if (!raw || raw === '/') throw new BridgeError('bad_request');
  const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
  const id = resolveFolderParam(raw, ctx.settings, ctx.app.folders, allowed);
  if (action === 'delete' && !id) throw new BridgeError('not_found');
  const target = ctx.app.folders.find((f) => f.id === id);
  if (!target) throw new BridgeError('not_found');
  checkFolderChange(ctx.settings, ctx.app, target.id, action);
  return target;
}

async function folderReply(ctx: CallCtx, target: FolderDef, action: 'create' | 'rename' | 'delete') {
  const { id } = target;
  try {
    await ctx.host.logAction(ctx, ctx.req.method, [id], 'ok');
  } finally {
    if (action === 'delete') ctx.host.cb.onFolderDeleted?.(id);
    ctx.host.cb.scheduleSync();
  }
  return db.transaction('r', db.kv, async () => {
    const { settings, app } = await ctx.host.livePolicy(ctx.req);
    if (action === 'delete') {
      // The removed folder is absent. Its surviving parent must still be shared (bridgeFolders.test.ts).
      checkFolderChange(settings, app, target.parentId, 'create');
      return { id, path: folderNamePath([...app.folders, target], id).join('/') };
    }
    checkFolderChange(settings, app, id, action);
    const folder = app.folders.find((f) => f.id === id);
    if (!folder) throw new BridgeError('not_found');
    if (action === 'create') checkDefaultParent(ctx.req.params, folder.parentId, settings);
    return { id, name: folder.name, parentId: folder.parentId, path: folderNamePath(app.folders, id).join('/') };
  });
}

export const BRIDGE_FOLDER_ROUTES: readonly BridgeRoute<CallCtx>[] = [
  {
    method: 'folders.create',
    needs: 'organize',
    handler: async (params, ctx) => {
      ctx.host.checkWriteRate(ctx.now, 1);
      ctx.host.checkFolderCreateRate(ctx.now, 1);
      if (inSection({ type: 'note', trashed: 0 }, ctx.app.protectedViews ?? [])) {
        throw new BridgeError('not_found');
      }
      const cleanName = parseFolderSegmentName(params.name);

      let parentId: string | null = null;
      if (params.parent !== undefined && params.parent !== null) {
        const rawParent = asString(params.parent);
        if (rawParent === null) throw new BridgeError('bad_request');
        const trimmedParent = rawParent.trim();
        if (trimmedParent === '' || trimmedParent === '/') {
          if (!ctx.settings.scope.all) throw new BridgeError('not_found');
          parentId = null;
        } else {
          const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
          parentId = resolveFolderParam(trimmedParent, ctx.settings, ctx.app.folders, allowed);
        }
      } else if (ctx.settings.scope.all) {
        parentId = null;
      } else {
        // Under default / folder-scoped access, omitting parent creates inside
        // the home Agent folder (matching `notes.create`).
        const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
        if (!ctx.settings.home || !allowed.has(ctx.settings.home)) {
          throw new BridgeError('not_found');
        }
        parentId = ctx.settings.home;
      }

      const error = folderCreateError(ctx.app.folders, cleanName, parentId);
      if (error) throw error;
      const mutate = ctx.host.cb.mutateFolders;
      if (!mutate) throw new BridgeError('internal');

      const { settings } = await ctx.host.livePolicy(ctx.req);
      let created: FolderDef | null = null;
      let fail: BridgeError | null = null;
      mutate((prev) => {
        checkDefaultParent(params, parentId, settings);
        checkFolderChange(settings, prev, parentId, 'create');
        fail = folderCreateError(prev.folders, cleanName, parentId);
        if (fail) return prev;
        const res = createFolder(prev.folders, cleanName, parentId);
        if (!res) {
          fail = new BridgeError('bad_request');
          return prev;
        }
        created = res.created;
        return { ...prev, folders: res.folders };
      });
      if (fail) throw fail;
      if (!created) throw new BridgeError('internal');
      const made: FolderDef = created;

      ctx.host.recordCommittedWrite(ctx);
      ctx.host.recordFolderCreateRate(ctx.now, 1);
      return folderReply(ctx, made, 'create');
    },
  },
  {
    method: 'folders.rename',
    needs: 'organize',
    handler: async (params, ctx) => {
      ctx.host.checkWriteRate(ctx.now, 1);
      const target = resolveMutableFolder(params, ctx, 'rename');
      const cleanName = parseFolderSegmentName(params.name);
      const low = cleanName.toLowerCase();
      if (ctx.app.folders.some((f) => f.id !== target.id && f.parentId === target.parentId && f.name.toLowerCase() === low)) {
        throw new BridgeError('already_exists');
      }
      const mutate = ctx.host.cb.mutateFolders;
      if (!mutate) throw new BridgeError('internal');

      const { settings } = await ctx.host.livePolicy(ctx.req);
      let fail: BridgeError | null = null;
      mutate((prev) => {
        checkFolderChange(settings, prev, target.id, 'rename');
        const cur = prev.folders.find((f) => f.id === target.id);
        if (!cur) {
          fail = new BridgeError('not_found');
          return prev;
        }
        if (prev.folders.some((f) => f.id !== cur.id && f.parentId === cur.parentId && f.name.toLowerCase() === low)) {
          fail = new BridgeError('already_exists');
          return prev;
        }
        const renamed = renameFolder(prev.folders, cur.id, cleanName);
        return { ...prev, folders: renamed };
      });
      if (fail) throw fail;

      ctx.host.recordCommittedWrite(ctx);
      return folderReply(ctx, target, 'rename');
    },
  },
  {
    method: 'folders.delete',
    needs: 'organize',
    handler: async (params, ctx) => {
      ctx.host.checkWriteRate(ctx.now, 1);
      const target = resolveMutableFolder(params, ctx, 'delete');
      if (ctx.app.folders.some((f) => f.parentId === target.id)) {
        throw new BridgeError('not_empty');
      }
      const mutate = ctx.host.cb.mutateFolders;
      if (!mutate) throw new BridgeError('internal');
      let removed = target;

      // Keep note writers out between the occupancy check and the synchronous
      // settings update. Hidden and trashed rows also count (bridgeFolders.test.ts).
      await db.transaction('rw', db.notes, db.kv, async () => {
        const occupied = await db.notes
          .where('folderId')
          .equals(target.id)
          .filter((row) => row.deleted !== 1)
          .first();
        if (occupied) throw new BridgeError('not_empty');

        const { settings } = await ctx.host.livePolicy(ctx.req);
        mutate((prev) => {
          checkFolderChange(settings, prev, target.id, 'delete');
          if (prev.folders.some((f) => f.parentId === target.id)) throw new BridgeError('not_empty');
          removed = prev.folders.find((f) => f.id === target.id)!;
          const next = deleteFolder({ folders: prev.folders, deleted: prev.foldersDeleted ?? [] }, target.id, false);
          return {
            ...prev,
            folders: next.folders,
            foldersDeleted: next.deleted,
            itemStyles: dropFolderLooks(prev.itemStyles, next.removed),
          };
        });
        ctx.host.recordCommittedWrite(ctx);
      });
      return folderReply(ctx, removed, 'delete');
    },
  },
];
