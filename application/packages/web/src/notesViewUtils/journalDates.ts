import type { LocalNote } from '../db';
import type { SpaceId } from '../spaces';
import { SPACE_SLOTS } from '../spaces';
import { formatInstant, formatPattern, toLocalIso, writtenDateLocale } from '../intlFormat';
import { hasLoggedTrackers, hasManualTrackers } from '../trackerTypes';

// ── Journal entry dates ───────────────────────────────────────────
//
// A journal entry's title is user-editable free text (the shape is a
// setting - see JOURNAL_TITLE_FORMATS below), so nothing may infer the
// entry's calendar date from it. The date lives in
// `trackers.journalDate` as a local ISO string and the title is matched
// only as a fallback for entries created before that field existed.

/** The Monday of the week `now` falls in. Weeks start Monday. */
function mondayOf(now: Date): Date {
  const day = now.getDay();
  const diff = day === 0 ? 6 : day - 1;
  const monday = new Date(now);
  monday.setDate(monday.getDate() - diff);
  return monday;
}

/** This week's Monday as a local ISO date. */
export function getMondayIso(): string {
  return toLocalIso(mondayOf(new Date()));
}

/**
 * LEGACY title of this week's journal entry, e.g. "Monday, May 4, 2026".
 * Entries created before `trackers.journalDate` existed carry no date,
 * so the only way to recognise them is the exact en-US string they were
 * born with. Match new entries on the stored date instead. Do not use
 * this for anything else, and never for a title being written.
 */
function getMondayOfWeekLegacyTitle(): string {
  // date-ok: the legacy title is matched as the exact en-US string
  return mondayOf(new Date()).toLocaleDateString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });
}

/** Whether a string is a real local calendar day as `YYYY-MM-DD`: the shape,
 *  and a day the calendar has (no 31 April, no 29 February in 2027). */
export function isLocalIsoDay(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m !== null && toLocalIso(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)) === s;
}

/** The calendar date an entry belongs to, or null if it predates the field. */
export function journalDateOf(n: LocalNote): string | null {
  const stored = (n.trackers as Record<string, unknown> | undefined)?.journalDate;
  return typeof stored === 'string' ? stored : null;
}

/**
 * A check-in: a journal entry that holds tracker values and no text, neither
 * a body nor a weekly reflection. The title plays no part, because whether it
 * is the one the app gave can only be judged against today's title settings.
 * Text can be added at any time, and the entry is then an ordinary one.
 */
export function isCheckIn(n: LocalNote): boolean {
  if (n.type !== 'journal') return false;
  if ((n.body ?? '').trim() !== '') return false;
  const trackers = n.trackers as Record<string, unknown> | undefined;
  if (typeof trackers?.weekReflection === 'string' && trackers.weekReflection.trim() !== '') return false;
  return hasLoggedTrackers(trackers, false);
}

/**
 * A passive phone Health Sync shell: a textless journal entry whose only
 * logged values came from Apple Health / Health Connect, with no manual
 * writing, tags, star, folder, or manual tracker edits. It feeds Wellness
 * Statistics, the Check-in card, Calendar's calm wellness mark, and Tracker
 * Focus, and upgrades into a normal journal entry as soon as the user writes
 * or logs manually.
 */
export function isHealthOnlyJournal(n: LocalNote): boolean {
  if (!isCheckIn(n)) return false;
  if (n.tags.length > 0 || n.starred === 1 || n.folderId != null) return false;
  const trackers = n.trackers as Record<string, unknown> | undefined;
  if (!trackers || typeof trackers.healthSync !== 'object' || trackers.healthSync === null) return false;
  return !hasManualTrackers(trackers, true);
}

/** The live journal entry written for a day, tracker values or not. */
export function journalOn(notes: LocalNote[], date: string): LocalNote | undefined {
  return notes.find((n) => n.type === 'journal' && n.deleted === 0 && n.trashed === 0 && journalDateOf(n) === date);
}

/** The day an entry is for: its `journalDate`, or the local day it was
 *  written on for an entry from before the field. */
export function entryDayOf(n: LocalNote): string {
  return journalDateOf(n) ?? toLocalIso(new Date(n.createdAt));
}

/** Each day that holds a live journal entry, to the id of its newest one.
 *  Trashed and archived entries stay off the calendar. */
export function journalEntriesByDay(notes: readonly LocalNote[]): Map<string, string> {
  const newest = new Map<string, LocalNote>();
  for (const n of notes) {
    if (n.type !== 'journal' || n.deleted !== 0 || n.trashed !== 0 || n.archived === 1) continue;
    const day = entryDayOf(n);
    const held = newest.get(day);
    if (!held || n.createdAt > held.createdAt) newest.set(day, n);
  }
  return new Map([...newest].map(([day, n]) => [day, n.id]));
}

/** The item types a calendar shows: an event, a journal entry, a note or task
 *  list with a day in `trackers.journalDate`, a contact on its birthday, or a
 *  vault item on its expiration day. */
export type DayKind = 'event' | 'journal' | 'note' | 'task' | 'contact' | 'vault';

/** One item the calendar offers for a day: its type, its space (null with
 *  Spaces off) and the title the chooser shows, plus what the large calendar
 *  and the agenda draw: the time and end time, the span of a multi-day item
 *  (`start` is the occurrence's first day), whether it repeats or has alerts,
 *  and the day its occurrence starts on. The optional fields are absent when
 *  they do not apply, so a plain entry stays `{ id, kind, space, title }`. */
export type DayEntry = {
  id: string;
  kind: DayKind;
  space: SpaceId | null;
  title: string;
  time?: string;
  timeEnd?: string;
  span?: { start: string; end: string };
  repeating?: true;
  alerted?: true;
  /** The first day of this occurrence of a repeating item. */
  occurrence?: string;
  /** The item's tags and folder, for its color (useNoteLook). */
  tags?: readonly string[];
  folderId?: string | null;
  /** The subscribed calendar a read-only event comes from (#619). Such an
   *  entry is never dragged, selected or edited, and has no item behind it. */
  feed?: string;
  /** Calendar row key. Aligned items share a line, so taskSource identifies the actual checkbox. */
  taskLine?: number;
  taskRevision?: string;
  taskSource?: import('../taskReminderSyntax').TaskSource;
  /** That checkbox's text as the line held it, `:remind[...]` included, so a
   *  move from the calendar writes only while the line still holds it (#1235). */
  taskText?: string;
};

/** What a calendar reads: whether a day holds anything, and what. */
export type DayIndex = {
  has(day: string): boolean;
  entriesOf(day: string): readonly DayEntry[];
  /** Every day with an entry fixed to its date, in no order. A repeating
   *  event or a contact's yearly date has no end, so it is not listed. */
  datedDays?(): readonly string[];
};

/** The journal calendar's day map: each day to its newest entry, as
 *  `journalEntriesByDay`, plus the newest entry of each space on a day. */
export type JournalDays = ReadonlyMap<string, string> & {
  entriesOf(day: string): readonly DayEntry[];
};

/** The day map with the space of each entry. A day with entries in multiple
 *  spaces lists the open space first. */
export function journalDaysIndex(
  notes: readonly LocalNote[],
  spaces?: {
    spaceOf: (n: LocalNote) => SpaceId;
    open: SpaceId;
    titleOf: (n: LocalNote) => string;
    order?: readonly SpaceId[];
  },
): JournalDays {
  const newest = journalEntriesByDay(notes);
  const bySpace = new Map<string, Map<SpaceId, LocalNote>>();
  if (spaces) {
    for (const n of notes) {
      if (n.type !== 'journal' || n.deleted !== 0 || n.trashed !== 0 || n.archived === 1) continue;
      const day = entryDayOf(n);
      const space = spaces.spaceOf(n);
      const held = bySpace.get(day) ?? new Map<SpaceId, LocalNote>();
      const prev = held.get(space);
      if (!prev || n.createdAt > prev.createdAt) held.set(space, n);
      bySpace.set(day, held);
    }
  }
  const order: readonly SpaceId[] = spaces?.order
    ?? (spaces ? [spaces.open, ...SPACE_SLOTS.filter((s) => s !== spaces.open)] : SPACE_SLOTS);
  return Object.assign(newest, {
    entriesOf(day: string): readonly DayEntry[] {
      if (!spaces) {
        const id = newest.get(day);
        return id ? [{ id, kind: 'journal', space: null, title: '' }] : [];
      }
      const held = bySpace.get(day);
      if (!held) return [];
      return order.flatMap((space) => {
        const n = held.get(space);
        return n ? [{ id: n.id, kind: 'journal', space, title: spaces.titleOf(n) }] : [];
      });
    },
  });
}

/** Is this the entry the Week in Review card and week reflection attach to? */
export function isWeekJournal(n: LocalNote): boolean {
  const iso = journalDateOf(n);
  return iso !== null ? iso === getMondayIso() : n.title === getMondayOfWeekLegacyTitle();
}

// ── Journal entry titles ──────────────────────────────────────────

/** Date shapes offered for new journal entry titles (GitHub #200).
 *  Rendered live in the picker, so no shape needs a translated label. */
const JOURNAL_TITLE_FORMATS = ['long', 'iso', 'iso-weekday', 'short', 'numeric'] as const;
export type JournalTitleFormat = (typeof JOURNAL_TITLE_FORMATS)[number];

/** Longest suffix a title may carry. Sized against `TITLE_MAX_LENGTH`
 *  (200) rather than against the word "Journal": the suffix is part of a
 *  title, so a much tighter cap just truncates people mid-word with no
 *  warning. 60 plus the longest date shape ("Wednesday, September 29,
 *  2026") still lands well under the title cap, and the five live
 *  preview rows are the real guard against an absurd one. */
export const JOURNAL_SUFFIX_MAX = 60;

export function isJournalTitleFormat(v: unknown): v is JournalTitleFormat {
  return typeof v === 'string' && (JOURNAL_TITLE_FORMATS as readonly string[]).includes(v);
}

/** One date in the chosen shape, in the order the date setting names: the
 *  spelled-out shapes take its resolved tag, the digits its numeric style, so
 *  every preset agrees with every other date the app shows. */
function formatJournalDate(d: Date, format: JournalTitleFormat): string {
  const loc = writtenDateLocale();
  // date-ok: a title is written in the language it is created in, not the one it is read in
  const text = (opts: Intl.DateTimeFormatOptions) => d.toLocaleDateString(loc, opts);
  switch (format) {
    case 'iso':
      return toLocalIso(d);
    case 'iso-weekday':
      return `${toLocalIso(d)} ${text({ weekday: 'short' })}`;
    case 'short':
      return text({ weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
    case 'numeric':
      // Digits in the order the date setting names.
      return formatInstant(d, 'numeric');
    default:
      return text({ weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  }
}

/** The title a new journal entry is born with: the date plus the user's
 *  optional suffix, or the custom pattern, which wins while it is valid and
 *  not empty and takes no suffix. A stored pattern that is not valid falls
 *  back to the preset, so it never makes an untitled entry. Only the calls
 *  that make a title pass the pattern; the preset previews do not. */
export function journalTitle(
  d: Date,
  format: JournalTitleFormat,
  suffix: string,
  locale: string,
  pattern = '',
): string {
  if (pattern.trim()) {
    const custom = formatPattern(d, pattern, locale);
    if ('text' in custom) return custom.text;
  }
  const date = formatJournalDate(d, format);
  const tail = suffix.trim();
  return tail ? `${date} ${tail}` : date;
}

/** The item types Settings > Calendar > Date & Time > Date titles can name,
 *  in the order its chips stand. A vault item, an event, a file, a bookmark
 *  and a template carry a name of their own and are never one (#1262).
 *  New items of other types can take a date title. */
export const DATE_TITLE_TYPES = ['journal', 'note', 'task', 'drawing', 'doodle', 'canvas'] as const;
export type DateTitleType = (typeof DATE_TITLE_TYPES)[number];

/** The title a new item of a type other than a journal entry is born with
 *  when Date titles names its type: the date title with the time after the
 *  date, on the Clock setting, so two notes of one day differ. The words
 *  after the date come last. New items of other types can take a date title. */
export function dateTimeTitle(
  d: Date,
  format: JournalTitleFormat,
  suffix: string,
  locale: string,
  pattern = '',
): string {
  const time = formatInstant(d, 'time');
  if (pattern.trim()) {
    const custom = formatPattern(d, pattern, locale);
    if ('text' in custom) return `${custom.text}, ${time}`;
  }
  const tail = suffix.trim();
  const title = `${formatJournalDate(d, format)}, ${time}`;
  return tail ? `${title} ${tail}` : title;
}

/** The presets the picker lists: one per distinct title for that day. Two
 *  shapes can write the same text (the digits under the ISO date setting, the
 *  short and long shapes in Arabic); the selected one keeps its row, else the
 *  first in list order. Equal text today means equal titles today. */
export function distinctJournalFormats(d: Date, selected: JournalTitleFormat, locale: string): JournalTitleFormat[] {
  const keep = new Map<string, JournalTitleFormat>();
  for (const f of JOURNAL_TITLE_FORMATS) {
    const text = journalTitle(d, f, '', locale);
    if (!keep.has(text) || f === selected) keep.set(text, f);
  }
  const shown = new Set(keep.values());
  return JOURNAL_TITLE_FORMATS.filter((f) => shown.has(f));
}

/**
 * Whether a title is still exactly one the app made for that day: the custom
 * pattern, or any preset with the current suffix or with none. Only such a
 * title follows the entry when its day changes; a title the person typed stays.
 */
export function isGeneratedJournalTitle(title: string, day: string, suffix: string, locale: string, pattern = ''): boolean {
  const d = new Date(`${day}T12:00:00`);
  const custom = pattern.trim() ? formatPattern(d, pattern, locale) : null;
  if (custom && 'text' in custom && title === custom.text) return true;
  return JOURNAL_TITLE_FORMATS.some(
    (f) => title === journalTitle(d, f, suffix, locale) || title === journalTitle(d, f, '', locale),
  );
}

/**
 * The patch that moves a journal entry to another day, or null when the day
 * is not a real one or is the day the entry already has. It writes
 * `journalDate`, sets `backfilled` for a day before the one the entry was
 * written on (and clears it otherwise), and takes the title the app makes for
 * the new day while the title is still exactly one it made for the old day. A
 * read-only entry keeps its title: the write refuses a title change there. So
 * does an entry the PIN guards right now, which the caller says with
 * `keepTitle`, because the gate is the view's state, not the row's.
 */
export function journalDatePatch(
  n: Pick<LocalNote, 'type' | 'title' | 'trackers' | 'createdAt' | 'locked'>,
  day: string,
  titles: { format: JournalTitleFormat; suffix: string; locale: string; pattern?: string },
  opts: { keepTitle?: boolean } = {},
): { trackers: Record<string, unknown>; title?: string } | null {
  if (n.type !== 'journal' || !isLocalIsoDay(day)) return null;
  const old = journalDateOf(n as LocalNote) ?? toLocalIso(new Date(n.createdAt));
  if (old === day) return null;
  const trackers: Record<string, unknown> = { ...n.trackers, journalDate: day };
  if (day < toLocalIso(new Date(n.createdAt))) trackers.backfilled = true;
  else delete trackers.backfilled;
  if (n.locked === 1 || opts.keepTitle || !isGeneratedJournalTitle(n.title, old, titles.suffix, titles.locale, titles.pattern)) return { trackers };
  return {
    trackers,
    title: journalTitle(new Date(`${day}T12:00:00`), titles.format, titles.suffix, titles.locale, titles.pattern),
  };
}
