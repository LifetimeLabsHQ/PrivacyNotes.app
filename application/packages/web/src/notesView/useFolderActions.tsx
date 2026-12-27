import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmModal } from '../ConfirmModal';
import { CaretDown, Folder } from '../icons';
import { FolderGlyph } from '../looks/LookGlyph';
import { HoverLabel, IconUpgrade, RowChip } from '../ui';
import type { LocalNote } from '../db';
import {
  applyFolderPlacement,
  createFolder,
  deleteFolder,
  folderCounts as computeFolderCounts,
  moveFolder,
  reconcileImportedFolders,
  removeImportedFolders,
  renameFolder,
  subtreeIds,
  validateFolders,
  type FolderDef,
} from '../folders';
import { dropFolderLooks, validateItemStyles } from '../itemStyles';
import { carrySpaces, firstRootIn, folderSpaces, storedFolderSpaces, setRootSpace, storedRootSpace, type SpaceId } from '../spaces';
import { liveItemIds } from '../itemDrag';
import { requestLeaveVaultEdit } from '../editorMergeGuard';
import { keepsOpenItem } from './closedPane';
import { bulkMoveToFolder } from '../notesRepo';
import { loadLocalSettings, type UserSettings } from '../userSettings';
import type { FolderEdit } from '../tasks/taskFolders';
import { viewForFilterPick, type View } from '../views';

export function useFolderActions({
  taskPort,
  userSettings,
  mutateSettings,
  notes,
  activeNotes,
  listedNotes,
  selectedIds,
  refresh,
  runSync,
  foldersUnlocked,
  isPro,
  setShowUpgrade,
  discardIfEmpty,
  selectedId,
  setSelectedId,
  setDrawerOpen,
  setNotesListCollapsed,
  setSelectedFolder,
  view,
  setView,
  activeSpace,
  liveIds,
}: {
  taskPort?: import('./useStandalone').TaskPort;
  userSettings: UserSettings;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => false | void;
  /** The space a new root folder lands in ('personal' while spaces are off). */
  activeSpace: SpaceId;
  liveIds?: ReadonlySet<SpaceId>;
  notes: LocalNote[];
  activeNotes: LocalNote[];
  /** What the folder counts show: the items the All list holds. */
  listedNotes: LocalNote[];
  selectedIds: Set<string>;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  foldersUnlocked: boolean;
  /** Drives the gold rocket on the folder chip. Keyed off isPro, NOT
   *  foldersUnlocked, so the demo keeps the Pro label on a feature it
   *  unlocks as a teaser. */
  isPro: boolean;
  setShowUpgrade: (next: { trigger: 'folders' }) => void;
  discardIfEmpty: (id: string | null) => Promise<boolean>;
  selectedId: string | null;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setDrawerOpen: Dispatch<SetStateAction<boolean>>;
  setNotesListCollapsed?: Dispatch<SetStateAction<boolean>>;
  selectedFolder: string | null;
  setSelectedFolder: Dispatch<SetStateAction<string | null>>;
  view: View;
  setView: Dispatch<SetStateAction<View>>;
}) {
  // Every folder edit goes through here, so a folder that becomes a root
  // keeps its space and a new root lands in the active one.
  const spaceRef = useRef(activeSpace);
  spaceRef.current = activeSpace;
  // `space` overrides the active space for a caller that decided it earlier.
  function treeEdit(updater: FolderEdit, space?: SpaceId): FolderEdit {
    return (prev) => {
      const next = updater(prev);
      if (next === prev || next.folders === prev.folders) return next;
      const itemStyles = carrySpaces(prev.folders, next.folders, next.itemStyles, space ?? spaceRef.current, prev.itemStyles);
      return itemStyles === next.itemStyles ? next : { ...next, itemStyles };
    };
  }
  const mutateFolders = useCallback(
    (updater: FolderEdit, space?: SpaceId) => mutateSettings(treeEdit(updater, space)),
    [mutateSettings],
  );

  const { t } = useTranslation('notes');

  /** Folder picker modal - filing note(s) or re-parenting a folder. */
  const [folderPicker, setFolderPicker] = useState<
    // currentFolderId is undefined for a mixed multi-select: the picker then
    // marks nothing as current, rather than falsely claiming "Unfiled".
    // `space`: filing into a specific space's folders.
    | { mode: 'note'; noteIds: string[]; currentFolderId: string | null | undefined; space?: SpaceId }
    | { mode: 'folder'; folderId: string }
    | null
  >(null);
  /** Folder delete confirmation (contents move up to the parent). */
  const [folderDeleteConfirm, setFolderDeleteConfirm] = useState<{ id: string; name: string } | null>(null);

  const [filing, setFiling] = useState<{
    rows: LocalNote[]; owner: string; space: SpaceId; count: number; folder: string; run: () => unknown; cancel?: () => void;
  } | null>(null);
  const canFile = filing && filing.owner === taskPort?.scope.owner &&
    filing.rows.every(n => taskPort.scope.access()?.canRead(n));
  const filingConfirm = canFile && (
      <ConfirmModal title={t('shell:spaces.moveToSpaceTitle')} confirmLabel={t('shell:standalone.moveTo')}
        focusCancel onConfirm={() => void filing.run()} onClose={() => { filing.cancel?.(); setFiling(null); }}>
        {t('shell:standalone.fileInbox', { count: filing.count, space: taskPort.spaceName(filing.space), folder: filing.folder })}
      </ConfirmModal>
    );

  useEffect(() => {
    if (filing && !canFile) { filing.cancel?.(); setFiling(null); }
  }, [filing, canFile]);

  function hasTasks(id: string) {
    if (!taskPort) return false;
    const subtree = subtreeIds(userSettings.folders, id);
    return notes.some(n => n.type === 'taskItem' && !n.deleted && n.folderId && subtree.has(n.folderId));
  }

  async function changeBranch(id: string, edit: FolderEdit, reverse?: FolderEdit) {
    const port = taskPort!;
    const fail = () => port.toast(t('shell:standalone.changed'));
    try {
      const { planFiling, commitFiling } = await import('../tasks/taskFolders');
      const plan = planFiling(port.scope, notes, id, userSettings, edit);
      const crossing = plan.moves.filter(m => plan.before.find(n => n.id === m.id)?.trackers?.taskSpace !== m.spaceId);
      if (crossing.length) {
        const agreed = await new Promise<boolean>(resolve => {
          setFiling({ rows: plan.before, owner: port.scope.owner, space: crossing[0]!.spaceId, count: crossing.length,
            folder: userSettings.folders.find(f => f.id === id)!.name, run: () => resolve(true), cancel: () => resolve(false) });
        });
        if (!agreed) return false as const;
      }
      const result = await commitFiling(port.scope, plan, edit, mutateSettings);
      await port.committed(result.after, result.before);
      if (!reverse) return;
      return async () => {
        try {
          const back = planFiling(port.scope, result.after, id, loadLocalSettings(), reverse, result);
          if (back.tree !== plan.next || back.next !== plan.tree) return fail();
          const undone = await commitFiling(port.scope, back, reverse, mutateSettings);
          await port.committed(undone.after, undone.before);
        } catch { fail(); }
      };
    } catch (err) {
      if (err instanceof Error && err.message === 'access') port.toast(t('shell:standalone.unlockFolder'));
      else fail();
      return false as const;
    }
  }

  // Merge folders rebuilt by an importer (Obsidian) into the settings tree.
  // Reuses any existing folder whose path already matches (so re-importing
  // the same vault does not duplicate the tree), or, for our own backup, the
  // folder still live under the id the backup saved for it, and returns
  // imported-id -> final-id so the caller can remap each note's folderId.
  // Free accounts can browse the imported folders (folder actions stay
  // Pro-gated); an upgrade unlocks editing them with no re-import.
  // `rootParent` is the folder the import window's "Add to" row names.
  // `created` lists the folders the merge made, for `undoImportedFolders`.
  const mergeImportedFolders = useCallback(
    (
      incoming: FolderDef[],
      originalIds?: ReadonlyMap<string, string>,
      rootParent: string | null = null,
      space?: SpaceId,
      restoreStyles?: unknown,
    ): { idMap: Map<string, string>; created: string[] } => {
      if (incoming.length === 0) return { idMap: new Map(), created: [] };
      // Reconciled against the tree the updater is handed, never against a
      // copy from render: that copy can predate the first pull, and a tree
      // rebuilt from it would replace every folder it did not know about.
      // mutateSettings runs the updater before it returns, so the map is
      // filled by the time the caller reads it.
      let idMap = new Map<string, string>();
      let created: string[] = [];
      const saved = mutateFolders((prev) => {
        const saved = restoreStyles === undefined ? undefined : validateItemStyles(restoreStyles);
        const merged = reconcileImportedFolders(prev.folders, incoming, originalIds, rootParent,
          saved && ((id, source) => source === 'saved'
            ? storedRootSpace(saved, originalIds?.get(id) ?? id)
            : storedRootSpace(prev.itemStyles, id)));
        idMap = merged.idMap;
        created = merged.created;
        return { ...prev, folders: validateFolders(merged.folders) };
      }, space);
      if (saved === false) throw new Error(t('shell:markdown.saveFailed'));
      return { idMap, created };
    },
    [mutateFolders, t]
  );

  // The "Add to" row's new folder, named after the source, at the top of the
  // open space (or of `space`, when the caller decided it before an await).
  // A second import from the same source reuses it; `created` says which.
  const createImportFolder = useCallback(
    (name: string, space?: SpaceId): { id: string; created: boolean } | null => {
      const into = space ?? spaceRef.current;
      let made: { id: string; created: boolean } | null = null;
      const saved = mutateFolders((prev) => {
        const res = createFolder(prev.folders, name, null);
        if (!res) return prev;
        const spaces = folderSpaces(prev.folders, prev.itemStyles, liveIds);
        const same = prev.folders.find(
          (f) => !f.parentId && f.name === res.created.name && (spaces.get(f.id) ?? 'personal') === into,
        );
        made = same ? { id: same.id, created: false } : { id: res.created.id, created: true };
        return same ? prev : { ...prev, folders: res.folders };
      }, into);
      return saved === false ? null : made;
    },
    [mutateFolders, liveIds]
  );

  // A failed import takes back the folders it made, never one the vault had
  // (removeImportedFolders in folders.ts). Against the tree the updater is
  // handed, so a pull that landed during the import is kept. The failed
  // write filed no note, so a note in one of them is one the person put
  // there meanwhile, and that folder stays.
  function undoImportedFolders(ids: readonly string[]) {
    if (ids.length === 0) return;
    const created = new Set(ids);
    const inUse = new Set(notes.flatMap((n) => (n.folderId && created.has(n.folderId) ? [n.folderId] : [])));
    mutateFolders((prev) => {
      const next = removeImportedFolders({ folders: prev.folders, deleted: prev.foldersDeleted }, created, inUse);
      if (next.removed.size === 0) return prev;
      return {
        ...prev,
        folders: next.folders,
        foldersDeleted: next.deleted,
        itemStyles: dropFolderLooks(prev.itemStyles, next.removed),
      };
    });
  }

  // ── Folders (Pro) ───────────────────────────────────────────────
  // A folder is a filter: selecting one mirrors handleSelectTag. The
  // definitions live in userSettings.folders; every mutation goes
  // through mutateSettings so the settings generation guard applies.

  async function handleSelectFolder(id: string | null) {
    if (!keepsOpenItem(viewForFilterPick(view, id !== null)) && requestLeaveVaultEdit(() => void selectFolderNow(id))) return;
    await selectFolderNow(id);
  }

  async function selectFolderNow(id: string | null) {
    const previousId = selectedId;
    setSelectedFolder(id);
    // The current view and any active tag are kept: folder + tag + view
    // compose as one combined filter (the folder narrows whatever pillar
    // and tag are active). Views that cannot take a vault folder filter
    // (Trash, Home, Calendar and disk-backed Markdown) bounce to All items,
    // the same landing handleSelectTag uses. handleSelectView clears both
    // filters in the other direction.
    const nextView: View = viewForFilterPick(view, id !== null);
    if (nextView !== view) setView(nextView);
    setDrawerOpen(false);
    // Picking a folder while the list is collapsed re-opens the list so the
    // notes inside it are immediately visible (#1163).
    setNotesListCollapsed?.(false);
    // The open item stays open on a wide screen (#823).
    if (keepsOpenItem(nextView)) return;
    setSelectedId(null);
    const discarded = await discardIfEmpty(previousId);
    if (discarded) {
      await refresh();
      void runSync();
    }
  }

  /** Effective browse mode. The Folders view itself is visible to every
   *  account - free users can switch to it and look around; every
   *  folder ACTION (create, rename, move, delete, file a note) is what
   *  carries the Pro gate. */
  const effectiveBrowseMode: 'tags' | 'folders' = userSettings.sidebarBrowse;

  function handleBrowseChange(mode: 'tags' | 'folders') {
    mutateSettings((prev) => ({ ...prev, sidebarBrowse: mode }));
  }

  /** One shared upsell for every locked folder action. */
  function openFoldersUpsell() {
    setShowUpgrade({ trigger: 'folders' });
  }

  /** Create a folder and return its id (used by tree + picker). */
  function handleCreateFolder(name: string, parentId: string | null, space?: SpaceId, firstOnly = false): string | null {
    if (!foldersUnlocked) {
      openFoldersUpsell();
      return null;
    }
    // Built inside the updater, against the tree the cache holds. Sibling
    // order and the depth check both read the existing tree, and a copy
    // taken from React can be older than the cache on a device whose first
    // sync has just landed.
    let created: FolderDef | null = null;
    let existing: string | undefined;
    const saved = mutateFolders((prev) => {
      if (firstOnly && space && !parentId) {
        existing = firstRootIn(prev.folders, storedFolderSpaces(prev.folders, prev.itemStyles), space) ?? undefined;
        if (existing) return prev;
      }
      const result = createFolder(prev.folders, name, parentId);
      if (!result) return prev;
      created = result.created;
      return { ...prev, folders: result.folders };
    }, space);
    if (existing) return existing;
    if (saved === false || !created) return null;
    void runSync();
    return (created as FolderDef).id;
  }

  function handleRenameFolder(id: string, name: string): false | void {
    if (!foldersUnlocked) {
      openFoldersUpsell();
      return;
    }
    if (mutateFolders((prev) => ({ ...prev, folders: renameFolder(prev.folders, id, name) })) === false) return false;
    void runSync();
  }

  /** Put a root folder, its subfolders and their items in a space. */
  function handleMoveFolderToSpace(id: string, space: SpaceId) {
    if (!foldersUnlocked) {
      openFoldersUpsell();
      return false;
    }
    const assign = (to: SpaceId): FolderEdit => prev => ({ ...prev, itemStyles: setRootSpace(prev.itemStyles, id, to) });
    if (hasTasks(id)) return changeBranch(id, assign(space), assign(storedRootSpace(userSettings.itemStyles, id)));
    const saved = mutateSettings(assign(space));
    if (saved === false) return false;
    void runSync();
  }

  function handleMoveFolder(id: string, newParentId: string | null) {
    if (!foldersUnlocked) {
      openFoldersUpsell();
      return;
    }
    const move: FolderEdit = prev => ({ ...prev, folders: moveFolder(prev.folders, id, newParentId) });
    if (hasTasks(id)) { void changeBranch(id, treeEdit(move)); return; }
    if (mutateFolders(move) === false) return;
    void runSync();
  }

  /**
   * Commit a drag in the folder tree. A drop either reorders siblings or
   * re-parents the folder, and this is the one path for both: `parentId` is
   * where it lands and `orderedIds` is that parent's children as they read
   * ON SCREEN afterwards, not a rearrangement of stored order. While the
   * tree is sorted by name or entries the two are different lists, and
   * writing the stored one moves a folder somewhere nobody dropped it.
   *
   * The caller switches that device to Custom sort in the same gesture -
   * without it the sort that was in force would immediately overrule the
   * drop, and the whole drag would look like it did nothing.
   */
  function handleReorderFolders(id: string, parentId: string | null, orderedIds: string[]) {
    if (!foldersUnlocked) {
      openFoldersUpsell();
      return;
    }
    const place: FolderEdit = prev => ({ ...prev, folders: applyFolderPlacement(prev.folders, id, parentId, orderedIds) });
    if (hasTasks(id)) { void changeBranch(id, treeEdit(place)); return; }
    const saved = mutateFolders(place);
    if (saved === false) return;
    void runSync();
  }

  /** Delete a folder: its notes move up to its parent, and its subfolders
   *  move up too, or with `withSubfolders` are deleted with it. Ungated so
   *  free accounts can always remove imported or starter folders. */
  async function handleDeleteFolder(id: string, withSubfolders = false) {
    let reparentTo: string | null = null;
    let removed = new Set<string>([id]);
    const remove: FolderEdit = prev => {
      const next = deleteFolder({ folders: prev.folders, deleted: prev.foldersDeleted }, id, withSubfolders);
      reparentTo = next.reparentTo;
      removed = next.removed;
      return {
        ...prev,
        folders: next.folders,
        foldersDeleted: next.deleted,
        itemStyles: dropFolderLooks(prev.itemStyles, next.removed),
      };
    };
    const guarded = hasTasks(id);
    const saved = guarded ? await changeBranch(id, treeEdit(remove)) : mutateFolders(remove);
    if (saved === false) return;
    const reparentSelection = () => setSelectedFolder((current) => current && removed.has(current) ? reparentTo : current);
    // The rail can clear missing folders as soon as the new tree renders.
    reparentSelection();
    if (!guarded && removed.size && await bulkMoveToFolder({ removedFolders: removed }, reparentTo)) await refresh();
    reparentSelection();
    void runSync();
  }

  /** File note(s) into a folder via the shared picker. */
  async function handleMoveNotesToFolder(noteIds: string[], folderId: string | null, space?: SpaceId) {
    if (!foldersUnlocked) {
      openFoldersUpsell();
      return false;
    }
    const ids = new Set(noteIds);
    const tasks = notes.filter(n => n.type === 'taskItem' && ids.has(n.id));
    if (!folderId && space && space !== 'personal' && tasks.length !== ids.size) {
      taskPort?.toast(t('shell:standalone.fileBeforeMove'));
      setFolderPicker({ mode: 'note', noteIds, currentFolderId: undefined, space });
      return false;
    }
    if (tasks.length) {
      const access = taskPort?.scope.access();
      if (!taskPort || !access || tasks.some(n => n.locked || !access.canRead(n))) {
        taskPort?.toast(t('shell:standalone.unlockFolder'));
        return false;
      }
      const spaceId = folderId ? access.folderSpace(folderId) : space;
      if (folderId && !spaceId) return false;
      const crossing = tasks.filter(n => spaceId && n.trackers?.taskSpace !== spaceId);
      const save = () => taskPort.selection(noteIds, { kind: 'file', folderId, spaceId, confirmed: !!crossing.length },
        rest => bulkMoveToFolder(rest, folderId));
      if (spaceId && crossing.length) {
        setFiling({ rows: tasks, owner: taskPort.scope.owner, space: spaceId, count: crossing.length,
          folder: userSettings.folders.find(f => f.id === folderId)?.name ?? t('shell:folders.unfiled'), run: save });
        return false;
      }
      if (await save() === undefined) return false;
    } else await bulkMoveToFolder(noteIds, folderId);
    await refresh();
    void runSync();
    return true;
  }

  /**
   * A list item dropped on a sidebar folder (an id) or on Unfiled (null).
   * Only live notes move, and only into a folder that still exists: a sync
   * can delete one during the drag. The move then takes the Move dialog's
   * path, so a free account gets the same upgrade window.
   */
  function handleDropOnFolder(ids: string[], folderId: string | null, space?: SpaceId) {
    const live = liveItemIds(ids, activeNotes);
    if (live.length === 0) return;
    if (folderId !== null && !userSettings.folders.some((f) => f.id === folderId)) return;
    if (live.length !== ids.length && !folderId && space && space !== 'personal') return;
    void handleMoveNotesToFolder(live, folderId, space);
  }

  const folderCounts = useMemo(() => computeFolderCounts(listedNotes), [listedNotes]);

  /** Folder chip for the editor tag bar (filing method E) - shows where
   *  the note lives, click opens the shared picker. Used by both the
   *  markdown/task tag row and the vault item tag row. A free account
   *  gets no chip: it cannot file a note, so the chip was an empty slot
   *  that only opened the upsell. The sidebar keeps its Folders entry. */
  const folderChipFor = (note: LocalNote) => {
    if (!foldersUnlocked) return null;
    const noteFolder = note.folderId
      ? userSettings.folders.find((f) => f.id === note.folderId)
      : undefined;
    // A read-only note shows where it lives but does not move from here
    // (GitHub #706): the same chip as plain text, with no caret.
    // The folder is the ONE place a note lives, the tags are however many
    // labels it carries, and RowChip's square shape carries that split. The
    // chip stays ACCENT like everything else in the row - only the folder
    // GLYPH is amber, which is the app's mark for a folder in the tree and the
    // picker too. Unfiled is RowChip's dashed "nothing here yet".
    // The sidebar's folder mark, unchanged: same amber, same default weight.
    // One folder looks like a folder everywhere, and the chip is not the place
    // to fork that.
    const glyph = noteFolder ? (
      <FolderGlyph folderId={noteFolder.id} className="shrink-0 text-label" />
    ) : (
      <Folder className="shrink-0 text-label" />
    );
    const name = noteFolder ? noteFolder.name : t('shell:folders.chipUnfiled');
    if (note.locked === 1) return <RowChip icon={glyph} empty={!noteFolder}>{name}</RowChip>;
    return (
      <HoverLabel label={t('shell:contextMenu.moveToFolder')} pro={!isPro} position="below" className="inline-flex shrink-0">
        <RowChip
          icon={glyph}
          empty={!noteFolder}
          onClick={() =>
            setFolderPicker({ mode: 'note', noteIds: [note.id], currentFolderId: note.folderId ?? null })
          }
          label={t('shell:contextMenu.moveToFolder')}
          trailing={
            <>
              <CaretDown size={9} className="shrink-0 opacity-70" />
              {/* Same trailing gold rocket the Folders segment carries in the
                  sidebar rail. Only the demo reaches it: the demo unlocks folders
                  as a teaser and still labels them Pro. */}
              {!isPro && <span className="shrink-0 inline-flex"><IconUpgrade size={11} /></span>}
            </>
          }
        >
          {name}
        </RowChip>
      </HoverLabel>
    );
  };

  /** Bulk "Move to folder" from the selection toolbar. Opens the shared
   *  picker for every selected note; currentFolderId is only pre-selected
   *  when the whole selection already shares one folder, so a mixed
   *  selection never claims a folder it isn't all in. */
  function handleBulkMoveToFolder() {
    if (!foldersUnlocked) {
      openFoldersUpsell();
      return;
    }
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    const folderIds = new Set(
      ids.map((id) => notes.find((n) => n.id === id)?.folderId ?? null),
    );
    setFolderPicker({
      mode: 'note',
      noteIds: ids,
      currentFolderId: folderIds.size === 1 ? [...folderIds][0] ?? null : undefined,
    });
  }

  const picked = folderPicker?.mode === 'note' ? new Set(folderPicker.noteIds) : null;
  const members = picked ? notes.filter(n => picked.has(n.id)) : [];
  const onlyTasks = !!picked?.size && picked.size === members.length && members.every(n => n.type === 'taskItem');
  const spaces = new Set(members.map(n => n.type === 'taskItem' ? n.trackers?.taskSpace as SpaceId : 'personal'));

  return {
    mutateFolders,
    mergeImportedFolders,
    createImportFolder,
    undoImportedFolders,
    folderPicker: folderPicker && { ...folderPicker, onlyTasks, currentSpace: spaces.size === 1 ? [...spaces][0] : null },
    setFolderPicker,
    folderDeleteConfirm,
    filingConfirm,
    setFolderDeleteConfirm,
    handleSelectFolder,
    effectiveBrowseMode,
    handleBrowseChange,
    openFoldersUpsell,
    handleCreateFolder,
    handleRenameFolder,
    handleMoveFolder,
    handleMoveFolderToSpace,
    handleReorderFolders,
    handleDeleteFolder,
    handleMoveNotesToFolder,
    handleDropOnFolder,
    folderCounts,
    folderChipFor,
    handleBulkMoveToFolder,
  };
}
