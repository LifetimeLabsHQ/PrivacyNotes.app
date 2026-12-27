import { taskRevision } from '../tasks/standaloneProjection';
import { currentSchedule } from '../tasks/standaloneSchedule';
import type { LocalNote } from '../db';
import type { SpaceId } from '../spaces';
import type { Schedule } from '../schedule';
import type { TaskReminder, TaskSource } from '../taskReminderSyntax';
import type { VaultDayAlert } from '../vaultExpiry';
import type { DayEntry, DayIndex, DayKind } from './journalDates';
import { traitsOf } from '../noteTypes';
import { SCHEDULE_KEYS, dayNumber, occurrencesOf, scheduleOf, shiftDay, spanLength, withSchedule } from '../schedule';
import { foldForMatch } from '../textMatch';
import { formatDay } from '../intlFormat';
import { contactBirthday, contactOtherDates, parseContactBody } from '../contactBody';
import { extractDatedOpenTasksFromBody } from '../taskReminderSyntax';
import { effectiveVaultAlerts, isVaultItemType, vaultExpiryDay } from '../vaultExpiry';
import { stripToPlainText } from './previewText';
import { entryDayOf, isCheckIn, isLocalIsoDay, journalDateOf } from './journalDates';
import { hasStructuredBody } from './titlesAndExcerpts';

/** The day of an item a calendar shows, by its type: a journal entry's
 *  day (its creation day before the field), a note's, a task list's or an
 *  event's `journalDate`, or null. A contact is placed by its dates instead. */
function itemDayOf(n: LocalNote): string | null {
  const { dated } = traitsOf(n.type);
  if (dated === 'entry') return entryDayOf(n);
  if (dated === 'schedule') return journalDateOf(n);
  return null;
}

/** Whether an item shows on a calendar: a day of its own, an open dated task
 *  inside its body, or a birthday or another labelled date on a contact its PIN
 *  does not guard. */
export function isOnCalendar(n: LocalNote, isGated: (n: LocalNote) => boolean): boolean {
  if (n.type === 'taskItem') return !isGated(n) && !!currentSchedule(n);
  if (n.type === 'template') return false;
  // Textless check-ins and passive Health Sync days show on Calendar through
  // the single calm wellness mark rather than spawning empty date chips.
  if (n.type === 'journal' && !isGated(n) && isCheckIn(n)) return false;
  if (itemDayOf(n) !== null) return true;
  if (isGated(n)) return false;
  if (n.type === 'contact') {
    const c = parseContactBody(n.body);
    return contactBirthday(c) !== null || contactOtherDates(c).length > 0;
  }
  if (isVaultItemType(n.type)) return vaultExpiryDay(n) !== null;
  if (!hasStructuredBody(n.type) && extractDatedOpenTasksFromBody(n.body).length > 0) return true;
  return false;
}

const KIND_ORDER: Record<DayKind, number> = { event: 0, journal: 1, note: 2, task: 3, contact: 4, vault: 5 };

/** The days one expansion of a repeating event covers in the calendar index. */
const SERIES_WINDOW = 64;

/** The schedule of an item the index holds, read once. */
function scheduleOfItem(n: LocalNote): Schedule | null {
  return scheduleOf(n.trackers as Record<string, unknown> | undefined, n.type, itemDayOf(n));
}

/**
 * Every dated item for the calendars: events, journal entries, notes and task
 * lists on their day (every day of a multi-day item, every occurrence of a
 * repeating event), and contacts on their birthday and their other labelled
 * dates in every year (29 February on the 28th in a year without it), a
 * date other than the birthday titled with its label ("Anna: Anniversary"
 * through `dateTitle`), one entry per contact on a day, the birthday first.
 * Trashed and archived items stay off, and so do the dates of a contact
 * behind its PIN, whose body is the secret;
 * `openOnly` keeps the other space off too. A day lists the open space first,
 * then the all-day items before the timed ones, the timed ones by time, then
 * events, entries, notes, task lists and contact dates, newest first. A repeating
 * event is expanded for the day asked, so no window is needed and a day is
 * read once.
 */
export function calendarIndex(
  notes: readonly LocalNote[],
  opts: {
    titleOf: (n: LocalNote) => string;
    tasksClosed?: boolean;
    isGated: (n: LocalNote) => boolean;
    /** The title of a contact date other than the birthday, from the contact's title and the row's label. */
    dateTitle?: (name: string, label: string) => string;
    /** The title of a birthday whose row has the year of birth, from the
     *  contact's title and the age that day ("Anna turns 30", #750). */
    birthdayTitle?: (name: string, age: number) => string;
    /** The title of a vault item expiration ("Stripe API key expires", #1009). */
    vaultExpiryTitle?: (name: string) => string;
    /** Settings › Calendar default alert for vault expirations, used to show
     *  the alert bell on calendar entries. */
    vaultAlertDefault?: VaultDayAlert | null;
    /** The space of an item, or null for one that shows in all spaces (a
     *  subscribed calendar set to All, #772). */
    spaceOf?: (n: LocalNote) => SpaceId | null;
    open?: SpaceId;
    openOnly?: boolean;
    /** The calendar a subscribed event comes from, or null for an item. */
    feedOf?: (n: LocalNote) => string | null;
  },
): DayIndex {
  type Placed = { n: LocalNote; s: Schedule; start: string };
  // A contact date: the label is null for the birthday, `born` its year when known.
  type Dated = { n: LocalNote; label: string | null; born?: number | null };
  type DatedTask = { source?: TaskSource; n: LocalNote; lineIdx: number; text: string; title: string; reminder: TaskReminder };
  const byDay = new Map<string, Placed[]>();
  const tasksByDay = new Map<string, DatedTask[]>();
  const vaultByDay = new Map<string, LocalNote[]>();
  const byDate = new Map<string, Dated[]>();
  const series: { n: LocalNote; s: Schedule; len: number }[] = [];
  for (const n of notes) {
    if (n.deleted !== 0 || n.trashed !== 0 || n.archived === 1 || n.type === 'template') continue;
    // Textless check-ins and passive Health Sync days show on Calendar through
    // the single calm wellness mark rather than spawning empty date chips.
    if (n.type === 'journal' && !opts.isGated(n) && isCheckIn(n)) continue;
    if (opts.openOnly && opts.spaceOf) {
      const space = opts.spaceOf(n);
      if (space !== null && space !== (opts.open ?? 'personal')) continue;
    }
    if (n.type === 'contact') {
      if (opts.isGated(n)) continue;
      const c = parseContactBody(n.body);
      const b = contactBirthday(c);
      const dates = [...(b ? [{ label: null, born: b.year, ...b }] : []), ...contactOtherDates(c)];
      for (const d of dates) {
        const key = `${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
        const list = byDate.get(key) ?? [];
        if (!list.some((x) => x.n === n)) byDate.set(key, [...list, { n, label: d.label, born: 'born' in d ? d.born : null }]);
      }
      continue;
    }
    if (isVaultItemType(n.type)) {
      if (opts.isGated(n)) continue;
      const expiryDay = vaultExpiryDay(n);
      if (expiryDay) {
        const list = vaultByDay.get(expiryDay);
        if (list) list.push(n);
        else vaultByDay.set(expiryDay, [n]);
      }
      continue;
    }
    if (!opts.tasksClosed && (n.type === 'taskItem' || !hasStructuredBody(n.type)) && !opts.isGated(n)) {
      const current = currentSchedule(n);
      const dated = current ? [current] : n.type === 'taskItem' ? [] : extractDatedOpenTasksFromBody(n.body);
      for (const t of dated) {
        const clean = current ? current.text : stripToPlainText(t.text).trim() || opts.titleOf(n);
        const entry: DatedTask = { n, ...t, lineIdx: ('calendarKey' in t ? t.calendarKey : undefined) ?? t.lineIdx, title: clean };
        const start = t.reminder.start && t.reminder.start < t.reminder.day ? t.reminder.start : t.reminder.day;
        const spanDays = Math.min(366, dayNumber(t.reminder.day) - dayNumber(start));
        for (let i = 0; i <= spanDays; i++) {
          const d = i === 0 ? start : shiftDay(start, i);
          const list = tasksByDay.get(d);
          if (list) list.push(entry);
          else tasksByDay.set(d, [entry]);
        }
      }
    }
    if (n.type === 'taskItem' || n.type === 'taskGroup') continue;
    const s = scheduleOfItem(n);
    if (!s) continue;
    const len = spanLength(s);
    if (s.repeat) {
      series.push({ n, s, len });
      continue;
    }
    for (let i = 0; i <= len; i++) {
      const day = shiftDay(s.day, i);
      const list = byDay.get(day);
      if (list) list.push({ n, s, start: s.day });
      else byDay.set(day, [{ n, s, start: s.day }]);
    }
  }
  const leap = (year: number) => new Date(year, 1, 29).getDate() === 29;
  const contactDatesOn = (day: string): Dated[] => {
    const md = day.slice(5);
    const own = byDate.get(md) ?? [];
    if (md !== '02-28' || leap(Number(day.slice(0, 4)))) return own;
    // One entry per contact, the birthday before another date.
    const all = [...own, ...(byDate.get('02-29') ?? [])];
    return all.filter((d, i) => !all.some((x, j) => x.n === d.n && (x.label === null ? d.label !== null || j < i : d.label !== null && j < i)));
  };
  const dateTitle = opts.dateTitle ?? ((name, label) => `${name}: ${label}`);
  // Each series is expanded once per window of SERIES_WINDOW days: the start
  // days that can cover a day of the window, kept per series. A day asked
  // takes the starts that cover it, so a long span costs no placement on
  // every day it covers.
  const windows = new Map<number, string[][]>();
  const seriesOn = (day: string): Placed[] => {
    if (series.length === 0) return [];
    const w = Math.floor(dayNumber(day) / SERIES_WINDOW);
    let starts = windows.get(w);
    if (!starts) {
      const first = shiftDay(day, w * SERIES_WINDOW - dayNumber(day));
      const lastDay = shiftDay(first, SERIES_WINDOW - 1);
      starts = series.map(({ s, len }) => occurrencesOf(s.day, s.repeat, shiftDay(first, -len), lastDay));
      windows.set(w, starts);
    }
    const out: Placed[] = [];
    series.forEach(({ n, s, len }, i) => {
      const from = len ? shiftDay(day, -len) : day;
      for (const start of starts![i]!) if (start >= from && start <= day) out.push({ n, s, start });
    });
    return out;
  };
  const spaceRank = (sp: SpaceId | null) => (sp === null || sp === (opts.open ?? 'personal') ? 0 : 1);
  const cache = new Map<string, readonly DayEntry[]>();
  const entriesOf = (day: string): readonly DayEntry[] => {
    const held = cache.get(day);
    if (held) return held;
    const placed = [...(byDay.get(day) ?? []), ...seriesOn(day)];
    const entries = [
      ...placed.map(({ n, s, start }) => {
        const len = spanLength(s);
        const feed = opts.feedOf?.(n) ?? null;
        const entry: DayEntry & { at: string } = {
          id: n.id,
          kind: n.type as DayKind,
          space: opts.spaceOf ? opts.spaceOf(n) : null,
          title: opts.titleOf(n),
          at: n.createdAt,
          tags: n.tags,
          folderId: n.folderId ?? null,
        };
        if (s.time) entry.time = s.time;
        if (s.timeEnd) entry.timeEnd = s.timeEnd;
        if (len > 0) entry.span = { start, end: shiftDay(start, len) };
        if (s.repeat) {
          entry.repeating = true;
          entry.occurrence = start;
        }
        if (s.alerts?.length) entry.alerted = true;
        if (feed) entry.feed = feed;
        return entry;
      }),
      ...(tasksByDay.get(day) ?? []).map(({ n, lineIdx, text, title, reminder, source }): DayEntry & { at: string } => {
        const hasSpan = Boolean(reminder.start && reminder.start < reminder.day);
        const sameDayAlert = Boolean(reminder.time && (!reminder.alertDay || reminder.alertDay === day));
        return {
          id: n.id,
          kind: 'task',
          space: opts.spaceOf ? opts.spaceOf(n) : null,
          title,
          at: n.createdAt,
          tags: n.tags,
          folderId: n.folderId ?? null,
          taskLine: lineIdx,
          taskText: text,
          ...(n.type === 'taskItem' ? { taskRevision: taskRevision(n) } : {}),
          ...(source ? { taskSource: source } : {}),
          ...(hasSpan ? { span: { start: reminder.start!, end: reminder.day } } : {}),
          ...(reminder.time ? { alerted: true as const, ...(!hasSpan && sameDayAlert ? { time: reminder.time } : {}) } : {}),
          ...(reminder.repeat ? { repeating: true as const } : {}),
        };
      }),
      ...contactDatesOn(day).map(({ n, label, born }): DayEntry & { at: string } => ({
        id: n.id,
        kind: 'contact',
        space: opts.spaceOf ? opts.spaceOf(n) : null,
        title: label !== null ? dateTitle(opts.titleOf(n), label)
          : born && opts.birthdayTitle && Number(day.slice(0, 4)) > born ? opts.birthdayTitle(opts.titleOf(n), Number(day.slice(0, 4)) - born)
          : opts.titleOf(n),
        at: n.createdAt,
        tags: n.tags,
        folderId: n.folderId ?? null,
      })),
      ...(vaultByDay.get(day) ?? []).map((n): DayEntry & { at: string } => {
        const name = opts.titleOf(n);
        const alerted = effectiveVaultAlerts(n, opts.vaultAlertDefault ?? null).length > 0;
        return {
          id: n.id,
          kind: 'vault',
          space: opts.spaceOf ? opts.spaceOf(n) : null,
          title: opts.vaultExpiryTitle ? opts.vaultExpiryTitle(name) : name,
          at: n.createdAt,
          tags: n.tags,
          folderId: n.folderId ?? null,
          ...(alerted ? { alerted: true as const } : {}),
        };
      }),
    ]
      .sort((a, b) =>
        spaceRank(a.space) - spaceRank(b.space)
        || (a.span ? 0 : 1) - (b.span ? 0 : 1)
        || (a.time ? 1 : 0) - (b.time ? 1 : 0)
        || (a.time ?? '').localeCompare(b.time ?? '')
        || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
        || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
      .map(({ at: _at, ...entry }) => entry);
    cache.set(day, entries);
    return entries;
  };
  let dated: readonly string[] | null = null;
  return {
    has: (day) => byDay.has(day) || tasksByDay.has(day) || vaultByDay.has(day) || contactDatesOn(day).length > 0 || seriesOn(day).length > 0,
    entriesOf,
    datedDays: () => (dated ??= [...new Set([...byDay.keys(), ...tasksByDay.keys(), ...vaultByDay.keys()])]),
  };
}

/**
 * The items a typed date names: a journal entry, note or task list whose day
 * reads as the query in one of the shapes the app writes a day in (ISO, and
 * the date setting's full, numeric and day-and-month forms), part of a shape
 * included, so "Oct 14" finds an item on 14 October; and a contact whose
 * birthday falls on it this year, unless its PIN guards it. Read at query
 * time, so a new date setting needs no index rebuild. A query with no digit,
 * or shorter than four characters, names no day: a word never lists every
 * dated item.
 */
export function itemsDatedAs(query: string, notes: readonly LocalNote[], isGated: (n: LocalNote) => boolean): Set<string> {
  const found = new Set<string>();
  const needle = foldForMatch(query).trim();
  if (needle.length < 4 || !/\d/.test(needle)) return found;
  const shapes = new Map<string, boolean>();
  const named = (day: string): boolean => {
    let hit = shapes.get(day);
    if (hit === undefined) {
      hit = [day, formatDay(day, 'date'), formatDay(day, 'numeric'), formatDay(day, 'dayMonth')]
        .some((shape) => foldForMatch(shape).includes(needle));
      shapes.set(day, hit);
    }
    return hit;
  };
  const year = new Date().getFullYear();
  for (const n of notes) {
    let day = itemDayOf(n);
    if (n.type === 'contact' && !isGated(n)) {
      const b = contactBirthday(parseContactBody(n.body));
      // 29 February falls on the 28th in a year without it, as on the calendar.
      const dayOfMonth = b && b.month === 2 && b.day === 29 && new Date(year, 1, 29).getDate() !== 29 ? 28 : b?.day;
      if (b) day = `${year}-${String(b.month).padStart(2, '0')}-${String(dayOfMonth).padStart(2, '0')}`;
    } else if (isVaultItemType(n.type) && !isGated(n)) {
      day = vaultExpiryDay(n);
    }
    if (day !== null && named(day)) found.add(n.id);
  }
  return found;
}

/**
 * The patch that puts a note, a task list or an event on a day, or takes a
 * note or a task list off the calendar (`null`), or null when nothing
 * changes. The day is the field a journal entry keeps its day in, so it syncs
 * and merges as one, and a note converted to a journal entry and back keeps
 * it. A move takes the whole schedule along: a multi-day item keeps its
 * length. Taking the day away removes the whole schedule, and `backfilled`,
 * which belongs to a journal entry, goes with it. An event always has a day.
 */
export function schedulePatch(
  n: Pick<LocalNote, 'type' | 'trackers'>,
  day: string | null,
): { trackers: Record<string, unknown> } | null {
  if ((n.type !== 'note' && n.type !== 'task' && n.type !== 'event') || (day !== null && !isLocalIsoDay(day))) return null;
  if (day === null && n.type === 'event') return null;
  const old = journalDateOf(n as LocalNote);
  if ((old ?? null) === day) return null;
  if (day === null) {
    const rest: Record<string, unknown> = { ...n.trackers };
    for (const key of [...SCHEDULE_KEYS, 'backfilled']) delete rest[key];
    return { trackers: rest };
  }
  const { backfilled: _back, ...rest } = n.trackers ?? {};
  const end = typeof rest.dateEnd === 'string' && old ? shiftDay(rest.dateEnd, dayNumber(day) - dayNumber(old)) : undefined;
  return { trackers: withSchedule(rest, n.type, { day, ...(end ? { end } : {}) }) };
}
