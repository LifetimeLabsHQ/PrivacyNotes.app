import { documentScheduleKey } from './scheduleText';
import { BackRow } from './ui/BackRow';
import { CoverOptionsView } from './image/coverMenu';
import type { EditorView } from '@tiptap/pm/view';
import { ActionItem, Group, OptionsMenu, ToggleItem, ToggleTrack, TONE_TEXT, type Tone } from './OptionsMenu';
import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { proUnlocked } from './demo';
import { noteActionGuards, type NoteActionGuardDeps } from './noteActionGuards';
import { formatInstant } from './intlFormat';
import { prepareBurnPayload } from './burnShare';
import { NOTE_NO_COLOR, type LookColor, type NoteOwnColor } from './itemStyles';
import { setNoteFullWidth, useNoteFullWidth } from './theme';
import { FrameCorners, ArrowsOut, ArrowsLeftRight, BarePlus, ClipboardText, PencilSimple, PencilSimpleSlash, Shield, LockSimple, ClockCounterClockwise, PushPin, Export, Trash, Repeat, Copy, Folder, Fire, ArrowCounterClockwise, ArticleMedium, TextAa, TextAUnderline, TextT, Swap, MagnifyingGlass, ListChecks, Broom, SortAscending, Palette, Panorama, MapPin, Info, CaretRight, Calendar, Check, Translate, Flag, X, UserPlus, iconArchive } from './icons';
import type { NoteFontOverride } from './noteFont';
import { NoteFontPicker } from './FontNamePicker';
import { IconUpgrade } from './proMark';
import { IconButton, Kbd, SectionEyebrow, SETTINGS_BTN, SETTINGS_BTN_DANGER, SETTINGS_CARD, SETTINGS_CARD_ON, SETTINGS_CARD_REST } from './ui';
import { isTouchOnly } from './touchOnly';
import { TOUCH_ROW } from './touchTarget';
import { useIsSmallScreen } from './useIsMobile';
import { priorityOfTrackers, taskPriorityLabel, type TaskPriority } from './taskPrioritySyntax';
import { keyText } from './shortcutMatch';
import { typeGlyph } from './NoteRow';
import { PathGlyph, useNoteIconPaths } from './looks/LookGlyph';
import { CONVERT_TARGETS, isConvertSource, traitsOf, type ConvertTarget } from './noteTypes';
import { VimKeycapPill } from './vim/VimToggleControls';

/**
 * Per-note options dropdown on the "..." button: the ONE surface for every
 * per-note action, at every width; rows stay short to fit a phone screen.
 * Entry date, Convert to and Details open a second view in the popover.
 */
export interface NoteColorInfo {
  /** The color set on the note itself; null when it takes its tag's or folder's. */
  own: NoteOwnColor | null;
  /** The color the note takes without its own, and where it comes from. */
  inherited: { color: LookColor; kind: 'tag' | 'folder'; name: string } | null;
}

/** Move to another space row: its label, its glyph, and the move. */
export type SpaceMove = { label: React.ReactNode; icon: React.ReactNode; run: (ids: string[]) => void };

type Props = NoteActionGuardDeps & {
  /** The space move, while spaces are on. */
  spaceMove?: SpaceMove;
  /** Anchor so clicks on the "..." button don't count as outside. */
  anchorRef: React.RefObject<HTMLElement | null>;

  // Actions
  onDuplicate?: () => void;
  /** Shared Space mode: omits private-only controls (PIN protect, private version history). */
  shared?: boolean;
  /** Allow the per-note Full width toggle even when raw Markdown source mode is absent. */
  allowFullWidth?: boolean;
  onNewTab?: () => void;
  onNavigationHistory?: () => void;
  /** Save a copy of this note/task/journal/event as a reusable template. */
  onSaveAsTemplate?: () => void;
  /** Translate notes (a plugin); absent where the note cannot be translated. */
  onTranslate?: () => void;
  /** "Save as contact" on a Vault identity; absent on every other type. */
  onSaveAsContact?: () => void;
  /** Toggle pin/star. */
  onToggleStar?: () => void;
  /** Move to trash. */
  onTrash?: () => void;
  /** Archive or unarchive. */
  onToggleArchive?: () => void;
  /** Lock this protected note now. Passed only while this protected
   *  note is open. */
  onLockProtected?: () => void;
  /** Open share/export UI. Passed only where the header hides its own copy. */
  onShare?: () => void;
  /** Share and Burn After Reading. */
  onBurn?: () => void;
  /** Give the item another note-like type. */
  onConvertType?: (target: ConvertTarget) => void;
  /** The view the menu opens on. */
  initialView?: NoteOptionsView;
  /** Move a journal entry to another day. Journal entries only. */
  onSetJournalDate?: (day: string) => void;
  /** The days that hold a journal entry, dotted in the Entry date calendar. */
  journalDays?: JournalDays;
  /** Attach a note or a task list to a day, or take it away (null). */
  onSetNoteDate?: (day: string | null) => void;
  /** Change an item's creation date (`createdAt`). Absent for journals,
   *  templates, shared/read-only/PIN-locked items and Trash. */
  onSetCreatedAt?: (iso: string) => void;
  /** Recorded password change time for an unlocked login; shown in Details. */
  passwordChangedAt?: string;
  /** The Schedule view's edits (end day, time, repeat, alerts) and the
   *  occurrence a repeating event was opened on. */
  schedule?: {
    occurrence: string | null;
    onEdit: (edit: ScheduleEdit) => void;
    /** The row the Schedule view opens on, when the event card asked for one. */
    sub?: 'ends' | 'repeat' | 'alerts';
  };
  /**
   * Body editor this note is currently showing. Absent wherever there is
   * no markdown editor to switch: bookmarks, vault items, a PIN-locked
   * note, and a read-only or trashed note (which is where the word-count
   * link hides too).
   */
  editorMode?: 'formatted' | 'markdown';
  /** Flip this note between the rich editor and the markdown source. */
  onToggleEditorMode?: () => void;
  /** Enter full-screen reading/presenting mode on desktop. */
  onFullScreen?: () => void;
  /** The "Spell check" switch of this one note. Present only while the
   *  device switch is on, on an editable markdown body. */
  spellcheck?: { on: boolean; onToggle: () => void };
  /** Vim keys toggle in the desktop bottom toggle strip (3C). Present only on
   *  editable, unprotected text notes on desktop platforms. */
  vim?: { on: boolean; onToggle: () => void };
  /** Per-note font override (`note.trackers.font`). */
  noteFont?: NoteFontOverride;
  /** Sets or clears this note's per-note font override. */
  onSetNoteFont?: (font: NoteFontOverride | null) => void;
  /**
   * Open the find bar. Passed on phones where corner pills scroll away with
   * the top of the note and there is no Cmd/Ctrl+F shortcut (#1420).
   */
  onFind?: () => void;
  /**
   * Open the find-and-replace bar. Present only while the note shows the
   * rich editor: the bar drives that editor's search plugin, which the
   * markdown textarea does not have. The Pro gate sits inside the editor,
   * one gate for this row and the keyboard shortcut.
   */
  onFindReplace?: () => void;
  /**
   * Uncheck every task in the note. Present only on an editable note with
   * more than one task and at least one of them checked.
   */
  onUncheckAllTasks?: () => void;
  /** Delete every checked task, after a confirm. Present only on an editable
   *  note with at least one checked task. */
  onDeleteCheckedTasks?: () => void;
  /** Put each task list in the order open first, checked after. Present only
   *  on an editable note where some list is out of that order. */
  onSortTasksByStatus?: () => void;
  /** Set or clear whole-item priority (`trackers.priority`). */
  onSetPriority?: (priority: TaskPriority | null) => void;
  /** The color row. Absent where a note has no color (vault items). */
  color?: NoteColorInfo;
  /** Free for an individual color. Icon changes are gated inside the picker. */
  onPickIcon?: () => void;
  /** Opens the place popover in the tag row. Passed only where the note can
   *  take a place and has none yet. */
  onAddLocation?: () => void;
  /** The rich editor, for the Cover view (image/coverMenu.tsx); only on a text note that can change. */
  coverEditor?: EditorView;
  /** Trash view: the menu carries only the two trash actions. */
  isTrash?: boolean;
  onRestore?: () => void;
  onDeleteForever?: () => void;
};

/** The name each convertible type goes by in the Convert to view. */
const TYPE_LABEL = {
  note: 'notes:newMenu.note',
  journal: 'noteOptionsMenu.typeJournal',
  task: 'notes:newMenu.task',
  event: 'notes:newMenu.event',
} as const;

/**
 * The Convert to view holds three short rows, so it takes the width of its
 * longest label instead of the 320px the main view needs. The menu stays
 * anchored by its end edge, so it narrows toward the "..." button.
 */
const CONVERT_WIDTH = 'w-max min-w-48';

export type NoteOptionsView = 'main' | 'font' | 'details' | 'createdDate' | 'schedule' | 'convert' | 'priority' | 'cover';

// The Schedule and Created date views load with the menu, outside the boot chunk.
const loadScheduleView = () => import('./ScheduleView');
const ScheduleViewLazy = lazy(loadScheduleView);
const loadCreatedDateView = () => import('./CreatedDateView');
const CreatedDateViewLazy = lazy(loadCreatedDateView);

export function NoteOptionsMenu({
  note, isPro, onClose, anchorRef, onDuplicate, shared = false, allowFullWidth = false,
  onNewTab, onNavigationHistory, onSaveAsTemplate, onTranslate, onSaveAsContact,
  onSetLocked, onSetPinProtected, onOpenUpgrade, onRequestRemoveProtection,
  onOpenHistory, localHistory, onToggleStar, onToggleArchive, onLockProtected,
  onTrash, onShare, onBurn, onSetPin, onConvertType, initialView = 'main',
  onSetJournalDate, journalDays, onSetNoteDate, onSetCreatedAt, passwordChangedAt, schedule,
  onMoveToFolder, spaceMove, editorMode, onToggleEditorMode, onFullScreen,
  spellcheck, vim, noteFont, onSetNoteFont, onFind, onFindReplace, onUncheckAllTasks,
  onDeleteCheckedTasks, onSortTasksByStatus, onSetPriority, color, onPickIcon,
  onAddLocation, coverEditor, isTrash, onRestore, onDeleteForever,
}: Props) {
  const { t } = useTranslation('shell');
  const { t: tEditor } = useTranslation('editor');
  const isPhone = useIsSmallScreen();
  const [view, setView] = useState<NoteOptionsView>(initialView);

  // The "Pro" badges below key off isPro, never the demo unlock, so the
  // menu keeps advertising the features the demo hands out for free.
  // The gates themselves are shared with the header's quick-action pill,
  // which offers the same four actions as bare icons on a wide pane.
  const unlocked = proUnlocked(isPro);
  const act = noteActionGuards({
    note, isPro, onClose, onSetLocked, onSetPinProtected, onRequestRemoveProtection,
    onOpenUpgrade, onOpenHistory, localHistory, onSetPin, onMoveToFolder,
  });

  const isTemplate = note.type === 'template';
  const showModeRow = !isTrash && !!onToggleEditorMode && !!editorMode;
  const fullWidth = useNoteFullWidth(note.id);
  const widthToggle = !isTrash && (showModeRow || allowFullWidth) && {
    label: t('notes:editor.widthFull'),
    icon: <FrameCorners aria-hidden="true" />,
    checked: fullWidth,
    onClick: () => setNoteFullWidth(note.id, !fullWidth),
  };
  const showFindRow = !isTrash && !!onFind;
  const showReplaceRow = !isTrash && !!onFindReplace;
  const showSpellRow = !isTrash && !!spellcheck;
  const showFontRow = !isTrash && !!onSetNoteFont;
  const showUncheckRow = !isTrash && !!onUncheckAllTasks;
  const showDeleteCheckedRow = !isTrash && !!onDeleteCheckedTasks;
  const showSortTasksRow = !isTrash && !!onSortTasksByStatus;
  const showConvertRow = !!onConvertType && isConvertSource(note.type);
  const itemPriority = priorityOfTrackers(note.trackers as Record<string, unknown> | undefined);
  const showPriorityRow = !isTrash && !!onSetPriority && (note.type === 'task' || itemPriority !== null);
  const { dated } = traitsOf(note.type);
  const noteDay = dated === 'schedule' ? journalDateOf(note) : null;
  const noteSchedule = scheduleOf(note.trackers as Record<string, unknown> | undefined, note.type, dated === 'entry' ? entryDayOf(note) : noteDay);
  useEffect(() => { void loadScheduleView(); }, []);
  useEffect(() => { if (view === 'details' && onSetCreatedAt) void loadCreatedDateView(); }, [view, onSetCreatedAt]);

  const bytes = computeNoteTotalSize(note);
  // A media-only note has nothing left to send once images and files are
  // stripped, so the burn action refuses it. Dim the button rather than
  // let it fail on click. Spec: burnShare.ts (prepareBurnPayload).
  const burnable = prepareBurnPayload(note) !== null;

  const shownColor = color ? (color.own ?? color.inherited?.color ?? NOTE_NO_COLOR) : NOTE_NO_COLOR;
  const iconPaths = useNoteIconPaths(note.id, note);
  const colorName = shownColor === NOTE_NO_COLOR ? t('noteOptionsMenu.colorNone') : tEditor(`color.names.${shownColor}`);

  const designItems: NoteMenuEntry[] = [];
  if (color && onPickIcon) {
    designItems.push({
      key: 'color',
      label: t('looks.menu'),
      icon: <Palette aria-hidden="true" />,
      value: (
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <span
            aria-hidden
            className="shrink-0 w-3.5 h-3.5 rounded-full border border-divider"
            style={shownColor === NOTE_NO_COLOR ? undefined : { background: `var(--pn-label-${shownColor}-ink)` }}
          />
          {iconPaths ? <PathGlyph paths={iconPaths} size={15} className="text-pn-soft" /> : <span className="truncate">{colorName}</span>}
        </span>
      ),
      chevron: true,
      onClick: () => { onClose(); onPickIcon(); },
    });
  }
  if (showFontRow) {
    designItems.push({
      key: 'font',
      label: tEditor('toolbar.font'),
      icon: <TextT aria-hidden="true" />,
      value: noteFont ? (noteFont.name || tEditor(`font.families.${noteFont.family}`)) : t('settings:appearance.contentWidthDefault'),
      chevron: true,
      onClick: () => setView('font'),
    });
  }
  if (coverEditor) designItems.push({ key: 'cover', label: t('listPrefs.chipCover'), icon: <Panorama aria-hidden="true" />, chevron: true, onClick: () => setView('cover') });
  if (onAddLocation) designItems.push({ key: 'location', label: t('notes:location.add'), icon: <MapPin aria-hidden="true" />, onClick: () => { onClose(); onAddLocation(); } });

  const organizeItems: NoteMenuEntry[] = [];
  if (showPriorityRow) {
    organizeItems.push({
      key: 'priority',
      label: t('quickAdd.syntax.priority.label'),
      icon: <Flag weight={itemPriority ? 'fill' : 'bold'} className={itemPriority === 1 ? 'text-danger' : itemPriority === 2 ? 'text-warning' : itemPriority === 3 ? 'text-accent' : undefined} aria-hidden="true" />,
      value: itemPriority ? taskPriorityLabel(itemPriority) : t('noteOptionsMenu.colorNone'),
      chevron: true,
      onClick: () => setView('priority'),
    });
  }
  if (onSetJournalDate && !isTrash && dated === 'entry') {
    organizeItems.push({
      key: 'entryDate',
      label: t('noteOptionsMenu.entryDate'),
      icon: <Calendar aria-hidden="true" />,
      value: scheduleValue(noteSchedule, formatInstant(dayAtNoon(entryDayOf(note)), 'tile')),
      chevron: true,
      onClick: () => setView('schedule'),
    });
  }
  if (onSetNoteDate && !isTrash && dated === 'schedule') {
    organizeItems.push({
      key: 'schedule',
      label: t(documentScheduleKey(note.type)),
      icon: <Calendar aria-hidden="true" />,
      value: noteDay ? scheduleValue(noteSchedule, formatInstant(dayAtNoon(noteDay), 'tile')) : t('noteOptionsMenu.noDate'),
      chevron: true,
      onClick: () => setView('schedule'),
    });
  }
  if (onMoveToFolder) {
    organizeItems.push({
      key: 'folder',
      label: t('shell:contextMenu.moveToFolder'),
      icon: <Folder aria-hidden="true" />,
      pro: !isPro,
      onClick: act.moveToFolder,
    });
  }
  if (spaceMove) {
    organizeItems.push({
      key: 'space',
      label: spaceMove.label,
      icon: spaceMove.icon,
      pro: !isPro,
      onClick: () => { onClose(); spaceMove.run([note.id]); },
    });
  }
  if (showConvertRow) {
    organizeItems.push({
      key: 'convert',
      label: t('noteOptionsMenu.convertTo'),
      icon: <Repeat aria-hidden="true" />,
      chevron: true,
      onClick: () => setView('convert'),
    });
  }

  const toolsItems: NoteMenuEntry[] = [];
  if (showModeRow) {
    toolsItems.push({
      key: 'mode',
      label: editorMode === 'markdown' ? t('notes:editor.showFormatted') : t('editor:formatBar.items.markdownView'),
      // The glyph names the DESTINATION, so it changes with the label.
      icon: editorMode === 'markdown' ? <TextAa aria-hidden="true" /> : <ArticleMedium aria-hidden="true" />,
      shortcut: keyText('markdownView'),
      onClick: () => { onToggleEditorMode?.(); onClose(); },
    });
  }
  if (onFullScreen) {
    toolsItems.push({
      key: 'fullScreen',
      label: t('notes:drawing.fullScreen'),
      icon: <ArrowsOut aria-hidden="true" />,
      shortcut: keyText('fullScreen'),
      onClick: () => { onFullScreen(); onClose(); },
    });
  }
  if (showFindRow) {
    toolsItems.push({
      key: 'find',
      label: t('common:palette.commands.find'),
      icon: <MagnifyingGlass aria-hidden="true" />,
      shortcut: keyText('find'),
      onClick: () => { onFind?.(); onClose(); },
    });
  }
  if (showReplaceRow) {
    toolsItems.push({
      key: 'findReplace',
      label: t('common:palette.commands.findReplace'),
      icon: <Swap aria-hidden="true" />,
      pro: !isPro,
      shortcut: keyText('findReplace'),
      onClick: () => { onFindReplace?.(); onClose(); },
    });
  }
  if (onSaveAsContact) {
    toolsItems.push({
      key: 'saveAsContact',
      label: t('shell:contextMenu.saveAsContact'),
      icon: <UserPlus aria-hidden="true" />,
      onClick: () => { onClose(); onSaveAsContact(); },
    });
  }
  if (onTranslate) {
    toolsItems.push({
      key: 'translate',
      label: t('notes:translate.action'),
      icon: <Translate aria-hidden="true" />,
      pro: !isPro,
      onClick: () => { onClose(); onTranslate(); },
    });
  }
  if (onNewTab) toolsItems.push({
    key: 'newTab',
    label: t('shell:tabStrip.newTab'),
    icon: <BarePlus aria-hidden="true" />,
    onClick: () => { onClose(); onNewTab(); },
  });
  if (onNavigationHistory) toolsItems.push({
    key: 'navigationHistory',
    label: t('notes:editor.navigationHistory'),
    icon: <ArrowsLeftRight aria-hidden="true" />,
    onClick: () => { onClose(); onNavigationHistory(); },
  });
  if (!shared) toolsItems.push({
    key: 'history',
    label: t('noteOptionsMenu.noteHistory'),
    icon: <ClockCounterClockwise aria-hidden="true" />,
    pro: !isPro,
    disabled: unlocked && !onOpenHistory,
    value: unlocked && !onOpenHistory ? t('noteOptionsMenu.comingSoon') : undefined,
    onClick: act.openHistory,
  });
  if (onSaveAsTemplate && !isTrash && !isTemplate) {
    toolsItems.push({
      key: 'template',
      label: t('notes:templates.saveAsTemplate'),
      icon: <ClipboardText aria-hidden="true" />,
      onClick: () => { onClose(); onSaveAsTemplate(); },
    });
  }

  const taskItems: NoteMenuEntry[] = [];
  if (showUncheckRow) {
    taskItems.push({
      key: 'uncheckAll',
      label: t('noteOptionsMenu.uncheckAllTasks'),
      icon: <ListChecks aria-hidden="true" />,
      onClick: () => { onUncheckAllTasks?.(); onClose(); },
    });
  }
  if (showDeleteCheckedRow) {
    taskItems.push({
      key: 'deleteChecked',
      label: t('noteOptionsMenu.deleteCheckedTasks'),
      icon: <Broom aria-hidden="true" />,
      onClick: () => { onDeleteCheckedTasks?.(); onClose(); },
    });
  }
  if (showSortTasksRow) {
    taskItems.push({
      key: 'sortTasks',
      label: t('noteOptionsMenu.sortTasksByStatus'),
      icon: <SortAscending aria-hidden="true" />,
      onClick: () => { onSortTasksByStatus?.(); onClose(); },
    });
  }

  const leftGroups: NoteMenuGroup[] = [
    ...(designItems.length > 0 ? [{ key: 'design', label: t('notes:settings.appearanceLabel'), items: designItems }] : []),
    ...(organizeItems.length > 0 ? [{ key: 'organize', label: t('noteOptionsMenu.groupOrganize'), items: organizeItems }] : []),
  ];
  const rightGroups: NoteMenuGroup[] = [
    ...(toolsItems.length > 0 ? [{ key: 'tools', label: t('common:hotkeys.groups.drawTools'), items: toolsItems }] : []),
    ...(taskItems.length > 0 ? [{ key: 'tasks', label: t('shell:tagsRail.tasks'), items: taskItems }] : []),
  ];
  const leftCount = leftGroups.reduce((sum, g) => sum + g.items.length, 0);
  const rightCount = rightGroups.reduce((sum, g) => sum + g.items.length, 0);
  // Two columns only when both sides carry at least two items so sparse item types never orphan a lone entry.
  const hasTwoCols = leftCount >= 2 && rightCount >= 2;
  const allGroups = [...leftGroups, ...rightGroups];

  const hasFooterActions = (!isTemplate && Boolean(onToggleArchive)) || Boolean(onTrash);
  const stackedFooter = !hasTwoCols || isPhone;
  const mainFooter = !isTrash && view === 'main' ? (
    <div className={`px-3 py-2.5 bg-surface-1/60 flex flex-wrap gap-1.5 ${stackedFooter ? 'flex-col items-stretch' : 'items-center'}`}>
      <button
        type="button"
        onClick={() => setView('details')}
        className={`${SETTINGS_BTN} ${stackedFooter ? 'w-full' : 'flex-[999_1_11rem]'} !justify-between bg-surface-2 !px-2.5 text-pn-soft`}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          <Info className="shrink-0 text-pn-muted" aria-hidden="true" />
          <span className="truncate">{t('noteOptionsMenu.details')}</span>
          <span className="hidden sm:inline text-small text-pn-muted shrink-0">· {formatBytes(bytes)}</span>
        </span>
        <CaretRight className="shrink-0 text-pn-muted" aria-hidden="true" />
      </button>
      {hasFooterActions && (
        <div className={`flex flex-wrap items-center gap-1.5 ${stackedFooter ? 'w-full' : 'flex-[1_0_auto]'}`}>
          {!isTemplate && onToggleArchive && (
            <button
              type="button"
              onClick={() => { onToggleArchive(); onClose(); }}
              className={`${SETTINGS_BTN} flex-1 min-w-fit bg-surface-2 !px-2.5`}
            >
              <span className="shrink-0 text-accent">{iconArchive(note.archived === 1, 16)}</span>
              <span>{note.archived === 1 ? t('shell:contextMenu.unarchive') : t('shell:contextMenu.archive')}</span>
            </button>
          )}
          {onTrash && (
            <button
              type="button"
              title={!isTouchOnly() ? keyText('moveToTrash') : undefined}
              onClick={() => { onTrash(); onClose(); }}
              className={`${SETTINGS_BTN_DANGER} flex-1 min-w-fit !px-2.5`}
            >
              <Trash className="shrink-0" aria-hidden="true" />
              <span>{t('common:actions.delete')}</span>
            </button>
          )}
        </div>
      )}
    </div>
  ) : undefined;

  const mainWidth = !isTrash && view === 'main' && hasTwoCols ? 'w-[34rem]' : 'w-80';
  const menu = (content: ReactNode, back?: () => void) => (
    <OptionsMenu
      anchorRef={anchorRef}
      label={t('noteOptionsMenu.noteOptions')}
      view={view}
      onClose={onClose}
      onEscape={back ?? (() => (view === 'main' ? onClose() : view === 'createdDate' ? setView('details') : setView('main')))}
      className={view === 'convert' ? CONVERT_WIDTH : mainWidth}
      footer={mainFooter}
    >
      {content}
    </OptionsMenu>
  );

  if (!isTrash && view === 'schedule' && (onSetJournalDate || onSetNoteDate) && schedule) {
    return (
      <Suspense fallback={menu(null)}>
        <ScheduleViewLazy
          ui={{ BackRow, Group, ActionItem, ToggleItem }}
          render={menu}
          note={note}
          occurrence={schedule.occurrence}
          journalDays={journalDays}
          onSetJournalDate={onSetJournalDate}
          onSetNoteDate={onSetNoteDate}
          onEdit={schedule.onEdit}
          alertsUnlocked={unlocked}
          showPro={!isPro}
          onUpgrade={() => { onClose(); onOpenUpgrade('alerts'); }}
          onBack={() => setView('main')}
          initialSub={schedule.sub}
        />
      </Suspense>
    );
  }

  return menu(
    <>
      {/* Find-in-note deliberately does NOT live here: the magnifier sits in
          the editor's corner, on every note long enough to search. Find AND
          REPLACE does live here: it has no pill in the corner (GitHub #265)
          and no key on a phone, so its row is its only pointer path. Neither
          do a bookmark's Open/Copy or a vault item's Edit/Copy: those render
          inside the item itself, directly under this menu. */}
      {isTrash ? (
        <Group>
          {onRestore && (
            <ActionItem
              label={t('shell:contextMenu.restore')}
              icon={<ArrowCounterClockwise aria-hidden="true" />}
              tone="success"
              onClick={() => { onRestore(); onClose(); }}
            />
          )}
          {onDeleteForever && (
            <ActionItem
              label={t('shell:contextMenu.deleteForever')}
              icon={<Trash aria-hidden="true" />}
              tone="danger"
              onClick={() => { onDeleteForever(); onClose(); }}
            />
          )}
        </Group>
      ) : view === 'priority' && onSetPriority ? (
        <>
          <BackRow title={t('quickAdd.syntax.priority.label')} onBack={() => setView('main')} />
          <Group>
            {([
              { level: 1 as TaskPriority, color: 'text-danger' },
              { level: 2 as TaskPriority, color: 'text-warning' },
              { level: 3 as TaskPriority, color: 'text-accent' },
            ]).map(({ level, color: flagColor }) => (
              <ActionItem
                key={level}
                label={t(`taskPriority.level.${level}`)}
                icon={<Flag weight="fill" className={flagColor} aria-hidden="true" />}
                value={itemPriority === level ? <Check className="text-accent" aria-hidden="true" /> : taskPriorityLabel(level)}
                onClick={() => {
                  onSetPriority(itemPriority === level ? null : level);
                  onClose();
                }}
              />
            ))}
            {itemPriority !== null && (
              <ActionItem
                label={t('taskPriority.clear')}
                icon={<X aria-hidden="true" />}
                onClick={() => { onSetPriority(null); onClose(); }}
              />
            )}
          </Group>
        </>
      ) : view === 'font' && onSetNoteFont ? (
        <>
          <BackRow title={tEditor('toolbar.font')} onBack={() => setView('main')} />
          <div className="px-3 py-2.5">
            <NoteFontPicker noteFont={noteFont} onSetNoteFont={onSetNoteFont} />
          </div>
        </>
      ) : view === 'convert' && showConvertRow ? (
        <>
          <BackRow title={t('noteOptionsMenu.convertTo')} onBack={() => setView('main')} />
          <Group>
            {CONVERT_TARGETS.map((target) => {
              // The type's own glyph and color, as a list row and the quick add draw it.
              const { Icon: Glyph, color } = typeGlyph(target);
              const current = note.type === target;
              return (
                <ActionItem
                  key={target}
                  label={t(TYPE_LABEL[target])}
                  icon={<Glyph className={color} aria-hidden="true" />}
                  disabled={current}
                  value={current ? <Check aria-hidden="true" /> : undefined}
                  onClick={() => { onConvertType?.(target); onClose(); }}
                />
              );
            })}
          </Group>
          {noteSchedule?.repeat && (
            <p className="px-4 py-2 text-small text-pn-muted">{t('noteOptionsMenu.repeatRemoved')}</p>
          )}
        </>
      ) : view === 'cover' && coverEditor ? <CoverOptionsView view={coverEditor} title={t('listPrefs.chipCover')} onBack={() => setView('main')} onClose={onClose} />
      : view === 'createdDate' && onSetCreatedAt ? (
        <Suspense fallback={null}>
          <CreatedDateViewLazy
            noteId={note.id}
            createdAt={note.createdAt}
            onSave={(iso) => {
              onSetCreatedAt(iso);
              setView('details');
            }}
            onBack={() => setView('details')}
          />
        </Suspense>
      ) : view === 'details' ? (
        <>
          <BackRow title={t('noteOptionsMenu.details')} onBack={() => setView('main')} />
          <div className="px-4 py-3 text-compact text-pn-muted space-y-2.5 leading-relaxed">
            {passwordChangedAt && (
              <div className="flex flex-col gap-0.5">
                <span className="text-small text-pn-muted">{t('vaultItem.passwordChanged')}</span>
                <span className="text-compact text-pn tabular-nums">{formatInstant(passwordChangedAt, 'dateTime')}</span>
              </div>
            )}
            <div className="flex flex-col gap-0.5">
              <span className="text-small text-pn-muted">{t('vaultItem.lastEdited')}</span>
              <span className="text-compact text-pn tabular-nums">{formatInstant(editedAtOf(note), 'dateTime')}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-small text-pn-muted">{t('notes:noteRow.created')}</span>
                <span className="text-compact text-pn tabular-nums">{formatInstant(note.createdAt, 'dateTime')}</span>
              </div>
              {onSetCreatedAt && (
                <IconButton
                  label={t('noteOptionsMenu.editCreatedDate')}
                  tone="accent"
                  onClick={() => setView('createdDate')}
                >
                  <PencilSimple aria-hidden="true" />
                </IconButton>
              )}
            </div>
            <div className="pt-2 border-t border-divider space-y-1">
              <div>
                {t('noteOptionsMenu.size', { size: formatBytes(bytes) })}
                {note.tags.length > 0 && <> · {t('noteOptionsMenu.tagCount', { count: note.tags.length })}</>}
              </div>
              <div className="text-small text-pn-muted">{t('noteOptionsMenu.sizeHint')}</div>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* The most-used actions as framed tiles at the top. Share joins
              them only where the header hides its own copy (zen, a compact
              header), because two copies at one width would read as one
              control drawn twice. */}
          {(onToggleStar || onBurn || onDuplicate || onShare) && (
            <div className="flex items-stretch gap-1.5 p-2.5">
              {onToggleStar && (
                <StripButton
                  label={note.starred === 1 ? t('shell:contextMenu.unpin') : t('shell:contextMenu.pin')}
                  icon={<PushPin size={20} weight={note.starred === 1 ? 'fill' : 'bold'} aria-hidden="true" />}
                  pressed={note.starred === 1}
                  onClick={() => { onToggleStar(); onClose(); }}
                />
              )}
              {onBurn && (
                <StripButton
                  label={t('noteOptionsMenu.burn')}
                  icon={<Fire size={20} aria-hidden="true" />}
                  tone="burn"
                  disabled={!burnable}
                  title={burnable ? undefined : t('notes:burn.mediaOnly')}
                  onClick={() => { onBurn(); onClose(); }}
                />
              )}
              {onDuplicate && (
                <StripButton
                  label={t('shell:contextMenu.duplicate')}
                  icon={<Copy size={20} aria-hidden="true" />}
                  onClick={() => { onDuplicate(); onClose(); }}
                />
              )}
              {onShare && (
                <StripButton
                  label={t('noteOptionsMenu.share')}
                  icon={<Export size={20} aria-hidden="true" />}
                  onClick={() => { onShare(); onClose(); }}
                />
              )}
            </div>
          )}

          {isPhone ? (
            <div className="p-3 space-y-3">
              {allGroups.map((group) => (
                <div key={group.key}>
                  <SectionEyebrow className="px-1 pb-1.5">{group.label}</SectionEyebrow>
                  <div className="grid grid-cols-2 gap-1.5">
                    {group.items.map((item) => (
                      <NoteMenuTile key={item.key} item={item} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : hasTwoCols ? (
            <div className="grid grid-cols-2 divide-x divide-divider rtl:divide-x-reverse">
              <div className="p-2 space-y-2.5 min-w-0">
                {leftGroups.map((group) => (
                  <NoteMenuColumnGroup key={group.key} group={group} />
                ))}
              </div>
              <div className="p-2 space-y-2.5 min-w-0">
                {rightGroups.map((group) => (
                  <NoteMenuColumnGroup key={group.key} group={group} />
                ))}
              </div>
            </div>
          ) : allGroups.length > 0 ? (
            <div className="p-2 space-y-2.5 min-w-0">
              {allGroups.map((group) => (
                <NoteMenuColumnGroup key={group.key} group={group} />
              ))}
            </div>
          ) : null}

          {(vim || widthToggle || showSpellRow || !isTemplate) && (
            isPhone ? (
              <Group>
                {widthToggle && <ToggleItem {...widthToggle} />}
                {showSpellRow && (
                  <ToggleItem
                    label={t('noteOptionsMenu.spellCheck')}
                    icon={<TextAUnderline aria-hidden="true" />}
                    checked={spellcheck.on}
                    onClick={spellcheck.onToggle}
                  />
                )}
                {!isTemplate && (<>
                    <ToggleItem label={t('notes:noteRow.readOnly')} icon={<PencilSimpleSlash aria-hidden="true" />} checked={note.locked === 1} pro={!isPro && note.locked !== 1} onClick={act.toggleLock} />
                    {!shared && <ToggleItem label={t('noteOptionsMenu.protect')} icon={<Shield aria-hidden="true" />} checked={note.pinProtected === 1} pro={!isPro} onClick={act.toggleProtect} />}
                    {!shared && onLockProtected && <ActionItem label={t('notes:editor.lockNow')} icon={<LockSimple aria-hidden="true" />} onClick={() => { onClose(); onLockProtected(); }} />}
                </>)}
              </Group>
            ) : (
              <div className={`px-3 py-2 bg-surface-1/40 ${vim ? 'grid grid-cols-2 gap-1.5' : 'flex flex-wrap items-center gap-1.5'}`}>
                {vim && (
                  <VimKeycapPill
                    checked={vim.on}
                    pro={!isPro}
                    onClick={vim.onToggle}
                  />
                )}
                {widthToggle && <TogglePill {...widthToggle} />}
                {showSpellRow && (
                  <TogglePill
                    label={t('noteOptionsMenu.spellCheck')}
                    icon={<TextAUnderline aria-hidden="true" />}
                    checked={spellcheck.on}
                    onClick={spellcheck.onToggle}
                  />
                )}
                {!isTemplate && (<>
                    <TogglePill label={t('notes:noteRow.readOnly')} icon={<PencilSimpleSlash aria-hidden="true" />} checked={note.locked === 1} pro={!isPro && note.locked !== 1} onClick={act.toggleLock} />
                    {!shared && <TogglePill label={t('noteOptionsMenu.protect')} icon={<Shield aria-hidden="true" />} checked={note.pinProtected === 1} pro={!isPro} onClick={act.toggleProtect} />}
                    {!shared && onLockProtected && (
                      <button type="button" onClick={() => { onClose(); onLockProtected(); }} className={`${SETTINGS_CARD} ${SETTINGS_CARD_REST} bg-track/55 shrink-0 !py-1.5 !px-2.5 text-small font-medium text-pn ${TOUCH_ROW}`}>
                        <span className="shrink-0 text-accent"><LockSimple aria-hidden="true" /></span>
                        <span>{t('notes:editor.lockNow')}</span>
                      </button>
                    )}
                </>)}
              </div>
            )
          )}
        </>
      )}
    </>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Sub-items
 * ──────────────────────────────────────────────────────────────── */

type NoteMenuEntry = {
  key: string;
  label: ReactNode;
  icon: ReactNode;
  value?: ReactNode;
  pro?: boolean;
  shortcut?: string;
  chevron?: boolean;
  disabled?: boolean;
  onClick: () => void;
};

type NoteMenuGroup = {
  key: string;
  label: string;
  items: NoteMenuEntry[];
};

function NoteMenuColumnGroup({ group }: { group: NoteMenuGroup }) {
  return (
    <div>
      <SectionEyebrow className="px-2 pb-1">{group.label}</SectionEyebrow>
      <div className="space-y-0.5">
        {group.items.map((item) => (
          <NoteMenuRow key={item.key} item={item} />
        ))}
      </div>
    </div>
  );
}

/** One row inside the desktop/tablet 2-column menu: compact for mouse, 44px on touch. */
function NoteMenuRow({ item }: { item: NoteMenuEntry }) {
  return (
    <button
      type="button"
      onClick={item.onClick}
      disabled={item.disabled}
      className={`w-full flex items-center gap-2.5 px-2 py-1.5 min-h-8 ${TOUCH_ROW} rounded-md text-start text-body text-pn hover:bg-track/70 focus-visible:bg-track/70 outline-none transition disabled:opacity-45 disabled:cursor-not-allowed`}
    >
      <span className="shrink-0 text-accent">{item.icon}</span>
      <span className="flex-1 min-w-0 truncate">{item.label}</span>
      {item.pro && (
        <span className="shrink-0 inline-flex items-center">
          <IconUpgrade size={13} />
        </span>
      )}
      {!item.pro && item.shortcut && !isTouchOnly() && (
        <span dir="ltr" className="shrink-0 inline-flex"> {/* rtl-ok: modifier-key sequence never reorders */}
          <Kbd>{item.shortcut}</Kbd>
        </span>
      )}
      {item.value !== undefined && (
        <span className="shrink min-w-0 max-w-[44%] text-small text-pn-muted truncate">
          {item.value}
        </span>
      )}
      {item.chevron && <CaretRight className="shrink-0 text-pn-muted" aria-hidden="true" />}
    </button>
  );
}

/** One framed 2-column tile inside the phone bottom sheet (matches ShareMenu's FormatTile). */
function NoteMenuTile({ item }: { item: NoteMenuEntry }) {
  return (
    <button
      type="button"
      onClick={item.onClick}
      disabled={item.disabled}
      className={`${SETTINGS_CARD} ${SETTINGS_CARD_REST} bg-track/55 min-h-11 !px-2 !py-2 !gap-1.5 last:odd:col-span-2 outline-none disabled:opacity-45 disabled:cursor-not-allowed`}
    >
      <span className="shrink-0 text-accent">{item.icon}</span>
      <span className="flex-1 min-w-0 leading-snug">
        <span className="flex items-center gap-1 min-w-0">
          <span className="text-small font-medium text-pn">{item.label}</span>
          {item.pro && (
            <span className="shrink-0 inline-flex items-center">
              <IconUpgrade size={12} />
            </span>
          )}
        </span>
        {item.value !== undefined && (
          <span className="block truncate text-meta text-pn-muted mt-0.5">{item.value}</span>
        )}
      </span>
      {item.chevron && <CaretRight className="shrink-0 text-pn-muted" aria-hidden="true" />}
    </button>
  );
}

/** Framed toggle pill for the desktop/tablet bottom toggle strip. */
function TogglePill({
  label,
  icon,
  checked,
  pro,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  checked: boolean;
  pro?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      onClick={onClick}
      className={`${SETTINGS_CARD} ${checked ? SETTINGS_CARD_ON : SETTINGS_CARD_REST} bg-track/55 flex-auto min-w-fit !justify-between !gap-2.5 !px-2.5 !py-1.5 ${TOUCH_ROW} outline-none`}
    >
      <span className="flex items-center gap-1.5 min-w-0">
        <span className="shrink-0 text-accent">{icon}</span>
        <span className="whitespace-nowrap text-small font-medium text-pn">{label}</span>
        {pro && (
          <span className="shrink-0 inline-flex items-center">
            <IconUpgrade size={12} />
          </span>
        )}
      </span>
      <ToggleTrack checked={checked} />
    </button>
  );
}

/** One cell in the quick-action strip: a framed tile with a 20px glyph over its label. */
function StripButton({
  label,
  icon,
  tone = 'accent',
  onClick,
  disabled,
  pressed,
  title,
}: {
  label: string;
  icon: React.ReactNode;
  tone?: Tone;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  /** Native tooltip, used to say why a disabled button is disabled. */
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-pressed={pressed}
      className={`${SETTINGS_CARD} ${pressed ? SETTINGS_CARD_ON : SETTINGS_CARD_REST} bg-track/55 flex-1 min-w-0 min-h-11 !flex-col !items-center !justify-center !gap-1 !px-1 !py-2 outline-none disabled:opacity-40 disabled:cursor-not-allowed`}
    >
      <span className={TONE_TEXT[tone]}>{icon}</span>
      <span className="w-full text-small leading-tight text-center break-words font-medium text-pn">
        {label}
      </span>
    </button>
  );
}

import { formatBytes } from './formatBytes';
import { computeNoteTotalSize, editedAtOf, entryDayOf, journalDateOf } from './notesViewUtils';
import { dayAtNoon } from './MonthGrid';
import type { JournalDays } from './notesViewUtils';
import { scheduleOf, type Schedule, type ScheduleEdit } from './schedule';
import { timeLabel } from './JournalCalendar';

/** A Date row's value: the day and month (the year only when it is not
 *  this year), and the time when the item has one, short enough for one
 *  line of the menu. */
function scheduleValue(s: Schedule | null, day: string): string {
  return s?.time ? `${day} · ${timeLabel(s.day, s.time)}` : day;
}
