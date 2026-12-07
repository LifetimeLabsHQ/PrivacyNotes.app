import { useEffect, useMemo, useRef, useState } from 'react';
import { MAC_DRAG_PROPS } from './macTitlebar';
import { PRIMARY_BTN_SKIN } from './settingsUI';
import { NO_TEXT_ASSIST } from './formFields';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState } from './ui';
import type { LocalNote } from './db';
import { setPillarPrefs, type ListPrefs, type ListPrefsStore } from './listPrefs';
import type { View } from './views';
import { CardGlyph, itemDragSelection, typeGlyph } from './NoteRow';
import { WindowedNoteRow as NoteRow, WindowedNoteCard as NoteCard } from './WindowedNoteItem';
import { ListNav } from './notesView/ListNav';
import { ListSearchInput } from './ListSearchInput';
import { ListPrefsPopover } from './ListPrefsPopover';
import { useListGroups } from './ListGroupHeader';
import { groupOptionsForView } from './listGroups';
import { ActiveFilterEntry, ActiveSearchEntry, FilteredEmpty, ListFilterChips } from './ListFilterChips';
import { BookmarkRowActions } from './BookmarkRowActions';
import { SelectionToolbar } from './SelectionToolbar';
import type { ContextMenuItem } from './ContextMenu';
import { SelectionCountStrip } from './SelectionCountStrip';
import { HoverLabel } from './HoverLabel';
import { ItemRow, ItemTile, type ListItem } from './listItem';
import { ItemList, useContextTarget, useItemList } from './itemList';
import { ImportPromptEntry, importPromptFor, type ImportOffer } from './ImportPrompt';
import { normalizeUrl, linkDomain, linkDedupeKey, duplicateBookmarkId } from './linkBody';
import { queryMatchesFields } from './textMatch';
import { WEB_LINK, markdownLinks } from './linkScan';
import { stripToPlainText } from './notesViewUtils';
import { isImeComposing } from './imeComposing';
import { ArrowSquareOut, Bookmark, Bookmarks, BookmarkSimple, DotsThreeOutlineVertical, FunnelSimple, Plus, FileArrowDown, PILLAR_GLYPHS, NEW_GLYPHS, iconExternal } from './icons';
import { NewButton } from './NewButton';
import { useIsTouchDevice } from './useIsMobile';

/**
 * The Bookmarks pillar list COLUMN - the vault anatomy: a normal-width
 * list whose selected row opens in the STANDARD editor pane (the shared
 * note header + BookmarkItem as the body). A plain row click opens the
 * URL; the pencil, the context menu, and the quick-add bar select into
 * the editor. Rows are the shared NoteRow, so the favicon chip, prefs
 * toggles, and sort rule are the same code the rest of the app runs.
 * Spec: docs/internal/specs/bookmarks-pillar.md + bookmarks-mockups.html
 */

export type BookmarkDraft = { url: string; name: string; tags: string[]; folderId: string | null };

/** A read-only row derived from a URL found inside a note body. */
type DerivedLink = { url: string; name: string; noteId: string; noteType: LocalNote['type'] };

/**
 * Extract http(s) URLs from a markdown body: named `[text](url)` links
 * first, then bare URLs not already captured. Trailing punctuation that
 * markdown prose glues onto a bare URL is trimmed. A link's text is the
 * plain text the editor shows: a pasted link keeps its font as a `<span
 * style>` and its marks, and the row printed them (GitHub #783).
 */
function extractBodyLinks(body: string): { url: string; name: string }[] {
  // Substring test before either regex. This runs over every note in the
  // account each time the pillar opens, and since the rows are ON by default
  // it runs for everyone - but a body with no `http` in it cannot hold a
  // link, and that is nearly all of them. Same guard, same reason, as the
  // `[[` test in retargetNoteLinks.
  if (!body.includes('http')) return [];
  const out: { url: string; name: string }[] = [];
  const seen = new Set<string>();
  for (const { target: url, text } of markdownLinks(body, WEB_LINK)) {
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url, name: stripToPlainText(text) });
  }
  let m: RegExpExecArray | null;
  const bare = /(?:^|[\s<])(https?:\/\/[^\s)\]}>"']+)/g;
  while ((m = bare.exec(body)) !== null) {
    const url = m[1]!.replace(/[.,;:!?]+$/, '');
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url, name: '' });
  }
  return out;
}

export function BookmarksList({
  place = null,
  bookmarks,
  isNoteLocked,
  bookmarkKeys,
  scanNotes,
  listPrefs,
  listPrefsStore,
  onListPrefsChange,
  onSelectView,
  hiddenViews,
  otherSpaceLine,
  importOffer,
  onOpenDrawer,
  search,
  setSearch,
  searchInputRef,
  activeFolderName,
  onClearFolder,
  onClearTag,
  activeTag,
  mobileTabIndex,
  onOpen,
  onOpenBookmark,
  onOpenNote,
  onRequestAdd,
  editingNoteId,
  onSaveDerived,
  onTrash,
  onRowContextMenu,
  onContextMenu,
  onRowMenu,
  onOpenMenu,
  onOpenImport,
  selectionMode,
  selectedIds,
  selectionAllStarred,
  selectionAllArchived,
  onRowClick,
  onToggleSelected,
  onRangeSelect,
  onLongPressStart,
  onLongPressEnd,
  onClearSelection,
  onDeselectAll,
  onSelectAllVisible,
  onBulkFavorite,
  onBulkArchive,
  onBulkTag,
  onBulkMoveToFolder,
  onBulkExport,
  onBulkTrash,
  foldersUnlocked,
  selectionMore,
  viewMode,
  focusSignal,
}: {
  /** The view and space this list draws, so a return lands where it was;
   *  null under a search. Spec: docs/internal/specs/keep-my-place.md */
  place?: string | null;
  /** Active (non-trashed) link notes, already folder/tag scoped by the owner. */
  bookmarks: LocalNote[];
  /** The view's lock predicate: a gated bookmark's row keeps its name and
   *  draws no address and no favicon. */
  isNoteLocked: (n: LocalNote) => boolean;
  /** Every saved bookmark URL in the ACCOUNT (buildLinkKeyMap), not just the
   *  rows above: the quick-add guard and the derived-row dedupe both have to
   *  see the copy a search or a folder filter is hiding. */
  bookmarkKeys: Map<string, string>;
  /** Notes to scan for the derived "links from notes" rows (toggle).
   *  Folder/tag scoped by the owner, exactly like `bookmarks` above: a
   *  derived row that outlives the filter is a row from a note the user
   *  just filtered away. */
  scanNotes: LocalNote[];
  listPrefs: ListPrefs;
  listPrefsStore: ListPrefsStore;
  onListPrefsChange: (next: ListPrefsStore) => void;
  onSelectView: (v: View) => void;
  /** Passed straight to ListNav; see userSettings.hiddenViews. */
  hiddenViews?: import('./views').View[] | undefined;
  /** With Spaces on, the empty-list line that says how many of this list's
   *  items are in the other space; undefined when there are none. */
  otherSpaceLine?: string;
  /** The synced import-offer dismissal; see ImportPrompt.tsx. */
  importOffer: ImportOffer;
  onOpenDrawer: () => void;
  /** The app's ONE search string, shared with Notes, Tasks and Files.
   *  This pane held a private one until 2026-08-22, which made the global
   *  query invisible here: it still filtered `bookmarks` upstream while this
   *  box read empty, so the sidebar counted 5 bookmarks and one row showed.
   *  It also put the pane out of reach of Cmd+K and Escape, which act on the
   *  shared string. Spec: docs/internal/specs/bookmarks-pillar.md */
  search: string;
  setSearch: (v: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  activeFolderName: string | null;
  onClearFolder: () => void;
  /** Active tag filter - the chip beside the folder one. */
  activeTag: string | null;
  onClearTag: () => void;
  mobileTabIndex: number | undefined;
  /** Open a raw URL (derived links from notes). */
  onOpen: (url: string) => void;
  /** Open a saved bookmark URL behind the PIN gate. */
  onOpenBookmark: (note: LocalNote) => void;
  /** Jump to the source note of a derived row. */
  onOpenNote: (noteId: string) => void;
  /** Enter on the bar: create the bookmark and select it into the
   *  standard editor (title focused), the vault's New Login choreography. */
  onRequestAdd: (url: string) => void;
  /** Row highlighted while it is the selected note. */
  editingNoteId: string | null;
  /** "Save as bookmark" on a derived row - saved directly, no form. */
  onSaveDerived: (draft: BookmarkDraft) => void;
  onTrash: (note: LocalNote) => void;
  onRowContextMenu: (note: LocalNote, e: React.MouseEvent) => void;
  onContextMenu?: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  /** The same menu from the touch "..." button. A tap is not a right-click,
   *  so it cannot go through the context-menu path, which swallows touch. */
  onRowMenu: (note: LocalNote, e: React.MouseEvent) => void;
  /** Opens a menu directly from a tap/click (e.g. derived link rows and their
   *  touch "..." button) without going through the right-click touch filter (#1090). */
  onOpenMenu?: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  onOpenImport: () => void;
  // Multi-select - the same machinery every list shares (useMultiSelect
  // in NotesView owns the state; SelectionToolbar swaps into the title row).
  selectionMode: boolean;
  selectedIds: Set<string>;
  selectionAllStarred: boolean;
  selectionAllArchived: boolean;
  onRowClick: (e: React.MouseEvent, id: string) => void;
  onToggleSelected: (id: string) => void;
  onRangeSelect: (id: string) => void;
  onLongPressStart: (id: string) => void;
  onLongPressEnd: () => void;
  onClearSelection: () => void;
  onDeselectAll: () => void;
  onSelectAllVisible: () => void;
  onBulkFavorite: () => void;
  onBulkArchive: () => void;
  onBulkTag: () => void;
  onBulkMoveToFolder: () => void;
  onBulkExport: () => void;
  onBulkTrash: () => void;
  foldersUnlocked: boolean;
  /** The selection bar's More menu rows (contextMenus buildSelectionMore). */
  selectionMore?: () => ContextMenuItem[];
  /** List rows or the shared NoteCard grid - the vault's exact pair. */
  viewMode: 'list' | 'grid';
  /** Bump to focus the quick-add bar (the "New Bookmark" entry points). */
  focusSignal: number;
}) {
  const { t } = useTranslation('shell');
  const [sortOpen, setSortOpen] = useState(false);
  const sortBtnRef = useRef<HTMLButtonElement | null>(null);
  const [contextTargetId, setContextTargetId] = useContextTarget();

  // Quick-add bar - collapsed only; the details live in the right pane.
  const quickInputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState('');
  const [urlError, setUrlError] = useState(false);
  const [dupWarn, setDupWarn] = useState(false);

  // Row delete: the attachment pattern - the trash icon arms into a red
  // "Delete?" pill, a second click within 3s executes.


  useEffect(() => {
    if (focusSignal > 0) quickInputRef.current?.focus();
  }, [focusSignal]);


  function submitQuickAdd(force = false) {
    const raw = quickInputRef.current?.value ?? draft;
    const url = normalizeUrl(raw);
    if (!url) {
      setUrlError(raw.trim().length > 0);
      return;
    }
    // Soft duplicate warning (#998): users may intentionally file the same URL
    // in multiple folders or tag sets. First press warns; second press or "Save anyway" saves.
    if (!force && !dupWarn && duplicateBookmarkId(bookmarkKeys, url)) {
      setDupWarn(true);
      return;
    }
    setUrlError(false);
    setDupWarn(false);
    setDraft('');
    onRequestAdd(url);
  }

  // Derived rows: URLs found inside note bodies (toggle, default off).
  // Computed locally on demand, never stored - see the spec's section 8.
  const derived = useMemo<DerivedLink[]>(() => {
    if (!listPrefs.showNoteLinks) return [];
    const rows: DerivedLink[] = [];
    const seen = new Set<string>();
    for (const n of scanNotes) {
      if (n.type === 'link' || n.type === 'file' || n.type === 'login' || n.type === 'card' || n.type === 'ssh-key' || n.type === 'identity' || n.type === 'wifi' || n.type === 'persona') continue;
      if (n.pinProtected === 1) continue; // protected content stays out of a casual list
      for (const l of extractBodyLinks(n.body)) {
        const key = linkDedupeKey(l.url);
        if (seen.has(key) || bookmarkKeys.has(key)) continue;
        seen.add(key);
        rows.push({ url: l.url, name: l.name, noteId: n.id, noteType: n.type });
      }
    }
    return rows;
  }, [listPrefs.showNoteLinks, scanNotes, bookmarkKeys]);

  /* `bookmarks` is NotesView's `displayNotes`: already searched (the shared
     index covers the title, the address and the tags) and already sorted by
     the same `compareNotes` this pane would apply. A second pass here only
     re-sorted the hits and threw the relevance order away. The derived rows
     below are the one thing no index can hold - they are not notes - so they
     keep a local match on the query. */
  const q = search.trim();

  const filteredDerived = useMemo(() => {
    if (!q) return derived;
    const match = queryMatchesFields(q);
    return derived.filter((d) => match([d.url, d.name]));
  }, [derived, q]);

  const empty = bookmarks.length === 0 && filteredDerived.length === 0 && !q;

  /**
   * Saved bookmarks, filtered down to nothing.
   *
   * Deliberately blind to the derived "links from notes" rows: those are a
   * separate section under their own header, scanned out of note bodies, and
   * a folder full of them does not mean the folder holds a bookmark. Counting
   * them kept the hint off the pane whenever the toggle was on, which is the
   * case where the user most needs it (reported 2026-08-25).
   */
  const filteredAway =
    bookmarks.length === 0 && !q && (activeFolderName !== null || activeTag !== null);

  /* The standing import entry, shared with every other pillar that has an
     importer (ImportPrompt.tsx owns the rules). */
  const importPrompt = importPromptFor('bookmarks', {
    count: bookmarks.length,
    offer: importOffer,
    suppressed: selectionMode || !!q || activeFolderName !== null || activeTag !== null,
  });

  /* The standing "a filter is on" entry, shared with the other scoped pillars
     (ListFilterChips.tsx owns it). `filteredAway` above answers the empty
     case; this one answers the quiet one, where the pane still has rows and a
     short list reads as every bookmark there is. Rows only - with none,
     `filteredAway` or "No matches." already holds the pane. */
  /* "Clear search" is the same entry for the other thing that narrows a list,
     and it appears ONLY when the search found nothing - a search explains
     itself, an empty pane does not. The filter entry rides along there, so
     both causes are named. */
  const showSearchEntry = !!q && bookmarks.length === 0 && !selectionMode;
  const grouping = useListGroups({
    notes: bookmarks,
    listPrefs,
    search,
    scope: 'bookmarks',
    view: 'bookmarks',
    selectionMode,
    selectedId: editingNoteId,
    isNoteLocked,
    onContextMenu,
  });
  const bookmarkRowCount = grouping.entries ? grouping.entries.length : bookmarks.length;
  // Saved bookmarks and links found in notes share one scroll budget.
  const list = useItemList([search, activeFolderName, activeTag], bookmarkRowCount + filteredDerived.length, place);
  // The links found in notes wait until every saved bookmark is revealed, or
  // they would sit in the middle of a long list and move down as it grew.
  const shownDerived = filteredDerived.slice(0, Math.max(0, list.reveal.visible - bookmarkRowCount));
  const showFilterEntry =
    !selectionMode &&
    (activeFolderName !== null || activeTag !== null) &&
    // Held back until the revealed slice covers the whole list, so a long
    // filtered list never draws it mid-scroll and then pushes it down again.
    (showSearchEntry || (bookmarks.length > 0 && list.reveal.visible >= bookmarkRowCount));

  /** The per-item pencil/delete pair - ONE builder for list rows and grid
   *  cards. Tooltip side follows the layout: list actions sit at the pane's
   *  end edge where an 'above' bubble clips against the resize strip, so
   *  they open toward the start; grid card actions sit mid-pane and open
   *  top-center. The mini grid hides every bubble via index.css. */
  /* Grid tips are START-aligned, not centred: the action row sits at the card's
     start edge, and a centred tip overhangs the tile by half its width. Where a
     tile skips its off-screen work, paint containment cuts that overhang off
     ("Open the note" read as "pen the note", 2026-08-22); where it does not, the
     overhang lands on the neighbouring tile's content instead. */
  const tipPos = viewMode === 'grid' ? 'above-start' as const : 'start' as const;
  const itemActions = (n: LocalNote) =>
    selectionMode ? undefined : (
      <BookmarkRowActions note={n} onOpen={onOpenBookmark} onTrash={onTrash} onMenu={onRowMenu} tipPos={tipPos} />
    );

  /** The whole selection as note-links, in list order, for a drag. */
  const dragSelection = () => itemDragSelection(bookmarks.filter((n) => selectedIds.has(n.id)), isNoteLocked);

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* ── Title row (SelectionToolbar swaps in, same h-14 border) ── */}
      {selectionMode && selectedIds.size > 0 ? (
        <SelectionToolbar
          mode="normal"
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
          onRestore={() => {}}
          onDeleteForever={() => {}}
          moreItems={selectionMore}
        />
      ) : (
      <div {...MAC_DRAG_PROPS} className="pn-mac-edge-head shrink-0 h-11 md:h-14 px-4 border-b border-divider flex items-center justify-between gap-3">
        <ListNav
          hiddenViews={hiddenViews}
          view="bookmarks"
          onSelectView={onSelectView}
          onOpenDrawer={onOpenDrawer}
          title={t('shell:tagsRail.bookmarks')}
          icon={<PILLAR_GLYPHS.bookmarks size={26} className="text-accent shrink-0" aria-hidden="true" />}
        />
        <NewButton
          onClick={() => quickInputRef.current?.focus()}
          tabIndex={mobileTabIndex}
          label={t('bookmarks.new')}
        />
      </div>
      )}

      <ListFilterChips
        folderName={activeFolderName}
        tag={activeTag}
        onClearFolder={onClearFolder}
        onClearTag={onClearTag}
      />

      {/* ── Search row + sort button - matches the other lists ───── */}
      <div className="shrink-0 px-3 py-2 md:p-3 border-b border-divider relative">
        <div className="flex items-stretch gap-2">
          <ListSearchInput
            inputRef={searchInputRef}
            tabIndex={mobileTabIndex}
            value={search}
            onChange={setSearch}
            placeholder={t('bookmarks.searchPlaceholder')}
          />
          <HoverLabel label={t('shell:tasksList.sortOptions')} position="above-end">
            <button
              ref={sortBtnRef}
              type="button"
              onClick={() => setSortOpen((v) => !v)}
              tabIndex={mobileTabIndex}
              aria-label={t('shell:tasksList.sortOptions')}
              aria-expanded={sortOpen}
              className={`shrink-0 inline-flex items-center justify-center w-10 h-10 rounded-md border transition ${
                sortOpen
                  ? 'bg-accent/10 border-accent text-accent-strong'
                  : 'bg-surface-2 border-divider text-pn-soft hover:border-accent hover:text-accent'
              }`}
            >
              <FunnelSimple />
            </button>
          </HoverLabel>
        </div>
        {sortOpen && (
          <ListPrefsPopover
            store={listPrefsStore}
            onChange={onListPrefsChange}
            onClose={() => setSortOpen(false)}
            anchorRef={sortBtnRef}
            className="absolute end-3 top-full mt-1"
            pillar="bookmarks"
            groupOptions={groupOptionsForView('bookmarks')}
          />
        )}
      </div>

      {/* ── Quick-add bar (Enter opens the form pane with the URL) ── */}
      <div className="shrink-0 p-3 border-b border-divider">
        {/* The Add button appears once there is something to add. Enter
            does the same, but a phone keyboard's action key is easy to miss
            and a pasted link otherwise sits in the field with no visible way
            forward. min-h holds the bar's height when the button comes and
            goes, so nothing below it jumps. */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitQuickAdd();
          }}
          className={`flex items-center gap-2 min-h-10 rounded-md bg-surface-2 border ps-3 py-1 ${draft.trim() ? 'pe-1' : 'pe-3'} focus-within:border-accent ${urlError || dupWarn ? (dupWarn ? 'border-amber-500' : 'border-red-500') : 'border-divider'}`}
        >
          <Plus className="text-pn-muted shrink-0" />
          <input
            ref={quickInputRef}
            tabIndex={mobileTabIndex}
            value={draft}
            onChange={(e) => { setDraft(e.target.value); setUrlError(false); setDupWarn(false); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isImeComposing(e)) {
                e.preventDefault();
                submitQuickAdd();
              }
            }}
            placeholder={t('bookmarks.quickAddPlaceholder')}
            enterKeyHint="next"
            dir="ltr"
            autoComplete="off"
            {...NO_TEXT_ASSIST}
            className="flex-1 min-w-0 bg-transparent text-row focus:outline-none placeholder:text-pn-muted"
          />
          {draft.trim() && (
            <button
              type="button"
              // Keep focus in the field: the add moves it to the new
              // bookmark's title, and a blur first would drop a phone's
              // keyboard only to raise it again.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => submitQuickAdd()}
              className={`shrink-0 inline-flex items-center h-7 rounded ${PRIMARY_BTN_SKIN} px-2.5 text-compact font-semibold whitespace-nowrap transition`}
            >
              {dupWarn ? t('clipper.saveAnyway') : t('common:actions.add')}
            </button>
          )}
        </form>
        {urlError && (
          <div className="text-small font-medium text-danger mt-1 px-1">{t('bookmarks.urlInvalid')}</div>
        )}
        {dupWarn && (
          <div className="flex items-center justify-between gap-2 text-small font-medium text-warning mt-1 px-1">
            <span>{t('bookmarks.duplicateHint')}</span>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => submitQuickAdd(true)}
              className="shrink-0 underline underline-offset-2 hover:text-pn transition-colors"
            >
              {t('clipper.saveAnyway')}
            </button>
          </div>
        )}
      </div>

      {/* Selection count strip - the shared one, so this pillar and Notes
          cannot drift apart again. */}
      {selectionMode && selectedIds.size > 0 && (
        <SelectionCountStrip
          selectedCount={selectedIds.size}
          totalCount={bookmarks.length}
          onSelectAll={onSelectAllVisible}
          onDeselectAll={onDeselectAll}
        />
      )}

      <ItemList list={list} grid={viewMode === 'grid'} pullToSync>
        {empty && !filteredAway ? (
          <li className={viewMode === 'grid' ? 'col-span-full' : ''}>
            <EmptyState
              icon={<BookmarkSimple weight="duotone" aria-hidden="true" />}
              title={t('bookmarks.emptyTitle')}
              actions={
                <>
                  <Button variant="primary" icon={<NEW_GLYPHS.bookmark aria-hidden="true" />} onClick={() => quickInputRef.current?.focus()}>
                    {t('bookmarks.emptyAdd')}
                  </Button>
                  <Button icon={<FileArrowDown aria-hidden="true" />} onClick={onOpenImport}>
                    {t('bookmarks.emptyImport')}
                  </Button>
                </>
              }
            >
              {otherSpaceLine ?? t('bookmarks.emptyNone')}
            </EmptyState>
          </li>
        ) : (
          <>
            {/* Sits where the bookmark rows would be, so any "links from
                notes" section keeps its place underneath. The first-run
                pitch above would tell a user who owns bookmarks to save
                their first one, which is both wrong and alarming. */}
            {filteredAway && (
              <li className={viewMode === 'grid' ? 'col-span-full' : ''}>
                <FilteredEmpty
                  folderName={activeFolderName}
                  tag={activeTag}
                  onClearFolder={onClearFolder}
                  onClearTag={onClearTag}
                />
              </li>
            )}
            {!filteredAway && bookmarks.length === 0 && shownDerived.length === 0 && (
              <li className={viewMode === 'grid' ? 'col-span-full' : ''}>
                <EmptyState compact>{t('bookmarks.noMatches')}</EmptyState>
              </li>
            )}
            {(() => {
              const renderBookmark = (n: LocalNote) => (
              viewMode === 'grid' ? (
              <NoteCard
                windowed={bookmarks.length > 100}
                key={n.id}
                note={n}
                isOpen={editingNoteId === n.id && !selectionMode}
                listPrefs={listPrefs}
                isNoteLocked={isNoteLocked(n)}
                onClick={(e) => onRowClick(e, n.id)}
                onContextMenu={(e) => { setContextTargetId(n.id); onRowContextMenu(n, e); }}
                isContextTarget={contextTargetId === n.id}
                onTouchStart={() => onLongPressStart(n.id)}
                onTouchEnd={onLongPressEnd}
                onTouchMove={onLongPressEnd}
                onTouchCancel={onLongPressEnd}
                selectionMode={selectionMode}
                itemDrag
                dragSelection={dragSelection}
                isMultiSelected={selectedIds.has(n.id)}
                onToggleSelect={(e) => {
                  if (e.shiftKey) onRangeSelect(n.id);
                  else onToggleSelected(n.id);
                }}
                showTypeIcons
                underPinned={grouping.pinnedGroup}
                sortAwareDate
                trailing={itemActions(n)}
              />
              ) : (
              <NoteRow
                windowed={bookmarks.length > 100}
                key={n.id}
                note={n}
                isOpen={editingNoteId === n.id && !selectionMode}
                listPrefs={listPrefs}
                isNoteLocked={isNoteLocked(n)}
                onClick={(e) => onRowClick(e, n.id)}
                onContextMenu={(e) => { setContextTargetId(n.id); onRowContextMenu(n, e); }}
                isContextTarget={contextTargetId === n.id}
                onTouchStart={() => onLongPressStart(n.id)}
                onTouchEnd={onLongPressEnd}
                onTouchMove={onLongPressEnd}
                onTouchCancel={onLongPressEnd}
                selectionMode={selectionMode}
                itemDrag
                dragSelection={dragSelection}
                isMultiSelected={selectedIds.has(n.id)}
                onToggleSelect={(e) => {
                  if (e.shiftKey) onRangeSelect(n.id);
                  else onToggleSelected(n.id);
                }}
                showTypeIcons
                underPinned={grouping.pinnedGroup}
                sortAwareDate
                trailing={itemActions(n)}
              />
              )
              );
              return grouping.entries
                ? grouping.entries.slice(0, list.reveal.visible).map((e) =>
                    e.kind === 'header'
                      ? grouping.header(e, viewMode === 'grid')
                      : e.kind === 'note'
                        ? renderBookmark(e.note)
                        : null,
                  )
                : bookmarks.slice(0, list.reveal.visible).map(renderBookmark);
            })()}
            {showSearchEntry && (
              <ActiveSearchEntry
                search={search}
                onClearSearch={() => setSearch('')}
                variant={viewMode === 'grid' ? 'tile' : 'row'}
              />
            )}
            {showFilterEntry && (
              <ActiveFilterEntry
                folderName={activeFolderName}
                tag={activeTag}
                onClearFolder={onClearFolder}
                onClearTag={onClearTag}
                variant={viewMode === 'grid' ? 'tile' : 'row'}
              />
            )}
            {importPrompt.show && (
              <ImportPromptEntry
                kind="bookmarks"
                variant={viewMode === 'grid' ? 'tile' : 'row'}
                onOpen={onOpenImport}
                onDismiss={importPrompt.dismiss}
              />
            )}
            {shownDerived.length > 0 && (
              <li className={`px-4 pt-4 pb-1 text-meta font-semibold tracking-wider uppercase text-pn-muted ${viewMode === 'grid' ? 'col-span-full' : ''}`}>
                {t('bookmarks.fromNotesHeading')}
              </li>
            )}
            {shownDerived.map((d) => (
              <DerivedLinkItem
                key={d.url + d.noteId}
                link={d}
                grid={viewMode === 'grid'}
                showPreview={listPrefs.showPreview}
                showIcon={listPrefs.showIcon}
                onOpen={onOpen}
                onOpenNote={onOpenNote}
                onSave={onSaveDerived}
                onOpenMenu={onOpenMenu ?? onContextMenu}
                onContextMenu={onContextMenu}
              />
            ))}
          </>
        )}
      </ItemList>
    </div>
  );
}

/**
 * A link found inside a note, drawn as a list item: the site chip, the name
 * (or the domain), the address as its preview, and an always-visible Open
 * button for 1-click launching. Clicking or tapping the row opens a labeled
 * menu (Open, Open the note, Save as bookmark) so accidental taps never launch
 * the browser and phone users never see mystery icons (#981). On desktop,
 * source-note and save-as-bookmark fade in beside Open on hover with tooltips.
 * Spec: docs/internal/plans/list-grid-parity.md (section 5)
 */
function DerivedLinkItem({ link: d, grid, showPreview, showIcon, onOpen, onOpenNote, onSave, onOpenMenu, onContextMenu }: {
  link: DerivedLink;
  grid: boolean;
  showPreview: boolean;
  showIcon: boolean;
  onOpen: (url: string) => void;
  onOpenNote: (noteId: string) => void;
  onSave: (draft: BookmarkDraft) => void;
  onOpenMenu?: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  onContextMenu?: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
}) {
  const { t } = useTranslation('shell');
  const isTouch = useIsTouchDevice();
  const domain = linkDomain(d.url);
  const item: ListItem = {
    glyph: showIcon ? <CardGlyph type="link" domain={domain} /> : null,
    title: d.name || domain,
    preview: showPreview ? { text: d.url, long: false, dir: 'ltr' } : null,
    date: null,
    size: null,
    flags: [],
    chips: null,
    look: null,
  };
  const position = grid ? 'above-start' : 'start';
  const button = 'shrink-0 w-7 h-7 rounded-md border border-divider bg-surface-1 inline-flex items-center justify-center transition hover:border-accent';
  const { Icon: SourceGlyph, color: sourceColor } = typeGlyph(d.noteType);
  const saveDraft = () => onSave({ url: normalizeUrl(d.url) ?? d.url, name: d.name, tags: [], folderId: null });
  const menuItems = (): ContextMenuItem[] => [
    {
      label: t('shell:contacts.open'),
      icon: iconExternal(),
      onSelect: () => onOpen(d.url),
    },
    {
      label: t('bookmarks.openSourceNote'),
      icon: <SourceGlyph size={14} className={sourceColor} aria-hidden="true" />,
      onSelect: () => onOpenNote(d.noteId),
    },
    {
      label: t('bookmarks.saveAsBookmark'),
      icon: <BookmarkSimple size={14} weight="fill" className="text-accent" aria-hidden="true" />,
      onSelect: saveDraft,
    },
  ];
  const openMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (onOpenMenu) onOpenMenu(e, menuItems());
    else onOpen(d.url);
  };
  const openContextMenu = (e: React.MouseEvent) => {
    if (onContextMenu) onContextMenu(e, menuItems());
    else openMenu(e);
  };
  const openBtn = (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onOpen(d.url); }}
      onTouchStart={(e) => e.stopPropagation()}
      aria-label={t('shell:contacts.open')}
      className="shrink-0 w-7 h-7 rounded-md border border-divider bg-surface-1 text-accent inline-flex items-center justify-center transition hover:border-accent hover:bg-surface-2 active:scale-95"
    >
      <ArrowSquareOut aria-hidden="true" />
    </button>
  );
  const trailing = isTouch ? (
    <>
      {openBtn}
      <button
        type="button"
        onClick={openMenu}
        onTouchStart={(e) => e.stopPropagation()}
        aria-label={t('shell:selectionToolbar.more')}
        className="shrink-0 w-7 h-7 rounded-md border border-divider bg-surface-1 text-pn-muted inline-flex items-center justify-center transition active:scale-95"
      >
        <DotsThreeOutlineVertical aria-hidden="true" />
      </button>
    </>
  ) : (
    <>
      <span className="pn-action-hover">
        <HoverLabel label={t('bookmarks.openSourceNote')} position={position}>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onOpenNote(d.noteId); }}
            aria-label={t('bookmarks.openSourceNote')}
            className={button}
          >
            <SourceGlyph className={sourceColor} aria-hidden="true" />
          </button>
        </HoverLabel>
        <HoverLabel label={t('bookmarks.saveAsBookmark')} position={position}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              saveDraft();
            }}
            aria-label={t('bookmarks.saveAsBookmark')}
            className={button}
          >
            {/* Filled accent, the accent blue of a saved bookmark's type mark
                (`.pn-watermark`): the button says what the row will look like once it is
                saved, and an outline glyph at 14px read as one more piece of
                grey chrome. */}
            <BookmarkSimple weight="fill" className="text-accent" aria-hidden="true" />
          </button>
        </HoverLabel>
      </span>
      <HoverLabel label={t('shell:contacts.open')} position={position}>
        {openBtn}
      </HoverLabel>
    </>
  );
  const Layout = grid ? ItemTile : ItemRow;
  return (
    <Layout
      item={item}
      state={{ selectionMode: false, selected: false, open: false, contextTarget: false }}
      rootProps={{ onClick: openMenu, onContextMenu: openContextMenu }}
      trailing={trailing}
    />
  );
}
