import type { ComponentType } from 'react';
import type { Editor } from '@tiptap/core';
import type { IconProps } from './icons';
import { formatInstant } from './intlFormat';
import { shouldFocusEditorOnAction } from './softKeyboard';

/**
 * Editor commands for command mode and the keys, registered by the open note
 * while on screen. An absent entry is not offered (date inserts when read-only).
 */
export const EDITOR_COMMAND_IDS = [
  'find', 'findReplace', 'outline', 'connections', 'markdownView', 'insertDate', 'insertDateTime',
] as const;
export type EditorCommand = (typeof EDITOR_COMMAND_IDS)[number];

export const editorCommands: Partial<Record<EditorCommand, () => void>> = {};

/** Registers a toggle and returns the call that removes it, unless a newer one replaced it. */
export function registerEditorCommand(id: EditorCommand, run: () => void): () => void {
  editorCommands[id] = run;
  return () => {
    if (editorCommands[id] === run) delete editorCommands[id];
  };
}

/** One live toolbar action published by the mounted editor for Ninja. */
export interface LiveEditorAction {
  key: string;
  label: string;
  icon: ComponentType<IconProps>;
  run: () => void;
}

let liveActionsGetter: (() => readonly LiveEditorAction[]) | null = null;

/** Registers the active editor toolbar's live Ninja actions getter (zero churn on transactions). */
export function registerEditorActions(getter: () => readonly LiveEditorAction[]): () => void {
  liveActionsGetter = getter;
  return () => {
    if (liveActionsGetter === getter) liveActionsGetter = null;
  };
}

/** Live editor actions offered in Ninja while an editable note toolbar is mounted. */
export function getLiveEditorActions(): readonly LiveEditorAction[] {
  return liveActionsGetter ? liveActionsGetter() : [];
}

let textInserter: ((text: string) => void) | null = null;

/** Registers the active editable editor's plain-text inserter (rich editor or Markdown source). */
export function registerEditorTextInserter(insert: (text: string) => void): () => void {
  textInserter = insert;
  return () => {
    if (textInserter === insert) textInserter = null;
  };
}

/** True while an editable note editor is mounted and ready to accept inserted text from Ninja. */
export function canInsertEditorText(): boolean {
  return textInserter !== null;
}

/** Inserts plain text (or paragraph blocks separated by blank lines) into the active note editor. */
export function insertEditorPlainText(text: string): boolean {
  if (!textInserter) return false;
  textInserter(text);
  return true;
}

/**
 * Insert plain text (never parsed as Markdown) at the caret. Text split on
 * blank lines (`\n\n`) inserts as separate paragraphs when outside a table cell;
 * single-paragraph text inserts inline at the caret.
 */
export function insertPlainText(editor: Editor, text: string): void {
  const paragraphs = text.split('\n\n').filter(Boolean);
  if (paragraphs.length === 0) return;
  const $from = editor.state.selection.$from;
  let inCell = false;
  for (let d = $from.depth; d > 0; d--) {
    const name = $from.node(d).type.name;
    if (name === 'tableCell' || name === 'tableHeader') {
      inCell = true;
      break;
    }
  }
  const chain = editor.chain();
  const runChain = shouldFocusEditorOnAction(editor.view?.dom) ? chain.focus() : chain;
  if (paragraphs.length === 1 || inCell) {
    runChain.insertContent({ type: 'text', text: paragraphs.join(' ') }).run();
    return;
  }
  runChain
    .insertContent(paragraphs.map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p }] })))
    .run();
}

/**
 * The date, the date and time, or the time, in this device's date settings, at the caret
 * as plain text. A text node, not a string: the editor reads a string as
 * Markdown, and "6. Okt. 2026" is a numbered list there.
 */
export function insertDateText(editor: Editor, style: 'date' | 'dateTime' | 'time'): void {
  const chain = editor.chain();
  (shouldFocusEditorOnAction(editor.view?.dom) ? chain.focus() : chain)
    .insertContent({ type: 'text', text: formatInstant(new Date(), style) })
    .run();
}
