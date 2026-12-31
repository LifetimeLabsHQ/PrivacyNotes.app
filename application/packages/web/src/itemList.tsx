/**
 * What every list pane shares: the one grid class, progressive reveal, scroll
 * restore, right-click highlight and click routing belong to the list, not a
 * pane. `pnpm check:house` refuses `pn-notes-grid` anywhere else.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { useProgressiveReveal, type ProgressiveReveal } from './useProgressiveReveal';
import { useMediaQuery } from './useIsMobile';
import { listTop, rememberListTop } from './notesView/listPlace';
import { PullToSyncBar, usePullToSync } from './pullToSync';
import type { ListPrefs, ListPrefsStore } from './listPrefs';
import type { View } from './views';

/**
 * The shared prop core every encrypted pillar list pane extends (NotesList,
 * TasksList, FilesList, BookmarksList, ContactsList), enforced by
 * tools/lint-house-rules.mjs.
 */
export interface PillarListProps {
  /** The view and space this list draws, so a return lands where it was;
   *  null under a search. */
  place?: string | null;
  onSelectView: (next: View) => void;
  /** Passed straight to ListNav; see userSettings.hiddenViews. */
  hiddenViews?: View[] | undefined;
  onOpenDrawer: () => void;
  activeFolderName: string | null;
  onClearFolder: () => void;
  onClearTag: () => void;
  listPrefs: ListPrefs;
  listPrefsStore: ListPrefsStore;
  onListPrefsChange: (next: ListPrefsStore) => void;
  /** Global layout: narrow rows ('list') or full-width tiles ('grid'). */
  viewMode: 'list' | 'grid';
  search: string;
  setSearch: (v: string) => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  mobileTabIndex?: number | undefined;
  selectionMode: boolean;
  selectedIds: Set<string>;
  selectionAllStarred: boolean;
  selectionAllArchived: boolean;
  onRowClick: (e: MouseEvent, id: string) => void;
  onToggleSelected: (id: string) => void;
  onRangeSelect: (id: string) => void;
  onLongPressStart: (id: string) => void;
  onLongPressEnd: () => void;
  onClearSelection: () => void;
  onSelectAllVisible: () => void;
  onBulkFavorite: () => void;
  onBulkArchive?: () => void;
  onBulkTag: () => void;
  onBulkMoveToFolder: () => void;
  foldersUnlocked: boolean;
  onBulkExport: () => void;
  onBulkTrash: () => void;
}

/** The grid of tiles. `pn-notes-grid` scopes the container-query column count
 *  and every mini-tile rule in index.css; `content-start` keeps a short grid
 *  at the top of the pane. */
const GRID_CLASS = 'grid content-start gap-3 p-4 pn-notes-grid';

/** Keep the title and input in place. The other controls can crowd out every row. */
export function useShortList(): boolean {
  return useMediaQuery('(max-height: 500px)');
}

/** Rotation can move quick add into the scroll area while the draft is being edited. */
export function useListDraftRef(ref: RefObject<HTMLInputElement | null>) {
  const caret = useRef<[number, number, 'forward' | 'backward' | 'none'] | null>(null);
  return useCallback((input: HTMLInputElement | null) => {
    const old = ref.current;
    if (old && old === document.activeElement) {
      caret.current = [old.selectionStart ?? 0, old.selectionEnd ?? 0, old.selectionDirection ?? 'none'];
      // If the input unmounts without immediately remounting in the same commit,
      // discard the saved caret so a later mount cannot steal focus.
      queueMicrotask(() => {
        if (!ref.current) caret.current = null;
      });
    }
    ref.current = input;
    if (input && caret.current) {
      input.focus();
      input.setSelectionRange(...caret.current);
      caret.current = null;
    }
  }, [ref]);
}

export function itemGridClass(grid: boolean): string {
  return grid ? GRID_CLASS : '';
}

/**
 * The item a right-click targets, highlighted while its menu is open so the
 * person can see they hit the right one. Any click releases it: the one that
 * picks a menu row and the one that dismisses the menu alike.
 */
export function useContextTarget(): [string | null, (id: string | null) => void] {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    const clear = () => setId(null);
    window.addEventListener('click', clear, true);
    return () => window.removeEventListener('click', clear, true);
  }, [id]);
  return [id, setId];
}

/**
 * The scroll position across a hide and show of the pane. On a phone,
 * `display: none` destroys the `.pn-list-panel` query container, so the
 * browser restores an offset measured against the wrong layout. The offset
 * is set again once the pane is back; reading clientHeight forces the layout.
 */
export function useScrollRestore(resetKey: readonly unknown[]) {
  const ref = useRef<HTMLElement | null>(null);
  const top = useRef(0);
  const hidden = useRef(false);
  useLayoutEffect(() => {
    top.current = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, resetKey);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.clientHeight === 0) {
      hidden.current = true;
      return;
    }
    if (hidden.current) {
      hidden.current = false;
      el.scrollTop = top.current;
    }
  });
  // Skipped on the frame the pane reappears: that scroll event carries the
  // browser's own restore, which is the value being corrected.
  const onScroll = useCallback((el: HTMLElement) => {
    if (!hidden.current) top.current = el.scrollTop;
  }, []);
  return { ref, onScroll };
}

export interface ItemListState {
  ref: React.RefObject<HTMLElement | null>;
  reveal: ProgressiveReveal;
  onScroll: (el: HTMLElement) => void;
}

/**
 * The reveal and the scroll restore of one list, reset together when it
 * becomes a different list (`resetKey`: a new view, search or filter, never
 * an edit). `total` is what the reveal counts.
 */
export function useItemList(
  resetKey: readonly unknown[], total: number, place: string | null = null, tailHeights?: Float64Array,
): ItemListState {
  // `place` names the view and space the pane draws, null under a search. A
  // list that was open earlier this session comes back at its offset, with
  // its rows drawn down to it first.
  const key = place === null ? null : `${place}|${JSON.stringify(resetKey)}`;
  const reveal = useProgressiveReveal(() => key === null ? undefined : listTop(key)?.revealed, tailHeights);
  const scroll = useScrollRestore(resetKey);
  const keyRef = useRef(key);
  keyRef.current = key;
  const back = useRef<{ top: number; revealed: number; tries: number } | null>(null);
  useLayoutEffect(() => {
    const saved = key === null ? null : listTop(key);
    reveal.reset(saved?.revealed);
    back.current = saved && { ...saved, tries: 0 };
    // A list with no saved place starts at the top, not at the offset of the
    // list it left.
    if (!saved && scroll.ref.current) scroll.ref.current.scrollTop = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...resetKey, key]);
  // The rows of the new list, and the cards above them, can grow for a few
  // frames after the key: the offset is set again each frame until it holds,
  // and a scroll by the person ends the wait.
  useLayoutEffect(() => {
    const want = back.current;
    const el = scroll.ref.current;
    if (!want || !el || el.clientHeight === 0) return;
    if (reveal.visible < Math.min(want.revealed, total)) return;
    back.current = null;
    let frame = 0;
    const stop = () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('wheel', stop);
      el.removeEventListener('touchstart', stop);
    };
    const place = () => {
      el.scrollTop = want.top;
      if (Math.abs(el.scrollTop - want.top) > 2 && ++want.tries < 10) frame = requestAnimationFrame(place);
      else stop();
    };
    el.addEventListener('wheel', stop, { passive: true });
    el.addEventListener('touchstart', stop, { passive: true });
    place();
  });
  const totalRef = useRef(total);
  totalRef.current = total;
  const visibleRef = useRef(reveal.visible);
  visibleRef.current = reveal.visible;
  const fillViewport = useCallback(() => {
    const el = scroll.ref.current;
    // A wide compact grid can fit a whole slice without a scrollbar.
    if (el && el.clientHeight > 0 && el.scrollHeight <= el.clientHeight) reveal.onScroll(el, total);
  }, [scroll.ref, reveal.onScroll, total]);
  useLayoutEffect(fillViewport);
  useEffect(() => {
    const el = scroll.ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fillViewport);
    observer.observe(el);
    return () => observer.disconnect();
  }, [scroll.ref, fillViewport]);
  const onScroll = useCallback(
    (el: HTMLElement) => {
      scroll.onScroll(el);
      reveal.onScroll(el, totalRef.current);
      if (keyRef.current !== null && el.clientHeight > 0) {
        rememberListTop(keyRef.current, el.scrollTop, visibleRef.current);
      }
    },
    [scroll, reveal],
  );
  return { ref: scroll.ref, reveal, onScroll };
}

/**
 * The list element: a `ul` of `li` items, or a `div` for the Files pane,
 * whose items are buttons. It scrolls, and in grid mode it is the grid.
 */
export function ItemList({ list, grid, tools, pullToSync = false, as: Root = 'ul', className = '', style, onMouseDown, onContextMenu, children }: {
  list: ItemListState;
  grid: boolean;
  tools?: ReactNode;
  /** Enable pull-down-to-sync on touch devices above this list. */
  pullToSync?: boolean;
  as?: 'ul' | 'div';
  className?: string;
  /** A pane that lays out its own grid (Home) sets it here. */
  style?: React.CSSProperties;
  onMouseDown?: (e: React.MouseEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  children: ReactNode;
}) {
  const pull = usePullToSync(list.ref, pullToSync);
  const ToolWrap = Root === 'ul' ? 'li' : 'div';
  const root = (
    <Root
      ref={list.ref as React.RefObject<HTMLUListElement & HTMLDivElement>}
      onScroll={(e) => list.onScroll(e.currentTarget)}
      onMouseDown={onMouseDown}
      onContextMenu={onContextMenu}
      style={style}
      className={`flex-1 overflow-y-auto ${pullToSync ? 'overscroll-y-contain ' : ''}list-none m-0 ${grid ? GRID_CLASS : 'p-0'} ${className}`.trim()}
    >
      {tools && (
        <ToolWrap role="presentation" className={grid ? 'col-span-full min-w-0 -mx-4 -mt-4 empty:hidden' : 'empty:hidden'}>
          {tools}
        </ToolWrap>
      )}
      {children}
      {list.reveal.reserved > 0 && <ToolWrap aria-hidden="true" style={{ height: list.reveal.reserved }} />}
    </Root>
  );
  if (!pullToSync) return root;
  return (
    <>
      <PullToSyncBar {...pull} />
      {root}
    </>
  );
}

/** Shift-click is the range-select gesture, so the browser must not also drag a
 *  text selection across the rows. MOUSEDOWN is the only place to stop it: the
 *  selection is painted as that event's default action, before the click handler's
 *  `preventDefault()` runs. Attach to a list's scroll container; it fires only
 *  while shift is held. */
export function suppressShiftTextSelection(e: React.MouseEvent) {
  if (e.shiftKey && !(e.target instanceof HTMLInputElement)) e.preventDefault();
}

/**
 * Where a click on an item goes. Shift selects a range (from the last picked
 * item, or from the open item when not yet selecting), Cmd or Ctrl toggles one
 * item and enters selection mode, a plain click toggles while a selection is
 * live, and otherwise it opens the item.
 */
export function routeItemClick(
  e: React.MouseEvent,
  selecting: boolean,
  to: { range: () => void; toggle: () => void; open: () => void },
): void {
  if (e.shiftKey) {
    e.preventDefault();
    to.range();
    return;
  }
  if (e.metaKey || e.ctrlKey || selecting) {
    e.preventDefault();
    to.toggle();
    return;
  }
  to.open();
}
