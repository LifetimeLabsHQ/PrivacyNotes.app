/**
 * What a lock's reload hands the next page of this tab, in sessionStorage. No
 * import but the demo bucket: windows without the notes load the reminders
 * module that reads it, so it must not pull the lock's settings chain in.
 */
import { credentialKey } from './demo';

/** The open note: an id, no content (appReLock.ts). */
export const REOPEN_NOTE_KEY = credentialKey('privacynotes.lockReopenNote');

/** Zen mode and the open note's scroll share (0 to 1) at the lock: a boolean
 *  and a number, never text (appReLock.ts). */
export const REOPEN_VIEW_KEY = credentialKey('privacynotes.lockReopenView');

/** The times-only reminder plan (`keepLockedPlan` in notesView/useReminders.tsx). */
export const LOCKED_REMINDERS_KEY = credentialKey('privacynotes.lockReminders');

/** An undismissed reminder toast kept across lock/unlock: key, item id and
 *  fire time only, never a title or body. */
export const SHOWN_REMINDER_KEY = credentialKey('privacynotes.lockShownReminder');

/** The plain pushes this tab sent with no answer read yet: note ids and
 *  nonces, never content (`keepSentForReload` in sync/state.ts). */
export const SENT_UPLOADS_KEY = credentialKey('privacynotes.lockSentUploads');
