import { useTranslation } from 'react-i18next';
import type { LocalNote } from './db';
import { CalendarBlank, Pill } from './icons';
import { Badge } from './ui';
import { MoodMark } from './moodMark';
import { checkInEntry, moodWord, useCheckInSkipped } from './checkIn';
import { historyDaysOf, medicationRowsOn, takenOfRows } from './medicationDoses';
import { useTrackerHistory } from './trackerLastLogged';
import { useToday } from './ListGroupHeader';
import { formatDay } from './intlFormat';
import { ListFoldRow, deviceFold } from './ListFoldRow';
import type { JournalTrackerData, MedicationTemplate } from './trackerTypes';

// Folded by default, on this device only, like the cards' own switches.
const todayFold = deviceFold('todayOpen');

/** Whether the Today row is open on this device: one answer for every list that draws it. */
export function useTodayOpen(): boolean {
  return todayFold.useOpen();
}

/** What the folded row says about today, and what it reads to say it. */
export type TodayCards = {
  /** The check-in card is in this list. */
  checkIn: boolean;
  /** The medication card is in this list. */
  medication: boolean;
  /** The calendar card is in this list. */
  calendar: boolean;
  notes: readonly LocalNote[];
  isGated: (n: LocalNote) => boolean;
  medications: MedicationTemplate[];
};

/**
 * The Today row of All, Notes and Tasks: the check-in card, the medication card
 * and the week calendar behind one line, so the list starts with its items. Folded,
 * the line says what each card would: the mood logged (or "Check-in" while
 * none is), the doses taken, the date. A click opens the cards in place, as
 * they always were, and the row stays as their header. Journals keeps the
 * cards open: there they are the pillar's own.
 * Spec: docs/internal/design/ui-patterns.md section 216
 */
export function TodayRow({ cards, open, grid }: { cards: TodayCards; open: boolean; grid: boolean }) {
  const { t } = useTranslation('shell');
  const today = useToday();
  const skipped = useCheckInSkipped(today);
  const entry = checkInEntry(cards.notes, today);
  // An entry behind its PIN or set read-only is never read here, as on the cards.
  const guarded = !!entry && (cards.isGated(entry) || entry.locked === 1);
  const trackers = entry && !guarded ? (entry.trackers as JournalTrackerData | undefined) : undefined;
  const mood = typeof trackers?.mood === 'number' ? trackers.mood : null;
  const history = useTrackerHistory();
  const rows = cards.medication ? medicationRowsOn(cards.medications, trackers?.medications, today, historyDaysOf(history), today) : [];
  const doses = takenOfRows(rows, trackers?.medications);
  return (
    <ListFoldRow label={t('backfillPopover.today')} open={open} onToggle={() => todayFold.set(!open)} grid={grid} bar={!grid} summary="start">
      {cards.checkIn && !skipped && (
        mood !== null
          ? <Badge icon={<MoodMark mood={mood} size={14} />}>{moodWord(mood)}</Badge>
          : <Badge tone="info">{t('dashboard.w.checkIn.name')}</Badge>
      )}
      {rows.length > 0 && (
        <Badge icon={<Pill aria-hidden="true" />}>{doses.expected > 0 ? `${doses.taken}/${doses.expected}` : t('trackers:labels.medication')}</Badge>
      )}
      {cards.calendar && <Badge icon={<CalendarBlank aria-hidden="true" />}>{formatDay(today, 'dayMonth')}</Badge>}
    </ListFoldRow>
  );
}
