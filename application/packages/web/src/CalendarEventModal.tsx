import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  ArrowsOutSimple,
  BellSimple,
  CalendarBlank,
  CaretRight,
  Check,
  Folder,
  Palette,
  Repeat as RepeatGlyph,
  Sun,
  Trash,
} from './icons';
import {
  BackRow,
  Button,
  COLOR_MENU_WIDTH,
  ColorSwatchRow,
  FIELD_CLASS,
  Modal,
  ModalFooter,
  Popover,
  ProMark,
  Switch,
  TextField,
} from './ui';
import { MonthGrid } from './MonthGrid';
import { TimeInput } from './TimeInput';
import { AlertsView, CustomRepeat, type MenuUi } from './ScheduleView';
import { typeGlyph } from './NoteRow';
import { renderMarkdownSafe } from './markdownRender';
import { formatDay } from './intlFormat';
import { isImeComposing } from './imeComposing';
import { entryDayOf, journalDateOf, type DayIndex } from './notesViewUtils';
import {
  dayNumber,
  defaultEventTimes,
  scheduleOf,
  shiftDay,
  type Alert,
  type Repeat,
  type Schedule,
  type ScheduleEdit,
} from './schedule';
import {
  alertsSummary,
  describeRepeat,
  formatDuration,
  repeatPresets,
  sameRule,
} from './scheduleText';
import { newEventAlerts } from './newItem';
import type { LookColor } from './itemStyles';
import type { LocalNote } from './db';

/**
 * Compact Google/Apple-style Calendar Event dialog: creates a new Event or
 * opens an existing Event directly in edit mode right over the calendar grid
 * (no extra read-only screen). Reuses `AlertsView` and `CustomRepeat` directly
 * from `ScheduleView.tsx` so Repeat and Alerts stay in 100% parity with
 * `Date & reminders` (presets, Custom repeat with monthly options and end
 * rules, multi-alerts up to 5, custom alert time, specific-date reminders),
 * plus Event Color and Folder. Loaded on demand so the boot chunk does not
 * carry it.
 * Spec: docs/internal/specs/calendar-pillar-spec.md
 */

type CalendarFolderChoice = { id: string; name: string };

export type CalendarCreateDraft = {
  title: string;
  body: string;
  day: string;
  end?: string;
  time?: string;
  timeEnd?: string;
  repeat?: Repeat;
  alerts: Alert[];
  folderId: string | null;
  color: LookColor | null;
};

export type CalendarModalState =
  | { mode: 'create'; day: string; time?: string; timeEnd?: string }
  | { mode: 'edit'; id: string; occurrence?: string };

type DraftSchedule = {
  day: string;
  end: string | null;
  allDay: boolean;
  time: string | undefined;
  timeEnd: string | undefined;
  repeat: Repeat | null;
  alerts: Alert[];
};

/** Compute the minimal ScheduleEdit between an item's current schedule on
 *  `anchorDay` and the edited draft values. Returns null when unchanged. */
export function buildCalendarScheduleEdit(
  before: Schedule | null,
  anchorDay: string,
  after: DraftSchedule,
): ScheduleEdit | null {
  const edit: ScheduleEdit = {};
  let changed = false;

  const shiftDays = dayNumber(after.day) - dayNumber(anchorDay);
  if (shiftDays !== 0) {
    edit.shiftDays = shiftDays;
    changed = true;
  }

  const prevLen = before?.end ? dayNumber(before.end) - dayNumber(before.day) : 0;
  const shiftedPrevEnd = prevLen > 0 ? shiftDay(after.day, prevLen) : null;
  const nextEnd = after.end && after.end > after.day ? after.end : null;
  if (nextEnd !== shiftedPrevEnd) {
    edit.end = nextEnd;
    changed = true;
  }

  const prevAllDay = !before?.time;
  if (after.allDay !== prevAllDay) {
    if (after.allDay) {
      edit.time = null;
      edit.timeEnd = null;
    } else if (after.time) {
      edit.time = after.time;
      edit.timeEnd = after.timeEnd ?? null;
    }
    changed = true;
  } else if (!after.allDay) {
    if (after.time !== before?.time) {
      edit.time = after.time ?? null;
      changed = true;
    }
    if ((after.timeEnd ?? null) !== (before?.timeEnd ?? null)) {
      edit.timeEnd = after.timeEnd ?? null;
      changed = true;
    }
  }

  const prevRepeat = before?.repeat ?? null;
  const repeatChanged =
    !sameRule(prevRepeat, after.repeat) ||
    (prevRepeat?.until ?? null) !== (after.repeat?.until ?? null) ||
    (prevRepeat?.count ?? null) !== (after.repeat?.count ?? null);
  if (repeatChanged) {
    edit.repeat = after.repeat
      ? {
          ...after.repeat,
          ...(prevRepeat?.skip?.length ? { skip: prevRepeat.skip } : {}),
        }
      : null;
    changed = true;
  }

  const prevAlerts = before?.alerts ?? [];
  if (JSON.stringify(prevAlerts) !== JSON.stringify(after.alerts)) {
    edit.alerts = after.alerts.length ? after.alerts : null;
    changed = true;
  }

  return changed ? edit : null;
}

/** True when a note body is short plain text safe to edit in the compact
 *  textarea without losing rich markdown blocks (images, tables, code, tasks). */
export function isPlainEditableBody(body: string): boolean {
  if (body.length > 2000) return false;
  if (!body.trim()) return true;
  return !/!\[|```|^\s*[-*]\s+\[[ xX]\]|^\s*\|.+\|\s*$|</m.test(body);
}

/** MenuUi adapter so `AlertsView` and `CustomRepeat` from `ScheduleView.tsx`
 *  render natively inside our Event modal's nested popovers with zero code duplication. */
const POPOVER_MENU_UI: MenuUi = {
  BackRow: ({ title, onBack }) => (
    <div className="border-b border-divider">
      <BackRow title={title} onBack={onBack} />
    </div>
  ),
  Group: ({ children }) => <div className="py-1 border-b border-divider last:border-b-0">{children}</div>,
  ActionItem: ({ label, icon, onClick, disabled, value, chevron, tone }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-compact text-start transition disabled:opacity-45 disabled:cursor-not-allowed hover:bg-pn/5 ${
        tone === 'danger' ? 'text-danger' : tone === 'accent' ? 'text-accent' : tone === 'muted' ? 'text-pn-muted' : 'text-pn'
      }`}
    >
      <span className="shrink-0 inline-flex items-center justify-center w-4 text-accent">{icon}</span>
      <span className="flex-1 min-w-0 truncate">{label}</span>
      {value && <span className="shrink-0 text-small text-pn-muted">{value}</span>}
      {chevron && <CaretRight aria-hidden="true" className="shrink-0 text-pn-muted" />}
    </button>
  ),
  ToggleItem: ({ label, icon, checked, onClick }) => (
    <Switch
      icon={<span className="shrink-0 inline-flex items-center justify-center w-4 text-accent">{icon}</span>}
      label={<span className="truncate">{label}</span>}
      checked={checked}
      onChange={() => onClick()}
      className="w-full px-3 py-1.5 gap-2.5 text-compact text-pn hover:bg-pn/5 transition"
      labelClassName="flex items-center gap-2.5 min-w-0 flex-1 text-compact text-pn"
    />
  ),
};

const GROUP_CARD = 'rounded-lg border border-divider bg-surface-1/50 divide-y divide-divider overflow-hidden';
const DETAIL_ROW = 'w-full flex items-center gap-2.5 px-3 py-2 text-compact text-start hover:bg-pn/5 transition';
const DATE_BOX = 'h-8 px-2.5 rounded-md border border-divider bg-track text-compact whitespace-nowrap transition hover:border-accent/60';
// No `pe-6` here: `TimeInput` adds `pe-6` only for the desktop caret and uses
// a native `<input type="time">` with no caret on phones.
const TIME_BOX =
  'w-[6.75rem] h-8 rounded-md border border-divider bg-track ps-2.5 pe-2 text-compact font-medium text-pn tabular-nums focus:border-accent outline-none';

type Props = {
  state: CalendarModalState;
  /** The existing event when `state.mode === 'edit'`. */
  item?: LocalNote | null;
  /** Event's own look color (when set) for edited event. */
  initialColor?: LookColor | null;
  /** Available folders for filing when folders are unlocked. */
  folders?: readonly CalendarFolderChoice[];
  foldersUnlocked?: boolean;
  /** Calendar index for dots on the inline MonthGrid date pickers. */
  calendarDays: DayIndex;
  calendarDefaults: { timed: Alert[]; allDay: Alert[] };
  isPro: boolean;
  alertsUnlocked: boolean;
  onUpgrade: () => void;
  onClose: () => void;
  /** Create a new event. `openEditor` switches to the full editor. */
  onCreate: (draft: CalendarCreateDraft, opts: { openEditor: boolean }) => Promise<void> | void;
  /** Update title, plain body, and/or folder of an existing event in place. */
  onSaveContent: (
    id: string,
    patch: { title?: string; body?: string; folderId?: string | null },
  ) => Promise<void> | void;
  /** Update the event's own calendar color. */
  onSetColor?: (id: string, color: LookColor | null) => void;
  /** Apply a schedule edit through the calendar's series-aware handler. */
  onEditSchedule: (id: string, occurrence: string | undefined, edit: ScheduleEdit) => void;
  /** Delete an event (series-aware for repeating events). */
  onDeleteEvent: (item: LocalNote, occurrence: string | undefined) => void;
  /** Open the existing event in the full editor pane. */
  onOpenFull: (id: string, occurrence?: string) => void;
};

export default function CalendarEventModal({
  state,
  item,
  initialColor = null,
  folders = [],
  foldersUnlocked = false,
  calendarDays,
  calendarDefaults,
  isPro,
  alertsUnlocked,
  onUpgrade,
  onClose,
  onCreate,
  onSaveContent,
  onSetColor,
  onEditSchedule,
  onDeleteEvent,
  onOpenFull,
}: Props) {
  if (state.mode === 'create') {
    return (
      <EventForm
        key={`create|${state.day}|${state.time ?? ''}|${state.timeEnd ?? ''}`}
        mode="create"
        initialDay={state.day}
        initialTime={state.time}
        initialTimeEnd={state.timeEnd}
        initialColor={null}
        folders={folders}
        foldersUnlocked={foldersUnlocked}
        calendarDays={calendarDays}
        calendarDefaults={calendarDefaults}
        isPro={isPro}
        alertsUnlocked={alertsUnlocked}
        onUpgrade={onUpgrade}
        onClose={onClose}
        onCreate={onCreate}
        onSaveContent={onSaveContent}
        onSetColor={onSetColor}
        onEditSchedule={onEditSchedule}
        onDeleteEvent={onDeleteEvent}
        onOpenFull={onOpenFull}
      />
    );
  }
  if (!item) return null;
  return (
    <EventForm
      key={`edit|${item.id}|${state.occurrence ?? ''}`}
      mode="edit"
      item={item}
      occurrence={state.occurrence}
      initialColor={initialColor}
      folders={folders}
      foldersUnlocked={foldersUnlocked}
      calendarDays={calendarDays}
      calendarDefaults={calendarDefaults}
      isPro={isPro}
      alertsUnlocked={alertsUnlocked}
      onUpgrade={onUpgrade}
      onClose={onClose}
      onCreate={onCreate}
      onSaveContent={onSaveContent}
      onSetColor={onSetColor}
      onEditSchedule={onEditSchedule}
      onDeleteEvent={onDeleteEvent}
      onOpenFull={onOpenFull}
    />
  );
}

function EventForm({
  mode,
  item,
  occurrence,
  initialDay,
  initialTime,
  initialTimeEnd,
  initialColor,
  folders,
  foldersUnlocked,
  calendarDays,
  calendarDefaults,
  isPro,
  alertsUnlocked,
  onUpgrade,
  onClose,
  onCreate,
  onSaveContent,
  onSetColor,
  onEditSchedule,
  onDeleteEvent,
  onOpenFull,
}: {
  mode: 'create' | 'edit';
  item?: LocalNote;
  occurrence?: string;
  initialDay?: string;
  initialTime?: string;
  initialTimeEnd?: string;
  initialColor: LookColor | null;
  folders: readonly CalendarFolderChoice[];
  foldersUnlocked: boolean;
  calendarDays: DayIndex;
  calendarDefaults: { timed: Alert[]; allDay: Alert[] };
  isPro: boolean;
  alertsUnlocked: boolean;
  onUpgrade: () => void;
  onClose: () => void;
  onCreate: Props['onCreate'];
  onSaveContent: Props['onSaveContent'];
  onSetColor?: Props['onSetColor'];
  onEditSchedule: Props['onEditSchedule'];
  onDeleteEvent: Props['onDeleteEvent'];
  onOpenFull: Props['onOpenFull'];
}) {
  const { t } = useTranslation(['shell', 'notes', 'editor', 'common']);
  const sched = useMemo(
    () =>
      item
        ? scheduleOf(item.trackers as Record<string, unknown> | undefined, item.type, journalDateOf(item))
        : null,
    [item],
  );
  const anchorDay = item
    ? sched
      ? occurrence && sched.repeat
        ? occurrence
        : sched.day
      : entryDayOf(item)
    : initialDay!;
  const spanLen = sched?.end ? dayNumber(sched.end) - dayNumber(sched.day) : 0;
  const anchorEnd = spanLen > 0 ? shiftDay(anchorDay, spanLen) : null;
  const fallback = useMemo(() => defaultEventTimes(), []);

  const [title, setTitle] = useState(item?.title ?? '');
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [body, setBody] = useState(item?.body ?? '');
  const [day, setDay] = useState(anchorDay);
  const [end, setEnd] = useState<string | null>(anchorEnd);
  const [allDay, setAllDay] = useState(mode === 'edit' ? !sched?.time : false);
  const [time, setTime] = useState<string | undefined>(
    mode === 'edit' ? sched?.time : initialTime ?? fallback.time,
  );
  const [timeEnd, setTimeEnd] = useState<string | undefined>(
    mode === 'edit' ? sched?.timeEnd : initialTime ? initialTimeEnd : fallback.timeEnd,
  );
  const [repeat, setRepeat] = useState<Repeat | null>(sched?.repeat ?? null);
  const [alerts, setAlerts] = useState<Alert[]>(() =>
    mode === 'edit' ? sched?.alerts ?? [] : newEventAlerts(isPro, calendarDefaults, true),
  );
  const [alertsTouched, setAlertsTouched] = useState(mode === 'edit');
  // Remember each mode's alerts so toggling All day ON then OFF never wipes a saved reminder.
  const stashedAlertsRef = useRef<{ timed?: Alert[]; allDay?: Alert[] }>({});
  const [color, setColor] = useState<LookColor | null>(initialColor);
  const [folderId, setFolderId] = useState<string | null>(item?.folderId ?? null);
  const [saving, setSaving] = useState(false);

  const [picker, setPicker] = useState<'day' | 'end' | 'repeat' | 'alerts' | 'color' | 'folder' | null>(null);
  const [repeatCustom, setRepeatCustom] = useState(false);
  const dayBtnRef = useRef<HTMLButtonElement>(null);
  const endBtnRef = useRef<HTMLButtonElement>(null);
  const repeatBtnRef = useRef<HTMLButtonElement>(null);
  const alertsBtnRef = useRef<HTMLButtonElement>(null);
  const colorBtnRef = useRef<HTMLButtonElement>(null);
  const folderBtnRef = useRef<HTMLButtonElement>(null);

  const plainBody = useMemo(() => (item ? isPlainEditableBody(item.body) : true), [item]);
  useLayoutEffect(() => {
    const el = bodyTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(72, el.scrollHeight)}px`;
  }, [body, plainBody]);
  const richPreviewHtml = useMemo(
    () => (item && !plainBody && item.body.trim() ? renderMarkdownSafe(item.body) : ''),
    [item, plainBody],
  );
  const glyph = typeGlyph('event');
  const EventIcon = glyph.Icon;
  const showPro = !isPro;
  const length = !allDay ? formatDuration(time, timeEnd) : '';
  const presets = useMemo(() => repeatPresets(day), [day]);
  const chosenFolder = folderId ? folders.find((f) => f.id === folderId) : null;
  const showFolderPicker = Boolean(foldersUnlocked && folders.length > 0);

  function handleAllDayChange(nextAllDay: boolean) {
    if (nextAllDay === allDay) return;
    if (allDay) stashedAlertsRef.current.allDay = alerts;
    else stashedAlertsRef.current.timed = alerts;
    setAllDay(nextAllDay);
    if (!nextAllDay && !time) {
      const def = defaultEventTimes();
      setTime(def.time);
      setTimeEnd(def.timeEnd);
    }
    const restored = nextAllDay ? stashedAlertsRef.current.allDay : stashedAlertsRef.current.timed;
    if (restored !== undefined) {
      setAlerts(restored);
      return;
    }
    if (!alertsTouched) {
      setAlerts(newEventAlerts(isPro, calendarDefaults, !nextAllDay));
      return;
    }
    if (alerts.length > 0) {
      if (nextAllDay) {
        const defaultAt = calendarDefaults.allDay.find((a): a is { days: number; at: string } => 'days' in a)?.at ?? '09:00';
        const seen = new Set<string>();
        const converted: Alert[] = [];
        for (const a of alerts) {
          const next: Alert = 'before' in a
            ? { days: Math.max(0, Math.round(a.before / 1440)), at: defaultAt }
            : a;
          const k = JSON.stringify(next);
          if (!seen.has(k)) { seen.add(k); converted.push(next); }
        }
        setAlerts(converted);
      } else {
        // Keep specific-date alerts ('on') and timed alerts ('before'); convert all-day ('days') to minutes before.
        const seen = new Set<string>();
        const converted: Alert[] = [];
        for (const a of alerts) {
          const next: Alert = 'days' in a ? { before: a.days * 1440 } : a;
          const k = JSON.stringify(next);
          if (!seen.has(k)) { seen.add(k); converted.push(next); }
        }
        setAlerts(converted);
      }
    }
  }

  async function save(openEditor: boolean) {
    if (saving) return;
    setSaving(true);
    try {
      if (mode === 'create') {
        await onCreate(
          {
            title: title.trim(),
            body,
            day,
            ...(end && end > day ? { end } : {}),
            ...(!allDay && time ? { time, ...(timeEnd ? { timeEnd } : {}) } : {}),
            ...(repeat ? { repeat } : {}),
            alerts: alertsUnlocked ? alerts : [],
            folderId,
            color,
          },
          { openEditor },
        );
        onClose();
        return;
      }

      if (!item) return;
      const nextTitle = title.trim();
      const titleChanged = nextTitle !== item.title;
      const bodyChanged = plainBody && body !== item.body;
      const folderChanged = folderId !== (item.folderId ?? null);
      if (titleChanged || bodyChanged || folderChanged) {
        await onSaveContent(item.id, {
          ...(titleChanged ? { title: nextTitle } : {}),
          ...(bodyChanged ? { body } : {}),
          ...(folderChanged ? { folderId } : {}),
        });
      }
      if (onSetColor && color !== initialColor) {
        onSetColor(item.id, color);
      }
      const schedEdit = buildCalendarScheduleEdit(sched, anchorDay, {
        day,
        end,
        allDay,
        time: allDay ? undefined : time,
        timeEnd: allDay ? undefined : timeEnd,
        repeat,
        alerts: alertsUnlocked ? alerts : sched?.alerts ?? [],
      });
      onClose();
      if (openEditor) {
        if (schedEdit && !sched?.repeat) onEditSchedule(item.id, occurrence, schedEdit);
        onOpenFull(item.id, occurrence);
      } else if (schedEdit) {
        onEditSchedule(item.id, occurrence, schedEdit);
      }
    } finally {
      setSaving(false);
    }
  }

  const heading = mode === 'create' ? t('notes:header.newEvent') : t('calendar.editEvent');

  return (
    <Modal
      onClose={onClose}
      title={heading}
      header="bar"
      icon={
        <EventIcon
          className={color ? undefined : glyph.color}
          style={color ? { color: `var(--pn-label-${color}-ink)` } : undefined}
        />
      }
      className="max-w-md max-h-full flex flex-col overflow-hidden"
    >
      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3">
      <TextField
        autoFocus={mode === 'create'}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !isImeComposing(e)) {
            e.preventDefault();
            void save(false);
          }
        }}
        placeholder={t('calendar.titlePlaceholder')}
        aria-label={t('calendar.titlePlaceholder')}
      />

      {/* Group 1: When (All day, Starts, Ends) - structured rows matching Date & reminders */}
      <div className={GROUP_CARD}>
        <Switch
          label={t('calendar.allDay')}
          icon={<Sun className="text-accent" />}
          checked={allDay}
          onChange={handleAllDayChange}
          className="px-3 py-2"
          labelClassName="flex items-center gap-2.5 text-compact text-pn"
        />

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-3 py-2">
          <span className="flex items-center gap-2.5 text-compact text-pn shrink-0">
            <CalendarBlank aria-hidden="true" className="shrink-0 text-accent" />
            <span>{t('noteOptionsMenu.starts')}</span>
          </span>
          <div className="ms-auto flex items-center gap-1.5">
            <button
              ref={dayBtnRef}
              type="button"
              onClick={() => setPicker((p) => (p === 'day' ? null : 'day'))}
              aria-expanded={picker === 'day'}
              className={`${DATE_BOX} font-medium text-pn`}
            >
              {formatDay(day, 'weekdayDate')}
            </button>
            {!allDay && (
              <TimeInput
                day={day}
                value={time}
                label={t('noteOptionsMenu.starts')}
                onCommit={(next) => {
                  if (!next) handleAllDayChange(true);
                  else setTime(next);
                }}
                className={TIME_BOX}
                clearable
              />
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-3 py-2">
          <span className="flex items-center gap-2.5 text-compact text-pn shrink-0">
            <ArrowRight aria-hidden="true" className="shrink-0 text-accent" />
            <span>{t('noteOptionsMenu.ends')}</span>
            {length && (
              <span className="hidden sm:inline text-meta text-pn-muted tabular-nums whitespace-nowrap">
                · {length}
              </span>
            )}
          </span>
          <div className="ms-auto flex items-center gap-1.5">
            <button
              ref={endBtnRef}
              type="button"
              onClick={() => setPicker((p) => (p === 'end' ? null : 'end'))}
              aria-expanded={picker === 'end'}
              className={`${DATE_BOX} ${end ? 'font-medium text-pn' : 'text-pn-muted hover:text-pn'}`}
            >
              {end ? formatDay(end, 'weekdayDate') : t('noteOptionsMenu.sameDay')}
            </button>
            {!allDay && (
              <TimeInput
                day={day}
                value={timeEnd}
                durationFrom={time}
                label={t('noteOptionsMenu.endsAt')}
                onCommit={(next) => setTimeEnd(next ?? undefined)}
                className={TIME_BOX}
                clearable
              />
            )}
          </div>
        </div>
      </div>

      {/* Group 2: Repeat, Alert, Color, Folder - clean aligned detail rows */}
      <div className={GROUP_CARD}>
        <button
          ref={repeatBtnRef}
          type="button"
          onClick={() => {
            setRepeatCustom(false);
            setPicker((p) => (p === 'repeat' ? null : 'repeat'));
          }}
          aria-expanded={picker === 'repeat'}
          className={DETAIL_ROW}
        >
          <RepeatGlyph aria-hidden="true" className="shrink-0 text-accent" />
          <span className="shrink-0 text-pn">{t('repeat.label')}</span>
          <span className={`ms-auto min-w-0 truncate text-end ${repeat ? 'font-medium text-pn' : 'text-pn-muted'}`}>
            {repeat ? describeRepeat(repeat, day, t) : t('repeat.never')}
          </span>
          <CaretRight aria-hidden="true" className="shrink-0 text-pn-muted" />
        </button>

        <button
          ref={alertsBtnRef}
          type="button"
          onClick={() => {
            if (!alertsUnlocked) {
              onUpgrade();
              return;
            }
            setPicker((p) => (p === 'alerts' ? null : 'alerts'));
          }}
          aria-expanded={picker === 'alerts'}
          className={DETAIL_ROW}
        >
          <BellSimple aria-hidden="true" className="shrink-0 text-accent" />
          <span className="shrink-0 text-pn">{t('alerts.label')}</span>
          <span className="ms-auto min-w-0 flex items-center justify-end gap-1.5">
            {showPro && <ProMark />}
            <span className={`min-w-0 truncate text-end ${alertsUnlocked && alerts.length > 0 ? 'font-medium text-pn' : 'text-pn-muted'}`}>
              {alertsUnlocked && alerts.length > 0 ? alertsSummary(alerts, day, t) : t('alerts.none')}
            </span>
          </span>
          <CaretRight aria-hidden="true" className="shrink-0 text-pn-muted" />
        </button>

        <button
          ref={colorBtnRef}
          type="button"
          onClick={() => setPicker((p) => (p === 'color' ? null : 'color'))}
          aria-expanded={picker === 'color'}
          className={DETAIL_ROW}
        >
          <Palette aria-hidden="true" className="shrink-0 text-accent" />
          <span className="shrink-0 text-pn">{t('noteOptionsMenu.color')}</span>
          <span className="ms-auto min-w-0 flex items-center justify-end gap-1.5">
            {color ? (
              <>
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ background: `var(--pn-label-${color}-ink)` }}
                />
                <span className="truncate font-medium text-pn">{t(`editor:color.names.${color}`)}</span>
              </>
            ) : (
              <span className="truncate text-pn-muted">{t('noteOptionsMenu.colorNone')}</span>
            )}
          </span>
          <CaretRight aria-hidden="true" className="shrink-0 text-pn-muted" />
        </button>

        {showFolderPicker && (
          <button
            ref={folderBtnRef}
            type="button"
            onClick={() => setPicker((p) => (p === 'folder' ? null : 'folder'))}
            aria-expanded={picker === 'folder'}
            className={DETAIL_ROW}
          >
            <Folder aria-hidden="true" className="shrink-0 text-accent" />
            <span className="shrink-0 text-pn">{t('folders.chipUnfiled')}</span>
            <span className={`ms-auto min-w-0 truncate text-end ${chosenFolder ? 'font-medium text-pn' : 'text-pn-muted'}`}>
              {chosenFolder ? chosenFolder.name : t('folders.unfiled')}
            </span>
            <CaretRight aria-hidden="true" className="shrink-0 text-pn-muted" />
          </button>
        )}
      </div>

      {/* Body: editable notes textarea when plain/empty, or safe rendered preview when rich markdown */}
      {plainBody ? (
        <textarea
          ref={bodyTextareaRef}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={3}
          placeholder={t('editor:eventPlaceholder')}
          aria-label={t('editor:eventPlaceholder')}
          className={`${FIELD_CLASS} min-h-[4.5rem] resize-none overflow-hidden`}
        />
      ) : (
        <div className="space-y-1.5">
          {richPreviewHtml && (
            <div
              dir="auto"
              className="prose prose-pn prose-sm max-w-none rounded-md border border-divider bg-surface-1/60 px-3 py-2 text-compact"
              dangerouslySetInnerHTML={{ __html: richPreviewHtml }}
            />
          )}
          <p className="text-small text-pn-muted">{t('calendar.editBodyInFullEditor')}</p>
        </div>
      )}

      {/* Subtle utility links above the canonical ModalFooter */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          disabled={saving}
          onClick={() => void save(true)}
          className="inline-flex items-center gap-1.5 text-compact font-medium text-accent hover:underline disabled:opacity-45"
        >
          <ArrowsOutSimple aria-hidden="true" className="shrink-0" />
          <span>{t('calendar.fullEditor')}</span>
        </button>
        {mode === 'edit' && item && (
          <button
            type="button"
            aria-label={t('calendar.deleteEvent')}
            onClick={() => {
              onClose();
              onDeleteEvent(item, occurrence);
            }}
            className="inline-flex items-center gap-1.5 text-compact text-pn-muted hover:text-danger transition"
          >
            <Trash aria-hidden="true" className="shrink-0" />
            <span>{t('common:actions.delete')}</span>
          </button>
        )}
      </div>
      </div>

      <ModalFooter bar>
        <Button action="cancel" onClick={onClose} />
        <Button action="save" disabled={saving} onClick={() => void save(false)} />
      </ModalFooter>

      {/* Nested date picker popover */}
      <Popover
        open={picker === 'day'}
        anchorRef={dayBtnRef}
        onClose={() => setPicker(null)}
        label={formatDay(day, 'date')}
        className="z-[60] w-64 p-2.5"
      >
        <MonthGrid
          marked={calendarDays}
          selected={day}
          onPick={(picked) => {
            const len = end ? dayNumber(end) - dayNumber(day) : 0;
            setDay(picked);
            if (len > 0) setEnd(shiftDay(picked, len));
            setPicker(null);
          }}
        />
      </Popover>

      {/* Nested end-date picker popover */}
      <Popover
        open={picker === 'end'}
        anchorRef={endBtnRef}
        onClose={() => setPicker(null)}
        label={t('noteOptionsMenu.ends')}
        className="z-[60] w-64 p-2.5 space-y-2"
      >
        <MonthGrid
          marked={calendarDays}
          selected={end ?? day}
          range={end ? { start: day, end } : undefined}
          onPick={(picked) => {
            setEnd(picked > day ? picked : null);
            setPicker(null);
          }}
        />
        {end && (
          <Button
            icon={<CalendarBlank aria-hidden="true" />}
            className="w-full"
            onClick={() => {
              setEnd(null);
              setPicker(null);
            }}
          >
            {t('noteOptionsMenu.sameDay')}
          </Button>
        )}
      </Popover>

      {/* Nested Repeat popover: presets + shared CustomRepeat from ScheduleView */}
      <Popover
        open={picker === 'repeat'}
        anchorRef={repeatBtnRef}
        onClose={() => {
          setRepeatCustom(false);
          setPicker(null);
        }}
        label={t('repeat.label')}
        contentKey={repeatCustom ? 'custom' : 'presets'}
        className={`z-[60] ${repeatCustom ? 'w-72 p-0' : 'w-68 p-1.5'}`}
      >
        {repeatCustom ? (
          <CustomRepeat
            ui={POPOVER_MENU_UI}
            day={day}
            current={repeat}
            onBack={() => setRepeatCustom(false)}
            onApply={(rule) => {
              setRepeat(rule);
              setRepeatCustom(false);
              setPicker(null);
            }}
          />
        ) : (
          <div className="flex flex-col gap-0.5">
            {presets.map((p) => {
              const active = sameRule(repeat, p.repeat) && !repeat?.until && !repeat?.count;
              return (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => {
                    setRepeat(p.repeat);
                    setPicker(null);
                  }}
                  className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-compact text-start transition ${
                    active ? 'bg-accent/10 text-accent font-medium' : 'text-pn hover:bg-pn/5'
                  }`}
                >
                  <span className="truncate">{p.repeat ? describeRepeat(p.repeat, day, t) : t('repeat.never')}</span>
                  {active && <Check aria-hidden="true" className="shrink-0 text-accent" />}
                </button>
              );
            })}
            <div className="my-1 border-t border-divider" />
            <button
              type="button"
              onClick={() => setRepeatCustom(true)}
              className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-compact text-start text-accent hover:bg-accent/10 transition"
            >
              <span>{t('repeat.custom')}</span>
              <ArrowRight aria-hidden="true" className="shrink-0" />
            </button>
          </div>
        )}
      </Popover>

      {/* Nested Alerts popover: shared AlertsView from ScheduleView (multi-alerts, custom, specific date) */}
      <Popover
        open={picker === 'alerts'}
        anchorRef={alertsBtnRef}
        onClose={() => setPicker(null)}
        label={t('alerts.label')}
        className="z-[60] w-72 p-0"
      >
        <AlertsView
          ui={POPOVER_MENU_UI}
          day={day}
          timed={!allDay}
          alerts={alerts}
          onBack={() => setPicker(null)}
          onChange={(next) => {
            setAlertsTouched(true);
            setAlerts(next);
          }}
        />
      </Popover>

      {/* Nested event color popover (FREE) */}
      <Popover
        open={picker === 'color'}
        anchorRef={colorBtnRef}
        onClose={() => setPicker(null)}
        label={t('noteOptionsMenu.color')}
        className={`z-[60] p-3 ${COLOR_MENU_WIDTH}`}
      >
        <ColorSwatchRow
          selected={color ?? 'none'}
          noneLabel={t('noteOptionsMenu.colorNone')}
          colorLabel={(c) => t(`editor:color.names.${c}`)}
          onPick={(c) => {
            setColor(c);
            setPicker(null);
          }}
        />
      </Popover>

      {/* Nested folder picker popover */}
      {showFolderPicker && (
        <Popover
          open={picker === 'folder'}
          anchorRef={folderBtnRef}
          onClose={() => setPicker(null)}
          label={t('contextMenu.moveToFolder')}
          className="z-[60] w-60 p-1.5"
        >
          <div className="flex flex-col gap-0.5 max-h-60 overflow-y-auto">
            <button
              type="button"
              onClick={() => {
                setFolderId(null);
                setPicker(null);
              }}
              className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-compact text-start transition ${
                folderId === null ? 'bg-accent/10 text-accent font-medium' : 'text-pn hover:bg-pn/5'
              }`}
            >
              <span>{t('folders.unfiled')}</span>
              {folderId === null && <Check aria-hidden="true" className="shrink-0 text-accent" />}
            </button>
            {folders.map((f) => {
              const active = folderId === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setFolderId(f.id);
                    setPicker(null);
                  }}
                  className={`flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-compact text-start transition ${
                    active ? 'bg-accent/10 text-accent font-medium' : 'text-pn hover:bg-pn/5'
                  }`}
                >
                  <span className="truncate">{f.name}</span>
                  {active && <Check aria-hidden="true" className="shrink-0 text-accent" />}
                </button>
              );
            })}
          </div>
        </Popover>
      )}
    </Modal>
  );
}
