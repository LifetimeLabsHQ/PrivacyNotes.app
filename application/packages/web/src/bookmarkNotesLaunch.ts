/** The launch switch of the bookmark Notes box. Builds before
 * NOTES_GUARD_VERSION erase a bookmark's notes on a URL edit. Release builds
 * offer an empty Notes box only once `minVersion` in update-policy.json is at
 * or above it; dev builds always offer it.
 */

export const NOTES_GUARD_VERSION = '0.796.0';

export const BOOKMARK_NOTES_LAUNCHED = true;

/** Whether a bookmark with no notes shows the Notes box. */
export const BOOKMARK_NOTES_OFFERED: boolean = BOOKMARK_NOTES_LAUNCHED || import.meta.env.DEV;
