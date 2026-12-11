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
import { allowedFolderIds, type BridgeRoute } from './bridgePolicy';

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

      if (ctx.app.folders.length >= BRIDGE_MAX_FOLDERS) {
        throw new BridgeError('bad_request', { message: 'Folder limit reached.' });
      }
      if (findNamedFolder(ctx.app.folders, cleanName, parentId)) {
        throw new BridgeError('already_exists');
      }
      if (
        !canCreateChild(ctx.app.folders as FolderDef[], parentId) ||
        (parentId !== null && folderNamePath(ctx.app.folders as FolderDef[], parentId).length >= BRIDGE_MAX_FOLDER_DEPTH)
      ) {
        throw new BridgeError('bad_request', { message: 'Folder nesting limit reached.' });
      }
      const mutate = ctx.host.cb.mutateFolders;
      if (!mutate) throw new BridgeError('internal');

      ctx.host.assertAlive(ctx.req);
      let created: FolderDef | null = null;
      let nextFolders: FolderDef[] = [];
      let fail: BridgeError | null = null;
      mutate((prev) => {
        if (parentId !== null && !prev.folders.some((f) => f.id === parentId)) {
          fail = new BridgeError('not_found');
          return prev;
        }
        if (prev.folders.length >= BRIDGE_MAX_FOLDERS) {
          fail = new BridgeError('bad_request', { message: 'Folder limit reached.' });
          return prev;
        }
        if (findNamedFolder(prev.folders, cleanName, parentId)) {
          fail = new BridgeError('already_exists');
          return prev;
        }
        if (
          !canCreateChild(prev.folders, parentId) ||
          (parentId !== null && folderNamePath(prev.folders, parentId).length >= BRIDGE_MAX_FOLDER_DEPTH)
        ) {
          fail = new BridgeError('bad_request', { message: 'Folder nesting limit reached.' });
          return prev;
        }
        const res = createFolder(prev.folders, cleanName, parentId);
        if (!res) {
          fail = new BridgeError('bad_request');
          return prev;
        }
        created = res.created;
        nextFolders = res.folders;
        return { ...prev, folders: res.folders };
      });
      if (fail) throw fail;
      if (!created) throw new BridgeError('internal');
      const made: FolderDef = created;

      ctx.host.recordWriteRate(ctx.now, 1);
      ctx.host.recordFolderCreateRate(ctx.now, 1);
      await ctx.host.logAction(ctx, 'folders.create', [made.id], 'ok');
      ctx.host.cb.scheduleSync();
      return {
        id: made.id,
        name: made.name,
        parentId: made.parentId,
        path: folderNamePath(nextFolders, made.id).join('/'),
      };
    },
  },
  {
    method: 'folders.rename',
    needs: 'organize',
    handler: async (params, ctx) => {
      ctx.host.checkWriteRate(ctx.now, 1);
      if (inSection({ type: 'note', trashed: 0 }, ctx.app.protectedViews ?? [])) {
        throw new BridgeError('not_found');
      }
      const folderRaw = asString(params.folder)?.trim();
      if (!folderRaw || folderRaw === '/') throw new BridgeError('bad_request');
      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const targetId = resolveFolderParam(folderRaw, ctx.settings, ctx.app.folders, allowed);
      if (!targetId) throw new BridgeError('not_found');
      const target = ctx.app.folders.find((f) => f.id === targetId);
      if (!target) throw new BridgeError('not_found');
      if (target.id === ctx.settings.home || (!ctx.settings.scope.all && ctx.settings.scope.folders.includes(target.id))) {
        throw new BridgeError('bad_request', { message: 'The Agent folder and shared root folders cannot be renamed.' });
      }
      const cleanName = parseFolderSegmentName(params.name);
      const low = cleanName.toLowerCase();
      if (ctx.app.folders.some((f) => f.id !== target.id && f.parentId === target.parentId && f.name.toLowerCase() === low)) {
        throw new BridgeError('already_exists');
      }
      const mutate = ctx.host.cb.mutateFolders;
      if (!mutate) throw new BridgeError('internal');

      ctx.host.assertAlive(ctx.req);
      let nextFolders: FolderDef[] = [];
      let parentId: string | null = target.parentId;
      let fail: BridgeError | null = null;
      mutate((prev) => {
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
        nextFolders = renamed;
        parentId = cur.parentId;
        return { ...prev, folders: renamed };
      });
      if (fail) throw fail;

      ctx.host.recordWriteRate(ctx.now, 1);
      await ctx.host.logAction(ctx, 'folders.rename', [target.id], 'ok');
      ctx.host.cb.scheduleSync();
      return {
        id: target.id,
        name: cleanName,
        parentId,
        path: folderNamePath(nextFolders, target.id).join('/'),
      };
    },
  },
  {
    method: 'folders.delete',
    needs: 'organize',
    handler: async (params, ctx) => {
      ctx.host.checkWriteRate(ctx.now, 1);
      if (inSection({ type: 'note', trashed: 0 }, ctx.app.protectedViews ?? [])) {
        throw new BridgeError('not_found');
      }
      const folderRaw = asString(params.folder)?.trim();
      if (!folderRaw || folderRaw === '/') throw new BridgeError('bad_request');
      const allowed = allowedFolderIds(ctx.settings, ctx.app.folders);
      const targetId = resolveFolderParam(folderRaw, ctx.settings, ctx.app.folders, allowed);
      if (!targetId) throw new BridgeError('not_found');
      const target = ctx.app.folders.find((f) => f.id === targetId);
      if (!target) throw new BridgeError('not_found');
      if (target.id === ctx.settings.home || (!ctx.settings.scope.all && ctx.settings.scope.folders.includes(target.id))) {
        throw new BridgeError('bad_request', { message: 'The Agent folder and shared root folders cannot be deleted.' });
      }
      if (ctx.app.folders.some((f) => f.parentId === target.id)) {
        throw new BridgeError('not_empty');
      }
      // Empty-only check across ALL stored rows regardless of type, PIN,
      // protected section, or trash state so deleting a folder can never
      // touch or reveal hidden items.
      const occupied = await db.notes
        .where('folderId')
        .equals(target.id)
        .filter((row) => row.deleted !== 1)
        .first();
      if (occupied) throw new BridgeError('not_empty');

      const mutate = ctx.host.cb.mutateFolders;
      if (!mutate) throw new BridgeError('internal');
      const oldPath = folderNamePath(ctx.app.folders as FolderDef[], target.id).join('/');

      ctx.host.assertAlive(ctx.req);
      let fail: BridgeError | null = null;
      mutate((prev) => {
        if (!prev.folders.some((f) => f.id === target.id)) {
          fail = new BridgeError('not_found');
          return prev;
        }
        if (prev.folders.some((f) => f.parentId === target.id)) {
          fail = new BridgeError('not_empty');
          return prev;
        }
        const next = deleteFolder({ folders: prev.folders, deleted: prev.foldersDeleted ?? [] }, target.id, false);
        return {
          ...prev,
          folders: next.folders,
          foldersDeleted: next.deleted,
          itemStyles: dropFolderLooks(prev.itemStyles, next.removed),
        };
      });
      if (fail) throw fail;

      ctx.host.recordWriteRate(ctx.now, 1);
      await ctx.host.logAction(ctx, 'folders.delete', [target.id], 'ok');
      ctx.host.cb.onFolderDeleted?.(target.id);
      ctx.host.cb.scheduleSync();
      return { id: target.id, path: oldPath };
    },
  },
];
