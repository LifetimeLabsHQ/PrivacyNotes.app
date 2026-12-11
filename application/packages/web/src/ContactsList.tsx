import { useEffect, useRef, useState } from 'react';
import { MAC_DRAG_PROPS } from './macTitlebar';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState } from './ui';
import { ItemList, useContextTarget, useItemList, type PillarListProps } from './itemList';
import type { LocalNote } from './db';
import { itemDragSelection } from './NoteRow';
import { WindowedNoteRow as NoteRow, WindowedNoteCard as NoteCard } from './WindowedNoteItem';
import { ListNav } from './notesView/ListNav';
import { ListSearchInput } from './ListSearchInput';
import { ListPrefsPopover } from './ListPrefsPopover';
import { useListGroups } from './ListGroupHeader';
import { groupOptionsForView } from './listGroups';
import { ActiveFilterEntry, ActiveSearchEntry, FilteredEmpty, ListFilterChips, SearchCountStrip } from './ListFilterChips';
import { SelectionToolbar } from './SelectionToolbar';
import type { ContextMenuItem } from './ContextMenu';
import { SelectionCountStrip } from './SelectionCountStrip';
import { HoverLabel } from './HoverLabel';
import { ImportPromptEntry, importPromptFor, type ImportOffer } from './ImportPrompt';
import { FunnelSimple, FileArrowDown, PILLAR_GLYPHS, NEW_GLYPHS } from './icons';
import { NewButton } from './NewButton';

/**
 * The Contacts list column. A row click selects, as a vault row does; there is
 * no quick-add bar, because a contact is a form rather than a line. Rows are
 * the shared NoteRow, so the prefs toggles and the sort rule are shared code.
 */
interface ContactsListProps extends PillarListProps {
  /** Active (non-trashed) contact notes, already folder/tag scoped and
   *  searched by the owner (NotesView's displayNotes). */
  contacts: LocalNote[];
  /** The view's lock predicate: a gated contact's row keeps its name and
   *  draws no photo and no number. */
  isNoteLocked: (n: LocalNote) => boolean;
  /** With Spaces on, the empty-list line that says how many of this list's
   *  items are in the other space; undefined when there are none. */
  otherSpaceLine?: string;
  /** The synced import-offer dismissal; see ImportPrompt.tsx. */
  importOffer: ImportOffer;
  activeTag: string | null;
  /** New: create an empty contact and select it into the editor, which
   *  opens in edit mode because the body is empty. */
  onRequestNew: () => void;
  selectedId: string | null;
  onRowContextMenu: (note: LocalNote, e: React.MouseEvent) => void;
  onContextMenu?: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  onOpenImport: () => void;
  onDeselectAll: () => void;
  /** The selection bar's More menu rows (contextMenus buildSelectionMore). */
  selectionMore?: () => ContextMenuItem[];
}

export function ContactsList({
  place = null,
  contacts,
  isNoteLocked,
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
  onRequestNew,
  selectedId,
  onRowContextMenu,
  onContextMenu,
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
}: ContactsListProps) {
  const { t } = useTranslation('shell');
  const [sortOpen, setSortOpen] = useState(false);
  const sortBtnRef = useRef<HTMLButtonElement | null>(null);
  const [contextTargetId, setContextTargetId] = useContextTarget();

  const q = search.trim().toLowerCase();
  /** The whole selection as note-links, in list order, for a drag. */
  const dragSelection = () => itemDragSelection(contacts.filter((n) => selectedIds.has(n.id)), isNoteLocked);

  const empty = contacts.length === 0 && !q;
  const filteredAway =
    contacts.length === 0 && !q && (activeFolderName !== null || activeTag !== null);

  const importPrompt = importPromptFor('contacts', {
    count: contacts.length,
    offer: importOffer,
    suppressed: selectionMode || !!q || activeFolderName !== null || activeTag !== null,
  });

  const showSearchEntry = !!q && contacts.length === 0 && !selectionMode;
  const grouping = useListGroups({
    notes: contacts,
    listPrefs,
    search,
    scope: 'contacts',
    view: 'contacts',
    selectionMode,
    selectedId,
    isNoteLocked,
    onContextMenu,
  });
  const contactRowCount = grouping.entries ? grouping.entries.length : contacts.length;
  const list = useItemList([search, activeFolderName, activeTag], contactRowCount, place);
  // Draw the list down to the open contact, as NotesList does: a contact
  // opened from outside the list (a note-link, Ninja's random item) can sit
  // past the revealed slice, and its row would not exist to scroll to.
  const { ensure } = list.reveal;
  useEffect(() => {
    if (!selectedId) return;
    ensure(
      grouping.entries
        ? grouping.entries.findIndex((e) => e.kind === 'note' && e.note.id === selectedId)
        : contacts.findIndex((n) => n.id === selectedId),
    );
  }, [grouping.entries, contacts, selectedId, ensure]);
  const showFilterEntry =
    !selectionMode &&
    (activeFolderName !== null || activeTag !== null) &&
    // Held back until the revealed slice covers the whole list, so a long
    // filtered list never draws it mid-scroll and then pushes it down again.
    (showSearchEntry || (contacts.length > 0 && list.reveal.visible >= contactRowCount));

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
          view="contacts"
          onSelectView={onSelectView}
          onOpenDrawer={onOpenDrawer}
          title={t('shell:tagsRail.contacts')}
          icon={<PILLAR_GLYPHS.contacts size={26} className="text-accent shrink-0" aria-hidden="true" />}
        />
        <NewButton
          onClick={onRequestNew}
          tabIndex={mobileTabIndex}
          label={t('shell:markdown.new')}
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
            placeholder={t('contacts.searchPlaceholder')}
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
            pillar="contacts"
            groupOptions={groupOptionsForView('contacts')}
          />
        )}
      </div>

      <SearchCountStrip search={search} count={contacts.length} />

      {selectionMode && selectedIds.size > 0 && (
        <SelectionCountStrip
          selectedCount={selectedIds.size}
          totalCount={contacts.length}
          onSelectAll={onSelectAllVisible}
          onDeselectAll={onDeselectAll}
        />
      )}

      <ItemList list={list} grid={viewMode === 'grid'} pullToSync>
        {empty && !filteredAway ? (
          <li className={viewMode === 'grid' ? 'col-span-full' : ''}>
            <EmptyState
              icon={<PILLAR_GLYPHS.contacts weight="duotone" aria-hidden="true" />}
              title={t('contacts.emptyTitle')}
              actions={
                <>
                  <Button variant="primary" icon={<NEW_GLYPHS.contact aria-hidden="true" />} onClick={onRequestNew}>
                    {t('contacts.emptyAdd')}
                  </Button>
                  <Button icon={<FileArrowDown aria-hidden="true" />} onClick={onOpenImport}>
                    {t('contacts.emptyImport')}
                  </Button>
                </>
              }
            >
              {otherSpaceLine ?? t('contacts.emptyNone')}
            </EmptyState>
          </li>
        ) : (
          <>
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
            {!filteredAway && contacts.length === 0 && (
              <li className={viewMode === 'grid' ? 'col-span-full' : ''}>
                <EmptyState compact>{t('contacts.noMatches')}</EmptyState>
              </li>
            )}
            {(() => {
              const renderContact = (n: LocalNote) => (
              viewMode === 'grid' ? (
              <NoteCard
                windowed={contacts.length > 100}
                key={n.id}
                note={n}
                isOpen={selectedId === n.id && !selectionMode}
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
              />
              ) : (
              <NoteRow
                windowed={contacts.length > 100}
                key={n.id}
                note={n}
                isOpen={selectedId === n.id && !selectionMode}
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
              />
              )
              );
              return grouping.entries
                ? grouping.entries.slice(0, list.reveal.visible).map((e) =>
                    e.kind === 'header'
                      ? grouping.header(e, viewMode === 'grid')
                      : e.kind === 'note'
                        ? renderContact(e.note)
                        : null,
                  )
                : contacts.slice(0, list.reveal.visible).map(renderContact);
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
                kind="contacts"
                variant={viewMode === 'grid' ? 'tile' : 'row'}
                onOpen={onOpenImport}
                onDismiss={importPrompt.dismiss}
              />
            )}
          </>
        )}
      </ItemList>
    </div>
  );
}
