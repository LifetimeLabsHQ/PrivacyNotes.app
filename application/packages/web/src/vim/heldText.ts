import { ChangeSet, EditorSelection, Prec, type EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { getVimController, passing, vimStateField } from './engine/index';
import { awaitsCharacter } from './optionalKeys';

/**
 * What an input method writes where a character is a key to vim and no text: in
 * normal, visual and replace mode, or after `<C-v>` or `<C-r>`. The browser has
 * to show it in the text while it is composed; then it is taken out again and
 * its characters go to vim, as they reach it in a terminal.
 */
type Held = { state: EditorState; changes: ChangeSet; composed: string | null };
const held = new WeakMap<EditorView, Held>();

function takesKeys(view: EditorView): boolean {
  const vim = view.state.field(vimStateField, false);
  return !!vim && (vim.mode !== 'insert' || awaitsCharacter(vim.insertSession));
}

/** The editor without the text an input method shows in it for now: places for the app are places in that note. */
export const noteState = (view: EditorView): EditorState => held.get(view)?.state ?? view.state;
export const noteText = (view: EditorView): string => noteState(view).doc.toString();

/** Takes out what an input method has shown so far. For an edit from outside vim, which counts on the note as it is. */
export function dropHeldText(view: EditorView): void {
  const h = held.get(view);
  if (!h) return;
  held.delete(view);
  view.dispatch({ changes: h.changes.invert(h.state.doc), selection: h.state.selection, annotations: passing.of(true), filter: false });
}

function finish(view: EditorView): void {
  const composed = held.get(view)?.composed;
  if (composed === undefined || composed === null) return;
  dropHeldText(view);
  const ctrl = getVimController(view);
  for (const char of composed) ctrl?.handleKey(char);
}

export function heldText(): Extension {
  /** What the browser said its last edit was. */
  const kinds = new WeakMap<EditorView, string>();
  return [
    Prec.highest(EditorView.domEventObservers({
      keydown(_event, view) { finish(view); },
      compositionstart(_event, view) {
        finish(view);
        if (!takesKeys(view) || held.has(view)) return;
        const { state } = view;
        const { doc, selection } = state;
        held.set(view, { state, changes: ChangeSet.empty(doc.length), composed: null });
        // CodeMirror and the browser would write over a selection made with the mouse.
        if (!selection.main.empty) view.dispatch({ selection: EditorSelection.cursor(selection.main.head), annotations: passing.of(true) });
      },
      compositionend(event, view) {
        const h = held.get(view);
        if (!h) return;
        h.composed = event.data;
        // After CodeMirror has read the last of it from the page.
        setTimeout(() => finish(view));
      },
      beforeinput(event, view) { kinds.set(view, event.inputType); },
    })),
    EditorView.inputHandler.of((view, _from, _to, text, insert) => {
      const h = held.get(view);
      if (h) {
        const { changes, selection } = insert();
        h.changes = h.changes.compose(changes);
        view.dispatch({ changes, selection, annotations: passing.of(true), filter: false });
        return true;
      }
      if (!takesKeys(view) || !/^insert(?:Text|CompositionText|FromComposition)$/.test(kinds.get(view) ?? '')) return false;
      // A character from elsewhere (the system's picker) is a key as well; longer text is no command.
      if ([...text].length === 1) queueMicrotask(() => getVimController(view)?.handleKey(text));
      return true;
    }),
  ];
}
