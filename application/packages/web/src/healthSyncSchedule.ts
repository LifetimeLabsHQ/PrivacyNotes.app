/**
 * When automatic Health Sync runs: the catch-up window, the cooldowns, the
 * transient retry backoff and the running lock. Pure apart from the prefs read
 * that the default arguments make; the run itself is `runHealthSync` in
 * `healthSyncEngine.ts`, and `NotesView.tsx` keeps the triggers and the session
 * checks. Lazy-loaded with the prefs so neither joins the boot path.
 * Spec: docs/internal/plans/health-sync.md (section 2, item 2)
 */
import type { HealthSyncRunResult } from './healthSyncEngine';
import { readHealthSyncPrefs, type HealthSyncPrefs } from './healthSyncPrefs';
import { shiftDay } from './schedule';

// Spec: docs/internal/plans/health-sync.md (section 2, item 2)
const AUTO_SYNC_COOLDOWN_MS = 15 * 60 * 1000;
const TODAY_SYNC_COOLDOWN_MS = 2 * 60 * 1000;
const TRANSIENT_RETRY_COOLDOWN_MS = 30 * 1000;

/** What fired the attempt: a catch-up trigger (open, resume, tick) or opening today's journal. */
export type HealthAutoSyncMode = 'catchup' | 'today';

/** Per-view timing state; the view holds one in a ref. */
export interface HealthAutoSyncState {
  /** An automatic run is in flight; no second one starts. */
  running: boolean;
  /** No automatic attempt before this wall-clock time (0: none pending). */
  nextRetryAt: number;
  /** When the last successful automatic run finished (0: none yet). */
  lastTodayRefreshAt: number;
}

/** The run to start: a full catch-up that moves the cursor, or a today-only refresh that does not. */
export interface HealthAutoSyncPlan {
  kind: 'full' | 'today';
  fromDay: string;
  toDay: string;
  updateCursor?: false;
}

/** Auto catch-up window: at least 7 days (today + 6 prior), stretching back to
 *  `lastSyncDay - 2d` if away longer, capped at 30 days (`today - 29d`). */
export function computeAutoSyncWindow(today: string, lastSyncDay?: string): { fromDay: string; toDay: string } {
  const minWindow = shiftDay(today, -6);
  const capWindow = shiftDay(today, -29);
  if (!lastSyncDay || lastSyncDay > today) return { fromDay: minWindow, toDay: today };
  const fromLast = shiftDay(lastSyncDay, -2);
  let start = fromLast < minWindow ? fromLast : minWindow;
  if (start < capWindow) start = capWindow;
  return { fromDay: start, toDay: today };
}

/** Whether automatic resume sync is due (enabled, has metrics, past 15-min cooldown). */
export function isAutoHealthSyncDue(nowMs = Date.now(), prefs: HealthSyncPrefs = readHealthSyncPrefs()): boolean {
  if (!prefs.enabled || prefs.metrics.length === 0) return false;
  if (!prefs.lastSyncAt) return true;
  const last = Date.parse(prefs.lastSyncAt);
  return !Number.isFinite(last) || nowMs - last >= AUTO_SYNC_COOLDOWN_MS;
}

/** Whether a fast today-only refresh is due (enabled, has metrics, past 2-min
 *  cooldown since both the last full sync and the last today-only refresh). */
export function isTodayHealthRefreshDue(
  nowMs = Date.now(),
  lastTodayRefreshMs = 0,
  prefs: HealthSyncPrefs = readHealthSyncPrefs(),
): boolean {
  if (!prefs.enabled || prefs.metrics.length === 0) return false;
  if (lastTodayRefreshMs > 0 && nowMs - lastTodayRefreshMs < TODAY_SYNC_COOLDOWN_MS) return false;
  if (!prefs.lastSyncAt) return true;
  const last = Date.parse(prefs.lastSyncAt);
  return !Number.isFinite(last) || nowMs - last >= TODAY_SYNC_COOLDOWN_MS;
}

/** Next wall-clock timestamp allowed before another automatic health sync
 *  attempt. Transient failures (locked screen, busy, rate limit, IO) back off
 *  30s instead of burning the 15-minute cooldown; canceled runs clear backoff. */
export function nextHealthRetryAt(status: HealthSyncRunResult['status'], nowMs = Date.now()): number {
  if (status === 'cancelled') return 0;
  if (status === 'locked' || status === 'busy' || status === 'paused' || status === 'error') {
    return nowMs + TRANSIENT_RETRY_COOLDOWN_MS;
  }
  return nowMs + AUTO_SYNC_COOLDOWN_MS;
}

/** Which automatic run is due at `nowMs`, or null. A catch-up trigger runs the
 *  full window when its cooldown is over and otherwise falls back to a
 *  today-only refresh; opening today's journal only ever refreshes today.
 *  Nothing runs while another run holds the lock or with no metric switched on.
 *  The retry backoff is checked by the caller before it loads this module. */
export function planHealthAutoSync(
  mode: HealthAutoSyncMode,
  nowMs: number,
  today: string,
  prefs: HealthSyncPrefs,
  state: Readonly<HealthAutoSyncState>,
): HealthAutoSyncPlan | null {
  if (state.running) return null;
  if (!prefs.enabled || prefs.metrics.length === 0) return null;
  if (mode === 'catchup' && isAutoHealthSyncDue(nowMs, prefs)) {
    return { kind: 'full', ...computeAutoSyncWindow(today, prefs.lastSyncDay) };
  }
  if (isTodayHealthRefreshDue(nowMs, state.lastTodayRefreshAt, prefs)) {
    return { kind: 'today', fromDay: today, toDay: today, updateCursor: false };
  }
  return null;
}

/** Records how an automatic run ended at `finishedMs`: a success stamps the
 *  today cooldown and clears the backoff; anything else sets the backoff. */
export function settleHealthAutoSync(
  state: HealthAutoSyncState,
  status: HealthSyncRunResult['status'],
  finishedMs: number,
): void {
  if (status === 'ok') {
    state.lastTodayRefreshAt = finishedMs;
    state.nextRetryAt = 0;
  } else {
    state.nextRetryAt = nextHealthRetryAt(status, finishedMs);
  }
}
