import { lazy, Suspense } from 'react';
import type { CSSProperties, Dispatch, ReactNode, SetStateAction } from 'react';
import { ArrowUUpLeft as Undo2Icon, ArrowUUpRight as Redo2Icon, ArrowCircleUp, ArrowCircleDown, MapPin } from '../../icons';
import { ShowLinksContext } from '../../showLinksContext';
import { settingsBinder } from '../../userSettings';
import { Editor } from '../../Editor';
import { MarkdownSourceEditor } from '../../MarkdownSourceEditor';
import { VimrcBarButton } from '../../vim/VimrcBarButton';
import { TagInput } from '../../TagInput';
import { EventCard } from '../../EventCard';
import type { traitsOf } from '../../noteTypes';
import { HoverLabel } from '../../HoverLabel';
import { EditorSlotPill } from '../../EditorSlotPill';
import type { useEditorSession } from '../../useNoteEditing';
import { proUnlocked } from '../../demo';
import { entryDayOf, isWeekJournal } from '../../notesViewUtils';
import { scheduleOf } from '../../schedule';
import { TrackerPills } from '../../TrackerPills';
import { keyText } from '../../shortcutMatch';
import type { JournalTrackerData } from '../../trackerTypes';
import { WeekInReview } from '../WeekInReview';
import { Button, Callout } from '../../ui';
import { NoteStateRow } from '../../readOnlyNotice';
import { NoteLocationChip } from '../NoteLocationChip';
import { formatCoordinates, LOCATION_KEY, readLocation } from '../../noteLocation';
import { HEADING_SIZES_KEY, NOTE_FONT_KEY, changeHeadingSize, readHeadingSizes, readNoteFont, serializeNoteFont } from '../../noteFont';
import { lazyPart } from '../../chunkLoad';
import { fullScreenContentWidth } from '../../fullScreen';
import { formatPageNumber, type readPageNumbers } from '../../pageNumbers';
import type { NoteEditorPaneProps } from './types';
import { HEADER_BTN, HEADER_ICON } from './headerButtons';
import type { useTextViews } from './useTextViews';
import type { useBodyFocus } from './useBodyFocus';
import type { useTagRow } from './useTagRow';
import type { usePaneActions } from './usePaneActions';
import type { useCornerPills } from './useCornerPills';
import type { TFunction } from 'i18next';
import type { FormatBarContextValue } from '../../formatBarContext';
import type { SelectionCounts } from '../../wordCountUtils';

// Split view loads on demand, off the boot path.
const SourcePreviewPane = lazy(() => import('../../SourcePreviewPane').then((m) => ({ default: m.SourcePreviewPane })));

// Loaded only when the reader enters Full screen mode (keeps controls off the boot path).
const FullScreenControls = lazyPart(() => import('../FullScreenControls').then((m) => m.FullScreenControls));

/**
 * The body of a text note: the tag row, the cards above the text, the Markdown source view or the rich editor,
 * and the status bar. The pane calls it only behind the lock gate. The two editors are mounted here: the rich
 * editor under the key `${selected.id}-${editorRevision}`, the Markdown view under `sourceKey`
 * (`useSourceMountKey`), which leaves out the revision while vim is allowed. A changed key or place remounts the
 * editor; a new revision of a Markdown view that stays goes into it in place.
 */
export function renderTextBody(args: Pick<NoteEditorPaneProps,
    'fullScreen' | 'selected' | 'tagCounts' | 'handleSelectTag' | 'suggestChipsFor' | 'onOpenGraph' | 'auth' | 'handleHistory' |
    'view' | 'setShowUpgrade' | 'userSettings' | 'mutateSettings' | 'onOpenTrackerSettings' | 'notes' | 'isNoteLocked' |
    'selectedEditorMode' | 'editorRevision' | 'toolbarVisible' | 'setEditorFocused'
  >
  & Pick<ReturnType<typeof useTextViews>,
    'scrollPage' | 'setScroller' | 'split' | 'noteSpellOff' | 'toggleEditorMode' | 'sourceControls' | 'lineNumbers' | 'paneEl' |
    'previewFirst' | 'canSwitchEditorMode' | 'formattedControls' | 'showFormattedFocused' | 'formattedReady'
  >
  & Pick<NoteEditorPaneProps['layout'], 'footerVisible' | 'barOver' | 'isMobile' | 'mobileEditing' | 'noteJump'>
  & Pick<ReturnType<typeof useTagRow>,
    'tagRowShown' | 'tagRowRef' | 'folderChip' | 'locationOpenFor' | 'setLocationOpenFor' | 'touchHistoryInRow' | 'photoPlaceOffer' |
    'setPhotoPlaceOffer' | 'handlePhotoGps'
  >
  & Pick<NoteEditorPaneProps['paneRefs'], 'tagInputRef' | 'editorRef'>
  & Pick<NoteEditorPaneProps['editing'], 'handleTagsChange' | 'handleTrackersPatch' | 'handleTrackersChange' | 'handleTitleChange'>
  & Pick<ReturnType<typeof useBodyFocus>, 'focusBody' | 'bindSourceRef' | 'idle'>
  & Pick<NoteEditorPaneProps['zen'], 'zenMode' | 'zenToolbar'>
  & Pick<NoteEditorPaneProps['noteMenu'], 'schedule'>
  & Pick<ReturnType<typeof usePaneActions>, 'openScheduleAt' | 'states' | 'stateActions'>
  & Pick<ReturnType<typeof useCornerPills>, 'findPill' | 'connections' | 'setCursorNoteId' | 'bodyControls'>
  & {
    inFullScreen: boolean;
    showFsPageNumbers: boolean;
    setFsPageNumbersOverride: Dispatch<SetStateAction<boolean | null>>;
    pageNumbers: ReturnType<typeof readPageNumbers>;
    fsPagePlacement: Exclude<ReturnType<typeof readPageNumbers>['placement'], 'off'>;
    pinStatusBar: boolean;
    fullScreenTitle: string;
    isTemplate: boolean;
    traits: ReturnType<typeof traitsOf>;
    t: TFunction<'notes', undefined>;
    session: ReturnType<typeof useEditorSession>;
    readOnlyText: boolean;
    sourceSearch: { isPro: boolean; onOpenUpgrade: (trigger: 'replace') => void };
    barPosition: FormatBarContextValue['position'];
    barSlot: HTMLDivElement | null;
    /** The row under the scrolling column for the vim editor's mode bar. */
    vimBar: boolean;
    vimBarSlot: HTMLDivElement | null;
    setVimBarSlot: (el: HTMLDivElement | null) => void;
    /** Whether the vim editor's mode bar is in that row. */
    setVimBar: (shown: boolean) => void;
    props: NoteEditorPaneProps;
    showStatusBar: boolean;
    statusBarRow: ReactNode;
    barRow: ReactNode;
    onSelectionChange: (selection: SelectionCounts | null) => void;
    sourceKey: string;
    trackersVisible: boolean;
  }) {
  const {
    inFullScreen, fullScreen, showFsPageNumbers, setFsPageNumbersOverride, pageNumbers, scrollPage, fsPagePlacement, setScroller,
    pinStatusBar, footerVisible, barOver, split, fullScreenTitle, tagRowShown, tagRowRef, selected, tagInputRef, tagCounts, handleTagsChange,
    handleSelectTag, focusBody, isTemplate, suggestChipsFor, folderChip, locationOpenFor, setLocationOpenFor, handleTrackersPatch,
    onOpenGraph, auth, traits, touchHistoryInRow, t, isMobile, handleHistory, zenMode, view, photoPlaceOffer, setPhotoPlaceOffer,
    schedule, mobileEditing, session, openScheduleAt, setShowUpgrade, handleTrackersChange, userSettings, mutateSettings,
    readOnlyText, onOpenTrackerSettings, notes, isNoteLocked, selectedEditorMode, states, stateActions, editorRevision,
    bindSourceRef, idle, noteSpellOff, sourceSearch, zenToolbar, toolbarVisible, toggleEditorMode, barPosition, barSlot, props,
    vimBar, vimBarSlot, setVimBarSlot, setVimBar,
    sourceControls, lineNumbers, paneEl, previewFirst, findPill, connections, editorRef, handlePhotoGps, setEditorFocused,
    setCursorNoteId, handleTitleChange, bodyControls, canSwitchEditorMode, formattedControls, noteJump, showStatusBar, statusBarRow,
    barRow, onSelectionChange, sourceKey, showFormattedFocused, formattedReady, trackersVisible,
  } = args;
  return (
    <ShowLinksContext.Provider value={settingsBinder(userSettings, mutateSettings)('showLinks')}>
    {inFullScreen && (
      <Suspense fallback={null}>
        <FullScreenControls
          scale={fullScreen.scale}
          onStep={fullScreen.onStepScale}
          onReset={fullScreen.onResetScale}
          pageNumbersShown={showFsPageNumbers}
          onTogglePageNumbers={() => setFsPageNumbersOverride((v) => !(v ?? (pageNumbers.placement !== 'off' && pageNumbers.fullScreen)))}
          onExit={fullScreen.onExit}
        />
      </Suspense>
    )}
    {showFsPageNumbers && scrollPage && (
      <div
        data-pn-fullscreen-page=""
        aria-live="off"
        className={`fixed bottom-4 inset-x-6 z-20 pointer-events-none select-none flex ${
          fsPagePlacement === 'left'
            ? 'justify-start'
            : fsPagePlacement === 'right'
              ? 'justify-end'
              : 'justify-center'
        }`}
      >
        <span className="px-2.5 py-0.5 rounded-full bg-surface-2/85 border border-divider/70 backdrop-blur-sm text-small font-medium tabular-nums text-pn-muted">
          {formatPageNumber(scrollPage.current, scrollPage.total, pageNumbers.format)}
        </span>
      </div>
    )}
    <div
      ref={setScroller}
      style={inFullScreen ? ({
        '--pn-fs-scale': String(fullScreen.scale),
        '--pn-fs-content-max': fullScreenContentWidth(fullScreen.scale),
      } as CSSProperties) : undefined}
      className={`flex-1 overflow-y-auto overflow-x-hidden select-none ${
        inFullScreen
          ? 'pn-fullscreen-note py-12 sm:py-16'
          // Under the floating phone bar the column keeps room for the bar at
          // its end whether the bar is on screen or away, so the bar never
          // changes its height (ui-patterns.md section 137).
          : `pt-0 ${pinStatusBar ? 'pb-0' : barOver ? 'pb-[calc(0.5rem+var(--pn-phone-bar-h,3.5rem))]' : footerVisible ? 'pb-2' : 'pb-[max(0.5rem,var(--pn-safe-bottom))]'}`
      }`}
    >
      {/* Tags + tracker pills + week-in-review scroll with the
          editor so they don't permanently eat vertical space
          on mobile. The toolbar inside Editor is sticky.
          overflow-x-hidden keeps the sticky toolbar pinned
          when content (e.g. wide tables) overflows - the
          editor wrapper below handles horizontal scroll.
          pn-content-col caps the reading width so nothing
          stretches edge-to-edge on ultrawide displays. */}
      <div className="pn-content-col flex min-h-full flex-col" data-content-col data-split={!inFullScreen && split ? '' : undefined}>
      {inFullScreen && fullScreenTitle && (
        <h1 dir="auto" className="pn-fullscreen-title select-text px-4 sm:px-6 font-bold tracking-tight text-pn">
          {fullScreenTitle}
        </h1>
      )}
      {/* A read-only note keeps its folder and tags in view, as text that
          does not change here (GitHub #706). */}
      {tagRowShown && (
        // Under 768 px, and on any short screen, the row scrolls with the
        // note instead of sticking under the title: the tags sit at the
        // note's top as a page's heading does, and the reader gets the
        // room back on the first scroll. The measurer (stickyTagRow in
        // NotesView) writes a zero offset while the row does not stick.
        <div ref={tagRowRef} className="pn-tagrow sticky top-0 z-20 bg-surface-1/95 backdrop-blur max-md:static [@media(max-height:500px)]:static">
        <TagInput
          key={`tags-${selected.id}`}
          ref={tagInputRef}
          tags={selected.tags}
          allTags={tagCounts.tags}
          onChange={(tags) => handleTagsChange(selected.id, tags)}
          onSelectTag={(tag) => void handleSelectTag(tag)}
          onTabOut={focusBody}
          offers={isTemplate ? undefined : suggestChipsFor(selected)}
          leading={(
            <>
              {folderChip}
              {!isTemplate && (
                <NoteLocationChip
                  trackers={selected.trackers as Record<string, unknown> | undefined}
                  readOnly={selected.locked === 1}
                  open={locationOpenFor === selected.id}
                  onOpenChange={(o) => setLocationOpenFor(o ? selected.id : null)}
                  onPatch={(patch) => handleTrackersPatch(selected.id, patch as JournalTrackerData)}
                  onShowOnMap={onOpenGraph && selected.pinProtected !== 1 ? () => onOpenGraph({ lens: 'places', focusId: selected.id }) : undefined}
                  placesPro={!auth.isPro}
                  {...(traits.autoPlace ? { autoType: traits.autoPlace } : {})}
                />
              )}
            </>
          )}
          readOnly={selected.locked === 1}
          trailing={touchHistoryInRow ? (
            // Undo and redo are for devices with no keyboard, and only where
            // this note shows no format bar (barHasHistory); pointer devices
            // use Ctrl+Z. They go through editorRef; in the Markdown view they
            // step this pane's text surface (handleHistory in useEditorChrome).
            <div className="ml-auto flex items-center gap-0.5 shrink-0">
              <HoverLabel label={t('editor.undo')} keys={keyText('undo')} position="below">
                <button
                  type="button"
                  tabIndex={isMobile ? -1 : undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleHistory('undo', paneEl)}
                  aria-label={t('editor.undo')}
                  className={HEADER_BTN}
                >
                  <Undo2Icon size={HEADER_ICON} />
                </button>
              </HoverLabel>
              <HoverLabel label={t('editor.redo')} keys={keyText('redo')} position="below-end">
                <button
                  type="button"
                  tabIndex={isMobile ? -1 : undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleHistory('redo', paneEl)}
                  aria-label={t('editor.redo')}
                  className={HEADER_BTN}
                >
                  <Redo2Icon size={HEADER_ICON} />
                </button>
              </HoverLabel>
            </div>
          ) : undefined}
        />
        </div>
      )}
      {!zenMode && !inFullScreen && view !== 'trash' && photoPlaceOffer && photoPlaceOffer.noteId === selected.id && !readLocation(selected.trackers as Record<string, unknown> | undefined) && (
        <div className="px-4 sm:px-6 pt-2">
          <Callout
            tone="info"
            action={(
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  variant="primary"
                  icon={<MapPin aria-hidden="true" />}
                  onClick={() => {
                    const loc = photoPlaceOffer.location;
                    setPhotoPlaceOffer(null);
                    void handleTrackersPatch(selected.id, { [LOCATION_KEY]: loc } as JournalTrackerData);
                  }}
                >
                  {t('location.add')}
                </Button>
                <Button action="cancel" onClick={() => setPhotoPlaceOffer(null)}>
                  {t('common:updateToast.dismiss')}
                </Button>
              </div>
            )}
          >
            {photoPlaceOffer.named && photoPlaceOffer.location.label
              ? t('location.photoPlacePrompt', { place: photoPlaceOffer.location.label })
              : t('location.photoPlacePromptCoords', { place: formatCoordinates(photoPlaceOffer.location, 2) })}
          </Callout>
        </div>
      )}
      {!zenMode && !inFullScreen && view !== 'trash' && selected.type === 'event' && (() => {
        const s = scheduleOf(selected.trackers as Record<string, unknown> | undefined, 'event');
        if (!s) return null;
        return (
          <EventCard
            key={selected.id}
            schedule={s}
            day={schedule.occurrence && s.repeat ? schedule.occurrence : s.day}
            fold={mobileEditing || session.liveBody.trim() !== ''}
            alertsUnlocked={proUnlocked(auth.isPro)}
            showPro={!auth.isPro}
            onOpen={openScheduleAt}
            onEdit={(edit) => schedule.edit(selected.id, schedule.occurrence, edit)}
            onUpgrade={() => setShowUpgrade({ trigger: 'alerts' })}
          />
        );
      })()}
      {trackersVisible && !zenMode && !inFullScreen && selected.type === 'journal' && (
        <TrackerPills
          data={(selected.trackers as JournalTrackerData) ?? {}}
          onChange={(next) => handleTrackersChange(selected.id, next)}
          trackerSettings={userSettings.trackerSettings}
          onSettingsChange={(ts) => mutateSettings((prev) => ({ ...prev, trackerSettings: ts }))}
          medications={userSettings.medications}
          factors={userSettings.factors}
          readOnly={view === 'trash' || readOnlyText}
          isPro={auth.isPro}
          onOpenUpgrade={() => setShowUpgrade({ trigger: null })}
          collapsed={mobileEditing}
          onOpenSetup={onOpenTrackerSettings}
        />
      )}
      {trackersVisible && !inFullScreen && proUnlocked(auth.isPro) && selected.type === 'journal' && isWeekJournal(selected) && (
        <WeekInReview notes={notes} medications={userSettings.medications} isNoteLocked={isNoteLocked} />
      )}
      {/* The rich editor shows the hint itself, on the row of its corner
          pills; the markdown source view has no pills, so it goes here. */}
      {/* Pinned under the tag row, as over the rich editor (#830). A
          read-only note has no source bar to share the place with. */}
      {!inFullScreen && selectedEditorMode === 'markdown' && <NoteStateRow states={states} place="source" {...stateActions} />}
      <div className="px-4 sm:px-6 flex flex-1 flex-col min-w-0">
        {!inFullScreen && selectedEditorMode === 'markdown' ? (
          /* No corner pills here. Find and replace come from the keys
             and the "..." menu and open in the view's own bar; the
             outline has no headings to read off a plain textarea. The
             way back to formatted text is the end of the view's own
             toolbar, the first row of the "..." menu, and the link under
             the word count. */
          <MarkdownSourceEditor
            key={sourceKey}
            ref={bindSourceRef}
            idle={idle}
            value={selected.body}
            noSpellcheck={noteSpellOff}
            onChange={session.onChange}
            onSelectionChange={onSelectionChange}
            revision={editorRevision}
            onExternalApplied={session.rebase}
            readOnly={view === 'trash' || readOnlyText}
            search={sourceSearch}
            vim={{
              isPro: proUnlocked(auth.isPro),
              isProtected: props.isItemProtected(selected),
              // `:q` (spec 6.5): this side, else the note's tab unless it
              // is pinned, else the editor.
              onQuit: () => {
                const tabs = props.tabs;
                if (props.onCloseSide) props.onCloseSide();
                else if (tabs?.open.has(selected.id) && !tabs.pinned.has(selected.id)) tabs.close(selected.id);
                else void props.handleCloseEditor();
              },
              onWrite: session.write,
              onShowFormatted: showFormattedFocused,
              barSlot: vimBarSlot,
              onBar: setVimBar,
              place: selected.id,
            }}
            toolbar={(zenMode ? zenToolbar : toolbarVisible) ? {
              onShowFormatted: toggleEditorMode,
              atBottom: barPosition === 'bottom',
              slot: barSlot,
              mobileTabIndex: isMobile ? -1 : undefined,
              preview: props.onCloseSide ? undefined : sourceControls,
            } : undefined}
            preview={split ? (text, caretLine, edit, previewRef) => <Suspense fallback={null}><SourcePreviewPane text={text} caretLine={caretLine} lineNumbers={lineNumbers} pane={paneEl} first={previewFirst} findPill={findPill} connections={isTemplate ? undefined : connections} onEdit={edit} editorRef={previewRef} mergeGuardId={selected.id} isPro={auth.isPro ?? false} onOpenUpgrade={(trigger) => setShowUpgrade({ trigger })} noteFont={readNoteFont(selected.trackers)} headingSizes={readHeadingSizes(selected.trackers)} /></Suspense> : undefined}
          />
        ) : (
          <Editor
            key={`${selected.id}-${editorRevision}`}
            ref={editorRef}
            idle={idle}
            noteId={selected.id}
            editorKey={session.key}
            noteTitle={selected.title || (selected.type === 'journal' ? entryDayOf(selected) : '')}
            value={selected.body}
            noSpellcheck={noteSpellOff}
            place={readLocation(selected.trackers as Record<string, unknown> | undefined)}
            onSetNotePlace={selected.locked === 1 || view === 'trash' || isTemplate
              ? undefined
              : (loc) => handleTrackersPatch(selected.id, { [LOCATION_KEY]: loc } as JournalTrackerData)}
            noteFont={readNoteFont(selected.trackers)}
            headingSizes={readHeadingSizes(selected.trackers)}
            onSetHeadingSize={view === 'trash' || readOnlyText ? undefined : (level, px) => {
              void handleTrackersPatch(new Map([[selected.id, (current) => ({
                [HEADING_SIZES_KEY]: changeHeadingSize(current.trackers, level, px),
              })]]), {});
            }}
            onSetNoteFont={view === 'trash' || readOnlyText
              ? undefined
              : (font) => {
                  void handleTrackersPatch(selected.id, { [NOTE_FONT_KEY]: serializeNoteFont(font) } as JournalTrackerData);
                }}
            onPhotoGps={isTemplate ? undefined : handlePhotoGps}
            onChange={session.onChange}
            onSelectionChange={onSelectionChange}
            readOnly={inFullScreen || view === 'trash' || readOnlyText}
            onFocusChange={(focused) => {
              setEditorFocused(focused);
              if (focused) setCursorNoteId(selected.id);
            }}
            toolbarVisible={inFullScreen ? false : (zenMode ? zenToolbar : toolbarVisible)}
            hideChrome={inFullScreen}
            isPro={auth.isPro ?? false}
            onOpenUpgrade={(trigger) => setShowUpgrade({ trigger })}
            // A note created from a single uploaded file carries that
            // file's name as its title too, so a rename in the chip
            // takes the title with it. The other direction is left
            // alone: a note title is free text everywhere else, and
            // rewriting the body from a text field on every keystroke
            // is the wrong trade.
            onRenameFile={selected.type === 'file'
              ? (name) => { void handleTitleChange(selected.id, name); }
              : undefined}
            fileNote={selected.type === 'file'}
            bodyControls={bodyControls}
            connections={isTemplate ? undefined : connections}
            toolbarSlot={barSlot}
            onShowMarkdown={canSwitchEditorMode ? toggleEditorMode : undefined}
            sourcePreview={canSwitchEditorMode && !props.onCloseSide ? formattedControls : undefined}
            lineNumbers={lineNumbers}
            sinkCheckedTasks={userSettings.sinkCheckedTasks}
            groupCheckedTasks={userSettings.groupCheckedTasks}
            taskDoneStamp={userSettings.taskDoneStamp}
            typedSymbols={userSettings.typedSymbols}
            placeholder={selected.type === 'event' ? t('editor:eventPlaceholder') : undefined}
            allTags={tagCounts.tags}
            onSelectTag={(tag) => void handleSelectTag(tag)}
            onInsertTemplate={props.templates && !isTemplate && view !== 'trash' && !readOnlyText ? props.templates.onOpenInsertPicker : undefined}
            templateCandidates={props.templates && !isTemplate && view !== 'trash' && !readOnlyText ? props.templates.candidates : undefined}
            onPickSlashTemplate={props.templates && !isTemplate && view !== 'trash' && !readOnlyText ? props.templates.onPickSlashTemplate : undefined}
            onReady={(ed) => {
              formattedReady(ed);
              if (!props.templates) return;
              const pending = props.templates.consumePendingCursor(selected.id);
              if (!pending) return;
              void import('../../templates/editorTemplateInsert').then((m) => {
                m.placePendingCursorInEditor(ed, pending.body, pending.offset);
              });
            }}
            // Read-only, Archived and Unlocked share the notice row, each
            // when it applies; none shows in the Trash.
            notice={states.length ? <NoteStateRow states={states} place="editor" {...stateActions} /> : undefined}
          />
        )}
        {/* Desktop jump pill in a zero-height sticky strip: visible while
            scrolling (inert when hidden), resting above the footer row. */}
        {!inFullScreen && noteJump && (
          <div
            inert={!noteJump.scrolling}
            onMouseEnter={() => noteJump.keepShown(true)}
            onMouseLeave={() => noteJump.keepShown(false)}
            className={`sticky bottom-3 z-[5] mt-auto hidden [@media(min-width:768px)_and_(min-height:501px)]:flex h-0 items-end justify-end overflow-visible pointer-events-none transition-opacity duration-200 motion-reduce:transition-none ${noteJump.scrolling ? 'opacity-100' : 'opacity-0'}`}
          >
            <EditorSlotPill
              label={t(noteJump.toTop ? 'footer.goToTop' : 'footer.goToEnd')}
              onClick={() => noteJump.go(noteJump.toTop ? 'top' : 'end')}
            >
              {noteJump.toTop ? <ArrowCircleUp /> : <ArrowCircleDown />}
            </EditorSlotPill>
          </div>
        )}
        {showStatusBar && !pinStatusBar && (
          // A quiet hairline separates the counts row from the note body so
          // the two never blend on short screens. The spacer
          // above guarantees breathing room after the last paragraph while
          // still pushing the row to the bottom on short notes.
          <>
            <div className="mt-auto h-4 shrink-0" aria-hidden="true" />
            {statusBarRow}
          </>
        )}
      </div>
      </div>
    </div>
    {/* The vim editor's mode bar, under the scrolling column as vim's last
        line is under its text: no line scrolls under it, and the status row
        is pinned right under it (pinStatusBar). Under the text's column (the
        split view's grid, the preview first or second), so the mode lines up
        with the text. Empty, and no height, without vim. */}
    <div className="shrink-0">
      <div
        className={`pn-content-col px-4 sm:px-6 ${split ? 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-6' : ''}`}
        data-split={!inFullScreen && split ? '' : undefined}
      >
        <div ref={setVimBarSlot} className={`min-w-0 flex items-stretch ${split && previewFirst ? 'col-start-2' : ''}`}>
          {vimBar && <VimrcBarButton onOpen={props.noteMenu.onOpenVimSettings} />}
        </div>
      </div>
    </div>
    {pinStatusBar && (
      <div className={`shrink-0 select-none ${footerVisible ? 'pb-2' : 'pb-[max(0.5rem,var(--pn-safe-bottom))]'}`}>
        <div className="pn-content-col px-4 sm:px-6" data-split={split ? '' : undefined}>
          {statusBarRow}
        </div>
      </div>
    )}
    {barRow}
    </ShowLinksContext.Provider>
  );
}
