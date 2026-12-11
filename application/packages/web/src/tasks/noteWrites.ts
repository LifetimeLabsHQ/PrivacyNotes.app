// Task writes into stored notes: the edit gate, the row guard, and the Quick Tasks list.
import type { LocalNote } from '../db';
import { toLocalIso } from '../intlFormat';
import { createNote, getNote, updateNoteFrom } from '../notesRepo';
import type { TaskReminder } from '../taskReminderSyntax';
import { taskDoneNow } from '../taskDoneSyntax';
import type { TaskPriority } from '../taskPrioritySyntax';
import type { TaskItem } from './extract';
import {
  appendLinesToBody,
  completeRepeatingTaskInBody,
  deleteCheckedTasksInBody,
  moveTaskToGroupEdgeInBody,
  rescheduleTasksInBody,
  setTaskCheckedInBody,
  setTaskPriorityInBody,
  setTaskReminderInBody,
  sortTasksByStatusInBody,
  uncheckAllTasksInBody,
} from './bodyEdits';
import { appendTaskToBody, groupTaskInBody } from './completedFolds';
import { syncKanbanTaskInBody } from './kanbanSync';

/**
 * Uncheck every task in a note, starting from `body`, which the caller takes
 * from the open editor so that text still in its save delay is kept. Returns
 * the body written, or null when nothing was: the note is gone, takes no
 * edits (see `takesTaskEdit`), or no longer holds `body` (see writeFromBody).
 */
export async function uncheckAllTasksInNote(
  noteId: string,
  body: string,
  isGated: (n: LocalNote) => boolean,
): Promise<string | null> {
  const note = await getNote(noteId);
  if (!note || !takesTaskEdit(note, isGated)) return null;
  return writeFromBody(note.id, body, uncheckAllTasksInBody(body));
}

/**
 * Write `next`, made from `body`, only while the row still holds `body`: a pull
 * that stored another device's version since the caller read `body` must not be
 * overwritten by a rewrite of the older one. The editor's pending save is queued
 * ahead of this write, so a body still in its save delay is already the row's.
 */
async function writeFromBody(id: string, body: string, next: string): Promise<string | null> {
  const written = await updateNoteFrom(id, (current) => (current.body === body ? { body: next } : null));
  return written ? next : null;
}

/**
 * Run a whole-note task transform on the open note, starting from `body`,
 * which the caller takes from the open editor so text still in its save delay
 * is kept. Returns the body written, or null when nothing was: the note is
 * gone, takes no edits (see `takesTaskEdit`), or the transform changed nothing.
 */
async function rewriteTasksInNote(
  noteId: string,
  body: string,
  isGated: (n: LocalNote) => boolean,
  transform: (body: string) => string,
): Promise<string | null> {
  const note = await getNote(noteId);
  if (!note || !takesTaskEdit(note, isGated)) return null;
  const next = transform(body);
  if (next === body) return null;
  return writeFromBody(note.id, body, next);
}

export const deleteCheckedTasksInNote = (noteId: string, body: string, isGated: (n: LocalNote) => boolean) =>
  rewriteTasksInNote(noteId, body, isGated, deleteCheckedTasksInBody);

export const sortTasksByStatusInNote = (
  noteId: string,
  body: string,
  isGated: (n: LocalNote) => boolean,
  groupChecked = false,
  completedTitle = 'Completed',
) => rewriteTasksInNote(noteId, body, isGated, (b) => sortTasksByStatusInBody(b, groupChecked, completedTitle));

/**
 * Append lines to an existing item, made from `body` (the editor's text for the
 * open note, so typing still in its save delay is kept) and written only while
 * the row still holds it. An item that takes no edits (read-only or behind the
 * PIN) is never written. Returns the body written, or null when nothing was.
 */
export async function appendToNote(
  id: string,
  body: string,
  lines: string[],
  asTasks: boolean,
  isGated: (n: LocalNote) => boolean,
  opts?: { rawMarkdown?: boolean },
): Promise<string | null> {
  const note = await getNote(id);
  if (!note || !takesTaskEdit(note, isGated)) return null;
  return writeFromBody(id, body, appendLinesToBody(body, lines, asTasks, opts));
}

/**
 * The dedicated "Inbox" note used by quick-add flows. Looked up by an
 * exact title match first (user-facing - they can see and rename it);
 * created on demand if missing.
 */
const INBOX_TITLE = 'Quick Tasks';

/**
 * Whether a task edit may write into this note. A read-only note takes no
 * edits until its switch is turned off, and a note the PIN guards right now
 * (`isGated`, the view's lock predicate) takes none without the PIN.
 */
function takesTaskEdit(n: LocalNote, isGated: (n: LocalNote) => boolean): boolean {
  return n.locked !== 1 && !isGated(n);
}

/**
 * Tick or untick one task inside its note; ticking a repeating task spawns its
 * next occurrence, and `sinkChecked` / `groupChecked` make the editor's tick move.
 * Null when nothing was written: the note is gone, takes no edits, or the line
 * no longer holds the task.
 */
export async function toggleTaskInNote(
  task: TaskItem,
  checked: boolean,
  isGated: (n: LocalNote) => boolean,
  sinkChecked = false,
  groupChecked = false,
  completedTitle = 'Completed',
  stampDone = true,
): Promise<string | null> {
  const todayIso = toLocalIso(new Date());
  const doneStamp = stampDone ? taskDoneNow() : null;
  const written = await updateNoteFrom(task.noteId, (current) => {
    if (!takesTaskEdit(current, isGated)) return null;
    if (checked && task.reminder?.repeat) {
      const advanced = completeRepeatingTaskInBody(
        current.body,
        task.lineIdx,
        task.text,
        todayIso,
        sinkChecked,
        doneStamp,
        groupChecked,
        completedTitle,
      );
      if (advanced != null) return { body: advanced };
    }
    const flipped = setTaskCheckedInBody(current.body, task.lineIdx, checked, task.text, doneStamp);
    if (flipped == null) return null;
    const kanbanSynced = syncKanbanTaskInBody(flipped, task.lineIdx, checked);
    if (kanbanSynced != null) return { body: kanbanSynced };
    // The same move a tick makes in the editor, when the setting asks for it.
    if (!sinkChecked) return { body: flipped };
    return {
      body: groupChecked
        ? groupTaskInBody(flipped, task.lineIdx, checked, completedTitle)
        : moveTaskToGroupEdgeInBody(flipped, task.lineIdx),
    };
  });
  return written?.body ?? null;
}

/**
 * Set, update, or remove a priority on one task line inside its parent note.
 * Refuses read-only and PIN-gated notes, and guards against concurrent edits.
 */
export async function setTaskPriorityInNote(
  task: TaskItem,
  priority: TaskPriority | null,
  isGated: (n: LocalNote) => boolean,
): Promise<string | null> {
  const written = await updateNoteFrom(task.noteId, (current) => {
    if (!takesTaskEdit(current, isGated)) return null;
    const next = setTaskPriorityInBody(current.body, task.lineIdx, task.text, priority);
    if (next == null) return null;
    return { body: next };
  });
  return written?.body ?? null;
}

/**
 * Set, update, or remove a reminder on one task line inside its parent note.
 * Refuses read-only and PIN-gated notes, and guards against concurrent edits.
 */
export async function setTaskReminderInNote(
  task: TaskItem,
  reminder: TaskReminder | null,
  isGated: (n: LocalNote) => boolean,
): Promise<string | null> {
  const written = await updateNoteFrom(task.noteId, (current) => {
    if (!takesTaskEdit(current, isGated)) return null;
    const next = setTaskReminderInBody(current.body, task.lineIdx, task.text, reminder);
    if (next == null) return null;
    return { body: next };
  });
  return written?.body ?? null;
}

/** Reschedule open tasks inside one note in one write; refuses read-only and PIN-gated notes and edited lines. */
export async function rescheduleTasksInNote(
  noteId: string,
  targets: readonly Pick<TaskItem, 'lineIdx' | 'text'>[],
  targetDay: string,
  isGated: (n: LocalNote) => boolean,
  opts: Parameters<typeof rescheduleTasksInBody>[3] = {},
): Promise<string | null> {
  const written = await updateNoteFrom(noteId, (current) => {
    if (!takesTaskEdit(current, isGated)) return null;
    const next = rescheduleTasksInBody(current.body, targets, targetDay, opts);
    if (next == null) return null;
    return { body: next };
  });
  return written?.body ?? null;
}

/**
 * Append a task line (formatted by `formatSharedTaskLine`, or plain text) to the
 * chosen task list note while it exists, is active, is typed 'task' and takes
 * edits; otherwise to the Quick Tasks list. Returns the id of the note written,
 * or null when nothing was.
 */
export async function appendTaskToListOrQuickTasks(
  line: string,
  taskListId: string | undefined,
  activeNotes: LocalNote[],
  isGated: (n: LocalNote) => boolean,
  folderForNew: () => string | null = () => null,
): Promise<string | null> {
  const clean = line.trim();
  if (!clean) return null;
  if (taskListId) {
    const target = await getNote(taskListId);
    if (
      target &&
      target.trashed !== 1 &&
      target.archived !== 1 &&
      target.deleted !== 1 &&
      target.type === 'task' &&
      takesTaskEdit(target, isGated)
    ) {
      const written = await updateNoteFrom(target.id, (current) =>
        current.trashed !== 1 && current.archived !== 1 && current.deleted !== 1 && takesTaskEdit(current, isGated)
          ? { body: appendTaskToBody(current.body, clean) }
          : null,
      );
      if (written) return target.id;
    }
  }
  return appendQuickTask(clean, activeNotes, isGated, folderForNew);
}

/**
 * Append a quick task to the Quick Tasks note. One that takes no edits is passed
 * over like a renamed or trashed one and a new one is made, so the line never
 * goes into a note that refuses it. Returns the id written to, or null when
 * nothing was.
 */
export async function appendQuickTask(
  text: string,
  activeNotes: LocalNote[],
  isGated: (n: LocalNote) => boolean,
  /** The folder a new Quick Tasks note files into, asked only when one is made. */
  folderForNew: () => string | null = () => null,
): Promise<string | null> {
  const clean = text.trim();
  if (!clean) return null;
  const inbox = activeNotes.find(
    (n) => (n.title ?? '').trim() === INBOX_TITLE && takesTaskEdit(n, isGated),
  );
  const id = inbox?.id ?? (await createNote(INBOX_TITLE, '', [], false, 'task', folderForNew())).id;
  // Appended to the row as it stands inside the write, so a body a pull
  // stored a moment ago is kept.
  const written = await updateNoteFrom(id, (current) =>
    takesTaskEdit(current, isGated) ? { body: appendTaskToBody(current.body, clean) } : null,
  );
  return written ? id : null;
}
