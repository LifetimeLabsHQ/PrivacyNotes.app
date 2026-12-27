import { answeredHabitIds, customHabitsNow, habitLabel, isWatchHabit } from './habitList';
import { createContext, useSyncExternalStore } from 'react';
import i18n from './i18n';
import { isDemoMode } from './demo';
import type { LocalNote } from './db';
import { isCheckIn, journalDateOf } from './notesViewUtils';
import { toLocalIso } from './intlFormat';
import { createListeners } from './listeners';
import { shiftDay } from './schedule';
import type { ReminderItem } from './reminders';
import {
  EMOTION_TAGS,
  MOOD_ANCHORS,
  bloodPressureText,
  hasBloodPressure,
  hasLoggedTrackers,
  hasManualTrackers,
  weightToDisplay,
  type ActivityLevel,
  type BuiltinTrackerId,
  type FactorDef,
  type JournalTrackerData,
  type MedicationLogEntry,
  type SleepQuality,
  type TrackerSettings,
} from './trackerTypes';
import { historyDaysOf } from './medicationDoses';
import { journalOrder } from './trackerLastLogged';
import { moodAnchor } from './moodMark';
import { bloodGlucoseText, caffeineText, hoursText, waterText, type TrackerUnits } from './trackerExport';

/**
 * The daily check-in: which entry a day's check-in writes to,
 * how its values read on one line, the device-local "Skip today", and the
 * device-local daily reminder.
 */

/** The entry a check-in for `day` reads and writes: the newest live journal
 *  entry of that day that holds a mood, else the newest that holds any
 *  logged value, else the newest one. A second entry written that evening
 *  then takes the values of a day with none, and never hides a mood logged
 *  that morning from the card and the reminder. */
export function checkInEntry(notes: readonly LocalNote[], day: string): LocalNote | undefined {
  const best: (LocalNote | undefined)[] = [undefined, undefined, undefined];
  for (const n of notes) {
    if (n.type !== 'journal' || n.deleted !== 0 || n.trashed !== 0) continue;
    if (journalDateOf(n) !== day) continue;
    const trackers = n.trackers as Record<string, unknown> | undefined;
    const rank = typeof trackers?.mood === 'number' ? 0 : hasLoggedTrackers(trackers, false) ? 1 : 2;
    const held = best[rank];
    if (!held || journalOrder(n, held) > 0) best[rank] = n;
  }
  return best[0] ?? best[1] ?? best[2];
}

// History keeps list order within a day and counts the first copy only.
// A different journal can own the mood, even on a day with a counter.
export function counterEntry(
  listed: readonly LocalNote[], day: string, trackerId: string, isGated: (n: LocalNote) => boolean,
): LocalNote | undefined {
  return listed.find((n) => n.type === 'journal' && !n.deleted && !n.trashed && !n.archived &&
    journalDateOf(n) === day && !isGated(n) &&
    (n.trackers as JournalTrackerData | undefined)?.customTrackers?.some((c) => c.trackerId === trackerId))
    ?? checkInEntry(listed, day);
}

export type TrackerEdits = ReadonlyMap<string, (current: LocalNote) => JournalTrackerData>;

// The card shows a single day, but its dose edits belong to the journals
// that recorded them. Never copy another entry's list into the mood entry.
export function medicationDay(notes: readonly LocalNote[], day: string, isGated: (n: LocalNote) => boolean) {
  const entries = notes.filter((n) => n.type === 'journal' && !n.trashed && !n.deleted && !n.archived
    && journalDateOf(n) === day && Array.isArray(n.trackers?.medications) && !n.locked && !isGated(n)).sort(journalOrder);
  const data = entries.map((n) => n.trackers as JournalTrackerData);
  const logs = historyDaysOf(data)[0]?.logs;
  function edits(next: MedicationLogEntry[], fallback: string) {
    const before = new Map(logs?.map((l) => [l.medicationId, l]));
    const after = new Map(next.map((l) => [l.medicationId, l]));
    const targets = new Map<string, Map<string, MedicationLogEntry | undefined>>();
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const prev = before.get(id);
      const value = after.get(id);
      if (prev === value) continue;
      // A clear must remove all copies. A correction belongs to its source.
      const owners = !prev ? [fallback] : entries.filter((_, i) =>
        data[i]!.medications!.some((l) => value ? l === prev : l.medicationId === id)).map((n) => n.id);
      for (const owner of owners) {
        const changes = targets.get(owner) ?? new Map<string, MedicationLogEntry | undefined>();
        changes.set(id, value);
        targets.set(owner, changes);
      }
    }
    // Rebase just the tapped doses on the stored list so a queued tap
    // cannot discard unrelated doses logged while the card was open.
    const patches = new Map<string, (current: LocalNote) => JournalTrackerData>();
    for (const [owner, changes] of targets) {
      patches.set(owner, (current) => {
        const list = (current.trackers as JournalTrackerData | undefined)?.medications ?? [];
        const doses = new Map(list.map((l) => [l.medicationId, l]));
        for (const [id, value] of changes) {
          if (value) doses.set(id, value);
          else doses.delete(id);
        }
        return { medications: [...doses.values()] };
      });
    }
    return patches;
  }
  return { logs: logs && [...logs], edits };
}

/**
 * An existing textless check-in / health-sync entry for `day` that starting a
 * new journal entry should open and reuse instead of spawning a second note
 * for the same day. Locked or gated entries are never reused.
 */
export function reusableCheckInForDay(
  notes: readonly LocalNote[],
  day: string,
  isGated: (n: LocalNote) => boolean,
): LocalNote | undefined {
  const existing = checkInEntry(notes, day);
  if (!existing || !isCheckIn(existing)) return undefined;
  if (existing.locked === 1 || isGated(existing)) return undefined;
  return existing;
}

/**
 * The check-in run that ends today, and the last seven days. A check-in day is
 * a day whose entry holds a tracker value (the streaks plan's definition), so
 * a sleep-only day keeps the run. A PIN-guarded entry is not read.
 */
export function checkInStreak(
  notes: readonly LocalNote[],
  today: string,
  isGated: (n: LocalNote) => boolean,
): { run: number; week: boolean[] } {
  const days = new Set<string>();
  for (const n of notes) {
    if (n.type !== 'journal' || n.deleted !== 0 || n.trashed !== 0 || isGated(n)) continue;
    // Streaks count intentional check-ins, not passive phone health-sync days.
    if (!hasManualTrackers(n.trackers as Record<string, unknown> | undefined)) continue;
    const d = journalDateOf(n);
    if (d) days.add(d);
  }
  let run = 0;
  for (let d = today; days.has(d); d = shiftDay(d, -1)) run++;
  const week = Array.from({ length: 7 }, (_, i) => days.has(shiftDay(today, i - 6)));
  return { run, week };
}

/** The anchor word of a mood's band, capitalised to open a line: "Good"
 *  for a 7 or an 8. */
export function moodWord(mood: number): string {
  const anchor = moodAnchor(mood);
  const word = MOOD_ANCHORS[anchor] != null ? i18n.t(`trackers:mood.anchor.${anchor}`) : `${mood}/10`;
  return word.charAt(0).toLocaleUpperCase() + word.slice(1);
}

/** The units the check-in rows of a list print their numbers in. A context
 *  for the reason `chipFilter.ts` gives: the rows sit far below every list
 *  pane, and NotesView provides a value with a stable identity. */
export const CheckInUnitsContext = createContext<TrackerUnits>({});

/** Every built-in tracker included when summarizing a textless check-in row
 *  or Graph inspector card. Units override via `CheckInUnitsContext`. */
const SUMMARY_TRACKERS: TrackerSettings = {
  activeBuiltins: [
    'emotions', 'factors', 'habits', 'mindfulness', 'sleep', 'heartRate', 'hrv',
    'bloodPressure', 'bloodOxygen', 'respiratoryRate', 'bloodGlucose', 'activity',
    'energy', 'focus', 'pain', 'medication', 'steps', 'weight', 'bodyFat', 'water', 'caffeine',
  ],
  customTrackers: [],
  archivedMedications: [],
  habits: [],
  weightUnit: 'kg',
  waterUnit: 'glasses',
  caffeineUnit: 'cups',
  bloodGlucoseUnit: 'mgdL',
};

/** One-line summary of a textless check-in / health-sync journal entry. */
export function checkInSummary(
  data: JournalTrackerData,
  units: TrackerUnits = {},
): { mood: number | null; text: string } {
  const mood = typeof data.mood === 'number' ? data.mood : null;
  const parts = checkInParts(data, { ...SUMMARY_TRACKERS, ...units }, []);
  return { mood, text: [mood !== null ? moodWord(mood) : null, ...parts].filter(Boolean).join(' · ') };
}

/**
 * The values a day holds besides its mood, short and in the pill order: the
 * one-line summary of a folded card and of a check-in row. Only the trackers
 * switched on in the setup appear, as on the pills; custom trackers are left
 * out because their names are the person's and would crowd one line.
 */
export function checkInParts(data: JournalTrackerData, settings: TrackerSettings, factors: readonly FactorDef[]): string[] {
  const t = (k: string, o?: Record<string, unknown>) => i18n.t(`trackers:${k}`, o ?? {});
  const on = (id: BuiltinTrackerId) => settings.activeBuiltins.includes(id);
  const out: string[] = [];
  if (on('emotions') && data.emotions?.length) {
    const first = data.emotions[0]!;
    out.push(data.emotions.length === 1 && EMOTION_TAGS.some((e) => e.key === first)
      ? t(`emotions.tags.${first}`)
      : t('emotions.count', { count: data.emotions.length }));
  }
  if (on('factors') && data.factors?.length) {
    // Two names fit a line; past that, or without the list, the count.
    const names = data.factors.map((id) => factors.find((f) => f.id === id)?.name).filter((n): n is string => !!n);
    out.push(names.length > 0 && names.length <= 2 && names.length === data.factors.length
      ? names.join(', ')
      : t('factors.count', { count: data.factors.length }));
  }
  if (on('habits')) {
    const custom = customHabitsNow();
    const answered = answeredHabitIds(data.habits, custom);
    if (answered.length > 0) {
      // Only two names fit, and watched habits stay private on the summary line.
      const yes = answered.filter((id) => data.habits?.[id] === true);
      const nameable = yes.length > 0 && yes.length <= 2 && !yes.some((id) => isWatchHabit(id, custom));
      out.push(nameable
        ? yes.map((id) => habitLabel(id, custom)).join(', ')
        : t('habits.count', { yes: yes.length, total: answered.length }));
    }
  }
  if (on('sleep') && data.sleep) {
    const q = data.sleep.quality ? t(`sleep.quality.${data.sleep.quality as SleepQuality}`) : null;
    const h = data.sleep.hours != null ? hoursText(data.sleep.hours) : null;
    if (q && h) out.push(`${q} (${h})`);
    else if (q) out.push(q);
    else if (h) out.push(h);
  }
  if (on('heartRate') && data.heartRate != null) out.push(`${data.heartRate}${t('units.bpm')}`);
  if (on('hrv') && data.hrv != null) out.push(`${data.hrv} ${t('units.ms')}`);
  if (on('bloodPressure') && hasBloodPressure(data.bloodPressure)) out.push(`${bloodPressureText(data.bloodPressure)} ${t('units.mmHg')}`);
  if (on('bloodOxygen') && data.bloodOxygen != null) out.push(`${data.bloodOxygen}${t('units.percent')}`);
  if (on('respiratoryRate') && data.respiratoryRate != null) out.push(`${data.respiratoryRate} ${t('units.breathsPerMin')}`);
  if (on('bloodGlucose') && data.bloodGlucose != null) out.push(bloodGlucoseText(data.bloodGlucose, settings.bloodGlucoseUnit));
  if (on('activity') && data.activity) out.push(t(`activity.level.${data.activity as ActivityLevel}`));
  const scale = (id: 'energy' | 'focus' | 'pain', max: number) => {
    const v = data[id];
    if (on(id) && v != null) out.push(`${t(`labels.${id}`)} ${v}/${max}`);
  };
  scale('energy', 10);
  scale('focus', 10);
  scale('pain', 10);
  if (on('mindfulness') && data.mindfulness != null) out.push(`${data.mindfulness} ${t('units.min')}`);
  if (on('medication') && data.medications?.length) out.push(t('medication.takenCount', { count: data.medications.filter((m) => m.status === 'taken').length }));
  if (on('steps') && data.steps != null) out.push(`${data.steps} ${t('units.steps', { count: data.steps })}`);
  if (on('weight') && data.weight != null) out.push(`${weightToDisplay(data.weight, settings.weightUnit)}${t(`units.${settings.weightUnit}`)}`);
  if (on('bodyFat') && data.bodyFat != null) out.push(`${data.bodyFat}${t('units.percent')}`);
  if (on('water') && data.water != null) out.push(waterText(data.water, settings.waterUnit));
  if (on('caffeine') && data.caffeine != null) out.push(caffeineText(data.caffeine, settings.caffeineUnit));
  return out;
}

// ------------------------------------------------------------------
// Skip today: this device only, until the next local day.
// ------------------------------------------------------------------

function skipKey(): string {
  return isDemoMode() ? 'privacynotes.demo.checkInSkipped' : 'privacynotes.checkInSkipped';
}
const { subscribe, notify } = createListeners();
/** The skip when storage refuses it (a private window): this page only. */
let pageSkip: string | null = null;
function readSkipped(): string | null {
  try {
    return localStorage.getItem(skipKey()) ?? pageSkip;
  } catch {
    return pageSkip;
  }
}

/** Whether the card is skipped for `today` on this device. A skip of an
 *  earlier day has lapsed, so the card comes back at midnight by itself. */
export function useCheckInSkipped(today: string): boolean {
  return useSyncExternalStore(subscribe, readSkipped) === today;
}

/** Skip the card for today, or bring it back (`false`). */
export function setCheckInSkipped(on: boolean): void {
  pageSkip = on ? toLocalIso(new Date()) : null;
  try {
    if (on) localStorage.setItem(skipKey(), toLocalIso(new Date()));
    else localStorage.removeItem(skipKey());
  } catch {
    // Storage refused (a private window): `pageSkip` holds it for this page.
  }
  notify();
}

// ------------------------------------------------------------------
// The daily reminder: this device only, one time per day, off by default.
// ------------------------------------------------------------------

/** The item id the reminder rings under. Never a note id. */
export const CHECK_IN_REMINDER_ID = 'check-in';
/** The time the first switch-on takes. */
export const DEFAULT_CHECK_IN_TIME = '20:00';

function reminderKey(): string {
  return isDemoMode() ? 'privacynotes.demo.checkInReminder' : 'privacynotes.checkInReminder';
}
const reminderListeners = createListeners();
/** The time when storage refuses it (a private window): this page only. */
let pageReminder: string | null = null;
function readReminder(): string | null {
  try {
    const v = localStorage.getItem(reminderKey()) ?? pageReminder;
    return v && /^\d\d:\d\d$/.test(v) ? v : null;
  } catch {
    return pageReminder;
  }
}

/** The reminder time of this device, `HH:MM`, or null while it is off. */
export function useCheckInReminder(): string | null {
  return useSyncExternalStore(reminderListeners.subscribe, readReminder);
}

/** Set the time, or switch the reminder off (`null`). */
export function setCheckInReminder(time: string | null): void {
  pageReminder = time;
  try {
    if (time) localStorage.setItem(reminderKey(), time);
    else localStorage.removeItem(reminderKey());
  } catch {
    // Storage refused (a private window): `pageReminder` holds it for this page.
  }
  reminderListeners.notify();
}

/**
 * The reminder as one item of the device's reminder plan (useReminders.tsx):
 * every day at `time`, from today, or from tomorrow once today is `done`
 * (its entry holds a mood, or the day was skipped). The plan drops a time
 * that passed by itself, and the key of a day survives a re-plan.
 */
export function checkInReminderItem(time: string, today: string, done: boolean): ReminderItem {
  return {
    id: CHECK_IN_REMINDER_ID,
    schedule: { day: done ? shiftDay(today, 1) : today, time, repeat: { every: 'day', interval: 1 }, alerts: [{ before: 0 }] },
    title: '',
    gated: false,
  };
}

/** Whether a day's entry holds a mood. One behind a gate counts as none:
 *  the card never reads it either. The skip is `useCheckInSkipped`. */
export function checkInLogged(notes: readonly LocalNote[], day: string, isGated: (n: LocalNote) => boolean): boolean {
  const entry = checkInEntry(notes, day);
  if (!entry || isGated(entry)) return false;
  return typeof (entry.trackers as { mood?: unknown } | undefined)?.mood === 'number';
}

/** The gate of a check-in's own reads and writes against the whole store:
 *  only the entry's own PIN-protect hides it. A shut Journals section takes
 *  the write (spec section 8) and counts as logged for the reminder. */
export function checkInOwnGate(isNoteLocked: (n: LocalNote) => boolean): (n: LocalNote) => boolean {
  return (n) => n.pinProtected === 1 && isNoteLocked(n);
}

/** What the check-in and medication cards read: the listed notes, and while
 *  Journals is shut, `day`'s entry from the whole live `store`. The card
 *  draws a gated entry as its lock, never its values, and no other day of
 *  the shut section joins (its calendar dots stay out). */
export function checkInCardNotes(listed: readonly LocalNote[], store: readonly LocalNote[], day: string): readonly LocalNote[] {
  if (listed === store) return listed;
  const entry = checkInEntry(store, day);
  return entry && !listed.includes(entry) ? [...listed, entry] : listed;
}
