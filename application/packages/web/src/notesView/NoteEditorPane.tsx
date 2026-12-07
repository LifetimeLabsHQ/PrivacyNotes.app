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
import { useEditorSession } from '../useNoteEditing';
import { proUnlocked } from '../demo';
import { usePushFailure } from '../pushFailures';
import { noteLinkKey, parseNoteLinkTarget } from '../noteLinks';
import { deriveExcerpt, entryDayOf, hasStructuredBody, isKnownNoteType, noteLinkName, shareSurface } from '../notesViewUtils';
import { Banner } from '../ui';
import { canOpenFullScreen } from '../fullScreen';
import { readPageNumbers } from '../pageNumbers';
import type { NoteEditorPaneProps } from './noteEditorPane/types';
import { useTextViews } from './noteEditorPane/useTextViews';
import { useBodyFocus } from './noteEditorPane/useBodyFocus';
import { useTagRow } from './noteEditorPane/useTagRow';
import { usePaneActions } from './noteEditorPane/usePaneActions';
import { useCornerPills } from './noteEditorPane/useCornerPills';
import { renderStatusBar } from './noteEditorPane/statusBar';
import { renderPaneHeader } from './noteEditorPane/paneHeader';
import { renderCanvasBody } from './noteEditorPane/canvasBody';
import { renderStructuredBody } from './noteEditorPane/structuredBody';
import { renderTextBody } from './noteEditorPane/textBody';
// Template editor banner loads on demand only while editing a template.
const TemplateEditorBannerLazy = lazy(() => import('../templates/TemplateEditorBanner').then((m) => ({ default: m.TemplateEditorBanner })));

export type { NoteEditorPaneProps } from './noteEditorPane/types';

export function NoteEditorPane(props: NoteEditorPaneProps) {
  const { t } = useTranslation('notes');
  const { position: barPosition, layout: barLayout } = useContext(FormatBarContext);
  const [barSlot, setBarSlot] = useState<HTMLDivElement | null>(null);
  const [notesDock, setNotesDock] = useState<HTMLDivElement | null>(null);
  const [personaChipSlot, setPersonaChipSlot] = useState<HTMLSpanElement | null>(null);
  const footerPinned = useFooterPinnedPref();
  const footerDivider = useFooterDividerPref();
  /** The name the contact form's draft spells, while it is still being typed.
   *  The title field shows it in grey below, so a new contact wears its name at
   *  the top before it has a title to wear. Nothing writes it: the form buffers
   *  its draft and Cancel drops it, so a title stored from a keystroke would
   *  outlive the edit that spelled it. */
  const [contactDraftName, setContactDraftName] = useState('');
  const [personaDraftName, setPersonaDraftName] = useState('');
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
    exportSingleMarkdown,
    exportSingleHtml,
    exportSingleImage,
    exportSingleDocx,
    printNote,
    exportDrawing,
    exportCanvas,
    exportDoodle,
    showNoteOptions,
    setShowNoteOptions,
    setSelectedId,
    setDeleteConfirm,
    onRequestRemoveProtection,
    removeProtectionFor,
    setRemoveProtectionFor,
    openHistory,
    setShowUpgrade,
    onSetPinForProtect,
    onPinUnlocked,
    onLockProtected,
    setFolderPicker,
    layout: { gridMode, isMobile, mobileTabIndex, mobileEditing, footerVisible, keyboardUp, noteJump },
    zen: { zenMode, setZenMode, zenToolbar, setZenToolbar },
    fullScreen,
    headerNav: { quickActionsTier, headerCompact, headerShowCalendar, canGoBack, canGoForward, onHistoryStep },
    paneRefs: {
      titleInputRef, tagInputRef, editorRef, drawingFlushRef, setHeaderRow, noteOptionsButtonRef,
      setStickyTagRow, setNoteScroller,
    },
    editing: {
      handleTitleChange, handleTitleFocus, handleTitleBlur, handleBodyChange, registerEditorBody,
      handleTagsChange, handleTrackersChange, handleTrackersPatch, handleVaultSave,
    },
    noteMenu: {
      noteColor, onSetNoteColor, onOpenColorSettings, onOpenOnDeviceAi, onPickNoteIcon, handleToggleStar, handleToggleArchive, setJournalDate, setNoteDate, setNotePriority,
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
  const structuredBody = hasStructuredBody(selected.type);
  /**
   * True when the markdown editor is the thing under the header, so Zen's
   * markdown toggle has a toolbar to switch. Two states fail that test.
   * Bookmarks, contacts and vault items replace the editor with a structured
   * form, which has no toolbar at any width, and a type this build does not
   * know replaces it with a notice. A PIN-protected note replaces it with the
   * unlock gate until the user enters the PIN. In both the toggle shows and
   * switches a bar that is not on screen.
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
   * "Open notes read-only" (#824): this device opens a text note read-only
   * without writing a thing to it. Turn off edits it until the note is left;
   * a note written here this session opens for editing. The note's own
   * Read-only flag stays apart and still wins.
   */
  const [editingId, setEditingId] = useState<string | null>(null);
  useEffect(() => { setEditingId(null); }, [selected.id]);
  const isTemplate = selected.type === 'template';
  const deviceReadOnly = openReadOnly && markdownBody && !isTemplate && view !== 'trash' && selected.locked !== 1
    && editingId !== selected.id && !createdHere(selected.id);
  /** No edits to the text (readOnlyText) or to the header title (titleLocked). */
  const readOnlyText = selected.locked === 1 || deviceReadOnly, titleLocked = readOnlyText || !knownType || isNoteLocked(selected) || removingProtection;
  /**
   * The open note's editing session (useNoteEditing.ts): each markdown editor
   * mount saves under a key of its own and records the body it mounted with,
   * so a save from an editor whose row was rewritten under it is refused
   * (#497). A new key comes with every new mount: another note, a remount,
   * the other editor mode, or the editor coming back from behind the PIN
   * gate, the one that takes the protection off included. A drawing's canvas
   * saves under the same key, so a restore or a pull that rewrote its row is
   * refused the same way. The session also holds the text the editor sent
   * last (`liveBody`) for everything here that shows it.
   */
  const editorShown = markdownBody && knownType && !removingProtection;
  // Undo and redo are format bar items (Settings > Toolbar). The tag row's
  // pair, for a touch screen with no keys, stands in only where this note
  // shows no format bar (the bar turned off, a read-only note), and not for
  // a person who hid both: hidden in Settings means hidden everywhere.
  // Spec: docs/internal/specs/format-bar.md
  const isCanvasLike = selected.type === 'drawing' || selected.type === 'canvas' || selected.type === 'doodle';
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
  const barShown = !inFullScreen && editorShown && (zenMode ? zenToolbar : toolbarVisible) && view !== 'trash' && !readOnlyText;
  const barHasHistory = barShown || (barLayout.hidden.includes('undo') && barLayout.hidden.includes('redo'));
  const session = useEditorSession(
    selected,
    `${editorRevision}|${selectedEditorMode}|${editorShown}`,
    editorShown || isCanvasLike,
    { handleBodyChange, registerEditorBody, flushEditingBody },
  );
  const editorKey = session.key;
  // The two views of a text note (noteEditorPane/useTextViews.tsx)
  const {
    titleSymbolRef, toggleEditorMode, enterFullScreen, canSwitchEditorMode, noteSpellOff, titleSpellcheck, paneEl, setScroller,
    footerScreen, split, previewFirst, lineNumbers, sourceControls, formattedControls, scrollPage, editorPageBadge, hasCenterPage,
  } = useTextViews({
    editorRef, session, setEditorModeOverrides, selected, selectedEditorMode, fullScreen, markdownBody, view, readOnlyText,
    spellcheck, setNoteScroller, editorShown, props, showFsPageNumbers, showEditorPageNumbers, inFullScreen, pageNumbers, t,
  });

  // Focus and keys of the body (noteEditorPane/useBodyFocus.ts)
  const {
    sourceRef, idle, bindSourceRef, focusBody, structuredColRef, focusFirstField,
  } = useBodyFocus({
    props, selectedEditorMode, selected, editorRevision, editorRef, canSwitchEditorMode, toggleEditorMode, showNoteOptions, session,
  });
  /** Where Share sits for this note: nowhere while it is gated (shareSurface). */
  const share = shareSurface(isNoteLocked(selected), zenMode || headerCompact);
  // The view the "..." menu opens on: the header's convert button opens it
  // straight on the type list, the "..." button on the main view.
  const [optionsStartView, setOptionsStartView] = useState<NoteOptionsView>('main');
  // The tag row and the place (noteEditorPane/useTagRow.ts)
  const {
    locationOpenFor, setLocationOpenFor, photoPlaceOffer, setPhotoPlaceOffer, handlePhotoGps, folderChip, touchHistoryInRow,
    tagRowShown, tagRowRef, openTagRow, toggleTagRow, addLocation, toolbarSwitch, canToggleTagRow,
  } = useTagRow({
    selected, view, traits, folderChipFor, barHasHistory, zenMode, inFullScreen, setStickyTagRow, tagInputRef,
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
    selectedEditorMode, split, bodyOverflows, t, editorRef, isMobile, selected, isNoteLocked, props, userSettings, mutateSettings,
    session, view, readOnlyText, auth, onOpenOnDeviceAi, onOpenGraph, onRevealNote, idle,
  });

  // With the bar at the bottom, the pane keeps a row for it under the
  // scrolling column (see Editor's toolbarSlot).
  const sourceSearch = {
    isPro: auth.isPro ?? false,
    onOpenUpgrade: (trigger: 'replace') => setShowUpgrade({ trigger }),
  };

  // Visual items (drawing, canvas, doodle) always keep their toolbar reachable.
  const barBelow = !inFullScreen && barPosition === 'bottom' && (isCanvasLike
    || ((zenMode ? zenToolbar : toolbarVisible) && view !== 'trash' && !readOnlyText));

  // The format bar's row when it sits at the bottom: outside the scrolling
  // column, so the note scrolls and bounces under it and the bar never
  // moves. It keeps clear of the home indicator only when it is the last
  // thing on the screen: over the keyboard there is none, and iOS still
  // reports the inset there (GitHub #533). A drawing's toolbar uses it too.
  const barRow = barBelow && (
    <div className={`shrink-0 border-t border-divider bg-surface-2 ${footerVisible || keyboardUp ? '' : 'pb-[var(--pn-safe-bottom)]'}`}>
      <div ref={setBarSlot} className="pn-content-col" data-split={split ? '' : undefined} />
    </div>
  );

  // The note status bar (counts, view menu, page number, Markdown switch).
  // When pinned on desktop, it lives as a sibling below the scrolling column
  // (like `barRow`) rather than `sticky bottom-0` inside it, so typing near
  // the end of a long note, split preview and side-by-side panes never slide
  // under it (GitHub #1125).
  const showStatusBar = !zenMode && !inFullScreen;
  const pinStatusBar = showStatusBar && footerPinned && footerScreen;
  const statusBarRow = renderStatusBar({
    showStatusBar, footerDivider, hasCenterPage, pageNumbers, editorPageBadge, session, selected, splitNote, view, isTemplate,
    onOverSyncLimit, selectedEditorMode, invisibles, setInvisibles, showEditorPageNumbers, mutateSettings, footerScreen,
    footerPinned, readOnlyText, toggleEditorMode, t,
  });

  return (
    <>
      {/* Editor header - fixed h-14 so its bottom border lines up
          with the sidebar brand row and the notes list header across
          all three columns. The title is a single line (it truncates
          with a soft fade rather than wrapping) so the header height
          never changes and the dividers stay aligned. In Zen the
          per-note actions collapse into the "..." menu and the
          markdown-toolbar + Exit Zen toggles sit at the row's end. */}
      {/* data-pn-dock-header: the docked Settings panel starts below it (#741). */}
      {renderPaneHeader({
        inFullScreen, setHeaderRow, split, handleCloseEditor, t, gridMode, props, headerCompact, view, mobileTabIndex, onHistoryStep,
        canGoBack, canGoForward, titleInputRef, selected, titleLocked, titleSymbolRef, userSettings, handleTitleChange, tagInputRef,
        canToggleTagRow, openTagRow, focusBody, setTitleFocused, handleTitleFocus, handleTitleBlur, titleLongPress, titleSpellcheck,
        isNoteLocked, traits, contactDraftName, personaDraftName, titleFocused, zenMode, isTemplate, auth, quickActionsTier, noteGuards,
        handleDuplicate, setOptionsStartView, setShowNoteOptions, toggleTagRow, tagRowShown, handleRestore, setDeleteConfirm, share,
        handleTrackersPatch,
        showShareMenu, setShowShareMenu, noteOptionsButtonRef, exportSingleMarkdown, exportSingleHtml, exportSingleImage, exportSingleDocx, printNote,
        handleBurnShare, exportDrawing, exportCanvas, exportDoodle, theme, onCopyShortcut, onCopyNoteLink, pageNumbers,
        mutateSettings, headerShowCalendar, schedule, openScheduleAt, isCanvasLike, hasPhoneBar, drawingFullScreen, markdownBody,
        zenToolbar, setZenToolbar, contentWidth, cycleContentWidth, toolbarSwitch, toolbarVisible, isMobile, toggleToolbar,
        setScheduleSub, showNoteOptions, session, spaceMove, translateNote, saveIdentityAsContact, handleToggleStar, unarchive,
        handleToggleArchive, onLockProtected, requestTrash, optionsStartView, convertNoteType, setJournalDate, journalDays,
        setNoteDate, setNotePriority, scheduleSub, noteColor, onSetNoteColor, onOpenColorSettings, onPickNoteIcon, readOnlyText,
        addLocation, canSwitchEditorMode, selectedEditorMode, toggleEditorMode, canFullScreen, enterFullScreen, spellcheck,
        noteSpellOff, editorRef, canUncheckAllTasks, handleUncheckAllTasks, canDeleteCheckedTasks, handleDeleteCheckedTasks,
        canSortTasksByStatus, handleSortTasksByStatus, setZenMode,
      })}
      {/* Not backed up: the server refused this note on the last pass. Sits
          under the header so the header keeps its fixed height, and has no
          dismiss - the only thing that clears it is a pass that pushes the
          note. Spec: docs/internal/design/ui-patterns.md (the not-backed-up state) */}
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
              isPro={proUnlocked(auth.isPro)}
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
          lookupEmbedNote, barRow,
        })
      ) : structuredBody ? (
        /* The same centered reading column the notes editor uses - the
           header row wears pn-content-col already, so a left-hugging body
           under a centered title read as two different layouts on wide
           screens (2026-08-22 review). */
        renderStructuredBody({
          keyboardUp, notesDock, selectedEditorMode, onOpenNoteLink, structuredColRef, zenMode, view, selected, tagInputRef,
          tagCounts, handleTagsChange, handleSelectTag, focusFirstField, folderChipFor, suggestChipsFor, states, stateActions,
          setContactDraftName, setPersonaDraftName, handleTitleChange, handleBodyChange, setProtectionFromForm, onOpenGraph, auth, bookmarkKeys,
          bookmarkClip, handleVaultSave, setShowUpgrade, userSettings, setNotesDock, personaChipSlot, setPersonaChipSlot,
        })
      ) : (
        renderTextBody({
          inFullScreen, fullScreen, showFsPageNumbers, setFsPageNumbersOverride, pageNumbers, scrollPage, fsPagePlacement,
          setScroller, pinStatusBar, footerVisible, split, fullScreenTitle, tagRowShown, tagRowRef, selected, tagInputRef, tagCounts,
          handleTagsChange, handleSelectTag, focusBody, isTemplate, suggestChipsFor, folderChip, locationOpenFor, setLocationOpenFor,
          handleTrackersPatch, onOpenGraph, auth, traits, touchHistoryInRow, t, isMobile, handleHistory, zenMode, view,
          photoPlaceOffer, setPhotoPlaceOffer, schedule, mobileEditing, session, openScheduleAt, setShowUpgrade,
          handleTrackersChange, userSettings, mutateSettings, readOnlyText, onOpenTrackerSettings, notes, isNoteLocked,
          selectedEditorMode, states, stateActions, editorRevision, bindSourceRef, idle, noteSpellOff, sourceSearch, zenToolbar,
          toolbarVisible, toggleEditorMode, barPosition, barSlot, props, sourceControls, lineNumbers, paneEl, previewFirst, findPill,
          connections, editorRef, handlePhotoGps, setEditorFocused, setCursorNoteId, handleTitleChange, bodyControls,
          canSwitchEditorMode, formattedControls, noteJump, showStatusBar, statusBarRow, barRow,
        })
      )}
    </>
  );
}
