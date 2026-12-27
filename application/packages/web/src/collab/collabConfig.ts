/**
 * Feature switch, hosts, and sanity caps for Shared Spaces & live collab.
 */

export const COLLAB_ORIGIN =
  (typeof import.meta !== 'undefined' && (import.meta.env?.VITE_COLLAB_ORIGIN as string | undefined)) ||
  'https://collab.privacynotes.app';
export const MAX_SHARED_SPACES = 25;
export const MAX_SHARED_MEMBERS = 25;
export const MAX_ORGANIZER_SEATS = 25;

/**
 * Shared Spaces & live collaboration are active by default now that migration
 * 0239 and `collab.privacynotes.app` are live; `VITE_COLLAB_ENABLED=0` acts as
 * an emergency kill switch.
 */
export function collabEnabled(): boolean {
  return import.meta.env.VITE_COLLAB_ENABLED !== '0';
}
