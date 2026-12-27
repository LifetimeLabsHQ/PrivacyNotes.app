/**
 * Auth breadcrumb ring buffer: the "Session expired" modal appears hours after the
 * session died, so every session-lifecycle event lands here with a time and the
 * online flag. Read it in devtools: JSON.parse(localStorage.getItem('privacynotes.authlog'))
 * Plain localStorage on purpose: it must survive a tab close, and nothing in it is secret.
 */

import { isDemoMode } from './demo';

// Never tokens, phrases, emails or note data. The support report prints every field
// but `message` into public threads, so an id goes in as its first 8 characters, a URL
// or a path never goes in, and free text (an error's message) goes under `message`.
// Every other string is one short token with no spaces; the report prints anything
// else as "other" (supportReport.ts).

const LOG_KEY = 'privacynotes.authlog';
const MAX_ENTRIES = 200;

export function clearAuthLog(): void {
  if (isDemoMode()) return;
  try { localStorage.removeItem(LOG_KEY); } catch { /* storage unavailable */ }
}

/** The newest `limit` breadcrumbs, oldest first. Read by the support
 *  report, so a device with no console can still hand over its trail. */
export function readAuthLog(limit = 20): Array<{ t: string; event: string } & Record<string, unknown>> {
  if (isDemoMode()) return [];
  try {
    const raw = localStorage.getItem(LOG_KEY);
    const list = raw ? (JSON.parse(raw) as Array<{ t: string; event: string } & Record<string, unknown>>) : [];
    return Array.isArray(list) ? list.slice(-limit) : [];
  } catch {
    return [];
  }
}

export function logAuthEvent(
  event: string,
  detail?: Record<string, unknown>,
): void {
  if (isDemoMode()) return;
  try {
    const raw = localStorage.getItem(LOG_KEY);
    const list: unknown[] = raw ? (JSON.parse(raw) as unknown[]) : [];
    list.push({
      t: new Date().toISOString(),
      online: navigator.onLine,
      event,
      ...detail,
    });
    while (list.length > MAX_ENTRIES) list.shift();
    localStorage.setItem(LOG_KEY, JSON.stringify(list));
  } catch {
    /* diagnostics must never break auth */
  }
}
