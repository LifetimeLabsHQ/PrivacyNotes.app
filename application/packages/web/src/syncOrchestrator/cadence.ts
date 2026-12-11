// A quota-failed blob retry re-uploads the full blob then deletes it
// server-side on repeat failure - don't hammer that on every sync pass.
const PENDING_BLOB_RETRY_MS = 30 * 60_000;
// Fallback-only throttles used when sync_tick is unavailable (cooldown / pre-0192 server).
export const FALLBACK_QUOTA_THROTTLE_MS = 10 * 60_000;
export const FALLBACK_SUB_THROTTLE_MS = 15 * 60_000;
/**
 * The same retry for an account whose files are in its own storage: no quota
 * refusal is involved there, only a storage that did not answer, so it runs
 * much sooner.
 */
export const OWN_STORAGE_RETRY_MS = 2 * 60_000;
/** How long the post-sync retry of waiting files waits after the last one. */
export function pendingBlobRetryMs(inOwnStorage: boolean): number {
  return inOwnStorage ? OWN_STORAGE_RETRY_MS : PENDING_BLOB_RETRY_MS;
}

/** Hidden desktop tray pulse: runs ONE lightweight `sync_tick` every 5 min
 *  strictly on desktop builds that have a paired browser/CLI extension, so
 *  logins/edits saved in a browser reach the Vault and other browsers without
 *  opening the main window. Backs off to 30 min after 2 h of zero visibility or
 *  sync activity and pauses after 8 h idle (and whenever locked/expired). */
export const HIDDEN_TRAY_SYNC_MS = 5 * 60_000;
export const HIDDEN_TRAY_IDLE_MS = 30 * 60_000;
export const HIDDEN_TRAY_SLOW_AFTER_MS = 2 * 60 * 60_000;
export const HIDDEN_TRAY_PAUSE_AFTER_MS = 8 * 60 * 60_000;

export function shouldRunHiddenTraySync(state: {
  isDesktop: boolean;
  hidden: boolean;
  hasPairedExtension: boolean;
  sessionExpired: boolean;
  manualLocked: boolean;
  now: number;
  lastSyncAt: number;
  lastActivityAt: number;
}): boolean {
  if (!state.isDesktop || !state.hidden) return false;
  if (!state.hasPairedExtension) return false;
  if (state.sessionExpired || state.manualLocked) return false;
  const idleFor = Math.max(0, state.now - state.lastActivityAt);
  if (idleFor >= HIDDEN_TRAY_PAUSE_AFTER_MS) return false;
  const cadence = idleFor >= HIDDEN_TRAY_SLOW_AFTER_MS ? HIDDEN_TRAY_IDLE_MS : HIDDEN_TRAY_SYNC_MS;
  return state.now - state.lastSyncAt >= cadence;
}
