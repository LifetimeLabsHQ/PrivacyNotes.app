import type { TFunction } from 'i18next';
import { formatDay, formatInstant, toLocalIso } from '../intlFormat';
import { CHECK_IN_REMINDER_ID } from '../checkIn';
import { MEDICATION_REMINDER_PREFIX } from '../medicationReminders';
import { BACKUP_REMINDER_ID } from '../autoBackup/reminder';
import { TASK_REMINDER_PREFIX } from '../taskReminders';
import type { ReminderTitleKinds } from '../userSettingsShape';
import { reminderText, vaultExpiryReminderText, type ReminderItem } from '../reminders';

/** Format one alert's display and locked texts from a live item. */
export function formatReminder(
  item: ReminderItem,
  startsAt: number,
  opts: {
    titles: boolean;
    titleKinds: ReminderTitleKinds;
    t: TFunction;
    /** Keep check-in & medication alerts running with neutral wording when
     *  trackers are restricted in any private space or a Shared Space is open. */
    neutralTrackerReminders?: boolean;
    /** Suppress private item titles/details while viewing a Shared Space. */
    neutralPrivateReminders?: boolean;
  },
): { plain: boolean; title: string; body: string; locked: { title: string; body: string } } {
  const neutralTracker = Boolean(opts.neutralTrackerReminders || opts.neutralPrivateReminders);
  const neutralAll = Boolean(opts.neutralPrivateReminders);
  if (item.id === CHECK_IN_REMINDER_ID) {
    const time = item.schedule.time ? formatInstant(new Date(startsAt), 'time') : '';
    const text = neutralTracker
      ? { title: opts.t('alerts.reminder'), body: time }
      : { title: opts.t('checkIn.prompt'), body: '' };
    return { plain: true, ...text, locked: text };
  }
  if (item.id === BACKUP_REMINDER_ID) {
    const text = { title: opts.t('importExport:auto.toastDue'), body: '' };
    return { plain: true, ...text, locked: text };
  }
  if (item.id.startsWith(MEDICATION_REMINDER_PREFIX)) {
    const time = formatInstant(new Date(startsAt), 'time');
    if (neutralTracker) {
      const neutral = { title: opts.t('alerts.reminder'), body: time };
      return { plain: true, ...neutral, locked: neutral };
    }
    const generic = { title: opts.t('alerts.medication'), body: time };
    const plain = !opts.titles || !opts.titleKinds.medications || item.gated || !item.title;
    if (plain) return { plain: true, ...generic, locked: generic };
    return { plain: false, title: item.title, body: time, locked: generic };
  }
  if (item.vaultExpiry) {
    const day = toLocalIso(new Date(startsAt));
    const when = day === toLocalIso(new Date())
      ? opts.t('vaultItem.expiresToday')
      : opts.t('alerts.expiresOn', { date: formatDay(day, 'date') });
    if (neutralAll) {
      const neutral = { title: opts.t('alerts.reminder'), body: '' };
      return { plain: true, ...neutral, locked: neutral };
    }
    return vaultExpiryReminderText(item, when, {
      titles: opts.titles && opts.titleKinds.vault,
      genericTitle: opts.t('alerts.vaultExpiry'),
      untitled: opts.t('common:state.untitled'),
    });
  }
  const start = new Date(startsAt);
  const today = toLocalIso(start) === toLocalIso(new Date());
  const when = item.schedule.time ? formatInstant(start, today ? 'time' : 'row') : formatInstant(start, today ? 'weekday' : 'date');
  const kindAllowed = item.id.startsWith(TASK_REMINDER_PREFIX) || item.taskList
    ? opts.titleKinds.tasks
    : item.birthday
      ? opts.titleKinds.birthdays
      : opts.titleKinds.notes;
  const plain = neutralAll || !opts.titles || !kindAllowed || item.gated;
  const words = { reminder: opts.t('alerts.reminder'), untitled: opts.t('common:state.untitled') };
  const text = reminderText(item, when, { ...words, titles: !plain });
  return { plain, ...text, locked: plain ? text : reminderText(item, when, { ...words, titles: false }) };
}
