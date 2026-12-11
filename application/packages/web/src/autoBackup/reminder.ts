/**
 * The "backup is overdue" notification, one item of the reminder plan
 * (notesView/useReminders.tsx), which sweeps what it did not plan. Set for
 * two periods late, moving on each success: no server, no background run.
 */
import { toLocalIso } from '../intlFormat';
import type { ReminderItem } from '../reminders';
import { overdueAt, type BackupPeriod } from './plan';

export const BACKUP_REMINDER_ID = 'backup-overdue';

const pad = (n: number) => (n < 10 ? `0${n}` : String(n));

export function backupReminderItem(config: { on: boolean; notify: boolean; lastGood?: number; period: BackupPeriod }): ReminderItem | null {
  if (!config.on || !config.notify || config.lastGood === undefined) return null;
  const at = new Date(overdueAt(config.lastGood, config.period));
  return {
    id: BACKUP_REMINDER_ID,
    schedule: { day: toLocalIso(at), time: `${pad(at.getHours())}:${pad(at.getMinutes())}`, alerts: [{ before: 0 }] },
    title: '',
    gated: false,
  };
}
