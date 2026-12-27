import { useCallback, useEffect, useImperativeHandle, useRef, type ForwardedRef } from 'react';
import type { Editor as TipTapEditor } from '@tiptap/react';
import { findHeadingPos, headingCaretPos, headingPosByCode } from './noteHeadings';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { splitIndex } from './noteSplit';
import { requestAttachmentRename } from './EncryptedAttachment';
import { locateSourceTask } from './tasks/extract';
import { openFoldsAt } from './editorFolds';
import { setSearchQuery, getSearchInfo, clearSearch } from './editorSearch';
import type { useEditorPanels } from './useEditorPanels';
import type { useDebouncedMarkdownSave } from './useDebouncedMarkdownSave';
import { cleanMarkdownForSave, replaceBodyUndoably } from './editorCleanup';
import type { EditorHandle } from './editorTypes';
import { registerDevEditor } from './devInspect';

/** Fills `ref` with the handle; returns nothing. */
export function useEditorHandle(ref: ForwardedRef<EditorHandle>, {
  editor,
  toggleFind,
  toggleReplace,
  openFindWith,
  closeSeededFind,
  preview,
  readOnly,
  flushNow,
}: {
  editor: TipTapEditor;
  toggleFind: ReturnType<typeof useEditorPanels>['toggleFind'];
  toggleReplace: ReturnType<typeof useEditorPanels>['toggleReplace'];
  openFindWith: ReturnType<typeof useEditorPanels>['openFindWith'];
  closeSeededFind: ReturnType<typeof useEditorPanels>['closeSeededFind'];
  preview: boolean;
  readOnly: boolean;
  flushNow: ReturnType<typeof useDebouncedMarkdownSave>['flushNow'];
}) {
  const readDevEditor = () => {
    if (!editor) return null;
    const destroyed = editor.isDestroyed;
    const ser = !destroyed
      ? (editor.storage.markdown as { serializer?: { serialize(content: ProseMirrorNode): string } } | undefined)?.serializer
      : undefined;
    const markdown = !destroyed && ser ? cleanMarkdownForSave(ser.serialize(editor.state.doc)) : null;
    const sel = !destroyed ? editor.state.selection : null;
    return {
      preview,
      readOnly,
      destroyed,
      editable: !destroyed && editor.isEditable,
      selection: sel ? { from: sel.from, to: sel.to, empty: sel.empty } : null,
      doc: destroyed ? null : editor.getJSON(),
      markdown,
    };
  };
  const devEditorRef = useRef(readDevEditor);
  devEditorRef.current = readDevEditor;
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    return registerDevEditor(() => devEditorRef.current());
  }, []);

  /**
   * Bring the node at the position `find` returns into view and flash it.
   * Shared by the Files pillar's jump and rename and by a note-link to a
   * heading. Best effort: it runs on animation frames, which a hidden or
   * throttled tab never delivers, so no caller may depend on it finishing.
   */
  const revealNode = useCallback((
    find: () => number,
    block: ScrollLogicalPosition,
    onMissing?: () => void,
  ) => {
    if (!editor) return;
    // Defer a frame before resolving the position: NodeView portals may
    // not be in the DOM yet, and the post-parse normalization plugins
    // (TrailingParagraph, MediaGapCleaner) can shift positions right
    // after mount, so a position captured now goes stale.
    requestAnimationFrame(() => {
      if (editor.isDestroyed) return;
      const found = find();
      if (found < 0) { onMissing?.(); return; }
      // A target inside a folded section is drawn first, or there is
      // nothing to scroll to.
      openFoldsAt(editor.view, found);
      const dom = editor.view.nodeDOM(found);
      if (!(dom instanceof HTMLElement)) return;
      // Keep the target centered until layout settles: on a freshly
      // mounted note the NodeView chips hydrate asynchronously, so a
      // single scrollIntoView lands correctly and is then pushed away
      // as the content above the target grows. Re-center every frame
      // until the target's position is stable, then flash.
      const start = performance.now();
      let lastTop = Number.NaN;
      let stableFrames = 0;
      const step = () => {
        if (editor.isDestroyed || !dom.isConnected) return;
        const top = dom.getBoundingClientRect().top;
        if (Math.abs(top - lastTop) < 1) stableFrames++;
        else stableFrames = 0;
        lastTop = top;
        dom.scrollIntoView({ block, inline: 'nearest', behavior: 'instant' });
        if (stableFrames >= 5 || performance.now() - start > 1200) {
          // Remove + reflow so a repeat jump to the same file re-flashes.
          dom.classList.remove('pn-file-flash');
          void dom.offsetWidth;
          dom.classList.add('pn-file-flash');
          window.setTimeout(() => dom.classList.remove('pn-file-flash'), 1700);
          return;
        }
        requestAnimationFrame(step);
      };
      step();
    });
  }, [editor]);

  /** Centre the attachment chip or image whose `pn:file/` or `pn:img/` ref
   *  holds `uuid` and flash it. */
  const revealFileNode = useCallback((uuid: string) => {
    if (!editor) return;
    revealNode(() => {
      let found = -1;
      editor.state.doc.descendants((node, pos) => {
        if (found >= 0) return false;
        if (node.type.name !== 'attachment' && node.type.name !== 'image') return true;
        const src = node.attrs['src'] as string | null;
        if (src && src.includes(uuid)) {
          found = pos;
          return false;
        }
        return true;
      });
      return found;
    }, 'center');
  }, [editor, revealNode]);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => editor?.commands.focus() ?? false,
      toggleFind,
      toggleReplace,
      scrollToFile: (uuid: string) => {
        revealFileNode(uuid);
      },
      scrollToTask: (target) => {
        revealNode(() => {
          const location = locateSourceTask(target, cleanMarkdownForSave(editor.storage.markdown.getMarkdown()));
          if (!location) return -1;
          let count = 0;
          let found = -1;
          editor.state.doc.descendants((node, pos) => {
            if (node.type.name !== 'taskItem') return;
            if (count++ === location.index && node.attrs.checked === target.task.checked) found = pos;
          });
          return count === location.count ? found : -1;
        }, 'center');
      },
      scrollToHeading: (heading: string, onMissing?: () => void) => {
        if (!editor) return;
        revealNode(() => {
          const pos = findHeadingPos(editor.state.doc, heading);
          // The caret goes to the heading's start, so typing continues there
          // and not wherever the note was last left.
          if (pos >= 0) editor.commands.setTextSelection(headingCaretPos(editor.state.doc, pos));
          return pos;
        }, 'start', onMissing);
      },
      scrollToHeadingCode: (itemId: string, code: string) => {
        if (!editor) return;
        revealNode(() => {
          const pos = headingPosByCode(editor.state.doc, itemId, code);
          if (pos >= 0) editor.commands.setTextSelection(headingCaretPos(editor.state.doc, pos));
          return pos;
        }, 'start');
      },
      startRenameFile: (uuid: string) => {
        // The name is written by the chip inside the live editor, never by
        // rewriting the note body from a list. Centring the chip is a
        // separate, best-effort courtesy: it runs on animation frames, which
        // a hidden or throttled tab never delivers, and the field must open
        // either way. The field autofocuses, which brings it into view on
        // its own.
        revealFileNode(uuid);
        requestAttachmentRename(uuid);
      },
      highlightSearch: (candidates: string[], opts?: { exactTag?: boolean }) => {
        if (!editor || preview || editor.isDestroyed) return;
        // Synchronous, unlike scrollToFile: the match list is computed from
        // the ProseMirror document, which is complete once the editor exists,
        // and the bar scrolls to the current hit itself. A deferred frame
        // would also never fire in a hidden tab.
        const exactTag = Boolean(opts?.exactTag);
        for (const candidate of candidates) {
          setSearchQuery(editor.view, candidate, false, exactTag);
          if (getSearchInfo(editor.view).total > 0) {
            openFindWith(candidate, exactTag);
            return;
          }
        }
        // The index folds what the editor does not (Arabic diacritics, for
        // one), so a word it matched can be absent from the text as written.
        // No bar beats a bar that opens on a red 0/0.
        clearSearch(editor.view);
        closeSeededFind();
      },
      clearSearchHighlight: closeSeededFind,
      getEditor: () => editor,
      replaceBody: (md: string) => !preview && replaceBodyUndoably(editor, md),
      insertPlainText: (text: string) => {
        if (!editor || preview || readOnly || editor.isDestroyed || !editor.isEditable) return false;
        const { from, to } = editor.state.selection;
        editor.view.dispatch(editor.state.tr.insertText(text, from, to).scrollIntoView());
        editor.view.focus();
        return true;
      },
      splitParts: () => {
        if (!editor || preview || readOnly) return null;
        const { doc } = editor.state;
        const index = splitIndex(doc, editor.state.selection.head);
        if (index === null) return null;
        let cut = 0;
        for (let i = 0; i < index; i++) cut += doc.child(i).nodeSize;
        const ser = (editor.storage.markdown as { serializer?: { serialize(content: ProseMirrorNode): string } }).serializer;
        if (!ser) return null;
        const md = (node: ProseMirrorNode) => cleanMarkdownForSave(ser.serialize(node));
        return { head: md(doc.cut(0, cut)), tail: md(doc.cut(cut)) };
      },
      flushPendingSave: () => {
        if (editor) flushNow(editor);
      },
    }),
    [editor, preview, readOnly, openFindWith, closeSeededFind]
  );
}
