import type { LocalNote } from '../db';
import i18n from '../i18n';
import { escapeMarkdownText } from '../markdownEscape';
import { oneLineTitle } from '../oneLineTitle';
import { taskPriorityLabel } from '../taskPrioritySyntax';
import { formatTaskRepeatLabel } from '../taskReminderText';
import { readStandalone, type FinishedTask, type TaskBody } from './standaloneFormat';
import { isStandaloneType } from './standaloneType';

const plain = (value: string) => escapeMarkdownText(oneLineTitle(value));

function item(value: TaskBody | FinishedTask, title: string, checked: boolean) {
  const { priority, reminder, done, steps } = value;
  const lines = ['- [' + (checked ? 'x' : ' ') + '] ' + plain(title)];
  const info: string[] = [];
  if (priority) info.push(taskPriorityLabel(priority));
  if ('groupTitle' in value && value.groupTitle) info.push(plain(value.groupTitle));
  if (reminder) {
    const { start, day, time, alertDay, repeat } = reminder;
    if (start) info.push(i18n.t('shell:taskReminder.startDate') + ' ' + start);
    info.push(i18n.t('shell:taskReminder.dueDate') + ' ' + day);
    if (time) info.push(i18n.t('shell:alerts.reminder') + ' ' + (alertDay ?? day) + ' ' + time);
    if (repeat) info.push(plain(formatTaskRepeatLabel(repeat, i18n.t.bind(i18n))));
  }
  if (done) info.push(i18n.t('shell:taskDone.label', { when: [done.day, done.time].filter(Boolean).join(' ') }));
  if (info.length) lines.push('  ' + info.join(' · '));
  for (const step of steps ?? []) lines.push('  - [' + (step.checked ? 'x' : ' ') + '] ' + plain(step.title));
  return lines.join('  \n');
}

// Project before any URL rewriting. A reading copy has no task identity or
// scheduling authority, even when subsequently imported from Markdown.
export function readingNote(note: LocalNote) {
  return projectedTask(note, true);
}

export function projectedTask(note: LocalNote, includeHistory: boolean): LocalNote {
  if (!isStandaloneType(note.type)) return note;
  const decoded = readStandalone(note);
  if (decoded.kind !== 'task' && decoded.kind !== 'group') throw new TypeError('Unsupported task');
  const lines: string[] = [];
  if (decoded.kind === 'task') {
    const value = decoded.value;
    lines.push(item(value, note.title, value.checked));
    if (value.notes) lines.push(value.notes);
    if (includeHistory) for (const past of value.history ?? []) lines.push(item(past, past.title, true));
  } else {
    lines.push(plain(note.title));
  }
  return { ...note, body: lines.join('\n\n'), type: 'note', trackers: undefined };
}
