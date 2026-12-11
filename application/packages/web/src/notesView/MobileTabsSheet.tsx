import { useEffect, useId, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import type { ListPrefs } from '../listPrefs';
import { PushPin, X, XSquare } from '../icons';
import { ItemList, useItemList } from '../itemList';
import NoteCard from '../NoteCard';
import { deriveDisplayTitle } from '../notesViewUtils';
import { SwipeRowActionsContext } from '../swipeRow';
import { TOUCH_TARGET } from '../touchTarget';
import { Badge, Button, ButtonRow, CloseButton, EmptyState, IconButton } from '../ui';
import { keepTabInside, useWindowFocus } from '../ui/Modal';
import { IS_MAC_TITLEBAR, MAC_DRAG_PROPS } from '../macTitlebar';
import { useEscapeToClose } from '../useEscapeToClose';
import { useSwipeDownDismiss } from '../useSwipeDownDismiss';

/**
 * Phone tab switcher (< 768 px, md): a full-screen tile grid that reuses the
 * app's grid view (`ItemList` + `NoteCard` inside `.pn-list-panel`) so tab
 * cards share mini-tile layout, note colors, type marks, RTL rules and the
 * real `isNoteLocked` PIN gate.
 *
 * Pinned tabs sit first (synced across devices via `pinnedTabs.ts`) and cannot
 * be closed until unpinned. Escape, Android Back (`useEscapeToClose`), the
 * close X, widening to `md+` or closing the last tab dismisses the sheet.
 */
export function MobileTabsSheet({
  open,
  tabs,
  activeId,
  pinnedIds,
  listPrefs,
  isNoteLocked,
  onActivate,
  onCloseTab,
  onCloseAll,
  onTogglePin,
  onNewTab,
  onFindNote,
  onClose,
}: {
  open: boolean;
  tabs: LocalNote[];
  activeId: string | null;
  pinnedIds: Set<string>;
  listPrefs: ListPrefs;
  /** Real PIN-gate predicate from NotesView; locked notes never leak previews or favicons. */
  isNoteLocked: (note: LocalNote) => boolean;
  onActivate: (id: string) => void;
  onCloseTab: (id: string) => void;
  onCloseAll: () => void;
  onTogglePin: (id: string) => void;
  /** Creates a fresh note in its own new tab without replacing the current tab. */
  onNewTab: () => void;
  /** Opens Ninja (QuickSwitcher) in new-tab mode to pick an existing note into a tab. */
  onFindNote: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('shell');
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onTop = useEscapeToClose(onClose, open);
  useWindowFocus(panelRef, open);

  // Always show a compact 2-line preview on tab cards so notes are recognizable
  // at a glance, like mobile browser tiles, while keeping user sort/tag prefs
  // and omitting cover images so tab tiles stay compact and uniform.
  const tabCardPrefs = useMemo<ListPrefs>(
    () => ({ ...listPrefs, showPreview: true, longPreview: false, showCover: false, largeCover: false }),
    [listPrefs],
  );

  // Auto-dismiss when the last tab closes.
  useEffect(() => {
    if (open && tabs.length === 0) onClose();
  }, [open, tabs.length, onClose]);

  const list = useItemList(['mobile-tabs', open], tabs.length);

  useSwipeDownDismiss({
    enabled: open,
    panelRef,
    scrollRef: list.ref,
    isBlocked: () => !onTop(),
    onDismiss: onClose,
  });

  if (!open) return null;

  const hasClosable = tabs.some((n) => !pinnedIds.has(n.id));
  const shownTabs = tabs.slice(0, list.reveal.visible);

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-no-app-menu
      tabIndex={-1}
      onContextMenu={(e) => e.stopPropagation()}
      onKeyDown={(e) => keepTabInside(e, panelRef.current)}
      className="pn-mobile-tabs md:hidden fixed inset-0 z-30 flex flex-col bg-surface-1 pt-[var(--pn-safe-top)] outline-none"
    >
      {!IS_MAC_TITLEBAR && (
        <div data-sheet-handle="" className="shrink-0 flex justify-center pt-1.5 bg-surface-2" aria-hidden="true">
          <span className="h-1 w-9 rounded-full bg-pn/20" />
        </div>
      )}
      <header {...MAC_DRAG_PROPS} data-sheet-handle="" className="pn-mac-full-head shrink-0 flex items-center justify-between gap-2 px-4 py-2 border-b border-divider bg-surface-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2 id={titleId} className="text-title font-semibold text-pn truncate">{t('tabStrip.label')}</h2>
          <Badge><span className="tabular-nums">{tabs.length}</span></Badge>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {hasClosable && (
            <IconButton
              label={t('contextMenu.closeAllTabs')}
              position="below-end"
              onClick={onCloseAll}
              className={TOUCH_TARGET}
            >
              <XSquare aria-hidden="true" />
            </IconButton>
          )}
          <CloseButton onClick={onClose} className={TOUCH_TARGET} />
        </div>
      </header>

      <div className="pn-list-panel flex-1 min-h-0 flex flex-col">
        <SwipeRowActionsContext.Provider value={null}>
          {tabs.length === 0 ? (
            <div className="flex-1 flex items-center justify-center p-6">
              <EmptyState compact flush>{t('tabStrip.empty')}</EmptyState>
            </div>
          ) : (
            <ItemList list={list} grid>
              {shownTabs.map((note) => {
                const locked = isNoteLocked(note);
                const pinned = pinnedIds.has(note.id);
                const title = deriveDisplayTitle(note, locked);
                return (
                  <NoteCard
                    key={note.id}
                    note={note}
                    isOpen={note.id === activeId}
                    listPrefs={tabCardPrefs}
                    isNoteLocked={locked}
                    showTypeIcons
                    showArchived
                    tabIndex={0}
                    ariaLabel={title}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onActivate(note.id);
                        onClose();
                      }
                    }}
                    onClick={() => {
                      onActivate(note.id);
                      onClose();
                    }}
                    trailing={
                      <>
                        {!(note.type === 'template' && !pinned) && (
                          <IconButton
                            label={t(pinned ? 'contextMenu.unpinTab' : 'contextMenu.pinTab')}
                            tone={pinned ? 'accent' : 'quiet'}
                            aria-pressed={pinned}
                            onClick={(e) => {
                              e.stopPropagation();
                              onTogglePin(note.id);
                            }}
                          >
                            <PushPin weight={pinned ? 'fill' : 'regular'} aria-hidden="true" />
                          </IconButton>
                        )}
                        {!pinned && (
                          <span className="ms-auto inline-flex">
                            <IconButton
                              label={t('tabStrip.close', { title })}
                              onClick={(e) => {
                                e.stopPropagation();
                                onCloseTab(note.id);
                              }}
                            >
                              <X aria-hidden="true" />
                            </IconButton>
                          </span>
                        )}
                      </>
                    }
                  />
                );
              })}
            </ItemList>
          )}
        </SwipeRowActionsContext.Provider>
      </div>

      <footer className="shrink-0 px-4 pt-2.5 pb-[max(0.625rem,var(--pn-safe-bottom))] border-t border-divider bg-surface-2">
        <ButtonRow>
          <Button
            action="search"
            onClick={() => {
              onClose();
              onFindNote();
            }}
          >
            {t('tabStrip.findNote')}
          </Button>
          <Button
            action="add"
            onClick={() => {
              onClose();
              onNewTab();
            }}
          >
            {t('tabStrip.newTab')}
          </Button>
        </ButtonRow>
      </footer>
    </div>
  );
}
