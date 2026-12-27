import { EditorSelection, type Extension, type Text } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { keptCol, sameColumn, vimStateEffect, vimStateField, vimTransactionAnnotation, type VimViewportHooks } from './engine/index';
import { getOptionValue } from './options';
import { outside } from './syncTransaction';
import {
  centerTopLine,
  clearHeight,
  clearRows,
  clearTop,
  farJump,
  hmlLine,
  keepCaretInside,
  lineAtY,
  pageRows,
  scrollForCaret,
  scrolloffMargins,
  scrollTopFor,
  topLineFor,
  visibleLineRange,
  type Centre,
  type LineRange,
  type Viewport,
} from './viewportMath';
import type { VimHost } from './vimTypes';

/** Each Vim EditorView's host pane callbacks. */
export const vimHosts = new WeakMap<EditorView, VimHost>();

/** Each Vim EditorView's debounced/batched onChange flusher. */
export const vimSends = new WeakMap<EditorView, () => void>();

/** All created Vim EditorViews not yet destroyed (includes detached views so wipeAll never misses them). */
export const mountedVimViews = new Set<EditorView>();

type Coords = { left: number; top: number; bottom: number };

function scroller(view: EditorView): { el: HTMLElement; inset: number } {
  const host = vimHosts.get(view);
  const pane = host?.pane();
  return pane ? { el: pane, inset: host!.topInset() } : { el: view.scrollDOM, inset: 0 };
}

function barInset(view: EditorView, el: HTMLElement, paneTop: number): number {
  const panel = el === view.scrollDOM ? null : view.dom.querySelector<HTMLElement>(':scope > .cm-panels-bottom');
  if (!panel) return 0;
  const bar = panel.getBoundingClientRect();
  const gap = parseFloat(getComputedStyle(el).paddingBottom) || 0;
  return Math.max(0, Math.min(paneTop + el.clientHeight - bar.top, bar.height + gap));
}

function measure(view: EditorView): { el: HTMLElement; v: Viewport } {
  const { el, inset } = scroller(view);
  const paneTop = el === document.scrollingElement ? 0 : el.getBoundingClientRect().top + el.clientTop;
  return {
    el,
    v: {
      paneHeight: el.clientHeight,
      scrollTop: el.scrollTop,
      contentOffset: view.documentTop - paneTop + el.scrollTop,
      inset,
      bottomInset: barInset(view, el, paneTop),
      lineHeight: view.defaultLineHeight,
    },
  };
}

/**
 * Flush pending CM6 layout measurement before synchronous scrolloff math.
 * Calls CM6's optional internal `measure()` when present so `lineBlockAt`
 * reflects layout changes without waiting for the next animation frame.
 */
function settle(view: EditorView): void {
  (view as unknown as { measure?: () => void }).measure?.();
}

const lineBlock = (view: EditorView, line0: number) => view.lineBlockAt(view.state.doc.line(line0 + 1).from);
const visibleLines = (view: EditorView, v: Viewport) => visibleLineRange(v, (line0) => lineBlock(view, line0), view.state.doc.lines);
const rowsOf = (view: EditorView, v: Viewport) => (line0: number) => Math.max(1, Math.round(lineBlock(view, line0).height / v.lineHeight));
const keepInside = (view: EditorView, v: Viewport, line0: number, range: LineRange = visibleLines(view, v)) =>
  keepCaretInside(line0, range, so(), view.state.doc.lines - 1, clearRows(v), rowsOf(view, v));

/** The line at text y. `lineBlockAtHeight` only guesses one in text not drawn
 *  yet, and not the one `lineBlockAt` puts there. Binary search. */
const lineAt = (view: EditorView, y: number) => lineAtY(y, (line0) => lineBlock(view, line0), view.state.doc.lines);
const blockAt = (view: EditorView, y: number) => lineBlock(view, lineAt(view, y));
const so = () => getOptionValue('scrolloff');

/**
 * Text y `to`, moved to a line's edge: vim scrolls by rows but never leaves a
 * wrapped line cut at the top. It goes on to that line's far edge, or back
 * when the scroll already passed another line. Heights and the pane's place
 * are rounded, so an edge less than half a row away is the one meant.
 */
function snap(view: EditorView, v: Viewport, from: number, to: number): number {
  const b = blockAt(view, to);
  const half = v.lineHeight / 2;
  if (to < b.top || to > b.bottom) return to;
  if (to - b.top < half) return b.top;
  if (b.bottom - to < half) return b.bottom;
  if (to > from) return b.top > from + half ? b.top : b.bottom;
  return b.bottom < from - half ? b.bottom : b.top;
}

function drawnRow(view: EditorView, at: number): Coords | null {
  const drawn = view.coordsAtPos(at);
  return drawn && drawn.bottom > drawn.top
    ? { left: drawn.left, top: drawn.top - view.documentTop, bottom: drawn.bottom - view.documentTop }
    : null;
}

/**
 * Scrolls the pane to where `to` says, asked again after each move: lines drawn
 * for the first time take their real heights then, which shifts the text (and
 * CodeMirror scrolls to make up for its own estimate). Null leaves it there.
 */
function scrollPane(view: EditorView, to: (v: Viewport) => number | null): Viewport {
  for (let i = 0; i < 4; i++) {
    const { el, v } = measure(view);
    const next = to(v);
    if (next !== null) el.scrollTop = next;
    if (next === null || el.scrollTop === v.scrollTop) break;
    settle(view);
  }
  return measure(view).v;
}

/** Scrolls until text y stands at the clear top, held to the line at it. */
function scrollToText(view: EditorView, y: number): Viewport {
  const { from, top } = blockAt(view, y);
  return scrollPane(view, (v) => scrollTopFor(v, view.lineBlockAt(from).top + y - top));
}

/**
 * The text y `by` px from the clear top, once the lines on the way have been
 * drawn: before that their heights are estimates. A far count goes by those.
 */
function drawnTo(view: EditorView, by: number): number {
  const { v } = measure(view);
  const start = lineAt(view, clearTop(v) + v.lineHeight / 2);
  const into = clearTop(v) - lineBlock(view, start).top;
  const far = Math.abs(by);
  const page = clearHeight(v);
  for (let done = page; done < far + page && far > page && far <= 40 * page; done += page) {
    const { el, v: now } = measure(view);
    el.scrollTop = scrollTopFor(now, lineBlock(view, start).top + into + Math.sign(by) * Math.min(done, far));
    if (el.scrollTop === now.scrollTop) break;
    settle(view);
  }
  return lineBlock(view, start).top + into + by;
}

/** The least scroll that shows all of `line0`; one taller than the pane is left as it is. */
function bringIn(view: EditorView, line0: number): Viewport {
  return scrollPane(view, (v) => {
    const block = lineBlock(view, line0);
    return block.height <= clearHeight(v) ? scrollForCaret(v, block.top, block.bottom, 0) : null;
  });
}

/** `at`, or in a line taller than the pane the nearest row in sight when its own is not. */
function rowInSight(view: EditorView, v: Viewport, at: number): number {
  const row = view.lineBlockAt(at).height > clearHeight(v) ? drawnRow(view, at) : null;
  if (!row) return at;
  const mid = (row.top + row.bottom) / 2;
  const top = clearTop(v);
  const bottom = top + clearHeight(v);
  if (mid > top && mid < bottom) return at;
  const y = mid <= top ? top + v.lineHeight / 2 : bottom - v.lineHeight / 2;
  const line = view.state.doc.lineAt(at);
  const found = view.posAtCoords({ x: view.contentDOM.getBoundingClientRect().left + 1, y: y + view.documentTop }, false);
  return Math.max(line.from, Math.min(Math.max(line.from, line.to - 1), found));
}

/** Puts the caret on `line0` after a scroll, in the column wanted at `from` or on its first non-blank, and keeps it in sight. */
function land(view: EditorView, line0: number, from?: number): number {
  const v = bringIn(view, line0);
  if (keptCol(view.state) !== null) from ??= view.state.selection.main.head;
  const to = from === undefined ? { head: firstNonBlankOffset(view, line0), desiredCol: null } : sameColumn(view.state, from, line0 + 1, !!view.state.field(vimStateField).visual);
  const head = rowInSight(view, v, to.head);
  view.dispatch({
    selection: EditorSelection.cursor(head),
    annotations: [vimTransactionAnnotation.of('viewport')],
    effects: vimStateEffect.of({ desiredCol: to.desiredCol }),
  });
  return head;
}

/** Puts the caret's line at the top, middle or bottom of the pane, as `zt`, `zz` and `zb` or a
 *  far jump (`how`) do. In a line taller than the pane, its caret's row. */
function putCaretLine(view: EditorView, where: 'top' | 'center' | 'bottom', how: Centre = { atEnd: true }, head = view.state.selection.main.head): void {
  const { doc } = view.state;
  const line = doc.lineAt(head).number - 1;
  const start = clearTop(measure(view).v);
  scrollPane(view, (v) => {
    const height = v.paneHeight > 0 ? clearHeight(v) : 400;
    const rows = Math.max(1, Math.floor(height / v.lineHeight));
    const block = view.lineBlockAt(head);
    const tall = block.height > height;
    const row = tall ? (drawnRow(view, head) ?? { top: block.top, bottom: block.top + v.lineHeight }) : block;
    const free = Math.max(0, rows - Math.round((row.bottom - row.top) / v.lineHeight));
    let to: number;
    if (where === 'bottom') {
      to = row.bottom + Math.min(so(), Math.ceil(free / 2)) * v.lineHeight - height;
      to = Math.min(to, Math.max(start, view.lineBlockAt(doc.length).bottom - height));
    } else if (tall) {
      to = row.top - Math.min(where === 'center' ? free : so(), Math.floor(free / 2)) * v.lineHeight;
    } else {
      to = lineBlock(view, where === 'center'
        ? centerTopLine(line, doc.lines, rows, how, rowsOf(view, v))
        : topLineFor(line, doc.lines, rows, so(), rowsOf(view, v))).top;
    }
    if (tall) to = Math.max(block.top, to);
    // Space above the text (the title) stays as it is, but no more comes in.
    return scrollTopFor(v, to <= 0 && start < 0 ? Math.max(start, to < 0 ? to : start) : Math.max(to, 0));
  });
}

function firstNonBlankOffset(view: EditorView, line0: number): number {
  const line = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, line0 + 1)));
  const ch = line.text.search(/\S/);
  return line.from + (ch < 0 ? Math.max(0, line.length - 1) : ch);
}

/** Per-view remembered `'scroll'` amount set by a count on `<C-d>`/`<C-u>`. */
const scrollAmount = new WeakMap<EditorView, { lines: number; height: number }>();

/**
 * Native VimEngine viewport hooks operating on PrivacyNotes' scrolling note pane
 * (spec 6.5, "Viewport motions"): `H`/`M`/`L`, `<C-d>`/`<C-u>`, `<C-f>`/`<C-b>`,
 * `<C-e>`/`<C-y>`, and `zt`/`zz`/`zb`/`z<CR>`/`z.`/`z-`.
 */
export function createViewportHooks(): VimViewportHooks {
  return {
    windowLine(view, which, count, forOperator) {
      showCaret(view);
      settle(view);
      const { v } = measure(view);
      if (v.paneHeight <= 0 || v.lineHeight <= 0) return null;
      return hmlLine(which, visibleLines(view, v), forOperator ? 0 : so(), count, view.state.doc.lines - 1, clearRows(v), rowsOf(view, v));
    },

    scrollPage(view, cmd, count, forOperator) {
      if (forOperator) return view.state.selection.main.head;
      showCaret(view);
      placed.add(view);
      settle(view);
      const { v } = measure(view);
      if (v.paneHeight <= 0 || v.lineHeight <= 0) return null;
      const last = view.state.doc.lines - 1;
      const forward = cmd === '<C-f>' || cmd === '<C-d>';
      const top = clearTop(v);
      const height = clearRows(v);

      if (cmd === '<C-f>' || cmd === '<C-b>') {
        const shown = visibleLines(view, v);
        const step = pageRows(forward, shown, last + 1, height, rowsOf(view, v)) * v.lineHeight * (count || 1);
        const to = drawnTo(view, forward ? step : -step);
        const from = to - (forward ? step : -step);
        let target = lineAt(view, snap(view, v, from, to) + v.lineHeight / 2);
        if (forward) target = shown.last >= last ? last : Math.max(target, shown.first + 1);
        const goal = lineBlock(view, target).top;
        const now = (forward ? goal > from : goal < from) ? scrollToText(view, goal) : scrollToText(view, from);
        if (!forward && now.scrollTop === v.scrollTop) return view.state.selection.main.head;
        const range = visibleLines(view, now);
        const line = forward ? keepInside(view, now, target, { first: target, last: Math.min(last, target + height - 1) }) : range.last;
        return land(view, keepInside(view, now, Math.min(range.last, line), range));
      }

      // <C-d> / <C-u>
      const high = clearHeight(v);
      if (count) scrollAmount.set(view, { lines: Math.min(count, height), height: high });
      const set = scrollAmount.get(view);
      const rows = set?.height === high ? set.lines : Math.max(1, Math.floor(height / 2));
      const by = rows * v.lineHeight * (forward ? 1 : -1);
      // The view stops at the text's end; the caret still moves all the rows.
      const end = view.lineBlockAt(view.state.doc.length).bottom - high;
      const to = forward ? Math.min(top + by, Math.max(top, end)) : top + by;
      const snapped = to === top ? to : snap(view, v, top, to);
      const from = drawnRow(view, view.state.selection.main.head) ?? view.lineBlockAt(view.state.selection.main.head);
      const line = lineAt(view, from.top + by + snapped - to + v.lineHeight / 2);
      const now = scrollToText(view, Math.max(snapped, Math.min(top, 0)));
      return land(view, keepInside(view, now, line));
    },

    scrollLine(view, dir, count) {
      showCaret(view);
      placed.add(view);
      settle(view);
      const { v } = measure(view);
      if (v.paneHeight <= 0 || v.lineHeight <= 0) return null;
      const by = (dir > 0 ? 1 : -1) * Math.max(1, count) * v.lineHeight;
      let y = drawnTo(view, by) - by;
      const end = view.lineBlockAt(view.state.doc.length).bottom;
      for (let i = 0; i < Math.max(1, count) && (dir > 0 ? y < end : y > 0 || i === 0); i++) {
        y = snap(view, v, y, y + (dir > 0 ? v.lineHeight : -v.lineHeight));
      }
      const now = scrollToText(view, Math.max(y, Math.min(clearTop(v), 0)));
      const { head } = view.state.selection.main;
      const line = view.state.doc.lineAt(head);
      const to = keepInside(view, now, line.number - 1);
      if (to !== line.number - 1 || rowInSight(view, now, head) !== head) return land(view, to, head);
      bringIn(view, to);
      return head;
    },

    scrollZ(view, sub, count) {
      unfollowed.delete(view);
      placed.add(view);
      settle(view);
      const doc = view.state.doc;
      let head = view.state.selection.main.head;
      const curLineObj = doc.lineAt(head);
      const targetLine1 = count ? Math.max(1, Math.min(doc.lines, count)) : curLineObj.number;
      const moveFirstNonBlank = sub === '<CR>' || sub === '.' || sub === '-';
      if (moveFirstNonBlank) {
        head = firstNonBlankOffset(view, targetLine1 - 1);
        view.dispatch({ selection: EditorSelection.cursor(head), annotations: [vimTransactionAnnotation.of('viewport')] });
      } else if (count) {
        const targetObj = doc.line(targetLine1);
        head = targetObj.from + Math.min(head - curLineObj.from, Math.max(0, targetObj.length - 1));
        view.dispatch({ selection: EditorSelection.cursor(head), annotations: [vimTransactionAnnotation.of('viewport')] });
      }

      const { el, v } = measure(view);
      if (v.lineHeight <= 0 || (el !== view.scrollDOM && v.paneHeight <= 0)) return null;
      putCaretLine(view, sub === 't' || sub === '<CR>' ? 'top' : sub === 'z' || sub === '.' ? 'center' : 'bottom');
      cameFrom.delete(view);
      return head;
    },
  };
}

/**
 * Scroll-margins extension so CodeMirror's `scrollIntoView` keeps sticky bars,
 * the mode bar, and `scrolloff` lines clear.
 */
export function viewportShim(): Extension {
  return [followSize, EditorView.scrollMargins.of((view) => {
    const { v } = measure(view);
    const margin = scrolloffMargins(v, so());
    const caret = view.lineBlockAt(view.state.selection.main.head);
    const end = view.lineBlockAt(view.state.doc.length).bottom;
    return {
      top: v.inset + Math.min(margin.top, caret.top),
      bottom: v.bottomInset + Math.min(margin.bottom, end - caret.bottom),
    };
  })];
}

/**
 * When the pane or its text takes another size, keeps a caret that was in
 * sight there and forgets the count of `<C-d>`, as vim does for its window.
 */
const followSize = ViewPlugin.fromClass(class {
  private pane: HTMLElement | null = null;
  private size = '';
  private seen = false; // when last looked, unless a command has shown it since (`shown`)
  private readonly resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.follow());
  private readonly look = {
    read: (): void => {
      const { size, seen } = this.now();
      if (size === this.size) {
        this.seen = seen;
        shown.delete(this.view);
      }
      // Not within CodeMirror's own measuring, but still before the next paint.
      else queueMicrotask(() => this.follow());
    },
  };
  private readonly ask = (): void => this.view.requestMeasure(this.look);

  constructor(private readonly view: EditorView) {
    this.ask();
  }

  update(u: ViewUpdate): void {
    if (u.selectionSet || u.docChanged || u.geometryChanged) this.ask();
  }

  destroy(): void {
    this.resized?.disconnect();
    this.pane?.removeEventListener('scroll', this.ask);
    this.pane = null;
  }

  private now(): { size: string; seen: boolean } {
    const { el, v } = measure(this.view);
    if (el !== this.pane) {
      this.destroy();
      this.pane = el;
      el.addEventListener('scroll', this.ask, { passive: true });
      this.resized?.observe(el);
    }
    // A hidden pane has no size of its own.
    if (v.paneHeight <= 0) return { size: this.size, seen: this.seen };
    return { size: `${v.paneHeight} ${this.view.contentDOM.clientWidth} ${v.lineHeight}`, seen: caretInSight(this.view, v) };
  }

  private follow(): void {
    if (!this.pane || !this.view.dom.isConnected) return;
    settle(this.view);
    const { size, seen } = this.now();
    if (size === this.size) return;
    const first = this.size === '';
    this.size = size;
    if (first || !(this.seen || shown.has(this.view))) this.seen = seen;
    else if (!caretInSight(this.view, measure(this.view).v, true)) showCaret(this.view, true);
    scrollAmount.delete(this.view);
  }
});

/** Whether the caret's row is in sight, its middle or all of it. */
function caretInSight(view: EditorView, v: Viewport, whole = false): boolean {
  const { head } = view.state.selection.main;
  const row = drawnRow(view, head) ?? view.lineBlockAt(head);
  const mid = (row.top + row.bottom) / 2;
  const half = whole ? (row.bottom - row.top) / 2 - 1 : 0;
  return mid - half > clearTop(v) && mid + half < clearTop(v) + clearHeight(v);
}

/**
 * Runs an edit from outside vim, and keeps the text in the window where it is
 * on screen when lines come or go above. The caret stays as much in sight as it
 * was: a row the wheel left cut at the edge is no reason to scroll.
 */
export function keepStill(view: EditorView, edit: () => void): void {
  const { v } = measure(view);
  if (v.paneHeight <= 0 || v.lineHeight <= 0) return edit();
  settle(view);
  const top = topText(view, v);
  const seen = view.hasFocus && caretInSight(view, v);
  const whole = seen && caretInSight(view, v, true);
  tops.set(view, top.from);
  try {
    edit();
  } finally {
    const at = tops.get(view)!;
    tops.delete(view);
    settle(view);
    backTo(view, { ...top, from: at });
    if (seen && !caretInSight(view, measure(view).v, whole)) showCaret(view, true);
  }
}

/** The text at the pane's clear top: the line that begins at `from`, and how far into it. */
interface TopText {
  from: number;
  into: number;
  /** With the space above the text in sight that stays, so what counts is how far the pane is scrolled. */
  above: number | null;
}

function topText(view: EditorView, v: Viewport): TopText {
  const top = clearTop(v);
  const { from } = lineBlock(view, lineAt(view, Math.max(top, 0)));
  return { from, into: top - view.lineBlockAt(from).top, above: top > 0 ? null : v.scrollTop };
}

function backTo(view: EditorView, { from, into, above }: TopText): void {
  scrollPane(view, (now) => above ?? scrollTopFor(now, view.lineBlockAt(from).top + into));
}

/** The line at the window's top while an edit from outside goes in. */
const tops = new WeakMap<EditorView, number>();

/** Views whose caret a command moved, or edited at, since the pane last followed it. */
const unfollowed = new WeakSet<EditorView>();

/** Where the caret stood before the running command moved it. */
const cameFrom = new WeakMap<EditorView, number>();

/** Views a viewport command has just scrolled as it wants them. */
const placed = new WeakSet<EditorView>();

/** Views whose caret a command has put in sight since `followSize` last looked:
 *  what the app draws for that very command may already make the pane lower. */
const shown = new WeakSet<EditorView>();

/**
 * Notes each move or edit by a running command, for `showCaret` when it ends,
 * so no command has to ask to be scrolled to. Left out are edits from outside
 * vim and the viewport commands above, which place the pane themselves.
 */
export function followCaret(running: () => boolean): Extension {
  return EditorView.updateListener.of((u) => {
    const top = tops.get(u.view);
    if (top !== undefined && u.docChanged) tops.set(u.view, u.changes.mapPos(top, 1));
    for (const tr of u.transactions) {
      const was = cameFrom.get(u.view) ?? (running() && !tr.annotation(outside) ? tr.startState.selection.main.head : undefined);
      if (was !== undefined) cameFrom.set(u.view, tr.changes.mapPos(was, 1));
      if (tr.annotation(vimTransactionAnnotation) === 'viewport') unfollowed.delete(u.view);
      else if (running() && !tr.annotation(outside) && (tr.docChanged || tr.newSelection.main.head !== tr.startState.selection.main.head)) unfollowed.add(u.view);
    }
  });
}

/**
 * Brings the caret into sight after a command, as vim's redraw does: from far out
 * of the window its line goes to the middle, else the pane scrolls just enough. `now`
 * also when the caret did not move (the wheel may have left it behind), and for a
 * change that came after its command (a clipboard read).
 */
export function showCaret(view: EditorView, now = false): void {
  const [moved, kept] = [unfollowed.delete(view), placed.delete(view)];
  if (moved || (now && !kept)) bringToSight(view, view.state.selection.main.head);
  if (moved || kept) showStart(view, cameFrom.get(view));
  cameFrom.delete(view);
  if (moved || kept || now) shown.add(view);
}

/**
 * A caret that a command put on the text's first row from elsewhere takes the pane to its very top,
 * so the space above the text shows. Not when it was there before: `x` or `l` is no reason to scroll.
 */
function showStart(view: EditorView, was: number | undefined): void {
  const { head } = view.state.selection.main;
  if (was === undefined || !onFirstRow(view, head) || onFirstRow(view, was)) return;
  scrollPane(view, (v) => {
    const margin = Math.min(scrolloffMargins(v, so()).bottom, view.lineBlockAt(view.state.doc.length).bottom - v.lineHeight);
    return v.paneHeight > 0 && scrollForCaret({ ...v, scrollTop: 0 }, 0, v.lineHeight + margin, 0) === null ? 0 : null;
  });
}

function onFirstRow(view: EditorView, at: number): boolean {
  if (at > view.state.doc.line(1).to) return false;
  const row = drawnRow(view, at);
  return row ? row.top < view.defaultLineHeight / 2 : at === 0;
}

/** Where the pane was when a prompt first showed a match. */
const leftAt = new WeakMap<EditorView, TopText>();

/** What a match was last shown for, and how the pane stood then. */
const shownFor = new WeakMap<EditorView, { doc: Text; key: string }>();

/** All that the pane's place for a match comes from. In a line that fits, any place in it is as good. */
function matchKey(view: EditorView, from: number, begins: number | undefined): string {
  const { v } = measure(view);
  const line = view.lineBlockAt(from);
  return [line.height <= clearHeight(v) ? line.from : from, begins, so(), view.contentDOM.clientWidth, ...Object.values(v)].join(' ');
}

/** While a pattern is typed ('incsearch') the pane goes to its match and back again. False when there is none to show. */
export function showMatch(view: EditorView): boolean {
  const { prompt, search } = view.state.field(vimStateField);
  const match = prompt && prompt.kind !== 'confirm' ? search.incsearchRange : null;
  const before = leftAt.get(view);
  if (!match && !before) return false;
  // First what CodeMirror still has to scroll to, or it would do so from there.
  settle(view);
  const last = shownFor.get(view);
  // Most keys leave the match on its line: going back and there again would lay the page out twice for nothing.
  if (match && before && last?.doc === view.state.doc && last.key === matchKey(view, match.from, prompt!.begins)) return true;
  shownFor.delete(view);
  if (before) backTo(view, before);
  if (!match) return !leftAt.delete(view);
  const top = before ?? topText(view, measure(view).v);
  bringToSight(view, match.from);
  // `<C-g>` takes the window along.
  leftAt.set(view, prompt!.begins === undefined ? top : topText(view, measure(view).v));
  shownFor.set(view, { doc: view.state.doc, key: matchKey(view, match.from, prompt!.begins) });
  return true;
}

function bringToSight(view: EditorView, head: number): void {
  const { v } = measure(view);
  const { doc } = view.state;
  const line = doc.lineAt(head).number - 1;
  if (v.paneHeight > 0 && v.lineHeight > 0) {
    const far = farJump(line, visibleLines(view, v), doc.lines, clearRows(v), so(), rowsOf(view, v));
    if (far) return putCaretLine(view, 'center', far, head);
    settle(view);
    if (lineBlock(view, line).height <= clearHeight(v)) {
      scrollPane(view, (at) => {
        const block = lineBlock(view, line);
        const margin = scrolloffMargins(at, so());
        const room = Math.max(0, clearHeight(at) - block.height) / 2;
        const below = view.lineBlockAt(doc.length).bottom - block.bottom;
        return scrollForCaret(at, block.top - Math.min(margin.top, block.top, room), block.bottom + Math.min(margin.bottom, below, room), 0);
      });
      return;
    }
  }
  // A line taller than the pane, by the caret's row; or no layout to measure.
  view.dispatch({ effects: EditorView.scrollIntoView(head) });
}
