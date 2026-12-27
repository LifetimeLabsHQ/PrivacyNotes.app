import { useMemo, useSyncExternalStore } from 'react';
import { credentialKey } from './demo';
import type { DayIndex, DayKind } from './notesViewUtils';

/** Every calendar kind in legend order, shared by the grid and the list view. */
export const CALENDAR_KINDS: readonly DayKind[] = ['event', 'note', 'task', 'journal', 'contact', 'vault'];

// The legend also controls scheduled tasks without a list document.
export function calendarKindLabel(kind: DayKind) {
  return kind === 'task' ? 'tagsRail.tasks' : `calendar.kinds.${kind}` as const;
}

/** Filter a `DayIndex` by the legend's hidden kinds. Returns `index` unchanged when nothing is hidden. */
export function filterDayIndex(index: DayIndex, hiddenKinds: ReadonlySet<DayKind>): DayIndex {
  if (hiddenKinds.size === 0) return index;
  return {
    has: (day) => index.has(day) && index.entriesOf(day).some((e) => !hiddenKinds.has(e.kind)),
    entriesOf: (day) => index.entriesOf(day).filter((e) => !hiddenKinds.has(e.kind)),
    ...(index.datedDays ? { datedDays: index.datedDays } : {}),
  };
}

/**
 * The Calendar legend's two device-local lists, one store each over one
 * helper: the item types the legend hides, and the trackers it shows on the
 * days. Comma lists in localStorage, never synced.
 */
function deviceList(base: string) {
  const key = credentialKey(base);
  const listeners = new Set<() => void>();
  const read = (): string => {
    try {
      return localStorage.getItem(key) ?? '';
    } catch {
      return '';
    }
  };
  const set = (items: readonly string[]) => {
    try {
      if (items.length) localStorage.setItem(key, items.join(','));
      else localStorage.removeItem(key);
    } catch {
      // Storage refused: the list resets on the next load.
    }
    listeners.forEach((l) => l());
  };
  const useRaw = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, read);
  return { read, set, useRaw };
}

const hiddenKinds = deviceList('privacynotes.calendarHiddenKinds');
const shownTrackers = deviceList('privacynotes.calendarTrackers');
const wellnessMark = deviceList('privacynotes.calendarWellness');

export function readHiddenKinds(): DayKind[] {
  return hiddenKinds.read().split(',').filter(Boolean) as DayKind[];
}

export function useHiddenKinds(): Set<DayKind> {
  const raw = hiddenKinds.useRaw();
  return useMemo(() => new Set(raw.split(',').filter(Boolean) as DayKind[]), [raw]);
}
export function setHiddenKinds(kinds: readonly DayKind[]): void {
  hiddenKinds.set(kinds);
}

export function readCalendarTrackers(): string[] {
  return shownTrackers.read().split(',').filter(Boolean);
}

/** The trackers the Calendar shows on its days, in the order they were switched on. */
export function useCalendarTrackers(): string[] {
  const raw = shownTrackers.useRaw();
  return useMemo(() => raw.split(',').filter(Boolean), [raw]);
}
export function setCalendarTrackers(ids: readonly string[]): void {
  shownTrackers.set([...new Set(ids)]);
}

/** Whether Calendar shows one calm wellness mark per tracked/health-synced day
 *  when no specific trackers are pinned (default ON; stored as '0' when off). */
export function readCalendarWellness(): boolean {
  return wellnessMark.read() !== '0';
}
export function useCalendarWellness(): boolean {
  return wellnessMark.useRaw() !== '0';
}
export function setCalendarWellness(on: boolean): void {
  wellnessMark.set(on ? [] : ['0']);
}
