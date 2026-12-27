import { isStandaloneType } from './standaloneType';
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
import { KANBAN_BODY, syncKanbanTaskInBody, type CardInsertion } from './kanbanSync';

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
  opts?: { rawMarkdown?: boolean; expected?: LocalNote; current?: () => boolean },
): Promise<string | null> {
  const next = appendLinesToBody(body, lines, asTasks, opts);
  const written = await updateNoteFrom(id, current => {
    const target = opts?.expected;
    if (!takesTaskEdit(current, isGated) || current.deleted || current.trashed || current.archived ||
      current.body !== body || opts?.current?.() === false) return null;
    if (target && (target.id !== current.id || current.title !== target.title || current.type !== target.type ||
      current.folderId !== target.folderId || KANBAN_BODY.test(body))) return null;
    if (asTasks ? current.type !== 'task' : current.type !== 'note' && current.type !== 'journal') return null;
    return { body: next };
  });
  return written ? next : null;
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
  return !isStandaloneType(n.type) && n.locked !== 1 && !isGated(n);
}

export type TaskToggle = TaskItem & {
  inserted?: (at: number, count: number, body: string) => void;
  batchBody?: string;
};

/**
 * Tick or untick one task inside its note; ticking a repeating task spawns its
 * next occurrence, and `sinkChecked` / `groupChecked` make the editor's tick move.
 * Null when nothing was written: the note is gone, takes no edits, or the line
 * no longer holds the task.
 */
export async function toggleTaskInNote(
  task: TaskToggle,
  checked: boolean,
  isGated: (n: LocalNote) => boolean,
  sinkChecked = false,
  groupChecked = false,
  completedTitle = 'Completed',
  stampDone = true,
  remember?: (body: string) => void,
): Promise<string | null> {
  const todayIso = toLocalIso(new Date());
  const doneStamp = stampDone ? taskDoneNow() : null;
  let insertion: [number, number] | undefined;
  const inserted: CardInsertion = (at, count) => { insertion = [at, count]; };
  const written = await updateNoteFrom(task.noteId, (current) => {
    if (!takesTaskEdit(current, isGated)) return null;
    remember?.(current.body);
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
        task.source,
        inserted,
      );
      if (advanced != null) return { body: advanced };
      if (task.source) return null;
    }
    const flipped = setTaskCheckedInBody(current.body, task.lineIdx, checked, task.text, doneStamp, task.source);
    if (flipped == null) return null;
    if (task.source?.item !== undefined) return { body: flipped };
    const kanbanSynced = syncKanbanTaskInBody(flipped, task.lineIdx, checked, inserted);
    if (kanbanSynced != null) return { body: kanbanSynced };
    // The same move a tick makes in the editor, when the setting asks for it.
    if (!sinkChecked) return { body: flipped };
    return {
      body: groupChecked
        ? groupTaskInBody(flipped, task.lineIdx, checked, completedTitle)
        : moveTaskToGroupEdgeInBody(flipped, task.lineIdx),
    };
  });
  if (written?.body !== undefined && insertion) task.inserted?.(...insertion, written.body);
  return written?.body ?? null;
}

async function editTasksInNote(
  noteId: string,
  isGated: (n: LocalNote) => boolean,
  transform: (body: string) => string | null,
  remember?: (body: string) => void,
): Promise<string | null> {
  const written = await updateNoteFrom(noteId, (current) => {
    if (!takesTaskEdit(current, isGated)) return null;
    remember?.(current.body);
    const body = transform(current.body);
    return body == null ? null : { body };
  });
  return written?.body ?? null;
}

/**
 * Set, update, or remove a priority on one task line inside its parent note.
 * Refuses read-only and PIN-gated notes, and guards against concurrent edits.
 */
export function setTaskPriorityInNote(
  task: TaskItem,
  priority: TaskPriority | null,
  isGated: (n: LocalNote) => boolean,
  remember?: (body: string) => void,
): Promise<string | null> {
  return editTasksInNote(task.noteId, isGated, (body) => setTaskPriorityInBody(body, task.lineIdx, task.text, priority, task.source), remember);
}

/**
 * Set, update, or remove a reminder on one task line inside its parent note.
 * Refuses read-only and PIN-gated notes, and guards against concurrent edits.
 */
export function setTaskReminderInNote(
  task: TaskItem,
  reminder: TaskReminder | null,
  isGated: (n: LocalNote) => boolean,
  remember?: (body: string) => void,
): Promise<string | null> {
  return editTasksInNote(task.noteId, isGated, (body) => setTaskReminderInBody(body, task.lineIdx, task.text, reminder, task.source), remember);
}

/** Reschedule open tasks inside one note in one write; refuses read-only and PIN-gated notes and edited lines. */
export function rescheduleTasksInNote(
  noteId: string,
  targets: readonly Pick<TaskItem, 'lineIdx' | 'text' | 'source'>[],
  targetDay: string,
  isGated: (n: LocalNote) => boolean,
  opts: Parameters<typeof rescheduleTasksInBody>[3] = {},
  remember?: (body: string) => void,
): Promise<string | null> {
  return editTasksInNote(noteId, isGated, (body) => rescheduleTasksInBody(body, targets, targetDay, opts), remember);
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
  folderForNew: () => string | null | false = () => null,
): Promise<string | null> {
  const clean = line.trim();
  if (!clean) return null;
  if (taskListId) {
    const written = await updateNoteFrom(taskListId, (current) =>
      takesQuickTask(current, isGated) ? { body: appendTaskToBody(current.body, clean) } : null,
    );
    if (written) return taskListId;
  }
  return appendQuickTask(clean, activeNotes, isGated, folderForNew);
}

function takesQuickTask(n: LocalNote, isGated: (n: LocalNote) => boolean): boolean {
  return n.type === 'task' && !n.trashed && !n.archived && !n.deleted && !KANBAN_BODY.test(n.body) && takesTaskEdit(n, isGated);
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
  folderForNew: () => string | null | false = () => null,
): Promise<string | null> {
  const clean = text.trim();
  if (!clean) return null;
  const eligible = (n: LocalNote) => (n.title ?? '').trim() === INBOX_TITLE && takesQuickTask(n, isGated);
  const inbox = activeNotes.find(eligible);
  if (inbox) {
    const written = await updateNoteFrom(inbox.id, (current) =>
      eligible(current) && (current.folderId ?? null) === (inbox.folderId ?? null)
        ? { body: appendTaskToBody(current.body, clean) }
        : null,
    );
    if (written) return inbox.id;
  }
  const folderId = folderForNew();
  if (folderId === false) return null;
  return (await createNote(INBOX_TITLE, appendTaskToBody('', clean), [], false, 'task', folderId)).id;
}
