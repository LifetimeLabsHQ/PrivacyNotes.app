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

export type EditorCommandScope = 'private' | 'shared';

export const editorCommands: Partial<Record<EditorCommand, () => void>> = {};
const sharedEditorCommands: Partial<Record<EditorCommand, () => void>> = {};

function commandBucket(scope: EditorCommandScope): Partial<Record<EditorCommand, () => void>> {
  return scope === 'shared' ? sharedEditorCommands : editorCommands;
}

export function getEditorCommand(id: EditorCommand, scope: EditorCommandScope = 'private'): (() => void) | undefined {
  return commandBucket(scope)[id];
}

/** Registers a toggle in its workspace scope and returns the call that removes it, unless replaced. */
export function registerEditorCommand(id: EditorCommand, run: () => void, scope: EditorCommandScope = 'private'): () => void {
  const bucket = commandBucket(scope);
  bucket[id] = run;
  return () => {
    if (bucket[id] === run) delete bucket[id];
  };
}

/** One live toolbar action published by the mounted editor for Ninja. */
export interface LiveEditorAction {
  key: string;
  label: string;
  icon: ComponentType<IconProps>;
  run: () => void;
}

type CaptureSelection = () => () => boolean;
type ToolbarOwner = { actions: () => readonly LiveEditorAction[]; capture: CaptureSelection };
const toolbars: Record<EditorCommandScope, ToolbarOwner | null> = { private: null, shared: null };

export function registerEditorActions(
  actions: () => readonly LiveEditorAction[],
  capture: CaptureSelection,
  scope: EditorCommandScope = 'private',
): () => void {
  const owner: ToolbarOwner = { actions, capture };
  toolbars[scope] = owner;
  return () => { if (toolbars[scope] === owner) toolbars[scope] = null; };
}

// Ninja can hold a row after its pane lost focus or the selection changed.
export function getLiveEditorActions(scope: EditorCommandScope = 'private'): readonly LiveEditorAction[] {
  const owner = toolbars[scope];
  if (!owner) return [];
  const current = owner.capture();
  return owner.actions().map((action) => ({
    ...action,
    run: () => { if (owner === toolbars[scope] && current()) action.run(); },
  }));
}

type InserterOwner = { insert: (text: string) => void; capture: CaptureSelection };
const textInserters: Record<EditorCommandScope, InserterOwner | null> = { private: null, shared: null };

export function registerEditorTextInserter(
  insert: (text: string) => void,
  capture: CaptureSelection,
  scope: EditorCommandScope = 'private',
): () => void {
  const owner: InserterOwner = { insert, capture };
  textInserters[scope] = owner;
  return () => { if (textInserters[scope] === owner) textInserters[scope] = null; };
}

export function captureEditorInsertion(scope: EditorCommandScope = 'private') {
  const owner = textInserters[scope];
  if (!owner) return null;
  const current = owner.capture();
  return (text: string) => {
    if (owner !== textInserters[scope] || !current()) return false;
    owner.insert(text);
    return true;
  };
}

export function insertEditorPlainText(text: string, target = captureEditorInsertion('private')): boolean {
  return target?.(text) ?? false;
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
