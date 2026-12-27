import { db, type LocalNote } from '../db';
import { openEditorBody } from '../flushStash';
import { updateNoteFrom } from '../notesRepo/writeCore';
import { taskDoneNow } from '../taskDoneSyntax';
import { moveTaskReminderToDay, taskAlertPassed } from '../taskReminderSyntax';
import { rescheduleTasksInBody } from './bodyEdits';
import type { TaskItem } from './extract';
import { sameTaskRevision, standaloneOf } from './standaloneProjection';
import { isStandaloneType } from './standaloneType';
import { TaskError } from './taskError';
import { changeTasks, undoTasks, type TaskScope } from './taskCommands';
import { discardCommand, readCommand, retainCommand } from './taskUndo';
import type { TaskRow } from './taskViews';

export type BatchMove = { operation: string; after: LocalNote; count: number };

// Review the full filtered set, including rows below progressive reveal.
export function duePlan(rows: TaskRow[], pending: (task: TaskItem) => boolean, paid: boolean, now: Date) {
  const { day, time } = taskDoneNow(now);
  const past: TaskRow[] = [];
  const eligible: TaskRow[] = [];
  let skipped = 0;
  for (const row of rows) {
    const { task, owner } = row;
    if (task.checked || !task.reminder || task.reminder.day >= day) continue;
    if (task.standalone?.history || owner.locked || owner.archived || owner.trashed ||
        pending(task) || (task.standalone && task.reminder.time && !paid)) {
      skipped++;
      continue;
    }
    const r = moveTaskReminderToDay(task.reminder, day, null);
    if (taskAlertPassed(r, { day, time })) past.push(row);
    eligible.push(row);
  }
  return { eligible, past, skipped, day };
}

function editable(scope: TaskScope, row: LocalNote) {
  return !row.deleted && !row.trashed && !row.locked && !row.archived &&
    !!scope.access()?.canRead(row) && openEditorBody(row.id) === undefined;
}

async function writeDocument(scope: TaskScope, current: LocalNote, body: string) {
  const saved = await updateNoteFrom(current.id, n => !isStandaloneType(n.type) && editable(scope, n) &&
    sameTaskRevision(current, n) ? { body } : null, { counted: false });
  if (!saved) throw new TaskError('stale');
  return (await db.notes.get(current.id))!;
}

export async function rescheduleDue(scope: TaskScope, plan: ReturnType<typeof duePlan>, now = new Date()) {
  if (!scope.access() || plan.day !== taskDoneNow(now).day) throw new TaskError('stale');
  const fresh = duePlan(plan.eligible, () => false, !!scope.access()?.paid, now);
  if (fresh.past.some(row => !plan.past.includes(row))) throw new TaskError('alert');
  const sources = new Map<string, TaskRow[]>();
  for (const row of fresh.eligible) {
    const id = row.owner.id;
    const entries = sources.get(id);
    if (entries) entries.push(row);
    else sources.set(id, [row]);
  }
  const docUndos: { operation: string; before: LocalNote; after: LocalNote }[] = [];
  const result = await db.transaction('rw', [db.notes, db.kv, db.replacedCopies], async () => {
    const moves: BatchMove[] = [];
    const before: LocalNote[] = [];
    let skipped = plan.skipped + fresh.skipped;
    for (const [id, entries] of sources) {
      const row = await db.notes.get(id);
      if (!row || !editable(scope, row) || !entries.every(e => sameTaskRevision(e.owner, row))) {
        skipped += entries.length;
        continue;
      }
      if (isStandaloneType(row.type)) {
        const d = standaloneOf(row);
        const item = entries[0]!.task;
        if (d.kind !== 'task' || entries.length !== 1 || d.value.checked || !d.value.reminder ||
          d.value.occurrence !== item.standalone?.occurrence || d.value.reminder.day >= plan.day) throw new TaskError('stale');
        const reminder = moveTaskReminderToDay(d.value.reminder, plan.day, null);
        const changed = await changeTasks(scope, [row], { kind: 'edit', reminder }, now);
        moves.push({ operation: changed.operation, after: changed.rows[0]!, count: 1 });
      } else {
        const body = rescheduleTasksInBody(row.body, entries.map(e => e.task), plan.day, { today: null, strict: true });
        if (body === null) { skipped += entries.length; continue; }
        const operation = crypto.randomUUID();
        const after = await writeDocument(scope, row, body);
        docUndos.push({ operation, before: row, after });
        moves.push({ operation, after, count: entries.length });
      }
      before.push(row);
    }
    if (before.some(row => !editable(scope, row))) throw new TaskError('access');
    return { moves, before, skipped };
  });
  for (const u of docUndos) {
    retainCommand(scope.owner, u.operation, {
      before: [u.before], after: [u.after], ids: [u.before.id],
      kind: 'documentDates', at: now.toISOString(),
    });
  }
  return result;
}

export async function undoDates(scope: TaskScope, move: BatchMove) {
  const { operation, after } = move;
  if (isStandaloneType(after.type)) return undoTasks(scope, operation);
  const result = await db.transaction('rw', [db.notes, db.kv, db.replacedCopies], async () => {
    if (!scope.access()) throw new TaskError('access');
    const saved = readCommand(operation, scope.owner);
    if (!saved || saved.kind !== 'documentDates' || saved.before[0]?.id !== after.id ||
      !saved.after[0] || !sameTaskRevision(after, saved.after[0])) throw new TaskError('stale');
    const row = await writeDocument(scope, after, saved.before[0].body);
    if (!editable(scope, row)) throw new TaskError('access');
    return { rows: [row], before: [after] };
  });
  discardCommand(operation, scope.owner);
  return result;
}
