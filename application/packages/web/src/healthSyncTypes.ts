/**
 * Minimal core types and provenance validator for Phone Health Sync.
 * Kept tiny because `trackerTypes.ts` and `noteMerge.ts` import it on the
 * boot path; bounds/sanitization live in `healthSyncBridge.ts` (lazy).
 */
import type { ActivityLevel, BloodPressure } from './trackerTypes';
import { isRecord } from './isRecord';

/** The fourteen built-in trackers Health Sync can populate. */
export const HEALTH_METRIC_IDS = [
  'steps',
  'sleep',
  'heartRate',
  'hrv',
  'bloodPressure',
  'bloodOxygen',
  'respiratoryRate',
  'bloodGlucose',
  'weight',
  'bodyFat',
  'water',
  'caffeine',
  'mindfulness',
  'activity',
] as const;

export type HealthMetricId = (typeof HEALTH_METRIC_IDS)[number];

export const HEALTH_METRIC_SET: ReadonlySet<string> = new Set(HEALTH_METRIC_IDS);

export function isHealthMetricId(v: unknown): v is HealthMetricId {
  return typeof v === 'string' && HEALTH_METRIC_SET.has(v);
}

/** Provenance record stored per metric inside `trackers.healthSync`. */
export interface HealthSyncEntry<T = number | ActivityLevel | BloodPressure> {
  /** Exact rounded canonical value last written by Health Sync. */
  v: T;
  /** Short random per-install writer ID (base36). */
  w: string;
  /** True only for an in-progress pre-midnight sleep session eligible for D+1 rollover retraction. */
  open?: true;
  /** True when the person cleared the synced value. For `sleep`, Health Sync
   *  skips a missing value only with this mark: a reader below 0.885.0 drops
   *  an hours-only `sleep`, and Health Sync writes that night again. Other
   *  metrics are never dropped by old readers and skip on any gap. Set by
   *  `withHealthClearMarks`. */
  c?: true;
}

export type HealthSyncSource = 'apple' | 'google';

export type HealthSyncProvenance = Partial<Record<HealthMetricId, HealthSyncEntry>> & {
  source?: HealthSyncSource;
} & Record<string, unknown>;

/**
 * Determine whether a day's tracker record includes active Health Sync data and
 * which provider wrote it: `'apple'` (Apple Health), `'google'` (Google Health /
 * Health Connect), `'health'` (legacy sync written before `source` was stamped),
 * or `null` when the day has no synced health metrics.
 */
export function healthSyncSourceOf(
  trackers: Record<string, unknown> | undefined,
): HealthSyncSource | 'health' | null {
  const hs = trackers?.healthSync;
  if (!isRecord(hs)) return null;
  let hasSyncedMetric = false;
  for (const metric of HEALTH_METRIC_IDS) {
    const entry = hs[metric];
    if (isRecord(entry) && entry.c !== true && typeof entry.w === 'string' && entry.w.length > 0) {
      hasSyncedMetric = true;
      break;
    }
  }
  if (!hasSyncedMetric) return null;
  if (hs.source === 'apple' || hs.source === 'google') return hs.source;
  return 'health';
}

/** Platform availability and permission snapshot returned by the native status bridge. */
export interface HealthStatus {
  available: boolean;
  platform: 'ios' | 'android' | 'unsupported';
  reason?: 'unsupported-device' | 'provider-missing' | 'update-required' | 'disabled';
  /** Android only: exact currently granted metric IDs. Omitted on iOS because Apple hides read grants. */
  grantedMetrics?: HealthMetricId[];
  /** Android only: metric IDs whose Health Connect feature is unavailable on this OS build (e.g. mindfulness on older Android). */
  unsupportedMetrics?: HealthMetricId[];
  /** Android: whether READ_HEALTH_DATA_HISTORY is currently granted. iOS: true. */
  historyGranted?: boolean;
  /** Android: whether Health Connect supports READ_HEALTH_DATA_HISTORY on this device. iOS: true. */
  historySupported?: boolean;
}

/** One calendar day's aggregated metrics returned by the native read-days bridge. */
export interface HealthDaySample {
  /** Local calendar date (`YYYY-MM-DD`). */
  day: string;
  steps?: number;
  sleepHours?: number;
  /** True only when the day's latest sleep episode ended at/after 12:00 local time and < 3h before read time. */
  sleepOpen?: boolean;
  heartRate?: number;
  hrv?: number;
  bloodPressure?: BloodPressure;
  bloodOxygen?: number;
  respiratoryRate?: number;
  bloodGlucose?: number;
  weight?: number;
  bodyFat?: number;
  water?: number;
  caffeine?: number;
  mindfulness?: number;
  activity?: ActivityLevel;
}

const VALID_ACTIVITY: ReadonlySet<string> = new Set(['light', 'moderate', 'active', 'intense']);

/** Validate one known provenance value inside `trackers.healthSync`. */
export function isValidHealthSyncEntry(metric: HealthMetricId, raw: unknown): raw is HealthSyncEntry {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const e = raw as Record<string, unknown>;
  if (typeof e.w !== 'string' || e.w.length === 0 || e.w.length > 64) return false;
  if (e.open !== undefined && e.open !== true) return false;
  if (e.c !== undefined && e.c !== true) return false;
  const v = e.v;
  switch (metric) {
    case 'steps':
    case 'sleep':
    case 'heartRate':
    case 'hrv':
    case 'bloodOxygen':
    case 'respiratoryRate':
    case 'bloodGlucose':
    case 'weight':
    case 'bodyFat':
    case 'water':
    case 'caffeine':
    case 'mindfulness':
      return typeof v === 'number' && Number.isFinite(v);
    case 'activity':
      return typeof v === 'string' && VALID_ACTIVITY.has(v);
    case 'bloodPressure':
      return !!v && typeof v === 'object' && !Array.isArray(v)
        && typeof (v as BloodPressure).systolic === 'number' && Number.isFinite((v as BloodPressure).systolic)
        && typeof (v as BloodPressure).diastolic === 'number' && Number.isFinite((v as BloodPressure).diastolic);
  }
}

/** The value Health Sync compares for a metric: `sleep.hours` for sleep. */
function syncedValueOf(trackers: Record<string, unknown> | undefined, metric: HealthMetricId): unknown {
  if (metric === 'sleep') return isRecord(trackers?.sleep) ? trackers.sleep.hours : undefined;
  return trackers?.[metric];
}

// Older readers can drop hours alone, so only the explicit mark clears sleep.
export function healthMetricCleared(data: Record<string, unknown>, metric: HealthMetricId): boolean {
  const entry = isRecord(data.healthSync) ? data.healthSync[metric] : undefined;
  return syncedValueOf(data, metric) === undefined && isRecord(entry) && (metric !== 'sleep' || entry.c === true);
}

export function ownsHealthMetric(data: Record<string, unknown> | undefined, metric: HealthMetricId): boolean {
  return !!data && (syncedValueOf(data, metric) !== undefined || healthMetricCleared(data, metric));
}

/**
 * `next` with the clear mark (`c: true`) on each synced metric the person removed (no value in
 * `next`, provenance kept, `prev` had it or was marked). Local writes use this
 * (`notesRepo.ts` writePatch); the sync pull does not, so a drop by another reader is no clear.
 */
export function withHealthClearMarks(
  prev: Record<string, unknown> | undefined,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const hs = next.healthSync;
  if (!isRecord(hs)) return next;
  const prevHs = isRecord(prev?.healthSync) ? prev.healthSync : undefined;
  let out: Record<string, unknown> | undefined;
  for (const metric of HEALTH_METRIC_IDS) {
    const entry = hs[metric];
    if (!isRecord(entry)) continue;
    const marked = entry.c === true;
    const before = prevHs?.[metric];
    const want = syncedValueOf(next, metric) === undefined
      && (marked || syncedValueOf(prev, metric) !== undefined || (isRecord(before) && before.c === true));
    if (want === marked) continue;
    out ??= { ...hs };
    if (want) out[metric] = { ...entry, c: true };
    else {
      const { c: _c, ...rest } = entry;
      out[metric] = rest;
    }
  }
  return out ? { ...next, healthSync: out } : next;
}
