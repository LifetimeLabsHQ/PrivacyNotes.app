import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import NoteRow, { noteRootProps, type NoteRowProps } from './NoteRow';
import NoteCard from './NoteCard';
import type { LocalNote } from './db';
import type { ListPrefs } from './listPrefs';
import type { ListEntry } from './ListGroupHeader';
import { deriveExcerpt } from './notesViewUtils';
import { windowItemSizes } from './notesView/listPlace';
import { isStandaloneType } from './tasks/standaloneType';

type WindowObserver = {
  observer: IntersectionObserver;
  watchers: Map<Element, (entry: IntersectionObserverEntry) => void>;
  capture: () => void;
};
const windows = new WeakMap<Element, WindowObserver>();

function scrollRoot(el: Element): HTMLElement {
  return (el.closest('.overflow-y-auto') ?? el.parentElement!) as HTMLElement;
}

// A density change can replace every observer in one commit. Keep the
// position on the pane and verify the item id even if its element changes.
const anchors = new WeakMap<HTMLElement, { index: number; id: string | null; top: number; scrollTop: number; end: boolean }>();
function captureAnchor(root: HTMLElement) {
  const items = root.children;
  const edge = root.getBoundingClientRect().top;
  let lo = 0, hi = items.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const item = items[mid]!;
    if (item.getBoundingClientRect().bottom > edge) { found = mid; hi = mid - 1; } else lo = mid + 1;
  }
  if (found < 0) return;
  const el = items[found]!;
  anchors.set(root, {
    index: found, id: el.getAttribute('data-item-id'), top: el.getBoundingClientRect().top - edge,
    scrollTop: root.scrollTop, end: root.scrollTop > 0 && root.scrollHeight - root.clientHeight - root.scrollTop <= 1,
  });
}

// Browser anchoring can undo upward scrolling in WebKit as rows swap.
function holdAnchor(el: Element) {
  const root = scrollRoot(el);
  const anchor = anchors.get(root);
  if (!anchor) return;
  anchors.delete(root);
  const item = root.children[anchor.index];
  if (!item || item.getAttribute('data-item-id') !== anchor.id) return;
  const end = root.scrollHeight - root.clientHeight;
  // A shorter layout can clamp the old offset to the new end before this effect.
  if (root.scrollTop !== anchor.scrollTop && !(anchor.scrollTop > end && root.scrollTop === end)) return;
  const drift = anchor.end ? end - root.scrollTop
    : item.getBoundingClientRect().top - root.getBoundingClientRect().top - anchor.top;
  if (drift) root.scrollTop += drift;
}

function watch(el: Element, update: (entry: IntersectionObserverEntry) => void) {
  const root = scrollRoot(el);
  let window = windows.get(root);
  if (!window) {
    const watchers: WindowObserver['watchers'] = new Map();
    const capture = () => captureAnchor(root);
    root.addEventListener('scroll', capture);
    const observer = new IntersectionObserver((entries) => {
      capture();
      for (const entry of entries) watchers.get(entry.target)?.(entry);
    }, { root, rootMargin: '800px' });
    windows.set(root, window = { observer, watchers, capture });
    root.style.overflowAnchor = 'none';
  }
  const { observer, watchers, capture } = window;
  watchers.set(el, update);
  observer.observe(el);
  return () => {
    watchers.delete(el);
    observer.unobserve(el);
    if (!watchers.size) {
      observer.disconnect();
      root.removeEventListener('scroll', capture);
      windows.delete(root);
      root.style.overflowAnchor = '';
    }
  };
}

function previewLines(note: LocalNote, prefs: ListPrefs, locked: boolean): number {
  if (!prefs.showPreview || locked) return 0;
  if (note.type === 'contact' || (note.type === 'link' && prefs.longPreview)) {
    const length = deriveExcerpt(note).trim().length;
    if (!length && note.type === 'contact') return 0;
    // A phone number or URL rarely fills three lines. The default pane
    // fits about 36 compact characters per line, with a four-line clamp.
    return prefs.longPreview ? Math.min(4, Math.ceil(length / 36) || 1) : 1;
  }
  if (isStandaloneType(note.type) && !deriveExcerpt(note).trim()) return 0;
  return prefs.longPreview ? 3 : 1;
}

// Blink and WebKit lay out the 14.5px body line in 1/64px units. Even
// rounding to 21px changes the thumb position as a long list is measured.
const TITLE_LINE = Math.floor(14.5 * 1.45 * 64) / 64;

function rowHeight(note: LocalNote, prefs: ListPrefs, locked: boolean, actionHeight = 0, showTotp = false) {
  const title = 17 + Math.max(actionHeight, prefs.showDate || prefs.showTime ? 24 : TITLE_LINE);
  const lines = previewLines(note, prefs, locked);
  const preview = lines ? 2 + lines * 20.25 : 0;
  const totp = showTotp && !locked && note.type === 'login' ? 28 : 0;
  const chips = prefs.showTags && (note.folderId || note.tags?.length) ? 26 : 0;
  return title + preview + totp + chips;
}

// Tags can be concentrated below the first slice. Count each row once so
// revealing another batch only needs a lookup, even on a jump to the end.
export function remainingRowHeights(
  rows: readonly (LocalNote | ListEntry)[],
  prefs: ListPrefs,
  locked: (note: LocalNote) => boolean,
  actionHeight?: number,
  showTotp = false,
): Float64Array {
  const tailHeights = new Float64Array(rows.length);
  let height = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if ('kind' in row && row.kind !== 'note') {
      height += row.kind === 'gap' ? 24 : i === 0 ? 31 : 46;
    } else {
      const note = 'kind' in row ? row.note : row;
      height += rowHeight(note, prefs, locked(note), actionHeight, showTotp);
    }
    tailHeights[i] = height;
  }
  return tailHeights;
}

/** Keep the row's space and keyboard destination while its contents unmount.
 * Grid placement remains CSS-owned, including mixed-width calendar cards.
 */
function WindowedNoteItem({ grid, actionHeight, ...props }: WindowedProps & { grid: boolean }) {
  const estimate = grid ? 180 : rowHeight(props.note, props.listPrefs, props.isNoteLocked, actionHeight, props.showTotp);
  const key = `${grid}:${estimate}:${JSON.stringify(props.listPrefs)}:${props.isNoteLocked}:${!!props.selectionMode}:${!!props.showTotp}`;
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  const root = useRef<HTMLElement | null>(null);
  const focused = useRef(false);
  const dragging = useRef(false);
  const mounted = near || !!props.isContextTarget;
  const size = windowItemSizes(props.note.id).get(key);
  const remember = useCallback(() => {
    const el = root.current;
    if (!el || !mounted) return;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0 || rect.width <= 0) return;
    windowItemSizes(props.note.id).set(key, { width: rect.width, height: rect.height });
  }, [props.note.id, key, mounted]);
  const attach = useCallback((el: HTMLElement | null) => { root.current = el; }, []);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    holdAnchor(el);
    if (mounted) {
      remember();
      if (focused.current) { focused.current = false; el.tabIndex = -1; el.focus({ preventScroll: true }); }
    }
    if (typeof IntersectionObserver === 'undefined') return;
    const dragStart = () => { dragging.current = true; };
    const dragEnd = () => { dragging.current = false; };
    el.addEventListener('dragstart', dragStart);
    el.addEventListener('dragend', dragEnd);
    const unwatch = watch(el, (entry) => {
      if (!entry.isIntersecting && (dragging.current || el.contains(document.activeElement))) return;
      remember();
      setNear(entry.isIntersecting);
    });
    return () => {
      unwatch();
      el.removeEventListener('dragstart', dragStart);
      el.removeEventListener('dragend', dragEnd);
    };
  }, [mounted, remember]);
  if (mounted) {
    const Item = grid ? NoteCard : NoteRow;
    return <Item {...props} rootRef={attach} />;
  }
  return (
    <li
      {...noteRootProps(props)}
      ref={attach}
      data-item-id={props.note.id}
      data-window-placeholder=""
      aria-label={props.note.title || undefined}
      style={{ height: size?.height ?? estimate, listStyle: 'none' }}
      onFocus={() => {
        focused.current = true;
        flushSync(() => setNear(true));
      }}
    />
  );
}

type WindowedProps = NoteRowProps & { windowed?: boolean; actionHeight?: number };
export const WindowedNoteRow = memo(({ windowed = true, ...props }: WindowedProps) => windowed
  ? <WindowedNoteItem {...props} grid={false} /> : <NoteRow {...props} />);
export const WindowedNoteCard = memo(({ windowed = true, ...props }: WindowedProps) => windowed
  ? <WindowedNoteItem {...props} grid /> : <NoteCard {...props} />);
