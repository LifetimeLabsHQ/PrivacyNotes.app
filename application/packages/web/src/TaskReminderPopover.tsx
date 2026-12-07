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
import { BackRow, Button, CloseButton, SettingsSegmented } from './ui';
import { MonthGrid } from './MonthGrid';
import { RepeatIntervalFields } from './RepeatIntervalFields';
import { TimeInput } from './TimeInput';
import { formatDay, toLocalIso } from './intlFormat';
import { timeLabel } from './JournalCalendar';
import { askForRemindersOnce } from './notesView/useReminders';
import { isTime, type RepeatUnit } from './schedule';
import { defaultAllDayAlertAt, repeatIntervalText } from './scheduleText';
import { loadLocalSettings } from './userSettings';
import {
  taskDatePresets,
  taskReminderPresets,
  type TaskReminder,
  type TaskRepeat,
  type TaskRepeatUnit,
  type TaskScheduleEvery,
} from './taskReminderSyntax';
import { formatTaskRepeatLabel, taskReminderDayLabel } from './taskReminderText';

/**
 * Shared due date, alert & repeat picker for individual checkboxes.
 * Used by both the note editor (`Editor.tsx`) and the Tasks list (`TasksList.tsx`).
 * Shares `OptionsMenu`, `Group`, `ActionItem`, `BackRow`, `MonthGrid`,
 * `TimeInput`, and `RepeatIntervalFields` with `NoteOptionsMenu` / `ScheduleView`.
 *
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
  anchorRef: RefObject<HTMLElement | null>;
  current: TaskReminder | null;
  alertsUnlocked: boolean;
  showPro: boolean;
  onUpgrade: () => void;
  onSave: (next: TaskReminder | null) => void;
  onClose: () => void;
}

export default function TaskReminderPopover({
  open,
  anchorRef,
  current,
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
  const [draftDay, setDraftDay] = useState(defaultDay);
  const [draftStart, setDraftStart] = useState<string | undefined>(current?.start);
  const [draftTime, setDraftTime] = useState<string | undefined>(current?.time);
  const [draftAlertDay, setDraftAlertDay] = useState<string | undefined>(current?.alertDay);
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
  }, [open, current]);

  const datePresets = useMemo(() => (open ? taskDatePresets(new Date()) : []), [open]);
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
    if (next?.time && !alertsUnlocked) {
      onClose();
      onUpgrade();
      return;
    }
    if (next?.time) askForRemindersOnce();
    onSave(next);
    onClose();
  }

  function applyQuickDay(day: string) {
    commitTaskDate(buildTaskDate(day, draftStart, draftTime, draftAlertDay, draftRepeat));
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
    setAlertInputDay(draftAlertDay);
    setAlertInputTime(draftTime ?? defaultAlertTime());
    setTypedTime(null);
    setScreen('alert');
  }

  function clearAlert() {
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
    const normalizedAlertDay = alertDay && alertDay !== draftDay ? alertDay : undefined;
    if (alertFrom === 'custom') {
      setDraftTime(time);
      setDraftAlertDay(normalizedAlertDay);
      setAlertInputDay(normalizedAlertDay);
      setAlertInputTime(time);
      setTypedTime(null);
      setScreen('custom');
      return;
    }
    commitTaskDate(buildTaskDate(draftDay, draftStart, time, normalizedAlertDay, draftRepeat));
  }

  function openRepeatFrom(origin: 'quick' | 'custom') {
    setRepeatFrom(origin);
    setScreen('repeat');
  }

  function pickRepeatPreset(repeat: TaskRepeat | undefined) {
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

  const activeStart = draftStart && draftStart < draftDay ? draftStart : undefined;
  const activeRange = activeStart ? { start: activeStart, end: draftDay } : undefined;
  const startValue = activeStart ? formatDay(activeStart, 'weekdayDate') : t('noteOptionsMenu.noDate');
  const alertValue = draftTime
    ? draftAlertDay && draftAlertDay !== draftDay
      ? `${formatDay(draftAlertDay, 'weekdayDate')}, ${timeLabel(draftAlertDay, draftTime)}`
      : timeLabel(draftDay, draftTime)
    : t('eventCard.noAlert');
  const alertDateValue =
    alertInputDay && alertInputDay !== draftDay
      ? formatDay(alertInputDay, 'weekdayDate')
      : t('taskReminder.onDueDate');
  const backFromCurrent = () => {
    if (screen === 'alertDate') setScreen('alert');
    else if (screen === 'start') setScreen(startFrom);
    else if (screen === 'alert') setScreen(alertFrom);
    else if (screen === 'repeat') setScreen(repeatFrom);
    else setScreen('quick');
  };

  return (
    <OptionsMenu
      anchorRef={anchorRef}
      label={t('noteOptionsMenu.schedule')}
      view={screen}
      onClose={onClose}
      onEscape={screen === 'quick' ? onClose : backFromCurrent}
      className="w-72"
    >
      {screen === 'quick' && (
        <>
          <div className="flex items-center justify-between gap-2 px-4 py-2.5">
            <span className="inline-flex items-center gap-2 text-body font-semibold text-pn">
              <CalendarBlank className="shrink-0 text-accent" aria-hidden="true" />
              <span>{t('noteOptionsMenu.schedule')}</span>
            </span>
            <CloseButton onClick={onClose} />
          </div>

          <Group>
            {datePresets.map((p) => {
              const Icon = p.key === 'today' ? Sun : CalendarBlank;
              const label =
                p.key === 'nextWeek'
                  ? t('monthGrid.nextWeek')
                  : taskReminderDayLabel(p.day, todayIso);
              const weekday = formatDay(p.day, 'weekdayShort');
              const right = draftTime && !draftAlertDay ? `${weekday}, ${timeLabel(p.day, draftTime)}` : weekday;
              return (
                <ActionItem
                  key={p.key}
                  label={label}
                  icon={<Icon aria-hidden="true" />}
                  value={right}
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
              onClick={() => openStartFrom('quick')}
            />
            <ActionItem
              label={t('taskReminder.dueDate')}
              icon={<CalendarPlus aria-hidden="true" />}
              value={current ? formatDay(draftDay, 'weekdayDate') : undefined}
              chevron
              onClick={() => setScreen('custom')}
            />
            <ActionItem
              label={t('alerts.label')}
              icon={<BellSimple aria-hidden="true" />}
              value={alertValue}
              pro={showPro && !draftTime}
              chevron
              onClick={() => openAlertFrom('quick')}
            />
            <ActionItem
              label={t('repeat.label')}
              icon={<RepeatGlyph aria-hidden="true" />}
              value={draftRepeat ? formatTaskRepeatLabel(draftRepeat, t) : t('repeat.never')}
              chevron
              onClick={() => openRepeatFrom('quick')}
            />
          </Group>

          {current && (
            <Group>
              <ActionItem
                label={t('taskReminder.remove')}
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
            <Button action="save" onClick={applyCustomDate} className="w-full justify-center" />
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
                  if (!current && alertFrom === 'quick') {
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
                <div className="flex items-center gap-3 px-4 py-1.5 text-body text-pn">
                  <Clock className="shrink-0 text-accent" aria-hidden="true" />
                  <span className="flex-1 min-w-0 truncate">{t('quickAdd.syntax.time.label')}</span>
                  <TimeInput
                    day={alertInputDay ?? draftDay}
                    value={alertInputTime}
                    label={t('quickAdd.syntax.time.label')}
                    onCommit={(v) => { if (v) setAlertInputTime(v); }}
                    onDraft={setTypedTime}
                    className="w-[6.75rem] h-8 rounded-md border border-divider bg-track ps-2.5 text-body text-pn tabular-nums focus:border-accent outline-none"
                  />
                </div>
              </Group>
              <div className="px-4 py-2.5">
                <Button
                  action="save"
                  onClick={() => applyAlert(alertInputDay, resolvedAlertTime())}
                  className="w-full justify-center"
                />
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
                setAlertInputDay(day === draftDay ? undefined : day);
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
                  label={p.label}
                  icon={active ? <Check aria-hidden="true" /> : <span className="inline-block w-4" />}
                  onClick={() => pickRepeatPreset(p.value)}
                />
              );
            })}
          </Group>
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
        </>
      )}
    </OptionsMenu>
  );
}
