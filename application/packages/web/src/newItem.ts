/**
 * What a new item starts with, decided in one place for the ways an item is
 * made: the New button (`handleNew` in notesView/useHandleNew.ts), the quick add
 * (`createFromQuickAdd`), an empty calendar day (`createDatedItem`) and a
 * template (`executeCreate` in templates/useTemplates.ts). Each path passes
 * only what differs; the rules below are the same for all of them.
 *
 * The plan functions are pure. `makeNewItem` is the shared writer for these
 * four paths, and names the mark the untouched-draft check reads
 * (`isNoteEmpty` in notesViewUtils.ts, #46a, #122). Other journal entries
 * NotesView makes (today's entry from Home, the week reflection, a backfilled
 * day) still write the birth stamp themselves.
 */
import type { NoteType } from '@notes/shared';
import type { LocalNote } from './db';
import { createNote, updateNote } from './notesRepo';
import { proUnlocked } from './demo';
import { activeLocale } from './i18n';
import { dateTimeTitle, journalTitle, TASK_LIST_EMPTY_BODY } from './notesViewUtils';
import type { Alert } from './schedule';
import type { UserSettings } from './userSettings';

/** The body a new item opens with: a task list in the formatted editor
 *  starts with one empty checkbox, which still reads as an untouched draft;
 *  Markdown source mode and every other type start blank. */
export function newItemBody(type: NoteType, editorMode: UserSettings['editorMode']): string {
  return type === 'task' && editorMode === 'formatted' ? TASK_LIST_EMPTY_BODY : '';
}

type TitleSettings = Pick<UserSettings, 'journalTitleFormat' | 'journalTitleSuffix' | 'journalTitlePattern' | 'dateTitleTypes'>;

/** The title a new journal entry for `day` gets: the account's title shape,
 *  in the app's language, or none while Date titles leaves journal entries
 *  out, so the entry is titled like a note. */
export function newJournalTitle(day: Date, s: TitleSettings, locale: string = activeLocale()): string {
  if (!s.dateTitleTypes.includes('journal')) return '';
  return journalTitle(day, s.journalTitleFormat, s.journalTitleSuffix, locale, s.journalTitlePattern);
}

/** The title a new item of another type gets at `at`: the date and time
 *  while Date titles names its type, else none, and the item keeps the
 *  title it had before (#1262). New items of other types can take a date title. */
export function newDateTitle(type: NoteType, at: Date, s: TitleSettings, locale: string = activeLocale()): string {
  if (type === 'journal' || !(s.dateTitleTypes as readonly string[]).includes(type)) return '';
  return dateTimeTitle(at, s.journalTitleFormat, s.journalTitleSuffix, locale, s.journalTitlePattern);
}

/** The tags a new item carries: each list in order, each tag once. */
export function newItemTags(...lists: readonly (readonly string[] | undefined)[]): string[] {
  return [...new Set(lists.flatMap((l) => l ?? []))];
}

/** The alerts a new event takes when none were asked for: the default of
 *  Settings > Date & Time > Calendar for a timed or an all-day event, where
 *  alerts are open (Pro). */
export function newEventAlerts(
  isPro: boolean,
  defaults: { timed: Alert[]; allDay: Alert[] },
  timed: boolean,
): Alert[] {
  if (!proUnlocked(isPro)) return [];
  return timed ? defaults.timed : defaults.allDay;
}

/**
 * The day fields a new journal entry or event starts with, merged onto
 * `base` (fields the caller already set win). A journal entry lands on `day`
 * and is marked backfilled when that day is before `today`; an event lands
 * on `calendarDay` and takes `defaultAlerts` unless it already has alerts.
 * Any other type keeps `base` as it is. `addedAlerts` says the defaults went
 * in, so the caller asks for reminder permission once.
 */
export function newItemDates(
  type: NoteType,
  base: Record<string, unknown> | undefined,
  at: { day: string; calendarDay: string; today: string; defaultAlerts: readonly Alert[] },
): { trackers: Record<string, unknown> | undefined; addedAlerts: boolean } {
  if (type === 'journal') {
    return {
      trackers: {
        ...base,
        journalDate: (base?.journalDate as string | undefined) ?? at.day,
        ...(at.day < at.today && base?.backfilled === undefined ? { backfilled: true } : {}),
      },
      addedAlerts: false,
    };
  }
  if (type === 'event') {
    const hasAlerts = Array.isArray(base?.alerts) && (base.alerts as unknown[]).length > 0;
    const addedAlerts = !hasAlerts && at.defaultAlerts.length > 0;
    return {
      trackers: {
        ...base,
        journalDate: (base?.journalDate as string | undefined) ?? at.calendarDay,
        ...(addedAlerts ? { alerts: [...at.defaultAlerts] } : {}),
      },
      addedAlerts,
    };
  }
  return { trackers: base, addedAlerts: false };
}

/**
 * How the write after creation reads to the untouched-draft check, which
 * discards a new item the person leaves without writing in it:
 * - `draft`: written at the birth stamp. The app's own bookkeeping (a
 *   journal entry's date, an event's day), so an item left as it is still
 *   counts as untouched and is discarded.
 * - `asked`: written as an edit, now. The item was asked for by name (the
 *   quick add), so leaving it never discards it.
 * - `asked-quiet`: written 1 ms after the birth stamp, not as an edit. Asked
 *   for (a template, even a title-only one), while the last-edited date stays
 *   the birth.
 */
export type NewItemMark = 'draft' | 'asked' | 'asked-quiet';

export interface NewItem {
  title: string;
  body: string;
  tags?: string[];
  starred?: boolean;
  type: NoteType;
  folderId: string | null;
  /** An id chosen before the write (a template resolves `{{id}}` first). */
  id?: string;
  /** A template resolves the creation token before the row exists. */
  createdAt?: string;
  /** Trackers set in the create write itself. */
  trackers?: Record<string, unknown>;
}

/** Create a new item and, when `then` is given, write its patch with the
 *  stamp `then.mark` names. Returns the row as created. */
export async function makeNewItem(
  item: NewItem,
  then?: { patch: Parameters<typeof updateNote>[1]; mark: NewItemMark },
): Promise<LocalNote> {
  const note = await createNote(item.title, item.body, item.tags, item.starred, item.type, item.folderId, {
    wroteText: then?.mark === 'asked' && !!(item.title.trim() || item.body.trim()),
    ...(item.id ? { id: item.id } : {}),
    ...(item.createdAt ? { createdAt: item.createdAt } : {}),
    ...(item.trackers ? { trackers: item.trackers } : {}),
  });
  if (then) {
    const stamp = then.mark === 'draft'
      ? note.updatedAt
      : then.mark === 'asked-quiet'
        ? new Date(Date.parse(note.createdAt) + 1).toISOString()
        : undefined;
    await updateNote(note.id, then.patch, stamp);
  }
  return note;
}
