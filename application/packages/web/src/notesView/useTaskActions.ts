import { type TaskItem, toggleTaskInNote, setTaskReminderInNote, rescheduleTasksInNote, uncheckAllTasksInNote, countTasks, deleteCheckedTasksInBody, setTaskPriorityInNote, appendQuickTask } from '../tasks';
import type { TaskReminder } from '../taskReminderSyntax';
import type { LocalNote } from '../db';
import type { TaskPriority } from '../taskPrioritySyntax';
import type { RefObject, Dispatch, SetStateAction } from 'react';
import type { EditorHandle } from '../Editor';
import type { UserSettings } from '../userSettings';
import type { TFunction } from 'i18next';
import type { useShellState } from './useShellState';

/**
 * Handlers for tasks: tick, reminder, reschedule, uncheck all, delete checked, priority, quick task, open the source,
 * and the one writer they share (`applyTaskRewrite`).
 */
export function useTaskActions(args: {
  shell: ReturnType<typeof useShellState>;
  editorRef: RefObject<EditorHandle | null>;
  isNoteLocked: (n: LocalNote) => boolean;
  userSettings: UserSettings;
  t: TFunction<"notes", undefined>;
  refresh: () => Promise<LocalNote[]>;
  patchLocal: (id: string, patch: Partial<LocalNote>, nextUpdatedAt: string, opts?: { edit?: false; }) => void;
  isEditorStale: (noteId: string) => boolean;
  resetEditorBody: (noteId: string, body: string) => void;
  editingBodyRef: { readonly current: Map<string, string> };
  setEditorRevision: Dispatch<SetStateAction<number>>;
  scheduleSync: () => void;
  withFreshestBody: (n: LocalNote) => LocalNote;
  setDeleteCheckedPending: Dispatch<SetStateAction<{ note: LocalNote; count: number; } | null>>;
  formatQuickTask: (line: string) => Promise<string>;
  listedNotes: LocalNote[];
  spaceFolderForNew: () => string | null;
}) {
  const {
    shell, editorRef, isNoteLocked, userSettings, t, refresh, patchLocal, isEditorStale, resetEditorBody, editingBodyRef,
    setEditorRevision, scheduleSync, withFreshestBody, setDeleteCheckedPending, formatQuickTask, listedNotes, spaceFolderForNew,
  } = args;
  const { latestSelectedIdRef, selectedId, setSelectedId, setDrawerOpen } = shell;
  /**
   * Flip a single task's checkbox by rewriting the parent note body. The
   * write refuses a read-only note and one the PIN guards (toggleTaskInNote).
   */
  async function handleToggleTask(task: TaskItem, checked: boolean) {
    // The write starts from the open editor's pending keystrokes.
    const openEditor = editorRef.current;
    openEditor?.flushPendingSave();
    const nextBody = await toggleTaskInNote(
      task,
      checked,
      isNoteLocked,
      userSettings.sinkCheckedTasks,
      userSettings.groupCheckedTasks,
      t('editor:completedTasks.title', { defaultValue: 'Completed' }),
      userSettings.taskDoneStamp,
    );
    if (nextBody == null) {
      // Nothing written: the line shifted out from under us (parallel
      // edit), or the note takes no edits. Rebuild and bail.
      await refresh();
      return;
    }
    patchLocal(task.noteId, { body: nextBody }, new Date().toISOString());
    // Keep the formatted editor and its history when it is still the one
    // that initiated the write. Navigation during the write must not replace
    // another note's document; a stale editor belongs to its conflict copy.
    if (latestSelectedIdRef.current === task.noteId) {
      if (editorRef.current === openEditor && !isEditorStale(task.noteId) && openEditor?.replaceBody(nextBody)) {
        resetEditorBody(task.noteId, nextBody);
      } else {
        editingBodyRef.current.delete(task.noteId);
        setEditorRevision((r) => r + 1);
      }
    }
    scheduleSync();
  }

  /**
   * Set, reschedule, or remove a per-checkbox reminder from the Tasks list.
   * Mirrors `handleToggleTask`: flushes pending editor keystrokes first and
   * updates the open editor in place so Undo and caret stay intact.
   */
  async function handleSetTaskReminder(task: TaskItem, reminder: TaskReminder | null) {
    const openEditor = editorRef.current;
    openEditor?.flushPendingSave();
    const nextBody = await setTaskReminderInNote(task, reminder, isNoteLocked);
    if (nextBody == null) {
      await refresh();
      return;
    }
    patchLocal(task.noteId, { body: nextBody }, new Date().toISOString());
    if (latestSelectedIdRef.current === task.noteId) {
      if (editorRef.current === openEditor && !isEditorStale(task.noteId) && openEditor?.replaceBody(nextBody)) {
        resetEditorBody(task.noteId, nextBody);
      } else {
        editingBodyRef.current.delete(task.noteId);
        setEditorRevision((r) => r + 1);
      }
    }
    scheduleSync();
  }

  /**
   * Reschedule a batch of overdue tasks to `targetDay`, writing each affected
   * note once so Undo and sync stay atomic per note.
   */
  async function handleRescheduleTasksToDay(tasks: readonly TaskItem[], targetDay: string): Promise<number> {
    if (tasks.length === 0) return 0;
    const openEditor = editorRef.current;
    openEditor?.flushPendingSave();
    const byNote = new Map<string, TaskItem[]>();
    for (const task of tasks) {
      const list = byNote.get(task.noteId);
      if (list) list.push(task);
      else byNote.set(task.noteId, [task]);
    }
    const nowIso = new Date().toISOString();
    let updatedNotes = 0;
    let movedCount = 0;
    for (const [noteId, noteTasks] of byNote) {
      const nextBody = await rescheduleTasksInNote(noteId, noteTasks, targetDay, isNoteLocked);
      if (nextBody == null) continue;
      updatedNotes++;
      movedCount += noteTasks.length;
      patchLocal(noteId, { body: nextBody }, nowIso);
      if (latestSelectedIdRef.current === noteId) {
        if (editorRef.current === openEditor && !isEditorStale(noteId) && openEditor?.replaceBody(nextBody)) {
          resetEditorBody(noteId, nextBody);
        } else {
          editingBodyRef.current.delete(noteId);
          setEditorRevision((r) => r + 1);
        }
      }
    }
    if (updatedNotes === 0) {
      await refresh();
      return 0;
    }
    scheduleSync();
    return movedCount;
  }

  /**
   * Uncheck every task in the open note, for a checklist that is reused, from
   * the "..." menu. It starts from the editor's body, so typing still in the
   * save delay is kept, then remounts the editor the way a single toggle does.
   */
  async function handleUncheckAllTasks(n: LocalNote) {
    await applyTaskRewrite(n, uncheckAllTasksInNote);
  }

  /**
   * The whole-note task actions of the "..." menu share one write: start from
   * the editor's body so typing still in the save delay is kept. The open
   * note then takes the new body as one step of its editor's history, so Undo
   * brings the old one back; any other note, or an editor that cannot take
   * it, is remounted the way a single toggle does.
   */
  async function applyTaskRewrite(
    n: LocalNote,
    rewrite: (id: string, body: string, isGated: (n: LocalNote) => boolean) => Promise<string | null>,
  ) {
    const nextBody = await rewrite(n.id, withFreshestBody(n).body, isNoteLocked);
    if (nextBody == null) return;
    patchLocal(n.id, { body: nextBody }, new Date().toISOString());
    // A stale editor's text belongs to its "(conflict)" copy: replacing it in
    // place would send the rewritten body into that copy instead.
    if (n.id === selectedId && !isEditorStale(n.id) && editorRef.current?.replaceBody(nextBody)) {
      // The editor now shows the new body, so its next save starts from it.
      resetEditorBody(n.id, nextBody);
      scheduleSync();
      return;
    }
    editingBodyRef.current.delete(n.id);
    // Only the open note's editor reads the new body by remounting. Another
    // note's rewrite (a Ninja ">>" from inside a note) leaves the open editor,
    // its caret and its Undo alone.
    if (n.id === selectedId) setEditorRevision((r) => r + 1);
    scheduleSync();
  }

  /** Ask before deleting the checked tasks, naming how many tasks go,
   *  sub-tasks of a checked task included. */
  function handleDeleteCheckedTasks(n: LocalNote) {
    const body = withFreshestBody(n).body;
    const count = countTasks(body).total - countTasks(deleteCheckedTasksInBody(body)).total;
    if (count > 0) setDeleteCheckedPending({ note: n, count });
  }

  /**
   * Append a new unchecked task to the Quick Tasks note, made on demand.
   * Used by both the quick-add input at the top of the Tasks view and the
   * "New Task" right-click menu item. The Tasks view re-derives on next
   * render via `allTasks`, so the new item shows up immediately. A Quick
   * Tasks note that is read-only or behind the PIN is passed over
   * (appendQuickTask).
   */
  /**
   * Set, change, or clear a per-checkbox priority from the Tasks list.
   * Mirrors `handleSetTaskReminder`.
   */
  async function handleSetTaskPriority(task: TaskItem, priority: TaskPriority | null) {
    const openEditor = editorRef.current;
    openEditor?.flushPendingSave();
    const nextBody = await setTaskPriorityInNote(task, priority, isNoteLocked);
    if (nextBody == null) {
      await refresh();
      return;
    }
    patchLocal(task.noteId, { body: nextBody }, new Date().toISOString());
    if (latestSelectedIdRef.current === task.noteId) {
      if (editorRef.current === openEditor && !isEditorStale(task.noteId) && openEditor?.replaceBody(nextBody)) {
        resetEditorBody(task.noteId, nextBody);
      } else {
        editingBodyRef.current.delete(task.noteId);
        setEditorRevision((r) => r + 1);
      }
    }
    scheduleSync();
  }

  async function handleAddQuickTask(text: string) {
    editorRef.current?.flushPendingSave();
    const formatted = await formatQuickTask(text);
    const id = await appendQuickTask(formatted, listedNotes, isNoteLocked, spaceFolderForNew);
    if (!id) return;
    await refresh();
    setSelectedId(id);
    setEditorRevision((r) => r + 1);
    scheduleSync();
  }

  /**
   * Jump from a task row to the source line inside its parent note.
   * We don't have line-level selection in the editor yet, so this
   * just selects the note and switches to the All view - good enough
   * to show the user "here's where this task lives".
   */
  async function handleOpenTaskSource(task: TaskItem) {
    // Stay in the Tasks view - middle column keeps showing the task
    // list, editor pane opens the source note on the right. Previous
    // behaviour kicked users back to the All-Notes view, which felt
    // jarring because their context (the task list) disappeared.
    setSelectedId(task.noteId);
    setDrawerOpen(false);
  }
  return {
    handleToggleTask, handleSetTaskReminder, handleRescheduleTasksToDay, handleUncheckAllTasks, applyTaskRewrite,
    handleDeleteCheckedTasks, handleSetTaskPriority, handleAddQuickTask, handleOpenTaskSource,
  };
}
