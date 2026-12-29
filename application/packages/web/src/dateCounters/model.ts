/**
 * Date counters ("time until" and "time since"): synced in the sealed
 * `UserSettings.dateCounters` RegisterMap (GitHub #815), merged per entry at
 * every sync point like Smart Views and Graph Views. Zero DOM imports.
 */
import { isHexColor } from '../editorColors';
import { mergeRegisterMaps, newRegisterId, REGISTER_ID, registerMapsEqual, stampAfter, validateRegisterMap, type RegisterMap } from '../registers';
import { isValidIsoDay } from '../taskReminderSyntax';

export type DateCounters = RegisterMap;

/** Most live date counters per account. */
export const DATE_COUNTER_MAX = 40;
export const DATE_COUNTER_NAME_MAX = 40;
const DATE_COUNTER_JSON_MAX = 600;

const DATE_COUNTER_MODES = ['until', 'since'] as const;
export type DateCounterMode = (typeof DATE_COUNTER_MODES)[number];

const DATE_COUNTER_UNITS = ['ymd', 'days', 'weeks'] as const;
export type DateCounterUnit = (typeof DATE_COUNTER_UNITS)[number];

export interface DateCounterDraft {
  name: string;
  mode: DateCounterMode;
  /** ISO local day (`YYYY-MM-DD`): target day for `until`, anchor start day for `since`. */
  date: string;
  /** Optional start day (`YYYY-MM-DD`) used to compute progress toward `date` in `until` mode. */
  startDate?: string;
  /** Show a progress bar in `until` mode. */
  showProgress?: boolean;
  /** Automatically roll target date to next year once passed (`until` mode). */
  repeatYearly?: boolean;
  /** Offer an inline "Reset today" control (`since` mode). */
  allowReset?: boolean;
  /** Preferred display unit (`ymd` when absent). */
  unit?: DateCounterUnit;
  /** Palette hex color (`TRACKER_COLORS`). */
  color?: string;
  /** Look icon id (`looks/lookIcons.ts`). */
  icon?: string;
}

export interface SavedDateCounter extends DateCounterDraft {
  id: string;
  at: string;
}

const ICON_ID_RE = /^[a-z0-9-]{1,24}$/i;

function isIsoDay(v: unknown): v is string {
  return typeof v === 'string' && isValidIsoDay(v);
}

const isMode = (v: unknown): v is DateCounterMode => (DATE_COUNTER_MODES as readonly unknown[]).includes(v);
const isUnit = (v: unknown): v is DateCounterUnit => (DATE_COUNTER_UNITS as readonly unknown[]).includes(v);
const cleanName = (v: unknown) =>
  typeof v === 'string'
    ? Array.from(v, (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch))
      .join('')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, DATE_COUNTER_NAME_MAX)
    : '';

/** Validate and strip unknown fields from a date counter draft; returns null if invalid. */
function normalizeDateCounter(raw: DateCounterDraft | Record<string, unknown>): DateCounterDraft | null {
  const name = cleanName(raw.name);
  if (!name || !isMode(raw.mode) || !isIsoDay(raw.date)) return null;
  const out: DateCounterDraft = { name, mode: raw.mode, date: raw.date };
  if (raw.mode === 'until') {
    if (isIsoDay(raw.startDate)) out.startDate = raw.startDate;
    if (raw.showProgress === true) out.showProgress = true;
    if (raw.repeatYearly === true) out.repeatYearly = true;
  } else if (raw.allowReset === true) {
    out.allowReset = true;
  }
  if (isUnit(raw.unit) && raw.unit !== 'ymd') out.unit = raw.unit;
  if (typeof raw.color === 'string' && isHexColor(raw.color)) out.color = raw.color;
  if (typeof raw.icon === 'string' && ICON_ID_RE.test(raw.icon.trim())) out.icon = raw.icon.trim();
  return out;
}

function parseDateCounter(raw: string): DateCounterDraft | null {
  if (raw.length > DATE_COUNTER_JSON_MAX) return null;
  try {
    const obj: unknown = JSON.parse(raw);
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? normalizeDateCounter(obj as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function validateDateCounters(raw: unknown, now = Date.now()): DateCounters {
  const out: DateCounters = {};
  for (const [id, reg] of Object.entries(validateRegisterMap(raw, (k) => REGISTER_ID.test(k), DATE_COUNTER_JSON_MAX, now))) {
    if (reg.v === null || parseDateCounter(reg.v)) out[id] = reg;
  }
  return out;
}

export function mergeDateCounters(local: DateCounters, remote: DateCounters, now = Date.now()): DateCounters {
  return mergeRegisterMaps(local, remote, now);
}

export const dateCountersEqual = registerMapsEqual;

/** Live counters sorted alphabetically by name then id. */
export function liveDateCounters(counters: DateCounters): SavedDateCounter[] {
  const out: SavedDateCounter[] = [];
  for (const [id, reg] of Object.entries(counters)) {
    const c = typeof reg.v === 'string' ? parseDateCounter(reg.v) : null;
    if (c) out.push({ ...c, id, at: reg.at });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function dateCounterById(counters: DateCounters, id: string): SavedDateCounter | null {
  const reg = Object.hasOwn(counters, id) ? counters[id] : undefined;
  const c = typeof reg?.v === 'string' ? parseDateCounter(reg.v) : null;
  return c ? { ...c, id, at: reg!.at } : null;
}

export function canSaveDateCounter(counters: DateCounters, id?: string): boolean {
  if (id && dateCounterById(counters, id)) return true;
  return liveDateCounters(counters).length < DATE_COUNTER_MAX;
}

export function saveDateCounter(
  counters: DateCounters,
  draft: DateCounterDraft,
  id?: string,
): { counters: DateCounters; id: string | null } {
  const targetId = id && REGISTER_ID.test(id) ? id : newRegisterId();
  const normalized = normalizeDateCounter(draft);
  if (!normalized || !canSaveDateCounter(counters, targetId)) return { counters, id: null };
  const v = JSON.stringify(normalized);
  if (v.length > DATE_COUNTER_JSON_MAX) return { counters, id: null };
  const prev = counters[targetId];
  if (prev?.v === v) return { counters, id: targetId };
  return { counters: { ...counters, [targetId]: { v, at: stampAfter(prev?.at) } }, id: targetId };
}

export function deleteDateCounter(counters: DateCounters, id: string): DateCounters {
  const prev = counters[id];
  if (!prev || prev.v === null) return counters;
  return { ...counters, [id]: { v: null, at: stampAfter(prev.at) } };
}

/** Reset a `since` counter's anchor date to `today`. */
export function resetDateCounter(counters: DateCounters, id: string, today: string): DateCounters {
  const existing = dateCounterById(counters, id);
  if (!existing || !isIsoDay(today)) return counters;
  return saveDateCounter(counters, { ...existing, date: today }, id).counters;
}
