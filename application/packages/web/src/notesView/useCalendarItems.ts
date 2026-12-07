import { reusableCheckInForDay } from '../checkIn';
import { journalTitle, toLocalIso, journalDatePatch, schedulePatch } from '../notesViewUtils';
import { activeLocale } from '../languages';
import { createNote, updateNote, updateNoteFrom } from '../notesRepo';
import { noteSpace } from '../spaces';
import { type TaskPriority, withPriority } from '../taskPrioritySyntax';
import { isFeedItemId } from '../calendarFeeds';
import type { CalendarCreateDraft } from '../CalendarEventModal';
import { newItemBody, makeNewItem } from '../newItem';
import { withSchedule } from '../schedule';
import { askForRemindersOnce } from './useReminders';
import type { RefObject } from 'react';
import type { LocalNote } from '../db';
import type { useTemplates } from '../templates/useTemplates';
import type { UserSettings } from '../userSettings';
import type { NoteOwnColor } from '../itemStyles';
import type { useCalendarPillar } from './useCalendarPillar';
import type { useShellState } from './useShellState';
import type { useSpacesState } from './useSpacesState';

/**
 * Handlers for dated items: backfill, a journal entry for a day, dates and priority,
 * and inspect, create, save and open from the Calendar.
 */
export function useCalendarItems(args: {
  shell: ReturnType<typeof useShellState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  spaceFolderForNew: () => string | null;
  checkInNotesRef: RefObject<LocalNote[]>;
  isNoteLocked: (n: LocalNote) => boolean;
  templates: ReturnType<typeof useTemplates>;
  pendingFocus: RefObject<"body" | "title" | null>;
  userSettings: UserSettings;
  refresh: () => Promise<LocalNote[]>;
  liveNotes: LocalNote[];
  revealNote: (match: LocalNote, opts?: { openBookmark?: boolean; }) => void;
  handleSelectNote: (id: string) => Promise<void>;
  patchLocal: (id: string, patch: Partial<LocalNote>, nextUpdatedAt: string, opts?: { edit?: false; }) => void;
  scheduleSync: () => void;
  inheritedFolderId: () => string | null;
  inheritedTags: () => string[];
  setNoteColor: (noteId: string, color: NoteOwnColor | null) => void;
  calendar: ReturnType<typeof useCalendarPillar>;
}) {
  const {
    shell, spacesBag, spaceFolderForNew, checkInNotesRef, isNoteLocked, templates, pendingFocus, userSettings, refresh,
    liveNotes, revealNote, handleSelectNote, patchLocal, scheduleSync, inheritedFolderId, inheritedTags, setNoteColor, calendar,
  } = args;
  const { setSelectedId, setDrawerOpen, view, setView, setFeedEvent, setCalendarModal } = shell;
  const { filterSpace, spaceOfFolder } = spacesBag;
  async function handleBackfillDate(isoDate: string, skipDefaultTemplate = false) {
    const targetFolderId = spaceFolderForNew();
    const reusable = reusableCheckInForDay(checkInNotesRef.current, isoDate, isNoteLocked);
    const matchingReusable = reusable && (reusable.folderId ?? null) === (targetFolderId ?? null) ? reusable : undefined;
    // Noon avoids the DST edge where midnight local does not exist.
    const date = new Date(isoDate + 'T12:00:00');
    if (!skipDefaultTemplate && templates.findDefaultTemplate('journal')) {
      const applied = await templates.applyDefaultTemplateFor('journal', {
        folderId: targetFolderId,
        referenceDate: date,
        reuseJournalEntry: matchingReusable,
        onBlankFallback: () => handleBackfillDate(isoDate, true),
      });
      if (applied.handled) return;
    }
    if (matchingReusable) {
      pendingFocus.current = 'body';
      setSelectedId(matchingReusable.id);
      setDrawerOpen(false);
      return;
    }
    const title = journalTitle(
      date,
      userSettings.journalTitleFormat,
      userSettings.journalTitleSuffix,
      activeLocale(),
      userSettings.journalTitlePattern,
    );
    const note = await createNote(title, '', undefined, undefined, 'journal', targetFolderId);
    const todayLocal = toLocalIso(new Date());
    // Birth timestamp again, same reason as handleNew: the stamp is ours,
    // not the user's, so it must not read as an edit. Leaving it to bump
    // would make the discard check a race between two new Date() calls
    // that can land in the same millisecond. (#122)
    await updateNote(note.id, {
      trackers: {
        ...(note.trackers as Record<string, unknown> | undefined),
        journalDate: isoDate,
        ...(isoDate < todayLocal ? { backfilled: true } : {}),
      },
    }, note.updatedAt);
    await refresh();
    setSelectedId(note.id);
    setDrawerOpen(false);
  }

  /** Open a journal entry from the calendar, in the Journals pillar wherever
   *  the calendar was opened from. */
  function openJournalEntry(id: string) {
    // An entry the open space hides opens its own space, as a note-link does.
    const entry = filterSpace ? liveNotes.find((n) => n.id === id) : undefined;
    if (entry && filterSpace && noteSpace(entry, spaceOfFolder) !== filterSpace) {
      revealNote(entry);
      return;
    }
    // Home's check-in and calendar cards open the entry in place.
    if (view !== 'journal' && view !== 'dashboard') setView('journal');
    void handleSelectNote(id);
  }

  /** Create an entry for a day from the footer calendar. It lands in Journals,
   *  and it inherits no folder or tag, as a backfilled entry never does. */
  function createJournalEntryFor(day: string) {
    if (view !== 'journal' && view !== 'dashboard') setView('journal');
    void handleBackfillDate(day);
  }

  /** Move a journal entry to another day (journalDatePatch). The app's own
   *  bookkeeping, so the "last edited" date stays (`edit: false`). An entry
   *  behind its PIN gate keeps its title, judged on the row the write reads. */
  async function setJournalDate(id: string, day: string) {
    const titles = {
      format: userSettings.journalTitleFormat,
      suffix: userSettings.journalTitleSuffix,
      locale: activeLocale(),
      pattern: userSettings.journalTitlePattern,
    };
    // Built from the row inside the write: a pull between a separate read and
    // the write would otherwise lose what it brought.
    const written = await updateNoteFrom(id, (current) => journalDatePatch(current, day, titles, { keepTitle: isNoteLocked(current) }), { edit: false });
    if (!written) return;
    patchLocal(id, written, new Date().toISOString(), { edit: false });
    scheduleSync();
  }

  /** Attach a plain note to a day, or take the day away (schedulePatch).
   *  Bookkeeping like a journal entry's day: "last edited" stays. */
  async function setNoteDate(id: string, day: string | null) {
    const written = await updateNoteFrom(id, (current) => schedulePatch(current, day), { edit: false });
    if (!written) return;
    patchLocal(id, written, new Date().toISOString(), { edit: false });
    scheduleSync();
  }

  /** Set or clear whole-item priority (`trackers.priority`) without bumping "last edited". */
  async function setNotePriority(id: string, priority: TaskPriority | null) {
    const written = await updateNoteFrom(
      id,
      (current) => ({ trackers: withPriority(current.trackers as Record<string, unknown> | undefined, priority) }),
      { edit: false },
    );
    if (!written) return;
    patchLocal(id, written, new Date().toISOString(), { edit: false });
    scheduleSync();
  }

  /** Open an unlocked Calendar event directly in the compact editable event
   *  modal right over the grid; documents (notes, task lists, journals),
   *  PIN-gated items, contacts, and vault items open directly in full view,
   *  and subscribed WebCal feeds open in FeedEventModal. */
  function inspectCalendarItem(id: string, occurrence?: string) {
    if (isFeedItemId(id)) {
      setFeedEvent({ id, occurrence });
      return;
    }
    const item = liveNotes.find((n) => n.id === id);
    if (!item) return;
    if (!isNoteLocked(item) && item.type === 'event') {
      setCalendarModal({ mode: 'edit', id, occurrence });
      return;
    }
    openCalendarItem(id, occurrence);
  }

  /** Open the compact event creation dialog on a day (and optional time range). */
  function openCalendarCreate(day: string, time?: string, timeEnd?: string) {
    setCalendarModal({ mode: 'create', day, ...(time ? { time } : {}), ...(timeEnd ? { timeEnd } : {}) });
  }

  /** Create an event from the compact Calendar modal. `openEditor` jumps
   *  straight into the full editor; Save keeps the user on the grid. */
  async function createFromCalendarModal(draft: CalendarCreateDraft, opts: { openEditor: boolean }) {
    const folderId = draft.folderId ?? inheritedFolderId();
    const tags = inheritedTags();
    const body = draft.body.trim() ? draft.body : newItemBody('event', userSettings.editorMode);
    const trackers = withSchedule({ journalDate: draft.day }, 'event', {
      ...(draft.end ? { end: draft.end } : {}),
      ...(draft.time ? { time: draft.time } : {}),
      ...(draft.timeEnd ? { timeEnd: draft.timeEnd } : {}),
      ...(draft.repeat ? { repeat: draft.repeat } : {}),
      ...(draft.alerts.length ? { alerts: draft.alerts } : {}),
    });
    const note = await makeNewItem(
      { title: draft.title, body, tags, starred: false, type: 'event', folderId },
      { patch: { trackers }, mark: 'asked' },
    );
    if (draft.color) setNoteColor(note.id, draft.color);
    if (draft.alerts.length) askForRemindersOnce();
    const fresh = (await refresh()).find((n) => n.id === note.id);
    if (opts.openEditor) {
      pendingFocus.current = draft.title ? 'body' : 'title';
      if (view === 'calendar') calendar.openItem(note.id);
      else if (fresh) revealNote(fresh, { openBookmark: false });
      setDrawerOpen(false);
    }
  }

  /** Update title, plain body, and/or folder of an existing item from the compact Calendar edit modal. */
  async function saveCalendarItemContent(
    id: string,
    patch: { title?: string; body?: string; folderId?: string | null },
  ) {
    const written = await updateNoteFrom(id, () => patch);
    if (!written) return;
    patchLocal(id, written, new Date().toISOString());
    scheduleSync();
  }

  /** Open an item from a calendar: a journal entry in Journals, anything
   *  else in its own pillar, as a note-link does. */
  function openCalendarItem(id: string, occurrence?: string) {
    if (isFeedItemId(id)) {
      setFeedEvent({ id, occurrence });
      return;
    }
    const item = liveNotes.find((n) => n.id === id);
    if (!item) return;
    // In the Calendar an item opens in place of the month, with a Back row.
    if (view === 'calendar') {
      calendar.openItem(id, occurrence);
      return;
    }
    // Home opens it beside its widgets, and closing it comes back to Home.
    // Spec: docs/internal/specs/dashboard.md (section 2)
    if (view === 'dashboard') {
      void handleSelectNote(id);
      return;
    }
    if (item.type === 'journal') openJournalEntry(id);
    else revealNote(item, { openBookmark: false });
  }

  /** A note or a task list for a day, from an empty calendar day. It takes
   *  the birth stamp, as a dated journal entry does, so the date is not an
   *  edit. Spec: docs/internal/specs/note-date.md (section 4) */
  async function createDatedItem(type: 'note' | 'task', day: string) {
    // The open folder and tag, as the New button gives them: a note born
    // outside the filtered list would leave it, and the list would select
    // another note in its place.
    const note = await makeNewItem(
      { title: '', body: newItemBody(type, userSettings.editorMode), tags: inheritedTags(), starred: false, type, folderId: inheritedFolderId() },
      { patch: { trackers: { journalDate: day } }, mark: 'draft' },
    );
    await refresh();
    setSelectedId(note.id);
    setDrawerOpen(false);
  }
  return {
    handleBackfillDate, openJournalEntry, createJournalEntryFor, setJournalDate, setNoteDate, setNotePriority, inspectCalendarItem,
    openCalendarCreate, createFromCalendarModal, saveCalendarItemContent, openCalendarItem, createDatedItem,
  };
}
