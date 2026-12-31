import { documentScheduleKey } from '../../scheduleText';
import { canSaveIdentityAsContact } from '../../identityBody';
import { useLayoutEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { useIsPhoneLayout } from '../../useIsMobile';
import { X, ArrowLeft, ArrowRight, ArrowCounterClockwise, Trash, DotsThreeOutlineVertical, MarkdownLogo, Hash, ArrowsOut, CalendarDots, Repeat } from '../../icons';
import { NoteOptionsMenu, type NoteOptionsView } from '../../NoteOptionsMenu';
import { canEditCreatedAt, type traitsOf } from '../../noteTypes';
import type { TaskPriority } from '../../taskPrioritySyntax';
import { parseLinkBody, linkDomain } from '../../linkBody';
import { storedVaultKeys } from '../../vaultBody';
import { customPresetById } from '../../customPresets';
import { parseCustomBody } from '../../customBody';
import { HoverLabel } from '../../HoverLabel';
import { setNoteSpellcheck, type useTheme } from '../../theme';
import { TITLE_MAX_LENGTH, type useEditorSession } from '../../useNoteEditing';
import { entryDayOf, type shareSurface } from '../../notesViewUtils';
import { dayNumber, scheduleOf, shiftDay } from '../../schedule';
import { formatDay } from '../../intlFormat';
import { timeLabel } from '../../JournalCalendar';
import { typeGlyph } from '../../NoteRow';
import { bindingKeyText, keyText } from '../../shortcutMatch';
import { editorCommands } from '../../editorCommands';
import { MAC_DRAG_PROPS } from '../../macTitlebar';
import { ShareMenu } from '../ShareMenu';
import { NoteQuickActions, HeaderDivider } from '../NoteQuickActions';
import { canTranslate } from '../../noteActionGuards';
import { isImeComposing } from '../../imeComposing';
import { convertTypedSymbol, undoTypedSymbol } from '../../typedSymbols';
import { readLocation } from '../../noteLocation';
import { NOTE_FONT_KEY, readNoteFont, serializeNoteFont } from '../../noteFont';
import type { JournalTrackerData } from '../../trackerTypes';
import { nextPageNumbersPlacement, readPageNumbers } from '../../pageNumbers';
import type { NoteEditorPaneProps } from './types';
import { HEADER_BTN_ACTIVE, HEADER_BTN_BASE, HEADER_BTN_REST, HEADER_BTN, HEADER_BTN_COMPACT_BASE, HEADER_BTN_NARROW, HEADER_ICON, ZEN_BTN_REST, ZEN_BTN_ON, ContentWidthButton } from './headerButtons';
import type { useTextViews } from './useTextViews';
import type { useBodyFocus } from './useBodyFocus';
import type { useTagRow } from './useTagRow';
import type { usePaneActions } from './usePaneActions';
import { textDirection } from '../../textDirection';
import type { TFunction } from 'i18next';

/** Sync `.pn-title-fade` so only an unfocused, overflowing single-line title fades (#1421). */
export function syncTitleFade(el: HTMLTextAreaElement, canFade: boolean): void {
  el.classList.toggle('pn-title-fade', canFade && el.scrollWidth > el.clientWidth + 1);
}

export function useTitleWrap(args: Pick<NoteEditorPaneProps, 'selected' | 'titleFocused'>
  & Pick<NoteEditorPaneProps['paneRefs'], 'titleInputRef'>) {
  const { titleInputRef, titleFocused, selected } = args;
  const title = selected.title;
  const phoneLayout = useIsPhoneLayout();
  const wrapTitle = phoneLayout && titleFocused && !!title;
  useLayoutEffect(() => {
    const field = titleInputRef.current;
    if (!field) return;
    if (!wrapTitle) {
      field.style.height = '';
      const sync = () => syncTitleFade(field, !titleFocused);
      sync();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(sync);
      ro.observe(field);
      return () => ro.disconnect();
    }
    syncTitleFade(field, false);
    const fit = () => {
      const top = field.scrollTop;
      field.style.height = 'auto';
      field.style.height = `${field.scrollHeight}px`;
      // WebKit can leave the last line off screen after a paste or a resize.
      field.scrollTop = field.selectionStart === field.value.length ? field.scrollHeight : top;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => {
      window.removeEventListener('resize', fit);
      field.style.height = '';
    };
  }, [wrapTitle, titleInputRef, title, titleFocused, selected.id]);
  return { wrapTitle, phoneLayout };
}

/**
 * The editor header: back and close, the title field, the quick actions, Share, the calendar door, the zen
 * controls and the "..." menu. What a locked item shows here is decided by the names the pane hands over
 * (`titleLocked`, `share`, `isNoteLocked`), never in this file alone.
 */
export function renderPaneHeader(args: Pick<NoteEditorPaneProps['paneRefs'],
    'setHeaderRow' | 'titleInputRef' | 'tagInputRef' | 'noteOptionsButtonRef' | 'editorRef'
  >
  & Pick<ReturnType<typeof useTextViews>,
    'split' | 'titleSymbolRef' | 'titleSpellcheck' | 'canSwitchEditorMode' | 'toggleEditorMode' | 'enterFullScreen' | 'noteSpellOff'
  >
  & Pick<NoteEditorPaneProps,
    'handleCloseEditor' | 'view' | 'selected' | 'userSettings' | 'setTitleFocused' | 'titleLongPress' | 'isNoteLocked' |
    'auth' | 'setShowNoteOptions' | 'setDeleteConfirm' | 'showShareMenu' | 'setShowShareMenu' |
    'exportSingleMarkdown' | 'exportSingleHtml' | 'exportSingleImage' | 'exportSingleDocx' | 'exportSingleXlsx' | 'exportSingleCsv' | 'printNote' | 'handleBurnShare' | 'exportDrawing' |
    'exportCanvas' | 'exportDoodle' | 'mutateSettings' | 'toolbarVisible' | 'toggleToolbar' | 'showNoteOptions' | 'onLockProtected' |
    'selectedEditorMode' | 'spellcheck'
  >
  & Pick<NoteEditorPaneProps['layout'], 'gridMode' | 'mobileTabIndex'>
  & Pick<NoteEditorPaneProps['headerNav'],
    'headerCompact' | 'history' | 'quickActionsTier' | 'headerShowCalendar'
  >
  & Pick<NoteEditorPaneProps['editing'], 'handleTitleChange' | 'handleTitleFocus' | 'handleTitleBlur' | 'handleTrackersPatch'>
  & Pick<ReturnType<typeof useTagRow>,
    'canToggleTagRow' | 'openTagRow' | 'toggleTagRow' | 'tagRowShown' | 'addLocation'
  >
  & Pick<ReturnType<typeof useBodyFocus>, 'focusBody'>
  & Pick<NoteEditorPaneProps['zen'], 'zenMode' | 'zenToolbar' | 'setZenToolbar' | 'setZenMode'>
  & Pick<ReturnType<typeof usePaneActions>,
    'noteGuards' | 'openScheduleAt' | 'setScheduleSub' | 'unarchive' | 'convertNoteType' | 'scheduleSub'
  >
  & Pick<NoteEditorPaneProps['noteMenu'],
    'handleDuplicate' | 'handleRestore' | 'onCopyShortcut' | 'onCopyNoteLink' | 'schedule' | 'spaceMove' | 'translateNote' |
    'saveIdentityAsContact' | 'handleToggleStar' | 'handleToggleArchive' | 'requestTrash' | 'setJournalDate' | 'journalDays' |
    'setNoteDate' | 'setNotePriority' | 'setCreatedAt' | 'noteColor' | 'onPickNoteIcon' |
    'canUncheckAllTasks' | 'handleUncheckAllTasks' | 'canDeleteCheckedTasks' | 'handleDeleteCheckedTasks' | 'canSortTasksByStatus' |
    'handleSortTasksByStatus'
  >
  & Pick<ReturnType<typeof useTheme>, 'theme' | 'contentWidth' | 'cycleContentWidth'>
  & {
    inFullScreen: boolean;
    t: TFunction<'notes', undefined>;
    props: NoteEditorPaneProps;
    wrapTitle: boolean;
    phoneLayout: boolean;
    titleLocked: boolean;
    traits: ReturnType<typeof traitsOf>;
    contactDraftName: string;
    personaDraftName: string;
    customDraftPreset?: string;
    presetSlot: HTMLSpanElement | null;
    isTemplate: boolean;
    setOptionsStartView: Dispatch<SetStateAction<NoteOptionsView>>;
    setHistoryAnchor: Dispatch<SetStateAction<HTMLButtonElement | null>>;
    share: ReturnType<typeof shareSurface>;
    pageNumbers: ReturnType<typeof readPageNumbers>;
    isCanvasLike: boolean;
    hasPhoneBar: boolean;
    drawingFullScreen: RefObject<(() => void) | null>;
    column: string;
    markdownBody: boolean;
    canShowToolbar: boolean;
    session: ReturnType<typeof useEditorSession>;
    optionsStartView: NoteOptionsView;
    readOnlyText: boolean;
    canFullScreen: boolean;
    vimMenuDoor?: { on: boolean; onToggle: () => void };
  }) {
  const {
    wrapTitle, phoneLayout, column, inFullScreen, setHeaderRow, split, handleCloseEditor, t, gridMode, props, headerCompact, view, mobileTabIndex, history,
    setHistoryAnchor, titleInputRef, selected, titleLocked, titleSymbolRef, userSettings, handleTitleChange, tagInputRef,
    canToggleTagRow, openTagRow, focusBody, setTitleFocused, handleTitleFocus, handleTitleBlur, handleTrackersPatch, titleLongPress, titleSpellcheck,
    isNoteLocked, traits, contactDraftName, personaDraftName, customDraftPreset, presetSlot, zenMode, isTemplate, auth, quickActionsTier, noteGuards, handleDuplicate,
    setOptionsStartView, setShowNoteOptions, toggleTagRow, tagRowShown, handleRestore, setDeleteConfirm, share, showShareMenu,
    setShowShareMenu, noteOptionsButtonRef, exportSingleMarkdown, exportSingleHtml, exportSingleImage, exportSingleDocx, exportSingleXlsx, exportSingleCsv, printNote, handleBurnShare,
    exportDrawing, exportCanvas, exportDoodle, theme, onCopyShortcut, onCopyNoteLink, pageNumbers, mutateSettings,
    headerShowCalendar, schedule, openScheduleAt, isCanvasLike, hasPhoneBar, drawingFullScreen, markdownBody, zenToolbar,
    setZenToolbar, contentWidth, cycleContentWidth, canShowToolbar, toolbarVisible, toggleToolbar, setScheduleSub,
    showNoteOptions, session, spaceMove, translateNote, saveIdentityAsContact, handleToggleStar, unarchive, handleToggleArchive,
    onLockProtected, requestTrash, optionsStartView, convertNoteType, setJournalDate, journalDays, setNoteDate, setNotePriority, setCreatedAt,
    scheduleSub, noteColor, onPickNoteIcon, readOnlyText, addLocation, canSwitchEditorMode,
    selectedEditorMode, toggleEditorMode, canFullScreen, enterFullScreen, spellcheck, noteSpellOff, editorRef, canUncheckAllTasks,
    handleUncheckAllTasks, canDeleteCheckedTasks, handleDeleteCheckedTasks, canSortTasksByStatus, handleSortTasksByStatus,
    setZenMode, vimMenuDoor,
  } = args;
  return !inFullScreen && (
    <div {...MAC_DRAG_PROPS} data-pn-editor-header className={`pn-mac-editor-head flex justify-center min-h-11 sm:min-h-14 py-1.5 [@media(hover:none)]:py-0 sm:py-0 md:h-14 border-b border-divider shrink-0 select-none`}>
      <div
        ref={setHeaderRow}
        // min-w-0 is load-bearing: a flex item floors at its min-content
        // width, and every icon here is shrink-0, so the row overflowed a
        // narrow pane at both ends (it is centered) and the width NotesView
        // measures was the row's own minimum, so no group ever dropped.
        className={`flex items-center gap-0.5 px-2 sm:px-6 min-w-0 ${column}`}
        data-split={split ? '' : undefined}
      >
      <button
        onClick={() => void handleCloseEditor()}
        aria-label={view === 'tasks' ? t('shell:standalone.backToTasks')
          : view === 'calendar' ? t('shell:calendar.back') : t('editor.backToList')}
        className={`${gridMode ? 'hidden' : 'md:hidden'} ${HEADER_BTN} -ms-1`}
      >
        <ArrowLeft size={HEADER_ICON} />
      </button>
      {gridMode && !props.onCloseSide && (
        <HoverLabel label={t('editor.backToGrid')} keys={keyText('closeTab')} position="below-start">
          <button
            onClick={() => void handleCloseEditor()}
            aria-label={t('editor.backToGrid')}
            className={`${HEADER_BTN} -ms-1`}
          >
            <X size={HEADER_ICON} />
          </button>
        </HoverLabel>
      )}
      {/* Two items side by side: each side closes on its own X, in the
          place the grid's X takes (it stands in for it while paired; the
          last side's X goes back to the grid). */}
      {props.onCloseSide && (
        <HoverLabel label={t('editor.closeSide')} position="below-start">
          <button
            type="button"
            onClick={props.onCloseSide}
            aria-label={t('editor.closeSide')}
            className={`${HEADER_BTN} -ms-1`}
          >
            <X size={HEADER_ICON} />
          </button>
        </HoverLabel>
      )}
      {/* Browser-style Back and Forward through opened items (GitHub #968).
          Hidden on a compact phone header where the back-to-list arrow sits
          beside the title, and hidden in Calendar view where BackRow ("Back
          to calendar") already sits directly above the header (#995).
          Mirrored in RTL so Back still points startward. */}
      {!headerCompact && view !== 'calendar' && (
        <div className={`shrink-0 flex items-center ${!gridMode && !props.onCloseSide ? 'md:-ms-2' : ''}`}>
          {([-1, 1] as const).map(direction => {
            const command = direction === -1 ? 'historyBack' : 'historyForward';
            const enabled = direction === -1 ? history.canGoBack : history.canGoForward;
            const label = t(`common:palette.commands.${command}`);
            return (
              <HoverLabel key={command} label={label} keys={keyText(command)} position="below-start">
                <button
                  type="button"
                  tabIndex={mobileTabIndex}
                  aria-label={label}
                  aria-disabled={!enabled}
                  aria-haspopup="dialog"
                  onClick={() => {
                    setHistoryAnchor(null);
                    if (enabled) history.step(direction);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setHistoryAnchor(e.currentTarget);
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
                    e.preventDefault();
                    setHistoryAnchor(e.currentTarget);
                  }}
                  className={`${HEADER_BTN_NARROW} aria-disabled:opacity-30`}
                >
                  {direction === -1
                    ? <ArrowLeft size={HEADER_ICON} className="rtl:-scale-x-100" />
                    : <ArrowRight size={HEADER_ICON} className="rtl:-scale-x-100" />}
                </button>
              </HoverLabel>
            );
          })}
          <HeaderDivider className="ms-1 me-0.5" />
        </div>
      )}
      <div className="flex flex-1 min-w-0 me-1.5">
      <textarea
        ref={titleInputRef}
        dir="auto"
        tabIndex={mobileTabIndex}
        value={selected.title}
        onChange={(e) => {
          if (view === 'trash' || titleLocked) return; // Strip newlines - title is single-concept, just visually wrapping.
          let clean = e.target.value.replace(/\n/g, '');
          titleSymbolRef.current = null;
          // A typed pair such as "->" turns into its symbol. The
          // field takes the new value and caret first, so React finds them
          // already in place and the caret stays where it is.
          const input = e.nativeEvent as InputEvent;
          if (userSettings.typedSymbols && input.inputType === 'insertText' && !input.isComposing) {
            const field = e.target;
            const hit = convertTypedSymbol(clean, field.selectionEnd);
            if (hit && clean === field.value) {
              field.value = hit.value;
              field.setSelectionRange(hit.caret, hit.caret);
              titleSymbolRef.current = hit.change;
              clean = hit.value;
            }
          }
          handleTitleChange(selected.id, clean);
        }}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          // Backspace right after a typed symbol puts the pair back.
          if (e.key === 'Backspace' && titleSymbolRef.current && view !== 'trash' && !titleLocked) {
            const field = e.currentTarget;
            const back = field.selectionStart === field.selectionEnd
              ? undoTypedSymbol(field.value, field.selectionEnd, titleSymbolRef.current)
              : null;
            titleSymbolRef.current = null;
            if (back) {
              e.preventDefault();
              field.value = back.value;
              field.setSelectionRange(back.caret, back.caret);
              handleTitleChange(selected.id, back.value);
              return;
            }
          }
          // Block plain Enter (no newlines in titles), but let Ctrl/Cmd+Enter
          // pass through so Vault forms can save from the title row.
          if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); return; }
          // Skip the title actions and enter the tag row, starting at the preset when present.
          if (e.key === 'Tab' && !e.shiftKey) {
            const preset = presetSlot?.querySelector('button');
            if (preset) preset.focus();
            else if (tagInputRef.current) tagInputRef.current.focus();
            else if (canToggleTagRow) openTagRow();
            else if (!focusBody()) return;
            e.preventDefault();
          }
        }}
        onFocus={() => { setTitleFocused(true); handleTitleFocus(selected.id); }}
        onBlur={(e) => {
          e.currentTarget.scrollLeft = 0;
          e.currentTarget.scrollTop = 0;
          setTitleFocused(false);
          handleTitleBlur(selected.id);
        }}
        onTouchStart={(e) => titleLongPress.start(titleInputRef.current, e.touches[0])}
        onTouchEnd={titleLongPress.cancel}
        onTouchMove={titleLongPress.cancel}
        onTouchCancel={titleLongPress.cancel}
        maxLength={TITLE_MAX_LENGTH}
        rows={1}
        wrap={wrapTitle ? 'soft' : 'off'}
        spellCheck={titleSpellcheck ? undefined : false}
        placeholder={
          selected.type === 'link' ? ((!isNoteLocked(selected) && linkDomain(parseLinkBody(selected.body).url)) || t(traits.titleKey))
          : selected.type === 'contact' ? ((!isNoteLocked(selected) && contactDraftName) || t(traits.titleKey))
          : selected.type === 'persona' ? ((!isNoteLocked(selected) && personaDraftName) || t(traits.titleKey))
          : selected.type === 'custom' && !isNoteLocked(selected)
            ? t(customPresetById(customDraftPreset ?? parseCustomBody(selected.body).preset)?.titlePlaceholderKey ?? traits.titleKey)
          : headerCompact && traits.titleKey === 'editor.titlePlaceholder' ? t('common:state.untitled')
          : t(traits.titleKey)
        }
        disabled={view === 'trash' || titleLocked}
        readOnly={titleLocked}
        data-title-dir={textDirection(selected.title) ?? undefined}
        // Placeholder inherits the title's font-size/line-height on purpose:
        // under Tailwind 4, placeholder:text-* sets both on ::placeholder,
        // and a smaller line box top-anchors inside the title's taller strut
        // instead of centering. font-normal + muted color keep it quiet.
        className={`pn-note-title flex-1 min-w-0 bg-transparent text-heading sm:text-display lg:text-display-2 font-semibold tracking-tight focus:outline-none placeholder:text-pn-muted placeholder:font-normal disabled:opacity-60 resize-none leading-tight ${wrapTitle ? 'max-h-[3lh] overflow-x-hidden overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]' : 'overflow-x-auto overflow-y-hidden whitespace-nowrap'} [scrollbar-width:none] [&::-webkit-scrollbar]:hidden${view === 'trash' || titleLocked ? ' select-none' : ''}`}
      />
      </div>
      {/* Shortcuts into the "..." menu, which keeps every one of these
          rows at every width. They appear only on a header row wide
          enough to hold them without crowding the title, in two tiers.
          Trash gets none: that view's menu carries Restore and Delete
          forever and nothing else. */}
      {view !== 'trash' && !zenMode && !isTemplate && (
        <NoteQuickActions
          note={selected}
          isPro={auth.isPro}
          tier={quickActionsTier}
          guards={noteGuards}
          onDuplicate={() => void handleDuplicate(selected.id)}
          onConvertType={() => { setOptionsStartView('convert'); setShowNoteOptions(true); }}
        />
      )}
      {/* Burn, pin and trash are not here. All three are rare, all three
          already had a permanent row in the "..." menu, and the header was
          carrying up to thirteen icons beside a title it kept truncating.
          Share is the one that stayed, because it is the one people reach
          for. It leaves in zen and on a compact header, where the "..."
          strip carries it instead. */}
      {/* The door to a tag row that is not drawn, first of the end group:
          it is the next stop after the title, by Tab as by eye, and the
          tip names that key. Out of the Tab order itself, since Tab from
          the title already lands in the row's field. */}
      {canToggleTagRow && (
        <HoverLabel label={t('shell:tagsRail.tags')} keys={bindingKeyText({ key: 'Tab' })} position="below">
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleTagRow}
            aria-label={t('shell:tagsRail.tags')}
            aria-pressed={tagRowShown}
            className={`${HEADER_BTN_COMPACT_BASE} ${tagRowShown ? HEADER_BTN_ACTIVE : HEADER_BTN_REST}`}
          >
            <Hash size={HEADER_ICON} aria-hidden="true" />
          </button>
        </HoverLabel>
      )}
      {view === 'trash' ? (
        <>
          {/* Trash actions - labeled so "Restore" vs "Delete
              forever" is unambiguous. Both carry the same glyph
              and the same colour as the right-click menu on a
              trashed row and as the "..." menu beside them, so
              the three surfaces read as one action each. */}
          <HoverLabel label={t('shell:contextMenu.restore')} position="below">
            <button
              onClick={() => void handleRestore(selected.id)}
              aria-label={t('shell:contextMenu.restore')}
              className="ms-2 inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-body font-medium text-success hover:text-emerald-500 hover:bg-emerald-500/10 transition shrink-0"
            >
            <ArrowCounterClockwise />
            <span className="hidden sm:inline">{t('shell:contextMenu.restore')}</span>
            </button>
          </HoverLabel>
          <HoverLabel label={t('shell:contextMenu.deleteForever')} position="below">
            <button
              onClick={() => setDeleteConfirm({ id: selected.id, title: selected.title || '' })}
              aria-label={t('shell:contextMenu.deleteForever')}
              className="ms-1 inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-body font-medium text-danger hover:text-red-500 hover:bg-red-500/10 transition shrink-0"
            >
              <Trash />
              <span className="hidden sm:inline">{t('shell:contextMenu.deleteForever')}</span>
            </button>
          </HoverLabel>
        </>
      ) : share === 'none' ? null : (
        <>
        <ShareMenu
          open={showShareMenu}
          onClose={() => setShowShareMenu(false)}
          onToggle={() => setShowShareMenu((v) => !v)}
          triggerHidden={share === 'menu'}
          fallbackAnchorRef={noteOptionsButtonRef}
          selected={selected}
          liveBody={session.liveBody}
          exportSingleMarkdown={exportSingleMarkdown}
          exportSingleHtml={exportSingleHtml}
          exportSingleImage={exportSingleImage}
          exportSingleDocx={exportSingleDocx}
          exportSingleXlsx={exportSingleXlsx}
          exportSingleCsv={exportSingleCsv}
          printNote={printNote}
          handleBurnShare={handleBurnShare}
          exportDrawing={exportDrawing}
          exportCanvas={exportCanvas}
          exportDoodle={exportDoodle}
          isDark={theme === 'dark'}
          onCopyShortcut={onCopyShortcut}
          onCopyNoteLink={onCopyNoteLink}
          pageNumbers={pageNumbers}
          onCyclePageNumbers={() => mutateSettings((prev) => {
            const cur = readPageNumbers(prev.pageNumbers);
            const effective = cur.print ? cur.placement : 'off';
            const next = nextPageNumbersPlacement(effective);
            return {
              ...prev,
              pageNumbers: { ...cur, placement: next, print: next === 'off' ? cur.print : true },
            };
          })}
        />
        </>
      )}
      {/* The calendar's door on dated items that already have a day: shows
          the day and time in the title bar. Unscheduled items keep the title
          bar calm; Date & reminders / Entry date stays in the "..." menu at
          every width. Hidden below HEADER_CALENDAR_PX so narrow panes keep
          room for the title. */}
      {view !== 'trash' && !zenMode && headerShowCalendar && traits.dated && (() => {
        const s = scheduleOf(selected.trackers as Record<string, unknown> | undefined, selected.type, traits.dated === 'entry' ? entryDayOf(selected) : undefined);
        const day = s ? (schedule.occurrence && s.repeat ? schedule.occurrence : s.day) : null;
        // Unscheduled items stay out of the title bar (Date & reminders is in "...").
        // An event draws its schedule in the card above the body instead.
        if (!day || selected.type === 'event') return null;
        const endDay = s?.end ? shiftDay(day, dayNumber(s.end) - dayNumber(s.day)) : null;
        const dayText = endDay
          ? `${formatDay(day, 'weekdayDate')} - ${formatDay(endDay, 'weekdayDate')}`
          : formatDay(day, 'weekdayDate');
        const label = [dayText, s?.time ? timeLabel(day, s.time) : ''].filter(Boolean).join(' · ');
        const openSchedule = () => openScheduleAt('main');
        // One name per type wherever the view opens: a journal entry's date is the entry's own.
        const scheduleName = t('shell:' + documentScheduleKey(selected.type));
        return !headerCompact ? (
          <HoverLabel label={scheduleName} position="below">
            <button type="button" onClick={openSchedule} aria-label={`${scheduleName}: ${label}`} className={`${HEADER_BTN_BASE} gap-1.5 px-2 ${HEADER_BTN_REST} text-compact tabular-nums whitespace-nowrap`}>
              <CalendarDots aria-hidden="true" className={typeGlyph('event').color} />
              {label}
              {s?.repeat && <Repeat size={13} aria-hidden="true" className="shrink-0 text-accent" />}
            </button>
          </HoverLabel>
        ) : (
          <HoverLabel label={label} position="below">
            <button type="button" onClick={openSchedule} aria-label={label} className={HEADER_BTN}>
              <CalendarDots size={HEADER_ICON} aria-hidden="true" />
            </button>
          </HoverLabel>
        );
      })()}
      {/* A drawing's full-screen canvas. On a phone the pane is the whole
          screen already. */}
      {isCanvasLike && !hasPhoneBar && (
        <HoverLabel label={t('notes:drawing.fullScreen')} position="below">
          <button type="button" onClick={() => drawingFullScreen.current?.()} aria-label={t('notes:drawing.fullScreen')} className={zenMode ? ZEN_BTN_REST : HEADER_BTN}>
            <ArrowsOut size={HEADER_ICON} aria-hidden="true" />
          </button>
        </HoverLabel>
      )}
      {/* The toolbar toggle holds this place in both views: the Markdown
          view has a bar of its own, which ends with the way back to
          formatted text. */}
      {zenMode && canShowToolbar && (
        // Zen's only formatting affordance: borderless it read as a label
        // beside the bordered Exit Zen button, so it wears the same box.
        // MarkdownLogo's ink is roughly 2:1.25 in a square viewBox, so it
        // needs size 20 to carry the weight of Exit Zen's X at 16.
        <HoverLabel label={zenToolbar ? t('editor.hideToolbar') : t('editor.showToolbar')} position="below-end">
          <button
            type="button"
            onClick={() => setZenToolbar((v) => !v)}
            aria-label={zenToolbar ? t('editor.hideToolbar') : t('editor.showToolbar')}
            aria-pressed={zenToolbar}
            className={zenToolbar ? ZEN_BTN_ON : ZEN_BTN_REST}
          >
            <MarkdownLogo size={20} aria-hidden="true" />
          </button>
        </HoverLabel>
      )}
      {zenMode && (
        <ContentWidthButton contentWidth={contentWidth} onCycle={cycleContentWidth} />
      )}
      {/* The formatting-bar toggle, in both views: the Markdown view has a
          bar of its own, and the way between the two views sits at the end
          of each bar. The slot never changes its control (GitHub #493). */}
      {!zenMode && canShowToolbar && (
        <HoverLabel label={toolbarVisible ? t('editor.hideToolbar') : t('editor.showToolbar')} position="below-end">
          <button
            type="button"
            tabIndex={mobileTabIndex}
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleToolbar}
            aria-label={toolbarVisible ? t('editor.hideToolbar') : t('editor.showToolbar')}
            aria-pressed={toolbarVisible}
            className={`${HEADER_BTN_COMPACT_BASE} ${toolbarVisible ? HEADER_BTN_ACTIVE : HEADER_BTN_REST}`}
          >
            {/* 20, not the row's 18: the markdown mark's ink is roughly
                2:1.25 inside a square viewBox, so at the shared size it
                reads visibly lighter than the solid glyphs beside it. */}
            <MarkdownLogo size={20} aria-hidden="true" />
          </button>
        </HoverLabel>
      )}
      {props.headerNav.newTabButton}
      <div className="relative shrink-0">
        <HoverLabel label={t('shell:noteOptionsMenu.noteOptions')} position="below-end">
          <button
            ref={noteOptionsButtonRef}
            onClick={() => { setOptionsStartView('main'); setScheduleSub(undefined); setShowNoteOptions((v) => !v); }}
            aria-label={t('shell:noteOptionsMenu.noteOptions')}
            aria-expanded={showNoteOptions}
            // In zen it takes the bordered box its neighbours wear.
            className={
              zenMode
                ? (showNoteOptions ? ZEN_BTN_ON : ZEN_BTN_REST)
                : `${HEADER_BTN_BASE} w-8 -me-1 sm:me-0 ${showNoteOptions ? HEADER_BTN_ACTIVE : HEADER_BTN_REST}`
            }
        >
          <DotsThreeOutlineVertical size={HEADER_ICON} aria-hidden="true" />
          </button>
        </HoverLabel>
        {showNoteOptions && (
          <NoteOptionsMenu
            {...noteGuards}
            onNewTab={props.headerNav.onNewTab}
            onNavigationHistory={() => setHistoryAnchor(noteOptionsButtonRef.current)}
            note={session.liveBody === selected.body ? selected : { ...selected, body: session.liveBody }}
            spaceMove={spaceMove}
            isTrash={view === 'trash'}
            onRestore={() => void handleRestore(selected.id)}
            onDeleteForever={() => setDeleteConfirm({ id: selected.id, title: selected.title || '' })}
            {...(isCanvasLike || isTemplate ? {} : { onBurn: () => void handleBurnShare(selected) })}
            anchorRef={noteOptionsButtonRef}
            onDuplicate={() => (isTemplate && props.templates ? props.templates.onDuplicateTemplate(selected) : void handleDuplicate(selected.id))}
            {...(props.templates && !isTemplate && view !== 'trash' && (selected.type === 'note' || selected.type === 'task' || selected.type === 'journal' || selected.type === 'event')
              ? { onSaveAsTemplate: () => props.templates!.onSaveAsTemplate(selected) }
              : {})}
            {...(translateNote && !isTemplate && canTranslate(selected) ? { onTranslate: () => translateNote(selected) } : {})}
            {...(canSaveIdentityAsContact(selected) ? { onSaveAsContact: () => saveIdentityAsContact(selected) } : {})}
            {...(isTemplate ? {} : {
              onToggleStar: () => void handleToggleStar(selected.id, selected.starred !== 1),
              onToggleArchive: () => void (selected.archived === 1 ? unarchive() : handleToggleArchive(selected.id, true)),
            })}
            // Only on an open protected note: a locked one shows the gate.
            {...(selected.pinProtected === 1 && view !== 'trash' && !isNoteLocked(selected)
              ? { onLockProtected: () => onLockProtected(selected.id) }
              : {})}
            {...(selected.type === 'login' && !isNoteLocked(selected) ? (() => {
              const at = storedVaultKeys(selected.body).passwordChangedAt;
              return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? { passwordChangedAt: at } : {};
            })() : {})}
            // Share is the one strip cell that comes and goes, because it
            // is the one action still in the header: two copies at one
            // width would read as the same control drawn twice. Zen and a
            // compact header hide the header's copy, so those are where
            // the cell earns its place.
            {...(share === 'menu' ? { onShare: () => setShowShareMenu(true) } : {})}
            onTrash={() => requestTrash([selected.id])}
            initialView={optionsStartView}
            onConvertType={(target) => void convertNoteType(target)}
            {...(traits.dated === 'entry' && view !== 'trash'
              ? { onSetJournalDate: (day: string) => void setJournalDate(selected.id, day), journalDays }
              : {})}
            {...(traits.dated === 'schedule' && view !== 'trash'
              ? { onSetNoteDate: (day: string | null) => void setNoteDate(selected.id, day) }
              : {})}
            {...(view !== 'trash' && !isTemplate && selected.locked !== 1 && !isNoteLocked(selected)
              ? { onSetPriority: (priority: TaskPriority | null) => void setNotePriority(selected.id, priority) }
              : {})}
            {...(view !== 'trash' && canEditCreatedAt(selected.type) && selected.locked !== 1 && !isNoteLocked(selected)
              ? { onSetCreatedAt: (iso: string) => void setCreatedAt(selected.id, iso) }
              : {})}
            schedule={{
              occurrence: schedule.occurrence,
              onEdit: (edit) => schedule.edit(selected.id, schedule.occurrence, edit),
              sub: scheduleSub,
            }}
            {...(noteColor
              ? {
                  color: noteColor,
                  onPickIcon: () => onPickNoteIcon(selected.id),
                }
              : {})}
            // Where the tag row draws the place chip (not in zen, not behind
            // the PIN gate), while the note can change and has no place yet;
            // the chip edits one it has.
            {...(view !== 'trash' && !isTemplate && !zenMode && !readOnlyText && !isNoteLocked(selected) && !readLocation(selected.trackers as Record<string, unknown> | undefined)
              && traits.tagRow
              ? { onAddLocation: addLocation }
              : {})}
            {...(canSwitchEditorMode
              ? {
                  editorMode: selectedEditorMode,
                  onToggleEditorMode: toggleEditorMode,
                  noteFont: readNoteFont(selected.trackers as Record<string, unknown> | undefined),
                  onSetNoteFont: (font) => {
                    void handleTrackersPatch(selected.id, { [NOTE_FONT_KEY]: serializeNoteFont(font) } as JournalTrackerData);
                  },
                }
              : {})}
            {...(canFullScreen ? { onFullScreen: enterFullScreen } : {})}
            // Only while the device switch is on: a note never turns it on (S2, S6).
            {...(canSwitchEditorMode && spellcheck
              ? { spellcheck: { on: !noteSpellOff, onToggle: () => setNoteSpellcheck(selected.id, noteSpellOff) } }
              : {})}
            {...(vimMenuDoor ? { vim: vimMenuDoor } : {})}
            // On phones (<768px), corner pills scroll away with the top of the
            // note and there is no Cmd/Ctrl+F, so keep Find reachable in "..." (#1420).
            {...(phoneLayout && markdownBody && !isNoteLocked(selected)
              ? {
                  onFind: selectedEditorMode === 'markdown'
                    ? () => editorCommands.find?.()
                    : () => editorRef.current?.toggleFind(),
                }
              : {})}
            // Each view has its own replace bar, and the Pro gate sits
            // inside each toggle, shared with the shortcut.
            {...(canSwitchEditorMode
              ? {
                  onFindReplace: selectedEditorMode === 'markdown'
                    ? () => editorCommands.findReplace?.()
                    : () => editorRef.current?.toggleReplace(),
                }
              : {})}
            // The cover lives in the rich editor's document, so the row needs
            // that editor: not in the Markdown view, not in the trash.
            {...(canSwitchEditorMode && selectedEditorMode !== 'markdown' && view !== 'trash'
              && editorRef.current?.getEditor?.()
              ? { coverEditor: editorRef.current.getEditor()!.view }
              : {})}
            // Same notes as the editor-mode row: an editable markdown body.
            {...(canSwitchEditorMode && canUncheckAllTasks(selected)
              ? { onUncheckAllTasks: () => void handleUncheckAllTasks(selected) }
              : {})}
            {...(canSwitchEditorMode && canDeleteCheckedTasks(selected)
              ? { onDeleteCheckedTasks: () => handleDeleteCheckedTasks(selected) }
              : {})}
            {...(canSwitchEditorMode && canSortTasksByStatus(selected)
              ? { onSortTasksByStatus: () => void handleSortTasksByStatus(selected) }
              : {})}
          />
        )}
      </div>
      {zenMode && (
        // Last control in the row and hard against the window's
        // right edge, so the centered tip was cut by the viewport
        // (nothing in this chain clips - see ui-patterns 18a step 4):
        // `below-end` opens it below, end-aligned, growing inward.
        // It stays beside the button's own "Exit Zen" label, because
        // it carries the key.
        <HoverLabel label={t('zen.exitHover')} keys={keyText('escape')} position="below-end">
          <button
            type="button"
            onClick={() => setZenMode(false)}
            aria-label={t('zen.exitHover')}
            className="ms-1 shrink-0 inline-flex items-center justify-center gap-1.5 h-8 w-8 sm:w-auto sm:px-3 rounded-md border border-divider bg-surface-2 text-body font-medium text-pn-soft hover:text-accent hover:border-accent/50 transition"
          >
            <X />
            <span className="hidden sm:inline">{t('zen.exit')}</span>
          </button>
        </HoverLabel>
      )}
      </div>
    </div>
  );
}
