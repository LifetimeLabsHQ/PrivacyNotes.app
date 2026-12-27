import type { LocalNote } from '../db';
import { standaloneOf } from './standaloneProjection';

export const standalonePrefix = 'standalone/';

export function currentSchedule(n: LocalNote) {
  if (n.type !== 'taskItem' || n.deleted || n.trashed || n.archived) return;
  const d = standaloneOf(n);
  if (d.kind !== 'task' || d.value.checked || !d.value.reminder) return;
  const { reminder: r, occurrence, suppression } = d.value;
  return {
    id: standalonePrefix + n.id + '/' + occurrence, lineIdx: occurrence, text: n.title,
    reminder: suppression ? { ...r, time: undefined, alertDay: undefined } : r,
  };
}

function alarmPlan(row: LocalNote) {
  const s = currentSchedule(row);
  const r = s?.reminder;
  return s && r?.time && JSON.stringify([s.id, r.day, r.alertDay ?? r.day, r.time]);
}

// Device-local nonce sealed at rest; rotates when an alert changes or after Undo.
export function carryAlertId(row: LocalNote, prior?: LocalNote) {
  if (row.type !== 'taskItem') return;
  const next = alarmPlan(row);
  if (!next) delete row.taskAlertId;
  else if (!prior || alarmPlan(prior) !== next) row.taskAlertId = crypto.randomUUID();
  else row.taskAlertId = prior.taskAlertId;
}
