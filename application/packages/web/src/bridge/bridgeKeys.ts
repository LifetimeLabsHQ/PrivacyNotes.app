/**
 * Fixed `db.kv` key names for the local desktop bridge (GitHub #1035).
 * Kept in a zero-import leaf module so `notesRepo.ts` (`ACCOUNT_KV_KEYS`)
 * clears them on sign-out without pulling `bridgeStore.ts`, `bridgeLimits.ts`,
 * or `@notes/clipper` onto the app boot path.
 * Spec: docs/internal/plans/cli-local-access.md (section 5.1)
 */
export const BRIDGE_SETTINGS_KEY = 'bridgeSettings';
export const BRIDGE_LOG_KEY = 'bridgeLog';
export const BRIDGE_REVS_KEY = 'bridgeRevs';
