import type { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { beginUndoGroup, endUndoGroup, vimStateEffect, vimStateField } from './state';

/** What follows a command that waits. `before` is that command's own work, with all that stands nearer to it. */
export type Rest = (before: () => void) => void;

/** Ends the undo step that goes on behind a wait: what comes next was typed on its own. */
export function endStep(view: EditorView): void {
  if (view.state.field(vimStateField).undoGroupDepth !== 1) return;
  endUndoGroup(view);
  beginUndoGroup(view);
}

/** Commands that wait for the clipboard, and what is left of the mappings, macros and command lines they stand in. */
export class Pause {
  /** From the inside out. */
  readonly rest: Rest[] = [];
  /** The note when the wait began, and whether the undo step at work had a change in it by then. */
  private doc!: Text;
  private changed!: boolean;

  constructor(private readonly view: EditorView) {
    this.note();
  }

  /** Does the work of one command and, when it is the `last`, the rest. It is one undo step with what was done before the wait. */
  end(work: () => void, last: boolean): void {
    const { view, rest } = this;
    if (last && rest.length === 0 && !this.changed) return work();
    beginUndoGroup(view);
    // After an edit that came meanwhile it is a step of its own.
    if (this.changed && this.doc === view.state.doc) view.dispatch({ effects: vimStateEffect.of({ undoGroupStarted: true }) });
    try {
      (last ? rest.reduce<() => void>((before, next) => () => next(before), work) : work)();
    } finally {
      this.note();
      endUndoGroup(view);
    }
  }

  private note(): void {
    this.doc = this.view.state.doc;
    this.changed = this.view.state.field(vimStateField).undoGroupStarted;
  }
}
