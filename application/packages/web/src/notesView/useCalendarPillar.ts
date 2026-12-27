import { useCallback, useRef, useState } from 'react';
import { requestLeaveVaultEdit } from '../editorMergeGuard';
import { toLocalIso } from '../intlFormat';
import type { View } from '../views';
import { useToday } from '../ListGroupHeader';
import { startCount, type DayCountState } from '../dayCount';

/** The three layouts of the Calendar pillar's editor pane. */
export type CalendarMode = 'day' | 'week' | 'month';

const MODE_KEY = 'privacynotes.calendarView';

function readMode(): CalendarMode {
  try {
    const v = localStorage.getItem(MODE_KEY);
    if (v === 'day' || v === 'week' || v === 'month') return v;
  } catch {
    // Storage refused (a private window): the month.
  }
  return 'month';
}

/**
 * The Calendar pillar's state, kept in the shell so an item opened from the
 * calendar and closed with Back returns to the same month, view and scroll:
 * the focused day, the layout (device-local, like the screen it is about),
 * the occurrence an open repeating item was opened on, and the hour grid's
 * scroll. The occurrence is kept with the id it was opened for and reads as
 * none while another item is selected: the quick switcher and a note-link
 * select an item without `openItem`, and a Delete or a schedule edit there
 * must never act at the day of the item opened before.
 */
export function useCalendarPillar({ view, selectedId, setSelectedId, selectView }: {
  view: View;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  selectView: (view: View) => Promise<void> | void;
}) {
  const [mode, setModeState] = useState<CalendarMode>(readMode);
  const today = useToday();
  const [focus, setFocus] = useState(today);
  // A pillar left on today moves on with it at midnight and when the app
  // comes back, so a new event does not take yesterday (#693). A day the
  // person went to stays.
  const [focusToday, setFocusToday] = useState(today);
  if (focusToday !== today) {
    setFocusToday(today);
    if (focus === focusToday) setFocus(today);
  }
  const [opened, setOpened] = useState<{ id: string; day: string } | null>(null);
  // Another selection ends it, so coming back by another route does not revive it.
  if (opened && opened.id !== selectedId) setOpened(null);
  const occurrence = opened && opened.id === selectedId ? opened.day : null;
  const hourScroll = useRef<number | null>(null);
  // Bumped whenever Today is pressed (button or shortcut), so the agenda
  // scrolls back to today even if `focus` is already today (#867).
  const [todaySignal, setTodaySignal] = useState(0);

  const goToday = useCallback(() => {
    setFocus(toLocalIso(new Date()));
    setTodaySignal((n) => n + 1);
  }, []);

  const setMode = useCallback((next: CalendarMode) => {
    setModeState(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // Storage refused: the choice holds for this page only.
    }
  }, []);

  /** Opens an item in place of the calendar, remembering which occurrence. */
  const openItem = useCallback((id: string, occ?: string) => {
    setOpened(occ ? { id, day: occ } : null);
    setSelectedId(id);
  }, [setSelectedId]);

  /** Back to the calendar, as it was. */
  const back = useCallback(() => {
    setOpened(null);
    setSelectedId(null);
  }, [setSelectedId]);

  // Discard and Cancel apply to the whole jump, including focus and day count.
  const jump = useCallback(async (show: () => void) => {
    const proceed = async () => {
      show();
      await selectView('calendar');
      setSelectedId(null);
    };
    if (!requestLeaveVaultEdit(() => void proceed())) await proceed();
  }, [selectView, setSelectedId]);

  /** The pillar at a day's month (the card's expand button). With `mark`
   *  (the switcher's "Go to day"), the day pulses and takes the keyboard
   *  focus, so the eye and the arrow keys start there. */
  const openAt = useCallback((day: string, opts: { mark?: boolean } = {}) => jump(() => {
    setFocus(day);
    if (opts.mark) markDay(day);
  }), [jump]);

  /** The day a new event takes: the focused one in the pillar, else today. */
  const newDay = useCallback(() => (view === 'calendar' ? focus : toLocalIso(new Date())), [view, focus]);

  // The day counter (#815): its days, and whether the end day counts too
  // ("Include the end day"). Kept here, so the day menu and Ninja can start it, and Back
  // from an item finds it as it was. The "both" choice outlives a count.
  const [count, setCount] = useState<DayCountState | null>(null);
  const [countBoth, setCountBoth] = useState(false);

  /** The pillar with the counter from `from`, to `to` when given, at `to`'s month (Ninja's count row). */
  const openCount = useCallback((from: string, to: string | null = null) => jump(() => {
    setCount(startCount(from, to));
    if (to) setFocus(to);
  }), [jump]);

  return { mode, setMode, focus, setFocus, todaySignal, goToday, occurrence, openItem, back, openAt, newDay, hourScroll, count, setCount, countBoth, setCountBoth, openCount };
}

export type CalendarPillar = ReturnType<typeof useCalendarPillar>;

/** How long the day's pulse runs: the jump-to-file flash, `pn-file-flash` in index.css. */
const DAY_FLASH_MS = 1700;

/**
 * Pulse every cell of `day` the calendar draws (the pane's grid and the
 * list's small month) and focus the pane's, once the view has drawn them.
 * A second try covers a view that mounts late, as a lazy pane does.
 */
function markDay(day: string, tries = 2): void {
  window.setTimeout(() => {
    const cells = [...document.querySelectorAll<HTMLElement>(`[data-day="${day}"]`)];
    if (!cells.length) {
      if (tries > 1) markDay(day, tries - 1);
      return;
    }
    for (const cell of cells) {
      cell.classList.remove('pn-day-flash');
      void cell.offsetWidth;
      cell.classList.add('pn-day-flash');
      window.setTimeout(() => cell.classList.remove('pn-day-flash'), DAY_FLASH_MS);
    }
    (cells.find((c) => c.closest('[data-pane="editor"], main')) ?? cells[cells.length - 1])!.focus({ preventScroll: false });
  }, tries > 1 ? 50 : 300);
}
