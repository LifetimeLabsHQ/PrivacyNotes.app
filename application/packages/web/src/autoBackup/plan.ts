/**
 * Automatic backups, the rules with no I/O: when a backup is due, what its
 * file is called, which old copies go, and when nothing may go. Pure
 * functions, so a test can state each rule as a table.
 */
import { buildBackupPayload, type BackupNote } from '@notes/shared';

export type BackupType = 'full' | 'text';
export type BackupPeriod = 'day' | 'week' | 'month';
/** How many copies stay; 0 keeps every one. */
export type BackupKeep = 0 | 3 | 7 | 14 | 30;

export const KEEP_CHOICES: readonly BackupKeep[] = [3, 7, 14, 30, 0];
export const PERIOD_CHOICES: readonly BackupPeriod[] = ['day', 'week', 'month'];

const HOUR = 3_600_000;
const PERIOD_MS: Record<BackupPeriod, number> = { day: 24 * HOUR, week: 7 * 24 * HOUR, month: 30 * 24 * HOUR };
const DUE_SLACK_MS = HOUR;
const RETRY_AFTER_MS = 6 * HOUR;
export const SNOOZE_MS = 20 * HOUR;
const SHRINK_FLOOR = 20;
const DEVICE_ID_PART = 4;
const DEVICE_MAX = 40;

const EXTENSION: Record<BackupType, string> = { full: 'pnbackupz', text: 'pnbackup' };

/** One file this device placed, kept until that file is pruned. `ref` is what
 *  the destination deletes by: the name, or a document address on Android. */
export interface PlacedFile {
  ref: string;
  name: string;
  /** When it was placed, ms. */
  at: number;
  bytes: number;
  /** Live rows in it: not trashed, not deleted. */
  items: number;
  /** Only complete snapshots count toward Keep and the shrink baseline. */
  partial?: boolean;
  owner?: string;
}

/** A backup is due when the last good run is one period old, less an hour so
 *  a daily run does not drift later each day. No good run yet, or one stamped
 *  in the future (a clock that moved back), counts as due. */
export function isDue(lastGood: number | undefined, period: BackupPeriod, now: number): boolean {
  if (lastGood === undefined || lastGood > now) return true;
  return now - lastGood >= PERIOD_MS[period] - DUE_SLACK_MS;
}

/** Two periods late: the point where the app says so outside the tab. */
export function isOverdue(lastGood: number | undefined, period: BackupPeriod, now: number): boolean {
  if (lastGood === undefined) return false;
  return now - lastGood >= 2 * PERIOD_MS[period];
}

/** When the next backup comes due, for the "overdue" notification a phone
 *  schedules ahead of time. */
export function overdueAt(lastGood: number, period: BackupPeriod): number {
  return lastGood + 2 * PERIOD_MS[period];
}

/** After a failed run the next try waits: a new app start, or six hours. */
export function mayRetry(lastFailure: number | undefined, startedAt: number, now: number): boolean {
  if (lastFailure === undefined || lastFailure > now) return true;
  return lastFailure < startedAt || now - lastFailure >= RETRY_AFTER_MS;
}

const pad = (n: number) => (n < 10 ? `0${n}` : String(n));

/** The native checks accept only lower-case letters, digits and hyphens.
 *  A label can be shared by several devices, so it cannot prove ownership. */
export function deviceSlug(deviceName: string, fallback: string, deviceId = ''): string {
  // Not `slugify` (exportNames.ts): that one answers 'untitled' for a name
  // with no letter in it, and here the platform name is the better fallback.
  const clean = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, DEVICE_MAX).replace(/-+$/, '');
  const id = clean(deviceId).replace(/-/g, '').slice(0, DEVICE_ID_PART);
  const base = clean(fallback) || 'device';
  return clean(deviceName) || (id ? `${base}-${id}` : base);
}

/** `privacynotes-backup-YYYY-MM-DD-HHMM-macbook.pnbackupz`, in local time. */
export function backupName(at: Date, device: string, type: BackupType, suffix = ''): string {
  const slug = suffix ? `${device.slice(0, DEVICE_MAX - suffix.length - 1).replace(/-+$/, '')}-${suffix}` : device;
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  return `privacynotes-backup-${day}-${pad(at.getHours())}${pad(at.getMinutes())}-${slug}.${EXTENSION[type]}`;
}

/** What makes two vault states the same for a backup. A run whose
 *  fingerprint equals the last good one writes nothing. */
export function fingerprint(v: {
  type: BackupType;
  destination: string;
  live: number;
  trashed: number;
  /** A hash of the saved fields of every live row. */
  edits: string;
  /** A hash of what the backup carries of the settings (backupSettingsKey). */
  settings: string;
}): string {
  return [v.type, v.destination, v.live, v.trashed, v.edits, v.settings].join('|');
}

/** Exclude sync bookkeeping and the export clock from change detection. */
export function editsText(rows: BackupNote[]): string {
  return JSON.stringify(buildBackupPayload([...rows].sort((a, b) => a.id.localeCompare(b.id)), [], '').notes);
}

/** A backup with far fewer items than the one before it: fewer than half,
 *  when the earlier one held 20 or more. While this holds and the person
 *  has not confirmed it, nothing is pruned. */
export function isShrunk(items: number, previous: number | undefined): boolean {
  if (previous === undefined || previous < SHRINK_FLOOR) return false;
  return items * 2 < previous;
}

/** The item count a new backup is measured against: the newest copy in the
 *  list, or, while a warning waits for its answer, the count that warning
 *  named. By the run after a shrunk backup the newest copy is the shrunk one,
 *  and measured against it that run would look normal and prune. */
export function shrinkBaseline(newest: number | undefined, pending: number | undefined): number | undefined {
  return pending ?? newest;
}

/** The listed files that are still there. A copy the person deleted by hand
 *  no longer counts toward Keep, so Keep the last 3 leaves 3 real copies.
 *  Each listed file is asked about by its own name; the folder is never listed. */
export async function stillThere(files: readonly PlacedFile[], exists: (ref: string) => Promise<boolean>): Promise<PlacedFile[]> {
  const there = await Promise.all(files.map((f) => exists(f.ref)));
  return files.filter((_, i) => there[i]);
}

/** The files that go so that `keep` stay, oldest first. Only files from this
 *  device's own list; the folder is never read to choose. `placedNow` is the
 *  file the run has just placed. It is never one of them, whatever its stamp
 *  says: the stamp is the device's clock, and on a clock that is behind the
 *  newest copy would read as the oldest. */
export function pruneList(files: readonly PlacedFile[], keep: BackupKeep, placedNow?: string): PlacedFile[] {
  if (keep === 0 || files.length <= keep) return [];
  const oldestFirst = files.filter((f) => f.ref !== placedNow).sort((a, b) => a.at - b.at);
  let complete = files.filter((f) => !f.partial).length;
  const remove: PlacedFile[] = [];
  for (const file of oldestFirst) {
    if (complete < keep || (complete === keep && !file.partial)) break;
    remove.push(file);
    if (!file.partial) complete--;
  }
  return remove;
}
