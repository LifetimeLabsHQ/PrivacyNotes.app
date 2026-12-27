import { useCallback, useEffect, useRef } from 'react';
import type { Editor as TipTapEditor, EditorEvents } from '@tiptap/react';
import { cleanMarkdownForSave, REWRITE_META } from './editorCleanup';
import { stashPendingEdit } from './flushStash';
import { isWipeSignOutActive } from './liveSignIn';
import { writeDocCacheFromEditor } from './editorDocCache';
import { holdPending, noteEdited, settlePending, type PendingHold } from './editorMergeGuard';

/** Cancel the save still waiting (a debounce, or a large note's frame) and
 *  say whether there was one, so the caller serializes in its place. */
function takePendingSave(debounceRef: { current: number | null }, frameRef: { current: number | null }): boolean {
  const pending = debounceRef.current !== null || frameRef.current !== null;
  if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
  if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
  debounceRef.current = null;
  frameRef.current = null;
  return pending;
}

function useFlushOnExitEffects(
  editor: TipTapEditor | null,
  debounceRef: { current: number | null },
  frameRef: { current: number | null },
  onChangeRef: { current: (markdown: string) => void },
  noteIdRef: { current: string | undefined },
  hold: PendingHold,
  editorKey?: string,
) {
  // On unmount, flush a pending change (debounce or a large note's frame) so
  // switching notes mid-type loses nothing; handleBodyChange writes by note ID.
  // Serialize NOW at every size: TipTap tears the editor down on a 1 ms timer
  // that empties its storage, so a deferred flush finds nothing. Pinned by
  useEffect(() => {
    const editorInstance = editor;
    return () => {
      try {
        if (!takePendingSave(debounceRef, frameRef) || !editorInstance) return;
        if (isWipeSignOutActive()) return;
        try {
          const md = cleanMarkdownForSave(editorInstance.storage.markdown.getMarkdown());
          onChangeRef.current(md);
          writeDocCacheFromEditor(noteIdRef.current, md, editorInstance);
        } catch { /* editor already destroyed */ }
      } finally {
        settlePending(hold, debounceRef, frameRef);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // Flush pending debounce on tab close or hide so edits aren't lost.
  // Covers the ~300ms window between last keystroke and debounce resolve.
  useEffect(() => {
    if (!editor) return;
    const flush = () => {
      try {
        if (takePendingSave(debounceRef, frameRef)) {
          if (isWipeSignOutActive()) return;
          const md = cleanMarkdownForSave(editor.storage.markdown.getMarkdown());
          // Synchronous last-chance copy FIRST: the onChange save path is
          // async and a closing tab dies before its IndexedDB write
          // commits. reconcileFlushStash() folds this back in at next boot.
          if (noteIdRef.current) stashPendingEdit(noteIdRef.current, md, editorKey);
          onChangeRef.current(md);
          writeDocCacheFromEditor(noteIdRef.current, md, editor);
        }
      } finally {
        settlePending(hold, debounceRef, frameRef);
      }
    };
    // beforeunload must be synchronous (page is closing, async won't fire).
    const onBeforeUnload = () => flush();
    // visibilitychange (tab hide) can defer for large docs - the tab is
    // hidden so a brief delay is invisible to the user.
    const onVisibilityChange = () => {
      if (!document.hidden) return;
      if (editor.state.doc.content.size > 150_000) {
        setTimeout(flush, 0);
      } else {
        flush();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [editor, editorKey]);
}

/**
 * How long an edit waits for a pause in typing, by the note's size: its
 * ProseMirror size for the save, its Markdown length for the Markdown view's
 * preview (about the same number). Large notes get more room.
 */
export function editDelay(size: number): number {
  return size > 500_000 ? 5000
    : size > 150_000 ? 2000
    : size > 50_000 ? 600
    : 300;
}

export function useDebouncedMarkdownSave({
  onChange,
  readOnly,
  noteId,
  editorKey,
  mergeGuardId,
}: {
  /** Retained for caller symmetry with Editor; Editor is uncontrolled and keyed per mount. */
  value?: string;
  onChange: (markdown: string) => void;
  readOnly: boolean;
  /** Enables the synchronous flush stash on tab close - see flushStash.ts. */
  noteId?: string;
  editorKey?: string;
  /** The note this editor shows, for the sync's merge guard only, when
   *  `noteId` is left out (the Markdown view's preview). */
  mergeGuardId?: string;
}) {
  const debounceRef = useRef<number | null>(null);
  /** A large note's save that waits for the next frame (see onUpdate). */
  const frameRef = useRef<number | null>(null);
  // Stable ref for onChange - used by beforeunload/visibilitychange listeners
  // to avoid stale closures.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const noteIdRef = useRef(noteId);
  noteIdRef.current = noteId;
  // This editor's entry in the list of notes with typing not saved yet.
  const holdRef = useRef<PendingHold>({ token: Symbol('pendingSave'), noteId: undefined });
  const guardId = noteId ?? mergeGuardId;
  // Suppress onUpdate during TipTap's initial content parse only. Editor is
  // uncontrolled and keyed by noteId + editorRevision, so `value` prop updates
  // from flushEditingBody() at sync start do not re-parse the doc and must not
  // re-arm this guard (re-arming dropped keystrokes typed in that frame).
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = false;
    const id = requestAnimationFrame(() => { mountedRef.current = true; });
    return () => cancelAnimationFrame(id);
  }, []);

  const onUpdate = ({ editor, transaction, appendedTransactions }: EditorEvents['update']) => {
    if (readOnly) return;
    // The file picker can finish before the first frame. Its inserted link
    // is an edit even while initial parse normalization is suppressed.
    if (!mountedRef.current && !transaction.getMeta('pnFileAttachment')) return;
    // TipTap's setEditable also emits an update, with an empty transaction.
    // Turning read-only off is not an edit: a save here would rewrite the
    // body in the editor's own form and bump the note's "Modified" date. A
    // real update always changed the document.
    if (!transaction.docChanged && !appendedTransactions.some((tr) => tr.docChanged)) return;
    // A rewrite its caller wrote to the row (replaceBodyUndoably) is a load:
    // saving the editor's own Markdown of it would rewrite the row unasked.
    if (transaction.getMeta?.(REWRITE_META)) return;
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    const docSize = editor.state.doc.content.size;
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      const save = () => {
        try {
          const md = cleanMarkdownForSave(editor.storage.markdown.getMarkdown());
          onChangeRef.current(md);
          writeDocCacheFromEditor(noteIdRef.current, md, editor);
        } finally {
          settlePending(holdRef.current, debounceRef, frameRef);
        }
      };
      // For very large docs, yield to the main thread before the
      // expensive getMarkdown() serialization so pending input events
      // and paints aren't blocked. requestAnimationFrame lets the
      // browser finish its current frame first. The unmount flush
      // takes over a frame still waiting.
      if (docSize > 150_000) {
        if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
        frameRef.current = requestAnimationFrame(() => {
          frameRef.current = null;
          save();
        });
      } else {
        save();
      }
    }, editDelay(docSize));
    holdPending(holdRef.current, guardId);
    if (guardId !== undefined) noteEdited(guardId);
  };

  const useFlushOnExit = (editor: TipTapEditor | null) =>
    useFlushOnExitEffects(editor, debounceRef, frameRef, onChangeRef, noteIdRef, holdRef.current, editorKey);

  // Synchronous flush for callers that swap the editor out in the SAME
  // event (the Formatted/Markdown mode toggle): the unmount flush above runs
  // after the replacement editor rendered from stale parent state. No
  // large-doc deferral on purpose: the body must exist before the re-render.
  const flushNow = useCallback((editor: TipTapEditor) => {
    try {
      if (!takePendingSave(debounceRef, frameRef)) return;
      const md = cleanMarkdownForSave(editor.storage.markdown.getMarkdown());
      onChangeRef.current(md);
      writeDocCacheFromEditor(noteIdRef.current, md, editor);
    } finally {
      settlePending(holdRef.current, debounceRef, frameRef);
    }
  // Everything read inside is a ref - stable by contract.
  }, []);

  return { onUpdate, useFlushOnExit, flushNow };
}
