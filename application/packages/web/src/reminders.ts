import { useEffect, useSyncExternalStore } from 'react';
import { toLocalIso } from './intlFormat';
import { isLocalIsoDay } from './notesViewUtils/journalDates';
import { isDemoMode } from './demo';
import { readJson, writeJson } from './localStore';
import { dayNumber, lastOccurrence, nextOccurrence, occurrencesOf, shiftDay, type Alert, type Schedule } from './schedule';

/**
 * Calendar reminders, planned per device: a phone hands the soonest 64 to the
 * OS so they ring while the app is closed; others keep a timer. Only
 * notesView/useReminders.tsx schedules or cancels (`cancelDeviceReminders`).
 */

/** The iOS limit of pending local notifications; the plan never holds more. */
export const MAX_PLANNED = 64;
/** A snooze, in minutes. */
const SNOOZE_MINUTES = 10;
/** An alert this late still fires: a timer or a wake-up can run a little behind. */
const GRACE_MS = 60_000;
/** How far ahead the plan looks for occurrences. */
const HORIZON_DAYS = 400;

/** One item that can ring: its schedule, and what a reminder may show. */
export type ReminderItem = {
  id: string;
  schedule: Schedule;
  title: string;
  /** The folder name, the reminder's second line. */
  folder?: string;
  /** Behind its PIN right now: the reminder shows "Reminder" and the time. */
  gated: boolean;
  /** A contact's birthday. Its days come from `birthdayIn`, not from the
   *  schedule, which carries only the alerts. */
  birthday?: { month: number; day: number };
  /** A vault item expiration reminder: stays generic by default unless the
   *  user opts out of privacy-respecting Vault reminders. */
  vaultExpiry?: boolean;
  /** A task list note's own schedule reminder, governed by the Tasks chip in
   *  Settings > Calendar > Show titles in reminders. */
  taskList?: boolean;
  alarmRevision?: string;
};

/** One alert the device is to fire. `key` is stable: item, occurrence, offset. */
export type PlannedAlert = {
  key: string;
  /** The 31-bit id the OS takes, derived from `key`. */
  nid: number;
  itemId: string;
  /** The day the occurrence starts. */
  occurrence: string;
  /** When it fires, in ms since the epoch. */
  at: number;
  /** When the occurrence starts (its time, or the start of the day). */
  startsAt: number;
};

/** A local moment on a day at `HH:MM`. A time inside a daylight-saving gap
 *  fires at the next valid minute, the hour the clock jumps to. */
export function localMoment(day: string, time: string): Date {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7)) - 1;
  const d = Number(day.slice(8, 10));
  const h = Number(time.slice(0, 2));
  const mi = Number(time.slice(3, 5));
  const at = new Date(y, m, d, h, mi);
  if (at.getHours() === h && at.getMinutes() === mi) return at;
  // In a gap the engine moves forward by the gap; the first minute after the
  // gap is the earliest minute that still has the new offset.
  const off = at.getTimezoneOffset();
  let x = at.getTime();
  while (new Date(x - 60_000).getTimezoneOffset() === off) x -= 60_000;
  return new Date(x);
}

/** When one alert of one occurrence fires. An all-day item counts days before
 *  at a time; a timed item minutes before its start; a specific-date alert
 *  fires on its own day and time. A minutes alert on an all-day item counts
 *  from 09:00. */
export function alertInstant(day: string, time: string | undefined, alert: Alert): number {
  if ('on' in alert) return localMoment(alert.on, alert.at).getTime();
  if ('days' in alert) return localMoment(shiftDay(day, -alert.days), alert.at).getTime();
  return localMoment(day, time ?? '09:00').getTime() - alert.before * 60_000;
}

/** The day a birthday falls on in a year, the day the calendar draws it
 *  (`birthdaysOn` in notesViewUtils.ts): 29 February is the 28th in a year
 *  without one, and a day the month never has falls on no day at all. */
export function birthdayIn(year: number, month: number, day: number): string | null {
  const last = new Date(year, month, 0).getDate();
  const d = month === 2 && day === 29 && last === 28 ? 28 : day;
  if (d > last) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function birthdayDays(b: { month: number; day: number }, from: string, to: string): string[] {
  const out: string[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    const d = birthdayIn(y, b.month, b.day);
    if (d && d >= from && d <= to) out.push(d);
  }
  return out;
}

function alertKey(itemId: string, day: string, alert: Alert): string {
  if ('on' in alert) return `${itemId}|${alert.on}|on@${alert.at}`;
  return `${itemId}|${day}|${'before' in alert ? `b${alert.before}` : `d${alert.days}@${alert.at}`}`;
}

/** The live occurrence day a specific-date `{ on, at }` alert refers to: `s.day`
 *  without a repeat, or the active/next non-skipped occurrence covering `alertOn`. */
export function fixedAlertOccurrence(s: Schedule, alertOn: string): string {
  if (!s.repeat) return s.day;
  const span = s.end ? Math.max(0, dayNumber(s.end) - dayNumber(s.day)) : 0;
  const earliest = shiftDay(alertOn, -span);
  return nextOccurrence(s.day, s.repeat, earliest > s.day ? earliest : s.day) ?? lastOccurrence(s.day, s.repeat) ?? s.day;
}

/** A stable 31-bit id for the OS (the plugin takes a 32-bit integer). FNV-1a. */
export function notificationId(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 1) || 1;
}

// A second press overwrites the firing record. Only a trigger later than
// the last delivery or press can be ruled out from legacy timestamps.
function legacyMatches(original: number, delayed: number, last: number | undefined, alert: Alert): boolean {
  const pressed = delayed - SNOOZE_MINUTES * 60_000;
  if (!('before' in alert)) return original <= pressed;
  return original <= (last ?? pressed);
}

function snoozeOrigins(snoozes: Readonly<Record<string, number>>) {
  const origins = new Map<string, { occurrence: string; at: number }>();
  for (const [key, at] of Object.entries(snoozes)) {
    if (!key.startsWith('|')) continue;
    const end = key.lastIndexOf('|');
    if (end === key.length - 1) continue;
    origins.set(key.slice(1, end), { occurrence: key.slice(end + 1), at });
  }
  return origins;
}

/**
 * The next alerts of every item, soonest first, `limit` at most. An alert in
 * the past never fires (no storm after a week offline), except one that came
 * due in the last minute. A snoozed alert fires at its snooze, once.
 */
export function planAlerts(items: readonly ReminderItem[], now: number, snoozes: Readonly<Record<string, number>> = {}, limit = MAX_PLANNED): PlannedAlert[] {
  const today = toLocalIso(new Date(now));
  const from = shiftDay(today, -28);
  const to = shiftDay(today, HORIZON_DAYS);
  const out: PlannedAlert[] = [];
  let zone: string | undefined;
  const origins = snoozeOrigins(snoozes);
  for (const item of items) {
    const s = item.schedule;
    if (!s.alerts?.length) continue;
    let days: string[] | undefined;
    for (const alert of s.alerts) {
      const fixed = 'on' in alert;
      const candidates = fixed ? [alert.on] : (days ??= item.birthday
        ? birthdayDays(item.birthday, from, to) : occurrencesOf(s.day, s.repeat, from, to));
      // Each offset is chronological until a snooze delays one. Count only
      // undelayed triggers against its window, then sort all offsets together.
      let kept = 0;
      for (const day of candidates) {
        const original = alertInstant(day, s.time, alert);
        let key = alertKey(item.id, day, alert);
        if (item.alarmRevision) {
          zone ??= Intl.DateTimeFormat().resolvedOptions().timeZone;
          key += '|' + [item.alarmRevision, zone, original, s.day].join('/');
        }
        const delayed = snoozes[key];
        const occurrence = fixed ? fixedAlertOccurrence(s, day) : day;
        const source = origins.get(key);
        if (fixed && delayed !== undefined && s.repeat?.skip?.length && !source) {
          // Legacy fixed keys name the alert date, not the occurrence.
          const nominal = fixedAlertOccurrence({ ...s, repeat: { ...s.repeat, skip: undefined } }, day);
          if (s.repeat.skip.includes(nominal)) continue;
        }
        if (fixed && source && source.occurrence !== occurrence && source.at === original) continue;
        const matches = delayed !== undefined && (source
          ? source.at === original && source.occurrence === occurrence
          : legacyMatches(original, delayed, snoozes['|' + key + '|'], alert));
        const at = matches ? delayed : original;
        if (at < now - GRACE_MS || (fixed && s.repeat?.skip?.includes(occurrence))) continue;
        const startsAt = localMoment(occurrence, s.time ?? '00:00').getTime();
        out.push({ key, nid: notificationId(key), itemId: item.id, occurrence, at, startsAt });
        if (!matches && ++kept >= limit) break;
      }
    }
  }
  const plan = out.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key)).slice(0, limit);
  // A native request ID names exactly one entry, including on hash collision.
  const used = new Set<number>();
  for (const a of plan) {
    while (used.has(a.nid)) a.nid = a.nid === 0x7fffffff ? 1 : a.nid + 1;
    used.add(a.nid);
  }
  return plan;
}

/** The day the plan reaches, for "Reminders scheduled through …": the day of
 *  the last alert when the plan is full, or null when everything fits. */
export function plannedThrough(plan: readonly PlannedAlert[]): string | null {
  if (plan.length < MAX_PLANNED) return null;
  return toLocalIso(new Date(plan[plan.length - 1]!.at));
}

/** What a reminder shows. A PIN-guarded item, or titles switched off, shows
 *  only the word and the time: a lock screen is a public surface. Never the body. */
export function reminderText(
  item: Pick<ReminderItem, 'title' | 'folder' | 'gated'>,
  when: string,
  opts: { titles: boolean; reminder: string; untitled: string },
): { title: string; body: string } {
  if (!opts.titles || item.gated) return { title: opts.reminder, body: when };
  return { title: item.title || opts.untitled, body: [when, item.folder].filter(Boolean).join(' · ') };
}

/** What a vault expiration reminder shows. When `gated` (privacy-respecting
 *  Vault reminders on, or item behind a per-item PIN) or global titles are
 *  off, shows only the generic title and date so account names and API keys
 *  never leak onto a lock screen. */
export function vaultExpiryReminderText(
  item: Pick<ReminderItem, 'title' | 'gated'>,
  when: string,
  opts: { titles: boolean; genericTitle: string; untitled: string },
): { plain: boolean; title: string; body: string; locked: { title: string; body: string } } {
  const generic = { title: opts.genericTitle, body: when };
  if (!opts.titles || item.gated) return { plain: true, ...generic, locked: generic };
  const titled = { title: item.title || opts.untitled, body: when };
  return { plain: false, ...titled, locked: generic };
}

// ── Device state: snoozes and the unseen badge ─────────────────────────

// The demo runs on the same origin as a real install, so it keeps its own keys.
export const firedKey = () => (isDemoMode() ? 'privacynotes.demo.reminderFired' : 'privacynotes.reminderFired');
const snoozeKey = () => (isDemoMode() ? 'privacynotes.demo.reminderSnoozes' : 'privacynotes.reminderSnoozes');
const unseenKey = () => (isDemoMode() ? 'privacynotes.demo.calendarUnseenAlerts' : 'privacynotes.calendarUnseenAlerts');

function storedSnoozes(now: number): Record<string, number> {
  const all = readJson<Record<string, number>>(snoozeKey(), {});
  // A snooze that fired more than a day ago is spent.
  return Object.fromEntries(Object.entries(all).filter(([key, at]) => {
    const until = key.startsWith('|') ? all[key.slice(1, key.lastIndexOf('|'))] : at;
    return typeof at === 'number' && typeof until === 'number' && until > now - 86_400_000;
  }));
}

export function readSnoozes(now = Date.now()): Record<string, number> {
  const live = storedSnoozes(now);
  // An empty occurrence holds a last delivery, never a persisted origin.
  let fired: Record<string, number> | undefined;
  for (const [key, at] of Object.entries(live)) {
    if (key.startsWith('|') || !key.includes('|b')) continue;
    fired ??= readJson<Record<string, number>>(firedKey(), {});
    const when = fired[key];
    if (typeof when === 'number' && when <= at - SNOOZE_MINUTES * 60_000) live['|' + key + '|'] = when;
  }
  return live;
}

/** Snooze one alert: it fires again ten minutes from now. */
export function snooze(key: string, now = Date.now(), fired = now, occurrence = key.split('|')[1]): number {
  const at = now + SNOOZE_MINUTES * 60_000;
  const all = storedSnoozes(now);
  // Keep the numeric map and the notification key readable by older builds.
  // An empty item id cannot name a second alarm. Repeated snoozes retain the first instant.
  const origin = '|' + key + '|' + occurrence;
  // A repeat press on an old plan tells us only the delayed time.
  if (all[key] !== fired) {
    for (const name of Object.keys(all)) if (name.startsWith('|' + key + '|')) delete all[name];
    all[origin] = fired;
  }
  writeJson(snoozeKey(), { ...all, [key]: at });
  return at;
}

export function pruneSnoozes(items: readonly ReminderItem[]) {
  const stored = readSnoozes();
  let changed = false;
  for (const [key, at] of Object.entries(stored)) {
    if (key.startsWith('|')) continue;
    const id = key.split('|', 1)[0];
    const item = items.find((i) => i.id === id);
    // Test this alarm at its own minute, independent of the current device window.
    if (item && planAlerts([item], at, stored).some((a) => a.key === key && a.at === at)) continue;
    delete stored[key];
    for (const origin of Object.keys(stored)) {
      if (origin.startsWith('|' + key + '|')) delete stored[origin];
    }
    changed = true;
  }
  if (changed) writeJson(snoozeKey(), Object.fromEntries(Object.entries(stored).filter(([k]) => !k.endsWith('|'))));
}

const unseenListeners = new Set<() => void>();
type UnseenAlert = { id: string; occurrence?: string; taskAt?: number };
type Unseen = { day: string; alerts?: UnseenAlert[]; ids?: string[] };

function readUnseen(): UnseenAlert[] {
  const v = readJson<Unseen | null>(unseenKey(), null);
  if (v?.day !== toLocalIso(new Date())) return [];
  if (Array.isArray(v.alerts)) return v.alerts.filter(a => typeof a?.id === 'string'
    && (a.taskAt === undefined || Number.isFinite(a.taskAt))
    && (a.occurrence === undefined || (typeof a.occurrence === 'string' && isLocalIsoDay(a.occurrence))));
  // Older installations remember just the item, without a date for a repeat.
  return Array.isArray(v.ids) ? v.ids.filter(id => typeof id === 'string').map(id => ({ id })) : [];
}

function writeUnseen(alerts: UnseenAlert[]) {
  writeJson(unseenKey(), { day: toLocalIso(new Date()), alerts });
  unseenListeners.forEach(l => l());
}

export function markUnseen(id: string, occurrence?: string, task?: Pick<PlannedAlert, 'key' | 'at'>) {
  // A task can move within the same day. A snooze still belongs to its original minute.
  let taskAt = task?.at;
  if (task) {
    const snoozes = readSnoozes();
    if (snoozes[task.key] === task.at) taskAt = snoozeOrigins(snoozes).get(task.key)?.at ?? task.at;
  }
  const alerts = readUnseen();
  const existing = alerts.find(a => a.id === id && (!occurrence || !a.occurrence || a.occurrence === occurrence));
  if (!existing) alerts.push({ id, occurrence, taskAt });
  else if ((!existing.occurrence && occurrence) || existing.taskAt !== taskAt) {
    existing.occurrence ??= occurrence;
    existing.taskAt = taskAt;
  } else return;
  writeUnseen(alerts);
}

export function markSeen(itemId: string) {
  const alerts = readUnseen();
  if (alerts.some(a => a.id === itemId)) writeUnseen(alerts.filter(a => a.id !== itemId));
}

export function markAllSeen() {
  writeUnseen([]);
}

/** A skipped date leaves the series in the plan. The occurrence, not the day
 * the alert rang, decides which mark survives a sync. */
export function keepUnseen(items: ReadonlyMap<string, ReminderItem>) {
  const alerts = readUnseen();
  const kept = alerts.filter(({ id, occurrence, taskAt }) => {
    const item = items.get(id);
    if (!item) return false;
    const { day, repeat, time } = item.schedule;
    if (taskAt !== undefined && !item.schedule.alerts?.some(a => alertInstant(day, time, a) === taskAt)) return false;
    if (!occurrence || item.birthday) return true;
    return occurrencesOf(day, repeat, occurrence, occurrence).length > 0;
  });
  if (kept.length !== alerts.length) writeUnseen(kept);
}

function subscribeUnseen(listener: () => void) {
  const changed = (e: StorageEvent) => { if (e.key === unseenKey() || !e.key) listener(); };
  unseenListeners.add(listener);
  window.addEventListener('storage', changed);
  return () => {
    unseenListeners.delete(listener);
    window.removeEventListener('storage', changed);
  };
}

let unseenCache: UnseenAlert[] = [];
function unseenSnapshot() {
  const next = readUnseen();
  if (next.length !== unseenCache.length || next.some((a, i) =>
    a.id !== unseenCache[i]?.id || a.occurrence !== unseenCache[i]?.occurrence || a.taskAt !== unseenCache[i]?.taskAt)) unseenCache = next;
  return unseenCache;
}

export function useUnseenItems(items: ReadonlyMap<string, ReminderItem> | null) {
  const unseen = useSyncExternalStore(subscribeUnseen, unseenSnapshot);
  // A first read still in progress has no plan to prune against.
  useEffect(() => {
    if (items && unseen.length) keepUnseen(items);
  }, [items, unseen]);
  return unseen;
}

export function useUnseenAlerts(): boolean {
  return useSyncExternalStore(subscribeUnseen, unseenSnapshot).length > 0;
}
