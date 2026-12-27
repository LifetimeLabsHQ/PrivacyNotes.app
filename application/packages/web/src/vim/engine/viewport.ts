import { EditorSelection, StateEffect, StateField, type EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { VimViewportHooks } from './types';
import { desiredColumn, keptCol, lineCaret } from './motions';
import { vimStateEffect, vimStateField, type VimEngineState } from './state';

export interface ViewportMetrics {
  topLine: number;
  bottomLine: number;
  visibleLines: number;
  columns: number;
}

/** The lines shown where no page is laid out, so that the app's own measuring has nothing to go by. */
export function getViewportMetrics(view: EditorView, vim: VimEngineState): ViewportMetrics {
  const { doc } = view.state;
  const totalLines = doc.lines;
  const curLine = doc.lineAt(view.state.selection.main.head).number;
  const visibleLines = Math.max(1, vim.defaultRows);
  const topLine = Math.max(1, Math.min(curLine, totalLines - visibleLines + 1));
  const bottomLine = Math.min(totalLines, topLine + visibleLines - 1);
  return { topLine, bottomLine, visibleLines, columns: vim.defaultColumns };
}

/** The top line of vim's window and its height, kept while it is past the last window that is full. */
interface PastEnd {
  line: number;
  rows: number;
}

const setPastEnd = StateEffect.define<PastEnd | null>();

/** Nothing for a window that is full, which the app has too. */
function pastWindow(lines: number, top: number, rows: number): PastEnd | null {
  const line = Math.min(lines, top);
  return line > Math.max(1, lines - rows + 1) ? { line, rows } : null;
}

function caretLine(state: EditorState): number {
  const head = state.field(vimStateField).visual?.head ?? state.selection.main.head;
  return state.doc.lineAt(Math.min(state.doc.length, head)).number;
}

/**
 * Vim scrolls until the last line stands at the top, where the window here stops as soon as that line is
 * in sight. Whether another page fails hangs on vim's: its top line goes up with the caret, keeps its number
 * when lines come or go, and is the last one still when that one is deleted.
 */
export const pastEnd = StateField.define<PastEnd | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setPastEnd)) return effect.value;
    // `:m` and `:d` put the caret in its place only after the change.
    if (!value || (tr.docChanged && !tr.selection)) return value;
    const { rows } = value;
    const { scrolloff } = tr.state.field(vimStateField).options;
    const caret = caretLine(tr.state);
    let { line } = value;
    // A page may leave the caret on the top line; 'scrolloff' counts from its next move.
    const above = line + scrolloff - caret;
    if (caret < line || (above > 0 && caret !== caretLine(tr.startState))) {
      // From far above vim puts the caret's line in the middle, and the window is a full one again.
      if (above >= Math.max(2, Math.floor(rows / 2) - 1)) return null;
      line = caret - scrolloff;
    }
    return pastWindow(tr.state.doc.lines, line, rows);
  },
});

/** The top line and the height of the window as vim has them. */
function vimWindow(view: EditorView, vim: VimEngineState, hooks?: VimViewportHooks): { top: number; rows: number } {
  const past = view.state.field(pastEnd, false);
  if (past) return { top: past.line, rows: past.rows };
  const { topLine, visibleLines } = getViewportMetrics(view, vim);
  const first = hooks?.windowLine?.(view, 'H', 1, true);
  const last = hooks?.windowLine?.(view, 'L', 1, true);
  if (typeof first !== 'number' || typeof last !== 'number') return { top: topLine, rows: visibleLines };
  const shown = last - first + 1;
  // A note that is shown from end to end does not fill the window.
  return { top: first + 1, rows: shown < view.state.doc.lines ? shown : Math.max(shown, visibleLines) };
}

function putTop(view: EditorView, top: number, rows: number): void {
  const past = pastWindow(view.state.doc.lines, top, rows);
  if (past || view.state.field(pastEnd, false)) view.dispatch({ effects: setPastEnd.of(past) });
}

/**
 * Where a scroll command takes the caret, and whether it went nowhere: neither the window nor the caret's line moved.
 * A page goes nowhere only with the last line, or for `<C-b>` the first one, at the top of vim's window.
 */
export function scrollFrom(view: EditorView, vim: VimEngineState, from: number, key: ScrollKey, count: number | null, hooks?: VimViewportHooks): { head: number; still: boolean } {
  const { doc } = view.state;
  const documentTop = view.documentTop;
  // Only these two leave the last full window.
  const seen = view.state.field(pastEnd, false) || key === '<C-f>' || key === '<C-e>' ? vimWindow(view, vim, hooks) : null;
  const head = executeScrollCommand(view, vim, key, count, hooks);
  const still = view.documentTop === documentTop && doc.lineAt(head).number === doc.lineAt(from).number && !/[ey]/.test(key[3]!);
  if (!seen) return { head, still };
  const { top, rows } = seen;
  const n = count ?? 1;
  const showsEnd = top + rows > doc.lines;
  const page = Math.max(1, rows - 2) * n;
  const goes = { '<C-f>': showsEnd ? rows * n : page, '<C-b>': -page, '<C-e>': n, '<C-y>': -n, '<C-d>': 0, '<C-u>': -(count ?? Math.floor(rows / 2)) };
  putTop(view, top + goes[key], rows);
  return { head, still: still && (key === '<C-f>' ? top === doc.lines : key !== '<C-b>' || top === 1) };
}

type ScrollKey = '<C-d>' | '<C-u>' | '<C-f>' | '<C-b>' | '<C-e>' | '<C-y>';

/**
 * Execute Vim scroll commands:
 * `<C-d>`, `<C-u>`, `<C-f>`, `<C-b>`, `<C-e>`, `<C-y>`.
 */
export function executeScrollCommand(
  view: EditorView,
  vim: VimEngineState,
  cmd: ScrollKey,
  count: number | null,
  hooks?: VimViewportHooks,
): number {
  if (hooks) {
    if ((cmd === '<C-e>' || cmd === '<C-y>') && hooks.scrollLine) {
      const res = hooks.scrollLine(view, cmd === '<C-e>' ? 1 : -1, count ?? 1);
      if (res !== null) return res;
    } else if ((cmd === '<C-d>' || cmd === '<C-u>' || cmd === '<C-f>' || cmd === '<C-b>') && hooks.scrollPage) {
      const res = hooks.scrollPage(view, cmd, count, false);
      if (res !== null) return res;
    }
  }
  const doc = view.state.doc;
  const metrics = getViewportMetrics(view, vim);
  const curPos = view.state.selection.main.head;
  if (cmd === '<C-b>' && metrics.topLine === 1) return curPos;
  const curLine = doc.lineAt(curPos);
  const halfPage = Math.max(1, Math.floor(metrics.visibleLines / 2));
  const fullPage = Math.max(1, metrics.visibleLines - 2);
  const n = count ?? 1;

  let targetLineNum = curLine.number;
  let keepCol = false;

  switch (cmd) {
    case '<C-d>':
      targetLineNum = Math.min(doc.lines, curLine.number + (count ?? halfPage));
      break;
    case '<C-u>':
      targetLineNum = Math.max(1, curLine.number - (count ?? halfPage));
      break;
    case '<C-f>':
      targetLineNum = metrics.topLine + metrics.visibleLines > doc.lines ? doc.lines : Math.min(doc.lines, curLine.number + fullPage * n);
      break;
    case '<C-b>':
      targetLineNum = Math.max(1, curLine.number - fullPage * n);
      break;
    case '<C-e>': {
      keepCol = true;
      const nextTop = Math.min(doc.lines, metrics.topLine + n);
      scrollToTop(view, nextTop);
      if (curLine.number < nextTop + vim.options.scrolloff) {
        targetLineNum = Math.min(doc.lines, nextTop + vim.options.scrolloff);
      }
      break;
    }
    case '<C-y>': {
      keepCol = true;
      const nextTop = Math.max(1, metrics.topLine - n);
      scrollToTop(view, nextTop);
      const maxCur = Math.max(1, nextTop + metrics.visibleLines - 1 - vim.options.scrolloff);
      if (curLine.number > maxCur) {
        targetLineNum = maxCur;
      }
      break;
    }
  }

  const kept = keepCol ? desiredColumn(view.state, curPos) : keptCol(view.state);
  const newHead = keepCol && targetLineNum === curLine.number ? curPos : lineCaret(view.state, targetLineNum, kept, !!vim.visual);

  const effects =
    cmd === '<C-e>' || cmd === '<C-y>'
      ? []
      : [EditorView.scrollIntoView(newHead, { y: 'center' })];
  if (newHead !== curPos) effects.push(vimStateEffect.of({ desiredCol: kept }));

  view.dispatch({
    selection: EditorSelection.cursor(newHead),
    effects,
  });
  return newHead;
}

/**
 * `zt`, `zz` and `zb`, which keep the caret's column, and `z<CR>`, `z.` and `z-`, which go to the line's
 * first character. The app moves the caret and scrolls; where nothing is laid out it says no place.
 */
export function executeZScrollCommand(
  view: EditorView,
  vim: VimEngineState,
  sub: 't' | 'z' | 'b' | '<CR>' | '.' | '-',
  count: number | null,
  hooks?: VimViewportHooks,
): number {
  const line = count ?? view.state.doc.lineAt(vim.visual?.head ?? view.state.selection.main.head).number;
  // Measured before: that brings the caret in sight.
  const { rows } = vimWindow(view, vim, hooks);
  const head = hooks?.scrollZ?.(view, sub, count) ?? view.state.selection.main.head;
  putTop(view, line - (sub === 't' || sub === '<CR>' ? vim.options.scrolloff : sub === 'b' || sub === '-' ? rows - 1 : Math.floor((rows - 1) / 2)), rows);
  return head;
}

function scrollToTop(view: EditorView, lineNumber: number): void {
  const doc = view.state.doc;
  const clamped = Math.max(1, Math.min(doc.lines, lineNumber));
  const pos = doc.line(clamped).from;
  view.dispatch({ effects: [EditorView.scrollIntoView(pos, { y: 'start' })] });
}
