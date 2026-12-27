import type { Extension, Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { contextOf } from './patterns';
import { forSearch, matchesOn } from './search';
import { vimStateField } from './state';
import { charEndAt } from './unicode';
import { blockRows, visualBounds } from './visualArea';

const visualMark = Decoration.mark({ class: 'cm-vim-visual' });
const visualLineDeco = Decoration.line({ class: 'cm-vim-visual-line' });
const searchMatchMark = Decoration.mark({ class: 'cm-vim-search-match' });
const incsearchMark = Decoration.mark({ class: 'cm-vim-incsearch' });

/** A pattern that takes long goes unmarked further down: the marks are made at every key. */
const MARKS_FUEL = 1_000_000;

/** What vim marks in the drawn lines: the last search's matches, the one asked about, the selection. */
function decorate(view: EditorView): DecorationSet {
  const { state } = view;
  const vim = state.field(vimStateField, false);
  if (!vim) return Decoration.none;
  const { doc } = state;
  const { search, visual, options } = vim;
  const marks: Range<Decoration>[] = [];
  const mark = (deco: Decoration, from: number, to: number) => {
    if (from >= 0 && to > from && from < doc.length) marks.push(deco.range(from, Math.min(to, doc.length)));
  };

  const bounds = visual && visualBounds(doc, visual, options.tabstop);
  const shown = vim.prompt?.shows ?? { pattern: search.hlActive ? search.pattern : '', lines: null };
  const context = options.hlsearch && shown.pattern ? forSearch(contextOf(state)) : null;
  if (context) context.fuel.left = MARKS_FUEL;
  let done = 0;
  // Of a very long line only some is drawn, and thousands of marks in the rest would be dear at every key.
  const drawn = view.visibleRanges;
  for (const range of drawn) {
    const first = Math.max(done + 1, doc.lineAt(range.from).number);
    const { number: last, to: end } = doc.lineAt(range.to);
    done = Math.max(done, last);
    if (first > last) continue;
    const [low, high] = [Math.max(first, shown.lines?.[0] ?? 1), Math.min(last, shown.lines?.[1] ?? last)];
    if (context && low <= high) {
      const until = drawn.reduce((most, { from, to }) => (from <= end ? to : most), range.to);
      for (const { from, to } of matchesOn(shown.pattern, context, low, high, until)) if (drawn.some((r) => from < r.to && to > r.from)) mark(searchMatchMark, from, to);
    }
    if (!visual || !bounds || visual.mode === 'visual') continue;
    const [startLine, endLine] = [Math.max(first, bounds.startLine), Math.min(last, bounds.endLine)];
    if (visual.mode === 'visual-line') {
      for (let n = startLine; n <= endLine; n++) marks.push(visualLineDeco.range(doc.line(n).from));
    } else if (startLine <= endLine) {
      for (const { line, from, to } of blockRows(doc, { ...bounds, startLine, endLine }, options.tabstop)) mark(visualMark, line.from + from, line.from + to);
    }
  }
  if (search.incsearchRange) mark(incsearchMark, search.incsearchRange.from, search.incsearchRange.to);
  if (visual?.mode === 'visual') {
    const line = doc.lineAt(Math.min(doc.length, Math.max(visual.anchor, visual.head)));
    const col = Math.max(visual.anchor, visual.head) - line.from;
    mark(visualMark, Math.min(visual.anchor, visual.head), col < line.length ? line.from + charEndAt(line.text, col) : line.to);
  }
  return Decoration.set(marks, true);
}

export const vimDecorations: Extension = ViewPlugin.fromClass(class {
  marks: DecorationSet;

  constructor(view: EditorView) {
    this.marks = decorate(view);
  }

  update({ docChanged, viewportChanged, selectionSet, startState, state, view }: ViewUpdate): void {
    if (docChanged || viewportChanged || selectionSet || startState.field(vimStateField, false) !== state.field(vimStateField, false)) this.marks = decorate(view);
  }
}, { decorations: (plugin) => plugin.marks });

export const vimBaseTheme: Extension = EditorView.baseTheme({
  '.cm-vim-caret-block': {
    backgroundColor: 'rgba(180, 180, 180, 0.55)',
    outline: '1px solid currentColor',
  },
  '.cm-vim-caret-replace': {
    borderBottom: '2px solid currentColor',
  },
  '.cm-vim-visual': {
    backgroundColor: 'rgba(80, 140, 255, 0.3)',
  },
  '.cm-vim-visual-line': {
    backgroundColor: 'rgba(80, 140, 255, 0.25)',
  },
  '.cm-vim-search-match': {
    backgroundColor: 'rgba(255, 210, 60, 0.35)',
  },
  '.cm-vim-incsearch': {
    backgroundColor: 'rgba(255, 140, 40, 0.55)',
  },
});
