/**
 * Folder definitions and pure helpers (Pro folders feature). The tree rides the
 * encrypted user_settings blob (userSettings.ts); notes point at a folder via
 * `folderId`. Pure apart from the edit stamp: callers apply results through
 * NotesView's `mutateSettings` so the settings generation guard stays intact.
 */

import type { LocalNote } from './db';
import { clipGraphemes } from './clipText';

export interface FolderDef {
  id: string;
  name: string;
  /** Parent folder id, or null for a root folder. */
  parentId: string | null;
  /** Sibling sort index (ascending). */
  order: number;
  /**
   * When this folder was last edited, ISO. Absent on a folder written by a
   * client that predates the field, which reads as "older than any stamped
   * copy" - see `mergeFolderTrees`.
   */
  updatedAt?: string;
  /**
   * When `order` last changed, ISO, on the dragged folder and every sibling a
   * drag renumbered. `updatedAt` cannot carry it: it also stamps the name, so a
   * drag would overrule a rename. Absent reads as older than any stamped order.
   */
  orderedAt?: string;
}

/**
 * A folder the user deleted, kept as a record rather than an absence: a device
 * lacking a folder looks the same as one that never heard of it, and guessing
 * wrong resurrects a deleted folder or destroys a live one. Stored in
 * `UserSettings.foldersDeleted`, beside the live tree, so `folders` needs no filter.
 */
export interface FolderTombstone {
  id: string;
  deletedAt: string;
}

/** The pair that travels together: the live tree and its tombstones. */
export interface FolderTree {
  folders: FolderDef[];
  deleted: FolderTombstone[];
}

/**
 * How long a tombstone is kept. A device offline longer than this still holds
 * the folder as live, and with the tombstone gone the merge would take it
 * back, so the window has to outlast any plausible absence.
 */
export const TOMBSTONE_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

/** Upper bound on the tombstone list, newest kept. The blob is pushed whole
 *  on every settings change, so an unbounded list is a growing tax on it. */
const TOMBSTONE_MAX = 1000;

/** Now, as the stamp every folder edit carries. */
function stamp(): string {
  return new Date().toISOString();
}

/* ── Starter folder tree ────────────────────────────────────────────
 * Ids are fixed and permanent: seeded vaults and a seed file's `folder:`
 * frontmatter match on them. The sidebar needs only the ids to recognize a
 * starter folder; names and nesting live in `welcomeNote.ts`, off the boot path.
 */
export const SEED_FOLDER_IDS = {
  PrivacyNotes: 'f01de001-0000-4000-8000-000000000004',
  Markdown: 'f01de001-0000-4000-8000-000000000005',
  Security: 'f01de001-0000-4000-8000-000000000006',
  Travel: 'f01de001-0000-4000-8000-000000000001',
} as const;

/**
 * How the sidebar orders sibling folders. 'custom' is the dragged order in
 * `FolderDef.order`; the choice syncs with it so a hand-made order follows the
 * account. Which folders are open stays per-device.
 */
export type FolderSortField = 'name' | 'entries' | 'custom';
export type FolderSortDir = 'asc' | 'desc';

export function isFolderSortField(v: unknown): v is FolderSortField {
  return v === 'name' || v === 'entries' || v === 'custom';
}

/**
 * Sibling comparator for every surface that draws the tree: name (locale-aware)
 * or note count, the other as tie-breaker; 'custom' keeps the stored order from
 * `childrenOf`. The Move dialog shares it so it matches the sidebar when you file
 * something. Spec: issue #242.
 */
export function folderSiblingSorter(
  field: FolderSortField,
  dir: FolderSortDir,
  counts: Map<string, number>,
): ((list: FolderDef[]) => FolderDef[]) | undefined {
  if (field === 'custom') return undefined;
  const mul = dir === 'asc' ? 1 : -1;
  return (list: FolderDef[]): FolderDef[] =>
    list.slice().sort((a, b) => {
      if (field === 'entries') {
        const cmp = (counts.get(a.id) ?? 0) - (counts.get(b.id) ?? 0);
        if (cmp !== 0) return cmp * mul;
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) * mul;
    });
}

/** Longest allowed folder name - mirrors TAG_MAX_LENGTH's job. */
export const FOLDER_NAME_MAX_LENGTH = 40;

/**
 * Sentinel folder filter: notes with no folder. The folder sibling of the
 * '__untagged__' tag sentinel. Never a real folder id (real ids are UUIDs),
 * never stored on a note - filter state only.
 */
export const UNFILED_ID = '__unfiled__';

/** Trim + collapse whitespace + cap length. Returns '' when unusable. */
export function normalizeFolderName(raw: string): string {
  return clipGraphemes(raw.trim().replace(/\s+/g, ' '), FOLDER_NAME_MAX_LENGTH);
}

/**
 * 1-based depth of a folder (root = 1). 0 when the id is unknown or in a cycle.
 * Pass the caller's `index` inside a loop: rebuilding it per folder is
 * quadratic and made validating an imported tree take tens of seconds.
 */
function folderDepth(
  folders: FolderDef[],
  id: string,
  index?: ReadonlyMap<string, FolderDef>,
): number {
  const byId = index ?? new Map(folders.map((f) => [f.id, f]));
  let depth = 0;
  let current = byId.get(id);
  const seen = new Set<string>();
  while (current) {
    if (seen.has(current.id)) return 0; // cycle - treat as invalid
    seen.add(current.id);
    depth++;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return depth;
}

/** Direct children of `parentId` (null = roots), sorted by order. */
export function childrenOf(folders: FolderDef[], parentId: string | null): FolderDef[] {
  return folders
    .filter((f) => f.parentId === parentId)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

/** The folder plus every descendant, as a set of ids. */
export function subtreeIds(folders: FolderDef[], id: string): Set<string> {
  const ids = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) {
      if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) {
        ids.add(f.id);
        grew = true;
      }
    }
  }
  return ids;
}

/**
 * Which `folderId` values belong in the open folder's list. Off, a folder holds
 * its direct members only; on, its whole branch (built once here, not per
 * note). Unfiled has no branch, so the switch never reaches it.
 */
export function folderScope(
  folders: FolderDef[],
  selected: string,
  includeSubfolders: boolean,
): (folderId: string | null | undefined) => boolean {
  if (selected === UNFILED_ID) return (folderId) => !folderId;
  if (!includeSubfolders) return (folderId) => folderId === selected;
  const branch = subtreeIds(folders, selected);
  return (folderId) => !!folderId && branch.has(folderId);
}

/**
 * Path label for every folder ("Prose / Arabic", or "… / Parent / Child" beyond
 * two levels; the leaf is the part that matters), relative to `rootId` when a
 * branch is open, so sibling subtrees sharing leaf names read apart.
 */
export function folderPathLabels(folders: FolderDef[], rootId: string | null = null): Map<string, string> {
  return pathLabels(folders, rootId || null);
}

export function branchPathLabels(folders: FolderDef[], rootId: string): Map<string, string> {
  return pathLabels(folders, rootId);
}

function pathLabels(folders: FolderDef[], rootId: string | null): Map<string, string> {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const labels = new Map<string, string>();
  const ids = rootId === null ? byId.keys() : subtreeIds(folders, rootId);
  for (const id of ids) {
    if (id === rootId) continue;
    const names: string[] = [];
    const seen = new Set<string>();
    let current = byId.get(id);
    while (current && current.id !== rootId && !seen.has(current.id)) {
      seen.add(current.id);
      names.unshift(current.name);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    const shown = names.length > 2 ? ['…', ...names.slice(-2)] : names;
    // Isolate multi-segment paths containing RTL characters with FSI/PDI so
    // mixed LTR/RTL hierarchies keep parent-to-child order around `/`.
    const hasRtl = shown.length > 1 && shown.some((part) => /[\u0591-\u08FF\u200F\uFB1D-\uFDFD\uFE70-\uFEFC]/.test(part));
    labels.set(id, (hasRtl ? shown.map((part) => `\u2068${part}\u2069`) : shown).join(' / '));
  }
  return labels;
}

/** One folder's place in the Group by Folder hierarchy. */
interface FolderGroupNode {
  id: string;
  /** Leaf folder name, drawn on indented list headers. */
  name: string;
  /** Full or branch-relative path, drawn on grid headers and hover tooltips. */
  pathLabel: string;
  /** Parent folder id within this tree, or null at the top level. */
  parentId: string | null;
  /** 0-based nesting depth within the displayed tree. */
  depth: number;
  /** Item order within the tree, with siblings in sidebar order. */
  rank: number;
}

export interface FolderGroupTree {
  nodes: ReadonlyMap<string, FolderGroupNode>;
  /** Selected folder, even when its subfolders are filtered out. */
  openBranchId: string | null;
  grid: boolean;
}

export const EMPTY_FOLDER_GROUP_TREE: FolderGroupTree = {
  nodes: new Map(),
  openBranchId: null,
  grid: false,
};

/**
 * Lists put direct items after child branches. Grid tiles need their own
 * path immediately above them, so each grid group starts with its tiles.
 */
export function buildFolderGroupTree(
  folders: FolderDef[],
  openBranchId: string | null = null,
  sortSiblings?: (list: FolderDef[]) => FolderDef[],
  grid = false,
): FolderGroupTree {
  if (folders.length === 0) return EMPTY_FOLDER_GROUP_TREE;
  const byId = new Map(folders.map((f) => [f.id, f]));
  const labels = folderPathLabels(folders, openBranchId);
  const root = openBranchId ? byId.get(openBranchId) ?? null : null;
  if (root) labels.set(root.id, root.name);
  const nodes = new Map<string, FolderGroupNode>();
  const visited = new Set<string>();
  const orderList = (list: FolderDef[]) => (sortSiblings ? sortSiblings(list) : list);
  let rank = 0;

  const visit = (folder: FolderDef, parentId: string | null, depth: number) => {
    if (visited.has(folder.id)) return;
    visited.add(folder.id);
    const node = {
      id: folder.id,
      name: folder.name,
      pathLabel: labels.get(folder.id) ?? folder.name,
      parentId,
      depth,
      rank: grid ? rank++ : 0,
    };
    nodes.set(folder.id, node);
    const kids = orderList(childrenOf(folders, folder.id));
    for (const child of kids) visit(child, folder.id, depth + 1);
    if (!grid) node.rank = rank++;
  };

  if (root) {
    visit(root, null, 0);
    return { nodes, grid, openBranchId: root.id };
  }
  // Start with true roots in stored order, plus any folders whose parentId is missing.
  const trueRoots = childrenOf(folders, null);
  const orphans = folders
    .filter((f) => f.parentId !== null && !byId.has(f.parentId))
    .sort((a, b) => a.order - b.order);
  for (const r of orderList([...trueRoots, ...orphans])) visit(r, null, 0);
  return { nodes, grid, openBranchId: null };
}

/** Can a new subfolder be created under `parentId`? (null = root, always ok) */
export function canCreateChild(folders: FolderDef[], parentId: string | null): boolean {
  if (parentId === null) return true;
  return folderDepth(folders, parentId) > 0;
}

/**
 * Can `id` be re-parented under `newParentId`? Refuses moves into the
 * folder's own subtree (a cycle) and moves under an unknown parent.
 */
export function canMoveFolder(
  folders: FolderDef[],
  id: string,
  newParentId: string | null
): boolean {
  if (id === newParentId) return false;
  if (newParentId !== null) {
    if (subtreeIds(folders, id).has(newParentId)) return false;
    return folderDepth(folders, newParentId) > 0;
  }
  return true;
}

/** Next sibling order index under `parentId` (append). */
function nextOrder(folders: FolderDef[], parentId: string | null): number {
  const siblings = folders.filter((f) => f.parentId === parentId);
  return siblings.length === 0 ? 0 : Math.max(...siblings.map((s) => s.order)) + 1;
}

/**
 * Create a folder. Returns the new array plus the created def, or null
 * when the name is empty or the parent can't take children.
 */
export function createFolder(
  folders: FolderDef[],
  rawName: string,
  parentId: string | null = null
): { folders: FolderDef[]; created: FolderDef } | null {
  const name = normalizeFolderName(rawName);
  if (!name) return null;
  if (!canCreateChild(folders, parentId)) return null;
  const created: FolderDef = {
    id: crypto.randomUUID(),
    name,
    parentId,
    order: nextOrder(folders, parentId),
    updatedAt: stamp(),
  };
  return { folders: [...folders, created], created };
}

/** The folder under `parentId` (root when that id is gone) named `rawName`, case-insensitive, or null. */
export function findNamedFolder(folders: readonly FolderDef[], rawName: string, parentId: string | null = null): FolderDef | null {
  const name = normalizeFolderName(rawName);
  if (!name) return null;
  const validParent = parentId && folders.some((f) => f.id === parentId) ? parentId : null;
  const low = name.toLowerCase();
  return folders.find((f) => f.parentId === validParent && f.name.toLowerCase() === low) ?? null;
}

/**
 * Find an existing folder under `parentId` matching `rawName` (case-insensitive),
 * or create it. Falls back to root when `parentId` is no longer in `folders`.
 * Returns null only when `rawName` normalizes empty or nesting hits the cap.
 */
export function ensureNamedFolder(
  folders: FolderDef[],
  rawName: string,
  parentId: string | null = null,
): { folders: FolderDef[]; folder: FolderDef; created: boolean } | null {
  const name = normalizeFolderName(rawName);
  if (!name) return null;
  const existing = findNamedFolder(folders, name, parentId);
  if (existing) return { folders, folder: existing, created: false };
  const validParent = parentId && folders.some((f) => f.id === parentId) ? parentId : null;
  const made = createFolder(folders, name, validParent);
  if (!made) return null;
  return { folders: made.folders, folder: made.created, created: true };
}

/** Rename a folder. No-op array copy when the name is empty or id unknown. */
export function renameFolder(folders: FolderDef[], id: string, rawName: string): FolderDef[] {
  const name = normalizeFolderName(rawName);
  if (!name) return folders;
  const at = stamp();
  return folders.map((f) => (f.id === id ? { ...f, name, updatedAt: at } : f));
}

/** Re-parent a folder (appends at the end of the new sibling list). */
export function moveFolder(
  folders: FolderDef[],
  id: string,
  newParentId: string | null
): FolderDef[] {
  if (!canMoveFolder(folders, id, newParentId)) return folders;
  const order = nextOrder(folders, newParentId);
  const at = stamp();
  return folders.map((f) =>
    f.id === id ? { ...f, parentId: newParentId, order, updatedAt: at, orderedAt: at } : f,
  );
}

/**
 * Land a dragged folder: re-parent it if the drop crossed folders, then
 * renumber the destination's children to `orderedIds`, as they READ ON SCREEN
 * after the drop (stored order differs under a name or entries sort). Both
 * lists renumber 0..n-1; a refused move or invalid sequence is rejected whole.
 */
export function applyFolderPlacement(
  folders: FolderDef[],
  id: string,
  newParentId: string | null,
  orderedIds: string[],
): FolderDef[] {
  const moving = folders.find((f) => f.id === id);
  if (!moving) return folders;
  const reparenting = moving.parentId !== newParentId;
  if (reparenting && !canMoveFolder(folders, id, newParentId)) return folders;

  const siblings = folders
    .filter((f) => f.parentId === newParentId && f.id !== id)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    .map((f) => f.id);
  const expected = new Set([...siblings, id]);
  if (!orderedIds.includes(id)) return folders;
  if (new Set(orderedIds).size !== orderedIds.length) return folders;
  if (orderedIds.some((each) => !expected.has(each))) return folders;
  // The tree can show fewer siblings than there are: a space hides the
  // folders of the other one. Each sibling the drop did not see goes back
  // after the sibling it follows now.
  const full = [...orderedIds];
  const seen = new Set(orderedIds);
  let anchor: string | null = null;
  for (const each of siblings) {
    if (!seen.has(each)) full.splice(anchor === null ? 0 : full.indexOf(anchor) + 1, 0, each);
    anchor = each;
  }

  const at = stamp();
  const destination = new Map(full.map((each, i) => [each, i]));
  // The folder leaves a hole behind it; close that list up too, so a later
  // drop into the old parent is not numbering against stale gaps.
  const source = reparenting
    ? new Map(
        folders
          .filter((f) => f.parentId === moving.parentId && f.id !== id)
          .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
          .map((f, i) => [f.id, i]),
      )
    : new Map<string, number>();

  let changed = false;
  const next = folders.map((f) => {
    if (f.id === id) {
      const order = destination.get(id) ?? f.order;
      if (f.parentId === newParentId && f.order === order) return f;
      changed = true;
      return { ...f, parentId: newParentId, order, updatedAt: at, orderedAt: at };
    }
    // Only the dragged folder gets `updatedAt`. A sibling whose index shifted
    // was not renamed or moved by anyone, and `updatedAt` also covers the
    // name, so stamping it here would let a drag win a name conflict against
    // a real rename made on another device. Its new index gets `orderedAt`
    // instead, which the merge reads for `order` alone.
    const wanted = f.parentId === newParentId ? destination.get(f.id) : source.get(f.id);
    if (wanted === undefined || f.order === wanted) return f;
    changed = true;
    return { ...f, order: wanted, orderedAt: at };
  });
  // A drop that lands a folder back where it started must not look like an
  // edit: same array, so nothing re-renders and no settings write syncs.
  return changed ? next : folders;
}

/**
 * Delete a folder; children move up to its parent, or go too with
 * `withSubfolders`. The caller must move the notes of every folder in `removed`
 * to `reparentTo` (bulkMoveToFolder). `deleted` gains one tombstone per removed
 * folder: without it other devices read the absence as a gap and hand it back.
 */
export function deleteFolder(
  tree: FolderTree,
  id: string,
  withSubfolders = false,
): { folders: FolderDef[]; deleted: FolderTombstone[]; reparentTo: string | null; removed: Set<string> } {
  const target = tree.folders.find((f) => f.id === id);
  const reparentTo = target?.parentId ?? null;
  const at = stamp();
  const removed = target && withSubfolders ? subtreeIds(tree.folders, id) : new Set([id]);
  // The children keep their own stamps. Being moved up is something that
  // HAPPENED to them, not an edit their owner made, and a stamp here would
  // beat a genuine rename of the same folder on another device. If the
  // re-parent is lost in a merge, `validateFolders` puts the folder at the
  // root rather than dropping it.
  const next = tree.folders
    .filter((f) => !removed.has(f.id))
    .map((f) => (f.parentId === id ? { ...f, parentId: reparentTo } : f));
  const deleted = target
    ? [...tree.deleted.filter((d) => !removed.has(d.id)), ...[...removed].map((r) => ({ id: r, deletedAt: at }))]
    : tree.deleted;
  return { folders: next, deleted, reparentTo, removed };
}

/** Direct-member note counts per folder id. `folderTotals` rolls them up. */
export function folderCounts(notes: LocalNote[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const n of notes) {
    if (!n.folderId) continue;
    counts.set(n.folderId, (counts.get(n.folderId) ?? 0) + 1);
  }
  return counts;
}

/**
 * Per folder, its own items plus every descendant's. A closed row shows this
 * number, an open row its direct count, because its subfolders show theirs
 * below it. One pass over a parent-to-children map: calling `subtreeIds` per
 * folder would be quadratic on a large tree.
 */
export function folderTotals(folders: FolderDef[], counts: Map<string, number>): Map<string, number> {
  const kids = new Map<string, string[]>();
  for (const f of folders) {
    if (f.parentId === null) continue;
    const list = kids.get(f.parentId);
    if (list) list.push(f.id);
    else kids.set(f.parentId, [f.id]);
  }
  const totals = new Map<string, number>();
  // `validateFolders` breaks cycles; the visiting set keeps a bad tree from
  // recursing forever anyway.
  const visiting = new Set<string>();
  const total = (id: string): number => {
    const known = totals.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let sum = counts.get(id) ?? 0;
    for (const child of kids.get(id) ?? []) sum += total(child);
    visiting.delete(id);
    totals.set(id, sum);
    return sum;
  };
  for (const f of folders) total(f.id);
  return totals;
}

/** Ancestor ids of a folder, nearest first. Empty for roots/unknown ids. */
export function ancestorIds(folders: FolderDef[], id: string): string[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const out: string[] = [];
  let current = byId.get(id);
  const seen = new Set<string>([id]);
  while (current?.parentId && !seen.has(current.parentId)) {
    seen.add(current.parentId);
    out.push(current.parentId);
    current = byId.get(current.parentId);
  }
  return out;
}

/**
 * A folder's full name chain from the root, e.g. `['PrivacyNotes', 'Security']`.
 * The portable form of a folder membership: `folderId` is a UUID that means
 * nothing outside its account, so it suits a restore but not an export opened
 * in another app. Empty for an unfiled note or an id with no folder.
 */
export function folderNamePath(folders: FolderDef[], id: string | null): string[] {
  if (!id) return [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  if (!byId.has(id)) return [];
  return [...ancestorIds(folders, id).reverse(), id]
    .map((fid) => byId.get(fid)?.name)
    .filter((name): name is string => !!name);
}

const searchPaths = new WeakMap<readonly FolderDef[], ReadonlyMap<string, string>>();

/** Full paths shared by the list, saved searches, filter picker and Replace for one immutable tree. */
export function folderSearchPaths(folders: readonly FolderDef[]): ReadonlyMap<string, string> {
  const cached = searchPaths.get(folders);
  if (cached) return cached;
  const byId = new Map(folders.map((f) => [f.id, f]));
  const paths = new Map<string, string>();
  for (const folder of folders) {
    if (paths.has(folder.id)) continue;
    const chain: FolderDef[] = [];
    const seen = new Set<string>();
    let f: FolderDef | undefined = folder;
    while (f && !paths.has(f.id) && !seen.has(f.id)) {
      seen.add(f.id);
      chain.push(f);
      f = f.parentId ? byId.get(f.parentId) : undefined;
    }
    let path = f ? paths.get(f.id) ?? '' : '';
    for (const item of chain.reverse()) {
      path = path ? path + '/' + item.name : item.name;
      paths.set(item.id, path);
    }
  }
  searchPaths.set(folders, paths);
  return paths;
}

/**
 * Merge an imported folder subtree into `existing`, reusing any folder whose
 * name path already exists among `rootParent`'s children, where the source's
 * top-level folders go. Returns the folders, a map of imported id to final id,
 * and the ids created: the only ones a failed import may take back.
 */
export function reconcileImportedFolders(
  existing: FolderDef[],
  imported: FolderDef[],
  originalIds?: ReadonlyMap<string, string>,
  rootParent: string | null = null,
  rootSpace?: (id: string, source: 'saved' | 'current') => string,
): { folders: FolderDef[]; idMap: Map<string, string>; created: string[] } {
  let folders = [...existing];
  const live = new Set(existing.map((f) => f.id));
  // New roots receive their stored space only after the notes commit.
  const createdSpaces = new Map<string, string>();
  const idMap = new Map<string, string>();
  const created: string[] = [];
  // `imported` lists parents before children (importers build ancestors first),
  // so a folder's parent is already mapped when we reach it.
  for (const inc of imported) {
    // `originalIds`: the id each folder had in our own backup's account. A folder
    // `existing` still holds under it is reused before any name is compared, the
    // only way to tell same-named siblings apart. A deleted one is not in `existing`.
    const original = originalIds?.get(inc.id);
    if (original && live.has(original)) {
      idMap.set(inc.id, original);
      continue;
    }
    const parentId = inc.parentId ? idMap.get(inc.parentId) ?? rootParent : rootParent;
    const space = !parentId && rootSpace ? rootSpace(inc.id, 'saved') : undefined;
    const match = folders.find(
      (f) => f.parentId === parentId && f.name === inc.name
        && (space === undefined || (createdSpaces.get(f.id) ?? rootSpace?.(f.id, 'current')) === space)
    );
    if (match) {
      idMap.set(inc.id, match.id);
      continue;
    }
    const res = createFolder(folders, inc.name, parentId);
    if (res) {
      folders = res.folders;
      idMap.set(inc.id, res.created.id);
      created.push(res.created.id);
      if (space !== undefined) createdSpaces.set(res.created.id, space);
    } else if (parentId) {
      // Unusable name: keep notes on the nearest real folder.
      idMap.set(inc.id, parentId);
    }
  }
  return { folders, idMap, created };
}

/**
 * Take back the folders a failed import created (`created`: ids it made itself).
 * One stays when something not from the import is in it (a folder from a pull or
 * the person, or a note: `inUse`), and so do its made parents. The rest go
 * through `deleteFolder`, deepest first, so each leaves a tombstone for other devices.
 */
export function removeImportedFolders(
  tree: FolderTree,
  created: ReadonlySet<string>,
  inUse: ReadonlySet<string>,
): { folders: FolderDef[]; deleted: FolderTombstone[]; removed: Set<string> } {
  let { folders, deleted } = tree;
  const removed = new Set<string>();
  for (let progress = true; progress; ) {
    progress = false;
    for (const f of folders) {
      if (!created.has(f.id) || inUse.has(f.id) || folders.some((c) => c.parentId === f.id)) continue;
      ({ folders, deleted } = deleteFolder({ folders, deleted }, f.id));
      removed.add(f.id);
      progress = true;
      break;
    }
  }
  return { folders, deleted, removed };
}

/**
 * Sanitize a raw folders array from a settings blob. Drops an entry with no id,
 * a repeated id or an empty name; a bad `order` becomes append. A folder with a
 * missing parent or in a cycle moves to the root, never dropped: a merge can
 * leave a child pointing at nothing, and `deleteFolder` relies on this.
 */
export function validateFolders(raw: unknown): FolderDef[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: FolderDef[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const f = entry as Partial<FolderDef>;
    if (typeof f.id !== 'string' || !f.id || seenIds.has(f.id)) continue;
    const name = typeof f.name === 'string' ? normalizeFolderName(f.name) : '';
    if (!name) continue;
    const parentId = typeof f.parentId === 'string' && f.parentId ? f.parentId : null;
    const order = typeof f.order === 'number' && Number.isFinite(f.order) ? f.order : Number.MAX_SAFE_INTEGER;
    const updatedAt = typeof f.updatedAt === 'string' && f.updatedAt ? f.updatedAt : undefined;
    const orderedAt = typeof f.orderedAt === 'string' && f.orderedAt ? f.orderedAt : undefined;
    seenIds.add(f.id);
    cleaned.push({ id: f.id, name, parentId, order, ...(updatedAt ? { updatedAt } : {}), ...(orderedAt ? { orderedAt } : {}) });
  }
  // Orphaned parents become roots (parent id not in the set).
  const idSet = new Set(cleaned.map((f) => f.id));
  const reparented = cleaned.map((f) =>
    f.parentId && !idSet.has(f.parentId) ? { ...f, parentId: null } : f
  );
  // Break cycles in one pass: an index alone leaves a deep chain's walk
  // quadratic, so each ancestor's depth is remembered as resolved and every
  // folder is visited once. A cycle moves to the root, never drops: two devices
  // that each drag a folder into the other make one neither saw, and deleting
  // the pair would take real folders and their notes.
  const byId = new Map(reparented.map((f) => [f.id, f]));
  const depth = new Map<string, number>();
  for (const start of reparented) {
    if (depth.has(start.id)) continue;
    // The chain from this folder up to something already known, a root, or a
    // repeat. A repeat is a cycle, and every folder on the way into it is
    // invalid too, which is what the 0 records.
    const chain: FolderDef[] = [];
    const onPath = new Set<string>();
    let current: FolderDef | undefined = start;
    let base = 0;
    while (current) {
      const known = depth.get(current.id);
      if (known !== undefined) {
        base = known;
        break;
      }
      if (onPath.has(current.id)) {
        base = 0;
        for (const f of chain) depth.set(f.id, 0);
        break;
      }
      onPath.add(current.id);
      chain.push(current);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    if (base === 0 && chain.some((f) => depth.get(f.id) === 0)) continue;
    for (let i = chain.length - 1; i >= 0; i--) {
      base += 1;
      depth.set(chain[i]!.id, base);
    }
  }
  return reparented.map((f) => ((depth.get(f.id) ?? 0) > 0 ? f : { ...f, parentId: null }));
}

/**
 * Sanitize a raw tombstone list from a settings blob, newest first, with
 * anything past the retention window or the length cap dropped.
 */
export function validateFolderTombstones(raw: unknown, now = Date.now()): FolderTombstone[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const cleaned: FolderTombstone[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const t = entry as Partial<FolderTombstone>;
    if (typeof t.id !== 'string' || !t.id || seen.has(t.id)) continue;
    if (typeof t.deletedAt !== 'string' || !t.deletedAt) continue;
    const at = Date.parse(t.deletedAt);
    if (Number.isNaN(at)) continue;
    // A stamp from the future belongs to a device with a wrong clock. It is
    // kept rather than dropped, because dropping it resurrects the folder,
    // which is the worse of the two mistakes.
    if (now - at > TOMBSTONE_RETENTION_MS) continue;
    seen.add(t.id);
    cleaned.push({ id: t.id, deletedAt: t.deletedAt });
  }
  cleaned.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : a.deletedAt > b.deletedAt ? -1 : 0));
  return cleaned.slice(0, TOMBSTONE_MAX);
}

/**
 * Merge two copies of the folder tree, neither authoritative. A folder only one
 * side holds is KEPT: absence is not evidence, so a device cannot delete by being
 * unaware, and an older client's wholesale write is healed by the next merge.
 * A folder both sides hold takes the later edit stamp, stamped over unstamped.
 */
export function mergeFolderTrees(
  local: FolderTree,
  remote: FolderTree,
  unstampedWinner: 'local' | 'remote',
  now = Date.now(),
): FolderTree {
  const deleted = new Map<string, FolderTombstone>();
  for (const t of [...remote.deleted, ...local.deleted]) {
    const existing = deleted.get(t.id);
    if (!existing || t.deletedAt > existing.deletedAt) deleted.set(t.id, t);
  }

  const live = new Map<string, FolderDef>();
  for (const f of remote.folders) live.set(f.id, f);
  for (const f of local.folders) {
    const existing = live.get(f.id);
    if (!existing) {
      live.set(f.id, f);
      continue;
    }
    if (f.updatedAt || existing.updatedAt) {
      if ((f.updatedAt ?? '') > (existing.updatedAt ?? '')) live.set(f.id, f);
    } else if (unstampedWinner === 'local') {
      // Neither side is stamped: the caller knows which side may hide an unpushed edit.
      live.set(f.id, f);
    }
    const winner = live.get(f.id) as FolderDef;
    const other = winner === f ? existing : f;
    // `order` follows the later `orderedAt` under the same parent: a drag renumbers
    // siblings nobody edited, and their new places must survive a stale copy.
    if (other.parentId === winner.parentId && (other.orderedAt ?? '') > (winner.orderedAt ?? '')) {
      live.set(f.id, { ...winner, order: other.order, orderedAt: other.orderedAt });
    }
  }
  // A tombstone is final. No edit stamp outranks it: a rename or a drag is
  // not a request to bring back something deleted elsewhere, and a drag
  // renumbers every sibling, so an edit that could outrank a deletion would
  // resurrect whatever was deleted on another device an hour ago.
  for (const id of deleted.keys()) live.delete(id);

  return {
    folders: validateFolders([...live.values()]),
    deleted: validateFolderTombstones([...deleted.values()], now),
  };
}

/** Whether two trees hold the same folders and the same tombstones. Used to
 *  decide whether a merge actually changed anything worth pushing. */
export function folderTreesEqual(a: FolderTree, b: FolderTree): boolean {
  if (a.folders.length !== b.folders.length) return false;
  if (a.deleted.length !== b.deleted.length) return false;
  const byId = new Map(b.folders.map((f) => [f.id, f]));
  for (const f of a.folders) {
    const other = byId.get(f.id);
    if (!other) return false;
    if (
      other.name !== f.name ||
      other.parentId !== f.parentId ||
      other.order !== f.order ||
      other.updatedAt !== f.updatedAt ||
      other.orderedAt !== f.orderedAt
    ) {
      return false;
    }
  }
  const byTomb = new Map(b.deleted.map((d) => [d.id, d.deletedAt]));
  return a.deleted.every((d) => byTomb.get(d.id) === d.deletedAt);
}

/**
 * Put folders from a backup back into a tree, additive by id: one already there
 * keeps its current look, so a restore never overwrites a later rename. A folder
 * this account DELETED stays deleted (its tombstone is final, so a restored copy
 * would only be removed again) and is counted in `skipped`.
 */
export function applyRestoredFolders(
  prev: FolderTree,
  restored: FolderDef[],
): { tree: FolderTree; added: number; skipped: number } {
  const have = new Set(prev.folders.map((f) => f.id));
  const gone = new Set(prev.deleted.map((d) => d.id));
  const incoming = restored.filter((f) => !have.has(f.id) && !gone.has(f.id));
  const skipped = restored.filter((f) => !have.has(f.id) && gone.has(f.id)).length;
  if (incoming.length === 0) return { tree: prev, added: 0, skipped };
  return {
    tree: {
      folders: validateFolders([...prev.folders, ...incoming]),
      deleted: prev.deleted,
    },
    added: incoming.length,
    skipped,
  };
}
