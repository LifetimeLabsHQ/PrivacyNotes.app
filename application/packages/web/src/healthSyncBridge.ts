/**
 * Native bridge for Phone Health Sync: the four `main`-window-only Rust
 * commands in `src/health_sync.rs`. Blocked in demo mode, never imported from
 * boot / Ninja / About.
 */
import { appLockDue } from './appReLock';
import { isDemoMode } from './demo';
import { canUseHealthSync } from './healthSyncRelease';
import type { ActivityLevel } from './trackerTypes';
import type {
  HealthDaySample,
  HealthMetricId,
  HealthStatus,
} from './healthSyncTypes';

const HEALTH_BOUNDS = {
  steps: { min: 1, max: 250_000 },
  sleepHours: { min: 0.1, max: 24 },
  heartRate: { min: 30, max: 220 },
  hrv: { min: 1, max: 300 },
  systolic: { min: 60, max: 260 },
  diastolic: { min: 30, max: 160 },
  bloodOxygen: { min: 50, max: 100 },
  respiratoryRate: { min: 4, max: 60 },
  bloodGlucose: { min: 20, max: 600 },
  weightKg: { min: 20, max: 300 },
  bodyFat: { min: 2, max: 75 },
  waterGlasses: { min: 0.04, max: 20 },
  caffeineCups: { min: 0.05, max: 10 },
  mindfulness: { min: 1, max: 1440 },
} as const;

const VALID_ACTIVITY: ReadonlySet<string> = new Set(['light', 'moderate', 'active', 'intense']);
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function roundToMinuteHours(hours: number): number {
  const totalMin = Math.round(hours * 60);
  return Math.round((totalMin / 60) * 10000) / 10000;
}

/** Sanitize and canonically round one native day sample against HEALTH_BOUNDS. */
export function sanitizeHealthDaySample(raw: unknown): HealthDaySample | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.day !== 'string' || !ISO_DAY_RE.test(r.day)) return null;
  const out: HealthDaySample = { day: r.day };

  if (typeof r.steps === 'number' && Number.isFinite(r.steps)) {
    const n = Math.round(r.steps);
    if (n >= HEALTH_BOUNDS.steps.min && n <= HEALTH_BOUNDS.steps.max) out.steps = n;
  }
  if (typeof r.sleepHours === 'number' && Number.isFinite(r.sleepHours)) {
    if (r.sleepHours >= HEALTH_BOUNDS.sleepHours.min && r.sleepHours <= HEALTH_BOUNDS.sleepHours.max) {
      const rounded = roundToMinuteHours(Math.min(HEALTH_BOUNDS.sleepHours.max, r.sleepHours));
      if (rounded >= HEALTH_BOUNDS.sleepHours.min && rounded <= HEALTH_BOUNDS.sleepHours.max) {
        out.sleepHours = rounded;
        if (r.sleepOpen === true) out.sleepOpen = true;
      }
    }
  }
  if (typeof r.heartRate === 'number' && Number.isFinite(r.heartRate)) {
    const n = Math.round(r.heartRate);
    if (n >= HEALTH_BOUNDS.heartRate.min && n <= HEALTH_BOUNDS.heartRate.max) out.heartRate = n;
  }
  if (typeof r.hrv === 'number' && Number.isFinite(r.hrv)) {
    const n = Math.round(r.hrv);
    if (n >= HEALTH_BOUNDS.hrv.min && n <= HEALTH_BOUNDS.hrv.max) out.hrv = n;
  }
  if (r.bloodPressure && typeof r.bloodPressure === 'object' && !Array.isArray(r.bloodPressure)) {
    const bp = r.bloodPressure as Record<string, unknown>;
    if (typeof bp.systolic === 'number' && Number.isFinite(bp.systolic) && typeof bp.diastolic === 'number' && Number.isFinite(bp.diastolic)) {
      const systolic = Math.round(bp.systolic);
      const diastolic = Math.round(bp.diastolic);
      if (
        systolic >= HEALTH_BOUNDS.systolic.min && systolic <= HEALTH_BOUNDS.systolic.max
        && diastolic >= HEALTH_BOUNDS.diastolic.min && diastolic <= HEALTH_BOUNDS.diastolic.max
      ) {
        out.bloodPressure = { systolic, diastolic };
      }
    }
  }
  if (typeof r.bloodOxygen === 'number' && Number.isFinite(r.bloodOxygen)) {
    const n = Math.round(r.bloodOxygen);
    if (n >= HEALTH_BOUNDS.bloodOxygen.min && n <= HEALTH_BOUNDS.bloodOxygen.max) out.bloodOxygen = n;
  }
  if (typeof r.respiratoryRate === 'number' && Number.isFinite(r.respiratoryRate)) {
    const n = Number(r.respiratoryRate.toFixed(1));
    if (n >= HEALTH_BOUNDS.respiratoryRate.min && n <= HEALTH_BOUNDS.respiratoryRate.max) out.respiratoryRate = n;
  }
  if (typeof r.bloodGlucose === 'number' && Number.isFinite(r.bloodGlucose)) {
    const n = Number(r.bloodGlucose.toFixed(2));
    if (n >= HEALTH_BOUNDS.bloodGlucose.min && n <= HEALTH_BOUNDS.bloodGlucose.max) out.bloodGlucose = n;
  }
  if (typeof r.weight === 'number' && Number.isFinite(r.weight)) {
    if (r.weight >= HEALTH_BOUNDS.weightKg.min && r.weight <= HEALTH_BOUNDS.weightKg.max) {
      out.weight = Number(r.weight.toFixed(3));
    }
  }
  if (typeof r.bodyFat === 'number' && Number.isFinite(r.bodyFat)) {
    const n = Number(r.bodyFat.toFixed(1));
    if (n >= HEALTH_BOUNDS.bodyFat.min && n <= HEALTH_BOUNDS.bodyFat.max) out.bodyFat = n;
  }
  if (typeof r.water === 'number' && Number.isFinite(r.water) && r.water >= HEALTH_BOUNDS.waterGlasses.min) {
    out.water = Number(Math.min(HEALTH_BOUNDS.waterGlasses.max, r.water).toFixed(2));
  }
  if (typeof r.caffeine === 'number' && Number.isFinite(r.caffeine) && r.caffeine >= HEALTH_BOUNDS.caffeineCups.min) {
    out.caffeine = Number(Math.min(HEALTH_BOUNDS.caffeineCups.max, r.caffeine).toFixed(2));
  }
  if (typeof r.mindfulness === 'number' && Number.isFinite(r.mindfulness)) {
    const n = Math.round(r.mindfulness);
    if (n >= HEALTH_BOUNDS.mindfulness.min && n <= HEALTH_BOUNDS.mindfulness.max) out.mindfulness = n;
  }
  if (typeof r.activity === 'string' && VALID_ACTIVITY.has(r.activity)) {
    out.activity = r.activity as ActivityLevel;
  }

  return out;
}

export type HealthBridgeErrorCode =
  | 'not-main'
  | 'disabled'
  | 'unsupported'
  | 'unavailable'
  | 'update-required'
  | 'denied'
  | 'locked'
  | 'rate-limited'
  | 'bad-args'
  | 'io';

export class HealthBridgeError extends Error {
  readonly code: HealthBridgeErrorCode;
  constructor(code: HealthBridgeErrorCode) {
    super(code);
    this.name = 'HealthBridgeError';
    this.code = code;
  }
}

const KNOWN_CODES: ReadonlySet<string> = new Set<HealthBridgeErrorCode>([
  'not-main',
  'disabled',
  'unsupported',
  'unavailable',
  'update-required',
  'denied',
  'locked',
  'rate-limited',
  'bad-args',
  'io',
]);

function toError(err: unknown): HealthBridgeError {
  if (err instanceof HealthBridgeError) return err;
  const raw = typeof err === 'string' ? err : err instanceof Error ? err.message : '';
  return new HealthBridgeError(KNOWN_CODES.has(raw) ? (raw as HealthBridgeErrorCode) : 'io');
}

export interface HealthSyncPort {
  status(): Promise<HealthStatus>;
  requestPermissions(metrics: HealthMetricId[], includeHistory: boolean): Promise<HealthStatus>;
  readDays(fromDay: string, toDay: string, metrics: HealthMetricId[]): Promise<HealthDaySample[]>;
  openSettings(): Promise<void>;
}

const DISABLED_STATUS: HealthStatus = {
  available: false,
  platform: 'unsupported',
  reason: 'disabled',
};

export const nativeHealthSyncPort: HealthSyncPort = {
  async status(): Promise<HealthStatus> {
    if (isDemoMode() || !canUseHealthSync()) return DISABLED_STATUS;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      if (appLockDue()) throw new HealthBridgeError('locked');
      return await invoke<HealthStatus>('health_sync_status');
    } catch (err) {
      throw toError(err);
    }
  },

  async requestPermissions(metrics: HealthMetricId[], includeHistory: boolean): Promise<HealthStatus> {
    if (isDemoMode() || !canUseHealthSync()) throw new HealthBridgeError('disabled');
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      if (appLockDue()) throw new HealthBridgeError('locked');
      return await invoke<HealthStatus>('health_sync_request_permissions', {
        metrics,
        includeHistory,
      });
    } catch (err) {
      throw toError(err);
    }
  },

  async readDays(fromDay: string, toDay: string, metrics: HealthMetricId[]): Promise<HealthDaySample[]> {
    if (isDemoMode() || !canUseHealthSync()) throw new HealthBridgeError('disabled');
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      if (appLockDue()) throw new HealthBridgeError('locked');
      const raw = await invoke<unknown[]>('health_sync_read_days', {
        fromDay,
        toDay,
        metrics,
      });
      if (!Array.isArray(raw)) return [];
      const out: HealthDaySample[] = [];
      for (const item of raw) {
        const clean = sanitizeHealthDaySample(item);
        if (clean) out.push(clean);
      }
      return out;
    } catch (err) {
      throw toError(err);
    }
  },

  async openSettings(): Promise<void> {
    if (isDemoMode() || !canUseHealthSync()) return;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      if (appLockDue()) throw new HealthBridgeError('locked');
      await invoke('health_sync_open_settings');
    } catch (err) {
      throw toError(err);
    }
  },
};
