import { EditorSelection, EditorState, Prec, type Extension, type Text } from '@codemirror/state';
import { Direction, EditorView, type MouseSelectionStyle } from '@codemirror/view';
import { blockColumns, charEndAt, colFromDisplayCol, displayColOf, getVimController, insertLike, lastCharStart, prevCharPos, vimStateEffect, vimStateField, type VisualState } from './engine/index';
import { MODIFIER } from './clipboardRegisters';
import { focusPrompt } from './modeBar';
import { IS_MAC } from './systemKeys';
import { showCaret } from './viewportShim';

/** Where the mouse is: a character, or with `behind` past its line's end (then the last one), and the display column wanted there. */
type Place = { at: number; behind: boolean; col: number };

/**
 * The character under the mouse. CodeMirror answers with the nearest gap
 * between two; vim's block caret stands on the one that was hit.
 */
function placeOf(view: EditorView, event: MouseEvent): Place {
  const { doc } = view.state;
  const x = event.clientX;
  // Under the text is its last line, as in vim.
  const y = Math.max(view.documentTop + 1, Math.min(event.clientY, view.documentTop + view.lineBlockAt(doc.length).bottom - 1));
  const near = view.posAtCoords({ x, y }, false);
  const { from, text } = doc.lineAt(near);
  const cell = view.defaultCharacterWidth || 8;
  if (!text) return { at: from, behind: true, col: Math.max(0, Math.floor((x - (view.coordsAtPos(from)?.left ?? x)) / cell)) };

  const rect = (rel: number) => (rel < text.length ? view.coordsForChar(from + rel) : null);
  const off = (rel: number): number => {
    const r = rect(rel);
    if (!r) return Infinity;
    const otherRow = Math.abs((r.top + r.bottom) / 2 - y) > view.defaultLineHeight / 2;
    return Math.max(r.left - x, x - r.right, 0) + (otherRow ? 1e6 : 0);
  };
  let rel = near - from;
  const before = prevCharPos(text, rel);
  if (rel > 0 && (rel === text.length || off(before) < off(rel))) rel = before;

  const r = rect(rel);
  const end = charEndAt(text, rel);
  const { tabstop } = view.state.field(vimStateField).options;
  const own = displayColOf(text, rel, tabstop);
  if (!r || view.textDirectionAt(from) === Direction.RTL) return { at: from + rel, behind: end === text.length && !!r && x < r.left, col: own };
  // Behind the end the count starts there: a font may draw a wide character narrower than its two cells.
  const next = displayColOf(text, end, tabstop);
  const cells = (left: number) => Math.max(0, Math.floor((x - left) / cell));
  return end === text.length && x >= r.right
    ? { at: from + rel, behind: true, col: next + cells(r.right) }
    : { at: from + rel, behind: false, col: Math.min(own + cells(r.left), next - 1) };
}

/** The end that stays when Shift+click moves a selection's nearer one to `to`, as vim picks it: of a block the corner across. */
function endKept({ doc }: EditorState, visual: VisualState, { at: to, col }: Place, tabstop: number): number {
  const { anchor, head } = visual;
  const [lo, hi] = anchor < head ? [anchor, head] : [head, anchor];
  if (visual.mode === 'visual-block') {
    const { left, right } = blockColumns(doc, { ...visual, dollarSticky: false }, tabstop);
    const [first, last] = [doc.lineAt(lo), doc.lineAt(hi)];
    const { from, text } = doc.lineAt(to).number >= Math.floor((first.number + last.number) / 2) ? first : last;
    return from + colFromDisplayCol(text, col * 2 > left + right ? left : right, tabstop, false);
  }
  if (to <= lo) return hi;
  if (to >= hi) return lo;
  const [a, b, c] = [lo, to, hi].map((pos) => doc.lineAt(pos)) as [ReturnType<Text['lineAt']>, ReturnType<Text['lineAt']>, ReturnType<Text['lineAt']>];
  const lines = b.number - a.number - (c.number - b.number);
  if (lines !== 0) return lines > 0 ? lo : hi;
  return a.number === c.number ? (to - lo > hi - to ? lo : hi) : (to - b.from) * 2 < lo - a.from + hi - c.from ? hi : lo;
}

/** The kind of selection the last press of the mouse began, while the button is down. */
const kinds = new WeakMap<EditorView, VisualState['mode']>();

/** The kind of visual mode a selection made outside vim gets: the mouse's own, or the one that is on. */
export function selectionKind(view: EditorView): VisualState['mode'] {
  return kinds.get(view) ?? view.state.field(vimStateField).visual?.mode ?? 'visual';
}

/**
 * Clicks and drags in normal and visual mode go by whole characters, both ends
 * included. Three clicks take lines and four a block, as in vim; two are left
 * to CodeMirror, and so is all of insert mode.
 */
function vimMouse(view: EditorView, event: MouseEvent): MouseSelectionStyle | null {
  kinds.delete(view);
  const vim = view.state.field(vimStateField, false);
  const clicks = ((event.detail || 1) - 1) % 4 + 1;
  if (!vim || event.button !== 0 || clicks === 2 || insertLike(vim.mode)) return null;

  const first = placeOf(view, event);
  let fixed = !event.shiftKey ? first.at : vim.visual ? endKept(view.state, vim.visual, first, vim.options.tabstop) : view.state.selection.main.head;
  let selects = event.shiftKey || clicks > 2;
  let moved = event.shiftKey;
  if (clicks > 2) kinds.set(view, clicks === 3 ? 'visual-line' : 'visual-block');
  if (!selects) {
    // The column clicked is the one `j` and `k` keep to, also past the line's end. After the click itself.
    queueMicrotask(() => {
      const now = view.state.field(vimStateField, false);
      if (now?.mode === 'normal' && view.state.selection.main.head === first.at) view.dispatch({ effects: vimStateEffect.of({ desiredCol: first.col }) });
    });
  }
  /** What the mouse left when it was last looked at, and where it was. */
  let was: { vim: unknown; head: number; x: number; y: number } | null = null;
  /** Called last, so that the click or the selection has reached vim by then. */
  const remember = ({ clientX: x, clientY: y }: MouseEvent) => queueMicrotask(() => {
    was = { vim: view.state.field(vimStateField, false), head: view.state.selection.main.head, x, y };
  });
  return {
    get(now) {
      const { doc, selection } = view.state;
      let key = false;
      const { mode, visual } = view.state.field(vimStateField);
      if (was && (was.vim !== view.state.field(vimStateField) || was.head !== selection.main.head)) {
        // A key came while the button is down. As in vim what it did stands until the mouse is
        // over another character, and then the drag goes on from the caret or what is selected.
        const still = Math.abs(now.clientX - was.x) < view.defaultCharacterWidth && Math.abs(now.clientY - was.y) < view.defaultLineHeight;
        if (still || insertLike(mode)) return selection;
        key = true;
        kinds.delete(view);
        fixed = visual ? visual.anchor : selection.main.head;
        selects = true;
      }
      const { at, behind, col } = placeOf(view, now);
      // A wide character, a tab and what is behind a line have more than one column to move over.
      moved ||= at !== first.at || col !== first.col;
      if (!selects && !moved) {
        remember(now);
        return EditorSelection.single(at);
      }
      selects = true;
      const behindOf = (pos: number) => {
        const { from, to, text } = doc.lineAt(pos);
        return pos < to ? from + charEndAt(text, pos - from) : Math.min(doc.length, to + 1);
      };
      const head = behind && moved ? doc.lineAt(at).to : at;
      // The editor's own selection has no place for an end behind the last line, or on it when it is empty.
      queueMicrotask(() => {
        const ctrl = getVimController(view);
        // A `d` typed with the button down is given up: behind the selection it would wait for the next key and delete.
        if (key) ctrl?.endCommand(true);
        ctrl?.selectFromTo(fixed, head, selectionKind(view), col);
      });
      remember(now);
      return head >= fixed ? EditorSelection.single(fixed, behindOf(head)) : EditorSelection.single(behindOf(fixed), head);
    },
    update(update) {
      // Not `true`: CodeMirror would select again, over the text that is now under the mouse.
      if (update.docChanged) fixed = update.changes.mapPos(fixed);
      return false;
    },
  };
}

/** A browser leaves dropped text selected, so that the next key would change it. In vim the caret is behind it. */
const behindDrop = EditorView.updateListener.of(({ view, state, transactions }) => {
  const { to, empty } = state.selection.main;
  const ctrl = getVimController(view);
  if (!ctrl || empty || !transactions.some((tr) => tr.isUserEvent('input.drop') || tr.isUserEvent('move.drop'))) return;
  ctrl.exitVisual();
  const line = state.doc.lineAt(to);
  const past = to === line.to && line.length > 0 && !insertLike(ctrl.getState().mode);
  view.dispatch({ selection: EditorSelection.cursor(past ? line.from + lastCharStart(line.text) : to) });
});

/** The mouse in the text, as vim takes it. A press ends a half typed command and, without Shift, visual mode. */
export function vimPointer(): Extension {
  /** The button is down after two clicks, which CodeMirror selects by itself, and a key has ended that. */
  let twice = false;
  let ended = false;
  return [
    EditorState.transactionFilter.of((tr) => (ended && tr.isUserEvent('select.pointer') ? [] : tr)),
    EditorView.mouseSelectionStyle.of(vimMouse),
    // One caret: vim has no second.
    EditorView.clickAddsSelectionRange.of(() => false),
    behindDrop,
    Prec.highest(EditorView.domEventHandlers({
      mousedown(event, view) {
        const ctrl = getVimController(view);
        if (!ctrl) return false;
        const { prompt, confirmActive } = ctrl.getState();
        if (prompt || confirmActive) {
          // Vim takes no click in the text while a command line or a question is open.
          event.preventDefault();
          focusPrompt(view);
          return true;
        }
        if (event.button !== 0 || (IS_MAC && event.ctrlKey)) return false;
        ctrl.endCommand(event.shiftKey);
        twice = event.detail % 4 === 2;
        ended = false;
        const released = () => {
          twice = false;
          kinds.delete(view);
          if (getVimController(view)?.getState().visual) showCaret(view, true);
        };
        view.dom.ownerDocument.addEventListener('mouseup', released, { once: true });
        return false;
      },
    })),
    EditorView.domEventObservers({
      keydown(event) {
        if (twice && !MODIFIER.test(event.key)) ended = true;
      },
    }),
  ];
}
