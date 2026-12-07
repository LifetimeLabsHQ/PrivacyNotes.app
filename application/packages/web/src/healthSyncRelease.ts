/**
 * Launch switch and platform predicate for Phone Health Sync (Apple Health &
 * Health Connect).
 *
 * Kept free of `@tauri-apps` and bridge imports so Settings search,
 * TrackerPills, and ImportModal can check `canUseHealthSync()` without
 * pulling native invoke callers into the boot path, NinjaWindow, or
 * AboutWindow (`tests/desktopCapabilities.test.ts`).
 *
 * Hours-only `sleep` readers ship ungated in `HEALTH_SYNC_GUARD_VERSION`.
 * `HEALTH_SYNC_RELEASED` went on in v0.892.0 with `update-policy.json`
 * `minVersion` still below the guard; raising the floor is owed in
 * `release-steps-pending.md` (`tests/healthSyncLaunch.test.ts`). A night an
 * older reader drops is written again by the next automatic sync inside its
 * window or by a manual import, thanks to the clear mark
 * (`withHealthClearMarks` in `healthSyncTypes.ts`).
 * Spec: docs/internal/plans/health-sync.md (section 7.1)
 */
import { isDemoMode } from './demo';
import { detectPlatform } from './devices';

export const HEALTH_SYNC_GUARD_VERSION = '0.885.0';

export const HEALTH_SYNC_RELEASED = true;

/** True when Health Sync is released OR explicitly built with PN_ENABLE_HEALTH_SYNC=1. */
function isHealthSyncOffered(): boolean {
  const buildFlag = typeof __PN_ENABLE_HEALTH_SYNC__ !== 'undefined' && __PN_ENABLE_HEALTH_SYNC__;
  return HEALTH_SYNC_RELEASED || buildFlag;
}

/** Phone OS behind Health Sync, or null on desktop/web. */
export function healthSyncPlatform(): 'ios' | 'android' | null {
  const p = detectPlatform();
  return p === 'ios' || p === 'android' ? p : null;
}

/** True only in real (non-demo) iOS/Android native builds with the launch gate open. */
export function canUseHealthSync(): boolean {
  return isHealthSyncOffered() && !isDemoMode() && healthSyncPlatform() !== null;
}
