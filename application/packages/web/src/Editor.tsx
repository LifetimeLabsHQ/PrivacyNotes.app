import { forwardRef, lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { CommandPaletteContext } from './commandPalette';
import { FormatBarContext } from './formatBarContext';
import { EditorContent, type Editor as TipTapEditor, type JSONContent } from '@tiptap/react';
import { readDocCache, DOC_CACHE_MIN_BYTES } from './editorDocCache';
import './perf';
import '@tiptap/starter-kit';
import '@tiptap/extension-placeholder';
import '@tiptap/extension-link';
import { LinkAddressPill } from './LinkAddressPill';
import './noteHeadings';
import '@tiptap/extension-table-row';
import '@tiptap/extension-table-cell';
import '@tiptap/extension-table-header';
import '@tiptap/extension-superscript';
import '@tiptap/extension-subscript';

import '@tiptap/extension-color';
import '@tiptap/extension-text-style/font-size';
import '@tiptap/extension-text-style/font-family';
import { TextSelection } from '@tiptap/pm/state';
import '@tiptap/pm/model';
import './noteSplit';
import 'tiptap-markdown';
import './editorInvisibles';
import './editorFavicons';
import './EncryptedImage';
import { firstBlockDirection } from './editorDirection';
import type { TextDirection } from './textDirection';
import { coverInDoc } from './image/cover';
import './clipboardSpacing';
import './NoteLink';
import { AudioRecordingBanner, type AudioRecordingState } from './AudioRecorder';
import { LinkSheet } from './LinkSheet';
import { EditorSlotPill, SLOT_PILL_HEIGHT } from './EditorSlotPill';
import './Callout';
import './ColumnsBlock';
import { ColumnsControls } from './ColumnsControls';
import './PlaceMapNode';
import './doodle/DoodleNode';
import './abc/AbcNode';
import './SlashSuggestion';
import type { SlashAction, SlashTemplateCandidate } from './SlashSuggestion';
import { proUnlocked } from './demo';
import './footnotes';
import { useIsMobile, useIsPhoneLayout, useMobileTabIndex } from './useIsMobile';
import { ContextMenu } from './ContextMenu';
import { Plus, Table as TableIcon } from './icons';
import './editorSpoiler';
import './editorCodeCopy';
import './editorInlineTags';
import './InlineTagSuggestion';
import { LooksContext } from './looks/LookGlyph';
import './editorAddLine';
import './editorFolds';
import { linkSelectionIfUrl } from './editorLinks';
import { createLongPressGuard, guardEditorControlTouch } from './softKeyboard';
import './sortLines';
import { useTheme } from './theme';
import { headingScale, noteFontCssStack } from './noteFont';
import { FindBar } from './FindBar';
import { ReplaceBar } from './ReplaceBar';
import { OutlinePanel } from './OutlinePanel';
import { TableControls, activeOrFirstTableIndex } from './TableControls';
import { Toolbar } from './EditorToolbar';
import { CustomIconContext } from './editorBadge';
import { useEditorPanels } from './useEditorPanels';
import './editorNodeViewMount';
import { useDebouncedMarkdownSave } from './useDebouncedMarkdownSave';
import { lineGutter, NUMBER_GAP, NUMBER_GAP_FOLDS } from './lineNumbers';
// Line numbers are off by default: their layer loads on demand, off the boot path.
const BlockLineNumbers = lazy(() => import('./BlockLineNumbers').then((m) => ({ default: m.BlockLineNumbers })));
const TaskReminderPopover = lazy(() => import('./TaskReminderPopover'));
const TaskPriorityPopover = lazy(() => import('./TaskPriorityPopover'));
import { findTaskReminderInItem, setTaskItemReminder } from './editorTaskReminder';
import { findTaskPriorityInItem, setTaskItemPriority } from './editorTaskPriority';
import type { TaskReminder } from './taskReminderSyntax';
import type { TaskPriority } from './taskPrioritySyntax';
// The modules below hold runs of this component's hooks. An import above
// with no names is read only by them: it keeps its place so that every module loads in the order it always did.
import { useEditorBodyMenu } from './useEditorBodyMenu';
import { useEditorInstance } from './useEditorInstance';
import { useEditorPropSync } from './useEditorPropSync';
import { useEditorHandle } from './useEditorHandle';
import type { EditorHandle, EditorProps as Props } from './editorTypes';
import { countProseSelection, sameSelectionCounts, type SelectionCounts } from './wordCountUtils';

export type { EditorHandle };

/**
 * TipTap-based live inline markdown editor. The parent passes a unique `key`
 * (the note id) so switching notes remounts the editor with fresh content.
 */
const EditorInner = forwardRef<EditorHandle, Props & { cachedDoc?: JSONContent }>(function EditorInner(
  { value, onChange, onSelectionChange, readOnly = false, noSpellcheck = false, onFocusChange, toolbarVisible = true, isPro = false, onOpenUpgrade, noteId, editorKey, mergeGuardId, noteTitle, cachedDoc, hideEncryptedMedia, sharedMedia, onInsertFiles, bodyControls, notice, connections, toolbarSlot, onShowMarkdown, sourcePreview, lineNumbers, place, onSetNotePlace, noteFont, onSetNoteFont, headingSizes, onSetHeadingSize, onPhotoGps, onRenameFile, fileNote = false, hideChrome = false, preview = false, idle = false, sinkCheckedTasks = true, groupCheckedTasks = false, taskDoneStamp = true, typedSymbols = false, placeholder, allTags, onSelectTag, onReady, onInsertTemplate, templateCandidates, onPickSlashTemplate, collab },
  ref
) {
  const { t } = useTranslation('editor');
  const { styles: tagLookStyles } = useContext(LooksContext);
  // Each saved Markdown also goes to the line numbers, which count it.
  const savedTap = useRef<((markdown: string) => void) | null>(null);
  const saveChange = (md: string) => {
    onChange(md);
    savedTap.current?.(md);
  };
  const { onUpdate, useFlushOnExit, flushNow } = useDebouncedMarkdownSave({ value, onChange: saveChange, readOnly, noteId, editorKey, mergeGuardId });

  /**
   * Back-reference to the editor, for callbacks declared above `useEditor`.
   * The panels hook and the click-to-add-a-line target both need the editor
   * from a callback that is built before it exists, so they read it lazily.
   */
  const editorRef = useRef<TipTapEditor | null>(null);

  /**
   * Stable handle on the rename callback. The extension below captures it
   * once, when the editor is built, so it has to read the current prop
   * rather than the one that existed then.
   */
  const onRenameFileRef = useRef(onRenameFile);
  onRenameFileRef.current = onRenameFile;
  const noteTitleRef = useRef(noteTitle ?? '');
  noteTitleRef.current = noteTitle ?? '';
  const sinkCheckedRef = useRef(sinkCheckedTasks);
  sinkCheckedRef.current = sinkCheckedTasks;
  const groupCheckedRef = useRef(groupCheckedTasks);
  groupCheckedRef.current = groupCheckedTasks;
  const taskDoneStampRef = useRef(taskDoneStamp);
  taskDoneStampRef.current = taskDoneStamp;
  const typedSymbolsRef = useRef(typedSymbols);
  typedSymbolsRef.current = typedSymbols;
  const placeholderRef = useRef(placeholder);
  placeholderRef.current = placeholder;
  // Read by a Kanban board's Add column, which is Pro.
  const isProRef = useRef(isPro);
  isProRef.current = isPro;
  const onOpenUpgradeRef = useRef(onOpenUpgrade);
  onOpenUpgradeRef.current = onOpenUpgrade;
  const slashActionsRef = useRef<readonly SlashAction[]>([]);
  const templateCandidatesRef = useRef<readonly SlashTemplateCandidate[]>(templateCandidates ?? []);
  templateCandidatesRef.current = templateCandidates ?? [];
  const onPickSlashTemplateRef = useRef(onPickSlashTemplate);
  onPickSlashTemplateRef.current = onPickSlashTemplate;
  const commandPalette = useContext(CommandPaletteContext);
  const commandPaletteRef = useRef(commandPalette);
  commandPaletteRef.current = commandPalette;

  const isMobile = useIsMobile();
  const mobileTabIndex = useMobileTabIndex();
  const isPhone = useIsPhoneLayout();
  const { spellcheck: deviceSpellcheck, invisibles, favicons, customFonts } = useTheme();
  const spellcheck = deviceSpellcheck && !noSpellcheck;
  const barAtBottom = useContext(FormatBarContext).position === 'bottom';
  const rootRef = useRef<HTMLDivElement>(null);
  // The pinned notice row's height, measured because the row wraps on a
  // narrow pane, so an outline jump parks a heading under it (index.css,
  // scroll-margin-top reads --pn-notice-h).
  // An open find or replace bar floats on the same row: the hints keep its
  // width free when the widest fits beside it, and drop below it when not
  // (a phone, a narrow pane), so the bar never covers Turn off.
  const [noticeEl, setNoticeEl] = useState<HTMLDivElement | null>(null);
  const [barSlotEl, setBarSlotEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (!noticeEl) {
      root.style.removeProperty('--pn-notice-h');
      return;
    }
    const hints = noticeEl.firstElementChild?.firstElementChild as HTMLElement | null;
    const apply = () => {
      const barBox = barSlotEl?.firstElementChild as HTMLElement | null;
      let end = '0px';
      let top = '0px';
      if (barBox && hints) {
        const style = getComputedStyle(barBox);
        const barW = barBox.offsetWidth + (parseFloat(style.marginInlineEnd) || 0) + 8;
        const room = noticeEl.clientWidth - barW
          - (parseFloat(getComputedStyle(noticeEl).paddingInlineStart) || 0)
          - (parseFloat(getComputedStyle(noticeEl).paddingInlineEnd) || 0);
        // The hints wrap, so the widest one decides.
        const need = Math.max(0, ...[...hints.children].map((k) => (k as HTMLElement).scrollWidth));
        if (need <= room) end = `${barW}px`;
        else top = `${barBox.offsetHeight + (parseFloat(style.marginTop) || 0)}px`;
      }
      root.style.setProperty('--pn-notice-bar-w', end);
      root.style.setProperty('--pn-notice-bar-h', top);
      root.style.setProperty('--pn-notice-h', `${noticeEl.offsetHeight}px`);
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(noticeEl);
    if (hints) ro.observe(hints);
    if (barSlotEl?.firstElementChild) ro.observe(barSlotEl.firstElementChild);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--pn-notice-bar-w');
      root.style.removeProperty('--pn-notice-bar-h');
    };
  }, [noticeEl, barSlotEl]);
  // Long-press keyboard guard for the body. See the handleDOMEvents block in
  // editorProps; the note title owns a second one in NotesView.
  const longPress = useMemo(createLongPressGuard, []);
  useEffect(() => longPress.cancel, [longPress]);
  // Keep touch taps on body controls (folds, callout toggles, code block
  // arrows/dropdowns, task controls, table sort) and corner pills from
  // raising a dismissed keyboard or jumping back to an off-screen caret.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || preview) return;
    return guardEditorControlTouch(
      root,
      () => {
        const ed = editorRef.current;
        return ed && !ed.isDestroyed ? (ed.view.dom as HTMLElement) : null;
      },
      (el) => {
        const dom = editorRef.current && !editorRef.current.isDestroyed ? editorRef.current.view.dom : null;
        return !!(dom?.parentElement?.contains(el) || el.closest('[data-pn-pills]'));
      },
    );
  }, [preview]);
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const linkBtnRef = useRef<HTMLButtonElement | null>(null);
  const linkFallbackRef = useRef<HTMLDivElement | null>(null);
  // The link panel lines up under the toolbar's link button. That button is
  // absent in two states the shortcut still reaches - the toolbar is hidden,
  // or the button has folded into the collapsed overflow row - so the anchor
  // resolves on every measurement instead of being captured once, and falls
  // back to a zero-height marker at the top of the editor pane.
  const linkAnchorRef = useMemo(
    () => ({ get current() { return (linkBtnRef.current ?? linkFallbackRef.current) as HTMLElement | null; } }),
    [],
  );
  /**
   * The link button and its shortcut, in one place so they answer the same way.
   * A selection that is already an address is linked on the spot: the panel
   * would only ask for what was selected. Everything else opens the panel.
   */
  const askForLink = useCallback(() => {
    const ed = editorRef.current;
    if (ed && linkSelectionIfUrl(ed)) return;
    setLinkPopoverOpen(true);
  }, []);

  // The body's right-click and long-press menu (useEditorBodyMenu.tsx).
  const { linkMenu, notePreClickState, openBodyMenu } = useEditorBodyMenu({ editorRef, t, askForLink, sinkCheckedRef, readOnly, setLinkPopoverOpen });

  const [audioState, setAudioState] = useState<AudioRecordingState>('idle');
  const [audioDuration, setAudioDuration] = useState(0);
  const audioStopRef = useRef<(() => void) | null>(null);

  // Per-checkbox reminder popover state (opened by the task row bell or chip).
  const [reminderPicker, setReminderPicker] = useState<{
    taskPos: number;
    current: TaskReminder | null;
  } | null>(null);
  const reminderAnchorRef = useRef<HTMLElement | null>(null);
  const openTaskReminderRef = useRef<(anchor: HTMLElement, taskPos: number, current?: TaskReminder | null) => void>(() => {});
  openTaskReminderRef.current = (anchor, taskPos, explicitCurrent) => {
    const ed = editorRef.current;
    if (!ed || !ed.isEditable) return;
    const item = ed.state.doc.nodeAt(taskPos);
    if (!item || item.type.name !== 'taskItem') return;
    const current = explicitCurrent !== undefined ? explicitCurrent : (findTaskReminderInItem(item)?.reminder ?? null);
    reminderAnchorRef.current = anchor;
    setReminderPicker({ taskPos, current });
  };

  // Per-checkbox priority popover state (opened by the task row flag or chip).
  const [priorityPicker, setPriorityPicker] = useState<{
    taskPos: number;
    current: TaskPriority | null;
  } | null>(null);
  const priorityAnchorRef = useRef<HTMLElement | null>(null);
  const openTaskPriorityRef = useRef<(anchor: HTMLElement, taskPos: number, current?: TaskPriority | null) => void>(() => {});
  openTaskPriorityRef.current = (anchor, taskPos, explicitCurrent) => {
    const ed = editorRef.current;
    if (!ed || !ed.isEditable) return;
    const item = ed.state.doc.nodeAt(taskPos);
    if (!item || item.type.name !== 'taskItem') return;
    const current = explicitCurrent !== undefined ? explicitCurrent : (findTaskPriorityInItem(item)?.priority ?? null);
    priorityAnchorRef.current = anchor;
    setPriorityPicker({ taskPos, current });
  };

  const handleAudioStateChange = useCallback(
    (state: AudioRecordingState, duration: number) => {
      setAudioState(state);
      setAudioDuration(duration);
    },
    [],
  );

  // The TipTap instance: the extensions in their order, the load half of the
  // Markdown sandwich, the DOM and key handlers (useEditorInstance.ts).
  const editor = useEditorInstance({
    t, placeholderRef, sinkCheckedRef, groupCheckedRef, taskDoneStampRef, openTaskReminderRef,
    openTaskPriorityRef, typedSymbolsRef, isProRef, hideEncryptedMedia, sharedMedia, noteTitleRef, askForLink,
    editorRef, onRenameFileRef, fileNote, preview, slashActionsRef, onOpenUpgradeRef,
    commandPaletteRef, templateCandidatesRef, onPickSlashTemplateRef, noteId, invisibles, cachedDoc,
    value, readOnly, mobileTabIndex, placeholder, spellcheck, longPress,
    onUpdate, onFocusChange, collab,
  });

  // Props and settings carried into the live editor (useEditorPropSync.ts).
  useEditorPropSync({
    editor, onReady, noteId, onSetNotePlace, place, onPhotoGps, readOnly, editorRef,
    reminderPicker, setReminderPicker, invisibles, favicons, allTags, tagLookStyles, onSelectTag,
  });

  useFlushOnExit(editor);

  // Leaving a note: TipTap's teardown redraws every node without its node
  // views, and ProseMirror measures the page around that redraw to keep the
  // scroll position, a whole-note layout each time on WebKitGTK (6.5 s for a
  // 900 KB note). An inline `overflow-anchor` (unset on WebKit, which lacks it)
  // tells ProseMirror the browser keeps the scroll position, so it skips both.
  // A layout cleanup runs before EditorContent's own unmount.
  useLayoutEffect(() => () => {
    if (!editor || editor.isDestroyed) return;
    (editor.view.dom.style as { overflowAnchor?: string }).overflowAnchor ??= 'none';
  }, [editor]);

  // TipTap can override the initial attribute. Keep it in sync on resize too.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const el = editor.view.dom;
    if (mobileTabIndex !== undefined) {
      el.setAttribute('tabindex', String(mobileTabIndex));
    } else {
      // Let TipTap manage its own default (usually 0).
      el.removeAttribute('tabindex');
    }
  }, [mobileTabIndex, editor]);

  const commandScope = collab ? 'shared' : 'private';
  const {
    rootStyle,
    bar,
    setBar,
    barFocusTick,
    outlineOpen,
    setOutlineOpen,
    connectionsOpen,
    setConnectionsOpen,
    setPillsEl,
    findSeed,
    openFindWith,
    closeSeededFind,
    closeBar,
    toggleFind,
    toggleReplace,
    swapBar,
    swapTerm,
  } = useEditorPanels({ rootRef, editorRef, editor, readOnly, preview, toolbarVisible, isPro, onOpenUpgrade, idle, pillsSticky: !isPhone, commandScope });

  /**
   * "Add a line at the top": an empty line above the first block, caret on it.
   * A note starting with an image, table, quote or list has no line to click
   * above it, and ArrowUp into a gap cursor is hidden (and, in TipTap 3, fails
   * above a quote). The zone shows only for those (needsTopLine).
   */
  const [needsTopLine, setNeedsTopLine] = useState(false);
  const [hasTable, setHasTable] = useState(false);
  const [sheetTableIndex, setSheetTableIndex] = useState<number | null>(null);
  const [firstBlockDir, setFirstBlockDir] = useState<TextDirection | null>(null);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const check = () => {
      const first = editor.state.doc.firstChild?.type.name;
      // Nothing goes above a cover: a line there would take its place (image/cover.ts).
      setNeedsTopLine(first !== undefined && first !== 'paragraph' && first !== 'heading' && !coverInDoc(editor.state.doc));
      setHasTable(activeOrFirstTableIndex(editor) >= 0);
      setFirstBlockDir(firstBlockDirection(editor.state.doc));
    };
    check();
    editor.on('update', check);
    return () => { editor.off('update', check); };
  }, [editor]);

  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const hasSelectionCb = !!onSelectionChange;
  useEffect(() => {
    if (!editor || editor.isDestroyed || !hasSelectionCb) return;
    let lastSent: SelectionCounts | null = null;
    let rafId = 0;
    const clear = () => {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (lastSent !== null) { lastSent = null; onSelectionChangeRef.current?.(null); }
    };
    const flush = () => {
      rafId = 0;
      const cb = onSelectionChangeRef.current;
      if (!cb || editor.isDestroyed) return;
      const next = countProseSelection(editor.state);
      if (!sameSelectionCounts(lastSent, next)) { lastSent = next; cb(next); }
    };
    const onSelectionUpdate = () => {
      if (editor.isDestroyed) return;
      if (editor.state.selection.empty) { clear(); return; }
      if (!rafId) rafId = requestAnimationFrame(flush);
    };
    const onDocUpdate = () => {
      if (lastSent !== null || !editor.state.selection.empty) onSelectionUpdate();
    };
    editor.on('selectionUpdate', onSelectionUpdate);
    editor.on('update', onDocUpdate);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      editor.off('selectionUpdate', onSelectionUpdate);
      editor.off('update', onDocUpdate);
      if (lastSent !== null) { lastSent = null; onSelectionChangeRef.current?.(null); }
    };
  }, [editor, hasSelectionCb]);

  // The zone needs more room than the body's 16px top gap to hold its label
  // clear of the line above (pn-top-line-pad in index.css).
  const showTopLine = !readOnly && !preview && needsTopLine;
  // Flip corner pills to block 1's trailing edge only when they float beside
  // block 1; notice and top-line gaps sit above prose on the UI's own axis.
  const cornerDir = !notice && !showTopLine ? firstBlockDir : null;
  // Line numbers: the text they count, and the room past the fold chevron
  // where this view draws one at the line's start (not on a touch screen).
  const numberText = !lineNumbers ? null : typeof lineNumbers === 'object' ? lineNumbers.text : value;
  const isTouchScreen = typeof matchMedia === 'function' && matchMedia('(hover: none)').matches;
  const numberGap = preview || isTouchScreen ? NUMBER_GAP : NUMBER_GAP_FOLDS;

  const addLineAtTop = useCallback(() => {
    const ed = editorRef.current;
    if (!ed || !ed.isEditable) return;
    const { state, view } = ed;
    const paragraph = state.schema.nodes['paragraph']?.create();
    if (!paragraph) return;
    const tr = state.tr.insert(0, paragraph);
    tr.setSelection(TextSelection.create(tr.doc, 1));
    view.dispatch(tr.scrollIntoView());
    view.focus();
  }, []);

  // The handle the pane holds: jumps, search, split, flush (useEditorHandle.ts).
  useEditorHandle(ref, { editor, toggleFind, toggleReplace, openFindWith, closeSeededFind, preview, readOnly, flushNow });

  const mergedRootStyle: CSSProperties & Record<string, unknown> = { ...rootStyle };
  if (noteFont) mergedRootStyle['--pn-note-font-override'] = noteFontCssStack(noteFont, customFonts);
  for (const [level, px] of Object.entries(headingSizes ?? {})) {
    mergedRootStyle[`--pn-h${level}-scale`] = headingScale(px);
  }

  const toolbar = !readOnly && !preview && (
    <Toolbar
      idle={idle}
      commandScope={commandScope}
      editor={editor}
      place={place}
      onSetNotePlace={onSetNotePlace}
      noteFont={noteFont}
      onSetNoteFont={onSetNoteFont}
      headingSizes={headingSizes}
      onSetHeadingSize={onSetHeadingSize}
      mobileTabIndex={mobileTabIndex}
      onOpenLinkPopover={askForLink}
      linkBtnRef={linkBtnRef}
      onAudioStateChange={handleAudioStateChange}
      audioStopRef={audioStopRef}
      hideEncryptedMedia={hideEncryptedMedia}
      sharedMedia={!!sharedMedia}
      onInsertFiles={onInsertFiles}
      onShowMarkdown={onShowMarkdown}
      sourcePreview={sourcePreview}
      barHidden={!toolbarVisible || (barAtBottom && !toolbarSlot)}
      fallbackAnchorRef={linkFallbackRef}
      slashActionsRef={slashActionsRef}
      onInsertTemplate={onInsertTemplate}
    />
  );

  return (
    <div
      ref={rootRef}
      data-pn-editor-root=""
      data-pn-note-font={noteFont?.family}
      data-pn-first-dir={cornerDir ?? undefined}
      // pn-editor-topgapped marks a note editor (not the history preview).
      className={`relative flex flex-col min-h-0${preview ? '' : ' flex-1 pn-editor-topgapped'}${showTopLine ? ' pn-top-line-pad' : ''}${notice ? ' pn-editor-noticed' : ''}`}
      style={mergedRootStyle}
      onMouseDownCapture={notePreClickState}
      onContextMenu={openBodyMenu}
    >
      {/* The sticky top bar needs the editor root as its direct parent.
          The bottom bar stays outside the scrolling column so a Firefox
          trackpad bounce or the iOS keyboard cannot move it with the note. */}
      {toolbar && toolbarVisible && barAtBottom && toolbarSlot ? createPortal(toolbar, toolbarSlot) : toolbar}
      {/* Where the link panel falls back to when the link button is not on
          screen. Zero height, so it marks the top of the note body when the
          toolbar is hidden and the line under the toolbar when it is not. */}
      <div ref={linkFallbackRef} aria-hidden="true" />
      {editor && !readOnly && linkPopoverOpen && !isMobile && (
        <LinkSheet
          editor={editor}
          isMobile={false}
          anchorRef={linkAnchorRef}
          onClose={() => setLinkPopoverOpen(false)}
        />
      )}
      {editor && !readOnly && reminderPicker && (
        <Suspense fallback={null}>
          <TaskReminderPopover
            open
            anchorRef={reminderAnchorRef}
            current={reminderPicker.current}
            alertsUnlocked={proUnlocked(isPro)}
            showPro={!isPro}
            onUpgrade={() => onOpenUpgradeRef.current?.('alerts')}
            onSave={(next) => {
              setTaskItemReminder(editor, reminderPicker.taskPos, next);
            }}
            onClose={() => setReminderPicker(null)}
          />
        </Suspense>
      )}
      {editor && !readOnly && priorityPicker && (
        <Suspense fallback={null}>
          <TaskPriorityPopover
            open
            anchorRef={priorityAnchorRef}
            current={priorityPicker.current}
            onSave={(next) => {
              setTaskItemPriority(editor, priorityPicker.taskPos, next);
            }}
            onClose={() => setPriorityPicker(null)}
          />
        </Suspense>
      )}
      {/* Find or replace bar, pinned top-right just under the toolbar. The
          sticky wrapper keeps its row in the flow, so the note starts below
          the bar and a hit on the first line is never under it. With a notice
          line the wrapper has no height: the bar floats on that row, which
          makes room for it. Sticky top = tag row + measured toolbar height. */}
      {bar !== 'none' && !preview && editor && (
        <div
          ref={setBarSlotEl}
          className={`sticky z-[5] flex ${notice ? 'h-0 ' : ''}items-start justify-end overflow-visible pointer-events-none`}
          style={{ top: 'calc(var(--pn-tagrow-h, 0px) + var(--pn-editor-toolbar-h, 0px))' }}
        >
          {bar === 'find' ? (
            <FindBar
              key={findSeed ? `seed-${findSeed.tick}` : 'find'}
              editor={editor}
              focusTick={barFocusTick}
              initialQuery={findSeed?.term}
              initialExactTag={findSeed?.exactTag}
              startQuery={swapTerm}
              onSwap={readOnly ? undefined : swapBar}
              swapPro={!isPro}
              onClose={closeBar}
            />
          ) : (
            <ReplaceBar editor={editor} focusTick={barFocusTick} startQuery={swapTerm} onSwap={swapBar} swapPro={!isPro} onClose={closeBar} />
          )}
        </div>
      )}
      {/* Outline panel, same top-right sticky slot as the bars. Hidden while
          a bar is open so the two never share the corner; the panel
          renders nothing when the note has no headings. Also hidden while a
          recording is running: the floating pill sits exactly on the
          banner's Stop button otherwise (reported during the TipTap 3
          verification pass). */}
      {bar === 'none' && !preview && !hideChrome && editor && audioState === 'idle' && (
        <div
          dir={cornerDir ?? undefined}
          className={`${isPhone ? 'relative' : 'sticky'} z-[5] flex h-0 items-start justify-end gap-1.5 overflow-visible pointer-events-none`}
          style={isPhone ? undefined : { top: 'calc(var(--pn-tagrow-h, 0px) + var(--pn-editor-toolbar-h, 0px))' }}
        >
          {/* Measured, so the first lines of the note wrap beside the
              pills instead of under them. */}
          <div ref={setPillsEl} data-pn-pills="" className="flex max-sm:flex-wrap max-w-full items-start justify-end gap-1.5">
            {!readOnly && hasTable && (
              <EditorSlotPill
                label={t('table.openSheet')}
                showLabel
                active={sheetTableIndex !== null}
                tabIndex={mobileTabIndex}
                onClick={() => {
                  const idx = activeOrFirstTableIndex(editor);
                  if (idx >= 0) setSheetTableIndex(idx);
                }}
              >
                <TableIcon className="text-accent" aria-hidden="true" />
              </EditorSlotPill>
            )}
            {bodyControls}
            {connections?.(connectionsOpen, setConnectionsOpen)}
            <OutlinePanel
              editor={editor}
              open={outlineOpen}
              onOpenChange={(v) => {
                setOutlineOpen(v);
                if (v) setBar('none');
              }}
            />
          </div>
        </div>
      )}
      {/* The notice pins under the tag row and the toolbar, on the row of
          the corner pills, so a long read-only note still says it is
          read-only after a scroll. It bleeds into the gutters as the
          toolbar does, so text scrolling under it never shows at its sides. */}
      {notice && !hideChrome && (
        <div
          ref={setNoticeEl}
          className="pn-notice-row sticky z-[4] -mx-4 sm:-mx-6 px-4 sm:px-6 bg-surface-1/95 backdrop-blur"
          style={{ top: 'calc(var(--pn-tagrow-h, 0px) + var(--pn-editor-toolbar-h, 0px))' }}
        >
          <div
            className="flex min-w-0 items-center"
            style={{
              minHeight: SLOT_PILL_HEIGHT,
              paddingInlineEnd: 'max(var(--pn-outline-fw, 0px), var(--pn-notice-bar-w, 0px))',
              paddingTop: 'var(--pn-notice-bar-h, 0px)',
            }}
          >
            {notice}
          </div>
        </div>
      )}
      {audioState !== 'idle' && (
        <AudioRecordingBanner
          state={audioState}
          duration={audioDuration}
          onStop={() => audioStopRef.current?.()}
        />
      )}
      {/* The "Add a line at the top" zone: it covers the body's top padding,
          only on a note whose first block has no line to click above it,
          and shows its label on hover. Zero height in the flow, so a hover
          moves nothing. onMouseDown is
          swallowed so focus never leaves the editor - the handler puts the
          caret where it belongs itself. */}
      {showTopLine && (
        <div className="relative h-0">
          <button
            type="button"
            tabIndex={mobileTabIndex}
            onMouseDown={(e) => e.preventDefault()}
            onClick={addLineAtTop}
            // Under a notice line the zone also takes the line's empty lower
            // edge, so the box below needs only 12px of padding.
            className={`pn-top-line group absolute inset-x-0 z-[1] ${notice ? '-top-3 h-6' : 'top-0 h-8'} cursor-text outline-none`}
          >
            <span className="pointer-events-none absolute inset-x-0 top-1/2 flex -translate-y-1/2 items-center gap-1.5 opacity-0 transition-opacity [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-hover:delay-150 group-focus-visible:opacity-100">
              <span className="flex items-center gap-1 text-small leading-none text-pn-muted">
                <Plus aria-hidden="true" />
                {t('topRow.add')}
              </span>
              {/* Ends where the corner pills begin. */}
              <span className="flex-1 border-t border-dashed border-pn-muted/40" style={{ marginInlineEnd: 'var(--pn-outline-fw, 0px)' }} />
            </span>
          </button>
        </div>
      )}
      <EditorContent
        editor={editor}
        className={preview ? undefined : 'relative flex flex-1 flex-col min-w-0'}
        style={
          numberText !== null || (!preview && !hideChrome && !readOnly)
            ? ({
                ...(numberText !== null ? { paddingInlineStart: lineGutter(numberText.split('\n').length, numberGap) } : {}),
                ...(!preview && !hideChrome && !readOnly ? { '--pn-slash-ph': JSON.stringify(t('slash.linePlaceholder')) } : {}),
              } as CSSProperties)
            : undefined
        }
      />
      {editor && numberText !== null && (
        <Suspense fallback={null}>
          <BlockLineNumbers
            editor={editor}
            text={numberText}
            tap={typeof lineNumbers === 'object' ? undefined : savedTap}
            caretLine={typeof lineNumbers === 'object' ? lineNumbers.caretLine : undefined}
            gap={numberGap}
          />
        </Suspense>
      )}
      <LinkAddressPill rootRef={rootRef} />
      {/* Always mounted, hidden by itself until the caret is in a table: a
          gate read here would only be as fresh as the last render of this
          component, which a transaction does not cause. */}
      {editor && !readOnly && (
        <TableControls
          editor={editor}
          noteTitle={noteTitle}
          isPro={isPro}
          formulasUnlocked={proUnlocked(isPro)}
          onUpgrade={() => onOpenUpgradeRef.current?.(null)}
          sheetTableIndex={sheetTableIndex}
          onSheetTableIndexChange={setSheetTableIndex}
        />
      )}
      {editor && !readOnly && (
        <ColumnsControls
          editor={editor}
          isPro={isPro}
          columnsUnlocked={proUnlocked(isPro)}
          onUpgrade={() => onOpenUpgradeRef.current?.(null)}
        />
      )}
      {editor && !readOnly && linkPopoverOpen && isMobile && (
        <LinkSheet editor={editor} isMobile={true} anchorRef={linkAnchorRef} onClose={() => setLinkPopoverOpen(false)} />
      )}
      <ContextMenu state={linkMenu.state} onClose={linkMenu.close} />
    </div>
  );
});

/**
 * Big notes resolve the parsed-doc cache before the editor exists: useEditor
 * parses `content` synchronously on first render, a multi-second freeze at huge
 * sizes. A hit mounts from JSON; either way a skeleton paints first. Small notes
 * and mounts without a noteId (history previews) take the synchronous path.
 */
export const Editor = forwardRef<EditorHandle, Props>(function Editor(props, ref) {
  const big = !props.collab && !!props.noteId && props.value.length >= DOC_CACHE_MIN_BYTES;
  const [resolved, setResolved] = useState<{ doc: JSONContent | undefined } | null>(
    big ? null : { doc: undefined },
  );
  useEffect(() => {
    if (resolved) return;
    let live = true;
    readDocCache(props.noteId as string, props.value).then(
      (doc) => { if (live) setResolved({ doc }); },
      () => { if (live) setResolved({ doc: undefined }); },
    );
    return () => { live = false; };
  }, [resolved, props.noteId, props.value]);
  if (!resolved) {
    // Textless skeleton (no copy, so no locale surface): visible for one
    // frame on a cache hit, for the parse duration on a miss.
    return (
      <div className="animate-pulse space-y-4 py-6" aria-hidden="true">
        <div className="h-4 w-3/4 rounded bg-pn/10" />
        <div className="h-4 w-full rounded bg-pn/10" />
        <div className="h-4 w-5/6 rounded bg-pn/10" />
        <div className="h-4 w-2/3 rounded bg-pn/10" />
      </div>
    );
  }
  return (
    <CustomIconContext.Provider value={{ isPro: props.isPro, onOpenUpgrade: props.onOpenUpgrade }}>
      <EditorInner {...props} cachedDoc={resolved.doc} ref={ref} />
    </CustomIconContext.Provider>
  );
});
