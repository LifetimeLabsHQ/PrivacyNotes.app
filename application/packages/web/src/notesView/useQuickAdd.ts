import type { QuickAdd, QuickAddType } from '../quickAdd';
import { toLocalIso, deriveDisplayTitle } from '../notesViewUtils';
import { firstRootIn, type SpaceId } from '../spaces';
import { newItemTags, newEventAlerts, newItemBody, newJournalTitle, makeNewItem } from '../newItem';
import { defaultEventTimes, withSchedule, type Alert } from '../schedule';
import { dayAtNoon } from '../MonthGrid';
import { withPriority } from '../taskPrioritySyntax';
import { askForRemindersOnce } from './useReminders';
import { CREATE_PREFIX } from '../switcherQuery';
import { proUnlocked } from '../demo';
import type { LocalNote } from '../db';
import { appendToNote, appendLinesToBody } from '../tasks';
import { createNote } from '../notesRepo';
import type { UserSettings } from '../userSettings';
import type { Authed } from './shellTypes';
import type { useTemplates } from '../templates/useTemplates';
import type { RefObject, Dispatch, SetStateAction } from 'react';
import type { useCalendarPillar } from './useCalendarPillar';
import type { EditorHandle } from '../Editor';
import type { TFunction } from 'i18next';
import type { useShellState } from './useShellState';
import type { useSpacesState } from './useSpacesState';

/**
 * The quick add: create what it parsed, open it, and add a task to a list or to a new one.
 * `calendarDefaults` is declared further down, so it comes as `getCalendarDefaults()`.
 */
export function useQuickAdd(args: {
  shell: ReturnType<typeof useShellState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  userSettings: UserSettings;
  handleCreateFolder: (name: string, parentId: string | null, space?: SpaceId) => string | null;
  inheritedFolderId: () => string | null;
  inheritedTags: () => string[];
  auth: Authed;
  getCalendarDefaults: () => { timed: Alert[]; allDay: Alert[]; };
  templates: ReturnType<typeof useTemplates>;
  refresh: () => Promise<LocalNote[]>;
  pendingFocus: RefObject<"body" | "title" | null>;
  calendar: ReturnType<typeof useCalendarPillar>;
  revealNote: (match: LocalNote, opts?: { openBookmark?: boolean; }) => void;
  setQuickAddAt: Dispatch<SetStateAction<{ defaultDay?: string; time?: string; timeEnd?: string; } | null>>;
  setQuickSwitcherQuery: Dispatch<SetStateAction<string | null>>;
  setQuickSwitcherMount: Dispatch<SetStateAction<number>>;
  editorRef: RefObject<EditorHandle | null>;
  isNoteLocked: (n: LocalNote) => boolean;
  applyTaskRewrite: (n: LocalNote, rewrite: (id: string, body: string, isGated: (n: LocalNote) => boolean) => Promise<string | null>) => Promise<void>;
  t: TFunction<"notes", undefined>;
  scheduleSync: () => void;
}) {
  const {
    shell, spacesBag, userSettings, handleCreateFolder, inheritedFolderId, inheritedTags, auth, getCalendarDefaults, templates,
    refresh, pendingFocus, calendar, revealNote, setQuickAddAt, setQuickSwitcherQuery, setQuickSwitcherMount, editorRef,
    isNoteLocked, applyTaskRewrite, t, scheduleSync,
  } = args;
  const { view, setDrawerOpen, flashToast } = shell;
  const { spaceOfFolder, spaceName } = spacesBag;
  /**
   * Create what the quick add read: an event by default, or a note, a task
   * list or a journal entry, with its schedule, tags, folder and space. It
   * takes the open folder and tag where the words name none, and a new event
   * takes the default alert of Settings › Date & Time › Calendar where alerts are open. It
   * opens in place of the calendar there, and in its own pillar elsewhere.
   * Spec: docs/internal/specs/calendar-pillar-spec.md (step 8, decision 7)
   */
  async function createFromQuickAdd(q: QuickAdd, type: QuickAddType, skipDefaultTemplate = false) {
    // An event and a journal entry live on a day; a note or a task list gets
    // one only when the words gave it, so it is not on the calendar unasked.
    const dated = type === 'event' || type === 'journal' || !!q.day;
    const day = q.day ?? toLocalIso(new Date());
    // "@work" with no Work folder yet makes one, put in Work: a new top
    // folder lands in the space that is open, which may be Personal.
    const folderId = q.folderId
      ?? (q.space === 'personal' ? null
        : q.space
          ? (firstRootIn(userSettings.folders, spaceOfFolder, q.space) ?? handleCreateFolder(spaceName(q.space), null, q.space))
          : inheritedFolderId());
    const tags = newItemTags(inheritedTags(), q.tags);
    const eventFallback = type === 'event' && !q.time && !q.end ? defaultEventTimes() : null;
    const startTime = q.time ?? eventFallback?.time;
    const endTime = q.time ? q.timeEnd : eventFallback?.timeEnd;
    const alerts = q.alerts.length
      ? q.alerts
      : type === 'event' ? newEventAlerts(auth.isPro, getCalendarDefaults(), !!startTime) : [];
    const body = newItemBody(type, userSettings.editorMode);
    const title = type === 'journal' && !q.title ? newJournalTitle(dayAtNoon(day), userSettings) : q.title;
    const scheduledTrackers = !dated ? undefined : withSchedule({ journalDate: day }, type, {
      ...(q.end ? { end: q.end } : {}),
      ...(startTime ? { time: startTime } : {}),
      ...(endTime ? { timeEnd: endTime } : {}),
      ...(q.repeat ? { repeat: q.repeat } : {}),
      ...(alerts.length ? { alerts } : {}),
    });
    const trackers = q.priority ? withPriority(scheduledTrackers, q.priority) : scheduledTrackers;
    if (!skipDefaultTemplate && templates.findDefaultTemplate(type)) {
      const applied = await templates.applyDefaultTemplateFor(type, {
        titleOverride: q.title || undefined,
        folderId,
        extraTags: tags,
        referenceDate: dayAtNoon(day),
        trackers,
        openInCalendar: view === 'calendar',
        onBlankFallback: () => createFromQuickAdd(q, type, true),
      });
      if (applied.handled) {
        if (alerts.length) askForRemindersOnce();
        return;
      }
    }
    // Asked for by name, so leaving it is never the untouched draft (a task
    // list or a journal entry has a title the stamp would ignore). An
    // undated note is marked the same way, with no schedule.
    const note = await makeNewItem({ title, body, tags, starred: false, type, folderId }, { patch: trackers ? { trackers } : { title }, mark: 'asked' });
    if (alerts.length) askForRemindersOnce();
    const fresh = (await refresh()).find((n) => n.id === note.id);
    pendingFocus.current = title ? 'body' : 'title';
    if (view === 'calendar') calendar.openItem(note.id);
    else if (fresh) revealNote(fresh, { openBookmark: false });
    setDrawerOpen(false);
  }

  /** The quick add: the switcher with "+" typed, and a cell's day and time
   *  for as long as the "+" stays. Spec: docs/internal/specs/quick-add-prefix.md */
  function openQuickAdd(at: { defaultDay?: string; time?: string; timeEnd?: string } = {}) {
    setQuickAddAt(at);
    setQuickSwitcherQuery(CREATE_PREFIX);
    // An open switcher starts over with "+": the query it holds is not the
    // quick add the door asked for.
    setQuickSwitcherMount((n) => n + 1);
  }

  /** Parse priority & reminder syntax on a single quick-task line (lazy-loads `quickAdd.ts`). */
  async function formatQuickTask(line: string): Promise<string> {
    const { formatQuickTaskInput } = await import('../quickTaskLine');
    return formatQuickTaskInput(line, proUnlocked(auth.isPro));
  }

  /**
   * The quick add's "text >> name": add the text to an item that exists, as
   * tasks to a task list and as a paragraph to anything else, and stay where
   * the user is. Written through the same path as the "..." menu's task
   * rewrites, so the open note takes it as one Undo step.
   */
  async function handleAppendFromQuickAdd(n: LocalNote, lines: string[], asTasks: boolean) {
    editorRef.current?.flushPendingSave();
    const title = deriveDisplayTitle(n, isNoteLocked(n));
    const formatted = asTasks ? await Promise.all(lines.map((l) => formatQuickTask(l))) : lines;
    let written = false;
    await applyTaskRewrite(n, async (id, body, isGated) => {
      const next = await appendToNote(id, body, formatted, asTasks, isGated, asTasks ? { rawMarkdown: true } : undefined);
      written = next != null;
      return next;
    });
    flashToast(t(written ? 'shell:quickAdd.added' : 'shell:quickAdd.notAdded', { title }));
  }

  /** "milk, eggs >> groceries" with no item of that name: a task list of
   *  that name with the lines as its tasks, filed where a quick add files,
   *  and the user stays where they are. */
  async function handleNewListFromQuickAdd(title: string, lines: string[]) {
    const empty = newItemBody('task', userSettings.editorMode);
    const formatted = await Promise.all(lines.map((l) => formatQuickTask(l)));
    await createNote(title, appendLinesToBody(empty, formatted, true, { rawMarkdown: true }), inheritedTags(), false, 'task', inheritedFolderId());
    await refresh();
    scheduleSync();
    flashToast(t('shell:quickAdd.added', { title }));
  }
  return { createFromQuickAdd, openQuickAdd, formatQuickTask, handleAppendFromQuickAdd, handleNewListFromQuickAdd };
}
