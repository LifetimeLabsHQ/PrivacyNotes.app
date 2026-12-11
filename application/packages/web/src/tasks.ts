/**
 * Tasks are not stored on their own: every `- [ ] …` / `- [x] …` line in a note
 * body is a task, and a flip rewrites the note through updateNoteFrom so sync
 * applies. Ordered lines (`1. [ ] …`) are not tasks: tiptap-markdown never writes
 * them, and a numbered item with brackets in its text would be caught by accident.
 */

// The code lives in ./tasks/, one module per job, so a reader of one job
// opens one file; importers keep this path.
export { type TaskItem, extractAllTasks, selectTaskNotes, relocateTask } from './tasks/extract';
export { setTaskCheckedInBody, canUncheckAllTasks, countTasks, deleteCheckedTasksInBody, sortTasksByStatusInBody, canDeleteCheckedTasks, canSortTasksByStatus, moveTaskToGroupEdgeInBody, appendLinesToBody, setTaskReminderInBody, completeRepeatingTaskInBody, setTaskPriorityInBody, rescheduleTasksInBody, formatSharedTaskLine } from './tasks/bodyEdits';
export { uncheckAllTasksInNote, deleteCheckedTasksInNote, sortTasksByStatusInNote, appendToNote, toggleTaskInNote, setTaskPriorityInNote, setTaskReminderInNote, rescheduleTasksInNote, appendTaskToListOrQuickTasks, appendQuickTask } from './tasks/noteWrites';
export { syncKanbanTaskInBody } from './tasks/kanbanSync';
export { groupTaskInBody } from './tasks/completedFolds';
