import { useCallback, useEffect, useRef, useState } from 'react';
import { captureAnchor, followAnchor, type ViewAnchor } from '../../viewSwitchAnchor';
import { noteAnchor, rememberNoteAnchor } from '../listPlace';
import { useSplitView } from '../../useSplitView';
import { useHasDesktopFooter } from '../../useIsMobile';
import { useNoteSpellcheckOff } from '../../theme';
import type { useEditorSession } from '../../useNoteEditing';
import type { TypedSymbolChange } from '../../typedSymbols';
import type { MarkdownSourceHandle } from '../../MarkdownSourceEditor';
import { formatPageNumber, type readPageNumbers } from '../../pageNumbers';
import { useScrollPage } from '../useNoteScroll';
import { useFormattedFocus } from '../../formattedFocus';
import { focusNextSurface } from '../../sourceSurface/registry';
import type { NoteEditorPaneProps } from './types';
import type { TFunction } from 'i18next';

/**
 * The two views of a text note, formatted and Markdown: the switch between them, full screen, spell check, the
 * scroller and the reading position kept across a switch, a split and a visit, split view, and the page counter.
 */
export function useTextViews(args: Pick<NoteEditorPaneProps['paneRefs'], 'editorRef' | 'setNoteScroller'>
  & Pick<NoteEditorPaneProps, 'setEditorModeOverrides' | 'selected' | 'selectedEditorMode' | 'fullScreen' | 'view' | 'spellcheck'>
  & {
    session: ReturnType<typeof useEditorSession>;
    markdownBody: boolean;
    readOnlyText: boolean;
    editorShown: boolean;
    props: NoteEditorPaneProps;
    showFsPageNumbers: boolean;
    showEditorPageNumbers: boolean;
    inFullScreen: boolean;
    vimOn: boolean;
    pageNumbers: ReturnType<typeof readPageNumbers>;
    t: TFunction<'notes', undefined>;
  }) {
  const {
    editorRef, session, setEditorModeOverrides, selected, selectedEditorMode, fullScreen, markdownBody, view, readOnlyText,
    spellcheck, setNoteScroller, editorShown, props, showFsPageNumbers, showEditorPageNumbers, inFullScreen, vimOn, pageNumbers, t,
  } = args;
  // The title's last typed symbol, which Backspace can take back (#660).
  const titleSymbolRef = useRef<TypedSymbolChange | null>(null);
  // The Markdown view's handle (bound in useBodyFocus).
  const sourceRef = useRef<MarkdownSourceHandle | null>(null);
  /**
   * Both editors mount from selected.body before the outgoing view's
   * unmount callback runs. Flush the rich editor or split preview first
   * so the session includes its last edit when the new view mounts.
   * A reload clears it back to the global default.
   */
  const toggleEditorMode = () => {
    editorRef.current?.flushPendingSave();
    sourceRef.current?.flushPendingSave();
    session.flush();
    viewAnchorRef.current = scrollerRef.current ? captureAnchor(scrollerRef.current) : null;
    if (selectedEditorMode !== 'markdown') {
      richFocus.cancel();
      // A click on "Show markdown" would leave the focus on the page, and Vim's
      // keys with it. Not so for "Show formatted": the caret there is not where it
      // was here, and a key typed next would write out of sight.
      if (vimOn) focusNextSurface(scrollerRef.current);
    }
    setEditorModeOverrides((prev) => ({
      ...prev,
      [selected.id]: selectedEditorMode === 'markdown' ? 'formatted' : 'markdown',
    }));
  };
  // Vim's `:Formatted`: the Formatted editor of the same note takes the focus
  // once it is ready, as the Markdown view had it. Without it the focus fell
  // to the page, and the next j or k moved the note list.
  const richFocus = useFormattedFocus(selected.id);
  const showFormattedFocused = () => {
    richFocus.request();
    toggleEditorMode();
  };
  const formattedReady = richFocus.ready;
  // Full screen shows the note in the rich editor, mounted from the body as
  // the switch above does: the split preview's waiting edit goes there first.
  const enterFullScreen = () => {
    editorRef.current?.flushPendingSave();
    sourceRef.current?.flushPendingSave();
    session.flush();
    fullScreen.onEnter();
  };
  /**
   * The markdown row shows in the "..." menu on exactly the notes whose
   * word-count link shows it: a real markdown body, not read-only, not in
   * the trash. Two entry points, one condition.
   */
  const canSwitchEditorMode = markdownBody && view !== 'trash' && !readOnlyText;
  // Spell check per note only takes the device's away (S2, S3).
  const noteSpellOff = useNoteSpellcheckOff(selected.id);
  const titleSpellcheck = spellcheck && !noteSpellOff;
  // The reading position across a switch: read before the swap, put back
  // once the other view has drawn its text, and again a frame later, when
  // its height has settled.
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const viewAnchorRef = useRef<ViewAnchor | null>(null);
  const [paneEl, setPaneEl] = useState<HTMLDivElement | null>(null);
  const setScroller = useCallback((node: HTMLDivElement | null) => {
    scrollerRef.current = node;
    setNoteScroller(node);
    setPaneEl(node);
  }, [setNoteScroller]);
  useEffect(() => {
    const anchor = viewAnchorRef.current;
    const pane = scrollerRef.current;
    viewAnchorRef.current = null;
    if (!anchor || !pane) return;
    return followAnchor(pane, anchor);
  }, [selectedEditorMode]);
  // Split view and line numbers, shared with the Markdown folder's file pane.
  const footerScreen = useHasDesktopFooter();
  const { split, first: previewFirst, lineNumbers, sourceControls, formattedControls } = useSplitView({
    pane: paneEl,
    // Two items side by side keep the screen at two columns: no preview
    // beside the text on either side, and no Split view button (its "widen
    // the window" tip would not be true).
    markdownShown: selectedEditorMode === 'markdown' && editorShown && !props.onCloseSide,
    showMarkdown: toggleEditorMode,
  });
  // The text column changes width when the split opens or closes, so its
  // lines wrap anew: the line at the top of the pane stays there (the anchor
  // keep-my-place read when the last scroll settled).
  const splitSeenRef = useRef({ split, id: selected.id, mode: selectedEditorMode });
  useEffect(() => {
    const seen = splitSeenRef.current;
    splitSeenRef.current = { split, id: selected.id, mode: selectedEditorMode };
    if (seen.split === split || seen.id !== selected.id || seen.mode !== selectedEditorMode) return;
    const pane = scrollerRef.current;
    const anchor = noteAnchor(selected.id);
    if (!pane || !anchor) return;
    return followAnchor(pane, anchor);
  }, [split, selected.id, selectedEditorMode]);
  // Each note opens at the line it was left at this session, on any way in:
  // a row, a tab, a view switch and back. The line is read when a scroll
  // settles, and only for the note it was read in: the swap to another note
  // scrolls the pane too. Memory only, it holds words of the text.
  const placeNoteRef = useRef(selected.id);
  useEffect(() => {
    const pane = paneEl;
    const id = selected.id;
    placeNoteRef.current = id;
    if (!pane) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ready = false;
    const anchor = noteAnchor(id);
    const stopFollow = anchor ? followAnchor(pane, anchor) : undefined;
    // The swap's own scroll events land before this; listen from the next frame.
    const frame = requestAnimationFrame(() => { ready = true; });
    const onScroll = () => {
      if (!ready) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (placeNoteRef.current === id) rememberNoteAnchor(id, captureAnchor(pane));
      }, 200);
    };
    pane.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      stopFollow?.();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      pane.removeEventListener('scroll', onScroll);
    };
  }, [selected.id, paneEl]);
  // Live viewport-page counter for Full screen and the editor footer (#944).
  const scrollPage = useScrollPage(
    paneEl,
    showFsPageNumbers || showEditorPageNumbers,
    `${selected.id}:${inFullScreen ? fullScreen.scale : selectedEditorMode}`,
  );
  const formattedPage = scrollPage ? formatPageNumber(scrollPage.current, scrollPage.total, pageNumbers.format) : '';
  const editorPageBadge = showEditorPageNumbers && scrollPage ? (
    <span
      className="shrink-0 select-none text-small text-pn-muted tabular-nums whitespace-nowrap"
      aria-label={t('editor.pageNumber', { value: formattedPage })}
    >
      <span className="hidden @[34rem]/status:inline">{t('editor.pageNumber', { value: formattedPage })}</span>
      <span className="@[34rem]/status:hidden" aria-hidden="true">{formattedPage}</span>
    </span>
  ) : null;
  const hasCenterPage = pageNumbers.placement === 'center' && !!editorPageBadge;
  return {
    titleSymbolRef, toggleEditorMode, enterFullScreen, canSwitchEditorMode, noteSpellOff, titleSpellcheck, paneEl, setScroller,
    footerScreen, split, previewFirst, lineNumbers, sourceControls, formattedControls, scrollPage, editorPageBadge, hasCenterPage,
    sourceRef, showFormattedFocused, formattedReady,
  };
}
