/**
 * Folder definitions and pure helpers (Pro folders feature).
 *
 * Folders are a small synced array on UserSettings (see userSettings.ts)
 * - a handful of { id, name, parentId, order } rows forming a tree that
 * nests to any depth. Notes point at a folder via `folderId` inside their
 * encrypted payload; the definitions here never touch the server in
 * plaintext either (they ride the encrypted user_settings blob).
 *
 * A folder is as precious as a note and merges like one. Two devices that
 * each hold part of the tree end up with all of it: `mergeFolderTrees`
 * unions by id, the later edit stamp wins a shared id, and a deletion is
 * carried as a tombstone so it can propagate without a device's mere
 * ignorance of a folder ever counting as a request to remove it. The array
 * used to be replaced wholesale by whichever device wrote last, which is
 * how one stale copy could take an account's whole filing system with it.
 *
 * The helpers are pure apart from the edit stamp they read off the clock.
 * Callers apply results through NotesView's `mutateSettings` so the
 * settings generation guard stays intact.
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
   * When `order` last changed, ISO, on the dragged folder AND on every
   * sibling a drag renumbered. `updatedAt` cannot carry that: it is the
   * stamp for the name too, so stamping a shifted sibling with it would let
   * a drag overrule a rename. Without it, a sibling's new index lost every
   * merge against the server's older copy and the drop snapped back
   * (GitHub #855). Absent reads as older than any stamped order.
   */
  orderedAt?: string;
}

/**
 * A folder the user deleted. Deletion has to be a RECORD rather than an
 * absence, because the tree merges across devices: a device that simply
 * lacks a folder is indistinguishable from one that never heard of it, and
 * guessing wrong either resurrects a deleted folder or destroys a live one.
 * These live in `UserSettings.foldersDeleted`, beside the live tree rather
 * than inside it, so every reader of `folders` still sees exactly the
 * folders a person would expect and needs no filter of its own.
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
 * How long a tombstone is kept. A device that has been offline for longer
 * than this still holds the folder as live, and with the tombstone gone the
 * merge would take it back, so the window has to outlast any plausible
 * absence. Six months does; a week would not.
 * Spec: docs/internal/design-decisions.md (folder tombstone retention)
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
 * Every new vault opens on a small tree, the same one the public demo
 * shows. The ids live here and the rest of the table lives in
 * `welcomeNote.ts`, which seeds it: the sidebar needs to recognise a
 * starter folder, and it should not carry the names and the nesting into
 * the boot path to do that.
 *
 * The ids are fixed and permanent. They are what an already-seeded vault
 * matches on, and what a seed file's `folder:` frontmatter resolves through.
 * Spec: docs/internal/specs/folders.md (starter tree)
 */
export const SEED_FOLDER_IDS = {
  PrivacyNotes: 'f01de001-0000-4000-8000-000000000004',
  Markdown: 'f01de001-0000-4000-8000-000000000005',
  Security: 'f01de001-0000-4000-8000-000000000006',
  Travel: 'f01de001-0000-4000-8000-000000000001',
} as const;

/**
 * How the sidebar orders sibling folders. 'custom' is the order the user
 * dragged them into, which lives in `FolderDef.order` and therefore syncs;
 * this CHOICE syncs beside it, because a hand-made order is work the user
 * did and it should follow the account rather than the device that made it.
 * Which folders are open stays per-device - that is about the screen you
 * are looking at, not about the content.
 * Spec: docs/internal/design-decisions.md (folders sort by Custom)
 */
export type FolderSortField = 'name' | 'entries' | 'custom';
export type FolderSortDir = 'asc' | 'desc';

export function isFolderSortField(v: unknown): v is FolderSortField {
  return v === 'name' || v === 'entries' || v === 'custom';
}

/**
 * The sibling comparator every surface that draws the tree uses: name
 * (locale-aware) or direct note count, with the other axis as tie-breaker
 * so the order is stable. 'custom' returns undefined - `childrenOf` has
 * already sorted by the stored order, which is exactly what a hand-made
 * order is.
 *
 * It lives here rather than in the sidebar because the Move dialog draws
 * the same folders and must draw them in the same sequence. The dialog
 * showed the stored order whatever the sidebar was set to, so a tree
 * sorted by name in the rail read as an unsorted list the moment you filed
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
 * 1-based depth of a folder (root = 1). 0 when the id is unknown.
 *
 * `byId` is the caller's index when the caller has one. Built here otherwise,
 * which is right for a single lookup and quadratic inside a loop: rebuilding
 * it per folder is what made validating an imported tree cost 369 ms at four
 * thousand folders and tens of seconds at forty, on every boot rather than
 * once.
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
 * The folder half of the list filter: which `folderId` values belong in the
 * list of the open folder. Off, a folder holds its direct members only; on,
 * it holds its whole branch. Unfiled has no branch, so the switch never
 * reaches it. The branch is built once here, not once per note.
 * Spec: docs/internal/specs/folder-subfolders.md (section 4)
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
 * The chip label of every folder below `rootId`: its path under the open
 * folder, so two subfolders that share a name read apart in a combined list.
 * More than two levels down, the leading levels give way to an ellipsis,
 * because the chip truncates and its leaf is the part that matters.
 * Spec: docs/internal/specs/folder-subfolders.md (D4)
 */
/**
 * Full path label for every folder ("Prose / Arabic", or "… / Parent / Child"
 * beyond two levels), or relative to `rootId` when a branch is open. Used by
 * Group by Folder headers so sibling subtrees sharing leaf names read apart.
 */
export function folderPathLabels(folders: FolderDef[], rootId: string | null = null): Map<string, string> {
  if (rootId) return branchPathLabels(folders, rootId);
  const byId = new Map(folders.map((f) => [f.id, f]));
  const labels = new Map<string, string>();
  for (const f of folders) {
    const names: string[] = [];
    const seen = new Set<string>();
    let current: FolderDef | undefined = f;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      names.unshift(current.name);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    labels.set(f.id, names.length > 2 ? ['…', ...names.slice(-2)].join(' / ') : names.join(' / '));
  }
  return labels;
}

export function branchPathLabels(folders: FolderDef[], rootId: string): Map<string, string> {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const labels = new Map<string, string>();
  for (const id of subtreeIds(folders, rootId)) {
    if (id === rootId) continue;
    const names: string[] = [];
    const seen = new Set<string>();
    let current = byId.get(id);
    while (current && current.id !== rootId && !seen.has(current.id)) {
      seen.add(current.id);
      names.unshift(current.name);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    labels.set(id, names.length > 2 ? ['…', ...names.slice(-2)].join(' / ') : names.join(' / '));
  }
  return labels;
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
 * renumber the destination's children to exactly `orderedIds`.
 *
 * The single writer of `order`, and the counterpart to `childrenOf`, which
 * is its only reader. `orderedIds` is the destination parent's children as
 * they will READ ON SCREEN after the drop, `id` included - built from the
 * rendered rows, never from stored order, because under a name or entries
 * sort the two are different lists and rearranging the stored one moves a
 * folder somewhere nobody dropped it.
 *
 * Both affected sibling lists are renumbered 0..n-1, so `order` can never
 * collide or leave a gap a later insert would have to guess at. A move the
 * tree refuses (into the folder's own subtree, or under an unknown parent)
 * and a sequence with a repeated or foreign id, or without the folder, are
 * rejected whole rather than half-applied. A sequence that leaves siblings
 * out (the tree did not show them) keeps those in their places.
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
  // folders of the other one (GitHub #621, a drop that did nothing). Each
  // sibling the drop did not see goes back after the sibling it follows now.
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
    // instead, which the merge reads for `order` alone (GitHub #855).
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
 * Delete a folder. Child folders move up to the deleted folder's parent,
 * or, with `withSubfolders`, go too, the whole branch at once. The caller
 * must move the notes of every folder in `removed` to `reparentTo`
 * (bulkMoveToFolder). Notes are never deleted here.
 *
 * `deleted` gains one tombstone per removed folder, which carries the
 * deletion to the other devices. Removing a folder from the array is not
 * enough on its own: every other device would read the absence as a gap in
 * this device's knowledge and hand the folder back on the next merge.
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
 *
 * The PORTABLE form of a folder membership. `folderId` is a UUID that means
 * nothing outside the account that generated it, so it is the right key for
 * a restore and the wrong one for an export somebody opens in another app.
 * Returns an empty array for an unfiled note or an id with no folder, so a
 * caller can treat "no path" and "not filed" the same way.
 */
export function folderNamePath(folders: FolderDef[], id: string | null): string[] {
  if (!id) return [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  if (!byId.has(id)) return [];
  return [...ancestorIds(folders, id).reverse(), id]
    .map((fid) => byId.get(fid)?.name)
    .filter((name): name is string => !!name);
}

/**
 * Merge an imported folder subtree into an existing tree, reusing any
 * folder whose full path (name chain from the root) already exists instead
 * of duplicating it. Returns the combined folders plus a map from each
 * imported folder id to its final id in the merged tree, so callers can
 * remap every note's folderId, and the ids of the folders it created, which
 * are the only ones a failed import may take back (`removeImportedFolders`).
 *
 * `originalIds` comes from our own backup: the id each imported folder had
 * in the account that wrote it. A folder `existing` still holds under that
 * id is that folder, renamed or moved since or not, and is reused before any
 * name is compared, which is the only thing that tells two same-named
 * siblings apart. A deleted folder is not in `existing`, so its id never
 * comes back; the name path builds a new folder in its place.
 *
 * `rootParent` is the folder the person chose to add the import to: the
 * source's top-level folders go under it, and the name match runs among its
 * children, so an import never joins a same-named folder elsewhere.
 *
 * Precondition: `imported` lists parents before children (every importer's
 * tree builder creates ancestors first), so a folder's parent is already
 * mapped when we reach it.
 */
export function reconcileImportedFolders(
  existing: FolderDef[],
  imported: FolderDef[],
  originalIds?: ReadonlyMap<string, string>,
  rootParent: string | null = null,
): { folders: FolderDef[]; idMap: Map<string, string>; created: string[] } {
  let folders = [...existing];
  const live = new Set(existing.map((f) => f.id));
  const idMap = new Map<string, string>();
  const created: string[] = [];
  for (const inc of imported) {
    const original = originalIds?.get(inc.id);
    if (original && live.has(original)) {
      idMap.set(inc.id, original);
      continue;
    }
    const parentId = inc.parentId ? idMap.get(inc.parentId) ?? rootParent : rootParent;
    const match = folders.find(
      (f) => f.parentId === parentId && f.name === inc.name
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
    } else if (parentId) {
      // Unusable name: keep notes on the nearest real folder.
      idMap.set(inc.id, parentId);
    }
  }
  return { folders, idMap, created };
}

/**
 * Take back the folders a failed import created (backlog 217). `created`
 * holds only ids the import made itself, each a fresh uuid, so a folder the
 * vault had is never in it. A made folder is still kept when something not
 * from the import is in it by now: a folder a pull or the person put inside
 * it, or a note filed in it (`inUse`). Its made parents are kept with it.
 * The rest go through `deleteFolder`, deepest first, so each leaves a
 * tombstone and goes from other devices too if the tree already synced.
 * Answers the input arrays unchanged when there is nothing to take back.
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
 * Sanitize a raw folders array from a settings blob. Drops an entry with no
 * id, a repeated id or an empty name, and coerces a bad `order` to append.
 * A folder whose parent is missing from the set, or that sits in a cycle, is
 * kept and moved to the root, never dropped: a merge in which one device
 * deleted the parent while another edited the child leaves the child pointing
 * at nothing, and `deleteFolder` relies on this when its re-parent is lost
 * that way.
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
  // Break cycles, in one pass over the whole set rather than one walk per
  // folder. A shared index alone is not enough: the walk itself is as long as
  // the chain, so a single deep tree stays quadratic. Each ancestor's depth is
  // remembered as it is resolved, so every folder is visited once.
  //
  // A folder in a cycle is moved to the root rather than dropped. Two devices
  // that each drag one folder into the other produce a cycle neither of them
  // made, and deleting the pair would take a real folder, and every note
  // filed in it, for a conflict the person never saw. A folder at the root is
  // wrong about where it sits and right about existing.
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
 * Merge two copies of the folder tree, neither of which is authoritative.
 *
 * The rules, in the order they are applied:
 * - A tombstone on either side deletes the folder, for good. Nothing brings a
 *   deleted folder back except creating a new one.
 * - A folder only one side holds is KEPT. This is the whole point: absence
 *   is not evidence, so a device cannot remove a folder by being unaware of
 *   it, and an older client that writes the array wholesale is healed by the
 *   next device to merge rather than believed.
 * - A folder both sides hold resolves to the later edit stamp. A stamped
 *   copy beats an unstamped one, because a client that records edits wrote
 *   it later than one that does not. With neither stamped, `unstampedWinner`
 *   decides, and the caller knows which side can be hiding an unpushed edit.
 * - `order` then follows the later `orderedAt`, when both copies sit under
 *   the same parent. A drag renumbers siblings nobody edited, and their new
 *   places must survive a merge against a copy from before the drag.
 *
 * A folder that a tombstone removes takes its children with it only insofar
 * as `validateFolders` re-parents them to the root; nothing here deletes a
 * folder the user did not delete.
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
      live.set(f.id, f);
    }
    const winner = live.get(f.id) as FolderDef;
    const other = winner === f ? existing : f;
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
 * Put folders from a backup back into a tree.
 *
 * Additive by id: a folder that is already there keeps whatever it looks
 * like now, so restoring twice does nothing the second time and a restore
 * never overwrites a rename made since the backup.
 *
 * A folder this account has DELETED stays deleted. Its tombstone is final,
 * so putting the folder back would only have it removed again by the next
 * device that still holds the deletion, which reads as the restore silently
 * failing. Skipping it is the honest outcome, and the count says how many.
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
