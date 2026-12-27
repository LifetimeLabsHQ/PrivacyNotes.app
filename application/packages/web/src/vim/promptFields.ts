import type { EditorView } from '@codemirror/view';

/** The field of each editor's open prompt or question. One that is closed is taken out: it still has what was typed. */
export const promptFields = new WeakMap<EditorView, HTMLInputElement>();
