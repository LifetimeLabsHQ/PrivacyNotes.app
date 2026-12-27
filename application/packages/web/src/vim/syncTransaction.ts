import {
  Annotation,
  ChangeSet,
  EditorSelection,
  type SelectionRange,
  type Text,
  Transaction,
} from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { diffArrays } from 'diff';
import {
  askOn,
  charEndAt,
  confirmThrough,
  createEmptyPending,
  desiredColumn,
  displayColOf,
  finishOneShot,
  insertCaret,
  insertionThrough,
  lineAfter,
  placeThrough,
  vimStateEffect,
  vimStateField,
  type VimPatch,
  type VimEngineState,
  type VisualState,
} from './engine/index';

type DiffMiddle = (a: string, b: string) => { from: number; to: number; insert: string } | null;
const wholeMiddle: DiffMiddle = (a, b) => (a === b ? null : { from: 0, to: a.length, insert: b });

/** Marks a transaction that is not the reader's edit (sync or split preview edit). */
export const outside = Annotation.define<true>();

const SYNC_DIFF_MAX_LINES = 10_000;
const SYNC_DIFF_MAX_EDITS = 4_000;
const SYNC_DIFF_TIMEOUT_MS = 150;

type Change = { from: number; to: number; insert: string };

const linesOf = (s: string) => s.match(/[^\n]*\n|[^\n]+/g) ?? [];

/**
 * Compute minimal line-aware changes from `a` to `b`, keeping untouched lines
 * outside any change so carets, marks, and selections on untouched lines stay put.
 */
function syncChanges(a: string, b: string, diff: DiffMiddle = wholeMiddle): Change[] | null {
  const middle = diff(a, b);
  if (!middle) return null;
  const start = middle.from === 0 ? 0 : a.lastIndexOf('\n', middle.from - 1) + 1;
  const lineEnd = a.indexOf('\n', middle.to);
  const endA = lineEnd < 0 ? a.length : lineEnd + 1;
  const endB = b.length - (a.length - endA);
  const before = linesOf(a.slice(start, endA));
  const after = linesOf(b.slice(start, endB));
  const runs = before.length + after.length <= SYNC_DIFF_MAX_LINES
    ? diffArrays(before, after, { maxEditLength: SYNC_DIFF_MAX_EDITS, timeout: SYNC_DIFF_TIMEOUT_MS })
    : undefined;
  if (!runs) return [middle];

  const changes: Change[] = [];
  let at = start;
  let from = -1;
  let removed: string[] = [];
  let added: string[] = [];
  const cut = (offset: number, x: string, y: string) => {
    const change = diff(x, y);
    if (change) changes.push({ from: offset + change.from, to: offset + change.to, insert: change.insert });
  };
  const close = () => {
    if (from >= 0 && removed.length === added.length) {
      let offset = from;
      removed.forEach((line, i) => {
        cut(offset, line, added[i]!);
        offset += line.length;
      });
    } else if (from >= 0) {
      cut(from, removed.join(''), added.join(''));
    }
    from = -1;
    removed = [];
    added = [];
  };

  for (const run of runs) {
    if (!run.added && !run.removed) {
      close();
      at += run.value.join('').length;
      continue;
    }
    if (from < 0) from = at;
    if (run.removed) {
      removed.push(...run.value);
      at += run.value.join('').length;
    } else {
      added.push(...run.value);
    }
  }
  close();
  return changes;
}

/** Clamp a normal-mode caret to a valid character start (never inside a surrogate pair). */
function onChar(doc: Text, at: number): number {
  const clamped = Math.max(0, Math.min(at, doc.length));
  const line = doc.lineAt(clamped);
  if (line.length === 0) return line.from;
  let ch = Math.min(clamped - line.from, line.length - 1);
  const code = line.text.charCodeAt(ch);
  if (code >= 0xdc00 && code <= 0xdfff) {
    ch = ch + 1 > line.length - 1 ? Math.max(0, ch - 1) : ch + 1;
  }
  return line.from + ch;
}

function mapSpan(changes: ChangeSet, from: number, to: number): [number, number] {
  const a = changes.mapPos(from, 1);
  const b = changes.mapPos(to, -1);
  return a <= b ? [a, b] : [b, a];
}

function mapRange(changes: ChangeSet, r: SelectionRange, caret: (at: number) => number): SelectionRange {
  if (r.empty) return EditorSelection.cursor(caret(r.head), r.assoc);
  const [from, to] = mapSpan(changes, r.from, r.to);
  return r.anchor <= r.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from);
}

/** The column `j` and `k` keep to goes along where it is the caret's own: else a caret that the edit moved to the left counts as one that a short line holds back. */
function wantedThrough({ desiredCol, options }: VimEngineState, head: number, old: Text, now: number, doc: Text): number | null {
  const column = (text: Text, at: number) => { const line = text.lineAt(at); return displayColOf(line.text, at - line.from, options.tabstop); };
  return desiredCol !== null && desiredCol === column(old, head) ? column(doc, now) : desiredCol;
}

type Hull = [start: number, end: number, endBreak: boolean];

function visualHull(doc: Text, vis: VisualState): Hull {
  const a = Math.max(0, Math.min(vis.anchor, doc.length));
  const b = Math.max(0, Math.min(vis.head, doc.length));
  const first = Math.min(a, b);
  const last = Math.max(a, b);
  if (vis.mode === 'visual') {
    const lastLine = doc.lineAt(last);
    const lastEnd = last < lastLine.to
      ? lastLine.from + charEndAt(lastLine.text, last - lastLine.from)
      : Math.min(last + 1, doc.length);
    return [first, lastEnd, doc.sliceString(last, last + 1) === '\n'];
  }
  const start = doc.lineAt(first).from;
  const end = doc.lineAt(last).to;
  return vis.mode === 'visual-line'
    ? [start, Math.min(end + 1, doc.length), end < doc.length]
    : [start, end, false];
}

function touchesSelection(changes: Change[], vis: VisualState, doc: Text): boolean {
  const [start, end, endBreak] = visualHull(doc, vis);
  const last = Math.max(vis.anchor, vis.head);
  const lineStart = (at: number) => at === 0 || doc.sliceString(at - 1, at) === '\n';
  // Whole lines that come or go right beside it are no part of it.
  const wholeLinesAtEdge = (c: Change) =>
    lineStart(c.from) && lineStart(c.to)
    && (c.insert === '' || c.insert.endsWith('\n'))
    && (c.to === start || (c.from === end && endBreak));
  // At the end of the note they have their line break before them, and none is behind the last line.
  const linesAtNoteEnd = (c: Change) =>
    c.to === doc.length && last < c.from && c.from === doc.lineAt(Math.min(last, doc.length)).to
    && (c.insert === '' || c.insert.startsWith('\n'));
  return changes.some((c) => c.from <= end && c.to >= start && !wholeLinesAtEdge(c) && !linesAtNoteEnd(c));
}

/**
 * Apply external text (sync or split preview edit) into the native CM6 Vim editor
 * using only public CM6 APIs, preserving mode, mapping caret/visual/marks/jumplist, and
 * taking a command still going on along (`engine/outsideEdit.ts`). Undo starts afresh
 * after it: a step back over it would take the other device's text out again.
 */
export function applyOutsideVim(view: EditorView, incoming: string, diff: DiffMiddle = wholeMiddle): void {
  const text = incoming.replace(/\r\n?/g, '\n');
  const specs = syncChanges(view.state.doc.toString(), text, diff);
  if (!specs) return;

  const { state } = view;
  const old = state.doc;
  const changes = ChangeSet.of(specs, old.length);
  const doc = changes.apply(old);
  const vim = state.field(vimStateField, false);

  const isInsert = vim ? (vim.mode === 'insert' || vim.mode === 'replace') : false;
  const clampCaret = vim && !isInsert ? (at: number) => onChar(doc, at) : (at: number) => Math.max(0, Math.min(at, doc.length));

  // The question about a backwards range names its lines by number, and they are other lines now.
  const dropped: VimPatch = vim?.pending.waitingFor === 'swap-range' ? { pending: createEmptyPending(), message: null } : {};
  let vimPatch: VimPatch | null = null;
  let selection: EditorSelection;
  let asking: ReturnType<typeof confirmThrough> = null;
  const edit = { doc: old, newDoc: doc, changes };
  const session = vim?.insertSession;
  let endsSelection = false;
  const { tabstop } = vim?.options ?? { tabstop: 4 };
  // Also the one that a selection behind i_CTRL-O goes back to.
  const insertion: VimPatch = session ? { insertSession: insertionThrough(edit, session, state.selection.main.head, tabstop), oneShotLine: vim.oneShotLine && lineAfter(edit, vim.oneShotLine) } : {};

  if (vim?.visual) {
    const vis = vim.visual;
    const leave = endsSelection = touchesSelection(specs, vis, old);
    const [mappedAnchor, mappedHead] = [placeThrough(old, doc, changes, vis.anchor), placeThrough(old, doc, changes, vis.head)];
    const aLine = doc.lineAt(mappedAnchor);
    const hLine = doc.lineAt(mappedHead);
    if (leave) {
      const caretAt = clampCaret(mappedHead);
      selection = EditorSelection.single(caretAt);
      vimPatch = {
        ...insertion,
        mode: 'normal',
        visual: null,
        pending: createEmptyPending(),
        lastVisual: {
          mode: vis.mode,
          startLine: aLine.number,
          startCol: mappedAnchor - aLine.from,
          endLine: hLine.number,
          endCol: mappedHead - hLine.from,
          dollarSticky: vis.dollarSticky,
          desiredCol: desiredColumn(state, vis.head),
        },
      };
    } else {
      selection = EditorSelection.single(mappedHead);
      vimPatch = {
        ...insertion,
        visual: {
          ...vis,
          anchor: mappedAnchor,
          head: mappedHead,
        },
      };
    }
  } else {
    const caret = (at: number) => clampCaret(session ? insertCaret(edit, session, at, tabstop) : placeThrough(old, doc, changes, at));
    selection = EditorSelection.create(
      state.selection.ranges.map((r) => mapRange(changes, r, caret)),
      state.selection.mainIndex,
    );
    asking = vim ? confirmThrough(edit, vim) : null;
    if (asking) selection = EditorSelection.single(asking.head);
    if (vim) vimPatch = { ...asking?.patch, ...insertion, desiredCol: wantedThrough(vim, state.selection.main.head, old, selection.main.head, doc) };
  }

  view.dispatch({
    changes,
    selection,
    annotations: [Transaction.addToHistory.of(false), outside.of(true)],
    effects: vimPatch ? vimStateEffect.of({ ...vimPatch, ...dropped, lineUndo: null }) : [],
  });
  if (asking?.on) askOn(view, asking.on);
  // When the edit ended the question or the selection, the one command behind i_CTRL-O is over.
  if (asking?.on || endsSelection) finishOneShot(view);
}
