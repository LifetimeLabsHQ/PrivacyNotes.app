/**
 * Minimal core types and provenance validator for Phone Health Sync.
 * Kept tiny because `trackerTypes.ts` and `noteMerge.ts` import it on the
 * boot path; bounds/sanitization live in `healthSyncBridge.ts` (lazy).
 * Spec: docs/internal/plans/health-sync.md (sections 3 and 4)
 */
import type { ActivityLevel, BloodPressure } from './trackerTypes';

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
}

export type HealthSyncProvenance = Partial<Record<HealthMetricId, HealthSyncEntry>> & Record<string, unknown>;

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
