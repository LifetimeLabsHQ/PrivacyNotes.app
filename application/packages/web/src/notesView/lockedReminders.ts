import { BACKUP_REMINDER_ID } from '../autoBackup/reminder';
import { CHECK_IN_REMINDER_ID } from '../checkIn';
import i18n from '../i18n';
import { formatInstant } from '../intlFormat';
import { LOCKED_REMINDERS_KEY } from '../lockReloadKeys';
import { MEDICATION_REMINDER_PREFIX } from '../medicationReminders';
import type { PlannedAlert } from '../reminders';

export type LockedAlert = Pick<PlannedAlert, 'key' | 'at' | 'itemId'> & { occurrence?: string; title: string; body: string; checked?: true; genericOnly?: true };

function lockedText({ key, at, itemId, title, body, checked, genericOnly }: LockedAlert): LockedAlert | null {
  const alarm = { key, at, itemId, ...(checked === true ? { checked } : {}) };
  if (itemId === CHECK_IN_REMINDER_ID) return { ...alarm, title: i18n.t('shell:checkIn.prompt'), body: '' };
  if (itemId === BACKUP_REMINDER_ID) return { ...alarm, title: i18n.t('importExport:auto.toastDue'), body: '' };
  // A snooze moves the alarm, but the saved time still names the dose.
  if (itemId.startsWith(MEDICATION_REMINDER_PREFIX)) return { ...alarm, title: i18n.t('shell:alerts.medication'), body };
  const reminder = i18n.t('shell:alerts.reminder');
  // Ordinary day alarms and expiries share keys. A language change can
  // leave either unrecognizable until unlock. Keep only the alarm time.
  if (checked !== true && key.includes('|d')) {
    if (title === i18n.t('shell:alerts.vaultExpiry')) return null;
    if (genericOnly || title !== reminder) {
      return { ...alarm, genericOnly: true, title: reminder, body: formatInstant(new Date(at), 'time') };
    }
  }
  if (title === reminder || title === i18n.t('shell:alerts.vaultExpiry')) return { ...alarm, title, body };
  return { ...alarm, title: reminder, body: formatInstant(new Date(at), 'time') };
}

/** Only the locked text may remain in this tab after a reload. */
export function keptLockedPlan(): LockedAlert[] {
  try {
    const saved = sessionStorage.getItem(LOCKED_REMINDERS_KEY);
    if (!saved) return [];
    const raw: unknown = JSON.parse(saved);
    if (!Array.isArray(raw)) return [];
    const plan = raw.filter((a): a is LockedAlert =>
      !!a && typeof a === 'object' && typeof a.key === 'string' && typeof a.at === 'number'
      && typeof a.itemId === 'string' && typeof a.title === 'string' && typeof a.body === 'string')
      .map(lockedText).filter((a) => a !== null);
    try {
      const clean = JSON.stringify(plan);
      if (clean !== saved) sessionStorage.setItem(LOCKED_REMINDERS_KEY, clean);
    } catch {
      try { sessionStorage.removeItem(LOCKED_REMINDERS_KEY); } catch { /* storage unavailable */ }
    }
    return plan;
  } catch {
    return [];
  }
}
