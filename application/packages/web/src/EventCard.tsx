import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, BellSimple, CaretDown, CaretUp, Clock, Repeat as RepeatGlyph } from './icons';
import { ProMark, Switch } from './ui';
import { formatDay } from './intlFormat';
import { timeLabel } from './JournalCalendar';
import { TimeInput } from './TimeInput';
import { dayNumber, defaultEventTimes, shiftDay, type Schedule, type ScheduleEdit } from './schedule';
import { alertsSummary, describeRepeat, formatDuration } from './scheduleText';
import { typeGlyph } from './NoteRow';

/**
 * The schedule of an event, drawn above its body: a date tile, inline Start
 * and End time pickers with an All day toggle (and a direct Add time trigger
 * while all day), plus chips for repeat, alerts and multi-day end. The date
 * tile and chips open the Date & reminders view of the "..." menu on the row
 * they name, while time and All day edits apply straight from the card.
 *
 * On a phone the card folds to one line once the event has text, or while the
 * keyboard is up, so the body keeps the screen; the line opens it again. A
 * wider pane always shows the whole card.
 */

export type ScheduleRow = 'main' | 'ends' | 'repeat' | 'alerts';

type Props = {
  schedule: Schedule;
  /** The day shown: the occurrence a repeating event was opened on. */
  day: string;
  /** The event has text, or the phone keyboard is up. */
  fold: boolean;
  alertsUnlocked: boolean;
  showPro: boolean;
  onOpen: (row: ScheduleRow) => void;
  /** Direct schedule write (times, All day) through the calendar's series-aware handler. */
  onEdit?: (edit: ScheduleEdit) => void;
  onUpgrade: () => void;
};

const CHIP = 'inline-flex items-center gap-1.5 h-7 max-w-full px-2.5 rounded-md border text-small font-medium transition-colors';
const CHIP_SET = `${CHIP} border-divider text-pn-soft hover:border-accent/50 hover:text-pn`;
const CHIP_OFF = `${CHIP} border-dashed border-pn-muted/50 text-pn-muted hover:border-pn-muted hover:text-pn-soft`;
const CHIP_ADD = `${CHIP} border-dashed border-accent/60 bg-accent/10 text-accent hover:border-accent hover:bg-accent/15`;
const TIME_BOX = 'w-[6.75rem] h-8 rounded-md border border-divider bg-track ps-2.5 text-body font-semibold text-pn tabular-nums focus:border-accent outline-none';

export function EventCard({ schedule: s, day, fold, alertsUnlocked, showPro, onOpen, onEdit, onUpgrade }: Props) {
  const { t } = useTranslation(['shell', 'trackers']);
  // null follows `fold`; a tap on the line or the caret takes over for this note.
  const [open, setOpen] = useState<boolean | null>(null);
  const folded = open === null ? fold : !open;
  const tone = typeGlyph('event').color;
  const len = s.end ? dayNumber(s.end) - dayNumber(s.day) : 0;
  const endDay = len > 0 ? shiftDay(day, len) : null;
  const times = s.time
    ? (s.timeEnd ? `${timeLabel(day, s.time)} - ${timeLabel(day, s.timeEnd)}` : timeLabel(day, s.time))
    : t('calendar.allDay');
  const length = formatDuration(s.time, s.timeEnd);
  const month = formatDay(day, 'monthShort');
  const weekday = formatDay(day, 'weekdayShort');
  const when = `${formatDay(day, 'weekdayDate')}${endDay ? ` - ${formatDay(endDay, 'weekdayDate')}` : ''}`;
  const openAlerts = () => (alertsUnlocked ? onOpen('alerts') : onUpgrade());

  return (
    <div className="mx-4 sm:mx-6 mt-1 mb-3">
      {/* The folded line: phones only. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={false}
        aria-label={t('eventCard.show', { when: `${when}, ${times}` })}
        className={`${folded ? 'flex' : 'hidden'} sm:hidden w-full min-w-0 items-center gap-2 border-s-[3px] border-current ps-2.5 py-1 text-compact text-start ${tone}`}
      >
        <span className="shrink-0">{formatDay(day, 'weekdayDate')}</span>
        <span className="min-w-0 truncate text-pn tabular-nums">{times}</span>
        <CaretDown aria-hidden="true" className="ms-auto shrink-0 text-pn-muted" />
      </button>

      <div className={`${folded ? 'hidden sm:flex' : 'flex'} items-start gap-3 sm:gap-4 rounded-e-md border border-s-[3px] border-divider bg-surface-2/60 p-3 ${tone} [border-inline-start-color:currentColor]`}>
        <button
          type="button"
          onClick={() => onOpen('main')}
          aria-label={`${t('noteOptionsMenu.schedule')}: ${when}, ${times}`}
          className="hidden sm:flex shrink-0 w-14 flex-col items-center rounded-md border border-divider py-1 leading-tight hover:border-accent/50 transition-colors"
        >
          <span className="text-meta font-medium uppercase">{month}</span>
          <span className="text-display font-semibold text-pn tabular-nums">{Number(day.slice(8, 10))}</span>
          <span className="text-meta text-pn-muted">{weekday}</span>
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2 sm:hidden mb-1.5">
            <button
              type="button"
              onClick={() => onOpen('main')}
              className="min-w-0 flex-1 text-start text-compact font-medium rounded-sm hover:opacity-80"
            >
              {when}
            </button>
            {fold && (
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-expanded={true}
                aria-label={t('eventCard.hide')}
                className="shrink-0 -m-1 p-1 text-pn-muted hover:text-pn"
              >
                <CaretUp aria-hidden="true" />
              </button>
            )}
          </div>

          {onEdit ? (
            <div className="flex flex-wrap items-center gap-2 text-pn">
              {s.time ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <TimeInput
                    day={day}
                    value={s.time}
                    label={t('noteOptionsMenu.starts')}
                    onCommit={(time) => onEdit({ time })}
                    className={TIME_BOX}
                    clearable
                  />
                  <ArrowRight aria-hidden="true" className="shrink-0 text-pn-muted" />
                  <TimeInput
                    day={day}
                    value={s.timeEnd}
                    durationFrom={s.time}
                    label={t('noteOptionsMenu.endsAt')}
                    onCommit={(timeEnd) => onEdit({ timeEnd })}
                    className={TIME_BOX}
                    clearable
                  />
                  {length && <span className="ms-1 text-compact text-pn-muted tabular-nums">{length}</span>}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onEdit(defaultEventTimes())}
                  className={CHIP_ADD}
                >
                  <Clock aria-hidden="true" className="shrink-0" />
                  <span>{t('trackers:medication.addTimeShort')}</span>
                </button>
              )}
              <Switch
                label={t('calendar.allDay')}
                checked={!s.time}
                onChange={(allDay) => onEdit(allDay ? { time: null } : defaultEventTimes())}
                className="ms-auto !gap-2"
                labelClassName="text-compact font-medium text-pn-soft"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onOpen('main')}
              className="min-w-0 text-start rounded-sm hover:opacity-80"
            >
              <span className="block text-title font-semibold text-pn tabular-nums">
                {times}
                {length && <span className="ms-2 text-body font-normal text-pn-muted">{length}</span>}
              </span>
            </button>
          )}

          {endDay && (
            <button
              type="button"
              onClick={() => onOpen('ends')}
              className="hidden sm:block mt-1 text-compact text-pn-soft hover:text-pn text-start"
            >
              {t('eventCard.until', { day: formatDay(endDay, 'weekdayDate') })}
            </button>
          )}

          <div className="mt-2 flex flex-wrap gap-1.5">
            <button type="button" onClick={() => onOpen('repeat')} className={s.repeat ? CHIP_SET : CHIP_OFF}>
              <RepeatGlyph aria-hidden="true" className="shrink-0" />
              <span className="truncate">{s.repeat ? describeRepeat(s.repeat, s.day, t) : t('repeat.never')}</span>
            </button>
            <button type="button" onClick={openAlerts} className={alertsUnlocked && s.alerts?.length ? CHIP_SET : CHIP_OFF}>
              <BellSimple aria-hidden="true" className="shrink-0" />
              <span className="truncate">{alertsUnlocked && s.alerts?.length ? alertsSummary(s.alerts, day, t) : t('eventCard.noAlert')}</span>
              {showPro && <ProMark />}
            </button>
            {!endDay && (
              <button type="button" onClick={() => onOpen('ends')} className={CHIP_OFF}>
                <ArrowRight aria-hidden="true" className="shrink-0" />
                <span className="truncate">{t('eventCard.endsLater')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
