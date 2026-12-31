import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LocalNote } from '../db';
import { createdHere } from '../notesRepo';
import { FormatBarContext } from '../formatBarContext';
import { useFooterDividerPref, useFooterPinnedPref } from '../editorPrefs';
import { readTemplateMeta } from '../templates/templateMeta';
import { readDefaultTemplateId } from '../templates/defaultTemplates';
import { withCredentialChanges } from '../userSettings';
import type { NoteOptionsView } from '../NoteOptionsMenu';
import { traitsOf } from '../noteTypes';
import { ProtectedNoteGate } from '../ProtectedNoteGate';
import { useHasPhoneBar } from '../useIsMobile';
import { useTheme } from '../theme';
import { useSpaces } from '../SpacesContext';
import { useEditorSession } from '../useNoteEditing';
import { proUnlocked } from '../demo';
import { usePushFailure } from '../pushFailures';
import { noteLinkKey, parseNoteLinkTarget } from '../noteLinks';
import { deriveExcerpt, entryDayOf, hasStructuredBody, isKnownNoteType, noteLinkName, shareSurface } from '../notesViewUtils';
import { Banner } from '../ui';
import { canOpenFullScreen } from '../fullScreen';
import { readPageNumbers } from '../pageNumbers';
import { sameSelectionCounts, type SelectionCounts } from '../wordCountUtils';
import type { NoteEditorPaneProps } from './noteEditorPane/types';
import { NavigationHistory } from './NavigationHistory';
import { useTextViews } from './noteEditorPane/useTextViews';
import { useBodyFocus } from './noteEditorPane/useBodyFocus';
import { useTagRow } from './noteEditorPane/useTagRow';
import { usePaneActions } from './noteEditorPane/usePaneActions';
import { useCornerPills } from './noteEditorPane/useCornerPills';
import { renderStatusBar } from './noteEditorPane/statusBar';
import { detailColumn } from '../detailPane';
import { renderPaneHeader, useTitleWrap } from './noteEditorPane/paneHeader';
import { renderCanvasBody } from './noteEditorPane/canvasBody';
import { renderStructuredBody } from './noteEditorPane/structuredBody';
import { renderTextBody } from './noteEditorPane/textBody';
import { useSourceMountKey } from '../sourceSurface/mountKey';
import { focusNextSurface } from '../sourceSurface/registry';
import { setVimKeys, useVimKeys } from '../vim/vimPrefs';
import { vimAllowed, vimPlatformOk } from '../vim/vimAllowed';
// Template editor banner loads on demand only while editing a template.
const TemplateEditorBannerLazy = lazy(() => import('../templates/TemplateEditorBanner').then((m) => ({ default: m.TemplateEditorBanner })));

export type { NoteEditorPaneProps } from './noteEditorPane/types';

export function NoteEditorPane(props: NoteEditorPaneProps) {
  const { t } = useTranslation('notes');
  const { trackersVisible } = useSpaces();
  const { position: barPosition, layout: barLayout } = useContext(FormatBarContext);
  const [barSlot, setBarSlot] = useState<HTMLDivElement | null>(null);
  // The vim editor's mode bar: its row under the scrolling column, and
  // whether it is in it.
  const [vimBarSlot, setVimBarSlot] = useState<HTMLDivElement | null>(null);
  const [vimBar, setVimBar] = useState(false);
  const [notesDock, setNotesDock] = useState<HTMLDivElement | null>(null);
  const [vaultChipSlot, setVaultChipSlot] = useState<HTMLSpanElement | null>(null);
  const footerPinned = useFooterPinnedPref();
  const footerDivider = useFooterDividerPref();
  /** The name the contact form's draft spells, while it is still being typed.
   *  The title field shows it in grey below, so a new contact wears its name at
   *  the top before it has a title to wear. Nothing writes it: the form buffers
   *  its draft and Cancel drops it, so a title stored from a keystroke would
   *  outlive the edit that spelled it. */
  const [contactDraftName, setContactDraftName] = useState('');
  const [personaDraftName, setPersonaDraftName] = useState('');
  const [customDraftPreset, setCustomDraftPreset] = useState<string | undefined>(undefined);
  // The last sync pass could not push this note (pushFailures.ts).
  const pushFailure = usePushFailure(props.selected.id);
  const { theme, contentWidth, cycleContentWidth, openReadOnly } = useTheme();
  const {
    selected,
    view,
    notes,
    liveLinkNotes,
    bookmarkKeys,
    bookmarkClip,
    auth,
    onOpenTrackerSettings,
    onOpenGraph,
    spellcheck,
    invisibles,
    setInvisibles,
    toolbarVisible,
    toggleToolbar,
    selectedEditorMode,
    setEditorModeOverrides,
    flushEditingBody,
    titleFocused,
    setTitleFocused,
    setEditorFocused,
    titleLongPress,
    bodyOverflows,
    editorRevision,
    userSettings,
    mutateSettings,
    tagCounts,
    isNoteLocked,
    folderChipFor,
    suggestChipsFor,
    refresh,
    onRevealNote,
    onOpenNoteLink,
    handleSelectTag,
    handleCloseEditor,
    handleHistory,
    handleBurnShare,
    showShareMenu,
    setShowShareMenu,
    exportSingleMarkdown, exportSingleHtml, exportSingleImage, exportSingleDocx, exportSingleXlsx, exportSingleCsv,
    printNote,
    exportDrawing,
    exportCanvas,
    exportDoodle,
    showNoteOptions,
    setShowNoteOptions,
    setSelectedId,
    setDeleteConfirm,
    onRequestRemoveProtection,
    isItemProtected,
    removeProtectionFor,
    setRemoveProtectionFor,
    openHistory,
    setShowUpgrade,
    onSetPinForProtect,
    onPinUnlocked,
    onLockProtected,
    setFolderPicker,
    layout: { gridMode, mobileTabIndex, mobileEditing, footerVisible, keyboardUp, noteJump, barOver },
    zen: { zenMode, setZenMode, zenToolbar, setZenToolbar },
    fullScreen,
    headerNav: { quickActionsTier, headerCompact, headerShowCalendar, history },
    paneRefs: {
      titleInputRef, tagInputRef, editorRef, drawingFlushRef, setHeaderRow, noteOptionsButtonRef,
      setStickyTagRow, setNoteScroller,
    },
    editing: {
      handleTitleChange, handleTitleFocus, handleTitleBlur, handleBodyChange, registerEditorBody,
      handleTagsChange, handleTrackersChange, handleTrackersPatch, handleVaultSave,
    },
    noteMenu: {
      noteColor, onOpenOnDeviceAi, onPickNoteIcon, handleToggleStar, handleToggleArchive, setJournalDate, setNoteDate, setNotePriority, setCreatedAt,
      journalDays, requestTrash, handleRestore, handleDuplicate, translateNote, saveIdentityAsContact, splitNote, onOverSyncLimit, canUncheckAllTasks,
      handleUncheckAllTasks, canDeleteCheckedTasks, handleDeleteCheckedTasks,
      canSortTasksByStatus, handleSortTasksByStatus, handleSetLocked, handleSetPinProtected,
      onCopyShortcut, onCopyNoteLink, spaceMove, schedule,
    },
  } = props;
  // True while a menu has asked to take this note's protection off. The gate
  // does the asking, so an open note gets the same two checks as a locked one.
  const removingProtection = removeProtectionFor === selected.id;
  /** A type a newer build added. This build cannot read its body, so the item
   *  is read-only here and the body area holds a notice instead of an editor. */
  const knownType = isKnownNoteType(selected.type);
  const traits = traitsOf(selected.type);
  // The drawing's full-screen call, set by DrawingItem for the header button.
  const drawingFullScreen = useRef<(() => void) | null>(null);
  const hasPhoneBar = useHasPhoneBar();
  const { wrapTitle, phoneLayout } = useTitleWrap({ titleInputRef, titleFocused, selected });
  const presetInTagRow = selected.type === 'custom' && customDraftPreset !== undefined && !phoneLayout && !headerCompact;
  const presetSlot = presetInTagRow ? vaultChipSlot : null;
  const structuredBody = hasStructuredBody(selected.type);
  /**
   * True when the markdown editor is under the header, so Zen's markdown toggle
   * has a toolbar to switch. A structured form or the PIN gate has none, and
   * the toggle would switch a bar that is not on screen.
   */
  const markdownBody = !structuredBody && !isNoteLocked(selected);
  // Full-screen reading/presenting mode: desktop text notes only (drawings
  // have their own full-screen canvas button in the same header slot).
  const canFullScreen = !hasPhoneBar && canOpenFullScreen(selected, view, isNoteLocked(selected), removingProtection);
  const inFullScreen = fullScreen.active && canFullScreen;
  const fullScreenTitle = selected.title.trim() || (selected.type === 'journal' ? entryDayOf(selected) : '');
  const pageNumbers = readPageNumbers(userSettings.pageNumbers);
  const [fsPageNumbersOverride, setFsPageNumbersOverride] = useState<boolean | null>(null);
  useEffect(() => {
    if (!inFullScreen) setFsPageNumbersOverride(null);
  }, [inFullScreen, selected.id]);
  const showFsPageNumbers = inFullScreen && (fsPageNumbersOverride ?? (pageNumbers.placement !== 'off' && pageNumbers.fullScreen));
  const showEditorPageNumbers = !zenMode && !inFullScreen && pageNumbers.placement !== 'off' && pageNumbers.editor;
  const fsPagePlacement = pageNumbers.placement === 'off' ? 'center' : pageNumbers.placement;
  /**
   * "Open notes read-only": this device opens a text note read-only. Turn off
   * edits it until the note is left; a note written here this session opens
   * for editing. The note's own Read-only flag still wins.
   */
  const [editingId, setEditingId] = useState<string | null>(null);
  useEffect(() => { setEditingId(null); }, [selected.id]);
  const isTemplate = selected.type === 'template';
  const deviceReadOnly = openReadOnly && markdownBody && !isTemplate && view !== 'trash' && selected.locked !== 1
    && editingId !== selected.id && !createdHere(selected.id);
  /** No edits to the text (readOnlyText) or to the header title (titleLocked). */
  const readOnlyText = selected.locked === 1 || deviceReadOnly, titleLocked = readOnlyText || !knownType || isNoteLocked(selected) || removingProtection;
  /**
   * The open note's editing session (useNoteEditing.ts): each mount saves
   * under its own key and records the body it mounted with, so a save from an
   * editor whose row was rewritten under it is refused. A drawing's canvas
   * shares the key; `liveBody` is the last text the editor sent.
   */
  const editorShown = markdownBody && knownType && !removingProtection;
  // Undo and redo are format bar items (Settings > Toolbar). The tag row's
  // pair, for a touch screen with no keys, stands in only where this note
  // shows no format bar (the bar turned off, a read-only note), and not for
  // a person who hid both: hidden in Settings means hidden everywhere.
  const isCanvasLike = selected.type === 'drawing' || selected.type === 'canvas' || selected.type === 'doodle';
  const column = structuredBody && !isCanvasLike && knownType ? detailColumn(selected.type) : 'pn-content-col';
  const isCanvasSelected = selected.type === 'canvas';
  const embedSource = liveLinkNotes ?? notes;
  const embedLockedKey = isCanvasSelected ? embedSource.filter(isNoteLocked).map((n) => n.id).join(' ') : '';
  const embedIndex = useMemo(() => {
    if (!isCanvasSelected) return null;
    type Entry = { note: LocalNote; name: string; locked: boolean };
    const byLower = new Map<string, Entry>();
    const byKey = new Map<string, Entry>();
    const keys = new Set<string>();
    for (const n of embedSource) {
      if (n.deleted === 1 || n.trashed === 1 || n.type === 'template') continue;
      const locked = isNoteLocked(n);
      const name = noteLinkName(n, locked);
      const entry: Entry = { note: n, name, locked };
      const lower = name.toLowerCase();
      if (!byLower.has(lower)) byLower.set(lower, entry);
      const key = noteLinkKey(name);
      if (key) {
        keys.add(key);
        if (!byKey.has(key)) byKey.set(key, entry);
      }
    }
    return { byLower, byKey, keys };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isNoteLocked changes identity every render; embedLockedKey carries what it reads.
  }, [isCanvasSelected, embedSource, embedLockedKey]);
  const lookupEmbedNote = useCallback((rawTitle: string) => {
    const clean = rawTitle.trim();
    if (!clean || !embedIndex) return null;
    const parsed = parseNoteLinkTarget(clean, (name) => embedIndex.keys.has(noteLinkKey(name)));
    const targetName = parsed.note || clean;
    const key = noteLinkKey(targetName);
    const entry = embedIndex.byLower.get(targetName.toLowerCase()) ?? (key ? embedIndex.byKey.get(key) : undefined);
    if (!entry) return null;
    return {
      id: entry.note.id,
      title: entry.name || clean,
      excerpt: entry.locked ? '' : deriveExcerpt(entry.note, false),
      locked: entry.locked,
    };
  }, [embedIndex]);
  const canShowToolbar = !inFullScreen && editorShown && view !== 'trash' && !readOnlyText;
  const barShown = canShowToolbar && (zenMode ? zenToolbar : toolbarVisible);
  const offerHistory = canShowToolbar && !barShown && !(barLayout.hidden.includes('undo') && barLayout.hidden.includes('redo'));
  const session = useEditorSession(
    selected,
    `${editorRevision}|${selectedEditorMode}|${editorShown}`,
    editorShown || isCanvasLike,
    { handleBodyChange, registerEditorBody, flushEditingBody },
  );
  const editorKey = session.key;
  // The Markdown view's mount: with vim allowed, a newer version of the note
  // goes into it in place instead of a remount (spec 6.4, Sync).
  const vimKeys = useVimKeys();
  const vimOn = vimAllowed({
    on: vimKeys, isPro: proUnlocked(auth.isPro), isProtected: isItemProtected(selected), readOnly: view === 'trash' || readOnlyText,
  });
  const sourceKey = useSourceMountKey(selected.id, editorRevision, vimOn);
  // The two views of a text note (noteEditorPane/useTextViews.tsx)
  const {
    titleSymbolRef, toggleEditorMode, enterFullScreen, canSwitchEditorMode, noteSpellOff, titleSpellcheck, paneEl, setScroller,
    footerScreen, split, previewFirst, lineNumbers, sourceControls, formattedControls, scrollPage, editorPageBadge, hasCenterPage,
    sourceRef, showFormattedFocused, formattedReady,
  } = useTextViews({
    editorRef, session, setEditorModeOverrides, selected, selectedEditorMode, fullScreen, markdownBody, view, readOnlyText,
    spellcheck, setNoteScroller, editorShown, props, showFsPageNumbers, showEditorPageNumbers, inFullScreen, vimOn, pageNumbers, t,
  });

  // Focus and keys of the body (noteEditorPane/useBodyFocus.ts)
  const {
    idle, bindSourceRef, focusBody, structuredColRef, focusFirstField,
  } = useBodyFocus({
    props, selectedEditorMode, selected, editorRevision, editorRef, canSwitchEditorMode, toggleEditorMode, showNoteOptions, session,
    sourceRef,
  });
  /** Where Share sits for this note: nowhere while it is gated (shareSurface). */
  const share = shareSurface(isNoteLocked(selected), zenMode || headerCompact);
  // The view the "..." menu opens on: the header's convert button opens it
  // straight on the type list, the "..." button on the main view.
  const [optionsStartView, setOptionsStartView] = useState<NoteOptionsView>('main');
  const [historyAnchor, setHistoryAnchor] = useState<HTMLButtonElement | null>(null);
  // The tag row and the place (noteEditorPane/useTagRow.ts)
  const {
    locationOpenFor, setLocationOpenFor, photoPlaceOffer, setPhotoPlaceOffer, handlePhotoGps, folderChip, touchHistoryInRow,
    tagRowShown, tagRowRef, openTagRow, toggleTagRow, addLocation, canToggleTagRow,
  } = useTagRow({
    selected, view, traits, folderChipFor, offerHistory, zenMode, inFullScreen, setStickyTagRow, tagInputRef, userSettings,
  });
  // What the header, the menu and the notice row do (noteEditorPane/usePaneActions.ts)
  const {
    scheduleSub, setScheduleSub, openScheduleAt, convertNoteType, setProtectionFromForm, noteGuards, unarchive, states, stateActions,
  } = usePaneActions({
    setOptionsStartView, setShowNoteOptions, schedule, selected, refresh, onRevealNote, handleSetPinProtected,
    onRequestRemoveProtection, auth, handleSetLocked, setShowUpgrade, openHistory, onSetPinForProtect, setFolderPicker,
    deviceReadOnly, setEditingId, handleToggleArchive, view, onLockProtected,
  });
  // The corner pills (noteEditorPane/useCornerPills.tsx)
  const {
    findPill, bodyControls, setCursorNoteId, connections,
  } = useCornerPills({
    selectedEditorMode, split, bodyOverflows, t, editorRef, mobileTabIndex, selected, isNoteLocked, props, userSettings, mutateSettings,
    session, view, readOnlyText, auth, onOpenOnDeviceAi, onOpenGraph, onRevealNote, idle,
  });

  // With the bar at the bottom, the pane keeps a row for it under the
  // scrolling column (see Editor's toolbarSlot).
  const sourceSearch = {
    isPro: auth.isPro ?? false,
    onOpenUpgrade: (trigger: 'replace') => setShowUpgrade({ trigger }),
  };

  // Visual items (drawing, canvas, doodle) always keep their toolbar reachable.
  const barBelow = !inFullScreen && barPosition === 'bottom' && (isCanvasLike || barShown);

  // The format bar's row at the bottom: outside the scrolling column, so the
  // bar never moves. It clears the home indicator only when last on screen
  // (over the keyboard there is none, yet iOS still reports the inset).
  // Under a floating phone bar (barOver) it rides above the bar with a
  // transform, so its height never changes while the note scrolls.
  const barRow = barBelow && (
    <div className={`shrink-0 border-t border-divider bg-surface-2 ${barOver
      ? `relative z-10 pb-[var(--pn-safe-bottom)] transition-transform duration-200 ease-out motion-reduce:transition-none ${barOver.away ? '' : 'translate-y-[calc(var(--pn-safe-bottom)-var(--pn-phone-bar-h,3.5rem))]'}`
      : footerVisible || keyboardUp ? '' : 'pb-[var(--pn-safe-bottom)]'}`}>
      <div ref={setBarSlot} className="pn-content-col" data-split={split ? '' : undefined} />
    </div>
  );

  // The note status bar (counts, view menu, page number, Markdown switch).
  // Pinned below the scrolling column so long notes and split panes never slide
  // under it. Vim's mode bar pins it too so it sits flush on the footer row.
  const [selectionCounts, setSelectionCounts] = useState<SelectionCounts | null>(null);
  const onSelectionChange = useCallback((next: SelectionCounts | null) => {
    setSelectionCounts((prev) => (sameSelectionCounts(prev, next) ? prev : next));
  }, []);
  useEffect(() => {
    setSelectionCounts(null);
  }, [selected.id, selectedEditorMode, editorRevision, editorShown, inFullScreen]);
  const showStatusBar = !zenMode && !inFullScreen;
  const pinStatusBar = showStatusBar && ((footerScreen && footerPinned) || vimBar);
  const canToggleVim = canSwitchEditorMode && vimPlatformOk() && !isItemProtected(selected);
  const vimDoorOn = vimKeys && proUnlocked(auth.isPro);
  const vimMenuActive = vimDoorOn && selectedEditorMode === 'markdown';
  const toggleVimDoor = (switchToMarkdown: boolean) => {
    if (!proUnlocked(auth.isPro)) {
      setShowNoteOptions(false);
      setShowUpgrade({ trigger: 'vim' });
      return;
    }
    // From Formatted view the pill shows off because Vim is not running there;
    // one click enters Markdown with Vim on instead of turning the saved pref off.
    if (switchToMarkdown && selectedEditorMode !== 'markdown') {
      if (!vimKeys) setVimKeys(true);
      toggleEditorMode();
      return;
    }
    focusNextSurface(paneEl);
    setVimKeys(!vimKeys);
  };
  const vimMenuDoor = canToggleVim ? { on: vimMenuActive, onToggle: () => toggleVimDoor(true) } : undefined;
  const vimFooterDoor = canToggleVim && selectedEditorMode === 'markdown'
    ? { on: vimDoorOn, isPro: auth.isPro ?? false, onToggle: () => toggleVimDoor(false) }
    : undefined;
  const statusBarRow = renderStatusBar({
    showStatusBar, footerDivider, vimBar, hasCenterPage, pageNumbers, editorPageBadge, session, selected, splitNote, view, isTemplate,
    onOverSyncLimit, selectedEditorMode, invisibles, setInvisibles, showEditorPageNumbers, mutateSettings, footerScreen,
    footerPinned, readOnlyText, toggleEditorMode, t, selectionCounts, vimFooterDoor,
  });

  return (
    <>
      {renderPaneHeader({
        wrapTitle, phoneLayout, column, inFullScreen, setHeaderRow, split, handleCloseEditor, t, gridMode, props, headerCompact, view, mobileTabIndex, history,
        setHistoryAnchor, titleInputRef, selected, titleLocked, titleSymbolRef, userSettings, handleTitleChange, tagInputRef,
        canToggleTagRow, openTagRow, focusBody, setTitleFocused, handleTitleFocus, handleTitleBlur, titleLongPress, titleSpellcheck,
        isNoteLocked, traits, contactDraftName, personaDraftName, customDraftPreset, presetSlot, zenMode, isTemplate, auth, quickActionsTier, noteGuards,
        handleDuplicate, setOptionsStartView, setShowNoteOptions, toggleTagRow, tagRowShown, handleRestore, setDeleteConfirm, share,
        handleTrackersPatch,
        showShareMenu, setShowShareMenu, noteOptionsButtonRef, exportSingleMarkdown, exportSingleHtml, exportSingleImage, exportSingleDocx, exportSingleXlsx, exportSingleCsv, printNote,
        handleBurnShare, exportDrawing, exportCanvas, exportDoodle, theme, onCopyShortcut, onCopyNoteLink, pageNumbers,
        mutateSettings, headerShowCalendar, schedule, openScheduleAt, isCanvasLike, hasPhoneBar, drawingFullScreen, markdownBody,
        zenToolbar, setZenToolbar, contentWidth, cycleContentWidth, canShowToolbar, toolbarVisible, toggleToolbar,
        setScheduleSub, showNoteOptions, session, spaceMove, translateNote, saveIdentityAsContact, handleToggleStar, unarchive,
        handleToggleArchive, onLockProtected, requestTrash, optionsStartView, convertNoteType, setJournalDate, journalDays,
        setNoteDate, setNotePriority, setCreatedAt, scheduleSub, noteColor, onPickNoteIcon, readOnlyText,
        addLocation, canSwitchEditorMode, selectedEditorMode, toggleEditorMode, canFullScreen, enterFullScreen, spellcheck,
        noteSpellOff, editorRef, canUncheckAllTasks, handleUncheckAllTasks, canDeleteCheckedTasks, handleDeleteCheckedTasks,
        canSortTasksByStatus, handleSortTasksByStatus, setZenMode, vimMenuDoor,
      })}
      {historyAnchor && (
        <NavigationHistory anchor={historyAnchor} history={history} notes={notes} isNoteLocked={isNoteLocked} onClose={() => setHistoryAnchor(null)} />
      )}
      {/* Not backed up: the server refused this note on the last pass. Sits
          under the header so the header keeps its fixed height, and has no
          dismiss - the only thing that clears it is a pass that pushes the
          note. */}
      {!inFullScreen && pushFailure && (
        <Banner tone="warning">
          {pushFailure.reason === 'too_large'
            ? t('editor.notBackedUpTooLarge')
            : t('editor.notBackedUpFailed', { message: pushFailure.message })}
        </Banner>
      )}
      {!inFullScreen && isTemplate && view !== 'trash' && props.templates && (() => {
        const meta = readTemplateMeta(selected.trackers);
        const isDefaultForType = readDefaultTemplateId(userSettings.defaultTemplates, meta.targetType) === selected.id;
        return (
          <Suspense fallback={null}>
            <TemplateEditorBannerLazy
              noteId={selected.id}
              meta={meta}
              isDefaultForType={isDefaultForType}
              split={split}
              onChangeMeta={(next) => props.templates!.onChangeMeta(selected.id, next)}
              onToggleDefault={(on) => props.templates!.onToggleDefault(selected.id, meta.targetType, on)}
              onPickIcon={() => onPickNoteIcon(selected.id)}
              onOpenTemplates={props.templates!.onOpenTemplates}
              onUseTemplate={() => props.templates!.onUseTemplate(selected)}
              onInsertBodyToken={(token) => {
                if (selectedEditorMode === 'markdown') sourceRef.current?.insertText(token);
                else editorRef.current?.insertPlainText(token);
              }}
            />
          </Suspense>
        );
      })()}
      {/* PIN-protect gate - covers the editor until the user
          unlocks. Unlocking here sets the shared session
          timer, so any other protected notes also become
          accessible for the configured duration.
          It also stands in for a modal when a menu asks to take the
          protection off an open note: same two checks, one screen. */}
      {isNoteLocked(selected) || removingProtection ? (
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 pt-0 pb-6">
          <ProtectedNoteGate
            phrase={auth.phrase}
            onUnlock={() => onPinUnlocked(selected.id)}
            initialIntent={removingProtection ? 'remove' : 'unlock'}
            onExitRemove={() => setRemoveProtectionFor(null)}
            onRemoveProtection={() => {
              setRemoveProtectionFor(null);
              void handleSetPinProtected(selected.id, false);
            }}
            onCancel={() => setSelectedId(null)}
            userSettings={userSettings}
            onSettingsChange={(next, base) => {
              mutateSettings((prev) => withCredentialChanges(prev, base, next));
            }}
          />
        </div>
      ) : !knownType ? (
        /* Neither the editor nor a form: either would read the body as
           something it is not, and a keystroke in the editor writes markdown
           over it. The title above is read-only and the tag row stays out;
           the menus still pin, protect, move and trash the item like any
           other. */
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
          <p className="max-w-sm text-row text-pn-muted">
            {t('editor.unknownType')}
          </p>
        </div>
      ) : isCanvasLike ? (
        /* Visual items (Drawing, Canvas, Doodle) fill the pane edge to edge. */
        renderCanvasBody({
          zenMode, view, selected, tagInputRef, tagCounts, handleTagsChange, handleSelectTag, folderChipFor, suggestChipsFor, states,
          stateActions, editorRevision, drawingFullScreen, drawingFlushRef, barSlot, handleBodyChange, editorKey, onOpenNoteLink,
          lookupEmbedNote, barRow, isItemProtected,
        })
      ) : structuredBody ? (
        renderStructuredBody({
          notes, onRevealNote,
          idle, column, keyboardUp, notesDock, selectedEditorMode, onOpenNoteLink, structuredColRef, zenMode, view, selected, tagInputRef,
          tagCounts, handleTagsChange, handleSelectTag, focusFirstField, folderChipFor, suggestChipsFor, states, stateActions,
          setContactDraftName, setPersonaDraftName, setCustomDraftPreset, handleTitleChange, handleBodyChange, setProtectionFromForm, onOpenGraph, auth, bookmarkKeys,
          bookmarkClip, handleVaultSave, onSetPinForProtect, setShowUpgrade, userSettings, mutateSettings, setNotesDock, presetInTagRow, vaultChipSlot, setVaultChipSlot,
        })
      ) : (
        renderTextBody({
          inFullScreen, fullScreen, showFsPageNumbers, setFsPageNumbersOverride, pageNumbers, scrollPage, fsPagePlacement,
          setScroller, pinStatusBar, footerVisible, barOver, split, fullScreenTitle, tagRowShown, tagRowRef, selected, tagInputRef, tagCounts,
          handleTagsChange, handleSelectTag, focusBody, isTemplate, suggestChipsFor, folderChip, locationOpenFor, setLocationOpenFor,
          handleTrackersPatch, onOpenGraph, auth, traits, touchHistoryInRow, t, mobileTabIndex, handleHistory, zenMode, view,
          photoPlaceOffer, setPhotoPlaceOffer, schedule, mobileEditing, session, openScheduleAt, setShowUpgrade,
          handleTrackersChange, userSettings, mutateSettings, readOnlyText, onOpenTrackerSettings, notes, isNoteLocked,
          selectedEditorMode, states, stateActions, editorRevision, bindSourceRef, idle, noteSpellOff, sourceSearch, zenToolbar,
          toolbarVisible, toggleEditorMode, barPosition, barSlot, vimBar, vimBarSlot, setVimBarSlot, setVimBar, props, sourceControls,
          lineNumbers, paneEl, previewFirst, findPill,
          connections, editorRef, handlePhotoGps, setEditorFocused, setCursorNoteId, handleTitleChange, bodyControls,
          canSwitchEditorMode, formattedControls, noteJump, showStatusBar, statusBarRow, barRow, sourceKey,
          onSelectionChange, showFormattedFocused, formattedReady, trackersVisible,
        })
      )}
    </>
  );
}
