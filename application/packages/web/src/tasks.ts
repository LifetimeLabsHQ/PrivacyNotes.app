/**
 * A task is a checkbox line in a note. Flips go through updateNoteFrom so
 * sync sees the new body and Undo can check the previous one. A numbered
 * item with brackets stays ordinary text.
 */

// The code lives in ./tasks/, one module per job, so a reader of one job
// opens one file; importers keep this path.
export { type TaskItem, extractAllTasks, nativeTask, selectTaskNotes, relocateTask } from './tasks/extract';
export { setTaskCheckedInBody, canUncheckAllTasks, countTasks, deleteCheckedTasksInBody, sortTasksByStatusInBody, canDeleteCheckedTasks, canSortTasksByStatus, moveTaskToGroupEdgeInBody, appendLinesToBody, setTaskReminderInBody, completeRepeatingTaskInBody, setTaskPriorityInBody, rescheduleTasksInBody } from './tasks/bodyEdits';
export { uncheckAllTasksInNote, deleteCheckedTasksInNote, sortTasksByStatusInNote, appendToNote, toggleTaskInNote, setTaskPriorityInNote, setTaskReminderInNote, rescheduleTasksInNote, appendTaskToListOrQuickTasks, appendQuickTask } from './tasks/noteWrites';
export { syncKanbanTaskInBody } from './tasks/kanbanSync';
export { groupTaskInBody } from './tasks/completedFolds';
