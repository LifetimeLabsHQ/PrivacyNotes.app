/**
 * Device-local preferences for Phone Health Sync (Apple Health & Health Connect).
 *
 * Stores ONLY switches, enabled metric IDs, timestamps, and an opaque random
 * per-install writer ID - never any health numbers. Both keys are cleared in
 * `clearAccountScopedUiState()` (authStorage.ts) on sign-out so a second
 * account on the same phone never inherits consent or writes health data
 * without asking.
 * Spec: docs/internal/plans/health-sync.md (section 4.5)
 */
import { useSyncExternalStore } from 'react';
import { HEALTH_METRIC_SET, type HealthMetricId } from './healthSyncTypes';

const HEALTH_SYNC_PREFS_KEY = 'privacynotes.healthSync.prefs';
const HEALTH_SYNC_WRITER_KEY = 'privacynotes.healthSync.writerId';

export interface HealthSyncPrefs {
  enabled: boolean;
  metrics: HealthMetricId[];
  lastSyncAt?: string;
  lastSyncDay?: string;
  initialBackfillDone?: boolean;
  /** True when the last completed full-cursor sync read zero values across all enabled metrics. */
  lastReadEmpty?: boolean;
  /** Days (ISO dates, sorted, never a health value) that full passes kept back because
   *  another writer's untouched synced value differs from Health: the takeover offer. */
  otherWriterDays?: string[];
}

const DEFAULT_PREFS: HealthSyncPrefs = {
  enabled: false,
  metrics: [],
};

const listeners = new Set<() => void>();
let cached: HealthSyncPrefs | null = null;
let cachedRaw: string | null | undefined = undefined;
let cachedWriterId: string | null = null;

function notify(): void {
  for (const fn of listeners) fn();
}

function isIsoDay(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

/** Valid days only, unique and sorted; undefined when none is left. */
function cleanDays(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const days = [...new Set(v.filter(isIsoDay))].sort();
  return days.length > 0 ? days : undefined;
}

function parsePrefs(raw: string | null): HealthSyncPrefs {
  if (!raw) return DEFAULT_PREFS;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_PREFS;
    const metrics = Array.isArray(parsed.metrics)
      ? [...new Set(parsed.metrics.filter((m): m is HealthMetricId => typeof m === 'string' && HEALTH_METRIC_SET.has(m)))]
      : [];
    const out: HealthSyncPrefs = {
      enabled: parsed.enabled === true,
      metrics,
    };
    if (typeof parsed.lastSyncAt === 'string') out.lastSyncAt = parsed.lastSyncAt;
    if (isIsoDay(parsed.lastSyncDay)) {
      out.lastSyncDay = parsed.lastSyncDay;
    }
    if (parsed.initialBackfillDone === true) out.initialBackfillDone = true;
    if (parsed.lastReadEmpty === true) out.lastReadEmpty = true;
    const otherWriterDays = cleanDays(parsed.otherWriterDays);
    if (otherWriterDays) out.otherWriterDays = otherWriterDays;
    return out;
  } catch {
    return DEFAULT_PREFS;
  }
}

export function readHealthSyncPrefs(): HealthSyncPrefs {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(HEALTH_SYNC_PREFS_KEY);
  } catch {
    return cached ?? DEFAULT_PREFS;
  }
  if (cached && raw === cachedRaw) return cached;
  cachedRaw = raw;
  cached = parsePrefs(raw);
  return cached;
}

function writeHealthSyncPrefs(next: HealthSyncPrefs): void {
  const otherWriterDays = cleanDays(next.otherWriterDays);
  const clean: HealthSyncPrefs = {
    enabled: next.enabled === true,
    metrics: [...new Set(next.metrics.filter((m) => HEALTH_METRIC_SET.has(m)))],
    ...(next.lastSyncAt ? { lastSyncAt: next.lastSyncAt } : {}),
    ...(isIsoDay(next.lastSyncDay) ? { lastSyncDay: next.lastSyncDay } : {}),
    ...(next.initialBackfillDone ? { initialBackfillDone: true } : {}),
    ...(next.lastReadEmpty ? { lastReadEmpty: true } : {}),
    ...(otherWriterDays ? { otherWriterDays } : {}),
  };
  const serialized = JSON.stringify(clean);
  cached = clean;
  cachedRaw = serialized;
  try {
    localStorage.setItem(HEALTH_SYNC_PREFS_KEY, serialized);
  } catch { /* private mode / storage unavailable */ }
  notify();
}

export function updateHealthSyncPrefs(patch: Partial<HealthSyncPrefs>): HealthSyncPrefs {
  const next = { ...readHealthSyncPrefs(), ...patch };
  writeHealthSyncPrefs(next);
  return next;
}

/** Low-level subscription for lazy callers that stay off the boot path. */
export function subscribeHealthSyncPrefs(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Reactive subscription for Settings > Trackers > Health sync. */
export function useHealthSyncPrefs(): HealthSyncPrefs {
  return useSyncExternalStore(
    subscribeHealthSyncPrefs,
    readHealthSyncPrefs,
    () => DEFAULT_PREFS,
  );
}

/** Reset cached prefs after sign-out clears localStorage. */
export function resetHealthSyncPrefsCache(): void {
  cached = null;
  cachedRaw = undefined;
  cachedWriterId = null;
  notify();
}

/** Short opaque per-install writer ID (8 base36 chars) so two phones syncing
 *  Health data never ping-pong overwrite each other's synced values. */
export function healthSyncWriterId(): string {
  if (cachedWriterId) return cachedWriterId;
  try {
    const existing = localStorage.getItem(HEALTH_SYNC_WRITER_KEY);
    if (existing && /^[a-z0-9]{6,16}$/.test(existing)) {
      cachedWriterId = existing;
      return existing;
    }
  } catch { /* ignore */ }
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let num = 0n;
  for (const b of bytes) num = (num << 8n) | BigInt(b);
  const id = num.toString(36).padStart(8, '0').slice(0, 8);
  cachedWriterId = id;
  try {
    localStorage.setItem(HEALTH_SYNC_WRITER_KEY, id);
  } catch { /* ignore */ }
  return id;
}
