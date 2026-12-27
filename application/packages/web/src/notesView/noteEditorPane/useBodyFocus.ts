import { useCallback, useEffect, useRef } from 'react';
import type { MarkdownSourceHandle } from '../../MarkdownSourceEditor';
import type { useEditorSession } from '../../useNoteEditing';
import { APP_KEYS, matchesKey } from '../../shortcutMatch';
import { registerEditorCommand } from '../../editorCommands';
import { jumpSource } from '../../search/searchMode';
import type { NoteEditorPaneProps } from './types';
import type { useTextViews } from './useTextViews';

/**
 * Where the keys go: the Markdown source handle, Tab from the title or the tag row into the body or the first
 * field, Mod+Shift+M, and the save that runs before the "..." menu reads the note.
 */
export function useBodyFocus(args: Pick<NoteEditorPaneProps,
    'selectedEditorMode' | 'selected' | 'editorRevision' | 'showNoteOptions'
  >
  & Pick<NoteEditorPaneProps['paneRefs'], 'editorRef'>
  & Pick<ReturnType<typeof useTextViews>, 'canSwitchEditorMode' | 'toggleEditorMode' | 'sourceRef'>
  & {
    props: NoteEditorPaneProps;
    session: ReturnType<typeof useEditorSession>;
  }) {
  const {
    props, selectedEditorMode, selected, editorRevision, editorRef, canSwitchEditorMode, toggleEditorMode, showNoteOptions, session,
    sourceRef,
  } = args;
  const idle = props.focused === false;
  const focusSource = useRef<string | null>(null);
  const setSourceHandleRef = useRef(props.templates?.setSourceHandle);
  setSourceHandleRef.current = props.templates?.setSourceHandle;
  // The focused side's source view is also where a search-by-meaning hit jumps (search/searchMode.ts).
  const bindSourceRef = useCallback((handle: MarkdownSourceHandle | null) => {
    sourceRef.current = handle;
    if (idle) return;
    setSourceHandleRef.current?.(handle);
    jumpSource.current = handle;
  }, [idle, sourceRef]);
  useEffect(() => {
    const requested = focusSource.current;
    focusSource.current = null;
    if (!idle && selectedEditorMode === 'markdown') {
      const handle = sourceRef.current;
      // Vim inherits focus from the textarea only if it still has it when the chunk loads.
      if (requested === selected.id && document.activeElement === document.body) handle?.focus();
      setSourceHandleRef.current?.(handle);
      // Side by side, the side that takes the focus takes the jump too, after any ref the other side let go.
      jumpSource.current = handle;
      const pending = props.templates?.consumePendingCursor(selected.id);
      if (pending) handle?.setCursor(pending.offset);
      return () => {
        setSourceHandleRef.current?.(null);
        if (jumpSource.current === handle) jumpSource.current = null;
      };
    }
    if (!idle) {
      setSourceHandleRef.current?.(null);
      jumpSource.current = null;
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idle, selected.id, selectedEditorMode, editorRevision, sourceRef]);
  // Tab from the title or the tag field lands in whichever body is mounted.
  // False when none is, so the caller lets the browser's own Tab run.
  const focusBody = () =>
    (selectedEditorMode === 'markdown' ? sourceRef.current?.focus() : editorRef.current?.focus()) ?? false;
  // A contact, bookmark or vault item has fields instead of a body: Tab goes
  // to the first text field after the tag row, past the photo button. With
  // no field open (a vault item in view mode) the browser's own Tab runs.
  const structuredColRef = useRef<HTMLDivElement | null>(null);
  const focusFirstField = () => {
    const from = document.activeElement;
    const field = [...(structuredColRef.current?.querySelectorAll<HTMLElement>(
      'input:not([type=file]):not([type=hidden]):not([type=checkbox]):not([type=radio]):not([disabled]), textarea:not([disabled])',
    ) ?? [])].find((el) => !!from && !!(from.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
    field?.focus();
    return !!field;
  };
  // Mod+Shift+M flips the open note between the two views, wherever the focus
  // is, on the notes that offer the switch.
  const markdownKeyRef = useRef<(() => void) | null>(null);
  markdownKeyRef.current = canSwitchEditorMode && !idle ? () => {
    if (selectedEditorMode !== 'markdown') focusSource.current = selected.id;
    toggleEditorMode();
  } : null;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!markdownKeyRef.current || !matchesKey(e, APP_KEYS.markdownView)) return;
      e.preventDefault();
      markdownKeyRef.current();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(
    () => (canSwitchEditorMode && !idle ? registerEditorCommand('markdownView', () => markdownKeyRef.current?.()) : undefined),
    [canSwitchEditorMode, idle],
  );
  // The "..." menu reads the typed text from the session. Its "last edited"
  // stamp waits in the keystroke buffer with the text, so opening the menu
  // writes the editor's save delay and empties the buffer: Details shows the
  // stamp the row holds, and the write that lands after it brings the new one.
  useEffect(() => {
    if (!showNoteOptions) return;
    editorRef.current?.flushPendingSave();
    session.flush();
  }, [showNoteOptions]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    idle, bindSourceRef, focusBody, structuredColRef, focusFirstField,
  };
}
