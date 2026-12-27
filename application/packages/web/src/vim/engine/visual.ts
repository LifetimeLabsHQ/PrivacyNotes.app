import { EditorSelection, type EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { VimMode, VisualSize, VisualState } from './types';
import { createEmptyPending, vimStateEffect, vimStateField, type VimEngineState, type VimPatch } from './state';
import { placeCaret } from './undoStep';
import { desiredColumn, sameColumn, wantedCol } from './motions';
import { charEndAt, clampNormalCol, colFromDisplayCol, displayColOf } from './unicode';
import { measured, visualArea, visualBounds, type VisualBounds } from './visualArea';

type VisualMode = VisualState['mode'];

export function isVisualMode(mode: VimMode): boolean {
  return mode === 'visual' || mode === 'visual-line' || mode === 'visual-block';
}

export function getVisualBounds(view: Pick<EditorView, 'state'>, vim: VimEngineState): VisualBounds {
  return visualBounds(view.state.doc, vim.visual!, vim.options.tabstop);
}

/** Visual mode with this selection, the caret at its head. */
function select(view: EditorView, vis: VisualState, patch: VimPatch = { desiredCol: null }): void {
  view.dispatch({
    selection: EditorSelection.cursor(vis.head),
    scrollIntoView: true,
    effects: [vimStateEffect.of({ ...patch, mode: vis.mode, visual: vis })],
  });
}

/** Where a move by a selection's size comes to from `from`, to display column `col`. */
function placeOn(view: EditorView, vim: VimEngineState, line: number, col: number, pastEnd: boolean): number {
  const { from, text } = view.state.doc.line(Math.min(view.state.doc.lines, line));
  if (col === Infinity) return from + (pastEnd ? text.length : clampNormalCol(text, text.length));
  return from + colFromDisplayCol(text, col, vim.options.tabstop, !pastEnd);
}

/**
 * `v`, `V` and `<C-v>`: visual mode, another kind of it, or out of it. A `count` selects the size an
 * operator last worked on that many times over, in its mode; before there is one, characters or lines. False when
 * it finds none of those.
 */
export function enterOrToggleVisual(view: EditorView, vim: VimEngineState, mode: VisualMode, count: number | null = null): boolean {
  const { doc, selection } = view.state;
  // A block goes to the end of its lines also when the `$` came before it.
  const toEnd = mode === 'visual-block' && vim.desiredCol === Infinity;
  if (vim.visual) {
    if (vim.mode === mode) {
      const { head } = vim.visual;
      const { from, to, text } = doc.lineAt(head);
      // Behind the last character the column is the one it stood at, though the caret steps back.
      const behind = head === to && head > from ? displayColOf(text, to - from, vim.options.tabstop) : null;
      exitVisualToNormal(view, vim, vim.desiredCol ?? behind ?? colAfterVisual(view.state, vim));
    }
    else view.dispatch({ effects: [vimStateEffect.of({ mode, message: null, visual: { ...vim.visual, mode, dollarSticky: vim.visual.dollarSticky || toEnd } })] });
    return true;
  }
  const line = doc.lineAt(selection.main.head);
  // After `<C-\\><C-o>` it may begin behind the last character.
  const anchor = vim.insertSession?.oneShotNormal ? selection.main.head : line.from + clampNormalCol(line.text, selection.main.head - line.from);
  const vis: VisualState = { anchor, head: anchor, mode, dollarSticky: toEnd };
  const size = vim.lastSize;
  const desiredCol = vim.desiredCol ?? wantedCol(view.state, anchor);
  if (count === null) {
    select(view, vis, { message: null, desiredCol });
  } else if (!size && count > 1 && (mode === 'visual-line' ? line.number === doc.lines : line.length === 0)) {
    // There is no more to take.
    select(view, vis, { message: null, desiredCol });
    return false;
  } else if (!size && mode === 'visual-line') {
    // On the one line the caret stays where it is.
    select(view, { ...vis, head: count === 1 ? anchor : sameColumn(view.state, anchor, Math.min(doc.lines, line.number + count - 1), true).head }, { message: null, desiredCol });
  } else if (!size) {
    let end = anchor - line.from;
    for (let n = 1; n < count && end < line.length; n++) end = charEndAt(line.text, end);
    select(view, { ...vis, head: line.from + end }, { message: null, desiredCol: count === 1 ? desiredCol : null });
  } else {
    const inLine = size.mode === 'visual' && size.lines === 1;
    const to = line.number + (inLine ? 0 : size.lines * count - 1);
    const isBlock = size.mode === 'visual-block';
    const across = size.cols === Infinity ? Infinity : isBlock || inLine ? wantedCol(view.state, anchor) + size.cols * count - 1 : size.cols;
    const target = doc.line(Math.min(doc.lines, to));
    // Lines keep the same character, not its column.
    const head = size.mode === 'visual-line' && across !== Infinity ? target.from + Math.min(anchor - line.from, target.length) : placeOn(view, vim, to, across, true);
    const wanted = isBlock || across === Infinity ? across : wantedCol(view.state, head);
    select(view, { ...vis, head, mode: size.mode, dollarSticky: size.cols === Infinity }, { message: null, desiredCol: wanted });
  }
  return true;
}

/** Selects from the caret on as much as `size` says, for `.` to do the same with it. */
export function selectAgain(view: EditorView, vim: VimEngineState, size: VisualSize): void {
  const { doc, selection } = view.state;
  const anchor = selection.main.head;
  const line = doc.lineAt(anchor);
  const at = anchor - line.from;
  const cell = (i: number) => displayColOf(line.text, i, vim.options.tabstop);
  // Vim counts on from where it shows the caret: at a tab's end.
  const col = size.mode === 'visual' && line.text[at] === '\t' ? cell(at + 1) - 1 : cell(at);
  const across = size.mode === 'visual' ? (size.lines > 1 ? size.cols : col + size.cols - 1) : size.cols === Infinity ? Infinity : col;
  const head = placeOn(view, vim, line.number + size.lines - 1, across, size.mode === 'visual' || across === Infinity);
  const toEnd = size.cols === Infinity || (size.mode === 'visual-block' && vim.desiredCol === Infinity);
  select(view, { anchor, head, mode: size.mode, dollarSticky: toEnd, again: size.cols === Infinity ? 0 : size.cols }, size.mode === 'visual-line' ? { desiredCol: desiredColumn(view.state, anchor) } : {});
}

/** The column of a caret on a tab on which visual mode began and that has not moved since: the tab's last cell. */
export function colOnTab(state: EditorState, { anchor, head }: VisualState): number | null {
  const { from, text } = state.doc.lineAt(head);
  return anchor === head && text[head - from] === '\t' ? displayColOf(text, head - from + 1, state.field(vimStateField).options.tabstop) - 1 : null;
}

/** The column wanted after visual mode: on a tab reached in it, at or before where it began, the tab's first cell stays the one. */
export function colAfterVisual(state: EditorState, vim: VimEngineState): number | null {
  const { anchor, head } = vim.visual!;
  const moved = head < anchor || (head === anchor && vim.desiredCol === null);
  return moved && state.sliceDoc(head, head + 1) === '\t' ? wantedCol(state, head) : null;
}

/** Ends visual mode for a command line, which works from where the selection begins. */
export function leaveForCommand(view: EditorView, vim: VimEngineState): void {
  const { doc } = view.state;
  const vis = vim.visual!;
  const bounds = getVisualBounds(view, vim);
  placeCaret(view, bounds.start, { mode: 'normal', visual: null, desiredCol: bounds.start === vis.head ? colAfterVisual(view.state, vim) : null, pending: createEmptyPending(), lastVisual: visualArea(doc, vis, desiredColumn(view.state, vis.head)), ...measured(doc, vis, bounds, vim) });
}

/** Out of visual mode, the caret on the character it stands behind. The selection is kept for `gv`. */
export function exitVisualToNormal(view: EditorView, vim: VimEngineState, desiredCol: number | null = colAfterVisual(view.state, vim)): void {
  const { doc } = view.state;
  const vis = vim.visual!;
  const { from, text } = doc.lineAt(Math.min(vis.head, doc.length));
  view.dispatch({
    selection: EditorSelection.cursor(vim.insertSession?.oneShotNormal ? vis.head : from + clampNormalCol(text, vis.head - from)),
    effects: [vimStateEffect.of({ mode: 'normal', visual: null, desiredCol, lastVisual: visualArea(doc, vis, desiredColumn(view.state, vis.head)) })],
  });
}

/** `gv`: the last selection again; in visual mode the two change places. */
export function restoreLastVisual(view: EditorView, vim: VimEngineState): boolean {
  const { lastVisual: last, visual } = vim;
  const { doc } = view.state;
  if (!last || last.startLine === 0 || last.endLine === 0 || last.startLine > doc.lines) return false;
  const place = (line: number, col: number) => {
    const l = doc.line(Math.max(1, Math.min(doc.lines, line)));
    return l.from + Math.min(col, l.length);
  };
  const vis: VisualState = { anchor: place(last.startLine, last.startCol), head: place(last.endLine, last.endCol), mode: last.mode, dollarSticky: last.dollarSticky };
  select(view, vis, { desiredCol: last.desiredCol ?? 0, ...(visual ? { lastVisual: visualArea(doc, visual, desiredColumn(view.state, visual.head)) } : {}) });
  return true;
}

/** `o` goes to the selection's other end, and `O` in a block to the other corner on the line. */
export function swapVisualCorner(view: EditorView, vim: VimEngineState, sideways: boolean): void {
  const vis = vim.visual!;
  if (!sideways || vis.mode !== 'visual-block') {
    // On a tab, one that nothing moves from keeps to its last cell.
    const still = vis.head === vis.anchor && view.state.doc.sliceString(vis.head, vis.head + 1) === '\t';
    select(view, { ...vis, anchor: vis.head, head: vis.anchor, dollarSticky: false }, { desiredCol: still && vim.desiredCol !== Infinity ? vim.desiredCol : null });
    return;
  }
  const { doc } = view.state;
  const { left, right } = visualBounds(doc, { ...vis, dollarSticky: false }, vim.options.tabstop);
  const [aLine, hLine] = [doc.lineAt(vis.anchor).number, doc.lineAt(vis.head).number];
  const at = (line: number, col: number) => placeOn(view, vim, line, col, true);
  const crossed = at(hLine, right) !== vis.head;
  const [anchor, head] = crossed ? [at(aLine, left), at(hLine, right)] : [at(aLine, right), at(hLine, left)];
  select(view, { ...vis, anchor, head, dollarSticky: false }, { desiredCol: crossed ? right : left });
}

/** The selection's moving end goes to `head`; `area` is what a text object gives it besides. `patch` goes with it. */
export function updateVisualHead(view: EditorView, vim: VimEngineState, head: number, patch: VimPatch = { desiredCol: null }, area: { anchor?: number; mode?: VisualMode } = {}): void {
  const vis = vim.visual!;
  const to = Math.max(0, Math.min(head, view.state.doc.length));
  select(view, { anchor: area.anchor ?? vis.anchor, head: to, mode: area.mode ?? vis.mode, dollarSticky: patch.desiredCol === Infinity }, patch);
}
