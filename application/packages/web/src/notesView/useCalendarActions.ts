import { useRef, useState } from 'react';
import type { LocalNote } from '../db';
import { splitOffCopy, updateNoteFrom } from '../notesRepo';
import { traitsOf } from '../noteTypes';
import { entryDayOf, journalDatePatch, schedulePatch, type JournalTitleFormat } from '../notesViewUtils';
import {
  applyScheduleEdit,
  dayNumber,
  detachOccurrence,
  isLastDayOfMonth,
  isMonthlyLastDay,
  liveOccurrence,
  occurrencesOf,
  scheduleOf,
  shiftDay,
  splitSeries,
  type ScheduleEdit,
} from '../schedule';

type EventContent = Partial<Pick<LocalNote, 'title' | 'body' | 'folderId'>>;

/** The three answers to "Change this item?" on a repeating event. */
type SeriesScope = 'this' | 'following' | 'all';

/** A question the shell draws as a ConfirmModal with three answers, naming the occurrence's day. */
export type SeriesQuestion = { kind: 'change' | 'delete'; title: string; day: string; allowFollowing?: boolean; allowAll?: boolean; cancel?: () => void; answer: (scope: SeriesScope) => void };

/**
 * Every schedule write the calendar makes: a move, a new end day, a Schedule view field,
 * a dropped list row, a delete. One path per side effect, so a repeating event asks the same
 * question wherever the change came from, and a journal entry's day goes through `journalDatePatch`.
 */
export function useCalendarActions(deps: {
  notes: readonly LocalNote[];
  isNoteLocked: (n: LocalNote) => boolean;
  titles: () => { format: JournalTitleFormat; suffix: string; locale: string; pattern?: string };
  patchLocal: (id: string, patch: Partial<LocalNote>, updatedAt: string, opts?: { edit?: false }) => void;
  scheduleSync: () => void;
  refresh: () => Promise<unknown>;
  /** Called after a schedule write, so reminders re-plan. */
  onScheduleChanged?: () => void;
  displayTitle: (n: LocalNote) => string;
  /** A split made a copy that now holds the occurrence the item was open on. */
  onSplit?: (fromId: string, copyId: string) => void;
  /** Gate a copy of an item the PIN guards right now, as every other copy is. */
  gateCopy?: (id: string) => void;
  /** Ask for the PIN, then run the action: the trash path's ask. */
  requestPinGate?: (action: () => Promise<void>, purpose: 'delete') => void;
}) {
  const latest = useRef(deps);
  latest.current = deps;
  const [question, setQuestion] = useState<SeriesQuestion | null>(null);

  async function write(id: string, build: (current: LocalNote) => Record<string, unknown> | null, content?: EventContent): Promise<boolean> {
    const opts = content ? undefined : { edit: false as const };
    const written = await updateNoteFrom(id, (current) => {
      const trackers = build(current);
      return trackers ? { ...content, trackers } : null;
    }, opts);
    if (!written) return false;
    deps.patchLocal(id, written, new Date().toISOString(), opts);
    deps.scheduleSync();
    deps.onScheduleChanged?.();
    return true;
  }

  /** One edit on one item, made on the occurrence that starts on `anchor`. */
  async function applyTo(id: string, anchor: string, edit: ScheduleEdit, content?: EventContent, scope?: { gated: boolean; first?: boolean }) {
    const item = deps.notes.find((n) => n.id === id);
    if (!item) return false;
    const gated = scope?.gated ?? (!content && deps.isNoteLocked(item));
    // A journal entry moves through its own patch, which renames a generated title.
    if (item.type === 'journal' && edit.shiftDays) {
      const day = shiftDay(entryDayOf(item), edit.shiftDays);
      const written = await updateNoteFrom(id, (current) => {
        const moved = journalDatePatch(current, day, deps.titles(), { keepTitle: deps.isNoteLocked(current) });
        if (!moved) return null;
        const rest: ScheduleEdit = { ...edit, shiftDays: 0 };
        return { ...moved, trackers: applyScheduleEdit(moved.trackers, 'journal', day, rest) };
      }, { edit: false });
      if (written) {
        deps.patchLocal(id, written, new Date().toISOString(), { edit: false });
        deps.scheduleSync();
        deps.onScheduleChanged?.();
      }
      return !!written;
    }
    return write(id, (current) => {
      if (!canMoveSeries(current, anchor, edit)) return null;
      if (current.type !== item.type || current.deleted || current.trashed) return null;
      if (current.type === 'event' && !gated && latest.current.isNoteLocked(current)) return null;
      if (scope && (!isLive(current, anchor) || (scope.first && current.trackers?.journalDate !== anchor))) return null;
      const base = current.type === 'journal' && typeof current.trackers?.journalDate !== 'string'
        ? { ...current.trackers, journalDate: entryDayOf(current) }
        : current.trackers;
      if (item.type === 'event') {
        const live = scheduleOf(base, current.type);
        const shown = scheduleOf(item.trackers, item.type);
        if (!live || current.type !== item.type || !!live.repeat !== !!shown?.repeat) return null;
        if (!scope && shown?.repeat && (edit.shiftDays || edit.end !== undefined) && !isLive(current, anchor)) return null;
        if (!shown?.repeat && live.day !== anchor && (edit.shiftDays || edit.end !== undefined)) {
          // A picked date is a destination. Applying the screen's delta again would move it twice.
          const shift = edit.shiftDays ? diffDays(live.day, shiftDay(anchor, edit.shiftDays)) : 0;
          if (!content && !shift && Object.keys(edit).length === 1 && edit.shiftDays) return null;
          const end = edit.end && !edit.shiftDays ? shiftDay(edit.end, diffDays(anchor, live.day)) : edit.end;
          return applyScheduleEdit(base, current.type, live.day, { ...edit, shiftDays: shift, end });
        }
      }
      return applyScheduleEdit(base, current.type, anchor, edit);
    }, content);
  }

  /** The copy and the series' new rule in one write, both from the stored row. */
  async function split(item: LocalNote, gated: boolean, build: (src: LocalNote) => { copy: Record<string, unknown>; series: Record<string, unknown> } | null, content?: EventContent) {
    const done = await splitOffCopy(item.id, (src) => {
      if (src.type !== item.type || src.trashed || (!gated && latest.current.isNoteLocked(src))) return null;
      return build(src);
    }, content);
    if (!done) return false as const;
    if (gated) deps.gateCopy?.(done.copy.id);
    deps.patchLocal(item.id, done.series, new Date().toISOString(), { edit: false });
    deps.scheduleSync();
    await deps.refresh();
    deps.onSplit?.(item.id, done.copy.id);
    deps.onScheduleChanged?.();
    return done.copy;
  }

  /**
   * "This occurrence": the series skips the day, a copy holds the edit. Both
   * halves are built from the stored row, so a skip or a repeat change synced
   * while the question was open is kept, and a day the series lost since
   * splits nothing.
   */
  async function editOccurrence(item: LocalNote, gated: boolean, occurrence: string, edit: ScheduleEdit, content?: EventContent) {
    return split(item, gated, (src) => {
      const d = isLive(src, occurrence) ? detachOccurrence(src.trackers ?? {}, item.id, occurrence, src.type) : null;
      return d ? { copy: applyScheduleEdit(d.copyTrackers, src.type, occurrence, edit), series: { ...src.trackers, repeat: d.seriesRepeat } } : null;
    }, content);
  }

  /** "This and following": the series ends the day before, a new one carries the edit. */
  async function editFollowing(item: LocalNote, gated: boolean, occurrence: string, edit: ScheduleEdit, content?: EventContent) {
    if (!splitSeries(item.trackers ?? {}, occurrence, item.type)) {
      return applyTo(item.id, occurrence, edit, content, { gated, first: true });
    }
    return split(item, gated, (src) => {
      const d = isLive(src, occurrence) ? splitSeries(src.trackers ?? {}, occurrence, src.type) : null;
      if (!d || !canMoveSeries({ ...src, trackers: d.restTrackers }, occurrence, edit)) return null;
      return { copy: applyScheduleEdit(d.restTrackers, src.type, occurrence, edit), series: { ...src.trackers, repeat: d.seriesRepeat } };
    }, content);
  }

  /**
   * Change an item's schedule from the calendar or the Schedule view. A
   * repeating event opened on an occurrence asks which part of the series the
   * change is for; a change to the repeat itself is always for the series.
   */
  async function edit(id: string, occurrence: string | null | undefined, change: ScheduleEdit, content?: EventContent) {
    const item = deps.notes.find((n) => n.id === id);
    if (!item) return false;
    const s = scheduleOf(item.trackers as Record<string, unknown> | undefined, item.type, item.type === 'journal' ? entryDayOf(item) : undefined);
    const occ = liveOccurrence(item.trackers as Record<string, unknown> | undefined, item.type, occurrence);
    // A day the series no longer holds (a stale drag, a screen behind a sync)
    // acts on nothing: falling back to the series would change all of it unasked.
    if (occurrence && s?.repeat && change.repeat === undefined && !occ) return false;
    const anchor = occ ?? s?.day ?? entryDayOf(item);
    if (!s?.repeat || change.repeat !== undefined || !occ) {
      return applyTo(id, anchor, change, content);
    }
    // ConfirmModal closes after every choice. Resolve the scope before its
    // close callback can cancel, and leave the draft intact until the write succeeds.
    // An already gated drag may create a gated copy. Refuse an edit
    // when the gate closed while the question was open.
    const gated = !content && deps.isNoteLocked(item);
    const tail = splitSeries(item.trackers ?? {}, occ, item.type);
    const allowAll = canMoveSeries(item, occ, change);
    const allowFollowing = tail ? canMoveSeries({ ...item, trackers: tail.restTrackers }, occ, change) : allowAll;
    const scope = await new Promise<SeriesScope | null>((resolve) => {
      setQuestion({
        kind: 'change', title: deps.displayTitle(item), day: occ, allowFollowing, allowAll,
        answer: resolve, cancel: () => resolve(null),
      });
    });
    if (scope === 'this') return editOccurrence(item, gated, occ, change, content);
    if ((scope === 'all' && !allowAll) || (scope === 'following' && !allowFollowing)) return false;
    if (scope === 'following') return editFollowing(item, gated, occ, change, content);
    if (scope === 'all') return applyTo(id, occ, change, content, { gated });
    return false;
  }

  /** List rows dropped on a day (and an hour): each takes that day. */
  async function scheduleItems(ids: readonly string[], day: string, time?: string): Promise<void> {
    for (const id of ids) {
      const item = deps.notes.find((n) => n.id === id);
      if (!item) continue;
      const { dated } = traitsOf(item.type);
      if (dated === 'entry') {
        await applyTo(id, entryDayOf(item), { shiftDays: diffDays(entryDayOf(item), day), ...(time ? { time } : {}) });
      } else if (dated === 'schedule') {
        const s = scheduleOf(item.trackers as Record<string, unknown> | undefined, item.type);
        if (s?.repeat) continue;
        if (!s) await write(id, (current) => schedulePatch(current, day)?.trackers ?? null);
        else if (s.day !== day) await applyTo(id, s.day, { shiftDays: diffDays(s.day, day) });
        if (time) await applyTo(id, day, { time });
      }
    }
  }

  /**
   * Delete from the calendar: a repeating event opened on an occurrence asks
   * which part goes. "This occurrence" skips the day; "This and following"
   * ends the series the day before (all of it when that is the first);
   * "All" moves the item to the trash. Only a whole item falls through to Trash.
   */
  function deleteOccurrence(id: string, occurrence: string | null | undefined, trashAll: () => void, after?: () => void, wasRepeating?: boolean): boolean {
    const item = deps.notes.find((n) => n.id === id);
    const s = item ? scheduleOf(item.trackers as Record<string, unknown> | undefined, item.type) : null;
    if (!occurrence) return false;
    if (!item || (wasRepeating !== undefined && wasRepeating !== !!s?.repeat)) return true;
    if (!s?.repeat) return s?.day !== occurrence;
    if (!isLive(item, occurrence)) return true;
    setQuestion({
      kind: 'delete',
      title: deps.displayTitle(item),
      day: occurrence,
      answer: (scope) => {
        const latestItem = latest.current.notes.find((n) => n.id === id);
        if (!latestItem || !isLive(latestItem, occurrence)) return;
        if (scope === 'all' || (scope === 'following' && occurrence <= s.day)) {
          if (scope === 'following' && latestItem.trackers?.journalDate !== occurrence) return;
          trashAll();
          return;
        }
        const run = async () => {
          after?.();
          if (scope === 'this') {
            await write(id, (current) => {
              const cur = scheduleOf(current.trackers as Record<string, unknown> | undefined, current.type);
              if (!cur?.repeat || !isLive(current, occurrence)) return null;
              return { ...current.trackers, repeat: { ...cur.repeat, skip: [...new Set([...(cur.repeat.skip ?? []), occurrence])].sort() } };
            });
            return;
          }
          await write(id, (current) => {
            const cur = scheduleOf(current.trackers as Record<string, unknown> | undefined, current.type);
            if (!cur?.repeat || !isLive(current, occurrence)) return null;
            const { count: _count, ...rest } = cur.repeat;
            return { ...current.trackers, repeat: { ...rest, until: shiftDay(occurrence, -1) } };
          });
        };
        // Deleting part of an item behind the PIN asks for it, as deleting all of it does.
        if (latest.current.isNoteLocked(latestItem) && deps.requestPinGate) deps.requestPinGate(run, 'delete');
        else void run();
      },
    });
    return true;
  }

  return { question, dismissQuestion: () => { question?.cancel?.(); setQuestion(null); }, edit, scheduleItems, deleteOccurrence };
}

/** Whether a day is still a live occurrence of the item as it is stored or
 *  shown: another tab can skip it or shorten the count while a question is open. */
function isLive(n: LocalNote, day: string): boolean {
  return liveOccurrence(n.trackers as Record<string, unknown> | undefined, n.type, day) !== null;
}

function canMoveSeries(item: LocalNote, anchor: string, edit: ScheduleEdit): boolean {
  const shift = edit.shiftDays;
  if (!shift || edit.repeat !== undefined) return true;
  const s = scheduleOf(item.trackers, item.type);
  const rule = s?.repeat;
  if (!s || !rule) return true;
  const drop = shiftDay(anchor, shift);
  const moved = applyScheduleEdit(item.trackers, item.type, anchor, edit);
  if (rule.every === 'week' && rule.interval > 1 && rule.weekdays) {
    // Two interval weeks cover both the initial partial week and the
    // repeating pattern. A short series may end before a crossing matters.
    const end = shiftDay(s.day, 14 * rule.interval);
    const before = occurrencesOf(s.day, rule, s.day, end);
    const after = scheduleOf(moved, item.type)!;
    const days = occurrencesOf(after.day, after.repeat, after.day, shiftDay(end, shift));
    if (before.length !== days.length || before.some((d, i) => shiftDay(d, shift) !== days[i])) return false;
  }
  if (rule.count !== 1 && isMonthlyLastDay(rule) && !isLastDayOfMonth(drop)) return false;
  return liveOccurrence(moved, item.type, drop) !== null;
}

function diffDays(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}
