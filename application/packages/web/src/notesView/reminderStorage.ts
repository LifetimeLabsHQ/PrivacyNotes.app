import { firedKey } from '../reminders';
import { SHOWN_REMINDER_KEY } from '../lockReloadKeys';

export const SCHEDULED_KEY = 'privacynotes.reminderScheduled';

// ── Fired keys, so a reload inside the grace minute does not ring twice ─

/** When each key last fired. A key fired before its planned instant (a
 *  snooze moved it later) fires again. */
export function firedAt(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(firedKey()) ?? '{}') as Record<string, number>;
    const cut = Date.now() - 2 * 86_400_000;
    return Object.fromEntries(Object.entries(v).filter(([, t]) => t > cut));
  } catch {
    return {};
  }
}
export function markFired(key: string) {
  try {
    localStorage.setItem(firedKey(), JSON.stringify({ ...firedAt(), [key]: Date.now() }));
  } catch {
    // Storage refused: this page remembers it below.
  }
}

export type Scheduled = { nid: number; key: string; itemId: string; occurrence: string; at: number; plain?: boolean };
export function readScheduled(): Scheduled[] {
  try {
    const v = JSON.parse(localStorage.getItem(SCHEDULED_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((s): s is Scheduled => typeof s === 'object' && s !== null && typeof (s as Scheduled).nid === 'number') : [];
  } catch {
    return [];
  }
}
/** Every id this device handed the OS, with its instant, until it is
 *  cancelled. The map lets an alert go twenty-four hours after its minute, and
 *  Android may still hold it then; the teardown cancels from this list too,
 *  so alarms from older Android builds or sends still in flight are cancelled
 *  even if the plugin's own store does not list them. Ids and times only. */
const HANDED_KEY = 'privacynotes.reminderHanded';
/** No OS still holds an alarm this long past its minute. */
const HANDED_KEPT_MS = 7 * 86_400_000;
export function readHanded(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(HANDED_KEY) ?? '{}') as Record<string, unknown>;
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === 'number'));
  } catch {
    return {};
  }
}
function writeHanded(v: Record<string, number>) {
  try {
    localStorage.setItem(HANDED_KEY, JSON.stringify(v));
  } catch {
    // Storage refused: the map still names the alerts of the last six hours.
  }
}
export function noteHanded(alerts: readonly { nid: number; at: number }[]) {
  const cut = Date.now() - HANDED_KEPT_MS;
  const v = Object.fromEntries(Object.entries(readHanded()).filter(([, t]) => t > cut));
  for (const a of alerts) v[a.nid] = a.at;
  writeHanded(v);
}
export function forgetHanded(nids: readonly number[]) {
  const v = readHanded();
  if (!nids.some((nid) => nid in v)) return;
  for (const nid of nids) delete v[nid];
  writeHanded(v);
}

/** The ids a teardown is cancelling and has not seen cancelled yet. A wipe
 *  keeps this one key, and a reload can come before the OS answered a send
 *  that was on its way, so the next start cancels these
 *  (cancelLeftoverReminders), and a plan does before it sends anything. Ids
 *  only, never a title or a time, and gone as soon as the teardown's last
 *  cancel went out. */
export const REMINDER_TO_CANCEL_KEY = 'privacynotes.reminderToCancel';
export function readToCancel(): number[] {
  try {
    const v = JSON.parse(localStorage.getItem(REMINDER_TO_CANCEL_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((n): n is number => typeof n === 'number') : [];
  } catch {
    return [];
  }
}
export function writeToCancel(nids: readonly number[]) {
  try {
    if (nids.length) localStorage.setItem(REMINDER_TO_CANCEL_KEY, JSON.stringify([...new Set(nids)]));
    else localStorage.removeItem(REMINDER_TO_CANCEL_KEY);
  } catch {
    // Storage refused: the teardown's own cancels still run in this page.
  }
}
/** Takes off the list only the ids the caller just cancelled: a teardown can
 *  add its own while another step's cancel is out. */
export function forgetToCancel(nids: readonly number[]) {
  const done = new Set(nids);
  writeToCancel(readToCancel().filter((nid) => !done.has(nid)));
}

/** An undismissed in-app reminder toast kept across a lock/unlock in this
 *  tab's sessionStorage: key, item id and fire time only, never a title or
 *  folder. Rebuilt from the live decrypted items after unlock (GitHub #895). */
type KeptShown = { key: string; itemId: string; at: number };
export const SHOWN_KEPT_MS = 86_400_000;

export function readKeptShown(): KeptShown | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(SHOWN_REMINDER_KEY) ?? 'null') as unknown;
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    if (typeof r.key !== 'string' || typeof r.itemId !== 'string' || typeof r.at !== 'number') return null;
    return { key: r.key, itemId: r.itemId, at: r.at };
  } catch {
    return null;
  }
}

export function writeKeptShown(v: KeptShown | null): void {
  try {
    if (!v) sessionStorage.removeItem(SHOWN_REMINDER_KEY);
    else sessionStorage.setItem(SHOWN_REMINDER_KEY, JSON.stringify({ key: v.key, itemId: v.itemId, at: v.at }));
  } catch {
    /* sessionStorage refused: the toast still lives for this mount */
  }
}
