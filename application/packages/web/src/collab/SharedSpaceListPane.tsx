/**
 * Shared Space list pane hosting real pillar lists (`NotesList`, `TasksList`,
 * `BookmarksList`, `ContactsList`) over an isolated Space Y.Doc.
 */

import { Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { base64ToBytes, bytesToBase64, decryptJsonAad, encryptJsonAad, type NoteType } from '@notes/shared';
import type { LocalNote } from '../db';
import type { FolderDef } from '../folders';
import type { BookmarkDraft } from '../BookmarksList';
import { lazyPart } from '../chunkLoad';
import { ChipFilterContext } from '../chipFilter';
import { ContextMenu, useContextMenu, type ContextMenuItem } from '../ContextMenu';
import { isDemoMode } from '../demo';
import { openWithRing } from '../keyRing';
import { localDataKeyCopy } from '../localKey';
import {
  Gear,
  UserPlus,
  UsersThree,
} from '../icons';
import {
  DEFAULT_STORE,
  hydrateListPrefsStore,
  hydrateScopedListPrefs,
  prefsScopeOf,
  resolvePrefs,
  scopedPrefs,
  viewToPillar,
  type ListPrefsStore,
  type ScopedListPrefsStore,
} from '../listPrefs';
import { NewButtonDock, type NewMenuOption } from '../NewButton';
import { NotesList } from '../NotesList';
import type { DayIndex } from '../notesViewUtils';
import { compareNotes } from '../notesViewUtils/listSearchAndSort';
import { openExternal } from '../openExternal';
import { matchesVaultFilter } from '../loginBody';
import { parseLinkBody } from '../linkBody';
import { isSoftwareLicenseNote } from '../customBody';
import type { CustomPresetId } from '../customPresets';
import type { VaultItemType } from '../vaultExpiry';
import type { GeneratorTab } from '../passwordGen';
import { SpaceMenu } from '../SpaceSwitch';
import type { SpaceView } from '../spaces';
import { selectTaskNotes, type TaskItem } from '../tasks';
import { TOUCH_TARGET } from '../touchTarget';
import { IconButton } from '../ui';
import { ViewModeContext } from '../viewMode';
import { ViewCountsContext } from '../ViewMenu';
import type { CanvasFilter, VaultFilter, View } from '../views';
import { useAndroidPaneBack } from '../androidBack';
import { useIsPhoneLayout } from '../useIsMobile';
import { SHARED_PILLAR_VIEWS, sharedHiddenViewsForAllowed } from './sharedSpaceAdapter';
import { canPersistCollab } from './sharedSpacesIndex';
import { sharedListPrefsKey } from './collabStore';
import { buildSharedItemMenu, buildSharedSelectionMore } from './sharedItemMenu';
import type { useSharedExports } from './useSharedExports';

const TasksListLazy = lazyPart(() => import('../TasksList').then((m) => m.default));
const BookmarksListLazy = lazyPart(() => import('../BookmarksList').then((m) => m.BookmarksList));
const ContactsListLazy = lazyPart(() => import('../ContactsList').then((m) => m.ContactsList));

const EMPTY_IMPORT_OFFER = { dismissed: true, onDismiss: () => {} };
const NOOP = () => {};

/** Shared items never carry private PIN locks in V1; predicate honors the interface contract. */
function isSharedNoteLocked(note: LocalNote): boolean {
  return note.pinProtected === 1;
}

export type SharedSpaceDockInput = {
  docked: boolean;
  slot: HTMLElement | null;
  side?: 'wide' | 'rail' | null;
};

export type SharedSpaceSwitchInput = {
  active: SpaceView;
  onChange: (view: SpaceView) => void;
  locked?: boolean;
  noAll?: boolean;
};

function matchesCanvasFilter(type: NoteType, filter: CanvasFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'drawing') return type === 'drawing';
  if (filter === 'doodle') return type === 'doodle';
  return type === 'canvas';
}

const PREFS_AAD = 'pn-local-v1:sharedListPrefs:';
type SharedListPrefs = { store: ListPrefsStore; scoped: ScopedListPrefsStore };

function persistPrefs(spaceId: string, prefs: SharedListPrefs): boolean {
  if (!canPersistCollab()) return false;
  const key = isDemoMode() ? null : localDataKeyCopy();
  try {
    if (key) {
      const { nonce, ciphertext } = encryptJsonAad(prefs, key, PREFS_AAD + spaceId);
      localStorage.setItem(sharedListPrefsKey(spaceId), JSON.stringify({ n: bytesToBase64(nonce), ct: bytesToBase64(ciphertext) }));
    } else if (isDemoMode()) {
      localStorage.setItem(sharedListPrefsKey(spaceId), JSON.stringify(prefs));
    } else return false;
    return true;
  } catch { return false; } finally { key?.fill(0); }
}

function readPersistedPrefs(spaceId: string): SharedListPrefs {
  const key = isDemoMode() ? null : localDataKeyCopy();
  try {
    const name = sharedListPrefsKey(spaceId);
    const raw = canPersistCollab() && localStorage.getItem(name);
    if (raw) {
      const parsed = JSON.parse(raw);
      const value = key && parsed.ct ? openWithRing('local', key, k =>
        decryptJsonAad<SharedListPrefs>(base64ToBytes(parsed.ct), base64ToBytes(parsed.n), k, PREFS_AAD + spaceId)) : parsed;
      const prefs = { store: hydrateListPrefsStore(value.store), scoped: hydrateScopedListPrefs(value.scoped) };
      if (key && !parsed.ct && !persistPrefs(spaceId, prefs) && localStorage.getItem(name) === raw) localStorage.removeItem(name);
      return prefs;
    }
  } catch {
    /* ignore storage errors */
  } finally {
    key?.fill(0);
  }
  return { store: DEFAULT_STORE, scoped: {} };
}

export function SharedSpaceListPane({
  spaceId,
  view,
  allowedViews = SHARED_PILLAR_VIEWS,
  pillarTitle,
  notes,
  sharedTasks,
  allLiveNotes,
  trashedCount,
  folders,
  viewCounts,
  calendarDays,
  bookmarkKeys,
  selectedId,
  search,
  searchInputRef: externalSearchInputRef,
  folderFilter,
  activeFolderLabel,
  tagFilter,
  readOnly,
  syncState,
  memberCount,
  canInvite,
  mobileOpen,
  hasActiveNote,
  onBack,
  spaces,
  newButtonDock,
  newOptions,
  pillarTemplateOptions,
  canvasNewOptions,
  isPro,
  exportsApi,
  onSelectView,
  onSelectNote,
  onSearchChange,
  onClearFolder,
  onClearTag,
  onSelectFolder,
  onSelectTag,
  onOpenDrawer,
  onOpenPeople,
  onOpenSettings,
  onOpenInvite,
  onOpenGenerator,
  onNew,
  onBackfillDate,
  onCreateEvent,
  onAddQuickTask,
  onToggleTask,
  onAddBookmarkUrl,
  onSaveDerivedBookmark,
  onCopyBookmarkUrl,
  onToggleStar,
  onToggleLocked,
  onDuplicateItems,
  onOpenTagPicker,
  onOpenFolderPicker,
  onMoveToFolder,
  onTrashItems,
  onRestoreItems,
  onDeleteForeverItems,
  onEmptyTrash,
  onPickFiles,
}: {
  spaceId: string;
  view: View;
  allowedViews?: ReadonlySet<View>;
  pillarTitle: string;
  notes: LocalNote[];
  sharedTasks: TaskItem[];
  allLiveNotes: LocalNote[];
  trashedCount: number;
  folders: FolderDef[];
  viewCounts: Partial<Record<View, number>>;
  calendarDays: DayIndex;
  bookmarkKeys: Map<string, string>;
  selectedId: string | null;
  search: string;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  folderFilter: string | null;
  activeFolderLabel: string | null;
  tagFilter: string | null;
  readOnly: boolean;
  syncState: 'live' | 'reconnecting' | 'offline' | 'revoked';
  memberCount: number;
  canInvite: boolean;
  mobileOpen: boolean;
  hasActiveNote: boolean;
  onBack: (closeEditor: boolean) => void;
  spaces?: SharedSpaceSwitchInput;
  newButtonDock?: SharedSpaceDockInput;
  newOptions: NewMenuOption[];
  pillarTemplateOptions?: NewMenuOption[];
  canvasNewOptions: NewMenuOption[];
  isPro?: boolean | null;
  exportsApi: ReturnType<typeof useSharedExports>;
  onSelectView: (next: View) => void;
  onSelectNote: (id: string) => void;
  onSearchChange: (value: string) => void;
  onClearFolder: () => void;
  onClearTag: () => void;
  onSelectFolder: (folderId: string | null) => void;
  onSelectTag: (tag: string) => void;
  onOpenDrawer: () => void;
  onOpenPeople: () => void;
  onOpenSettings: () => void;
  onOpenInvite: () => void;
  onOpenGenerator: (mode?: GeneratorTab) => void;
  onNew: (vaultType?: VaultItemType, overrideView?: View, template?: 'kanban' | 'matrix' | 'spreadsheet', customPreset?: CustomPresetId) => void;
  onCreateEvent: (day?: string) => void;
  onBackfillDate: (isoDate: string) => void;
  onAddQuickTask: (text: string, visible: LocalNote[]) => void;
  onToggleTask: (task: TaskItem, checked: boolean) => void;
  onAddBookmarkUrl: (url: string) => void;
  onSaveDerivedBookmark: (draft: BookmarkDraft) => void;
  onCopyBookmarkUrl: (note: LocalNote) => void;
  onToggleStar: (ids: string[], starred: boolean) => void;
  onToggleLocked: (ids: string[], locked: boolean) => void;
  onDuplicateItems: (ids: string[]) => void;
  onOpenTagPicker: (ids: string[]) => void;
  onOpenFolderPicker: (ids: string[]) => void;
  onMoveToFolder: (ids: string[], folderId: string | null) => void;
  onTrashItems: (ids: string[]) => void;
  onRestoreItems: (ids: string[]) => void;
  onDeleteForeverItems: (ids: string[]) => void;
  onEmptyTrash: () => void;
  onPickFiles: () => void;
}) {
  const { t } = useTranslation(['collab', 'common', 'notes', 'shell']);
  const localSearchInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = externalSearchInputRef ?? localSearchInputRef;
  const taskInputRef = useRef<HTMLInputElement | null>(null);
  const viewModeCtx = useContext(ViewModeContext);
  const isPhoneLayout = useIsPhoneLayout();
  const [persisted, setPersisted] = useState(() => readPersistedPrefs(spaceId));
  const [vaultFilter, setVaultFilter] = useState<VaultFilter>('all');
  const [canvasFilter, setCanvasFilter] = useState<CanvasFilter>('all');
  const [showDoneTasks, setShowDoneTasks] = useState(true);
  const [taskDraft, setTaskDraft] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const lastSelectedRef = useRef<string | null>(null);
  const ctxMenu = useContextMenu();

  useEffect(() => {
    setPersisted(readPersistedPrefs(spaceId));
  }, [spaceId]);

  const updateListPrefsStore = useCallback((next: ListPrefsStore) => {
    setPersisted((prev) => {
      const updated = { ...prev, store: next };
      persistPrefs(spaceId, updated);
      return updated;
    });
  }, [spaceId]);

  const updateScopedListPrefs = useCallback((next: ScopedListPrefsStore) => {
    setPersisted((prev) => {
      const updated = { ...prev, scoped: next };
      persistPrefs(spaceId, updated);
      return updated;
    });
  }, [spaceId]);

  // Clear selection when changing view or space.
  useEffect(() => {
    setSelectedIds(new Set());
    lastSelectedRef.current = null;
  }, [spaceId, view]);

  const prefsScope = prefsScopeOf(folderFilter, tagFilter);
  const listPrefs = useMemo(() => {
    const base = resolvePrefs(persisted.store, viewToPillar(view));
    const scoped = scopedPrefs(persisted.scoped, prefsScope);
    return scoped ? { ...base, ...scoped } : base;
  }, [persisted.store, persisted.scoped, view, prefsScope]);
  const effectiveViewMode: 'list' | 'grid' = viewModeCtx?.mode === 'grid' ? 'grid' : 'list';

  const vaultCounts = useMemo<Record<VaultFilter, number> | null>(() => {
    if (view !== 'vault') return null;
    const c: Record<VaultFilter, number> = {
      all: notes.length,
      login: 0,
      passkey: 0,
      totp: 0,
      oauth: 0,
      files: 0,
      card: 0,
      identity: 0,
      'ssh-key': 0,
      wifi: 0,
      persona: 0,
      custom: 0,
      'software-license': 0,
      weak: 0,
      leaked: 0,
      reused: 0,
      expired: 0,
      expiring: 0,
      http: 0,
      noCode: 0,
    };
    for (const n of notes) {
      if (n.type in c) c[n.type as VaultFilter] += 1;
      const locked = isSharedNoteLocked(n);
      if (locked) continue;
      if (n.type === 'custom' && isSoftwareLicenseNote(n)) c['software-license'] += 1;
      if (matchesVaultFilter('totp', n)) c.totp += 1;
      if (matchesVaultFilter('files', n)) c.files += 1;
    }
    return c;
  }, [view, notes]);

  const canvasCounts = useMemo<Partial<Record<CanvasFilter, number>> | null>(() => {
    if (view !== 'drawings') return null;
    let drawing = 0;
    let doodle = 0;
    let canvas = 0;
    for (const n of notes) {
      if (n.type === 'drawing') drawing += 1;
      else if (n.type === 'doodle') doodle += 1;
      else if (n.type === 'canvas') canvas += 1;
    }
    return { all: notes.length, drawing, doodle, mindmap: canvas };
  }, [view, notes]);

  const displayNotes = useMemo(() => {
    let list = notes;
    if (view === 'vault' && vaultFilter !== 'all') {
      list = list.filter((n) => matchesVaultFilter(vaultFilter, n));
    } else if (view === 'drawings' && canvasFilter !== 'all') {
      list = list.filter((n) => matchesCanvasFilter(n.type, canvasFilter));
    }
    return [...list].sort((a, b) => compareNotes(a, b, listPrefs, view === 'journal', isSharedNoteLocked));
  }, [notes, view, vaultFilter, canvasFilter, listPrefs]);

  const notesById = useMemo(() => new Map(displayNotes.map((n) => [n.id, n])), [displayNotes]);
  const liveSelectedIds = useMemo(() => {
    if (selectedIds.size === 0) return selectedIds;
    const valid = new Set<string>();
    for (const id of selectedIds) if (notesById.has(id)) valid.add(id);
    return valid;
  }, [selectedIds, notesById]);

  const selectionMode = liveSelectedIds.size > 0;
  const selectedNotes = useMemo(
    () => [...liveSelectedIds].map((id) => notesById.get(id)).filter((n): n is LocalNote => Boolean(n)),
    [liveSelectedIds, notesById],
  );
  const selectionAllStarred = selectedNotes.length > 0 && selectedNotes.every((n) => n.starred === 1);
  const selectionAllLocked = selectedNotes.length > 0 && selectedNotes.every((n) => n.locked === 1);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    lastSelectedRef.current = null;
  }, []);

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    lastSelectedRef.current = id;
  }, []);

  const rangeSelect = useCallback((id: string) => {
    const order = displayNotes.map((n) => n.id);
    const anchor = lastSelectedRef.current ?? selectedId ?? id;
    const startIdx = order.indexOf(anchor);
    const endIdx = order.indexOf(id);
    if (startIdx === -1 || endIdx === -1) {
      toggleSelected(id);
      return;
    }
    const [lo, hi] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (let i = lo; i <= hi; i++) {
        const cur = order[i];
        if (cur) next.add(cur);
      }
      return next;
    });
    lastSelectedRef.current = id;
  }, [displayNotes, selectedId, toggleSelected]);

  const selectAllVisible = useCallback(() => {
    setSelectedIds(new Set(displayNotes.map((n) => n.id)));
  }, [displayNotes]);

  const handleRowClick = useCallback((e: React.MouseEvent, id: string) => {
    if (e.shiftKey && !readOnly) {
      e.preventDefault();
      rangeSelect(id);
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !readOnly) {
      e.preventDefault();
      toggleSelected(id);
      return;
    }
    if (selectionMode) {
      toggleSelected(id);
      return;
    }
    onSelectNote(id);
  }, [readOnly, rangeSelect, toggleSelected, selectionMode, onSelectNote]);

  const sharedNewDock = useMemo(
    () => ({
      docked: newButtonDock?.docked ?? false,
      slot: readOnly ? null : (newButtonDock?.slot ?? null),
      side: newButtonDock?.side ?? null,
      allOptions: newOptions,
    }),
    [newButtonDock, readOnly, newOptions],
  );

  const viewCountsCtx = useMemo(() => ({ counts: viewCounts }), [viewCounts]);
  const chipFilter = useMemo(
    () => ({
      tag: (tag: string) => onSelectTag(tag),
      folder: (id: string) => onSelectFolder(id),
    }),
    [onSelectTag, onSelectFolder],
  );

  const handleOpenBookmark = useCallback((note: LocalNote) => {
    const parsed = parseLinkBody(note.body);
    if (parsed.url) void openExternal(parsed.url, { browser: true });
  }, []);

  const buildNoteMenu = useCallback(
    (note: LocalNote): ContextMenuItem[] =>
      buildSharedItemMenu(
        {
          t,
          view,
          readOnly,
          folders,
          liveSelectedIds,
          selectedNotes,
          selectionAllStarred,
          selectionAllLocked,
          exportsApi,
          clearSelection,
          toggleSelected,
          onOpenBookmark: handleOpenBookmark,
          onCopyBookmarkUrl,
          onSelectNote,
          onToggleStar,
          onToggleLocked,
          onDuplicateItems,
          onOpenTagPicker,
          onOpenFolderPicker,
          onMoveToFolder,
          onTrashItems,
          onRestoreItems,
          onDeleteForeverItems,
        },
        note,
      ),
    [
      t,
      view,
      readOnly,
      folders,
      liveSelectedIds,
      selectedNotes,
      selectionAllStarred,
      selectionAllLocked,
      exportsApi,
      clearSelection,
      toggleSelected,
      handleOpenBookmark,
      onCopyBookmarkUrl,
      onSelectNote,
      onToggleStar,
      onToggleLocked,
      onDuplicateItems,
      onOpenTagPicker,
      onOpenFolderPicker,
      onMoveToFolder,
      onTrashItems,
      onRestoreItems,
      onDeleteForeverItems,
    ],
  );

  const buildSelectionMore = useCallback(
    (): ContextMenuItem[] =>
      buildSharedSelectionMore({
        t,
        readOnly,
        liveSelectedIds,
        selectionAllLocked,
        onToggleLocked,
        onDuplicateItems,
        clearSelection,
      }),
    [t, readOnly, liveSelectedIds, selectionAllLocked, onToggleLocked, onDuplicateItems, clearSelection],
  );

  const narrowSpaceSubrow = (
    <div className="shrink-0 flex items-center justify-between gap-2 border-b border-divider bg-accent/10 px-3 py-1.5 lg:hidden">
      <div className="min-w-0 flex-1 flex items-center">
        {spaces && (
          <SpaceMenu
            active={spaces.active}
            onChange={spaces.onChange}
            locked={spaces.locked}
            noAll={spaces.noAll}
            compact
            includeShared
          />
        )}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={onOpenPeople}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-small font-medium text-pn hover:bg-pn/5 transition"
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              syncState === 'live' ? 'bg-success' : syncState === 'revoked' ? 'bg-danger' : 'bg-warning'
            }`}
            aria-hidden="true"
          />
          <UsersThree size={15} className="shrink-0 text-accent" aria-hidden="true" />
          <span className="tabular-nums">{memberCount}</span>
        </button>
        {canInvite && (
          <IconButton
            label={t('collab:workspace.invite')}
            tone="accent"
            position="below-end"
            onClick={onOpenInvite}
            className={TOUCH_TARGET}
          >
            <UserPlus size={16} aria-hidden="true" />
          </IconButton>
        )}
        <IconButton
          label={t('shell:spaces.spaceSettings')}
          tone="quiet"
          position="below-end"
          onClick={onOpenSettings}
          className={TOUCH_TARGET}
        >
          <Gear size={16} aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  );

  const hiddenViews = useMemo(() => sharedHiddenViewsForAllowed(allowedViews), [allowedViews]);
  const gridMode = effectiveViewMode === 'grid';
  const paneOccupied = mobileOpen && hasActiveNote;
  useAndroidPaneBack(() => {
    if (ctxMenu.state) ctxMenu.close();
    else if (selectionMode) clearSelection();
    else if (isPhoneLayout && paneOccupied) onBack(true);
    else if (search) onSearchChange('');
    else if (view === 'vault' && vaultFilter !== 'all') setVaultFilter('all');
    else if (view === 'drawings' && canvasFilter !== 'all') setCanvasFilter('all');
    else if (folderFilter) onClearFolder();
    else if (tagFilter) onClearTag();
    else onBack(false);
    return true;
  });
  const calendarExtras = useMemo(() => ({ onExpand: () => onSelectView('calendar') }), [onSelectView]);

  const handleBulkFavorite = useCallback(() => {
    if (liveSelectedIds.size === 0) return;
    onToggleStar([...liveSelectedIds], !selectionAllStarred);
  }, [liveSelectedIds, selectionAllStarred, onToggleStar]);

  const handleBulkTag = useCallback(() => {
    if (liveSelectedIds.size === 0) return;
    onOpenTagPicker([...liveSelectedIds]);
  }, [liveSelectedIds, onOpenTagPicker]);

  const handleBulkMoveToFolder = useCallback(() => {
    if (liveSelectedIds.size === 0) return;
    onOpenFolderPicker([...liveSelectedIds]);
  }, [liveSelectedIds, onOpenFolderPicker]);

  const handleBulkExport = useCallback(() => {
    if (selectedNotes.length === 0) return;
    void exportsApi.exportBulkMarkdown(selectedNotes);
  }, [selectedNotes, exportsApi]);

  const handleBulkTrash = useCallback(() => {
    if (liveSelectedIds.size === 0) return;
    onTrashItems([...liveSelectedIds]);
    clearSelection();
  }, [liveSelectedIds, onTrashItems, clearSelection]);

  const handleBulkRestore = useCallback(() => {
    if (liveSelectedIds.size === 0) return;
    onRestoreItems([...liveSelectedIds]);
    clearSelection();
  }, [liveSelectedIds, onRestoreItems, clearSelection]);

  const handleBulkDeleteForever = useCallback(() => {
    if (liveSelectedIds.size === 0) return;
    onDeleteForeverItems([...liveSelectedIds]);
    clearSelection();
  }, [liveSelectedIds, onDeleteForeverItems, clearSelection]);

  const handleSelectPillar = useCallback((next: View) => {
    setVaultFilter('all');
    setCanvasFilter('all');
    onSelectView(next);
  }, [onSelectView]);

  const handleNewAction = useCallback(
    (vaultType?: VaultItemType, overrideView?: View, template?: 'kanban' | 'matrix' | 'spreadsheet', customPreset?: CustomPresetId) => {
      if (!vaultType && (overrideView === 'files' || (!overrideView && view === 'files'))) {
        onPickFiles();
        return;
      }
      onNew(vaultType, overrideView, template, customPreset);
    },
    [view, onPickFiles, onNew],
  );

  const openMenu = (e: React.MouseEvent, items: ContextMenuItem[]) => {
    if (items.length > 0) ctxMenu.open(e, items);
  };
  const openRowMenu = (note: LocalNote, e: React.MouseEvent) => openMenu(e, buildNoteMenu(note));

  const sharedListProps = {
    place: search ? null : `shared:${spaceId}:${view}`,
    onSelectView: handleSelectPillar,
    hiddenViews,
    importOffer: EMPTY_IMPORT_OFFER,
    onOpenDrawer,
    activeFolderName: activeFolderLabel,
    onClearFolder,
    onClearTag,
    listPrefs,
    listPrefsStore: persisted.store,
    onListPrefsChange: updateListPrefsStore,
    viewMode: effectiveViewMode,
    search,
    setSearch: onSearchChange,
    searchInputRef,
    mobileTabIndex: isPhoneLayout && paneOccupied ? -1 : undefined,
    isNoteLocked: isSharedNoteLocked,
    onOpenImport: NOOP,
    onContextMenu: openMenu,
    selectionMode,
    selectedIds: liveSelectedIds,
    selectionAllStarred,
    selectionAllArchived: false,
    onRowClick: handleRowClick,
    onToggleSelected: toggleSelected,
    onRangeSelect: rangeSelect,
    onLongPressStart: NOOP,
    onLongPressEnd: NOOP,
    onClearSelection: clearSelection,
    onSelectAllVisible: selectAllVisible,
    onBulkFavorite: handleBulkFavorite,
    onBulkTag: handleBulkTag,
    onBulkMoveToFolder: handleBulkMoveToFolder,
    foldersUnlocked: !readOnly,
    onBulkExport: handleBulkExport,
    onBulkTrash: handleBulkTrash,
    selectionMore: buildSelectionMore,
  };

  return (
    <aside
      data-drawer-swipe
      data-pane="list"
      data-row-dividers={listPrefs.showDividers ? 'on' : undefined}
      className={`pn-list-panel select-none border-e border-divider bg-surface-1 ${
        gridMode
          ? `${paneOccupied ? 'hidden md:flex' : 'flex'} w-full md:w-[var(--pn-list-render,20rem)] lg:w-[24rem] shrink-0 flex-col`
          : `${paneOccupied ? 'hidden md:flex' : 'flex'} w-full md:w-[var(--pn-list-render,18rem)] lg:w-80 shrink-0 flex-col`
      }`}
    >
      <NewButtonDock.Provider value={sharedNewDock}>
        <ViewCountsContext.Provider value={viewCountsCtx}>
          <ChipFilterContext.Provider value={chipFilter}>
            {view === 'tasks' ? (
              <>
                {narrowSpaceSubrow}
                <Suspense fallback={<div className="flex-1" aria-busy />}>
                  <TasksListLazy
                    {...sharedListProps}
                    allTasks={sharedTasks}
                    activeNotes={notes}
                    preFilteredSearch
                    selectedId={selectedId}
                    activeTag={tagFilter}
                    showDoneTasks={showDoneTasks}
                    taskDraft={taskDraft}
                    taskInputRef={taskInputRef}
                    onSetShowDoneTasks={setShowDoneTasks}
                    onSetTaskDraft={setTaskDraft}
                    onToggleTask={(task, checked) => {
                      if (!readOnly) onToggleTask(task, checked);
                    }}
                    onOpenTaskSource={(task) => onSelectNote(task.noteId)}
                    onAddQuickTask={(text) => {
                      if (!readOnly) onAddQuickTask(text, selectTaskNotes(notes, sharedTasks, '', listPrefs, isSharedNoteLocked, showDoneTasks));
                    }}
                    onNew={() => { if (!readOnly) onNew(undefined, 'tasks'); }}
                    templateOptions={pillarTemplateOptions}
                    onNewKanban={() => { if (!readOnly) onNew(undefined, 'tasks', 'kanban'); }}
                    onNewMatrix={() => { if (!readOnly) onNew(undefined, 'tasks', 'matrix'); }}
                    onSelectNote={onSelectNote}
                    buildNoteMenu={buildNoteMenu}
                  />
                </Suspense>
              </>
            ) : view === 'bookmarks' ? (
              <>
                {narrowSpaceSubrow}
                <Suspense fallback={<div className="flex-1" aria-busy />}>
                  <BookmarksListLazy
                    {...sharedListProps}
                    bookmarks={displayNotes}
                    bookmarkKeys={bookmarkKeys}
                    scanNotes={allLiveNotes}
                    activeTag={tagFilter}
                    onOpen={(url) => void openExternal(url, { browser: true })}
                    onOpenBookmark={handleOpenBookmark}
                    onOpenNote={onSelectNote}
                    onRequestAdd={(url) => {
                      if (readOnly) return false;
                      onAddBookmarkUrl(url);
                    }}
                    editingNoteId={selectedId}
                    onSaveDerived={(draft) => { if (!readOnly) onSaveDerivedBookmark(draft); }}
                    onTrash={(n) => { if (!readOnly) onTrashItems([n.id]); }}
                    onRowContextMenu={openRowMenu}
                    onRowMenu={openRowMenu}
                    onOpenMenu={openMenu}
                    onDeselectAll={clearSelection}
                    focusSignal={0}
                  />
                </Suspense>
              </>
            ) : view === 'contacts' ? (
              <>
                {narrowSpaceSubrow}
                <Suspense fallback={<div className="flex-1" aria-busy />}>
                  <ContactsListLazy
                    {...sharedListProps}
                    contacts={displayNotes}
                    activeTag={tagFilter}
                    onRequestNew={() => { if (!readOnly) onNew(undefined, 'contacts'); }}
                    selectedId={selectedId}
                    onRowContextMenu={openRowMenu}
                    onDeselectAll={clearSelection}
                  />
                </Suspense>
              </>
            ) : (
              <NotesList
                {...sharedListProps}
                view={view}
                displayNotes={displayNotes}
                selectedId={selectedId}
                selectedTag={tagFilter}
                prefsScope={prefsScope}
                scopedListPrefs={persisted.scoped}
                onScopedListPrefsChange={updateScopedListPrefs}
                onOpenBookmark={handleOpenBookmark}
                onTrashBookmark={(n) => { if (!readOnly) onTrashItems([n.id]); }}
                listHeaderLabel={pillarTitle}
                onDeselectAll={clearSelection}
                onBulkRestore={handleBulkRestore}
                onBulkDeleteForever={handleBulkDeleteForever}
                onOpenMenu={openMenu}
                buildNoteMenu={buildNoteMenu}
                onNew={handleNewAction}
                onOpenGenerator={onOpenGenerator}
                isPro={isPro}
                onCreateEvent={onCreateEvent}
                pillarTemplateOptions={pillarTemplateOptions}
                onBackfillDate={(isoDate) => { if (!readOnly) onBackfillDate(isoDate); }}
                calendarDays={calendarDays}
                datedLists={{ notes: false, all: false }}
                onOpenCalendarItem={(id) => onSelectNote(id)}
                calendarExtras={calendarExtras}
                onCreateDated={(type) => { if (!readOnly) onNew(undefined, type === 'task' ? 'tasks' : 'all'); }}
                onNewEvent={onCreateEvent}
                onEmptyTrash={() => { if (!readOnly) onEmptyTrash(); }}
                trashedNotesLength={trashedCount}
                onRefreshStorage={NOOP}
                vaultFilter={vaultFilter}
                vaultCounts={vaultCounts}
                onVaultFilterChange={setVaultFilter}
                canvasFilter={canvasFilter}
                canvasCounts={canvasCounts}
                onCanvasFilterChange={setCanvasFilter}
                canvasNewOptions={canvasNewOptions}
                afterHeader={narrowSpaceSubrow}
                hideNew={readOnly || view === 'trash'}
              />
            )}
          </ChipFilterContext.Provider>
        </ViewCountsContext.Provider>
      </NewButtonDock.Provider>
      <ContextMenu state={ctxMenu.state} onClose={ctxMenu.close} />
    </aside>
  );
}
