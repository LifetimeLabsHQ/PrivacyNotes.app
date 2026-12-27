import { isItemDrag, writeItemDrag } from './itemDrag';
import type { DayEntry } from './notesViewUtils';

/**
 * The drag of a calendar chip, bar or agenda row onto a day of the calendar.
 */

const CAL_TYPE = 'application/x-privacynotes-calendar';

/** One dated checkbox inside a note: its line and the text the line held when
 *  it was drawn. A write checks the line still holds that text. */
export type CalendarTask = { line: number; text: string; revision?: string; source?: DayEntry['taskSource'] };

/** Which occurrence, the day it was grabbed on, whether it is a bar's end
 *  grip, and the task line when the entry is a dated checkbox. */
export type CalDrag = { id: string; occurrence?: string; grab: string; edge?: 'end'; task?: CalendarTask };

/** A move the pane asks for: the item, its occurrence, and how many days
 *  (and, dropped on an hour, to which time) it goes. */
export type CalendarMove = { id: string; occurrence?: string; days: number; time?: string; task?: CalendarTask };

/** The task line an entry stands for, or none when it is a whole item. An
 *  entry with a line and no text still names its line: a move must never fall
 *  back to the whole note, and no dated task line holds the empty text, so
 *  its write is refused. */
export function taskOfEntry(entry: DayEntry): CalendarTask | undefined {
  if (entry.taskLine === undefined) return undefined;
  const source = entry.taskSource;
  const line = source?.item !== undefined ? source.line : entry.taskLine;
  return { line, text: entry.taskText ?? '', ...(source ? { source } : {}),
    ...(entry.taskRevision ? { revision: entry.taskRevision } : {}) };
}

/** A whole item rides with the item ids of a list drag, so a folder row in
 *  the sidebar still files it. A task line carries no ids: it is one line of
 *  its note, and a folder drop would file the whole note. */
export function writeCalDrag(dt: DataTransfer, data: CalDrag): void {
  if (data.task) {
    dt.clearData();
    dt.effectAllowed = 'copy';
  } else {
    writeItemDrag(dt, [data.id], '');
  }
  dt.setData(CAL_TYPE, JSON.stringify(data));
}

export function readCalDrag(dt: DataTransfer): CalDrag | null {
  try {
    const v = JSON.parse(dt.getData(CAL_TYPE)) as Partial<CalDrag>;
    if (typeof v.id !== 'string' || typeof v.grab !== 'string') return null;
    const t = v.task;
    if (t !== undefined && !(t && Number.isInteger(t.line) && t.line >= 0 && typeof t.text === 'string')) return null;
    return v as CalDrag;
  } catch {
    return null;
  }
}

/** Whether a calendar day takes this drag: a list row, or a calendar item. */
export function acceptsCalendarDrop(dt: DataTransfer | null): boolean {
  return !!dt && (isItemDrag(dt) || Array.from(dt.types).includes(CAL_TYPE));
}
