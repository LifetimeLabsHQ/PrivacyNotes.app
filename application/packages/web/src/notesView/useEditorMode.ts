import { useCallback, useRef, useEffect, type RefObject } from 'react';
import type { EditorHandle } from '../Editor';
import type { UserSettings } from '../userSettings';
import { onSourceSurfaceAdded, sourceSurfaceIn } from '../sourceSurface/registry';

/** Where the caret goes once the editor remounts (`caretInOpenEditor`):
 *  in the Markdown view (`source`) or the rich editor, of the note `noteId`,
 *  read from the Markdown view whose root is `view`. */
export type RemountCaret = { source: boolean; at: number; atEnd: boolean; noteId?: string; view?: Element | null };

/**
 * Switching a note between the rich editor and Markdown: flush first, then put the caret back after the remount.
 */
export function useEditorModeSwitch(args: {
  editorRef: RefObject<EditorHandle | null>;
  flushEditingBody: () => void;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  selectedId: string | null;
  refocusAfterRemountRef: RefObject<RemountCaret | null>;
  editorRevision: number;
  /** The open note's scroller, which holds its Markdown view. */
  noteScrollerEl: HTMLElement | null;
  /** The open note's editor mode: leaving one ends the wait for its editor. */
  selectedEditorMode?: 'formatted' | 'markdown';
}) {
  const { editorRef, flushEditingBody, mutateSettings, selectedId, refocusAfterRemountRef, editorRevision, noteScrollerEl, selectedEditorMode } = args;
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
  // every keystroke while actively typing.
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
  // Restore caret after an external remount (unless vim stayed mounted and
  // mapped it in place). Switching notes or modes cancels any pending caret.
  const notePaneRef = useRef(noteScrollerEl);
  notePaneRef.current = noteScrollerEl;
  useEffect(() => {
    const caret = refocusAfterRemountRef.current;
    if (caret === null) return;
    refocusAfterRemountRef.current = null;
    if (caret.noteId !== undefined && caret.noteId !== selectedId) return;
    if (selectedEditorMode && caret.source !== (selectedEditorMode === 'markdown')) return;
    // The new editor builds its view after this effect, so wait for it, a
    // few frames at most. The Markdown view's surface is waited for until
    // the registry announces it in the open note's pane, however late, and
    // then until it is ready.
    let frame = 0;
    let tries = 10;
    let stopped = false;
    let unlisten: (() => void) | null = null;
    const focusWhenReady = () => {
      if (stopped) return;
      if (caret.source) {
        const source = sourceSurfaceIn(notePaneRef.current);
        if (!source) {
          unlisten ??= onSourceSurfaceAdded(focusWhenReady);
          return;
        }
        unlisten?.();
        unlisten = null;
        if (caret.view && source.root.closest('[data-pn-source-view]') === caret.view) return;
        void source.ready.then(() => {
          // A surface replaced or gone while it got ready is left alone.
          if (stopped || sourceSurfaceIn(notePaneRef.current) !== source) return;
          source.focus();
          const length = source.getValue().length;
          const at = caret.atEnd ? length : Math.min(caret.at, length);
          source.setSelection(at, at);
        });
        return;
      }
      const editor = editorRef.current?.getEditor();
      if (editor && !editor.isDestroyed && editor.view.dom.isConnected) {
        editor.commands.focus(caret.atEnd ? 'end' : Math.min(caret.at, editor.state.doc.content.size));
        return;
      }
      if (--tries > 0) frame = requestAnimationFrame(focusWhenReady);
    };
    frame = requestAnimationFrame(focusWhenReady);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      unlisten?.();
    };
  }, [editorRevision, selectedId, selectedEditorMode]);
  return { handleEditorModeChange };
}
