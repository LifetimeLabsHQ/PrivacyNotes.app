import { type TaskItem, toggleTaskInNote, setTaskReminderInNote, rescheduleTasksInNote, uncheckAllTasksInNote, countTasks, deleteCheckedTasksInBody, setTaskPriorityInNote } from '../tasks';
import { openEditorBody } from '../flushStash';
import { standaloneOf } from '../tasks/standaloneProjection';
import type { TaskAction } from '../tasks/taskChanges';
import { moveTaskReminderToDay, type TaskReminder } from '../taskReminderSyntax';
import type { LocalNote } from '../db';
import type { TaskPriority } from '../taskPrioritySyntax';
import type { RefObject, Dispatch, SetStateAction } from 'react';
import type { EditorHandle } from '../Editor';
import type { UserSettings } from '../userSettings';
import type { TFunction } from 'i18next';
import type { useShellState } from './useShellState';

/**
 * Handlers for tasks: tick, reminder, reschedule, uncheck all, delete checked, priority, quick task, open the source,
 * and the one writer they share (`writeTask`).
 */
export function useTaskActions(args: {
  taskPort: import('./useStandalone').TaskPort;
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
}) {
  const {
    taskPort, shell, editorRef, isNoteLocked, userSettings, t, refresh, patchLocal, isEditorStale, resetEditorBody, editingBodyRef,
    setEditorRevision, scheduleSync, withFreshestBody, setDeleteCheckedPending,
  } = args;
  const { latestSelectedIdRef, selectedId, setSelectedId, setDrawerOpen } = shell;
  // Only a matching editor can take a whole-document Undo step. A peer edit
  // in the transaction's starting body would otherwise disappear on Undo.
  async function writeTask(
    id: string,
    write: (remember: (body: string) => void) => Promise<string | null>,
  ): Promise<boolean> {
    const open = selectedId === id && latestSelectedIdRef.current === id;
    const editor = open ? editorRef.current : null;
    editor?.flushPendingSave();
    const doc = editor?.getEditor()?.state.doc;
    const shown = open ? openEditorBody(id) : undefined;
    const draft = editingBodyRef.current.get(id);
    let before: string | undefined;
    const nextBody = await write((body) => { before = body; });
    if (nextBody == null) return false;
    scheduleSync();
    if (editingBodyRef.current.get(id) !== draft || (open && openEditorBody(id) !== shown)) {
      await refresh();
      return true;
    }
    patchLocal(id, { body: nextBody }, new Date().toISOString());
    if (latestSelectedIdRef.current !== id) {
      if (draft !== undefined && draft === before) editingBodyRef.current.delete(id);
      return true;
    }
    if (!open || editorRef.current !== editor || editor?.getEditor()?.state.doc !== doc || isEditorStale(id)) return true;
    if (shown === before && editor?.replaceBody(nextBody)) {
      resetEditorBody(id, nextBody);
    } else {
      editingBodyRef.current.delete(id);
      setEditorRevision((r) => r + 1);
    }
    return true;
  }

  async function writeItem(task: TaskItem, action: TaskAction) {
    const row = shell.allNotes.find(n => n.id === task.noteId);
    const snapshot = task.standalone;
    if (row && snapshot && !isNoteLocked(row) && !snapshot.history &&
        snapshot.revision === row.updatedAt) {
      const d = standaloneOf(row);
      if (d.kind === 'task' && d.value.occurrence === snapshot.occurrence) {
        if (action.kind === 'complete' && d.value.steps?.some(s => !s.checked)) {
          taskPort.inspect(row, true);
          return false;
        }
        try {
          await taskPort.change([row], action);
          return true;
        } catch { /* Reload before offering the current revision. */ }
      }
    }
    await refresh();
    shell.flashToast(t('shell:standalone.changed'));
    return false;
  }

  async function handleToggleTask(task: TaskItem, checked: boolean) {
    if (task.standalone) {
      await writeItem(task, { kind: checked ? 'complete' : 'reopen' });
      return;
    }
    const written = await writeTask(task.noteId, (remember) => toggleTaskInNote(
      task, checked, isNoteLocked, userSettings.sinkCheckedTasks, userSettings.groupCheckedTasks,
      t('editor:completedTasks.title', { defaultValue: 'Completed' }), userSettings.taskDoneStamp, remember,
    ));
    if (!written) await refresh();
  }

  async function handleSetTaskReminder(task: TaskItem, reminder: TaskReminder | null) {
    if (task.standalone) {
      await writeItem(task, { kind: 'edit', reminder });
      return;
    }
    const written = await writeTask(task.noteId, (remember) => setTaskReminderInNote(task, reminder, isNoteLocked, remember));
    if (!written) await refresh();
  }

  /**
   * Reschedule a batch of tasks to `targetDay`, writing each affected note
   * once so Undo and sync stay atomic per note. Overdue tasks only, unless
   * `opts.anyDay` (the calendar's moves).
   */
  async function handleRescheduleTasksToDay(tasks: readonly TaskItem[], targetDay: string, opts?: Parameters<typeof rescheduleTasksInNote>[4]): Promise<number> {
    if (tasks.length === 0) return 0;
    const byNote = new Map<string, TaskItem[]>();
    for (const task of tasks) {
      const list = byNote.get(task.noteId);
      if (list) list.push(task);
      else byNote.set(task.noteId, [task]);
    }
    let movedCount = 0;
    for (const [noteId, noteTasks] of byNote) {
      const task = noteTasks[0]!;
      if (task.standalone) {
        if (task.checked || !task.reminder || (opts?.anyDay ? task.reminder.day === targetDay : task.reminder.day >= targetDay)) continue;
        const reminder = moveTaskReminderToDay(task.reminder, targetDay, null);
        if (await writeItem(task, { kind: 'edit', reminder })) movedCount++;
        continue;
      }
      const written = await writeTask(noteId, (remember) =>
        rescheduleTasksInNote(noteId, noteTasks, targetDay, isNoteLocked, opts, remember));
      if (written) movedCount += noteTasks.length;
    }
    if (movedCount === 0) await refresh();
    return movedCount;
  }

  async function handleUncheckAllTasks(n: LocalNote) {
    await applyTaskRewrite(n, uncheckAllTasksInNote);
  }

  async function applyTaskRewrite(
    n: LocalNote,
    rewrite: (id: string, body: string, isGated: (n: LocalNote) => boolean) => Promise<string | null>,
  ) {
    const body = withFreshestBody(n).body;
    await writeTask(n.id, (remember) => {
      remember(body);
      return rewrite(n.id, body, isNoteLocked);
    });
  }

  /** Ask before deleting the checked tasks, naming how many tasks go,
   *  sub-tasks of a checked task included. */
  function handleDeleteCheckedTasks(n: LocalNote) {
    const body = withFreshestBody(n).body;
    const count = countTasks(body).total - countTasks(deleteCheckedTasksInBody(body)).total;
    if (count > 0) setDeleteCheckedPending({ note: n, count });
  }

  /**
   * Set, change, or clear a per-checkbox priority from the Tasks list.
   * Mirrors `handleSetTaskReminder`.
   */
  async function handleSetTaskPriority(task: TaskItem, priority: TaskPriority | null) {
    if (task.standalone) {
      await writeItem(task, { kind: 'edit', priority });
      return;
    }
    const written = await writeTask(task.noteId, (remember) => setTaskPriorityInNote(task, priority, isNoteLocked, remember));
    if (!written) await refresh();
  }

  /**
   * Append a new unchecked task to the Quick Tasks note, made on demand. Used by the quick-add
   * input and the "New Task" right-click item. A Quick Tasks note that is read-only or behind
   * the PIN is passed over (appendQuickTask).
   */
  async function handleAddQuickTask(text: string) {
    editorRef.current?.flushPendingSave();
    try { await taskPort.text(text); return; }
    catch { shell.flashToast(t('shell:standalone.keepDraft')); return false; }
  }

  async function handleOpenTaskSource(task: TaskItem) {
    // Stay in Tasks so the list remains visible beside the source note.
    const row = shell.allNotes.find(n => n.id === task.noteId);
    if (row && task.standalone) return taskPort.inspect(row);
    setSelectedId(task.noteId);
    setDrawerOpen(false);
  }
  return {
    handleToggleTask, handleSetTaskReminder, handleRescheduleTasksToDay, handleUncheckAllTasks, applyTaskRewrite,
    handleDeleteCheckedTasks, handleSetTaskPriority, handleAddQuickTask, handleOpenTaskSource,
  };
}
