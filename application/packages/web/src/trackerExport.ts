import type { TFunction } from 'i18next';
import { customHabitsNow, habitLabel } from './habitList';
import i18n from './i18n';
import { isRecord } from './isRecord';
import { CLIP_SOURCE_KEY, IMPORT_SOURCE_KEY, SCHEDULE_KEYS } from './schedule';
import { LOCATION_KEY } from './noteLocation';
import { HEADING_SIZES_KEY, NOTE_FONT_KEY } from './noteFont';
import { TEMPLATE_KEY } from './templates/templateMeta';
import { VAULT_EXPIRY_ALERTS_KEY, VAULT_EXPIRY_KEY } from './vaultExpiry';
import {
  EMOTION_TAGS,
  HABIT_IDS,
  type BloodGlucoseUnit,
  type CustomTrackerTemplate,
  type FactorDef,
  type CaffeineUnit,
  type WaterUnit,
  type WeightUnit,
  bloodGlucoseToDisplay,
  bloodPressureText,
  caffeineToDisplay,
  hasBloodPressure,
  pairText,
  waterToDisplay,
  weightToDisplay,
} from './trackerTypes';

/** The units a person reads their numbers in. Each one left out is the
 *  unit the number is stored in. */
export type TrackerUnits = { weightUnit?: WeightUnit; waterUnit?: WaterUnit; caffeineUnit?: CaffeineUnit; bloodGlucoseUnit?: BloodGlucoseUnit };

/** Water, stored in glasses, in the person's unit: "6 glasses", "1.5 L". */
export function waterText(glasses: number, unit: WaterUnit = 'glasses'): string {
  const shown = waterToDisplay(glasses, unit);
  return unit === 'glasses'
    ? `${shown}${i18n.t('trackers:units.glasses', { count: shown })}`
    : `${shown} ${i18n.t(`trackers:units.water.${unit}`)}`;
}

/** A length of time stored in decimal hours (a night of sleep, a Duration
 *  tracker), the way a clock reads it: "7h 37m", "8h", "25m". Hours and
 *  minutes, never a fraction. `t` is the language of
 *  the page that shows it; the app's own by default. */
export function hoursText(hours: number, t: TFunction = i18n.t): string {
  const { h, m } = splitHours(hours);
  if (m === 0) return `${h}${t('trackers:units.hoursSuffix')}`;
  if (h === 0) return `${m}${t('trackers:units.minutesSuffix')}`;
  return t('trackers:units.hoursMinutes', { h, m });
}

/** Decimal hours as whole hours and minutes: 7.6167 is 7 and 37. */
export function splitHours(hours: number): { h: number; m: number } {
  const total = Math.round(Math.max(0, hours) * 60);
  return { h: Math.floor(total / 60), m: total % 60 };
}

/** Hours and minutes as the stored decimal hours, to the minute: 7 and 37
 *  is 7.6167, which reads back as 7 and 37. */
export function joinHours(h: number, m: number): number {
  return Math.round(((h * 60 + m) / 60) * 10000) / 10000;
}

/** Caffeine, stored in cups, in the person's unit: "2 cups", "190 mg". */
export function caffeineText(cups: number, unit: CaffeineUnit = 'cups'): string {
  const shown = caffeineToDisplay(cups, unit);
  return unit === 'cups'
    ? `${shown}${i18n.t('trackers:units.cups', { count: shown })}`
    : `${shown} ${i18n.t('trackers:units.caffeine.mg')}`;
}

/** Blood glucose, stored in mg/dL, in the person's unit: "95 mg/dL", "5.3 mmol/L". */
export function bloodGlucoseText(mgdL: number, unit: BloodGlucoseUnit = 'mgdL'): string {
  const shown = bloodGlucoseToDisplay(mgdL, unit);
  return `${shown} ${i18n.t(`trackers:units.bloodGlucose.${unit}`)}`;
}

/**
 * Journal tracker values as readable label/value pairs, for the export formats a person READS rather than
 * re-imports (HTML, print). Every recorded value is listed, not just the pills switched on: the pill row is
 * a view preference, an export is the data. The machine-readable copy is the markdown front-matter
 * (`noteMarkdown.ts`), so a label here cannot break a round trip. Order is fixed and reads like a day.
 */

export interface TrackerRow {
  label: string;
  value: string;
}

/** Bookkeeping the person did not log, and values printed by their own rule
 *  below. The week reflection is private prose, not a tracker value. The
 *  schedule keys share `trackers` and the export prints them as one line of
 *  their own under the title, so they are never tracker rows. The place on
 *  the note is an object and would be skipped anyway; it is named so the next
 *  reader sees it is not a tracker value. */
const SKIP_KEYS = new Set<string>(['backfilled', 'weekReflection', 'healthSync', 'customTrackers', 'factors', 'habits', CLIP_SOURCE_KEY, IMPORT_SOURCE_KEY, LOCATION_KEY, NOTE_FONT_KEY, HEADING_SIZES_KEY, TEMPLATE_KEY, VAULT_EXPIRY_KEY, VAULT_EXPIRY_ALERTS_KEY, ...SCHEDULE_KEYS]);

// Non-journal imports can carry tracker values outside the journal
// input ranges. Printing only needs the shape and a finite number.
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Build the rows. Returns an empty array when the entry has nothing recorded, so callers can skip the section.
 * `weight` is stored in kilograms, `water` in glasses and `caffeine` in cups,
 * so a caller that reads a person's own units passes them here. A unit left
 * out prints the stored number as it is.
 */
export function trackerRows(
  trackers: Record<string, unknown> | undefined,
  units: TrackerUnits = {},
  customTemplates: readonly CustomTrackerTemplate[] = [],
  factors: readonly FactorDef[] = [],
): TrackerRow[] {
  if (!isRecord(trackers)) return [];
  const d = trackers;
  const t = (k: string, o?: Record<string, unknown>): string => i18n.t(`trackers:${k}`, o ?? {});
  const rows: TrackerRow[] = [];
  const add = (labelKey: string, value: string | null): void => {
    if (value !== null && value !== '') rows.push({ label: t(`labels.${labelKey}`), value });
  };

  add('mood', finite(d.mood) ? `${d.mood}/10` : null);

  if (Array.isArray(d.emotions)) {
    add(
      'emotions',
      d.emotions
        .filter((key) => typeof key === 'string')
        .map((key) =>
          EMOTION_TAGS.some((tag) => tag.key === key) ? t(`emotions.tags.${key}`) : key,
        )
        .join(', '),
    );
  }

  // Factors print by name, deleted ones included; an id the list has never
  // held (another device's, not synced yet) prints as its short id.
  if (Array.isArray(d.factors) && d.factors.length) {
    add('factors', d.factors
      .filter((id) => typeof id === 'string')
      .map((id) => factors.find((f) => f.id === id)?.name ?? id.slice(0, 8))
      .join(', '));
  }

  // Habits print as the short name and the answer, in the asked order; a
  // person's own habit prints its name, an id nothing names prints as it is.
  if (isRecord(d.habits)) {
    const answers = d.habits;
    const custom = customHabitsNow();
    const ids = [...HABIT_IDS.filter((id) => id in answers), ...Object.keys(answers).filter((k) => !(HABIT_IDS as readonly string[]).includes(k))];
    add('habits', ids
      .filter((id) => typeof answers[id] === 'boolean')
      .map((id) => `${habitLabel(id, custom)} ${answers[id] ? t('custom.yes') : t('custom.no')}`)
      .join(', '));
  }

  if (isRecord(d.sleep)) {
    const quality = typeof d.sleep.quality === 'string' && d.sleep.quality ? t(`sleep.quality.${d.sleep.quality}`) : null;
    const hours = finite(d.sleep.hours) ? hoursText(d.sleep.hours) : null;
    add('sleep', quality && hours ? `${quality} (${hours})` : (quality ?? hours));
  }

  add('sleepScore', finite(d.sleepScore) ? `${d.sleepScore}` : null);
  add('heartRate', finite(d.heartRate) ? `${d.heartRate}${t('units.bpm')}` : null);
  add('hrv', finite(d.hrv) ? `${d.hrv} ${t('units.ms')}` : null);
  if (isRecord(d.bloodPressure)) {
    const { systolic, diastolic } = d.bloodPressure;
    const bp = { systolic: finite(systolic) ? systolic : undefined, diastolic: finite(diastolic) ? diastolic : undefined };
    if (hasBloodPressure(bp)) add('bloodPressure', `${bloodPressureText(bp)} ${t('units.mmHg')}`);
  }
  add('bloodOxygen', finite(d.bloodOxygen) ? `${d.bloodOxygen}${t('units.percent')}` : null);
  add('respiratoryRate', finite(d.respiratoryRate) ? `${d.respiratoryRate} ${t('units.breathsPerMin')}` : null);
  add('bloodGlucose', finite(d.bloodGlucose) ? bloodGlucoseText(d.bloodGlucose, units.bloodGlucoseUnit) : null);
  add('activity', typeof d.activity === 'string' && d.activity ? t(`activity.level.${d.activity}`) : null);
  add('energy', finite(d.energy) ? `${d.energy}/10` : null);
  add('focus', finite(d.focus) ? `${d.focus}/10` : null);
  add('mindfulness', finite(d.mindfulness) ? `${d.mindfulness} ${t('units.min')}` : null);
  add('pain', finite(d.pain) ? `${d.pain}/10` : null);
  add('social', finite(d.social) ? `${d.social}/5` : null);
  add('steps', finite(d.steps) ? `${d.steps}` : null);
  const weightUnit = units.weightUnit ?? 'kg';
  add('weight', finite(d.weight)
    ? `${weightToDisplay(d.weight, weightUnit)}${t(`units.${weightUnit}`)}`
    : null);
  add('bodyFat', finite(d.bodyFat) ? `${d.bodyFat}${t('units.percent')}` : null);
  add('water', finite(d.water) ? waterText(d.water, units.waterUnit) : null);
  add('caffeine', finite(d.caffeine) ? caffeineText(d.caffeine, units.caffeineUnit) : null);
  add('screenTime', finite(d.screenTime) ? `${d.screenTime}${t('units.hoursSuffix')}` : null);
  add('medication', Array.isArray(d.medications) && d.medications.length ? `${d.medications.length}` : null);

  // Custom values print under the template's name, tombstoned templates
  // included: a value logged before a tracker was deleted is still the data.
  for (const entry of Array.isArray(d.customTrackers) ? d.customTrackers : []) {
    if (!isRecord(entry) || typeof entry.trackerId !== 'string') continue;
    const tpl = customTemplates.find((c) => c.id === entry.trackerId);
    const v = entry.value;
    if (v === '' || !(typeof v === 'boolean' || typeof v === 'string' || finite(v))) continue;
    const second = finite(entry.value2) ? entry.value2 : undefined;
    const label = tpl?.name ?? entry.trackerId.slice(0, 8);
    let value: string;
    if (typeof v === 'boolean') value = v ? t('custom.yes') : t('custom.no');
    else if (typeof v === 'number' && (tpl?.type === 'pair' || second !== undefined)) value = pairText(v, second, tpl?.unit);
    else if (typeof v === 'number' && tpl?.type === 'duration') value = hoursText(v);
    else if (tpl?.type === 'scale10') value = `${v}/10`;
    else if (tpl?.type === 'scale5') value = `${v}/5`;
    else value = String(v);
    rows.push({ label, value });
  }

  // Anything a future tracker adds still reaches the page: an unknown key
  // is printed under its own name rather than dropped, so a new value is
  // never invisible in an export just because this file has not caught up.
  const known = new Set([
    'mood', 'emotions', 'sleep', 'sleepScore', 'heartRate', 'hrv', 'bloodPressure',
    'bloodOxygen', 'respiratoryRate', 'bloodGlucose', 'activity', 'energy',
    'focus', 'mindfulness', 'pain', 'social', 'steps', 'weight', 'bodyFat',
    'water', 'caffeine', 'screenTime', 'medications',
  ]);
  for (const [key, value] of Object.entries(trackers)) {
    if (known.has(key) || SKIP_KEYS.has(key)) continue;
    if (value == null || typeof value === 'object') continue;
    rows.push({ label: key, value: String(value) });
  }

  return rows;
}

/** The section heading. Reuses the tracker panel's own translated title. */
export function trackerHeading(): string {
  return i18n.t('notes:settings.trackersLabel');
}
