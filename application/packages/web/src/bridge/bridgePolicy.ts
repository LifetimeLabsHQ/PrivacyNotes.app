/**
 * Pure policy for local CLI/MCP access: method table, scope
 * checks, hard blocks, and permission gates. Zero I/O, fully unit-tested.
 */
import type { LocalNote } from '../db';
import { folderScope, type FolderDef } from '../folders';
import { inSection } from '../sectionLock';
import type { View } from '../views';

export type BridgeAction = 'none' | 'read' | 'add' | 'organize' | 'edit' | 'trash' | 'pictures' | 'attach';

interface BridgeScope {
  all: boolean;
  unfiled: boolean;
  folders: string[];
}

interface BridgeCan {
  add: boolean;
  organize: boolean;
  edit: boolean;
  trash: boolean;
  pictures: boolean;
}

export interface BridgeSettings {
  v: 1;
  on: boolean;
  /** Default folder id for `save` when no `--folder` is given. Always kept in
   *  `scope.folders` while local access is on (5.1). */
  home: string | null;
  scope: BridgeScope;
  can: BridgeCan;
}

/** Defaults per L5: off, Agent folder only, Read/Add/Organize on, Edit/Trash/Pictures off. */
export function defaultBridgeSettings(): BridgeSettings {
  return {
    v: 1,
    on: false,
    home: null,
    scope: { all: false, unfiled: false, folders: [] },
    can: { add: true, organize: true, edit: false, trash: false, pictures: false },
  };
}

/** Fixed list of note types local access may ever serve (L6). A missing type
 *  counts as `'note'`, as `traitsOf` reads it. Vault items, contacts, events,
 *  bookmarks, files, and drawings are hard-blocked. */
const BRIDGE_ALLOWED_TYPES = new Set<string>(['note', 'task', 'journal']);

type BridgeMethodName =
  | 'status'
  | 'notes.list'
  | 'notes.search'
  | 'notes.read'
  | 'folders.list'
  | 'folders.create'
  | 'folders.rename'
  | 'folders.delete'
  | 'tags.list'
  | 'tasks.create'
  | 'tasks.complete'
  | 'notes.create'
  | 'notes.move'
  | 'notes.tag'
  | 'notes.edit'
  | 'notes.trash'
  | 'notes.restore'
  | 'notes.readImage'
  | 'notes.attachImage';

export interface BridgeMethodDef {
  readonly method: BridgeMethodName;
  readonly needs: BridgeAction;
  /** True for non-`read`-permission methods that only read (activity log share). */
  readonly isRead?: boolean;
}

/** Single source of truth for every method the bridge dispatches and the
 *  permission it requires. Scanned by `tools/check-entry-points.mjs` (`LOCAL_DOORS`). */
export const BRIDGE_METHOD_TABLE: readonly BridgeMethodDef[] = [
  { method: 'status', needs: 'none' },
  { method: 'notes.list', needs: 'read' },
  { method: 'notes.search', needs: 'read' },
  { method: 'notes.read', needs: 'read' },
  { method: 'folders.list', needs: 'read' },
  { method: 'folders.create', needs: 'organize' },
  { method: 'folders.rename', needs: 'organize' },
  { method: 'folders.delete', needs: 'organize' },
  { method: 'tags.list', needs: 'read' },
  { method: 'notes.create', needs: 'add' },
  { method: 'tasks.create', needs: 'add' },
  { method: 'tasks.complete', needs: 'edit' },
  { method: 'notes.move', needs: 'organize' },
  { method: 'notes.tag', needs: 'organize' },
  { method: 'notes.edit', needs: 'edit' },
  { method: 'notes.trash', needs: 'trash' },
  { method: 'notes.restore', needs: 'trash' },
  { method: 'notes.readImage', needs: 'pictures', isRead: true },
  { method: 'notes.attachImage', needs: 'attach' },
] as const;

const READ_METHODS: ReadonlySet<string> = new Set(
  BRIDGE_METHOD_TABLE.filter((m) => m.needs === 'read' || m.isRead === true).map((m) => m.method),
);

/** True for a method that only reads. Anything else, an unknown name included,
 *  counts as a change, so its activity line is kept like a write's (5.7). */
export function isBridgeReadMethod(method: string): boolean {
  return READ_METHODS.has(method);
}

export interface BridgeRoute<Ctx> {
  readonly method: BridgeMethodName;
  /** Required on every route: omitting `needs` is a compile error (5.3). */
  readonly needs: BridgeAction;
  readonly handler: (params: Record<string, unknown>, ctx: Ctx) => Promise<unknown>;
}

/** Build a dispatch map while enforcing at compile time that every route names
 *  its `needs` and matches `BRIDGE_METHOD_TABLE`. */
export function buildBridgeRouter<Ctx>(routes: readonly BridgeRoute<Ctx>[]): Map<string, BridgeRoute<Ctx>> {
  const tableByMethod = new Map<BridgeMethodName, BridgeAction>(
    BRIDGE_METHOD_TABLE.map((m) => [m.method, m.needs]),
  );
  const byMethod = new Map<string, BridgeRoute<Ctx>>();
  for (const r of routes) {
    const expected = tableByMethod.get(r.method);
    if (expected === undefined) throw new Error(`bridgePolicy: unknown method ${r.method}`);
    if (r.needs !== expected) {
      throw new Error(`bridgePolicy: method ${r.method} declares needs=${r.needs}, expected ${expected}`);
    }
    if (byMethod.has(r.method)) throw new Error(`bridgePolicy: duplicate route ${r.method}`);
    byMethod.set(r.method, r);
  }
  for (const def of BRIDGE_METHOD_TABLE) {
    if (!byMethod.has(def.method)) throw new Error(`bridgePolicy: missing route ${def.method}`);
  }
  return byMethod;
}

/** Normalize bridge settings against the live folder list. When `home` no
 *  longer names a live folder, local access reads as off (5.1). */
export function effectiveBridgeSettings(raw: BridgeSettings, folders: readonly FolderDef[]): BridgeSettings {
  const liveIds = new Set(folders.map((f) => f.id));
  if (!raw.on || !raw.home || !liveIds.has(raw.home)) {
    return {
      ...raw,
      on: false,
      home: raw.home && liveIds.has(raw.home) ? raw.home : null,
      scope: {
        all: raw.scope.all,
        unfiled: raw.scope.unfiled,
        folders: raw.scope.folders.filter((id) => liveIds.has(id)),
      },
    };
  }
  const kept = raw.scope.folders.filter((id) => liveIds.has(id));
  if (!kept.includes(raw.home)) kept.unshift(raw.home);
  return {
    ...raw,
    scope: {
      all: raw.scope.all,
      unfiled: raw.scope.unfiled,
      folders: kept,
    },
  };
}

/** Set of all folder ids currently in scope (picked folders plus their
 *  descendants via `folderScope`). */
export function allowedFolderIds(settings: BridgeSettings, folders: readonly FolderDef[]): Set<string> {
  if (settings.scope.all) return new Set(folders.map((f) => f.id));
  const out = new Set<string>();
  const mutable = folders as FolderDef[];
  for (const id of settings.scope.folders) {
    if (!folders.some((f) => f.id === id)) continue;
    const inSubtree = folderScope(mutable, id, true);
    for (const f of mutable) {
      if (inSubtree(f.id)) out.add(f.id);
    }
  }
  return out;
}

/** Rule 4 of section 5.3: whether a note's `folderId` (or a move/save target)
 *  is in scope. `null` means "outside folders". */
export function folderInScope(
  folderId: string | null,
  settings: BridgeSettings,
  folders: readonly FolderDef[],
  precomputed?: ReadonlySet<string>,
): boolean {
  if (folderId === null) return settings.scope.all || settings.scope.unfiled;
  const set = precomputed ?? allowedFolderIds(settings, folders);
  return set.has(folderId);
}

/** Hard block + scope check (section 5.3 rules 1 to 4). True iff the row is
 *  within local access's visibility boundary (ignoring trash state). */
export function visibleNote(
  row: Pick<LocalNote, 'type' | 'pinProtected' | 'deleted' | 'trashed' | 'folderId'>,
  settings: BridgeSettings,
  folders: readonly FolderDef[],
  protectedViews: readonly View[],
  precomputedFolders?: ReadonlySet<string>,
): boolean {
  const kind = row.type ?? 'note';
  if (!BRIDGE_ALLOWED_TYPES.has(kind)) return false;
  if (row.pinProtected === 1) return false;
  if (inSection({ type: kind as LocalNote['type'], trashed: row.trashed }, protectedViews)) return false;
  if (row.deleted === 1) return false;
  // A note whose folderId points to a deleted folder sits outside every live
  // folder in the UI, so treat a dangling folderId as unfiled (`null`) for
  // visibility under `scope.all` / `scope.unfiled` while keeping `folderInScope`
  // strict for move/save targets.
  const liveFolderId = row.folderId && folders.some((f) => f.id === row.folderId) ? row.folderId : null;
  return folderInScope(liveFolderId, settings, folders, precomputedFolders);
}

/** Live, non-trashed visible note (every method except `notes.restore`). */
export function usableNote(
  row: Pick<LocalNote, 'type' | 'pinProtected' | 'deleted' | 'trashed' | 'folderId'>,
  settings: BridgeSettings,
  folders: readonly FolderDef[],
  protectedViews: readonly View[],
  precomputedFolders?: ReadonlySet<string>,
): boolean {
  return row.trashed !== 1 && visibleNote(row, settings, folders, protectedViews, precomputedFolders);
}

/** Trashed visible note (`notes.restore` and `notes.list --trashed`). */
export function restorableNote(
  row: Pick<LocalNote, 'type' | 'pinProtected' | 'deleted' | 'trashed' | 'folderId'>,
  settings: BridgeSettings,
  folders: readonly FolderDef[],
  protectedViews: readonly View[],
  precomputedFolders?: ReadonlySet<string>,
): boolean {
  return row.trashed === 1 && visibleNote(row, settings, folders, protectedViews, precomputedFolders);
}

/** Whether `settings` permits `needs`. Read is always allowed while `on` is true. */
export function actionAllowed(needs: BridgeAction, settings: BridgeSettings): boolean {
  if (needs === 'none') return true;
  if (!settings.on) return false;
  if (needs === 'read') return true;
  if (needs === 'add') return settings.can.add;
  if (needs === 'organize') return settings.can.organize;
  if (needs === 'edit') return settings.can.edit;
  if (needs === 'trash') return settings.can.trash;
  if (needs === 'attach') return settings.can.pictures && settings.can.edit;
  if (needs === 'pictures') return settings.can.pictures;
  return false;
}
