/**
 * Session storage keys and alarm name owned by the on-page element picker and
 * capture-first screenshot crop. Cleared deterministically on Vault lock.
 */
export const PICK_RUN_KEY = 'clipPickRun';
export const SHOT_RUN_KEY = 'clipShotRun';
export const PICKED_CLIP_KEY = 'clipPickedResult';
export const SHOT_SAVED_KEY = 'clipShotSaved';
export const SHOT_ALARM = 'clip-shot-expire';

export const CLIP_STUDIO_SESSION_KEYS = [
  PICK_RUN_KEY,
  SHOT_RUN_KEY,
  PICKED_CLIP_KEY,
  SHOT_SAVED_KEY,
] as const;
