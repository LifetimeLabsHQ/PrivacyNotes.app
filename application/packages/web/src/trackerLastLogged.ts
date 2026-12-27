import { onSessionWipe } from './localKey';
import { useSyncExternalStore } from 'react';
import type { LocalNote } from './db';
import { journalDateOf } from './notesViewUtils';
import { createListeners } from './listeners';
import { historyDaysOf } from './medicationDoses';
import type { JournalTrackerData } from './trackerTypes';

/**
 * The last value a person logged for a number, so an empty panel starts from it: the stepper shows it as its
 * starting number, and minus or plus move from there. Nothing is written until the person taps or types. One
 * store for every number panel; the notes view writes the history, newest day first.
 */

let history: readonly JournalTrackerData[] = [];
const { subscribe, notify } = createListeners();

onSessionWipe(() => setTrackerHistory([]));

/** The tracker values of the journal entries in `notes`, newest day first.
 *  An entry behind its PIN gives nothing, or an open entry would show its
 *  value. */
export function trackerHistoryOf(notes: readonly LocalNote[], isGated: (n: LocalNote) => boolean): JournalTrackerData[] {
  const rows = notes
    .filter((n) => n.type === 'journal' && n.trackers && !isGated(n))
    .map((n) => ({ day: journalDateOf(n) ?? '', n, data: n.trackers as JournalTrackerData }))
    .sort((a, b) => a.day < b.day ? 1 : a.day > b.day ? -1 : 0);
  // The stepper needs list order within a day. Only dose ties use journal
  // creation order, and a repeated dose counts once toward supply.
  const owners = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!row.day || !row.data.medications?.length) continue;
    const group = owners.get(row.day);
    if (group) group.push(row);
    else owners.set(row.day, [row]);
  }
  for (const group of owners.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => journalOrder(a.n, b.n));
    const logs = historyDaysOf(group.map(({ data }) => data))[0]?.logs;
    for (const row of group) {
      row.data = { ...row.data, medications: row === group[0] && logs ? [...logs] : undefined };
    }
  }
  return rows.map(({ data }) => data);
}

export function journalOrder(a: LocalNote, b: LocalNote): number {
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The tracker values of the live journal entries, newest day first. */
export function setTrackerHistory(next: readonly JournalTrackerData[]): void {
  history = next;
  notify();
}

/** The newest value `read` finds in `days`, in the unit `read` returns. */
export function lastLogged(
  days: readonly JournalTrackerData[],
  read: (d: JournalTrackerData) => number | undefined,
): number | undefined {
  for (const d of days) {
    const v = read(d);
    if (v !== undefined && Number.isFinite(v)) return v;
  }
  return undefined;
}

/** `lastLogged` over the current history, kept current. */
export function useLastLogged(read: (d: JournalTrackerData) => number | undefined): number | undefined {
  const days = useSyncExternalStore(subscribe, () => history);
  return lastLogged(days, read);
}

/** The whole history, kept current: the Meds pill counts the supply from it. */
export function useTrackerHistory(): readonly JournalTrackerData[] {
  return useSyncExternalStore(subscribe, () => history);
}
