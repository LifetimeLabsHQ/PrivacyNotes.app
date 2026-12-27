import { dayNumber, isTime, occurrencesOf, shiftDay, weekdayOf, type Repeat } from './schedule';
import { hhmm, toLocalIso } from './localDate';
import {
  activeMedications,
  mergeTrackers,
  type MedicationDose,
  type MedicationLogEntry,
  type MedicationScheduleEntry,
  type MedicationStatus,
  type MedicationTemplate,
} from './trackerTypes';

/**
 * The doses of a medication: which ones a day asks about, how a day's log
 * names them, what a day reads as, and the supply left. Pure: the Meds pill,
 * Settings, the statistics and the reminder plan all read these.
 */

/** The first dose of every medication. It logs under the bare template id,
 *  which is what every client before doses wrote. */
export const MAIN_DOSE = 'main';
/** Between the template id and the dose id in a log entry's `medicationId`. */
const DOSE_SEP = '~';
/** The most scheduled doses a day. */
export const MAX_DOSES = 6;
/** Below this many days of scheduled use, the supply reads as low. */
export const LOW_SUPPLY_DAYS = 7;

const EVERY_DAY: Repeat = { every: 'day', interval: 1 };
const ONE_DOSE: MedicationDose[] = [{ id: MAIN_DOSE, amount: 1 }];

/** The log id of one dose: the template id for the main dose. */
export function doseLogId(medId: string, doseId: string): string {
  return doseId === MAIN_DOSE ? medId : `${medId}${DOSE_SEP}${doseId}`;
}

/** The template a log entry belongs to. */
export function logMedicationId(logId: string): string {
  const at = logId.indexOf(DOSE_SEP);
  return at < 0 ? logId : logId.slice(0, at);
}

/** The dose a log entry records: `main` for a bare id. */
export function logDoseId(logId: string): string {
  const at = logId.indexOf(DOSE_SEP);
  return at < 0 ? MAIN_DOSE : logId.slice(at + 1);
}

/** A new dose id: short, and never the separator. */
export function newDoseId(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
}

/** The doses of the current schedule. */
export function dosesOf(med: Pick<MedicationTemplate, 'doses'>): MedicationDose[] {
  return med.doses?.length ? med.doses : ONE_DOSE;
}

/** The schedule fields of a template as one snapshot. */
export function currentSchedule(med: MedicationTemplate, id = 'current', editedAt = ''): MedicationScheduleEntry {
  return {
    id,
    changedAt: med.startedAt,
    editedAt,
    ...(med.asNeeded ? { asNeeded: true } : {}),
    ...(med.maxPerDay ? { maxPerDay: med.maxPerDay } : {}),
    ...(med.repeat ? { repeat: med.repeat } : {}),
    ...(med.afterTaken ? { afterTaken: true } : {}),
    doses: dosesOf(med),
    ...(med.endsOn ? { endsOn: med.endsOn } : {}),
  };
}

/** Revision order: the effective day, then the edit, then the id, so every
 *  device picks the same one. */
function later(a: MedicationScheduleEntry, b: MedicationScheduleEntry): boolean {
  if (a.changedAt !== b.changedAt) return a.changedAt > b.changedAt;
  if (a.editedAt !== b.editedAt) return a.editedAt > b.editedAt;
  return a.id > b.id;
}

/** The revisions that still hold: one edited later with an effective day
 *  on or before another replaces it, so moving a future start earlier never
 *  lets the old future schedule come back on its day. A pure function of
 *  the set, so every device that holds the same revisions agrees. */
function liveRevisions(history: readonly MedicationScheduleEntry[] | undefined): MedicationScheduleEntry[] {
  const all = (history ?? []).filter(isRevision);
  return all.filter((r) => !all.some((o) => o !== r && o.editedAt > r.editedAt && o.changedAt <= r.changedAt));
}

/** The newest revision, or null without any. */
export function latestRevision(history: readonly MedicationScheduleEntry[] | undefined): MedicationScheduleEntry | null {
  let best: MedicationScheduleEntry | null = null;
  for (const h of liveRevisions(history)) if (!best || later(h, best)) best = h;
  return best;
}

/** A revision as this client writes it; anything else is ignored. */
function isRevision(h: unknown): h is MedicationScheduleEntry {
  const r = h as Partial<MedicationScheduleEntry> | null;
  return !!r && typeof r.id === 'string' && typeof r.changedAt === 'string' && typeof r.editedAt === 'string' && Array.isArray(r.doses);
}

/** The template with its schedule fields set from a revision. */
export function withRevision(med: MedicationTemplate, rev: MedicationScheduleEntry): MedicationTemplate {
  const next: MedicationTemplate = { ...med };
  delete next.asNeeded;
  delete next.maxPerDay;
  delete next.repeat;
  delete next.afterTaken;
  delete next.doses;
  delete next.endsOn;
  const isDefault = rev.doses.length === 1 && rev.doses[0]!.id === MAIN_DOSE && !rev.doses[0]!.time && rev.doses[0]!.amount === 1;
  return {
    ...next,
    ...(rev.asNeeded ? { asNeeded: true } : {}),
    ...(rev.maxPerDay ? { maxPerDay: rev.maxPerDay } : {}),
    ...(rev.repeat ? { repeat: rev.repeat } : {}),
    ...(rev.afterTaken ? { afterTaken: true } : {}),
    ...(isDefault ? {} : { doses: rev.doses }),
    ...(rev.endsOn ? { endsOn: rev.endsOn } : {}),
  };
}

/** The schedule that held on a day: the newest revision on or before it,
 *  else the oldest one (the day is before every recorded change), else the
 *  current fields. */
function scheduleOn(med: MedicationTemplate, day: string): MedicationScheduleEntry {
  const history = liveRevisions(med.scheduleHistory);
  if (history.length === 0) return currentSchedule(med);
  let best: MedicationScheduleEntry | null = null;
  let first: MedicationScheduleEntry | null = null;
  for (const h of history) {
    if (h.changedAt <= day && (!best || later(h, best))) best = h;
    if (!first || later(first, h)) first = h;
  }
  return best ?? first!;
}

/** Whether a day lies inside the medication's life: from its start to its
 *  end day, and not after it was removed. */
export function isLiveOn(med: MedicationTemplate, day: string): boolean {
  if (day < med.startedAt) return false;
  if (med.endsOn && day > med.endsOn) return false;
  if (med.deletedAt && day > toLocalIso(new Date(med.deletedAt))) return false;
  return true;
}

/** Whether a repeat counted from `start` falls on `day`. The calendar's
 *  repeat always holds its start day; a medication on weekdays does not, so
 *  a Monday medication started on a Thursday is not due that Thursday. */
function repeatsOn(start: string, repeat: Repeat | undefined, day: string): boolean {
  const r = repeat ?? EVERY_DAY;
  if (r.every === 'week' && r.weekdays?.length && !r.weekdays.includes(weekdayOf(day))) return false;
  return occurrencesOf(start, r, day, day).length > 0;
}

/** The first day on or after `start` that a repeat falls on, for the anchor
 *  of a reminder series. */
export function firstRepeatDay(start: string, repeat: Repeat | undefined): string {
  let day = start;
  for (let i = 0; i < 7 && !repeatsOn(start, repeat, day); i++) day = shiftDay(day, 1);
  return day;
}

export type MedicationHistoryDay = { date: string; logs: readonly MedicationLogEntry[] | undefined };

/** Project tracker history entries onto `{ date, logs }` for supply and after-taken math. */
export function historyDaysOf(
  history: readonly { journalDate?: unknown; medications?: readonly MedicationLogEntry[] }[],
): MedicationHistoryDay[] {
  const days = new Map<string | number, MedicationHistoryDay>();
  for (const d of history) {
    const date = typeof d.journalDate === 'string' ? d.journalDate : '';
    // Undated legacy entries have no shared day to collapse.
    const key = date || days.size;
    const prior = days.get(key)?.logs;
    const logs = prior && d.medications
      ? mergeTrackers({ medications: d.medications }, { medications: prior })?.medications as MedicationLogEntry[]
      : d.medications ?? prior;
    days.set(key, { date, logs });
  }
  return [...days.values()];
}

/** Whether a schedule counts its interval from the day the previous dose was taken. */
export function isAfterTaken(s: Pick<MedicationScheduleEntry, 'asNeeded' | 'repeat' | 'afterTaken'>): boolean {
  return !s.asNeeded && !!s.afterTaken && s.repeat?.every === 'day' && s.repeat.interval > 1;
}

export type AfterTakenState = {
  interval: number;
  lastTaken: string | null;
  /** The day this cycle is due (based on the previous taken day, or `startedAt` if never taken). */
  dueDay: string;
  /** Positive when `entryDay > dueDay` and not yet completed on `entryDay`. */
  overdueDays: number;
  /** Days until the next dose (`interval` once completed on `entryDay`, or `dueDay - entryDay` while waiting). */
  daysUntil: number;
  /** Next cycle's due day (`shiftDay(entryDay, interval)` once completed on `entryDay`, else `dueDay`), or null if past `endsOn`. */
  nextDay: string | null;
  /** True when every scheduled dose of this cycle is marked taken on `entryDay`. */
  takenOnDay: boolean;
  /** True when the medication belongs in the active due checklist on `entryDay`. */
  dueNow: boolean;
};

/** Compute the after-last-dose state for `med` on `entryDay` from journal log history.
 *  Pure and derived from logs (never a stored counter on the template) so multi-device sync never collides. */
export function afterTakenStateOn(
  med: MedicationTemplate,
  entryDay: string,
  history: readonly MedicationHistoryDay[],
  entryLogs?: readonly MedicationLogEntry[],
  today?: string,
): AfterTakenState | null {
  if (!isLiveOn(med, entryDay)) return null;
  const s = scheduleOn(med, entryDay);
  if (!isAfterTaken(s) || (s.endsOn && entryDay > s.endsOn)) return null;
  const interval = s.repeat!.interval;
  const doses = sortDoses(s.doses.length ? s.doses : ONE_DOSE);

  // Latest day strictly before `entryDay` (and on or after `startedAt`) where every scheduled dose was taken.
  let lastTaken: string | null = null;
  for (const h of history) {
    if (!h.date || h.date < med.startedAt || h.date >= entryDay) continue;
    if (lastTaken && h.date <= lastTaken) continue;
    const hSched = scheduleOn(med, h.date);
    const hDoses = sortDoses(hSched.doses.length ? hSched.doses : ONE_DOSE);
    const hTaken = new Set(logsOf(h.logs, med.id).filter((l) => l.status === 'taken').map((l) => logDoseId(l.medicationId)));
    if (hDoses.every((d) => hTaken.has(d.id))) lastTaken = h.date;
  }

  const dueDay = lastTaken ? shiftDay(lastTaken, interval) : med.startedAt;
  const dayLogs = entryLogs !== undefined ? entryLogs : history.find((h) => h.date === entryDay)?.logs;
  const ownToday = logsOf(dayLogs, med.id);
  const takenIds = new Set(ownToday.filter((l) => l.status === 'taken').map((l) => logDoseId(l.medicationId)));
  const takenOnDay = doses.every((d) => takenIds.has(d.id));
  const hasAnyLogOnDay = ownToday.length > 0;

  const effectiveToday = today ?? entryDay;
  const carryOverdue = entryDay === effectiveToday && entryDay > dueDay;
  const overdueDays = !takenOnDay && entryDay > dueDay ? dayNumber(entryDay) - dayNumber(dueDay) : 0;
  const rawNext = takenOnDay ? shiftDay(entryDay, interval) : dueDay;
  const endBound = s.endsOn ?? med.endsOn;
  const nextDay = endBound && rawNext > endBound ? null : rawNext;
  const daysUntil = nextDay === null ? 0 : takenOnDay ? interval : Math.max(0, dayNumber(dueDay) - dayNumber(entryDay));
  const dueNow = entryDay === dueDay || carryOverdue || hasAnyLogOnDay;

  return { interval, lastTaken, dueDay, overdueDays, daysUntil, nextDay, takenOnDay, dueNow };
}

/** The scheduled doses a day asks about, in time order, as the schedule of
 *  that day held them. None for an as-needed medication, an after-last-dose
 *  medication (resolved via `afterTakenStateOn`), outside its life, or on a
 *  day its repeat skips. */
export function dosesOn(med: MedicationTemplate, day: string): MedicationDose[] {
  if (!isLiveOn(med, day)) return [];
  const s = scheduleOn(med, day);
  if (s.asNeeded || isAfterTaken(s) || (s.endsOn && day > s.endsOn) || !repeatsOn(med.startedAt, s.repeat, day)) return [];
  return sortDoses(s.doses.length ? s.doses : ONE_DOSE);
}

/** Doses by time; a dose with no time keeps its place after the timed ones. */
function sortDoses(doses: MedicationDose[]): MedicationDose[] {
  return doses
    .map((d, i) => ({ d, i }))
    .sort((a, b) => (a.d.time && b.d.time ? (a.d.time < b.d.time ? -1 : a.d.time > b.d.time ? 1 : a.i - b.i) : a.d.time ? -1 : b.d.time ? 1 : a.i - b.i))
    .map((x) => x.d);
}

/** Whether the medication is as needed on a day. */
export function asNeededOn(med: MedicationTemplate, day: string): boolean {
  return !!scheduleOn(med, day).asNeeded;
}

/** The log entries of one medication in a day's list. */
export function logsOf(logs: readonly MedicationLogEntry[] | undefined, medId: string): MedicationLogEntry[] {
  return (logs ?? []).filter((l) => logMedicationId(l.medicationId) === medId);
}

/** The doses of a day that are owed by now: on today, a dose with no log is
 *  not owed yet before its time (or, with no time, before the day ends).
 *  For after-last-dose schedules, any day with a log counts its scheduled doses
 *  so shifted cycles are scored when taken or skipped without marking waiting
 *  or late days as false misses. */
function owedDoses(med: MedicationTemplate, logs: readonly MedicationLogEntry[] | undefined, day: string, now: Date): { doses: MedicationDose[]; byDose: Map<string, MedicationLogEntry> } {
  const byDose = new Map(logsOf(logs, med.id).map((l) => [logDoseId(l.medicationId), l]));
  const s = scheduleOn(med, day);
  let doses: MedicationDose[];
  if (isAfterTaken(s)) {
    const counted = isLiveOn(med, day) && (!s.endsOn || day <= s.endsOn) && byDose.size > 0;
    doses = counted ? sortDoses(s.doses.length ? s.doses : ONE_DOSE) : [];
  } else {
    doses = dosesOn(med, day);
  }
  if (day === toLocalIso(now)) {
    const clock = hhmm(now);
    doses = doses.filter((d) => byDose.has(d.id) || (d.time !== undefined && d.time < clock));
  }
  return { doses, byDose };
}

/** Expected and taken doses of one medication on one day. As needed counts
 *  neither way; a dose of today that is not due yet counts neither way. */
export function adherenceOn(med: MedicationTemplate, logs: readonly MedicationLogEntry[] | undefined, day: string, now: Date = new Date()): { expected: number; taken: number } {
  const { doses, byDose } = owedDoses(med, logs, day, now);
  return { expected: doses.length, taken: doses.filter((d) => byDose.get(d.id)?.status === 'taken').length };
}

/** What a day reads as for one medication: taken when every owed dose is
 *  taken, skipped when every one is logged and one is a skip, missed when an
 *  owed dose has no log, nothing when the day holds no log. As needed: taken
 *  when the day holds a dose. A day the schedule does not ask about reads its
 *  logs as they are, so a dose logged then never hides. */
export function medicationDayStatus(med: MedicationTemplate, logs: readonly MedicationLogEntry[] | undefined, day: string | undefined, now: Date = new Date()): MedicationStatus | undefined {
  const own = logsOf(logs, med.id);
  if (own.length === 0) return undefined;
  const { doses, byDose } = day ? owedDoses(med, logs, day, now) : { doses: [] as MedicationDose[], byDose: new Map<string, MedicationLogEntry>() };
  if (doses.length === 0) {
    if (own.some((l) => l.status === 'taken')) return 'taken';
    return own.some((l) => l.status === 'skipped') ? 'skipped' : own[0]!.status;
  }
  const statuses = doses.map((d) => byDose.get(d.id)?.status);
  if (statuses.every((st) => st === 'taken')) return 'taken';
  if (statuses.every((st) => st === 'taken' || st === 'skipped')) return 'skipped';
  return 'missed';
}

// ── Supply ─────────────────────────────────────────────────────────

/** The newest refill, by its instant. */
function lastRefill(med: MedicationTemplate) {
  let best: NonNullable<MedicationTemplate['refills']>[number] | null = null;
  for (const r of med.refills ?? []) if (r && typeof r.at === 'string' && (!best || r.at > best.at)) best = r;
  return best;
}

/**
 * What is left: the newest refill's count minus each taken dose after it (the
 * refill's own day counts from its time; an untimed dose that day is taken to
 * be before it). Computed, never stored: a template counter would change with
 * every dose, and the whole-template merge would keep one device's count.
 */
export function supplyLeft(med: MedicationTemplate, days: ReadonlyArray<{ date: string; logs: readonly MedicationLogEntry[] | undefined }>): number | null {
  const refill = lastRefill(med);
  if (!refill) return null;
  const at = new Date(refill.at);
  const refillDay = toLocalIso(at);
  const refillTime = hhmm(at);
  let used = 0;
  for (const { date, logs } of days) {
    if (!date || date < refillDay) continue;
    const own = logsOf(logs, med.id).filter((l) => l.status === 'taken' && (date !== refillDay || (!!l.at && l.at >= refillTime)));
    if (own.length === 0) continue;
    const doses = scheduleOn(med, date).doses;
    const amountOf = new Map(doses.map((d) => [d.id, d.amount]));
    const fallback = doses[0]?.amount ?? 1;
    for (const l of own) used += amountOf.get(logDoseId(l.medicationId)) ?? fallback;
  }
  return Math.max(0, Math.round((refill.count - used) * 100) / 100);
}

/** The amount a scheduled day uses, averaged over the repeat. Zero for as needed. */
export function dailyUse(med: MedicationTemplate): number {
  if (med.asNeeded) return 0;
  const perDay = dosesOf(med).reduce((sum, d) => sum + d.amount, 0);
  const r = med.repeat;
  if (!r) return perDay;
  if (r.every === 'day') return perDay / r.interval;
  if (r.every === 'week') return (perDay * (r.weekdays?.length ?? 1)) / (7 * r.interval);
  return perDay / 30;
}

/** The day the supply runs out at the scheduled use, or null when it
 *  cannot be told (no count, as needed, nothing used). */
export function runsOutOn(med: MedicationTemplate, left: number | null, today: string): string | null {
  const days = daysLeft(med, left);
  return days === null ? null : shiftDay(today, days);
}

/** Whole days the supply lasts, or null when it cannot be told. */
export function daysLeft(med: MedicationTemplate, left: number | null): number | null {
  const use = dailyUse(med);
  if (left === null || use <= 0) return null;
  return Math.floor(left / use);
}

// ── Time grouping ──────────────────────────────────────────────────

export type TimeGroup = 'morning' | 'afternoon' | 'evening' | 'anytime';

const TIME_GROUP_ORDER: readonly TimeGroup[] = ['morning', 'afternoon', 'evening', 'anytime'];

/** Which part of the day a dose time (HH:MM) belongs to, or 'anytime' without one. */
export function timeGroupOf(time: string | undefined): TimeGroup {
  if (!time) return 'anytime';
  if (time < '12:00') return 'morning';
  if (time < '17:00') return 'afternoon';
  return 'evening';
}

export type ScheduledDoseItem = {
  med: MedicationTemplate;
  dose: MedicationDose;
  index: number;
  total: number;
  logId: string;
  group: TimeGroup;
  afterTaken?: AfterTakenState;
};

/** Flatten scheduled medication rows into chronological time-of-day groups.
 *  Timed doses sort by HH:MM ascending (preserving template order on ties);
 *  untimed doses keep their template order under 'anytime'. As-needed rows
 *  are excluded so callers render them in their own section. */
export function groupScheduledDoses(
  rows: ReadonlyArray<{ med: MedicationTemplate; doses: MedicationDose[]; asNeeded: boolean; afterTaken?: AfterTakenState }>,
): Array<{ group: TimeGroup; items: ScheduledDoseItem[] }> {
  const flat: Array<ScheduledDoseItem & { order: number }> = [];
  let order = 0;
  for (const r of rows) {
    if (r.asNeeded) continue;
    r.doses.forEach((dose, index) => {
      flat.push({
        med: r.med,
        dose,
        index,
        total: r.doses.length,
        logId: doseLogId(r.med.id, dose.id),
        group: timeGroupOf(dose.time),
        ...(r.afterTaken ? { afterTaken: r.afterTaken } : {}),
        order: order++,
      });
    });
  }
  flat.sort((a, b) => {
    if (a.dose.time && b.dose.time) {
      if (a.dose.time !== b.dose.time) return a.dose.time < b.dose.time ? -1 : 1;
      return a.order - b.order;
    }
    if (a.dose.time) return -1;
    if (b.dose.time) return 1;
    return a.order - b.order;
  });
  const byGroup = new Map<TimeGroup, ScheduledDoseItem[]>();
  for (const item of flat) {
    const list = byGroup.get(item.group) ?? [];
    list.push(item);
    byGroup.set(item.group, list);
  }
  return TIME_GROUP_ORDER.flatMap((group) => {
    const items = byGroup.get(group);
    return items?.length ? [{ group, items }] : [];
  });
}

/** Partition chronological time groups into two balanced contiguous columns
 *  for wide layouts, keeping chronological order intact when stacked in one
 *  column on narrow panes. Returns `[groups, []]` when fewer than two groups
 *  exist. */
export function splitScheduledGroups<T extends { items: readonly unknown[] }>(
  groups: readonly T[],
): [T[], T[]] {
  if (groups.length < 2) return [[...groups], []];
  const weights = groups.map((g) => g.items.length + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  let bestSplit = 1;
  let bestDiff = Infinity;
  let left = 0;
  for (let i = 1; i < groups.length; i++) {
    left += weights[i - 1]!;
    const diff = Math.abs(left - (total - left));
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = i;
    }
  }
  return [groups.slice(0, bestSplit), groups.slice(bestSplit)];
}

type MedicationRow = { med: MedicationTemplate; doses: MedicationDose[]; asNeeded: boolean; afterTaken?: AfterTakenState };

/** The medications of a day: a live one the day asks about, an as-needed
 *  one, an after-last-dose one that is due/overdue/logged on `entryDay`, and
 *  any one the day already holds a log for, so a log never hides.
 *  The pill, the medication card, and Home's header list these. */
export function medicationRowsOn(
  templates: MedicationTemplate[],
  value: MedicationLogEntry[] | undefined,
  entryDay: string,
  history: readonly MedicationHistoryDay[] = [],
  today?: string,
): MedicationRow[] {
  return activeMedications(templates).flatMap((med): MedicationRow[] => {
    const logs = logsOf(value, med.id);
    if (isLiveOn(med, entryDay) && asNeededOn(med, entryDay)) return [{ med, doses: [] as MedicationDose[], asNeeded: true }];
    if (isLiveOn(med, entryDay)) {
      const s = scheduleOn(med, entryDay);
      if (isAfterTaken(s) && !(s.endsOn && entryDay > s.endsOn)) {
        const state = afterTakenStateOn(med, entryDay, history, value, today);
        if (state?.dueNow) {
          return [{ med, doses: sortDoses(s.doses.length ? s.doses : ONE_DOSE), asNeeded: false, afterTaken: state }];
        }
        return [];
      }
    }
    const doses = dosesOn(med, entryDay);
    if (doses.length > 0) return [{ med, doses, asNeeded: false }];
    if (logs.length === 0) return [];
    // A day the schedule does not ask about, with logs: scheduled doses show
    // as their rows; doses the schedule never had are as-needed ones.
    const byId = new Map(dosesOf(med).map((d) => [d.id, d]));
    const known = logs.map((l) => byId.get(logDoseId(l.medicationId)));
    if (known.every(Boolean)) return [{ med, doses: sortDoses(known as MedicationDose[]), asNeeded: false }];
    return [{ med, doses: [] as MedicationDose[], asNeeded: true }];
  });
}

export type UpcomingAfterTakenItem = {
  med: MedicationTemplate;
  doses: MedicationDose[];
  state: AfterTakenState;
};

/** Active after-last-dose medications currently waiting between doses on `entryDay`,
 *  ordered soonest due first. Shown as a quiet countdown strip in the Medication card
 *  and Meds pill so the user can see how many days remain and optionally take early. */
export function upcomingAfterTaken(
  templates: MedicationTemplate[],
  entryDay: string,
  history: readonly MedicationHistoryDay[],
  value?: readonly MedicationLogEntry[],
  today?: string,
): UpcomingAfterTakenItem[] {
  const out: Array<UpcomingAfterTakenItem & { order: number }> = [];
  let order = 0;
  for (const med of activeMedications(templates)) {
    const state = afterTakenStateOn(med, entryDay, history, value, today);
    if (!state || state.dueNow || state.daysUntil <= 0 || !state.nextDay) continue;
    const s = scheduleOn(med, entryDay);
    out.push({ med, doses: sortDoses(s.doses.length ? s.doses : ONE_DOSE), state, order: order++ });
  }
  out.sort((a, b) => a.state.daysUntil - b.state.daysUntil || a.order - b.order);
  return out.map(({ order: _o, ...item }) => item);
}

/** Taken doses out of the scheduled ones. As-needed doses are not owed, so
 *  they do not count. */
export function takenOfRows(rows: readonly MedicationRow[], value: MedicationLogEntry[] | undefined): { expected: number; taken: number } {
  let expected = 0;
  let taken = 0;
  for (const r of rows) {
    if (r.asNeeded) continue;
    const done = new Set(logsOf(value, r.med.id).filter((l) => l.status === 'taken').map((l) => logDoseId(l.medicationId)));
    expected += r.doses.length;
    taken += r.doses.filter((d) => done.has(d.id)).length;
  }
  return { expected, taken };
}

/** Shift an `HH:MM` clock time by `deltaMinutes`, staying on the same day.
 *  Returns null if the input is not a valid time or the shift would cross
 *  midnight into another day. */
export function shiftClockTime(time: string, deltaMinutes: number): string | null {
  if (!isTime(time)) return null;
  const [h, m] = time.split(':').map(Number);
  const total = h! * 60 + m! + deltaMinutes;
  if (total < 0 || total >= 24 * 60) return null;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Update or clear the `at` (`HH:MM`) time on one taken medication log entry,
 *  bumping `ts` so multi-device merge (`unionById`) keeps the edited time. */
export function setDoseTakenAt(
  logs: readonly MedicationLogEntry[] | undefined,
  logId: string,
  at: string | null,
  now: Date = new Date(),
): MedicationLogEntry[] {
  const current = logs ?? [];
  const idx = current.findIndex((e) => e.medicationId === logId && e.status === 'taken');
  if (idx < 0) return [...current];
  if (at !== null && !isTime(at)) return [...current];
  const existing = current[idx]!;
  const nextAt = at ?? undefined;
  if (existing.at === nextAt) return [...current];
  const next = [...current];
  const { at: _prev, ...rest } = existing;
  next[idx] = { ...rest, ...(nextAt ? { at: nextAt } : {}), ts: now.toISOString() };
  return next;
}
