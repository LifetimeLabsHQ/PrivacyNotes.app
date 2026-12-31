import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import type { Editor as TipTapEditor } from '@tiptap/react';
import { Editor, type EditorHandle } from './Editor';
import { collapseMediaGaps, fixEmptyTaskItems } from './editorExtensions';
import { OutlinePanel } from './OutlinePanel';
import { firstBlockDirection } from './editorDirection';
import { diffMiddle } from './sourceSurface/diffMiddle';
import { sourceChanges, type Edit } from './sourceSurface/sourceChanges';
import { editDelay } from './useDebouncedMarkdownSave';
import { useCornerPanels, useStickyPillFocusClearance } from './useEditorPanels';
import { useElementHeight } from './useElementSize';
import { createPreviewFollow, type PreviewFollow } from './viewSwitchAnchor';
import type { HeadingSizes, NoteFontOverride } from './noteFont';

const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;

function expandToWord(base: string, text: string, edit: Edit): Edit {
  let { from, to } = edit;
  while (from > 0 && WORD_CHAR.test(base[from - 1]!)) from--;
  while (to < base.length && WORD_CHAR.test(base[to]!)) to++;
  return { from, to, insert: text.slice(from, to + text.length - base.length) };
}

// Both columns can edit the last shared text before either timer fires.
// At the same caret the source goes first, as if the pending draw had run
// before the command. Only remove characters from the common base.
function combineEdits(base: string, source: string, preview: string): string {
  if (source === preview || base === preview) return source;
  const a = diffMiddle(base, source);
  const b = diffMiddle(base, preview);
  if (!a || !b) return preview;
  const separated =
    (a.to < b.from && /\s/.test(base.slice(a.to, b.from))) ||
    (b.to < a.from && /\s/.test(base.slice(b.to, a.from)));
  let edits: Edit[];
  if (separated) edits = [a, b];
  else {
    const typed = sourceChanges(base, expandToWord(base, source, a));
    const previewEdits = sourceChanges(base, expandToWord(base, preview, b));
    const isDelete = (t: Edit) => t.from < t.to && !t.insert;
    let i = 0;
    let droppedAny = false;
    // Keep explicit source edits where Markdown serialization rewrites
    // the same characters. Insertions on either boundary wrap kept or
    // replaced text, but never wrap a pure deletion.
    const kept: Edit[] = [];
    for (const edit of previewEdits) {
      while (i < typed.length && (isDelete(typed[i]!) ? typed[i]!.to < edit.from : typed[i]!.to <= edit.from)) i++;
      const t = typed[i];
      const ok = !t || (isDelete(t) ? edit.to < t.from : edit.to <= t.from);
      if (ok) kept.push(edit);
      else droppedAny = true;
    }
    const other = droppedAny
      ? kept.filter((edit) => edit.from !== edit.to || !typed.some((t) => edit.from >= t.from && edit.from <= t.to))
      : kept;
    edits = [...typed, ...other];
  }
  let result = '';
  let at = 0;
  let last: Edit | undefined;
  // An opening delimiter at the start of a replacement wraps its new text.
  for (const edit of edits.sort((x, y) => x.from - y.from || x.to - y.to)) {
    if (last?.from === edit.from && last.to === edit.to && last.insert === edit.insert) continue;
    result += base.slice(at, edit.from) + edit.insert;
    at = Math.max(at, edit.to);
    last = edit;
  }
  return result + base.slice(at);
}

/** The sticky column's top: under the tag row and the Markdown bar. */
const UNDER_BARS = 'var(--pn-tagrow-h, 0px) + var(--pn-editor-toolbar-h, 0px)';

/**
 * The note as the formatted view draws it, beside the Markdown
 * text (the Markdown view with a preview, GitHub #727). A second `Editor`
 * with `preview` set, as the history modal draws its sides, so callouts,
 * tables, file chips, maps and math look exactly as they do in the
 * formatted view. The rich editor is not mounted in the Markdown view, so
 * there is still one note editor.
 *
 * It never saves itself. An edit in it goes to `onEdit` as Markdown, and the
 * caller writes that into the text, which saves as typing there does; with
 * no `onEdit` it is read only. It has no note id, so no flush stash and no
 * doc cache. The load cleanups change only its own copy and send nothing. It refreshes through `setContent` after a pause in typing, on
 * the save's own size steps (`editDelay`), never by a remount, which would
 * flash and lose its scroll.
 *
 * One scroller: the pane scrolls the text, and this column sticks under the
 * bars, as tall as the pane, and follows the text (createPreviewFollow).
 *
 * The formatted view's corner sits at the column's top right and acts on
 * the text: find opens the Markdown view's own bar, the outline's jump moves
 * the text (the preview follows), Connections is the same panel. `preview`
 * mode draws no corner of its own, so these come from here.
 */
export function SourcePreviewPane({
  text,
  caretLine = null,
  lineNumbers = false,
  leadingLines = 0,
  pane,
  first = false,
  findPill,
  connections,
  onEdit,
  editorRef,
  mergeGuardId,
  hideEncryptedMedia,
  onInsertFiles,
  isPro,
  onOpenUpgrade,
  noteFont,
  headingSizes,
}: {
  text: string;
  /** A file can return the preview text it will send back after restoring
   *  front matter and line endings. Without this callback the preview is read only. */
  onEdit?: (markdown: string) => string | void;
  /** The preview editor's handle: its `flushPendingSave` sends an edit still
   *  in the save delay to `onEdit` now (vim's `:w` and quits). */
  editorRef?: Ref<EditorHandle>;
  /** The note shown, so typing in the preview holds back a sync merge of it
   *  (never a note id: that would turn on the stash and the doc cache). */
  mergeGuardId?: string;
  /** The Markdown caret's line, for the accent on its block's number. */
  caretLine?: number | null;
  /** Number each block with the line it starts on (lineNumbers.ts). */
  lineNumbers?: boolean;
  /** Hidden front matter offsets the numbers without entering the editable body. */
  leadingLines?: number;
  pane: HTMLElement | null;
  /** The preview takes the start side (swapped), the text the end. A CSS
   *  order, so a swap moves the column and keeps its editor. */
  first?: boolean;
  /** The formatted view's find pill, pointed at the Markdown view's find. */
  findPill?: ReactNode;
  connections?: (open: boolean, onOpenChange: (open: boolean) => void) => ReactNode;
  /** Keep pasted or dropped images out of the encrypted blob store. */
  hideEncryptedMedia?: boolean;
  /** Handler for files inserted when encrypted media is off. */
  onInsertFiles?: (files: File[]) => void;
  /** Whether Pro features inside the preview editor are unlocked. */
  isPro?: boolean;
  /** Opens the upgrade modal when a free account triggers a Pro control. */
  onOpenUpgrade?: (trigger: 'replace' | 'alerts' | null) => void;
  /** Per-note font override so the split preview matches the formatted view. */
  noteFont?: NoteFontOverride;
  headingSizes?: HeadingSizes;
}) {
  const [firstText] = useState(text);
  const [editor, setEditor] = useState<TipTapEditor | null>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const followRef = useRef<PreviewFollow | null>(null);
  const shownRef = useRef(text);
  // The text the preview draws now, which its line numbers count.
  const [shownText, setShownText] = useState(text);
  const paneHeight = useElementHeight(pane);
  const { outlineOpen, setOutlineOpen, connectionsOpen, setConnectionsOpen } = useCornerPanels();
  const previewPillsRef = useRef<HTMLDivElement>(null);
  useStickyPillFocusClearance(columnRef, previewPillsRef);
  const reveal = useCallback((el: Element) => followRef.current?.reveal(el), []);
  // The editor's handle, for the caller and for the flush as the preview
  // loses the focus: an edit still in its save delay reaches the text at
  // once, so a key typed there next starts from it and the delay ending
  // later writes nothing over that key.
  const handleRef = useRef<EditorHandle | null>(null);
  const setHandle = useCallback((handle: EditorHandle | null) => {
    handleRef.current = handle;
    if (typeof editorRef === 'function') editorRef(handle);
    else if (editorRef) editorRef.current = handle;
  }, [editorRef]);
  const sharedDoc = useRef<TipTapEditor['state']['doc'] | null>(null);
  const pendingDraw = useRef<{ text: string; draw: () => void } | null>(null);
  const drawBeforeEdit = useCallback(() => pendingDraw.current?.draw(), []);
  const focusChanged = useCallback((focused: boolean) => {
    if (focused) drawBeforeEdit();
    else handleRef.current?.flushPendingSave();
  }, [drawBeforeEdit]);

  const remember = useCallback((live: TipTapEditor | null, markdown: string, redraw: boolean) => {
    pendingDraw.current = null;
    if (redraw && live && !live.isDestroyed) {
      live.chain().setMeta('addToHistory', false)
        .setContent(collapseMediaGaps(fixEmptyTaskItems(markdown)), { emitUpdate: false }).run();
      followRef.current?.invalidate();
      followRef.current?.align();
    }
    sharedDoc.current = live?.state.doc ?? null;
    shownRef.current = markdown;
    setShownText(markdown);
  }, []);
  const publishEdit = useCallback((markdown: string) => {
    // A save may beat the redraw, including a blur or unmount flush.
    const pending = pendingDraw.current;
    const next = pending ? combineEdits(shownRef.current, pending.text, markdown) : markdown;
    const shown = onEdit?.(next) ?? next;
    remember(handleRef.current?.getEditor?.() ?? null, shown, next !== markdown);
  }, [onEdit, remember]);

  // Follow the text: on a scroll of the pane, and when either side changes
  // size (a picture loads, the window narrows).
  useEffect(() => {
    const column = columnRef.current;
    if (!pane || !column) return;
    const follow = createPreviewFollow(pane, column);
    followRef.current = follow;
    let frame = 0;
    const align = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(follow.align);
    };
    pane.addEventListener('scroll', align, { passive: true });
    const ro = new ResizeObserver(align);
    ro.observe(column);
    if (column.firstElementChild) ro.observe(column.firstElementChild);
    align();
    return () => {
      cancelAnimationFrame(frame);
      pane.removeEventListener('scroll', align);
      ro.disconnect();
      followRef.current = null;
    };
  }, [pane]);

  // The first draw has no text to follow yet when the editor arrives.
  useEffect(() => {
    if (!editor) return;
    const frame = requestAnimationFrame(() => followRef.current?.align());
    return () => cancelAnimationFrame(frame);
  }, [editor]);

  useLayoutEffect(() => {
    if (!editor) return;
    sharedDoc.current ??= editor.state.doc;
    if (text === shownRef.current) {
      pendingDraw.current = null;
      return;
    }
    const draw = () => {
      if (pendingDraw.current?.draw !== draw || editor.isDestroyed) return;
      // A focused key or unfocused command may still be in the save delay.
      // Let its flush combine the two revisions before replacing any doc.
      if (editor.state.doc !== sharedDoc.current) handleRef.current?.flushPendingSave();
      if (pendingDraw.current?.draw === draw) remember(editor, text, true);
    };
    pendingDraw.current = { text, draw };
    if (editor.isFocused || editor.state.doc !== sharedDoc.current) {
      draw();
      return;
    }
    const timer = window.setTimeout(draw, editDelay(text.length));
    return () => window.clearTimeout(timer);
  }, [editor, text, remember]);

  return (
    <div className={first ? 'min-w-0 order-first' : 'min-w-0'}>
    <div
      ref={columnRef}
      onPointerDownCapture={drawBeforeEdit}
      data-pn-source-preview
      className="sticky self-start min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain"
      style={{
        top: `calc(${UNDER_BARS})`,
        maxHeight: paneHeight > 0 ? `calc(${paneHeight}px - (${UNDER_BARS}))` : undefined,
      }}
    >
      {/* The corner, pinned to the column's top as the formatted view's is
          to the body's. */}
      <div
        dir={editor ? (firstBlockDirection(editor.state.doc) ?? undefined) : undefined}
        className="sticky top-0 z-[5] flex h-0 items-start justify-end overflow-visible pointer-events-none"
      >
        <div ref={previewPillsRef} data-pn-pills="" className="flex max-w-full items-start justify-end gap-1.5">
          {findPill}
          {connections?.(connectionsOpen, setConnectionsOpen)}
          {editor && <OutlinePanel editor={editor} open={outlineOpen} onOpenChange={setOutlineOpen} reveal={reveal} />}
        </div>
      </div>
      {/* The first block starts under the corner pills, level with the
          text's first line (mt-11 over the field clears its copy pill the
          same way): 28px here and the body's own 16px. Bottom breathing room
          matches the source textarea beside it (#1125). */}
      <div className="pt-7 pb-[clamp(6rem,25vh,14rem)]">
        <Editor
          ref={setHandle}
          onFocusChange={focusChanged}
          value={firstText}
          mergeGuardId={mergeGuardId}
          onChange={publishEdit}
          readOnly={!onEdit}
          // The Markdown view's bar spans both columns: no second bar here.
          toolbarVisible={false}
          preview
          hideEncryptedMedia={hideEncryptedMedia}
          onInsertFiles={onInsertFiles}
          isPro={isPro}
          onOpenUpgrade={onOpenUpgrade}
          noteFont={noteFont}
          headingSizes={headingSizes}
          onReady={setEditor}
          lineNumbers={lineNumbers ? { text: '\n'.repeat(leadingLines) + shownText, caretLine } : false}
        />
      </div>
    </div>
    </div>
  );
}
