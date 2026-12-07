import { BackRow } from './ui/BackRow';
import { ActionItem, Group, OptionsMenu, ToggleItem, ToggleTrack, TONE_TEXT, type Tone } from './OptionsMenu';
import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import { proUnlocked } from './demo';
import { noteActionGuards, type NoteActionGuardDeps } from './noteActionGuards';
import { formatInstant } from './intlFormat';
import { prepareBurnPayload } from './burnShare';
import { COLOR_MENU_WIDTH, ColorSwatchRow } from './ColorSwatch';
import { NOTE_NO_COLOR, type LookColor, type NoteOwnColor } from './itemStyles';
import { ArrowsOut, ClipboardText, PencilSimpleSlash, Shield, LockSimple, ClockCounterClockwise, PushPin, Export, Trash, Repeat, Copy, Folder, Fire, ArrowCounterClockwise, ArticleMedium, TextAa, TextAUnderline, TextT, Swap, ListChecks, Broom, SortAscending, Palette, Shapes, MapPin, Info, CaretRight, Calendar, Check, Translate, Flag, X, UserPlus, iconArchive } from './icons';
import type { NoteFontOverride } from './noteFont';
import { NoteFontPicker } from './FontNamePicker';
import { IconUpgrade } from './proMark';
import { Kbd, SectionEyebrow, SETTINGS_BTN, SETTINGS_BTN_DANGER, SETTINGS_CARD, SETTINGS_CARD_ON, SETTINGS_CARD_REST } from './ui';
import { isTouchOnly } from './touchOnly';
import { TOUCH_HIT_Y, TOUCH_ROW } from './touchTarget';
import { useIsSmallScreen } from './useIsMobile';
import { priorityOfTrackers, taskPriorityLabel, type TaskPriority } from './taskPrioritySyntax';
import { keyText } from './shortcutMatch';
import { typeGlyph } from './NoteRow';
import { PathGlyph, useNoteIconPaths } from './looks/LookGlyph';
import { CONVERT_TARGETS, isConvertSource, traitsOf, type ConvertTarget } from './noteTypes';

/**
 * Per-note options dropdown, anchored to the "..." button in the
 * editor top bar. It is the ONE surface that carries every per-note
 * action, at every width.
 *
 * Layout, top to bottom: a strip of the three most-used actions (pin,
 * burn, duplicate, plus share where the header hides its own copy), the
 * color row, the editor rows, the organising rows, the per-note state
 * rows, the details row, and trash as the last, red row on its own.
 * The rows carry a label and at most a short value; the longer
 * explanations live with each feature, not here, so the menu fits a
 * short phone screen.
 *
 * Color, Entry date, Convert to and Details open a second view inside the same popover, with a
 * Back row, rather than a second floating layer. Escape and the Android
 * back button step back from that view before they close the menu.
 *
 * The markdown switch has a second home under the word count, a small
 * grey link that is easy to miss, which is why it is repeated here. Both
 * surfaces flip the same per-note, session-only override; neither writes
 * the synced default in Settings > Editor.
 *
 * In the trash view the menu carries Restore and Delete forever and
 * nothing else - the same two actions, the same two colours and the
 * same glyphs as the right-click menu on a trashed row.
 *
 * The Pro rows stay tappable for a free user: the tap opens the
 * UpgradeModal instead of applying the change, so the features are
 * discoverable without the free UI feeling crippled.
 * Spec: docs/internal/design/ui-patterns.md (section 80)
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
  /** The space move, while spaces are on. Spec: docs/internal/specs/spaces.md */
  spaceMove?: SpaceMove;
  /** Anchor so clicks on the "..." button don't count as outside. */
  anchorRef: React.RefObject<HTMLElement | null>;

  // Actions
  onDuplicate: () => void;
  /** Save a copy of this note/task/journal/event as a reusable template. */
  onSaveAsTemplate?: () => void;
  /** Translate notes (a plugin); absent where the note cannot be translated. Spec: docs/internal/plans/plugins.md (section 6.5) */
  onTranslate?: () => void;
  /** "Save as contact" on a Vault identity; absent on every other type. */
  onSaveAsContact?: () => void;
  /** Toggle pin/star. */
  onToggleStar?: () => void;
  /** Move to trash. */
  onTrash?: () => void;
  /** Archive or unarchive. */
  onToggleArchive?: () => void;
  /** Lock this protected note now (#723). Passed only while this protected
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
  /** Attach a note or a task list to a day, or take it away (null).
   *  Spec: docs/internal/specs/note-date.md */
  onSetNoteDate?: (day: string | null) => void;
  /** The Schedule view's edits (end day, time, repeat, alerts) and the
   *  occurrence a repeating event was opened on.
   *  Spec: docs/internal/specs/calendar-pillar-spec.md (step 4) */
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
  /** Enter full-screen reading/presenting mode on desktop (GitHub #911). */
  onFullScreen?: () => void;
  /** The "Spell check" switch of this one note. Present only while the
   *  device switch is on, on an editable markdown body.
   *  Spec: docs/internal/specs/note-spell-check.md */
  spellcheck?: { on: boolean; onToggle: () => void };
  /** Per-note font override (`note.trackers.font`, GitHub #1099). */
  noteFont?: NoteFontOverride;
  /** Sets or clears this note's per-note font override. */
  onSetNoteFont?: (font: NoteFontOverride | null) => void;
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
  /** Pick a color, NOTE_NO_COLOR for none, or null to take the tag's or
   *  folder's again. Free: one note at a time; coloring a whole tag or
   *  folder is the Pro part. */
  onSetColor?: (color: NoteOwnColor | null) => void;
  /** Opens Settings at the "Folder and tag colors" row, from the color
   *  view's hint. */
  onOpenColorSettings?: () => void;
  /** Opens the icon picker on this note. Pro: the caller sends a free
   *  account to the upgrade window. Absent where a note has no color. */
  onPickIcon?: () => void;
  /** Opens the place popover in the tag row. Passed only where the note can
   *  take a place and has none yet. Spec: docs/internal/specs/note-location.md (section 4) */
  onAddLocation?: () => void;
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

export type NoteOptionsView = 'main' | 'color' | 'font' | 'details' | 'schedule' | 'convert' | 'priority';

// The Schedule view loads with the menu, outside the boot chunk.
const loadScheduleView = () => import('./ScheduleView');
const ScheduleViewLazy = lazy(loadScheduleView);

export function NoteOptionsMenu({
  note,
  isPro,
  onClose,
  anchorRef,
  onDuplicate,
  onSaveAsTemplate,
  onTranslate,
  onSaveAsContact,
  onSetLocked,
  onSetPinProtected,
  onOpenUpgrade,
  onRequestRemoveProtection,
  onOpenHistory,
  localHistory,
  onToggleStar,
  onToggleArchive,
  onLockProtected,
  onTrash,
  onShare,
  onBurn,
  onSetPin,
  onConvertType,
  initialView = 'main',
  onSetJournalDate,
  journalDays,
  onSetNoteDate,
  schedule,
  onMoveToFolder,
  spaceMove,
  editorMode,
  onToggleEditorMode,
  onFullScreen,
  spellcheck,
  noteFont,
  onSetNoteFont,
  onFindReplace,
  onUncheckAllTasks,
  onDeleteCheckedTasks,
  onSortTasksByStatus,
  onSetPriority,
  color,
  onSetColor,
  onOpenColorSettings,
  onPickIcon,
  onAddLocation,
  isTrash,
  onRestore,
  onDeleteForever,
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

  const bytes = computeNoteTotalSize(note);
  // A media-only note has nothing left to send once images and files are
  // stripped, so the burn action refuses it. Dim the button rather than
  // let it fail on click. Spec: burnShare.ts (prepareBurnPayload).
  const burnable = prepareBurnPayload(note) !== null;

  const shownColor = color ? (color.own ?? color.inherited?.color ?? NOTE_NO_COLOR) : NOTE_NO_COLOR;
  const iconPaths = useNoteIconPaths(note.id);
  const colorName = shownColor === NOTE_NO_COLOR ? t('noteOptionsMenu.colorNone') : tEditor(`color.names.${shownColor}`);

  const designItems: NoteMenuEntry[] = [];
  if (color && onSetColor) {
    designItems.push({
      key: 'color',
      label: t('noteOptionsMenu.color'),
      icon: <Palette aria-hidden="true" />,
      value: (
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <span
            aria-hidden
            className="shrink-0 w-3.5 h-3.5 rounded-full border border-divider"
            style={shownColor === NOTE_NO_COLOR ? undefined : { background: `var(--pn-label-${shownColor}-ink)` }}
          />
          <span className="truncate">{colorName}</span>
        </span>
      ),
      chevron: true,
      onClick: () => setView('color'),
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
  if (color && onSetColor && onPickIcon) {
    designItems.push({
      key: 'icon',
      label: t('noteOptionsMenu.icon'),
      icon: <Shapes aria-hidden="true" />,
      pro: !isPro,
      value: iconPaths ? <PathGlyph paths={iconPaths} size={15} className="text-pn-soft" /> : undefined,
      onClick: () => { onClose(); onPickIcon(); },
    });
  }
  if (onAddLocation) {
    designItems.push({
      key: 'location',
      label: t('notes:location.add'),
      icon: <MapPin aria-hidden="true" />,
      onClick: () => { onClose(); onAddLocation(); },
    });
  }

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
      label: t('noteOptionsMenu.schedule'),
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
  toolsItems.push({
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
  const hasTwoCols = leftGroups.length > 0 && rightGroups.length > 0;
  const allGroups = [...leftGroups, ...rightGroups];

  const mainFooter = !isTrash && view === 'main' ? (
    <div className="px-3 py-2.5 bg-surface-1/60 flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={() => setView('details')}
        className={`${SETTINGS_BTN} flex-1 min-w-[9rem] !justify-between bg-surface-2 !px-2.5 text-pn-soft`}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          <Info className="shrink-0 text-pn-muted" aria-hidden="true" />
          <span className="truncate">{t('noteOptionsMenu.details')}</span>
          <span className="hidden sm:inline text-small text-pn-muted shrink-0">· {formatBytes(bytes)}</span>
        </span>
        <CaretRight className="shrink-0 text-pn-muted" aria-hidden="true" />
      </button>
      {!isTemplate && onToggleArchive && (
        <button
          type="button"
          onClick={() => { onToggleArchive(); onClose(); }}
          className={`${SETTINGS_BTN} shrink-0 bg-surface-2 !px-2.5`}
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
          className={`${SETTINGS_BTN_DANGER} shrink-0 !px-2.5`}
        >
          <Trash className="shrink-0" aria-hidden="true" />
          <span>{t('common:actions.delete')}</span>
        </button>
      )}
    </div>
  ) : undefined;

  return (
    <OptionsMenu
      anchorRef={anchorRef}
      label={t('noteOptionsMenu.noteOptions')}
      view={view}
      onClose={onClose}
      onEscape={() => (view === 'main' ? onClose() : setView('main'))}
      className={
        view === 'convert'
          ? CONVERT_WIDTH
          : view === 'color'
            ? COLOR_MENU_WIDTH
            : !isTrash && view === 'main' && hasTwoCols
              ? 'w-[34rem]'
              : 'w-80'
      }
      footer={mainFooter}
    >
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
      ) : view === 'color' && color && onSetColor ? (
        <>
          <BackRow title={t('noteOptionsMenu.color')} onBack={() => setView('main')} />
          <NoteColorPanel
            color={color}
            onSetColor={onSetColor}
            {...(onOpenColorSettings ? { onOpenSettings: () => { onClose(); onOpenColorSettings(); } } : {})}
          />
        </>
      ) : view === 'font' && onSetNoteFont ? (
        <>
          <BackRow title={tEditor('toolbar.font')} onBack={() => setView('main')} />
          <div className="px-3 py-2.5">
            <NoteFontPicker noteFont={noteFont} onSetNoteFont={onSetNoteFont} />
          </div>
        </>
      ) : view === 'schedule' && (onSetJournalDate || onSetNoteDate) && schedule ? (
        <Suspense fallback={null}>
          <ScheduleViewLazy
            ui={{ BackRow, Group, ActionItem, ToggleItem }}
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
      ) : view === 'details' ? (
        <>
          <BackRow title={t('noteOptionsMenu.details')} onBack={() => setView('main')} />
          <div className="px-4 py-3 text-compact text-pn-muted space-y-1 leading-relaxed">
            <div>{t('noteOptionsMenu.lastModified', { date: formatInstant(editedAtOf(note), 'dateTime') })}</div>
            <div>{t('noteOptionsMenu.created', { date: formatInstant(note.createdAt, 'dateTime') })}</div>
            <div>
              {t('noteOptionsMenu.size', { size: formatBytes(bytes) })}
              {note.tags.length > 0 && <> · {t('noteOptionsMenu.tagCount', { count: note.tags.length })}</>}
            </div>
            <div className="text-small text-pn-muted">{t('noteOptionsMenu.sizeHint')}</div>
          </div>
        </>
      ) : (
        <>
          {/* The most-used actions as framed tiles at the top. Share joins
              them only where the header hides its own copy (zen, a compact
              header), because two copies at one width would read as one
              control drawn twice. */}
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
            <StripButton
              label={t('shell:contextMenu.duplicate')}
              icon={<Copy size={20} aria-hidden="true" />}
              onClick={() => { onDuplicate(); onClose(); }}
            />
            {onShare && (
              <StripButton
                label={t('noteOptionsMenu.share')}
                icon={<Export size={20} aria-hidden="true" />}
                onClick={() => { onShare(); onClose(); }}
              />
            )}
          </div>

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
          ) : (
            <div className={hasTwoCols ? 'grid grid-cols-2 divide-x divide-divider rtl:divide-x-reverse' : ''}>
              {leftGroups.length > 0 && (
                <div className="p-2 space-y-2.5 min-w-0">
                  {leftGroups.map((group) => (
                    <NoteMenuColumnGroup key={group.key} group={group} />
                  ))}
                </div>
              )}
              {rightGroups.length > 0 && (
                <div className="p-2 space-y-2.5 min-w-0">
                  {rightGroups.map((group) => (
                    <NoteMenuColumnGroup key={group.key} group={group} />
                  ))}
                </div>
              )}
            </div>
          )}

          {(showSpellRow || !isTemplate) && (
            isPhone ? (
              <Group>
                {showSpellRow && (
                  <ToggleItem
                    label={t('noteOptionsMenu.spellCheck')}
                    icon={<TextAUnderline aria-hidden="true" />}
                    checked={spellcheck.on}
                    onClick={spellcheck.onToggle}
                  />
                )}
                {!isTemplate && (
                  <>
                    <ToggleItem
                      label={t('notes:noteRow.readOnly')}
                      icon={<PencilSimpleSlash aria-hidden="true" />}
                      checked={note.locked === 1}
                      pro={!isPro}
                      onClick={act.toggleLock}
                    />
                    <ToggleItem
                      label={t('noteOptionsMenu.protect')}
                      icon={<Shield aria-hidden="true" />}
                      checked={note.pinProtected === 1}
                      pro={!isPro}
                      onClick={act.toggleProtect}
                    />
                    {onLockProtected && (
                      <ActionItem
                        label={t('notes:editor.lockNow')}
                        icon={<LockSimple aria-hidden="true" />}
                        onClick={() => { onClose(); onLockProtected(); }}
                      />
                    )}
                  </>
                )}
              </Group>
            ) : (
              <div className="px-3 py-2 flex flex-wrap items-center gap-1.5 bg-surface-1/40">
                {showSpellRow && (
                  <TogglePill
                    label={t('noteOptionsMenu.spellCheck')}
                    icon={<TextAUnderline aria-hidden="true" />}
                    checked={spellcheck.on}
                    onClick={spellcheck.onToggle}
                  />
                )}
                {!isTemplate && (
                  <>
                    <TogglePill
                      label={t('notes:noteRow.readOnly')}
                      icon={<PencilSimpleSlash aria-hidden="true" />}
                      checked={note.locked === 1}
                      pro={!isPro}
                      onClick={act.toggleLock}
                    />
                    <TogglePill
                      label={t('noteOptionsMenu.protect')}
                      icon={<Shield aria-hidden="true" />}
                      checked={note.pinProtected === 1}
                      pro={!isPro}
                      onClick={act.toggleProtect}
                    />
                    {onLockProtected && (
                      <button
                        type="button"
                        onClick={() => { onClose(); onLockProtected(); }}
                        className={`${SETTINGS_CARD} ${SETTINGS_CARD_REST} bg-track/55 shrink-0 !py-1.5 !px-2.5 text-small font-medium text-pn ${TOUCH_ROW}`}
                      >
                        <span className="shrink-0 text-accent"><LockSimple aria-hidden="true" /></span>
                        <span>{t('notes:editor.lockNow')}</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            )
          )}
        </>
      )}
    </OptionsMenu>
  );
}

/* ────────────────────────────────────────────────────────────────
 * Sub-items
 * ──────────────────────────────────────────────────────────────── */

/**
 * The note's color, one tap per swatch. A color the note takes from its
 * tag or folder wears a dashed ring and names its source; a pick of its
 * own wears the solid ring, and "Use default" hands the note back to its
 * tag or folder. The menu stays open, so a pick can be seen on the note
 * before it closes. Free, unlike the folder and tag looks.
 * Spec: docs/internal/specs/folder-tag-icons.md (section 4.9)
 */
function NoteColorPanel({
  color,
  onSetColor,
  onOpenSettings,
}: {
  color: NoteColorInfo;
  onSetColor: (color: NoteOwnColor | null) => void;
  onOpenSettings?: () => void;
}) {
  const { t } = useTranslation('shell');
  const { t: tEditor } = useTranslation('editor');
  const { own, inherited } = color;
  return (
    <div className="px-4 py-3">
      <ColorSwatchRow
        selected={own === NOTE_NO_COLOR || (own === null && !inherited) ? 'none' : own}
        inherited={own === null ? inherited?.color ?? null : null}
        noneLabel={t('noteOptionsMenu.colorNone')}
        colorLabel={(c) => tEditor(`color.names.${c}`)}
        onPick={(c) => onSetColor(c ?? NOTE_NO_COLOR)}
      />
      {own === null && inherited && (
        <p className="mt-2 text-small text-pn-muted truncate" dir="auto">
          {inherited.kind === 'folder'
            ? t('noteOptionsMenu.colorFromFolder', { name: inherited.name })
            : t('noteOptionsMenu.colorFromTag', { name: inherited.name })}
        </p>
      )}
      {own !== null && (
        <button
          type="button"
          onClick={() => onSetColor(null)}
          className={`mt-2 -ms-2 text-compact font-medium px-2 py-1 ${TOUCH_HIT_Y} rounded-md text-accent hover:bg-accent/10 focus-visible:bg-accent/10 outline-none transition`}
        >
          {t('noteOptionsMenu.colorUseDefault')}
        </button>
      )}
      {/* An own color is a background at every "Folder and tag colors"
          choice, so the setting that quiets folder and tag colors never
          reaches it; the hint says so and links to the setting. */}
      <p className="mt-2 text-small text-pn-muted">
        <Trans
          i18nKey="shell:noteOptionsMenu.colorOwnHint"
          components={{
            setting: onOpenSettings ? (
              <button type="button" onClick={onOpenSettings} className="text-accent underline underline-offset-2 hover:no-underline" />
            ) : (
              <span />
            ),
          }}
        />
      </p>
    </div>
  );
}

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
      {item.shortcut && !isTouchOnly() && (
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
      className={`${SETTINGS_CARD} ${SETTINGS_CARD_REST} bg-track/55 min-h-11 !px-2.5 !py-2 !gap-2 last:odd:col-span-2 outline-none disabled:opacity-45 disabled:cursor-not-allowed`}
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
      className={`${SETTINGS_CARD} ${pressed ? SETTINGS_CARD_ON : SETTINGS_CARD_REST} bg-track/55 flex-1 min-w-0 min-h-11 !flex-col !items-center !justify-center !gap-1 !px-1.5 !py-2 outline-none disabled:opacity-40 disabled:cursor-not-allowed`}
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
