// Like Calendar and export, keep interaction code outside the entry graph
// but fetch it while connected. Undo must be available on the first edit.
export function loadTaskParts() {
  return Promise.allSettled([
    import('./TaskWorkspace'), import('./TaskDetail'), import('../dashboard/NotePreview'),
    import('./TaskFeedback'), import('./TaskGroupEditor'), import('./TaskMove'),
    import('./taskBatch'), import('../TaskReminderPopover'), import('../TaskPriorityPopover'),
  ]);
}
