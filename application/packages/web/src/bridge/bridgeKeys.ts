/**
 * Fixed `db.kv` key names for the local desktop bridge, in a zero-import leaf
 * so `notesRepo.ts` clears them on sign-out without pulling the bridge store
 * or `@notes/clipper` onto the app boot path.
 */
export const BRIDGE_SETTINGS_KEY = 'bridgeSettings';
export const BRIDGE_LOG_KEY = 'bridgeLog';
export const BRIDGE_REVS_KEY = 'bridgeRevs';
