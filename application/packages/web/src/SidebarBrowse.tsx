import { TOUCH_ROW, TOUCH_TARGET } from './touchTarget';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NO_TEXT_ASSIST } from './formFields';
import { HoverLabel } from './HoverLabel';
import { TAG_MAX_LENGTH } from './notesRepo';
import type { UserSettings } from './userSettings';
import { subtreeIds, type FolderDef, type FolderSortField } from './folders';
import { FolderTree, type FolderTreeProps } from './FolderTree';
import { useFolderExpansion } from './folderTreeState';
import { DashedAddButton, Popover } from './ui';
import {
  ArrowsInLineVertical,
  ArrowsOutLineVertical,
  DotsThree,
  FunnelSimple,
  Hash,
  Palette,
  PencilSimple,
  PILLAR_GLYPHS,
  Plus,
  Prohibit,
  SortAscending,
  SortDescending,
  Star,
  Trash,
} from './icons';
import { useSpaces } from './SpacesContext';
import type { SpaceView } from './spaces';
import { ContextMenu, closedMenuJustNow, type ContextMenuItem } from './ContextMenu';
import { SIDEBAR_ACTIVE, SIDEBAR_DROP_INSIDE, SIDEBAR_ICON_PX, SIDEBAR_ROW_MENU_BUTTON } from './sidebarUI';
import { proUnlocked } from './demo';
import {
  clearOverriddenItemIcons,
  findOverriddenItemIcons,
  folderColor,
  folderLookKey,
  isLookColor,
  lookOf,
  NOTES_ON,
  setFolderColor,
  setItemLook,
  setSubfolderColors,
  tagLookKey,
} from './itemStyles';
import { isLiveLookIcon, sidebarRowTint, TagGlyph } from './looks/LookGlyph';
import type { LookTarget } from './looks/LookPicker';
import { isImeComposing } from './imeComposing';
import { useEscapeToClose } from './useEscapeToClose';
import { useRevealOnKeyboard } from './useKeyboardOpen';

// The look picker is its own chunk: it opens from a row menu, so no boot
// path has to carry it.
const LookPicker = lazy(() => import('./looks/LookPicker').then((m) => ({ default: m.LookPicker })));

type TagSortField = 'name' | 'modified' | 'entries';
type BrowseSortDir = 'asc' | 'desc';

interface OpenTagMenu {
  tag: string;
  /** Desired top-left corner in viewport coords; clamped on-screen at render. */
  x: number;
  y: number;
}

/**
 * Shared Tags + Folders browse state and actions passed to both the expanded
 * sidebar (`TagsRail`) and the collapsed icon rail's flyout (`CollapsedSidebar`).
 */
export interface SidebarBrowseData {
  /** Home's "Show on Home" rows in the tag and folder menus. Absent while
   *  the layout cannot be written. */
  home?: { has: (kind: 'tag' | 'folder', target: string) => boolean; toggle: (kind: 'tag' | 'folder', target: string) => void };
  spaces?: {
    active: SpaceView;
    folderMove?: (id: string) => { label: React.ReactNode; icon: React.ReactNode; run: () => void } | undefined;
  };
  selectedTag: string | null;
  handleSelectTag: (tag: string | null) => void;

  tagCounts: { tags: [string, number][]; untagged: number };
  favoriteTagsList: [string, number][];
  nonFavoriteTagsList: [string, number][];
  isPro: boolean;

  folders: FolderDef[];
  folderCounts: Map<string, number>;
  folderCountsScoped: boolean;
  unfiledCount: number;
  selectedFolder: string | null;
  openNoteFolder: FolderTreeProps['openNoteFolder'];
  onSelectFolder: (id: string | null) => void;
  onCreateFolder: FolderTreeProps['onCreateFolder'];
  onRenameFolder: FolderTreeProps['onRenameFolder'];
  onRequestMoveFolder: FolderTreeProps['onRequestMove'];
  onReorderFolders: FolderTreeProps['onReorderFolders'];
  onRequestDeleteFolder: FolderTreeProps['onRequestDelete'];
  foldersLocked: boolean;
  onFoldersLockedAction: () => void;
  onDropOnFolder: (ids: string[], folderId: string | null, space?: import('./spaceIds').SpaceId) => void;
  onDropOnTag: (ids: string[], tag: string) => void;

  folderSortField: FolderSortField;
  setFolderSortField: (field: FolderSortField) => void;
  folderSortDir: BrowseSortDir;
  setFolderSortDir: (update: (prev: BrowseSortDir) => BrowseSortDir) => void;

  tagSortField: TagSortField;
  setTagSortField: (field: TagSortField) => void;
  tagSortDir: BrowseSortDir;
  setTagSortDir: React.Dispatch<React.SetStateAction<BrowseSortDir>>;

  creatingTag: boolean;
  setCreatingTag: (v: boolean) => void;
  newTagDraft: string;
  setNewTagDraft: (v: string) => void;
  handleCreateTag: (raw: string) => void;

  renamingTag: string | null;
  setRenamingTag: (tag: string | null) => void;
  renameBuffer: string;
  setRenameBuffer: (v: string) => void;
  commitRenameTag: (oldTag: string, newName: string) => void;

  openTagMenu: OpenTagMenu | null;
  setOpenTagMenu: (menu: OpenTagMenu | null) => void;
  openTagActionMenu: (tag: string, buttonEl: HTMLElement) => void;

  toggleFavoriteTag: (tag: string) => void;
  handleDeleteTag: (tag: string) => void;
  handleDeleteTagAndNotes: (tag: string) => void;

  userSettings: Pick<UserSettings, 'itemStyles' | 'customIcons' | 'tintNotes' | 'noteColorStyle'>;
  liveItems?: readonly { id: string; folderId: string | null; tags: readonly string[] }[];
  mutateSettings: (fn: (prev: UserSettings) => UserSettings) => void;
  onLooksLocked: () => void;
  onLooksSaved: () => void;
}

function SortRow({
  label,
  hint,
  active,
  dir,
  onSelect,
  onToggleDir,
}: {
  label: string;
  /**
   * One line under the label, shown only while the row is selected. The
   * folder tree's Custom order needs it: no single word says "drag the
   * folders around", and a label long enough to say it does not fit
   * beside two one-word siblings.
   */
  hint?: string;
  active: boolean;
  dir: 'asc' | 'desc' | null;
  onSelect: () => void;
  onToggleDir: () => void;
}) {
  const { t } = useTranslation('shell');
  return (
    <>
    <div className="flex items-center gap-2 py-1">
      <button
        type="button"
        onClick={onSelect}
        className={`flex items-center gap-1.5 flex-1 ${TOUCH_ROW} text-start group`}
      >
        <span
          // 14 px, the size of the switch rows' icons, so both columns of labels start at one edge.
          className={`shrink-0 w-3.5 h-3.5 rounded-full border-[1.5px] flex items-center justify-center transition ${
            active
              ? 'border-accent'
              : 'border-pn-muted/50 group-hover:border-pn-muted'
          }`}
        >
          {active && (
            <span className="w-1.5 h-1.5 rounded-full bg-accent-fill" aria-hidden />
          )}
        </span>
        <span className="text-body text-pn">
          {label}
        </span>
      </button>
      {active && dir && (
        <HoverLabel label={dir === 'asc' ? t('listPrefs.ascending') : t('listPrefs.descending')} position="above">
        <button
          type="button"
          onClick={onToggleDir}
          aria-label={dir === 'asc' ? t('listPrefs.switchToDescending') : t('listPrefs.switchToAscending')}
          // -my-1: the button keeps its 28 px target without making its row taller than a switch row.
          className={`shrink-0 flex items-center gap-1 px-1.5 h-7 ${TOUCH_ROW} -my-1 rounded hover:bg-pn/5 transition`}
        >
          <span className="text-meta font-medium text-accent uppercase">{dir === 'asc' ? t('listPrefs.asc') : t('listPrefs.desc')}</span>
          {dir === 'asc' ? (
            <SortAscending className="text-accent" />
          ) : (
            <SortDescending className="text-accent" />
          )}
        </button>
        </HoverLabel>
      )}
    </div>
    {active && hint && (
      <div className="ps-5 pb-1 -mt-0.5 text-small text-pn-muted">{hint}</div>
    )}
    </>
  );
}

/**
 * The Tags/Folders sort funnel button and its popover, shared between the
 * expanded sidebar header (`variant="rail"`) and the collapsed rail flyout
 * header (`variant="header"`).
 */
export function BrowseSortButton({
  browseMode,
  browse,
  onBeforeOpen,
  variant = 'rail',
}: {
  browseMode: 'tags' | 'folders';
  browse: Pick<
    SidebarBrowseData,
    | 'tagCounts'
    | 'folders'
    | 'tagSortField'
    | 'setTagSortField'
    | 'tagSortDir'
    | 'setTagSortDir'
    | 'folderSortField'
    | 'setFolderSortField'
    | 'folderSortDir'
    | 'setFolderSortDir'
  >;
  onBeforeOpen?: () => void;
  variant?: 'rail' | 'header';
}) {
  const { t } = useTranslation('shell');
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const folderExpansion = useFolderExpansion();

  const hasItems = browseMode === 'tags' ? browse.tagCounts.tags.length > 0 : browse.folders.length > 0;
  const folderParents = useMemo(() => new Set(browse.folders.map((f) => f.parentId)), [browse.folders]);
  const treeHasBranches = browse.folders.some((f) => folderParents.has(f.id));
  const anyFolderOpen = browse.folders.some((f) => folderParents.has(f.id) && folderExpansion.isExpanded(f));

  if (!hasItems) return null;

  const sortLabel = browseMode === 'tags' ? t('tagsRail.sortTags') : t('folders.sortFolders');
  const closedClass =
    variant === 'header'
      ? `w-8 h-8 rounded-md inline-flex items-center justify-center transition text-pn-muted hover:text-pn hover:bg-pn/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40 ${TOUCH_TARGET}`
      : `w-8 h-8 rounded-md inline-flex items-center justify-center transition bg-track text-pn-muted hover:text-pn hover:bg-pn/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40 ${TOUCH_TARGET}`;
  const openClass =
    variant === 'header'
      ? `w-8 h-8 rounded-md inline-flex items-center justify-center transition bg-accent/15 text-accent hover:bg-accent/20 ${TOUCH_TARGET}`
      : `w-8 h-8 rounded-md inline-flex items-center justify-center transition bg-surface-2 text-accent-strong ring-1 ring-inset ring-accent/40 ${TOUCH_TARGET}`;

  return (
    <div ref={containerRef} className="relative flex">
      {open ? (
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label={sortLabel}
          aria-expanded
          className={openClass}
        >
          <FunnelSimple aria-hidden="true" />
        </button>
      ) : (
        <HoverLabel label={sortLabel} position={variant === 'header' ? 'below-end' : 'end'}>
          <button
            type="button"
            onClick={() => {
              onBeforeOpen?.();
              setOpen(true);
            }}
            aria-label={sortLabel}
            aria-expanded={false}
            className={closedClass}
          >
            <FunnelSimple aria-hidden="true" />
          </button>
        </HoverLabel>
      )}
      <Popover
        open={open}
        anchorRef={containerRef}
        onClose={() => setOpen(false)}
        label={sortLabel}
        align="start"
        className="w-52 !px-4 !pt-3 !pb-2 z-[60]"
      >
        <div className="text-meta font-semibold tracking-wider text-pn-muted uppercase mb-1.5 mt-1">
          {t('shell:listPrefs.sortBy')}
        </div>
        {browseMode === 'tags' ? (
          <div className="space-y-0.5">
            <SortRow
              label={t('tagsRail.sortEntries')}
              active={browse.tagSortField === 'entries'}
              dir={browse.tagSortField === 'entries' ? browse.tagSortDir : null}
              onSelect={() => browse.setTagSortField('entries')}
              onToggleDir={() => browse.setTagSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            />
            <SortRow
              label={t('tagsRail.sortName')}
              active={browse.tagSortField === 'name'}
              dir={browse.tagSortField === 'name' ? browse.tagSortDir : null}
              onSelect={() => browse.setTagSortField('name')}
              onToggleDir={() => browse.setTagSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            />
            <SortRow
              label={t('tagsRail.sortLastActive')}
              active={browse.tagSortField === 'modified'}
              dir={browse.tagSortField === 'modified' ? browse.tagSortDir : null}
              onSelect={() => browse.setTagSortField('modified')}
              onToggleDir={() => browse.setTagSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            />
          </div>
        ) : (
          <div className="space-y-0.5">
            <SortRow
              label={t('tagsRail.sortName')}
              active={browse.folderSortField === 'name'}
              dir={browse.folderSortField === 'name' ? browse.folderSortDir : null}
              onSelect={() => browse.setFolderSortField('name')}
              onToggleDir={() => browse.setFolderSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            />
            <SortRow
              label={t('tagsRail.sortEntries')}
              active={browse.folderSortField === 'entries'}
              dir={browse.folderSortField === 'entries' ? browse.folderSortDir : null}
              onSelect={() => browse.setFolderSortField('entries')}
              onToggleDir={() => browse.setFolderSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            />
            {/* No direction control: ascending and descending mean nothing in
                an order the user made by hand, and `dir={null}` is what hides
                the arrow. The hint carries what one word cannot say. */}
            <SortRow
              label={t('tagsRail.sortCustom')}
              hint={t('tagsRail.sortCustomHint')}
              active={browse.folderSortField === 'custom'}
              dir={null}
              onSelect={() => browse.setFolderSortField('custom')}
              onToggleDir={() => {}}
            />
          </div>
        )}
        {browseMode === 'folders' && treeHasBranches && (
          <div className="mt-2 pt-2 border-t border-divider">
            <button
              type="button"
              onClick={() => {
                if (anyFolderOpen) folderExpansion.collapseAll(browse.folders);
                else folderExpansion.expandAll(browse.folders);
                setOpen(false);
              }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-compact text-pn-soft hover:bg-surface-1 transition"
            >
              {anyFolderOpen ? (
                <ArrowsInLineVertical className="text-accent" aria-hidden="true" />
              ) : (
                <ArrowsOutLineVertical className="text-accent" aria-hidden="true" />
              )}
              {anyFolderOpen ? t('folders.collapseAll') : t('folders.expandAll')}
            </button>
          </div>
        )}
      </Popover>
    </div>
  );
}

/**
 * The Tags list or Folder tree, together with the shared tag actions menu and
 * LookPicker modal. Used in both the expanded sidebar (`TagsRail`) and the
 * collapsed icon rail flyout (`CollapsedSidebar`) so the two never drift.
 */
export function SidebarBrowse({
  browseMode,
  browse,
  dropOver,
  mobileTabIndex,
  onPick,
  onEnsureTagsMode,
  renderList = true,
}: {
  browseMode: 'tags' | 'folders';
  browse: SidebarBrowseData;
  /** Row highlighted by `useRailItemDrop` during an item drag. */
  dropOver: { kind: 'folder' | 'tag'; key: string } | null;
  mobileTabIndex?: number;
  /** Called after picking a tag, Untagged, folder, Unfiled, or creating a tag
   *  (used by the collapsed-rail flyout to auto-close after selection). */
  onPick?: () => void;
  /** Called before entering tag rename if the tag menu was opened while showing folders. */
  onEnsureTagsMode?: () => void;
  /** Set false while folded in the expanded sidebar so the top-level tag
   *  context menu and LookPicker stay mounted even when the list is hidden. */
  renderList?: boolean;
}) {
  const { t } = useTranslation('shell');
  const { spaceName, occupied } = useSpaces();
  const {
    home,
    spaces,
    selectedTag,
    handleSelectTag,
    tagCounts,
    favoriteTagsList,
    nonFavoriteTagsList,
    isPro,
    folders,
    folderCounts,
    folderCountsScoped,
    unfiledCount,
    selectedFolder,
    openNoteFolder,
    onSelectFolder,
    onCreateFolder,
    onRenameFolder,
    onRequestMoveFolder,
    onReorderFolders,
    onRequestDeleteFolder,
    foldersLocked,
    onFoldersLockedAction,
    folderSortField,
    folderSortDir,
    creatingTag,
    setCreatingTag,
    newTagDraft,
    setNewTagDraft,
    handleCreateTag,
    renamingTag,
    setRenamingTag,
    renameBuffer,
    setRenameBuffer,
    commitRenameTag,
    openTagMenu,
    setOpenTagMenu,
    openTagActionMenu,
    toggleFavoriteTag,
    handleDeleteTag,
    userSettings,
    liveItems = [],
    mutateSettings,
    onLooksLocked,
    onLooksSaved,
  } = browse;

  // Register inline tag inputs on the shared Escape stack so pressing Escape
  // inside a flyout cancels only the input first, not the whole flyout.
  useEscapeToClose(() => {
    setCreatingTag(false);
    setNewTagDraft('');
  }, renderList && browseMode === 'tags' && creatingTag);
  useEscapeToClose(
    () => setRenamingTag(null),
    renderList && browseMode === 'tags' && renamingTag !== null,
  );
  const newTagInputRef = useRef<HTMLInputElement>(null);
  const renameTagInputRef = useRef<HTMLInputElement>(null);
  useRevealOnKeyboard(renderList && browseMode === 'tags' && creatingTag, newTagInputRef);
  useRevealOnKeyboard(renderList && browseMode === 'tags' && renamingTag !== null, renameTagInputRef);

  // The look picker, opened from a folder or a tag row menu or glyph click.
  const [lookEdit, setLookEdit] = useState<LookTarget | null>(null);
  const lookSaved = useRef(false);
  const lookSubfolderIds = useMemo(() => {
    const id = lookEdit?.kind === 'folder' ? lookEdit.folderId : undefined;
    return id ? [...subtreeIds(folders, id)].filter((f) => f !== id) : [];
  }, [folders, lookEdit]);
  const foldersById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  // Favorites follow the tag sort, like every other tag. Spec: GitHub #644.
  const sortedFavoriteTags = useMemo(() => {
    const favorites = new Set(favoriteTagsList.map(([tag]) => tag));
    return tagCounts.tags.filter(([tag]) => favorites.has(tag));
  }, [favoriteTagsList, tagCounts.tags]);

  const tagColorOf = (tag: string) => {
    const color = lookOf(userSettings.itemStyles, tagLookKey(tag)).color;
    return isLookColor(color) ? color : null;
  };

  // A click on a folder or tag icon opens its look picker, for the accounts
  // that can use it. Mouse only: on touch the icon is part of the row a
  // thumb taps to open, and the row menu still carries "Color & icon".
  const glyphOpensLook =
    proUnlocked(isPro) && typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches;

  function openLook(target: LookTarget) {
    if (!proUnlocked(isPro)) {
      onLooksLocked();
      return;
    }
    setLookEdit(target);
  }

  function openFolderLook(id: string) {
    openLook({
      kind: 'folder',
      lookKey: folderLookKey(id),
      folderId: id,
      name: foldersById.get(id)?.name ?? '',
    });
  }

  // The tag actions menu, drawn at the rail's top level rather than in its
  // row: a tag chip elsewhere (the note's tag row, the list's filter chip)
  // opens the same menu while the rail shows folders.
  const renderTagMenu = () => {
    if (!openTagMenu) return null;
    const tag = openTagMenu.tag;
    const isFavorite = favoriteTagsList.some(([name]) => name === tag);
    const items: ContextMenuItem[] = [
      {
        label: isFavorite ? t('tagsRail.removeFavorite') : t('tagsRail.markAsFavorite'),
        icon: <Star weight={isFavorite ? 'fill' : 'bold'} className={isFavorite ? 'text-amber-400' : undefined} />,
        onSelect: () => toggleFavoriteTag(tag),
      },
      {
        label: t('common:actions.rename'),
        icon: <PencilSimple />,
        onSelect: () => {
          onEnsureTagsMode?.();
          setRenameBuffer(tag);
          setRenamingTag(tag);
        },
      },
      {
        label: t('looks.menu'),
        icon: <Palette />,
        pro: !isPro,
        onSelect: () => openLook({ kind: 'tag', lookKey: tagLookKey(tag), name: tag, favorite: isFavorite }),
      },
      ...(home
        ? [
            {
              label: home.has('tag', tag) ? t('dashboard.removeFromHome') : t('dashboard.showOnHome'),
              icon: <PILLAR_GLYPHS.dashboard />,
              onSelect: () => home.toggle('tag', tag),
            } satisfies ContextMenuItem,
          ]
        : []),
      {
        label: t('tagsRail.createTag'),
        icon: <Plus />,
        onSelect: () => {
          onEnsureTagsMode?.();
          setNewTagDraft('');
          setCreatingTag(true);
        },
      },
      { type: 'separator' },
      {
        label: t('tagsRail.deleteTag'),
        icon: <Trash />,
        destructive: true,
        onSelect: () => {
          void handleDeleteTag(tag);
        },
      },
    ];
    return (
      <ContextMenu
        state={{ x: openTagMenu.x, y: openTagMenu.y, items }}
        onClose={() => setOpenTagMenu(null)}
      />
    );
  };

  const renderTagRow = (tag: string, count: number, isFavorite: boolean) => {
    const active = selectedTag === tag;
    const isRenaming = renamingTag === tag;
    const menuOpen = openTagMenu?.tag === tag;
    const dropHere = dropOver?.kind === 'tag' && dropOver.key === tag;
    const rowClass = `w-full rounded text-row font-medium transition flex items-center group ${
      dropHere
        ? `${SIDEBAR_DROP_INSIDE} text-pn`
        : active
        ? SIDEBAR_ACTIVE
        : 'text-pn hover:bg-pn/5'
    }`;
    return (
      <div key={tag} className="relative">
        <div
          className={rowClass}
          data-drop-tag={isRenaming ? undefined : tag}
          style={sidebarRowTint(tagColorOf(tag), userSettings)}
          onContextMenu={(e) => {
            if (isRenaming) return;
            e.preventDefault();
            e.stopPropagation();
            setOpenTagMenu({ tag, x: e.clientX, y: e.clientY });
          }}
        >
          {isRenaming ? (
            <div className={`flex-1 min-w-0 flex items-center gap-2 px-2 py-2 lg:py-1.5 text-start ${TOUCH_ROW}`}>
              <span
                data-tag-glyph
                className={`inline-flex shrink-0 ${active ? 'text-accent' : isFavorite ? 'text-amber-400' : 'text-pn-muted'}`}
              >
                <TagGlyph tag={tag} favorite={isFavorite} size={SIDEBAR_ICON_PX} weight={active ? 'fill' : undefined} />
              </span>
              <input
                ref={renameTagInputRef}
                autoFocus
                dir="auto"
                tabIndex={mobileTabIndex}
                value={renameBuffer}
                autoComplete="off"
                {...NO_TEXT_ASSIST}
                onChange={(e) => setRenameBuffer(e.target.value)}
                onKeyDown={(e) => {
                  if (isImeComposing(e)) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitRenameTag(tag, renameBuffer);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setRenamingTag(null);
                  }
                }}
                onBlur={() => setRenamingTag(null)}
                onClick={(e) => e.stopPropagation()}
                className="min-w-0 flex-1 bg-transparent border-b border-accent/50 focus:border-accent outline-none text-row font-medium text-pn"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                if (glyphOpensLook && (e.target as HTMLElement).closest('[data-tag-glyph]')) {
                  openLook({ kind: 'tag', lookKey: tagLookKey(tag), name: tag, favorite: isFavorite });
                  return;
                }
                void handleSelectTag(active ? null : tag);
                onPick?.();
              }}
              data-row-name={tag}
              aria-current={active || undefined}
              className={`flex-1 min-w-0 flex items-center gap-2 px-2 py-2 lg:py-1.5 text-start ${TOUCH_ROW}`}
            >
              <span
                data-tag-glyph
                className={`inline-flex shrink-0 ${active ? 'text-accent' : isFavorite ? 'text-amber-400' : 'text-pn-muted'}${glyphOpensLook ? ' pn-look-glyph' : ''}`}
              >
                <TagGlyph tag={tag} favorite={isFavorite} size={SIDEBAR_ICON_PX} weight={active ? 'fill' : undefined} />
              </span>
              <span dir="auto" className="truncate">{tag}</span>
            </button>
          )}
          {!isRenaming && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (closedMenuJustNow(e.currentTarget)) return;
                if (menuOpen) {
                  setOpenTagMenu(null);
                } else {
                  openTagActionMenu(tag, e.currentTarget);
                }
              }}
              aria-label={t('tagsRail.actionsForTag', { tag })}
              className={SIDEBAR_ROW_MENU_BUTTON}
            >
              <DotsThree />
            </button>
          )}
          {!isRenaming && (
            <span className="text-small text-pn-muted group-hover:text-pn-soft tabular-nums ms-2 me-2 shrink-0">
              {count}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {renderTagMenu()}
      {renderList && (
        browseMode === 'folders' ? (
          <FolderTree
            folders={folders}
            counts={folderCounts}
            dimEmpty={folderCountsScoped}
            unfiledCount={unfiledCount}
            selectedFolder={selectedFolder}
            openNoteFolder={openNoteFolder}
            onSelectFolder={(id) => {
              onSelectFolder(id);
              onPick?.();
            }}
            onCreateFolder={onCreateFolder}
            onRenameFolder={onRenameFolder}
            onRequestMove={onRequestMoveFolder}
            onReorderFolders={onReorderFolders}
            onRequestDelete={onRequestDeleteFolder}
            locked={foldersLocked}
            looksProMark={!isPro}
            onLockedAction={onFoldersLockedAction}
            onEditLook={openFolderLook}
            onGlyphClick={glyphOpensLook ? openFolderLook : undefined}
            itemDrop={{ overId: dropOver?.kind === 'folder' ? dropOver.key : null }}
            spaceMove={spaces?.folderMove}
            emptyText={
              spaces?.active && spaces.active !== 'all' && spaces.active !== 'personal' && !occupied?.has(spaces.active)
                ? t('spaces.spaceEmpty', { space: spaceName(spaces.active), home: spaceName('personal') })
                : undefined
            }
            home={home && { has: (id) => home.has('folder', id), toggle: (id) => home.toggle('folder', id) }}
            sortField={folderSortField}
            sortDir={folderSortDir}
            mobileTabIndex={mobileTabIndex}
          />
        ) : (
          <>
            {tagCounts.tags.length === 0 && !creatingTag && (
              <div className="text-compact text-pn-muted px-2 py-1">
                {t('tagsRail.noTagsYet')}
              </div>
            )}
            {sortedFavoriteTags.map(([tag, count]) => renderTagRow(tag, count, true))}
            {nonFavoriteTagsList.map(([tag, count]) => renderTagRow(tag, count, false))}
            {tagCounts.untagged > 0 && (
              <button
                type="button"
                onClick={() => {
                  void handleSelectTag(selectedTag === '__untagged__' ? null : '__untagged__');
                  onPick?.();
                }}
                className={`w-full text-start px-2 py-2 lg:py-1.5 rounded text-row font-medium transition flex justify-between items-center ${TOUCH_ROW} ${
                  selectedTag === '__untagged__'
                    ? SIDEBAR_ACTIVE
                    : 'text-pn-muted hover:bg-pn/5 hover:text-pn-soft'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className={`inline-flex shrink-0 ${selectedTag === '__untagged__' ? 'text-accent' : ''}`}>
                    <Prohibit size={SIDEBAR_ICON_PX} weight={selectedTag === '__untagged__' ? 'fill' : undefined} />
                  </span>
                  <span className="truncate">{t('tagsRail.untagged')}</span>
                </span>
                <span className="text-small tabular-nums">
                  {tagCounts.untagged}
                </span>
              </button>
            )}
            {creatingTag ? (
              <div className="w-full rounded text-row font-medium transition flex items-center text-pn">
                <div className={`flex-1 min-w-0 flex items-center gap-2 px-2 py-2 lg:py-1.5 ${TOUCH_ROW}`}>
                  <span className="inline-flex shrink-0 text-accent">
                    <Hash size={SIDEBAR_ICON_PX} />
                  </span>
                  <input
                    ref={newTagInputRef}
                    dir="auto"
                    tabIndex={mobileTabIndex}
                    value={newTagDraft}
                    autoComplete="off"
                    {...NO_TEXT_ASSIST}
                    onChange={(e) => setNewTagDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (isImeComposing(e)) return;
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const hadValue = newTagDraft.trim().length > 0;
                        void handleCreateTag(newTagDraft);
                        if (hadValue) onPick?.();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setCreatingTag(false);
                        setNewTagDraft('');
                      }
                    }}
                    onBlur={() => {
                      if (newTagDraft.trim()) {
                        void handleCreateTag(newTagDraft);
                        onPick?.();
                      } else {
                        setCreatingTag(false);
                      }
                    }}
                    autoFocus
                    maxLength={TAG_MAX_LENGTH + 5}
                    placeholder={t('tagsRail.tagNamePlaceholder')}
                    enterKeyHint="done"
                    className="min-w-0 flex-1 bg-transparent border-b border-accent/50 focus:border-accent outline-none text-row font-medium text-pn placeholder:text-pn-muted"
                  />
                </div>
              </div>
            ) : (
              <DashedAddButton
                icon={<Plus className="shrink-0 text-pn-muted" aria-hidden="true" />}
                onClick={() => {
                  setNewTagDraft('');
                  setCreatingTag(true);
                }}
                className="mt-1 border-transparent text-pn-muted hover:border-divider hover:bg-pn/5"
              >
                {t('tagsRail.createTag')}
              </DashedAddButton>
            )}
          </>
        )
      )}
      {lookEdit && (
        <Suspense fallback={null}>
          <LookPicker
            target={lookEdit}
            styles={userSettings.itemStyles}
            subfolderIds={lookSubfolderIds}
            onPick={(patch) => {
              lookSaved.current = true;
              mutateSettings((prev) => {
                const { kind, lookKey, folderId, name } = lookEdit;
                let itemStyles: typeof prev.itemStyles;
                if (kind === 'folder' && folderId && patch.color !== undefined) {
                  const { color, ...rest } = patch;
                  itemStyles = setFolderColor(prev.itemStyles, folderId, prev.folders, isLookColor(color) ? color : null);
                  itemStyles = setItemLook(itemStyles, lookKey, rest);
                } else {
                  itemStyles = setItemLook(prev.itemStyles, lookKey, patch);
                }
                const applied =
                  patch.notes === NOTES_ON ||
                  (patch.icon !== undefined && patch.icon !== null && lookOf(itemStyles, lookKey).notes === NOTES_ON);
                if (applied) {
                  const isLive = (id: string) => isLiveLookIcon(id, prev.customIcons);
                  const scope =
                    kind === 'folder' && folderId
                      ? ({ kind: 'folder', folderId } as const)
                      : kind === 'tag'
                        ? ({ kind: 'tag', tag: name } as const)
                        : null;
                  if (scope) {
                    const overridden = findOverriddenItemIcons(scope, liveItems, prev.folders, itemStyles, isLive);
                    itemStyles = clearOverriddenItemIcons(itemStyles, overridden);
                  }
                }
                return itemStyles === prev.itemStyles ? prev : { ...prev, itemStyles };
              });
            }}
            onSubfoldersFollow={(on) => {
              const id = lookEdit.folderId;
              if (!id) return;
              lookSaved.current = true;
              mutateSettings((prev) => {
                const color = folderColor(id, prev.itemStyles);
                if (!color) return prev;
                const itemStyles = on
                  ? setSubfolderColors(prev.itemStyles, id, prev.folders, color)
                  : setSubfolderColors(prev.itemStyles, id, prev.folders, null, color);
                return itemStyles === prev.itemStyles ? prev : { ...prev, itemStyles };
              });
            }}
            onClose={() => {
              setLookEdit(null);
              if (lookSaved.current) {
                lookSaved.current = false;
                onLooksSaved();
              }
            }}
          />
        </Suspense>
      )}
    </>
  );
}
