import { useCallback, useRef, useEffect, type RefObject } from 'react';
import type { EditorHandle } from '../Editor';
import type { UserSettings } from '../userSettings';

/**
 * Switching a note between the rich editor and Markdown: flush first, then put the caret back after the remount.
 */
export function useEditorModeSwitch(args: {
  editorRef: RefObject<EditorHandle | null>;
  flushEditingBody: () => void;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  selectedId: string | null;
  refocusAfterRemountRef: RefObject<{ source: boolean; at: number; atEnd: boolean; } | null>;
  editorRevision: number;
}) {
  const { editorRef, flushEditingBody, mutateSettings, selectedId, refocusAfterRemountRef, editorRevision } = args;
  // The global editor-mode setting swaps the open note's editors exactly
  // like the per-note "Show markdown" link, so it needs the same pre-swap
  // flush - the replacement editor mounts from selected.body, which body
  // edits do not update per keystroke. See the toggle onClick in
  // NoteEditorPane.tsx. Shared by both AppearanceSheet mounts.
  const handleEditorModeChange = useCallback((m: 'formatted' | 'markdown') => {
    editorRef.current?.flushPendingSave();
    flushEditingBody();
    mutateSettings((prev) => ({ ...prev, editorMode: m }));
  }, [flushEditingBody, mutateSettings]);

  // Flush pending body edits into React state when the user switches notes.
  // This keeps the notes array current without triggering re-renders on
  // every keystroke while actively typing. Perf fix for #58, #64, #66.
  // The text the editor sent last, for the word count, lives in the pane's
  // editing session (useEditorSession), one per editor mount: a note switch
  // or a remount starts from the note's own body.
  const prevSelectedId = useRef(selectedId);
  useEffect(() => {
    if (prevSelectedId.current !== selectedId) {
      flushEditingBody();
      prevSelectedId.current = selectedId;
    }
  }, [selectedId, flushEditingBody]);
  // A remount means the body was rewritten outside the editor (a tick in the
  // Tasks view, a task action in the "..." menu). Put the caret back.
  useEffect(() => {
    const caret = refocusAfterRemountRef.current;
    if (caret === null) return;
    refocusAfterRemountRef.current = null;
    // The new editor builds its view after this effect, so wait for it, a
    // few frames at most.
    let frame = 0;
    let tries = 10;
    const focusWhenReady = () => {
      if (caret.source) {
        const area = document.querySelector<HTMLTextAreaElement>('textarea[data-pn-source]');
        if (area) {
          area.focus();
          const at = caret.atEnd ? area.value.length : Math.min(caret.at, area.value.length);
          area.setSelectionRange(at, at);
          return;
        }
      } else {
        const editor = editorRef.current?.getEditor();
        if (editor && !editor.isDestroyed && editor.view.dom.isConnected) {
          editor.commands.focus(caret.atEnd ? 'end' : Math.min(caret.at, editor.state.doc.content.size));
          return;
        }
      }
      if (--tries > 0) frame = requestAnimationFrame(focusWhenReady);
    };
    frame = requestAnimationFrame(focusWhenReady);
    return () => cancelAnimationFrame(frame);
  }, [editorRevision]);
  return { handleEditorModeChange };
}
