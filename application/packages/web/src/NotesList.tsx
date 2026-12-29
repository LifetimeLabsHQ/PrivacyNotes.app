import { MAC_DRAG_PROPS } from './macTitlebar';
import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import type { ScopedListPrefsStore } from './listPrefs';
import type { ContextMenuItem } from './ContextMenu';
import { SelectionToolbar } from './SelectionToolbar';
import { SelectionCountStrip } from './SelectionCountStrip';
import { suppressShiftTextSelection } from './useMultiSelect';
import { HelpTip } from './settingsUI';
import { itemDragSelection } from './NoteRow';
import { remainingRowHeights, WindowedNoteRow, WindowedNoteCard } from './WindowedNoteItem';
import { StorageBar } from './StorageBar';
import { HoverLabel } from './HoverLabel';
import { TodayRow, useTodayOpen, type TodayCards } from './TodayRow';
import { JournalCalendarCard, JournalCalendarPopover, useJournalCalendarMood, useJournalCalendarShown, type CalendarCardExtras, type DayWellnessInfo } from './JournalCalendar';
import { EmptyState, IconButton, KindPicker, ListSearchRow, Spinner } from './ui';
import { lazyPart } from './chunkLoad';
import type { TaskPort } from './notesView/useStandalone';
import { Key, CreditCard, EnvelopeSimple, IdentificationCard, Password, Quotes, Scan, Terminal, TrashSimple, FunnelSimple, Upload, User, WifiHigh, ChartBar, LockSimple, PILLAR_GLYPHS, UserCircleDashed } from './icons';
import { VaultKindChips } from './VaultKindPicker';
import type { GeneratorTab } from './passwordGen';
import { SearchFilterButton } from './search/SearchMetaStrip';
import { ActiveFilterEntry, ActiveSearchEntry, FilteredEmpty, ListFilterChips, QueryFilterChips, SearchMetaStrip, type TrackerChip } from './ListFilterChips';
import { ListEntryCard } from './ListEntryCard';
import { BookmarkRowActions } from './BookmarkRowActions';
import { ListSearchInput, notesListSearchPlaceholderKey } from './ListSearchInput';
export { notesListSearchPlaceholderKey } from './ListSearchInput';
import { Switch } from './Switch';
import { exemptOpts } from './i18nExempt';
import { NewButton, NewButtonDock, NewDropdown, NewSplitButton, type NewMenuOption } from './NewButton';
import { keyText } from './shortcutMatch';
import { type CanvasFilter, type VaultFilter, type View } from './views';
import { CANVAS_KIND_META, CANVAS_KINDS_ORDER } from './canvas/meta';
import { ListNav, ListPrefsPopover } from './notesView/ListNav';
import { ItemList, useContextTarget, useItemList, type PillarListProps } from './itemList';
import { ImportPromptEntry, importPromptFor, type ImportOffer, type ImportPromptKind } from './ImportPrompt';
import { useListKeys } from './listKeys';
import { ListRowDepth, useListGroups, type ListEntry } from './ListGroupHeader';
import { effectiveGroupByForView, groupOptionsForView } from './listGroups';
import { resolveGroupBy } from './listPrefs';
import { entryDayOf, type DayIndex } from './notesViewUtils';
import { daysApart } from './localDate';
import { relativeDayName } from './intlFormat';
import type { PillTone } from './trackerTone';
import { toLocalIso } from './intlFormat';
import { PERSONAS_OFFERED } from './personaLaunch';
import { buildVaultCustomMenuOption } from './customNewMenuOptions';
import type { CustomPresetId } from './customPresets';
import type { VaultItemType } from './vaultExpiry';

/**
 * The tracker in focus in Journals, as the list draws it: the chip, the
 * value on each row, the summary line and the calendar card's dots.
 */
export interface ListTrackerFocus {
  chip: TrackerChip;
  badgeOf: (n: LocalNote) => { text: string; tone: PillTone } | null;
  /** The days with the tracker, newest first, each with its dot's paint. */
  days: readonly { date: string; paint: string }[];
  /** The usual number of days between them, or null. */
  every: number | null;
  /** Journal entries behind a PIN, which the focus cannot read. */
  locked: number;
  /** Opens the Calendar with this tracker shown on its days. */
  onCalendar: () => void;
}

export interface NotesListProps extends PillarListProps {
  view: string;
  displayNotes: LocalNote[];
  selectedId: string | null;
  selectedTag: string | null;
  /** The one folder or tag whose list settings the menu can remember
   *  (`ListPrefsPopover` `prefsScope`), or null. */
  prefsScope: string | null;
  scopedListPrefs: ScopedListPrefsStore;
  onScopedListPrefsChange: (next: ScopedListPrefsStore) => void;
  /** Bookmark row actions, for the link rows this list shows in All and
   *  Pinned. The Bookmarks pillar draws the same pair. */
  onOpenBookmark: (note: LocalNote) => void;
  onTrashBookmark: (note: LocalNote) => void;
  listHeaderLabel: string;
  /** The synced import-offer dismissal; see ImportPrompt.tsx. */
  importOffer: ImportOffer;
  /**
   * In All, the open Markdown folder's files whose path matches the search.
   * Those files live on disk, outside All, so the list offers them as one
   * entry that opens the Markdown section with the same filter.
   */
  markdownBridge?: { count: number; onOpen: () => void };
  searchPending?: boolean;

  // Selection & bulk actions specific to NotesList
  onDeselectAll: () => void;
  onBulkRestore: () => void;
  onBulkDeleteForever: () => void;
  /** The selection bar's More menu rows (contextMenus buildSelectionMore). */
  selectionMore?: () => ContextMenuItem[];

  // Row handlers
  onContextMenu: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  /** Opens a menu from a tap on a row's own button. The context-menu path
   *  above swallows touch on purpose, because a long press selects. */
  onOpenMenu: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  buildNoteMenu: (n: LocalNote) => ContextMenuItem[];
  isNoteLocked: (n: LocalNote) => boolean;

  // Actions
  onNew: (vaultType?: VaultItemType, overrideView?: View, template?: 'kanban' | 'matrix', customPreset?: CustomPresetId) => void;
  /** Opens the generator directly on a specific mode (or the remembered default). */
  onOpenGenerator: (mode?: GeneratorTab) => void;
  /** Opens the file picker to upload a 2FA QR code image. */
  onUploadTotp?: () => void;
  /** Opens the 2FA QR camera scanner to attach a code to an existing or new login. */
  onScanTotp?: () => void;
  /** Account Pro state (used to label Pro entries like Passphrase in Vault > New). */
  isPro?: boolean | null;
  /** Opens the compact new-event dialog (Calendar New button). */
  onCreateEvent: () => void;
  /** Pillar-specific template options for Notes/Calendar split button and Journal New popover. */
  pillarTemplateOptions?: NewMenuOption[];
  /** Open the import modal on the tab this pillar imports from - the
   *  standing import entry at the end of the list. */
  onOpenImport: () => void;
  onBackfillDate: (isoDate: string) => void;
  /** Every dated item by day: the one index every calendar reads. */
  calendarDays: DayIndex;
  /** Whether Notes and All hold a dated item, so their card shows. */
  datedLists: { notes: boolean; all: boolean };
  /** Opens an item a calendar names; a repeating one names its occurrence. */
  onOpenCalendarItem: (id: string, occurrence?: string) => void;
  /** The cards' expand button and the drop of a row on a day. */
  calendarExtras: CalendarCardExtras;
  /** The Calendar pillar's agenda, drawn in place of the item list. */
  calendarBody?: ReactNode;
  /** Home: its widgets, drawn in place of the item list, and the edit mode
   *  the Customize button turns on. */
  dashboard?: { body: ReactNode };
  /** Creates a note or a task list on a day picked in a calendar. */
  onCreateDated: (type: 'note' | 'task', isoDate: string) => void;
  /** Opens Quick add for an event on an ISO day (the calendar's day panel). */
  onNewEvent: (isoDate: string) => void;
  /** The check-in card, first in the list when the view shows it. */
  checkInCard?: ReactNode;
  /** All and Notes: which of the cards above are in the list today, and what
   *  the folded Today row reads to sum them up (TodayRow). */
  today?: Omit<TodayCards, 'calendar'>;
  /** Trash: opens a note restored from a replaced copy of a note that is
   *  gone (notesView/TrashReplacedCopies.tsx). The list shows only with it. */
  onRestoredCopy?: (id: string) => void;
  taskPort?: TaskPort;
  shutViews?: ReadonlySet<View>;
  requestPinGate?: (run: () => Promise<void>, purpose: 'unlock') => void;
  /** Trash: Pro limit gate when restoring a replaced copy of a template. */
  canRestoreTemplate?: () => boolean;
  /** The card's switch for the list options menu, where this list can draw it. */
  checkInCardToggle?: { checked: boolean; onChange: (on: boolean) => void };
  /** The medication card's switch, while a medication is set up (GitHub #649). */
  medicationCardToggle?: { checked: boolean; onChange: (on: boolean) => void };
  /** "Show check-ins without text", while the list holds any. */
  checkInToggle?: { on: boolean; onChange: (on: boolean) => void };
  /** How many check-ins the list hides now, for the empty state. */
  hiddenCheckIns?: number;
  /** How many items the All options menu hides from the open All list, for the empty state. */
  hiddenInAll?: number;
  /** With Spaces on, the empty-list line that says how many of this list's
   *  items are in the other space; undefined when there are none. */
  otherSpaceLine?: string;
  /** The mood of each journal day, for the Journals calendar's mood look. */
  journalMoods?: ReadonlyMap<string, number | 'written' | 'tracked'>;
  /** Optional check-in/health summary for a tapped day in the Journals calendar. */
  journalDayWellness?: (day: string) => DayWellnessInfo | null;
  /** Journals: the Statistics button beside the search, which opens the
   *  Statistics window on the tracker in focus. */
  onOpenStats?: () => void;
  /** Journals: the tracker in focus, while one is. */
  trackerFocus?: ListTrackerFocus | null;
  onEmptyTrash: () => void;
  trashedNotesLength: number;
  onRefreshStorage: () => Promise<void> | void;

  // Vault
  vaultFilter: VaultFilter;
  /** The count on each kind chip, from the list the view filters; null
   *  outside the Vault. */
  vaultCounts?: Record<VaultFilter, number> | null;
  onVaultFilterChange: (f: VaultFilter) => void;

  // Canvas kind filter + By-Goal + New options
  canvasFilter?: CanvasFilter;
  canvasCounts?: Partial<Record<CanvasFilter, number>> | null;
  onCanvasFilterChange?: (f: CanvasFilter) => void;
  canvasNewOptions?: NewMenuOption[];

  // Storage quota (shown in trash view)
  quotaUsedBytes?: number;
  quotaMaxBytes?: number;
  onOpenStorage?: () => void;

  // Auto-delete trash
  autoDeleteTrashDays?: number;
  onAutoDeleteTrashDaysChange?: (days: number) => void;
  /** Optional slim strip rendered directly below the title row (e.g. narrow-screen Shared Space sub-row). */
  afterHeader?: ReactNode;
  /** Hide the New button when the list is read-only (e.g. revoked Shared Space). */
  hideNew?: boolean;
}

type RowHandlers = {
  onClick: (e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onTouchStart: React.TouchEventHandler<HTMLElement>;
  onToggleSelect: (e: React.MouseEvent) => void;
};

const PILLAR_ICON_BY_VIEW: Partial<Record<string, typeof PILLAR_GLYPHS.notes>> = {
  dashboard: PILLAR_GLYPHS.dashboard, home: PILLAR_GLYPHS.all, tasks: PILLAR_GLYPHS.tasks,
  files: PILLAR_GLYPHS.files, contacts: PILLAR_GLYPHS.contacts, bookmarks: PILLAR_GLYPHS.bookmarks,
  journal: PILLAR_GLYPHS.journals, vault: PILLAR_GLYPHS.vault, starred: PILLAR_GLYPHS.pinned,
  archive: PILLAR_GLYPHS.archive, calendar: PILLAR_GLYPHS.calendar, drawings: PILLAR_GLYPHS.drawings,
};

export function NotesList({
  place = null,
  view,
  displayNotes,
  selectedId,
  selectedTag,
  activeFolderName,
  prefsScope,
  scopedListPrefs,
  onScopedListPrefsChange,
  onClearFolder,
  onClearTag,
  onOpenBookmark,
  onTrashBookmark,
  listHeaderLabel,
  onSelectView,
  hiddenViews,
  importOffer,
  markdownBridge,
  onOpenDrawer,
  search,
  searchPending,
  setSearch,
  searchInputRef,
  mobileTabIndex,
  listPrefs,
  viewMode,
  listPrefsStore,
  onListPrefsChange,
  selectionMode,
  selectedIds,
  selectionAllStarred,
  selectionAllArchived,
  onClearSelection,
  onDeselectAll,
  onSelectAllVisible,
  onToggleSelected,
  onRangeSelect,
  onBulkFavorite,
  onBulkArchive,
  onBulkTag,
  onBulkMoveToFolder,
  foldersUnlocked,
  onBulkExport,
  onBulkTrash,
  onBulkRestore,
  onBulkDeleteForever,
  selectionMore,
  onRowClick,
  onContextMenu,
  onOpenMenu,
  buildNoteMenu,
  onLongPressStart,
  onLongPressEnd,
  isNoteLocked,
  onNew,
  onOpenGenerator,
  onUploadTotp,
  onScanTotp,
  isPro,
  onCreateEvent,
  pillarTemplateOptions,
  onOpenImport,
  onBackfillDate,
  calendarDays,
  datedLists,
  onOpenCalendarItem,
  calendarExtras,
  calendarBody,
  dashboard,
  onCreateDated,
  onNewEvent,
  checkInCard,
  today,
  onRestoredCopy,
  taskPort,
  shutViews,
  requestPinGate,
  canRestoreTemplate,
  checkInCardToggle,
  medicationCardToggle,
  checkInToggle,
  hiddenCheckIns = 0,
  hiddenInAll = 0,
  otherSpaceLine,
  journalMoods,
  journalDayWellness,
  onOpenStats,
  trackerFocus = null,
  onEmptyTrash,
  trashedNotesLength,
  onRefreshStorage,
  vaultFilter,
  vaultCounts,
  onVaultFilterChange,
  quotaUsedBytes,
  quotaMaxBytes,
  onOpenStorage,
  autoDeleteTrashDays = 0,
  onAutoDeleteTrashDaysChange,
  canvasFilter = 'all',
  canvasCounts,
  onCanvasFilterChange,
  canvasNewOptions,
  afterHeader,
  hideNew = false,
}: NotesListProps) {
  const { t } = useTranslation('notes');
  const singleTypeList = view === 'all' || view === 'journal';
  const [showListPrefs, setShowListPrefs] = useState(false);
  const listPrefsButtonRef = useRef<HTMLButtonElement | null>(null);
  const [showBackfill, setShowBackfill] = useState(false);
  const backfillButtonRef = useRef<HTMLButtonElement | null>(null);
  const { slot: newSlot, allOptions } = useContext(NewButtonDock);
  useEffect(() => setShowBackfill(false), [newSlot]);

  const [contextTargetId, setContextTargetId] = useContextTarget();

  const press = useRef<{ id: string; top: number; scroll: number } | null>(null);
  const beginPress = (id: string, item: HTMLElement) => {
    if (viewMode === 'grid' && !selectionMode && list.ref.current) {
      press.current = { id, top: item.getBoundingClientRect().top, scroll: list.ref.current.scrollTop };
    }
    onLongPressStart(id);
  };

  // Stable handlers let memoized rows skip list renders while still reading current props.
  const latest = useRef({ displayNotes, onRowClick, onContextMenu, buildNoteMenu, beginPress, onLongPressEnd, onToggleSelected, onRangeSelect });
  latest.current = { displayNotes, onRowClick, onContextMenu, buildNoteMenu, beginPress, onLongPressEnd, onToggleSelected, onRangeSelect };
  const rowHandlers = useRef(new Map<string, RowHandlers>()).current;
  const endLongPress = useRef(() => {
    press.current = null;
    latest.current.onLongPressEnd();
  }).current;
  const handlersFor = (id: string): RowHandlers => {
    let h = rowHandlers.get(id);
    if (!h) {
      h = {
        onClick: (e) => latest.current.onRowClick(e, id),
        onContextMenu: (e) => {
          const note = latest.current.displayNotes.find((x) => x.id === id);
          if (!note) return;
          setContextTargetId(id);
          latest.current.onContextMenu(e, latest.current.buildNoteMenu(note));
        },
        onTouchStart: (e) => latest.current.beginPress(id, e.currentTarget),
        onToggleSelect: (e) => {
          if (e.shiftKey) latest.current.onRangeSelect(id);
          else latest.current.onToggleSelected(id);
        },
      };
      rowHandlers.set(id, h);
    }
    return h;
  };

  /* Group headers (#448, #875, #896): decoupled Group by dropdown + universal
   * Pinned fold on mixed lists. */
  const listView = view as View;
  const grouping = useListGroups({
    notes: displayNotes,
    listPrefs,
    search,
    scope: view,
    view: listView,
    selectionMode,
    selectedId,
    isNoteLocked,
    onContextMenu,
  });
  // While a tracker is in focus and the list runs by entry day, a line
  // between two entries says how many days lie between them.
  const activeGroup = effectiveGroupByForView(resolveGroupBy(listPrefs), listView);
  const gapsOn =
    !!trackerFocus &&
    !search.trim() &&
    viewMode !== 'grid' &&
    listPrefs.sortField === 'created' &&
    (activeGroup === 'none' || activeGroup === 'date');
  const entries = useMemo(
    () => (gapsOn ? withDayGaps(grouping.entries ?? displayNotes.map((note): ListEntry => ({ kind: 'note', note }))) : grouping.entries),
    [gapsOn, grouping.entries, displayNotes],
  );
  /** What the progressive reveal counts: headers and shown items together. */
  const revealTotal = entries ? entries.length : displayNotes.length;
  const showTotpRows = view === 'vault' && vaultFilter === 'totp';
  const tailHeights = useMemo(
    () => viewMode === 'list' && displayNotes.length > 100
      ? remainingRowHeights(entries ?? displayNotes, listPrefs, isNoteLocked, undefined, showTotpRows) : undefined,
    [viewMode, displayNotes, entries, listPrefs, isNoteLocked, showTotpRows],
  );
  // Only a change of list resets the slice. Editing rebuilds displayNotes.
  const list = useItemList([view, selectedTag, activeFolderName, search, vaultFilter, canvasFilter], revealTotal, place, tailHeights);
  const reveal = list.reveal;
  useListKeys(searchInputRef, list.ref, () => !selectionMode);

  // Selection unfolds groups and swaps the header. Keep the pressed tile under
  // the finger, then undo the adjustment on exit only if the user hasn't scrolled.
  const selectionScroll = useRef<{ before: number; after: number } | null>(null);
  useLayoutEffect(() => {
    const root = list.ref.current;
    if (viewMode !== 'grid' || !selectionMode || !root) return;
    const moved = () => {
      if (root.scrollTop !== selectionScroll.current?.after) selectionScroll.current = null;
    };
    root.addEventListener('scroll', moved);
    return () => {
      root.removeEventListener('scroll', moved);
      const saved = selectionScroll.current;
      selectionScroll.current = null;
      if (saved) root.scrollTop = saved.before;
    };
  }, [selectionMode, viewMode, list.ref]);
  useLayoutEffect(() => {
    const anchor = press.current;
    const root = list.ref.current;
    if (!selectionMode || !root || !anchor || !selectedIds.has(anchor.id)) return;
    const tile = root.querySelector(`[data-item-id="${CSS.escape(anchor.id)}"]`);
    if (!tile) {
      // Newly expanded groups can push the tile past the current reveal slice.
      if (entries) reveal.ensure(entries.findIndex((e) => e.kind === 'note' && e.note.id === anchor.id));
      return;
    }
    press.current = null;
    const alignTile = () => {
      root.scrollTop += tile.getBoundingClientRect().top - anchor.top;
      selectionScroll.current = { before: anchor.scroll, after: root.scrollTop };
    };
    alignTile();
    // Recheck once the browser has laid out newly visible lazy tiles above it.
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      if (selectionScroll.current && tile.isConnected) alignTile();
    });
    observer.observe(tile);
  }, [selectionMode, selectedIds, entries, list.ref, reveal]);

  /* The standing import entry, shared with every other pillar that has an
     importer (ImportPrompt.tsx owns the rules). Pinned and Trash are left
     out on purpose: both are views OF items that already exist, so an offer
     to bring more in answers nothing there. */
  // 'all' is the Notes pillar and 'home' is the All list, which read
  // backwards from their labels - see VIEW_NOTE_TYPES in views.ts.
  const importKind: ImportPromptKind | null =
    view === 'journal'
      ? 'journal'
      : view === 'vault'
        ? 'vault'
        : view === 'home' || view === 'all'
          ? 'notes'
          : null;
  const importPrompt = importPromptFor(importKind ?? 'notes', {
    count: displayNotes.length,
    offer: importOffer,
    suppressed:
      importKind === null ||
      selectionMode ||
      search.trim().length > 0 ||
      activeFolderName !== null ||
      selectedTag !== null,
  });
  const showSearchTools = !(view === 'calendar' && calendarBody) && view !== 'dashboard';
  // Wait for the last row so the filter entry never moves mid-scroll.
  const showSearchEntry = !searchPending && search.trim().length > 0 && displayNotes.length === 0 && !selectionMode;
  const showFilterEntry =
    view !== 'trash' &&
    !selectionMode &&
    /* The filter entry rides along in that empty case, so both possible
       causes are named - clearing the search alone can still show nothing. */
    (showSearchEntry || (displayNotes.length > 0 && reveal.visible >= revealTotal));
  // A cleared search can restore the selected note a render after the reset.
  // Look it up separately when the debounced results arrive.
  useEffect(() => {
    if (!selectedId) return;
    reveal.ensure(
      entries
        ? entries.findIndex((e) => e.kind === 'note' && e.note.id === selectedId)
        : displayNotes.findIndex((n) => n.id === selectedId),
    );
  }, [displayNotes, entries, selectedId, reveal]);

  /** What a drag of the selection carries: the selected items this list
   *  shows, in list order. One function for every render, like the row
   *  handlers, so rows stay memoized. */
  const selection = useRef({ displayNotes, selectedIds, isNoteLocked });
  selection.current = { displayNotes, selectedIds, isNoteLocked };
  const dragSelection = useRef(() => {
    const { displayNotes: all, selectedIds: ids, isNoteLocked: gated } = selection.current;
    return itemDragSelection(all.filter((n) => ids.has(n.id)), gated);
  }).current;

  const ItemComponent = viewMode === 'grid' ? WindowedNoteCard : WindowedNoteRow;
  const calendarShown = useJournalCalendarShown();
  // All and Notes fold their cards behind one Today row; Journals keeps them open.
  const todayOpen = useTodayOpen();
  const calendarHere = ((view === 'all' && datedLists.notes) || (view === 'home' && datedLists.all)) && calendarShown && !search.trim() && !selectionMode;
  const todayHere = (view === 'home' || view === 'all') && !!today && (today.checkIn || today.medication || calendarHere);
  const moodLook = useJournalCalendarMood();
  // The calendar card under a focus dots only the tracker's days, each in
  // the tone of its value; the day panel still lists every item.
  const focusMarks = useMemo(() => {
    if (!trackerFocus) return null;
    const paint = new Map(trackerFocus.days.map((d) => [d.date, d.paint] as const));
    return {
      has: (day: string) => paint.has(day),
      entriesOf: (day: string) => [{ space: null, kind: 'journal' as const, color: paint.get(day) }],
    };
  }, [trackerFocus]);

  // Vault view "New" menu - structured secret types + direct doors to 2FA and all four generator tabs,
  // matching the two-column grouped layout of the All New menu.
  const vaultNewOptions: NewMenuOption[] = [
    { key: 'login', column: 0, sectionBefore: t('shell:tagsRail.vault'), label: t('notes:newMenu.login'), icon: <Key />, onSelect: () => onNew('login'), keys: keyText('newNote') },
    { key: 'card', column: 0, label: t('shell:vaultItem.badgeCard'), icon: <CreditCard />, onSelect: () => onNew('card') },
    { key: 'identity', column: 0, label: t('shell:vaultItem.badgeIdentity'), icon: <IdentificationCard />, onSelect: () => onNew('identity') },
    { key: 'ssh-key', column: 0, label: t('vaultNew.sshKey', exemptOpts('notes:vaultNew.sshKey')), icon: <Terminal />, onSelect: () => onNew('ssh-key') },
    { key: 'wifi', column: 0, label: t('shell:vaultItem.badgeWifi'), icon: <WifiHigh />, onSelect: () => onNew('wifi') },
    ...(PERSONAS_OFFERED ? [{ key: 'persona', column: 0 as const, label: t('shell:vaultItem.badgePersona'), icon: <UserCircleDashed />, onSelect: () => onNew('persona'), pro: !isPro }] : []),
    buildVaultCustomMenuOption({
      t,
      isPro: Boolean(isPro),
      onSelectVault: (vaultType, customPreset) => onNew(vaultType, undefined, undefined, customPreset),
    }),
    ...(onUploadTotp ? [{ key: 'upload-totp', column: 1 as const, sectionBefore: t('security:modal.tabTwoFactor'), label: t('auth:importPhrase.uploadQr'), icon: <Upload />, onSelect: onUploadTotp }] : []),
    ...(onScanTotp ? [{ key: 'scan-totp', column: 1 as const, sectionBefore: onUploadTotp ? undefined : t('security:modal.tabTwoFactor'), label: t('auth:importPhrase.scanQr'), icon: <Scan />, onSelect: onScanTotp }] : []),
    {
      key: 'gen-password',
      column: 1,
      sectionBefore: t('vaultNew.generator'),
      label: t('auth:loginForm.passwordLabel'),
      icon: <Password />,
      onSelect: () => onOpenGenerator('password'),
    },
    {
      key: 'gen-passphrase',
      column: 1,
      label: t('common:sshKeyForm.passphrase'),
      icon: <Quotes />,
      pro: !isPro,
      onSelect: () => onOpenGenerator('passphrase'),
    },
    {
      key: 'gen-username',
      column: 1,
      label: t('auth:loginForm.modeUsername'),
      icon: <User />,
      onSelect: () => onOpenGenerator('username'),
    },
    {
      key: 'gen-alias',
      column: 1,
      label: t('auth:loginForm.usernameAlias'),
      icon: <EnvelopeSimple />,
      onSelect: () => onOpenGenerator('alias'),
    },
  ];

  return (
    <>
      {selectionMode && selectedIds.size > 0 ? (
        <SelectionToolbar
          mode={view === 'trash' ? 'trash' : 'normal'}
          allStarred={selectionAllStarred}
          allArchived={selectionAllArchived}
          onClear={onClearSelection}
          onFavorite={onBulkFavorite}
          onArchive={onBulkArchive}
          onTag={onBulkTag}
          onMoveToFolder={onBulkMoveToFolder}
          foldersUnlocked={foldersUnlocked}
          onExport={onBulkExport}
          onDelete={onBulkTrash}
          onRestore={onBulkRestore}
          onDeleteForever={onBulkDeleteForever}
          moreItems={selectionMore}
        />
      ) : (
      <div {...MAC_DRAG_PROPS} className="pn-mac-edge-head shrink-0 h-11 md:h-14 px-4 border-b border-divider flex items-center justify-between gap-3">
        <ListNav
          hiddenViews={hiddenViews}
          view={view as Parameters<typeof ListNav>[0]['view']}
          onSelectView={onSelectView}
          onOpenDrawer={onOpenDrawer}
          title={view === 'trash' ? t('shell:pillars.trash') : listHeaderLabel}
          icon={(() => {
            if (view === 'trash') return <PILLAR_GLYPHS.trash size={26} className="text-danger shrink-0" aria-label={t('shell:pillars.trash')} />;
            const Glyph = PILLAR_ICON_BY_VIEW[view] ?? PILLAR_GLYPHS.notes;
            return <Glyph size={26} className="text-accent shrink-0" aria-hidden="true" />;
          })()}
        />
        {view === 'trash' && trashedNotesLength > 0 ? (
          // Empty Trash sits where the other lists keep New: the same square,
          // in the danger color, so the title keeps its room in every language.
          // The click still opens the confirm window with the count.
          <HoverLabel label={t('common:emptyTrash.title')} position="above-end">
          <button
            onClick={onEmptyTrash}
            aria-label={t('common:emptyTrash.title')}
            className="shrink-0 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-danger hover:opacity-90 active:scale-95 text-white transition cursor-pointer"
          >
            <TrashSimple size={22} weight="bold" />
          </button>
          </HoverLabel>
        ) : !hideNew && view !== 'trash' && view !== 'archive' ? (
          /* No New in Archive, as in Trash: nothing is born archived. Empty
             on a phone, where the button draws in the bottom bar through a
             portal, and hidden then, or the row would keep a gap for it. */
          <div className="shrink-0 flex items-center gap-1.5 empty:hidden">
            {view === 'vault' ? (
              <NewDropdown label={t('vaultNew.ariaLabel')} options={vaultNewOptions} />
            ) : view === 'home' || view === 'starred' || view === 'dashboard' ? (
              <NewDropdown label={t('header.new')} options={allOptions ?? []} />
            ) : view === 'journal' ? (
              /* The date picker hangs off the New button rather than a calendar
                 button beside it. This pillar is the only one that wanted three
                 controls in one h-14 row, and at a narrow list width the third
                 one truncated the title to "Jou...". Nothing is buried: today is
                 the picker's first row and the hotkey still creates it in one
                 stroke. */
              <NewButton
                buttonRef={backfillButtonRef}
                onClick={() => setShowBackfill((v) => !v)}
                onLongPressOpen={() => setShowBackfill(false)}
                label={t('journal.newEntry')}
                keys={keyText('newNote')}
                popup="dialog"
                expanded={showBackfill}
              >
                {showBackfill && (
                  <JournalCalendarPopover
                    entries={calendarDays}
                    onOpen={onOpenCalendarItem}
                    onToday={() => onNew()}
                    onPick={onBackfillDate}
                    creates="journal"
                    onEvent={onNewEvent}
                    onClose={() => setShowBackfill(false)}
                    anchorRef={backfillButtonRef}
                    templateOptions={pillarTemplateOptions}
                  />
                )}
              </NewButton>
            ) : view === 'calendar' ? (
              <NewSplitButton
                onClick={() => onCreateEvent()}
                label={t('header.newEvent')}
                keys={keyText('calendarNew')}
                menuLabel={t('header.newEvent')}
                options={pillarTemplateOptions ?? []}
              />
            ) : view === 'drawings' ? (
              <NewDropdown
                label={t('shell:tagsRail.drawings')}
                options={canvasNewOptions ?? []}
              />
            ) : (
              <NewSplitButton
                onClick={() => onNew()}
                label={t('header.newNote')}
                keys={keyText('newNote')}
                menuLabel={t('templates.title')}
                options={pillarTemplateOptions ?? []}
              />
            )}
          </div>
        ) : null}
      </div>
      )}
      {afterHeader}
      {/* Active filter chips - shared with the Tasks, Files and Bookmarks
          pillars via ListFilterChips. Hidden in trash (neither filter
          reaches it); the row no-ops when nothing is active. */}
      {view !== 'trash' && (
        <ListFilterChips
          folderName={activeFolderName}
          tag={selectedTag}
          onClearFolder={onClearFolder}
          onClearTag={onClearTag}
          tracker={trackerFocus?.chip ?? null}
        />
      )}
      {trackerFocus && !search.trim() && <FocusSummary focus={trackerFocus} />}
      {/* Storage bar - shown in trash view to encourage emptying. */}
      {view === 'trash' && quotaMaxBytes != null && quotaMaxBytes > 0 && quotaUsedBytes != null && (
        <StorageBar
          label={t('settings:tabs.storage')}
          usedBytes={quotaUsedBytes}
          maxBytes={quotaMaxBytes}
          onRefresh={onRefreshStorage}
          onOpen={onOpenStorage}
        />
      )}
      {/* Auto-delete toggle - shown in trash view. */}
      {view === 'trash' && onAutoDeleteTrashDaysChange && (
        // One short word; the rule ("Auto-delete after 30 days") is in the
        // "?" beside it, on hover or a tap, so a narrow pane never breaks it.
        <Switch
          label={t('common:actions.delete')}
          hint={<HelpTip text={t('trash.autoDelete')} />}
          checked={autoDeleteTrashDays > 0}
          onChange={(on) => onAutoDeleteTrashDaysChange(on ? 30 : 0)}
          className="shrink-0 px-4 py-2 gap-2 select-none"
        />
      )}
      {/* Replaced copies of notes that are gone, which no History window
          shows any more (beta #203). Only while there is one. */}
      {view === 'trash' && onRestoredCopy && (
        <React.Suspense fallback={null}>
          <TrashReplacedCopies taskPort={taskPort} shutViews={shutViews} requestPinGate={requestPinGate} onRestored={onRestoredCopy} canRestoreTemplate={canRestoreTemplate} />
        </React.Suspense>
      )}
      <ListSearchRow className="relative flex-wrap gap-2 md:p-3">
        <div className="flex min-w-[min(100%,11rem)] flex-1 items-center gap-2">
          <ListSearchInput
            inputRef={searchInputRef}
            tabIndex={mobileTabIndex}
            value={search}
            onChange={setSearch}
            placeholder={t(notesListSearchPlaceholderKey(view))}
          />
          {showSearchTools && (
            <div className="flex shrink-0 items-center rounded-md bg-track">
              <SearchFilterButton tabIndex={mobileTabIndex} />
              {onOpenStats && view === 'journal' && (
                <IconButton tabIndex={mobileTabIndex} label={t('settings.statsLabel')} position="above-end" onClick={onOpenStats}>
                  <ChartBar aria-hidden="true" />
                </IconButton>
              )}
              <IconButton
                ref={listPrefsButtonRef}
                tabIndex={mobileTabIndex}
                label={t('search.sortOptions')}
                position="above-end"
                active={showListPrefs}
                aria-expanded={showListPrefs}
                onClick={() => setShowListPrefs((v) => !v)}
              >
                <FunnelSimple aria-hidden="true" />
              </IconButton>
            </div>
          )}
        </div>
        {showSearchTools && (
          <SearchMetaStrip search={search} count={displayNotes.length} results={searchPending ? undefined : displayNotes} tabIndex={mobileTabIndex} pro={!isPro} />
        )}
        {showListPrefs && (
          <ListPrefsPopover
            store={listPrefsStore}
            onChange={onListPrefsChange}
            onClose={() => setShowListPrefs(false)}
            anchorRef={listPrefsButtonRef}
            className="absolute end-3 top-full mt-1"
            singleTypeList={singleTypeList}
            calendarRows={view === 'journal' || view === 'all' || view === 'home'}
            moodRow={view === 'journal'}
            /* Journal and Vault own their view. Everything else this list
               draws - Notes, All, Pinned, Trash, a folder or tag filter
               inside any of them - shares Global: giving Notes a copy of its
               own would island the very pane the shared lists inherit from. */
            pillar={view === 'journal' ? 'journal' : view === 'vault' ? 'vault' : 'global'}
            prefsScope={prefsScope}
            scopeStore={scopedListPrefs}
            onScopeChange={onScopedListPrefsChange}
            groupOptions={groupOptionsForView(listView)}
            checkInCard={checkInCardToggle}
            medicationCard={medicationCardToggle}
            {...(view === 'journal' ? { createdLabel: t('shell:noteOptionsMenu.entryDate') } : {})}
          />
        )}
      </ListSearchRow>
      {/* Removing a filter on blur must not move Save view between pointer down and click. */}
      {showSearchTools && (
        <QueryFilterChips
          search={search}
          tabIndex={mobileTabIndex}
          onChange={(value) => {
            setSearch(value);
            searchInputRef.current?.focus();
          }}
        />
      )}
      {/* Vault & Canvas kind filters. */}
      {view === 'vault' && <VaultKindChips filter={vaultFilter} counts={vaultCounts ?? null} onChange={onVaultFilterChange} tabIndex={mobileTabIndex} />}
      {view === 'drawings' && onCanvasFilterChange && (
        <CanvasKindFilter
          filter={canvasFilter}
          counts={canvasCounts ?? null}
          onChange={onCanvasFilterChange}
          tabIndex={mobileTabIndex}
        />
      )}
      {/* One switch under the search for the entries the list leaves out,
          kept in its own row here as the pillar's own (ui-patterns.md
          section 220). Journals only: All follows it. */}
      {checkInToggle && view === 'journal' && (
        <div className="shrink-0 px-4 py-2 border-b border-divider">
          <Switch
            label={t('shell:checkIn.toggle')}
            checked={checkInToggle.on}
            onChange={checkInToggle.onChange}
            className="gap-2 select-none"
            labelClassName="text-small text-pn-muted"
          />
        </div>
      )}
      {/* Selection count strip - sits below the search bar so the
          toolbar's h-14 row stays narrow-sidebar friendly. Only
          rendered while multi-select is active. */}
      {selectionMode && selectedIds.size > 0 && (
        <SelectionCountStrip
          selectedCount={selectedIds.size}
          totalCount={displayNotes.length}
          onSelectAll={onSelectAllVisible}
          onDeselectAll={onDeselectAll}
        />
      )}
      {view === 'calendar' && calendarBody ? calendarBody : view === 'dashboard' && dashboard ? dashboard.body : (
      <ItemList list={list} grid={viewMode === 'grid'} pullToSync onMouseDown={suppressShiftTextSelection}
        className={viewMode === 'grid' && selectionMode ? '[overflow-anchor:none]' : ''}>
        {todayHere && today && (
          <TodayRow cards={{ ...today, calendar: calendarHere }} open={todayOpen} grid={viewMode === 'grid'} />
        )}
        {(!todayHere || todayOpen) && checkInCard}
        {view === 'journal' && calendarShown && !search.trim() && !selectionMode && (
          <JournalCalendarCard grid={viewMode === 'grid'} entries={calendarDays} onOpen={onOpenCalendarItem} onPick={onBackfillDate} onToday={() => onNew()} creates="journal" onEvent={onNewEvent} moodOf={moodLook && journalMoods && !focusMarks ? (d) => journalMoods.get(d) : undefined} dayWellness={journalDayWellness} marks={focusMarks ?? undefined} {...calendarExtras} />
        )}
        {/* Notes and All draw the same card once they hold a dated item. A day
            makes a note in Notes and a journal entry in All, where a date
            reads as a journal day. */}
        {calendarHere && (!todayHere || todayOpen) && (
          <JournalCalendarCard
            grid={viewMode === 'grid'}
            entries={calendarDays}
            onOpen={onOpenCalendarItem}
            {...(view === 'home'
              ? { onPick: onBackfillDate, onToday: () => onBackfillDate(toLocalIso(new Date())), creates: 'journal' as const }
              : { onPick: (day: string) => onCreateDated('note', day), onToday: () => onCreateDated('note', toLocalIso(new Date())), creates: 'note' as const })}
            onEvent={onNewEvent}
            {...calendarExtras}
          />
        )}
        {displayNotes.length === 0 && (
          <li className={viewMode === 'grid' ? 'col-span-full' : ''}>
            {/* A filtered list that came back empty says so, and says nothing
                was deleted - "No notes yet." on a filtered pane reads as data
                loss. A search that found nothing already names its own cause,
                so it keeps the plain line. */}
            {search.trim() && searchPending ? (
              <div data-search-pending="" className="flex justify-center p-4">
                <Spinner label={t('common:state.loading')} />
              </div>
            ) : hiddenCheckIns > 0 && checkInToggle ? (
              <p className="p-4 text-compact text-pn-muted text-center">
                {t('shell:checkIn.hiddenCount', { count: hiddenCheckIns })}{' '}
                <button type="button" onClick={() => checkInToggle.onChange(true)} className="text-accent hover:underline">
                  {t('shell:checkIn.showThem')}
                </button>
              </p>
            ) : !search.trim() && (activeFolderName !== null || selectedTag !== null || trackerFocus) ? (
              <FilteredEmpty
                folderName={activeFolderName}
                tag={selectedTag}
                onClearFolder={onClearFolder}
                onClearTag={onClearTag}
                {...(trackerFocus ? { onClearTracker: trackerFocus.chip.onClear } : {})}
              />
            ) : !search.trim() && hiddenInAll > 0 ? (
              <p className="p-4 text-compact text-pn-muted text-center">
                {t('empty.hiddenInAll', { count: hiddenInAll })}
              </p>
            ) : !search.trim() && otherSpaceLine ? (
              <p className="p-4 text-compact text-pn-muted text-center">
                {otherSpaceLine}
              </p>
            ) : view === 'drawings' && !search.trim() ? (
              /* The one sentence that says what a drawing cannot do: it links
                 to notes but never shows them. */
              <EmptyState icon={<PILLAR_GLYPHS.drawings aria-hidden="true" />} title={t('empty.drawings')}>
                {t('empty.drawingsLine')}
              </EmptyState>
            ) : !search.trim() && (view === 'home' || view === 'all' || view === 'journal' || view === 'vault') ? (
              /* A new real account starts with one note (GitHub #708), so
                 these lists are often empty on day one: the standard empty
                 state, not a grey line that reads as a failed load. */
              <EmptyState
                icon={
                  view === 'journal'
                    ? <PILLAR_GLYPHS.journals aria-hidden="true" />
                    : view === 'vault'
                      ? <PILLAR_GLYPHS.vault aria-hidden="true" />
                      : view === 'home'
                        ? <PILLAR_GLYPHS.all aria-hidden="true" />
                        : <PILLAR_GLYPHS.notes aria-hidden="true" />
                }
                title={
                  view === 'journal'
                    ? t('empty.journal')
                    : view === 'vault'
                      ? t('empty.vault')
                      : view === 'home'
                        ? t('empty.all')
                        : t('empty.notes')
                }
              >
                {view === 'journal'
                  ? t('empty.journalLine')
                  : view === 'vault'
                    ? t('empty.vaultLine')
                    : view === 'home'
                      ? t('empty.allLine')
                      : t('empty.notesLine')}
              </EmptyState>
            ) : (
              <p className="p-4 text-compact text-pn-muted text-center">
                {search.trim() ? t('empty.noMatches') : view === 'archive' ? t('empty.archive') : view === 'trash' ? t('empty.trash') : t('empty.notes')}
              </p>
            )}
          </li>
        )}
        {(entries?.slice(0, reveal.visible)
          ?? displayNotes.slice(0, reveal.visible).map((note): ListEntry => ({ kind: 'note', note }))).map((entry) => {
          if (entry.kind === 'header') return grouping.header(entry, viewMode === 'grid');
          if (entry.kind === 'gap') {
            const label = t('stats:wellness.units.days', { count: entry.days });
            return (
              <li
                key={entry.key}
                role="separator"
                aria-label={label}
                className={`flex items-center gap-2 px-4 h-6 text-meta tabular-nums border-b border-divider bg-surface-1 before:flex-1 before:border-t before:border-dashed before:border-divider after:flex-1 after:border-t after:border-dashed after:border-divider ${entry.longest ? 'text-warning' : 'text-pn-muted'}`}
              >
                {label}
              </li>
            );
          }
          const n = entry.note;
          const badge = trackerFocus?.badgeOf(n) ?? null;
          return (
          <ListRowDepth key={n.id} depth={viewMode === 'grid' ? 0 : entry.depth}>
          <ItemComponent
            windowed={displayNotes.length > 100}
            {...handlersFor(n.id)}
            note={n}
            isOpen={selectedId === n.id && !selectionMode}
            listPrefs={listPrefs}
            isNoteLocked={isNoteLocked(n)}
            isContextTarget={contextTargetId === n.id}
            onTouchEnd={endLongPress}
            onTouchMove={endLongPress}
            onTouchCancel={endLongPress}
            selectionMode={selectionMode}
            itemDrag
            dragSelection={dragSelection}
            isMultiSelected={selectedIds.has(n.id)}
            showTypeIcons
            singleTypeList={singleTypeList}
            underPinned={grouping.pinnedGroup || view === 'starred'}
            valueBadge={badge?.text}
            valueTone={badge?.tone}
            valueIcon={badge ? trackerFocus?.chip.icon : undefined}
            valueName={badge ? trackerFocus?.chip.name : undefined}
            sortAwareDate
            entryDays={view === 'journal'}
            trashTint={view === 'trash'}
            showArchived={view !== 'archive'}
            showTotp={showTotpRows}
            /* A bookmark is a bookmark in every pillar: the same hover pair
               the Bookmarks pane draws, because a link row here opens its URL
               on click and would otherwise offer no way to edit or delete it.
               Trash is exempt - a trashed row restores and deletes for good,
               which the row menu owns. */
            trailing={n.type === 'link' && view !== 'trash' && !selectionMode ? (
              <BookmarkRowActions
                note={n}
                onOpen={onOpenBookmark}
                onTrash={onTrashBookmark}
                onMenu={(note, e) => onOpenMenu(e, buildNoteMenu(note))}
                tipPos={viewMode === 'grid' ? 'above-start' : 'start'}
              />
            ) : undefined}
          />
          </ListRowDepth>
          );
        })}
        {showSearchEntry && (
          <ActiveSearchEntry
            search={search}
            onClearSearch={() => setSearch('')}
            variant={viewMode === 'grid' ? 'tile' : 'row'}
          />
        )}
        {markdownBridge && markdownBridge.count > 0 && search.trim() && !selectionMode && (
          <ListEntryCard
            variant={viewMode === 'grid' ? 'tile' : 'row'}
            icon={PILLAR_GLYPHS.markdown}
            label={t('shell:markdown.bridge', { count: markdownBridge.count })}
            onClick={markdownBridge.onOpen}
          />
        )}
        {showFilterEntry && (
          <ActiveFilterEntry
            folderName={activeFolderName}
            tag={selectedTag}
            onClearFolder={onClearFolder}
            onClearTag={onClearTag}
            {...(trackerFocus ? { onClearTracker: trackerFocus.chip.onClear } : {})}
            variant={viewMode === 'grid' ? 'tile' : 'row'}
          />
        )}
        {importPrompt.show && importKind && (
          <ImportPromptEntry
            kind={importKind}
            variant={viewMode === 'grid' ? 'tile' : 'row'}
            onOpen={onOpenImport}
            onDismiss={importPrompt.dismiss}
          />
        )}
      </ItemList>
      )}
    </>
  );
}

/**
 * A gap line between two entries of different days, the widest one marked.
 * A group header breaks the run, and so does the edge of the pinned entries,
 * which sort first out of day order: no line crosses either.
 */
function withDayGaps(base: readonly ListEntry[]): ListEntry[] {
  const out: ListEntry[] = [];
  let prev: string | null = null;
  let prevPinned = 0;
  let widest = -1;
  let widestAt = -1;
  let count = 0;
  for (const e of base) {
    if (e.kind === 'note') {
      const day = entryDayOf(e.note);
      if (e.note.starred !== prevPinned) prev = null;
      prevPinned = e.note.starred;
      if (prev !== null && day !== prev) {
        const days = Math.abs(daysApart(prev, day));
        if (days > widest) {
          widest = days;
          widestAt = out.length;
        }
        out.push({ kind: 'gap', days, longest: false, key: `gap:${e.note.id}` });
        count += 1;
      }
      prev = day;
    } else {
      prev = null;
    }
    out.push(e);
  }
  const at = out[widestAt];
  if (count > 1 && at?.kind === 'gap') out[widestAt] = { ...at, longest: true };
  return out;
}

/** The line under the chips: how many days hold the tracker, the usual gap, the last one, and the way to the Calendar. */
function FocusSummary({ focus }: { focus: ListTrackerFocus }) {
  const { t } = useTranslation('notes');
  const last = focus.days[0]?.date;
  const todayIso = toLocalIso(new Date());
  return (
    <div className="shrink-0 px-4 py-2 border-b border-divider flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-pn-muted">
      <span className="font-semibold text-pn">{t('stats:wellness.units.days', { count: focus.days.length })}</span>
      {focus.every !== null && <span>{t('trackerFocus.every', { count: focus.every })}</span>}
      {last && <span>{t('trackerFocus.last', { when: relativeDayName(-daysApart(todayIso, last)) })}</span>}
      {focus.locked > 0 && (
        <span className="inline-flex items-center gap-1"><LockSimple aria-hidden="true" />{t('trackerFocus.locked', { count: focus.locked })}</span>
      )}
      <button type="button" onClick={focus.onCalendar} className="ms-auto text-accent hover:underline">
        {t('shell:tagsRail.calendar')}
      </button>
    </div>
  );
}

/** Kind filter picker (`All kinds (N)`) for the Canvas list, in the shared band below Search. */
function CanvasKindFilter({
  filter,
  counts,
  onChange,
  tabIndex,
}: {
  filter: CanvasFilter;
  counts: Partial<Record<CanvasFilter, number>> | null;
  onChange: (next: CanvasFilter) => void;
  tabIndex?: number;
}) {
  const { t } = useTranslation('notes');
  const kinds = [
    { key: 'all' as CanvasFilter, label: t('canvas.allKinds'), Icon: null, count: counts?.all ?? 0 },
    ...CANVAS_KINDS_ORDER.map((kind) => ({
      key: kind as CanvasFilter,
      label: t(CANVAS_KIND_META[kind].labelKey),
      Icon: CANVAS_KIND_META[kind].Glyph,
      count: counts?.[kind] ?? 0,
    })),
  ];
  return <KindPicker label={t('canvas.filterLabel')} kinds={kinds} value={filter} onChange={onChange} tabIndex={tabIndex} />;
}

const TrashReplacedCopies = lazyPart(() => import('./notesView/TrashReplacedCopies').then(m => m.TrashReplacedCopies));
