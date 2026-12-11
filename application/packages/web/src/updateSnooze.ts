/**
 * 48h dismiss for the two manual-install update toasts (direct APK, Linux .deb).
 * Keyed by the dismissed version, never a bare boolean: a newer release must
 * cut through an active snooze. Required updates never reach here.
 */

const KEY = 'privacynotes.updateSnooze';
const SNOOZE_MS = 48 * 60 * 60 * 1000;

type Snoozed = { version: string; until: number };

/** True while `version` is under an unexpired dismissal. */
export function isUpdateSnoozed(version: string): boolean {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return false;
    const s = JSON.parse(raw) as Snoozed;
    return s?.version === version && typeof s?.until === 'number' && Date.now() < s.until;
  } catch {
    // Unparseable or storage blocked: treat as not snoozed. Showing the toast
    // one time too many beats silently swallowing an update prompt forever.
    return false;
  }
}

/** Hide `version` for 48h. A newer version is unaffected. */
export function snoozeUpdate(version: string): void {
  try {
    const s: Snoozed = { version, until: Date.now() + SNOOZE_MS };
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Storage full or blocked - the toast just reappears next check.
  }
}
