import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ContextMenu, closedMenuJustNow, type ContextMenuItem } from './ContextMenu';
import { SIDEBAR_ACTIVE, SIDEBAR_DROP_INSIDE, SIDEBAR_ICON_PX, SIDEBAR_ROW_MENU_BUTTON } from './sidebarUI';
import { FolderTreeView, type FolderTreeViewProps } from './FolderTreeView';
import { INDENT_PX, MAX_INDENT_LEVEL, useFolderExpansion } from './folderTreeState';
import { FolderNameInput } from './FolderNameInput';
import { DashedAddButton } from './ui';
import {
  canCreateChild,
  folderSiblingSorter,
  folderTotals,
  type FolderSortDir,
  type FolderSortField,
  UNFILED_ID,
  type FolderDef,
} from './folders';
import {
  ArrowElbowDownRight,
  ArrowsInLineVertical,
  ArrowsOutLineVertical,
  DotsThree,
  Folder,
  FolderPlus,
  Palette,
  PencilSimple,
  Prohibit,
  Trash,
  PILLAR_GLYPHS,
} from './icons';

/**
 * Nested folder tree for the sidebar's Folders browse mode (Pro).
 *
 * The tree itself - carets, guide lines, indent, the tinted expanded
 * branch, drag to reorder - lives in `FolderTreeView`, which the Move
 * dialog renders too. This file owns what only the sidebar has: the
 * direct-member count, the "..." row menu, the inline create and rename
 * inputs, the Pro lock, the Unfiled row and the New folder button.
 */

interface OpenFolderMenu {
  id: string;
  /** Desired top-left corner in viewport coords; clamped on-screen at render. */
  x: number;
  y: number;
}

export interface FolderTreeProps {
  folders: FolderDef[];
  /** Direct-member note counts per folder id. */
  counts: Map<string, number>;
  /** Mute a folder whose whole branch counts zero: the counts speak for one
   *  section, and the folder holds nothing of it. */
  dimEmpty?: boolean;
  /** Notes with no folder - drives the muted Unfiled row (hides at zero). */
  unfiledCount: number;
  selectedFolder: string | null;
  /**
   * Folder of the open note: an id, null for a note with no folder, or
   * undefined when no note is open. Its row name is bold, which is not the
   * highlight, because the highlight is the filter.
   */
  openNoteFolder?: string | null;
  /** Clicking the active folder toggles the filter off (null). */
  onSelectFolder: (id: string | null) => void;
  onCreateFolder: (name: string, parentId: string | null) => void;
  onRenameFolder: (id: string, name: string) => void;
  /** Open the shared FolderPicker to re-parent this folder. */
  onRequestMove: (id: string) => void;
  /** Open the delete confirm (contents move up to the parent). */
  onRequestDelete: (id: string) => void;
  /** Land a dragged folder: its new parent, and that parent's children in
   *  the sequence the drop leaves them in. */
  onReorderFolders: (id: string, parentId: string | null, orderedIds: string[]) => void;
  /** Free account: the tree is browsable and any folder can be deleted (notes
   *  are kept and moved up to the parent/unfiled), so a free account is never
   *  trapped with an imported or starter folder it cannot remove. Every other
   *  folder action is Pro and fires onLockedAction (the upgrade modal). */
  locked?: boolean;
  onLockedAction?: () => void;
  /** Opens the look picker (icon and color) at the point the menu stood. */
  onEditLook?: (id: string) => void;
  /** A click on a folder's icon opens its look picker. Omit to let the icon
   *  select like the rest of the row. */
  onGlyphClick?: (id: string) => void;
  /** The Pro mark on the "Icon and color" row: a free account, and the demo. */
  looksProMark?: boolean;
  /** A dragged list item files into a folder, or out of one on Unfiled.
   *  The rail's list runs the drop and names the row the pointer is over. */
  itemDrop?: FolderTreeViewProps['itemDrop'];
  /** The root folder menu's move-to-space item for a folder, while spaces are on.
   *  Spec: docs/internal/specs/spaces.md */
  spaceMove?: (id: string) => { label: React.ReactNode; icon: React.ReactNode; run: () => void } | undefined;
  emptyText?: string;
  /** Home's "Show on Home" row: whether a widget shows the folder, and the
   *  toggle. Absent while the layout cannot be written.
   *  Spec: docs/internal/specs/dashboard.md (section 6) */
  home?: { has: (id: string) => boolean; toggle: (id: string) => void };
  /** Sibling sort (persisted per-device in NotesView, like tag sort). */
  sortField: FolderSortField;
  sortDir: FolderSortDir;
  mobileTabIndex: number | undefined;
}

export function FolderTree({
  folders,
  counts,
  dimEmpty = false,
  unfiledCount,
  selectedFolder,
  openNoteFolder,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onRequestMove,
  onRequestDelete,
  onReorderFolders,
  locked = false,
  onLockedAction,
  onEditLook,
  onGlyphClick,
  looksProMark = false,
  itemDrop,
  spaceMove,
  emptyText,
  home,
  sortField,
  sortDir,
  mobileTabIndex,
}: FolderTreeProps) {
  const { t } = useTranslation('shell');
  const { isExpanded, expand, expandAncestors, collapseAll, expandAll } = useFolderExpansion();
  /** Parent id the inline "new folder" input is nested under; undefined = closed. */
  const [creatingUnder, setCreatingUnder] = useState<string | null | undefined>(undefined);
  const [createDraft, setCreateDraft] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameBuffer, setRenameBuffer] = useState('');
  const [menu, setMenu] = useState<OpenFolderMenu | null>(null);

  // The active folder's ancestor path auto-expands (other branches keep
  // their manual state).
  useEffect(() => {
    if (selectedFolder) expandAncestors(folders, selectedFolder);
  }, [selectedFolder, folders, expandAncestors]);

  // A closed row counts its whole subtree, an open row its own items. The
  // Entries sort reads the totals, so opening a folder never reorders it.
  const totals = useMemo(() => folderTotals(folders, counts), [folders, counts]);

  const sortSiblings = useMemo(
    () => folderSiblingSorter(sortField, sortDir, totals),
    [sortField, sortDir, totals],
  );

  // The bold row: the open note's folder, or the collapsed ancestor that
  // hides it, so one row on screen always says where the note is. The tree
  // never expands to show it, because that would undo the reader's collapse.
  const markedFolder = useMemo(() => {
    if (!openNoteFolder) return null;
    const byId = new Map(folders.map((f) => [f.id, f]));
    const path: FolderDef[] = [];
    for (let f = byId.get(openNoteFolder); f; f = f.parentId ? byId.get(f.parentId) : undefined) {
      path.unshift(f);
    }
    return path.find((f, i) => i === path.length - 1 || !isExpanded(f))?.id ?? null;
  }, [openNoteFolder, folders, isExpanded]);

  const menuFolder = menu ? folders.find((f) => f.id === menu.id) : undefined;
  const menuCanNest = menu ? canCreateChild(folders, menu.id) : false;

  function openMenuAt(id: string, x: number, y: number) {
    // Locked accounts browse the tree and can delete any folder (its menu
    // carries Delete alone; every other folder action stays Pro).
    // Store the raw anchor point; usePointMenuPosition measures the rendered
    // menu and clamps it on-screen (both axes) so it can't clip near an edge.
    setMenu({ id, x, y });
  }

  function cancelCreate() {
    setCreatingUnder(undefined);
    setCreateDraft('');
  }

  function commitCreate() {
    const name = createDraft.trim();
    if (name && creatingUnder !== undefined) {
      onCreateFolder(name, creatingUnder);
      if (creatingUnder) expand(folders, creatingUnder);
    }
    setCreatingUnder(undefined);
    setCreateDraft('');
  }

  function commitRename(id: string) {
    const name = renameBuffer.trim();
    if (name) onRenameFolder(id, name);
    setRenamingId(null);
  }

  return (
    <>
      {folders.length === 0 && creatingUnder === undefined && (
        <div className="text-compact text-pn-muted px-2 py-1">
          {emptyText ?? t('folders.noFoldersYet')}
        </div>
      )}

      <FolderTreeView
        folders={folders}
        density="rail"
        ariaLabel={t('browseToggle.folders')}
        sortSiblings={sortSiblings}
        mobileTabIndex={mobileTabIndex}
        isActive={(f) => selectedFolder === f.id}
        isDimmed={dimEmpty ? (f) => !totals.get(f.id) : undefined}
        onSelect={(f) => {
          if (renamingId === f.id) return;
          // Second click on the active folder clears the filter - with
          // folder + view composing, nothing else would.
          onSelectFolder(selectedFolder === f.id ? null : f.id);
        }}
        onContextMenu={(e, f) => {
          e.preventDefault();
          e.stopPropagation();
          openMenuAt(f.id, e.clientX, e.clientY);
        }}
        onGlyphClick={onGlyphClick ? (f) => onGlyphClick(f.id) : undefined}
        // A drag while the tree is sorted by name or entries would vanish
        // under the sort that overrules it, so the drop switches this device
        // to Custom and keeps what the user just did. Locked accounts get
        // the upsell instead, like every other folder action.
        reorder={locked ? undefined : { onReorder: onReorderFolders }}
        itemDrop={itemDrop}
        isEditing={(f) => renamingId === f.id}
        renderName={(f) =>
          renamingId === f.id ? (
            <FolderNameInput
              value={renameBuffer}
              onChange={setRenameBuffer}
              onCommit={() => commitRename(f.id)}
              onCancel={() => setRenamingId(null)}
              scale="rail"
              tabIndex={mobileTabIndex}
            />
          ) : (
            <span className={`truncate${markedFolder === f.id ? ' font-bold' : ''}`}>{f.name}</span>
          )
        }
        renderTrailing={(f) =>
          renamingId === f.id ? null : (
            <>
              <button
                type="button"
                tabIndex={mobileTabIndex}
                onClick={(e) => {
                  e.stopPropagation();
                  if (closedMenuJustNow(e.currentTarget)) return;
                  if (menu?.id === f.id) {
                    setMenu(null);
                  } else {
                    const rect = e.currentTarget.getBoundingClientRect();
                    openMenuAt(f.id, rect.left, rect.bottom + 4);
                  }
                }}
                aria-label={t('folders.actionsForFolder', { folder: f.name })}
                className={SIDEBAR_ROW_MENU_BUTTON}
              >
                <DotsThree />
              </button>
              <span className="text-small text-pn-muted tabular-nums ms-1 me-2 shrink-0">
                {(isExpanded(f) ? counts : totals).get(f.id) ?? 0}
              </span>
            </>
          )
        }
        renderAfter={(f, level) =>
          creatingUnder === f.id ? (
            <div
              className="border-s border-divider"
              style={{ marginInlineStart: level + 1 < MAX_INDENT_LEVEL ? INDENT_PX : 0 }}
            >
              <div className="w-full rounded text-row font-medium flex items-center text-pn">
                <span className="shrink-0 w-5 ms-0.5" aria-hidden="true" />
                <div className="flex-1 min-w-0 flex items-center gap-2 py-2 pe-2">
                  <span className="inline-flex shrink-0 text-label">
                    <Folder size={SIDEBAR_ICON_PX} />
                  </span>
                  <FolderNameInput
                    value={createDraft}
                    onChange={setCreateDraft}
                    onCommit={commitCreate}
                    onCancel={cancelCreate}
                    scale="rail"
                    tabIndex={mobileTabIndex}
                  />
                </div>
              </div>
            </div>
          ) : null
        }
      />

      {/* New root folder - inline input, same pattern as tag creation. */}
      {/* Unfiled - notes with no folder, the folder sibling of the tag
          rail's Untagged row (GitHub #235). Same muted styling, folder-view
          font sizes. Above New folder, as Untagged sits above New tag.
          Hides at zero (NotesView bounces the filter). Selecting
          it is browsing, not a folder action, so it skips the Pro lock. */}
      {unfiledCount > 0 && (
        <button
          type="button"
          tabIndex={mobileTabIndex}
          onClick={() => onSelectFolder(selectedFolder === UNFILED_ID ? null : UNFILED_ID)}
          data-drop-folder={itemDrop ? UNFILED_ID : undefined}
          className={`w-full text-start px-2 py-2 rounded text-row font-medium transition flex justify-between items-center ${
            itemDrop?.overId === UNFILED_ID
              ? `${SIDEBAR_DROP_INSIDE} text-pn`
              : selectedFolder === UNFILED_ID
              ? SIDEBAR_ACTIVE
              : 'text-pn-muted hover:bg-pn/5 hover:text-pn-soft'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            <span className={`inline-flex shrink-0 ${selectedFolder === UNFILED_ID ? 'text-accent' : ''}`}>
              <Prohibit size={SIDEBAR_ICON_PX} weight={selectedFolder === UNFILED_ID ? 'fill' : undefined} />
            </span>
            <span className={`truncate${openNoteFolder === null ? ' font-bold' : ''}`}>
              {t('folders.unfiled')}
            </span>
          </span>
          <span className="text-small tabular-nums">
            {unfiledCount}
          </span>
        </button>
      )}

      {creatingUnder === null ? (
        <div className="w-full rounded text-row font-medium flex items-center text-pn">
          <div className="flex-1 min-w-0 flex items-center gap-2 px-2 py-2 lg:py-1.5">
            <span className="inline-flex shrink-0 text-accent">
              <Folder size={SIDEBAR_ICON_PX} />
            </span>
            <FolderNameInput
              value={createDraft}
              onChange={setCreateDraft}
              onCommit={commitCreate}
              onCancel={cancelCreate}
              scale="rail"
              tabIndex={mobileTabIndex}
            />
          </div>
        </div>
      ) : (
        /* A dashed button, not another tree row: the rows above are
           places you go, this is a thing you make, and the old plain row
           read as one more folder. Same FolderPlus mark as the folder
           picker's own "New folder" button, kept quiet until hover so the
           rail stays calm.
           Spec: docs/internal/design/ui-patterns.md (section 76) */
        <DashedAddButton
          tabIndex={mobileTabIndex}
          icon={<FolderPlus className="shrink-0 text-pn-muted" aria-hidden="true" />}
          pro={looksProMark}
          onClick={() => {
            if (locked) {
              onLockedAction?.();
              return;
            }
            setCreateDraft('');
            setCreatingUnder(null);
          }}
          className="mt-1 border-transparent text-pn-muted hover:border-divider hover:bg-pn/5"
        >
          {t('folders.new')}
        </DashedAddButton>
      )}

      {/* Folder actions menu - shared ContextMenu primitive.
          When locked, this menu carries Delete alone: the other actions are
          Pro, and a menu whose every item opens the paywall is worse than one
          that does the single thing it offers. */}
      <ContextMenu
        state={
          menu && menuFolder
            ? {
                x: menu.x,
                y: menu.y,
                items: [
                  ...(!locked
                    ? [
                        ...(menuCanNest
                          ? [
                              {
                                label: t('folders.newSubfolder'),
                                icon: <FolderPlus />,
                                onSelect: () => {
                                  setCreateDraft('');
                                  setCreatingUnder(menuFolder.id);
                                  expand(folders, menuFolder.id);
                                },
                              } satisfies ContextMenuItem,
                            ]
                          : []),
                        {
                          label: t('folders.move'),
                          icon: <ArrowElbowDownRight />,
                          onSelect: () => onRequestMove(menuFolder.id),
                        } satisfies ContextMenuItem,
                        ...(spaceMove && menuFolder.parentId === null
                          ? (() => {
                              const move = spaceMove(menuFolder.id);
                              return move
                                ? [
                                    {
                                      label: move.label,
                                      icon: move.icon,
                                      onSelect: () => move.run(),
                                    } satisfies ContextMenuItem,
                                  ]
                                : [];
                            })()
                          : []),
                        {
                          label: t('folders.rename'),
                          icon: <PencilSimple />,
                          onSelect: () => {
                            setRenameBuffer(menuFolder.name);
                            setRenamingId(menuFolder.id);
                          },
                        } satisfies ContextMenuItem,
                        ...(onEditLook
                          ? [
                              {
                                label: t('looks.menu'),
                                icon: <Palette />,
                                pro: looksProMark,
                                onSelect: () => onEditLook(menuFolder.id),
                              } satisfies ContextMenuItem,
                            ]
                          : []),
                        ...(home
                          ? [
                              {
                                label: t(home.has(menuFolder.id) ? 'dashboard.removeFromHome' : 'dashboard.showOnHome'),
                                icon: <PILLAR_GLYPHS.dashboard />,
                                onSelect: () => home.toggle(menuFolder.id),
                              } satisfies ContextMenuItem,
                            ]
                          : []),
                        { type: 'separator' } satisfies ContextMenuItem,
                        {
                          label: t('folders.expandAll'),
                          icon: <ArrowsOutLineVertical />,
                          onSelect: () => expandAll(folders),
                        } satisfies ContextMenuItem,
                        {
                          label: t('folders.collapseAll'),
                          icon: <ArrowsInLineVertical />,
                          onSelect: () => collapseAll(folders),
                        } satisfies ContextMenuItem,
                        { type: 'separator' } satisfies ContextMenuItem,
                      ]
                    : []),
                  {
                    label: t('folders.delete'),
                    icon: <Trash />,
                    destructive: true,
                    onSelect: () => onRequestDelete(menuFolder.id),
                  } satisfies ContextMenuItem,
                ],
              }
            : null
        }
        onClose={() => setMenu(null)}
      />
    </>
  );
}
