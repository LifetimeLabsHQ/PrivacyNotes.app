import { isUuid } from './uuid';
import { currentSchedule, standalonePrefix } from './tasks/standaloneSchedule';
import type { LocalNote } from './db';
import { notificationId, type ReminderItem } from './reminders';
import { inSection } from './sectionLock';
import { extractDatedOpenTasksFromBody, stripTaskReminders } from './taskReminderSyntax';
import { hasStructuredBody, stripToPlainText } from './notesViewUtils';
import { extractAllTasks } from './tasks/extract';
import type { View } from './views';

/**
 * Per-checkbox reminders for `useReminders.tsx`: one `ReminderItem` per unchecked
 * `:remind[...]` line, id `task:<noteId>:<stableKey>`. PIN-protected and
 * locked-section notes pass `gated: true` with empty title/folder, so the lock
 * screen only shows "Reminder" and the time.
 */

export const TASK_REMINDER_PREFIX = 'task:';

/** Extract the parent note id from a `task:<noteId>:<hash>` reminder id, or null. */
export function noteIdFromTaskReminderId(id: string): string | null {
  if (id.startsWith(standalonePrefix)) {
    const [, owner, index, extra] = id.split('/');
    return isUuid(owner) && /^(0|[1-9]\d*)$/.test(index ?? '') && extra === undefined ? owner : null;
  }
  if (!id.startsWith(TASK_REMINDER_PREFIX)) return null;
  const rest = id.slice(TASK_REMINDER_PREFIX.length);
  const sep = rest.indexOf(':');
  return sep > 0 ? rest.slice(0, sep) : null;
}

// Text and its per-note ordinal survive edits above the line. Resolve that
// same identity against the current body when the user opens an alert.
function checkboxIdentity(noteId: string, text: string, counts: Map<string, number>) {
  const title = stripToPlainText(stripTaskReminders(text)).trim();
  const key = `${noteId}|${title}`;
  const index = counts.get(key) ?? 0;
  counts.set(key, index + 1);
  return { title, id: `${TASK_REMINDER_PREFIX}${noteId}:${notificationId(`${title}|${index}`).toString(36)}` };
}

export function checkboxForReminder(note: LocalNote, id: string) {
  const counts = new Map<string, number>();
  return extractAllTasks([note]).find(t => !t.checked && t.reminder?.time &&
    checkboxIdentity(note.id, t.text, counts).id === id);
}

/** One alert per timed checkbox or current standalone task. */
export function taskReminderItems(
  notes: readonly LocalNote[],
  opts: {
    protectedViews: readonly View[];
    titleOf: (n: LocalNote) => string;
  },
): ReminderItem[] {
  const seenCounts = new Map<string, number>();
  const out: ReminderItem[] = [];
  for (const note of notes) {
    if (note.deleted !== 0 || note.trashed !== 0 || note.archived === 1) continue;
    if (note.type === 'taskItem') {
      const current = currentSchedule(note);
      const r = current?.reminder;
      if (!current || !r?.time) continue;
      const gated = !!note.pinProtected || inSection(note, opts.protectedViews);
      out.push({
        id: current.id, title: gated ? '' : note.title, gated, taskList: true,
        schedule: { day: r.day, time: r.time, alerts: [{ on: r.alertDay ?? r.day, at: r.time }] },
        alarmRevision: note.taskAlertId ?? note.id,
      });
      continue;
    }
    if (note.type === 'template' || hasStructuredBody(note.type)) continue;
    for (const t of extractDatedOpenTasksFromBody(note.body)) {
      if (!t.reminder.time) continue;
      const gated = note.pinProtected === 1 || opts.protectedViews.includes('tasks') || inSection(note, opts.protectedViews);
      const { id, title } = checkboxIdentity(note.id, t.text, seenCounts);

      out.push({
        id,
        schedule: t.reminder.alertDay
          ? {
              day: t.reminder.day,
              alerts: [{ on: t.reminder.alertDay, at: t.reminder.time }],
            }
          : {
              day: t.reminder.day,
              time: t.reminder.time,
              alerts: [{ before: 0 }],
            },
        title: gated ? '' : title,
        folder: gated ? undefined : opts.titleOf(note),
        gated,
      });
    }
  }

  return out;
}
