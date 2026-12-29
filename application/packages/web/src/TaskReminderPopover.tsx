import { useEffect, useMemo, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BellSimple,
  CalendarBlank,
  CalendarDots,
  CalendarPlus,
  Check,
  Clock,
  Repeat as RepeatGlyph,
  Sun,
  X,
} from './icons';
import { ActionItem, Group, OptionsMenu } from './OptionsMenu';
import { BackRow, Button, CloseButton, Modal, ModalFooter, SettingsSegmented } from './ui';
import { MonthGrid } from './MonthGrid';
import { RepeatIntervalFields } from './RepeatIntervalFields';
import { TimeInput } from './TimeInput';
import { formatDay, toLocalIso } from './intlFormat';
import { timeLabel } from './timeLabel';
import { askForRemindersOnce } from './notesView/useReminders';
import { dayNumber, isTime, type RepeatUnit } from './schedule';
import { defaultAllDayAlertAt, repeatIntervalText } from './scheduleText';
import { loadLocalSettings } from './userSettings';
import {
  MAX_TASK_SPAN_DAYS, moveTaskReminderToDay, nextTaskReminderDay, taskAlertPassed, taskDatePresets,
  taskReminderPresets,
  type TaskReminder,
  type TaskRepeat,
  type TaskRepeatUnit,
  type TaskScheduleEvery,
} from './taskReminderSyntax';
import { formatTaskRepeatLabel, taskReminderDayLabel } from './taskReminderText';

/**
 * Shared due date, alert & repeat picker for individual checkboxes, used by
 * the note editor (`Editor.tsx`) and the Tasks list (`TasksList.tsx`).
 * Date-only due dates (including repeating dates) are free and silent; adding
 * an alert time is Pro and schedules an OS notification.
 */

type Screen = 'quick' | 'custom' | 'start' | 'alert' | 'alertDate' | 'repeat';

const NO_DAYS: ReadonlySet<string> = new Set();
const WORKWEEK = [1, 2, 3, 4, 5];

const UNIT_TO_EVERY: Record<TaskRepeatUnit, TaskScheduleEvery> = {
  d: 'day',
  w: 'week',
  m: 'month',
  y: 'year',
};

const EVERY_TO_UNIT: Record<RepeatUnit, TaskRepeatUnit> = {
  day: 'd',
  week: 'w',
  month: 'm',
  year: 'y',
};

function sameTaskRepeat(a: TaskRepeat | undefined, b: TaskRepeat | undefined): boolean {
  if (!a || !b) return !a && !b;
  if (a.mode !== b.mode) return false;
  if (a.mode === 'after' && b.mode === 'after') {
    return a.interval === b.interval && a.unit === b.unit;
  }
  if (a.mode === 'schedule' && b.mode === 'schedule') {
    const wa = [...(a.weekdays ?? [])].sort().join(',');
    const wb = [...(b.weekdays ?? [])].sort().join(',');
    return a.every === b.every && a.interval === b.interval && wa === wb;
  }
  return false;
}

export interface TaskReminderPopoverProps {
  open: boolean;
  anchorRef?: RefObject<HTMLElement | null>;
  /** Calendar drags supply a proposed value and need no trigger button. */
  calendarTask?: { title: string; previous: TaskReminder };
  current: TaskReminder | null;
  singleSave?: boolean;
  alertsUnlocked: boolean;
  showPro: boolean;
  onUpgrade: () => void;
  onSave: (next: TaskReminder | null) => void;
  onClose: () => void;
}

export default function TaskReminderPopover({
  open,
  anchorRef,
  calendarTask,
  current,
  singleSave = false,
  alertsUnlocked,
  showPro,
  onUpgrade,
  onSave,
  onClose,
}: TaskReminderPopoverProps) {
  const { t } = useTranslation(['shell', 'notes']);

  const todayIso = toLocalIso(new Date());
  const defaultDay = current?.day ?? todayIso;

  const [screen, setScreen] = useState<Screen>('quick');
  const [startFrom, setStartFrom] = useState<'quick' | 'custom'>('quick');
  const [alertFrom, setAlertFrom] = useState<'quick' | 'custom'>('quick');
  const [repeatFrom, setRepeatFrom] = useState<'quick' | 'custom'>('quick');
  const [dueSource, setDueSource] = useState<'none' | 'alert' | 'date'>(current ? 'date' : 'none');
  const undated = dueSource === 'none';
  const [customRepeat, setCustomRepeat] = useState(false);
  const [draftDay, setDraftDay] = useState(defaultDay);
  const [draftStart, setDraftStart] = useState<string | undefined>(current?.start);
  const [draftTime, setDraftTime] = useState<string | undefined>(current?.time);
  const [draftAlertDay, setDraftAlertDay] = useState<string | undefined>(current?.alertDay);
  const explicitAlertDay = draftAlertDay ?? (dueSource === 'alert' ? draftDay : undefined);
  const [alertInputDay, setAlertInputDay] = useState<string | undefined>(current?.alertDay);
  const defaultAlertTime = () => defaultAllDayAlertAt(loadLocalSettings().calendar);
  const [alertInputTime, setAlertInputTime] = useState(() => current?.time ?? defaultAlertTime());
  const [typedTime, setTypedTime] = useState<string | null>(null);
  const [draftRepeat, setDraftRepeat] = useState<TaskRepeat | undefined>(current?.repeat);

  // Custom repeat editor state
  const [repeatMode, setRepeatMode] = useState<'schedule' | 'after'>(current?.repeat?.mode ?? 'schedule');
  const [repeatInterval, setRepeatInterval] = useState(String(current?.repeat?.interval ?? 1));
  const [repeatEvery, setRepeatEvery] = useState<RepeatUnit>(
    current?.repeat
      ? current.repeat.mode === 'after'
        ? UNIT_TO_EVERY[current.repeat.unit]
        : current.repeat.every
      : 'week',
  );
  const [repeatWeekdays, setRepeatWeekdays] = useState<number[]>(
    current?.repeat?.mode === 'schedule' && current.repeat.weekdays?.length
      ? current.repeat.weekdays
      : [],
  );

  // Reset local draft each time the popover opens on a (possibly different) task.
  useEffect(() => {
    if (!open) return;
    const nowDay = toLocalIso(new Date());
    setScreen('quick');
    setStartFrom('quick');
    setAlertFrom('quick');
    setRepeatFrom('quick');
    setDueSource(current ? 'date' : 'none');
    setCustomRepeat(false);
    setDraftDay(current?.day ?? nowDay);
    setDraftStart(current?.start);
    setDraftTime(current?.time);
    setDraftAlertDay(current?.alertDay);
    setAlertInputDay(current?.alertDay);
    setAlertInputTime(current?.time ?? defaultAlertTime());
    setTypedTime(null);
    setDraftRepeat(current?.repeat);
    setRepeatMode(current?.repeat?.mode ?? 'schedule');
    setRepeatInterval(String(current?.repeat?.interval ?? 1));
    setRepeatEvery(
      current?.repeat
        ? current.repeat.mode === 'after'
          ? UNIT_TO_EVERY[current.repeat.unit]
          : current.repeat.every
        : 'week',
    );
    setRepeatWeekdays(
      current?.repeat?.mode === 'schedule' && current.repeat.weekdays?.length
        ? current.repeat.weekdays
        : [],
    );
  }, [open, current, singleSave]);

  const datePresets = useMemo(() => {
    if (!open) return [];
    // On Sundays both Tomorrow and Next week point to Monday.
    return taskDatePresets().filter((p, i, days) => !singleSave || p.day !== days[i - 1]?.day);
  }, [open, singleSave]);
  const laterToday = useMemo(
    () => (open ? (taskReminderPresets(new Date(), defaultAlertTime()).find((p) => p.key === 'laterToday') ?? null) : null),
    [open],
  );

  if (!open) return null;

  function buildTaskDate(
    day: string,
    start: string | undefined,
    time: string | undefined,
    alertDay: string | undefined,
    repeat: TaskRepeat | undefined,
  ): TaskReminder {
    const cleanStart = start && start < day ? start : undefined;
    const cleanAlertDay = time && alertDay && alertDay !== day ? alertDay : undefined;
    return {
      day,
      ...(cleanStart ? { start: cleanStart } : {}),
      ...(time ? { time } : {}),
      ...(cleanAlertDay ? { alertDay: cleanAlertDay } : {}),
      ...(repeat ? { repeat } : {}),
    };
  }

  function commitTaskDate(next: TaskReminder | null) {
    if (singleSave) {
      setDueSource(source => !next ? 'none' : source === 'none' ? 'date' : source);
      setDraftDay(next?.day ?? todayIso);
      setDraftStart(next?.start);
      setDraftTime(next?.time);
      setDraftAlertDay(next?.alertDay);
      setDraftRepeat(next?.repeat);
      setScreen('quick');
      return;
    }
    finish(next);
  }
  function finish(next: TaskReminder | null) {
    if (next?.time && !alertsUnlocked) {
      onClose();
      onUpgrade();
      return;
    }
    if (next?.time && !singleSave) askForRemindersOnce();
    onSave(next);
    onClose();
  }

  function moveDue(day: string) {
    const moved = moveTaskReminderToDay(draft, day, null);
    // The first explicit deadline replaces a suggestion. Only subsequent
    // moves should shift the alert by the established offset.
    const alertDay = dueSource === 'alert' ? draftAlertDay ?? draftDay : moved.alertDay;
    setDueSource('date');
    setDraftDay(day);
    setDraftAlertDay(alertDay === day ? undefined : alertDay);
    // A newly picked start still needs a later deadline.
    if (!draftStart || draftStart < draftDay) setDraftStart(moved.start);
  }

  function applyQuickDay(day: string) {
    if (singleSave) moveDue(day);
    else commitTaskDate(buildTaskDate(day, draftStart, draftTime, explicitAlertDay, draftRepeat));
  }

  function resolvedAlertTime(): string {
    return typedTime ?? (isTime(alertInputTime) ? alertInputTime : defaultAlertTime());
  }

  function applyCustomDate() {
    commitTaskDate(buildTaskDate(draftDay, draftStart, draftTime, draftAlertDay, draftRepeat));
  }

  function openStartFrom(origin: 'quick' | 'custom') {
    setStartFrom(origin);
    setScreen('start');
  }

  function pickStartDay(picked: string | undefined) {
    if (!picked) {
      setDraftStart(undefined);
      if (startFrom === 'custom') {
        setScreen('custom');
        return;
      }
      if (current) {
        commitTaskDate(buildTaskDate(draftDay, undefined, draftTime, draftAlertDay, draftRepeat));
        return;
      }
      setScreen('quick');
      return;
    }
    if (undated) setDueSource('date');
    if (picked < draftDay) {
      setDraftStart(picked);
      if (startFrom === 'custom') {
        setScreen('custom');
        return;
      }
      commitTaskDate(buildTaskDate(draftDay, picked, draftTime, draftAlertDay, draftRepeat));
      return;
    }
    // Start picked on or after the current due date: move due along and let the user pick a later due date.
    setDraftStart(picked);
    if (dueSource === 'alert') setDraftAlertDay(draftAlertDay ?? draftDay);
    else if (singleSave) setDraftAlertDay(moveTaskReminderToDay(draft, picked, null).alertDay);
    setDraftDay(picked);
    setScreen('custom');
  }

  function openAlertFrom(origin: 'quick' | 'custom') {
    if (!alertsUnlocked && !draftTime) {
      onClose();
      onUpgrade();
      return;
    }
    setAlertFrom(origin);
    setAlertInputDay(explicitAlertDay);
    setAlertInputTime(draftTime ?? defaultAlertTime());
    setTypedTime(null);
    setScreen('alert');
  }

  function clearAlert() {
    if (dueSource === 'alert') setDueSource('date');
    setDraftTime(undefined);
    setDraftAlertDay(undefined);
    setAlertInputDay(undefined);
    setTypedTime(null);
    if (alertFrom === 'custom') {
      setScreen('custom');
      return;
    }
    if (current) {
      commitTaskDate(buildTaskDate(draftDay, draftStart, undefined, undefined, draftRepeat));
      return;
    }
    setScreen('quick');
  }

  function applyAlert(alertDay: string | undefined, time: string) {
    const proposed = dueSource !== 'date' && alertDay;
    const day = proposed || draftDay;
    setDueSource(proposed ? 'alert' : 'date');
    const normalizedAlertDay = alertDay && alertDay !== day ? alertDay : undefined;
    if (alertFrom === 'custom') {
      setDraftDay(day);
      setDraftTime(time);
      setDraftAlertDay(normalizedAlertDay);
      setAlertInputDay(normalizedAlertDay);
      setAlertInputTime(time);
      setTypedTime(null);
      setScreen('custom');
      return;
    }
    commitTaskDate(buildTaskDate(day, draftStart, time, normalizedAlertDay, draftRepeat));
  }

  function openRepeatFrom(origin: 'quick' | 'custom') {
    setCustomRepeat(false);
    setRepeatFrom(origin);
    setScreen('repeat');
  }

  function pickRepeatPreset(repeat: TaskRepeat | undefined) {
    if (singleSave && !repeat && undated) {
      setScreen(repeatFrom);
      return;
    }
    if (undated) setDueSource('date');
    setDraftRepeat(repeat);
    if (repeatFrom === 'custom') {
      setScreen('custom');
      return;
    }
    commitTaskDate(buildTaskDate(draftDay, draftStart, draftTime, draftAlertDay, repeat));
  }

  function applyCustomRepeat() {
    const n = Math.max(1, Math.min(999, Number(repeatInterval) || 1));
    const nextRepeat: TaskRepeat =
      repeatMode === 'after'
        ? { mode: 'after', interval: n, unit: EVERY_TO_UNIT[repeatEvery] }
        : {
            mode: 'schedule',
            every: repeatEvery,
            interval: n,
            ...(repeatEvery === 'week' && repeatWeekdays.length > 0
              ? { weekdays: [...repeatWeekdays].sort((a, b) => a - b) }
              : {}),
          };
    pickRepeatPreset(nextRepeat);
  }

  const repeatPresets: Array<{ key: string; label: string; value: TaskRepeat | undefined }> = [
    { key: 'never', label: t('repeat.never'), value: undefined },
    { key: 'daily', label: repeatIntervalText(t, 'repeat.dailySingle', 'repeat.daily', { count: 1 }), value: { mode: 'schedule', every: 'day', interval: 1 } },
    { key: 'weekdays', label: t('repeat.weekdays'), value: { mode: 'schedule', every: 'week', interval: 1, weekdays: WORKWEEK } },
    { key: 'weekly', label: repeatIntervalText(t, 'taskReminder.everyWeek', 'taskReminder.everyWeeks', { count: 1 }), value: { mode: 'schedule', every: 'week', interval: 1 } },
    { key: 'monthly', label: repeatIntervalText(t, 'taskReminder.everyMonth', 'taskReminder.everyMonths', { count: 1 }), value: { mode: 'schedule', every: 'month', interval: 1 } },
    { key: 'yearly', label: repeatIntervalText(t, 'taskReminder.everyYear', 'taskReminder.everyYears', { count: 1 }), value: { mode: 'schedule', every: 'year', interval: 1 } },
  ];

  const invalidRange = !!draftStart && (draftStart >= draftDay || dayNumber(draftDay) - dayNumber(draftStart) > MAX_TASK_SPAN_DAYS);
  const draft = buildTaskDate(draftDay, draftStart, draftTime, draftAlertDay, draftRepeat);
  const pastAlert = singleSave && taskAlertPassed(draft);
  const previous = calendarTask?.previous ?? current;
  const removing = undated && (previous?.start || previous?.time || previous?.repeat);
  const next = singleSave && draftRepeat && nextTaskReminderDay(draft, todayIso);
  const activeStart = draftStart && draftStart < draftDay ? draftStart : undefined;
  const activeRange = activeStart ? { start: activeStart, end: draftDay } : undefined;
  const startValue = activeStart ? formatDay(activeStart, 'weekdayDate') : t('noteOptionsMenu.noDate');
  const alertValue = draftTime
    ? draftAlertDay && draftAlertDay !== draftDay
      ? `${formatDay(draftAlertDay, 'weekdayDate')}, ${timeLabel(draftAlertDay, draftTime)}`
      : timeLabel(draftDay, draftTime)
    : t('eventCard.noAlert');
  const alertDateValue = undated || (alertInputDay && alertInputDay !== draftDay)
    ? formatDay(alertInputDay ?? draftDay, 'weekdayDate')
    : t('taskReminder.onDueDate');
  const backFromCurrent = () => {
    if (screen === 'alertDate') setScreen('alert');
    else if (screen === 'start') setScreen(startFrom);
    else if (screen === 'alert') setScreen(alertFrom);
    else if (screen === 'repeat') setScreen(repeatFrom);
    else setScreen('quick');
  };

  const picker = screen === 'quick' || screen === 'custom' ? 'date' : screen;
  const reviewing = singleSave && screen === 'quick';
  const status = reviewing && (
    <>
      {invalidRange && <p role="alert" className="text-small text-danger">{t('standalone.badRange', { days: MAX_TASK_SPAN_DAYS })}</p>}
      {removing && <p data-tasks-remove-linked="" role="status" className="text-small text-pn-muted">{t('standalone.removeLinked')}</p>}
      {next && <p data-tasks-next="" className="text-small text-pn-muted">
        {t(draftRepeat?.mode === 'after' ? 'standalone.nextIfToday' : 'standalone.nextOn', { date: formatDay(next, 'weekdayDate') })}
      </p>}
    </>
  );
  const save = reviewing && (
    <Button action="save" data-tasks-save="schedule" disabled={invalidRange || (!!draftRepeat && !next)}
      onClick={() => finish(undated ? null : draft)}>
      {pastAlert ? t('standalone.skipAlert') : undefined}
    </Button>
  );
  const content = (
    <>
      {screen === 'quick' && (
        <>
          {anchorRef && (
            <div className="flex items-center justify-between gap-2 px-4 py-2.5">
              <span className="inline-flex items-center gap-2 text-body font-semibold text-pn">
                <CalendarBlank className="shrink-0 text-accent" aria-hidden="true" />
                <span>{t('noteOptionsMenu.schedule')}</span>
              </span>
              <CloseButton onClick={onClose} />
            </div>
          )}

          <Group>
            {datePresets.map((p) => {
              const Icon = p.key === 'today' ? Sun : CalendarBlank;
              const label =
                p.key === 'nextWeek'
                  ? t('monthGrid.nextWeek')
                  : taskReminderDayLabel(p.day, todayIso);
              const weekday = formatDay(p.day, 'weekdayShort');
              const right = draftTime && !explicitAlertDay
                ? `${weekday}, ${timeLabel(p.day, draftTime)}` : weekday;
              return (
                <ActionItem
                  key={p.key}
                  taskChoice={p.key}
                  label={label}
                  icon={<Icon aria-hidden="true" />}
                  value={singleSave && !undated && p.day === draftDay ? <Check aria-hidden="true" /> : right}
                  onClick={() => applyQuickDay(p.day)}
                />
              );
            })}
          </Group>

          <Group>
            <ActionItem
              label={t('taskReminder.startDate')}
              icon={<CalendarBlank aria-hidden="true" />}
              value={startValue}
              chevron
              taskChoice="start" onClick={() => openStartFrom('quick')}
            />
            <ActionItem
              label={t('taskReminder.dueDate')}
              icon={<CalendarPlus aria-hidden="true" />}
              value={singleSave ? undated ? t('standalone.noDate') : formatDay(draftDay, 'weekdayDate') :
                current ? formatDay(draftDay, 'weekdayDate') : undefined}
              chevron
              taskChoice="due" onClick={() => setScreen('custom')}
            />
            <ActionItem
              label={t('alerts.label')}
              icon={<BellSimple aria-hidden="true" />}
              value={alertValue}
              pro={showPro && !draftTime}
              chevron
              taskChoice="alert" onClick={() => openAlertFrom('quick')}
            />
            <ActionItem
              label={t('repeat.label')}
              icon={<RepeatGlyph aria-hidden="true" />}
              value={draftRepeat ? formatTaskRepeatLabel(draftRepeat, t) : t('repeat.never')}
              chevron
              taskChoice="repeat" onClick={() => openRepeatFrom('quick')}
            />
          </Group>

          {pastAlert && <p role="status" className="px-4 py-2 text-small text-pn-muted">{t('standalone.reminderPast')}</p>}
          {(current || singleSave) && (
            <Group>
              <ActionItem
                label={singleSave ? t('standalone.noDate') : t('taskReminder.remove')}
                icon={<X aria-hidden="true" />}
                tone="danger"
                onClick={() => commitTaskDate(null)}
              />
            </Group>
          )}
        </>
      )}

      {screen === 'custom' && (
        <>
          <BackRow title={t('taskReminder.dueDate')} onBack={() => setScreen('quick')} />
          <div className="px-3 pt-3 pb-2">
            <MonthGrid
              wide
              marked={NO_DAYS}
              selected={draftDay}
              range={activeRange}
              initialMonth={draftDay}
              onPick={(day) => {
                if (singleSave) return moveDue(day);
                setDueSource('date');
                if (dueSource === 'alert') setDraftAlertDay(draftAlertDay ?? draftDay);
                setDraftDay(day);
                if (draftStart && day <= draftStart) setDraftStart(undefined);
              }}
            />
          </div>
          <Group>
            <ActionItem
              label={t('taskReminder.startDate')}
              icon={<CalendarBlank aria-hidden="true" />}
              value={startValue}
              chevron
              onClick={() => openStartFrom('custom')}
            />
            <ActionItem
              label={t('alerts.label')}
              icon={<BellSimple aria-hidden="true" />}
              value={alertValue}
              pro={showPro && !draftTime}
              chevron
              onClick={() => openAlertFrom('custom')}
            />
            <ActionItem
              label={t('repeat.label')}
              icon={<RepeatGlyph aria-hidden="true" />}
              value={draftRepeat ? formatTaskRepeatLabel(draftRepeat, t) : t('repeat.never')}
              chevron
              onClick={() => openRepeatFrom('custom')}
            />
          </Group>
          <div className="px-4 py-2.5">
            {singleSave && invalidRange && <p role="alert" className="pb-2 text-small text-danger">{t('standalone.badRange', { days: MAX_TASK_SPAN_DAYS })}</p>}
            <Button action={singleSave ? 'apply' : 'save'} disabled={singleSave && invalidRange} onClick={applyCustomDate} className="w-full justify-center">
              {singleSave ? t('repeat.apply') : undefined}
            </Button>
          </div>
        </>
      )}

      {screen === 'start' && (
        <>
          <BackRow title={t('taskReminder.startDate')} onBack={() => setScreen(startFrom)} />
          <div className="px-3 pt-3 pb-2">
            <MonthGrid
              wide
              marked={NO_DAYS}
              selected={activeStart ?? draftDay}
              range={activeRange}
              initialMonth={activeStart ?? draftDay}
              onPick={(day) => pickStartDay(day)}
            />
          </div>
          <Group>
            <ActionItem
              label={t('noteOptionsMenu.noDate')}
              icon={<CalendarDots aria-hidden="true" />}
              value={!activeStart ? <Check aria-hidden="true" /> : undefined}
              onClick={() => pickStartDay(undefined)}
            />
          </Group>
        </>
      )}

      {screen === 'alert' && (
        <>
          <BackRow title={t('alerts.label')} onBack={() => setScreen(alertFrom)} />
          <Group>
            <ActionItem
              label={t('eventCard.noAlert')}
              icon={!draftTime ? <Check aria-hidden="true" /> : <span className="inline-block w-4" />}
              onClick={clearAlert}
            />
            {alertsUnlocked && laterToday && (
              <ActionItem
                label={t('taskReminder.laterToday')}
                icon={<Clock aria-hidden="true" />}
                value={timeLabel(laterToday.day, laterToday.time)}
                onClick={() => {
                  if (!current && !singleSave && alertFrom === 'quick') {
                    commitTaskDate(buildTaskDate(laterToday.day, undefined, laterToday.time, undefined, draftRepeat));
                    return;
                  }
                  applyAlert(laterToday.day, laterToday.time);
                }}
              />
            )}
          </Group>
          {alertsUnlocked && (
            <>
              <Group>
                <ActionItem
                  label={t('notes:noteRow.date')}
                  icon={<CalendarDots aria-hidden="true" />}
                  value={alertDateValue}
                  chevron
                  onClick={() => setScreen('alertDate')}
                />
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 text-body text-pn">
                  <Clock className="shrink-0 text-accent" aria-hidden="true" />
                  <span className="min-w-0 flex-auto [overflow-wrap:anywhere]">{t('quickAdd.syntax.time.label')}</span>
                  <TimeInput
                    day={alertInputDay ?? draftDay}
                    value={alertInputTime}
                    label={t('quickAdd.syntax.time.label')}
                    onCommit={(v) => { if (v) setAlertInputTime(v); }}
                    onDraft={setTypedTime}
                    className="w-[max(6.75rem,calc(8ch+2.25rem))] min-h-8 rounded-md border border-divider bg-track ps-2.5 text-body text-pn tabular-nums focus:border-accent outline-none"
                  />
                </div>
              </Group>
              <div className="px-4 py-2.5">
                <Button
                  action={singleSave ? 'apply' : 'save'}
                  onClick={() => applyAlert(alertInputDay, resolvedAlertTime())}
                  className="w-full justify-center"
                >
                  {singleSave ? t('repeat.apply') : undefined}
                </Button>
              </div>
            </>
          )}
        </>
      )}

      {screen === 'alertDate' && (
        <>
          <BackRow title={t('alerts.specificDate')} onBack={() => setScreen('alert')} />
          <div className="px-3 pt-3 pb-2">
            <MonthGrid
              wide
              marked={NO_DAYS}
              selected={alertInputDay ?? draftDay}
              range={activeRange}
              initialMonth={alertInputDay ?? draftDay}
              onPick={(day) => {
                setAlertInputDay(day);
                setScreen('alert');
              }}
            />
          </div>
          <Group>
            <ActionItem
              label={t('taskReminder.onDueDate')}
              icon={<CalendarDots aria-hidden="true" />}
              value={!alertInputDay || alertInputDay === draftDay ? <Check aria-hidden="true" /> : undefined}
              onClick={() => {
                setAlertInputDay(undefined);
                setScreen('alert');
              }}
            />
          </Group>
        </>
      )}

      {screen === 'repeat' && (
        <>
          <BackRow title={t('repeat.label')} onBack={backFromCurrent} />
          <Group>
            {repeatPresets.map((p) => {
              const active = sameTaskRepeat(draftRepeat, p.value);
              return (
                <ActionItem
                  key={p.key}
                  taskChoice={p.key}
                  label={p.label}
                  icon={active ? <Check aria-hidden="true" /> : <span className="inline-block w-4" />}
                  onClick={() => pickRepeatPreset(p.value)}
                />
              );
            })}
          </Group>
          {singleSave && !customRepeat ? (
            <ActionItem taskChoice="custom" label={t('repeat.custom')} icon={<RepeatGlyph aria-hidden="true" />} chevron onClick={() => setCustomRepeat(true)} />
          ) : (
          <div className="px-4 py-3 flex flex-col gap-2.5 text-compact text-pn">
            <span className="text-small font-medium text-pn-muted">{t('repeat.custom')}</span>
            <SettingsSegmented
              value={repeatMode}
              onChange={(v) => setRepeatMode(v as 'schedule' | 'after')}
              label={t('repeat.custom')}
              options={[
                { value: 'schedule', label: t('taskReminder.onSchedule') },
                { value: 'after', label: t('taskReminder.afterCompletion') },
              ]}
            />
            <RepeatIntervalFields
              interval={repeatInterval}
              onIntervalChange={setRepeatInterval}
              every={repeatEvery}
              onEveryChange={setRepeatEvery}
              showWeekdays={repeatMode === 'schedule' && repeatEvery === 'week'}
              weekdays={repeatWeekdays}
              onToggleWeekday={(w) =>
                setRepeatWeekdays((cur) => (cur.includes(w) ? cur.filter((x) => x !== w) : [...cur, w]))
              }
            />
            {repeatMode === 'after' && (
              <p className="text-small text-pn-muted">{t('taskReminder.afterDoneHint')}</p>
            )}
            <Button action="apply" onClick={applyCustomRepeat} className="w-full justify-center">
              {t('repeat.apply')}
            </Button>
          </div>
          )}
        </>
      )}
    </>
  );
  const label = t('noteOptionsMenu.schedule');
  if (!anchorRef) return (
    <Modal title={label} header="bar" onClose={screen === 'quick' ? onClose : backFromCurrent}
      data-tasks-calendar-review="" data-tasks-picker={picker} className="max-w-sm flex flex-col overflow-hidden">
      <div key={screen} className="min-h-0 divide-y divide-divider overflow-y-auto overscroll-contain">
        {calendarTask && screen === 'quick' && <p dir="auto" className="truncate px-4 py-2 text-body font-medium">{calendarTask.title}</p>}
        {content}
      </div>
      {reviewing && <>
        <div className="px-4 py-1">{status}</div>
        <ModalFooter bar><Button action="cancel" onClick={onClose} />{save}</ModalFooter>
      </>}
    </Modal>
  );
  return (
    <OptionsMenu anchorRef={anchorRef} label={label} view={screen} picker={picker}
      ownClose={screen === 'quick'}
      footer={reviewing && <div className="flex flex-col gap-2 px-4 py-3">{status}{save}</div>}
      onClose={onClose} onEscape={screen === 'quick' ? onClose : backFromCurrent} className="w-72">
      {content}
    </OptionsMenu>
  );
}
