/**
 * The three edge functions, as the extension calls them: a JSON POST, an
 * opaque code back. `status` 0 means no answer at all (offline), which a
 * caller treats as "try again later", never as a refusal.
 */
import { browser } from 'wxt/browser';
import { FUNCTIONS_URL } from './config';

export type Answer<T = Record<string, unknown>> =
  /** `serverTime`: the answer's `Date` header (ms), the server's clock, for
   *  a comparison with its `changed_at` times (passkeys.md section 6). */
  | { ok: true; status: number; body: T; serverTime?: number }
  | { ok: false; status: number; error: string; body: Record<string, unknown> };

/** `signal`: the caller gives up on the request; an aborted one reads as offline. */
export async function call<T = Record<string, unknown>>(fn: 'extension-pair' | 'clip-inbox' | 'extension-logins', body: unknown, signal?: AbortSignal): Promise<Answer<T>> {
  let res: Response;
  try {
    res = await fetch(`${FUNCTIONS_URL}/${fn}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json; pn-clock=1' },
      body: JSON.stringify(body),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      ...(signal ? { signal } : {}),
    });
  } catch {
    return { ok: false, status: 0, error: 'offline', body: {} };
  }
  let parsed: Record<string, unknown> | undefined;
  try {
    // Only an object is an answer. JSON `null`, a list or a bare value (from a
    // network in front of the server) reads as the bare status too.
    const got: unknown = await res.json();
    if (got && typeof got === 'object' && !Array.isArray(got)) parsed = got as Record<string, unknown>;
  } catch {
    // An answer with no JSON body reads as the bare status.
  }
  if (!parsed) return { ok: false, status: res.status, error: 'internal', body: {} };
  const date = Date.parse(res.headers.get('date') ?? '');
  if (res.ok && Number.isFinite(date)) await keepServerTime(date);
  if (res.ok) return { ok: true, status: res.status, body: parsed as T, ...(Number.isFinite(date) ? { serverTime: date } : {}) };
  return { ok: false, status: res.status, error: typeof parsed.error === 'string' ? parsed.error : 'internal', body: parsed };
}

const SERVER_CLOCK_KEY = 'serverClock';
const RECEIVED_KEY = 'serverClockReceivedAt';

/** The newest server time of any answer, kept across restarts. */
async function keepServerTime(at: number): Promise<void> {
  try {
    const kept = (await browser.storage.local.get(SERVER_CLOCK_KEY))[SERVER_CLOCK_KEY];
    if (typeof kept !== 'number' || at > kept) await browser.storage.local.set({ [SERVER_CLOCK_KEY]: at, [RECEIVED_KEY]: Date.now() });
  } catch {
    // No storage: the next answer tries again.
  }
}

// A clock sample can itself be older than the server's queue limit. Age
// it by local elapsed time so a constant device clock offset cancels out.
// Existing queued rows keep their original stamp (extensionLogineditServerClock.test.ts).
export async function serverClock(lastPull: number | undefined, maxAge: number): Promise<number | undefined> {
  let at = lastPull ?? 0;
  let received = at;
  try {
    const values = await browser.storage.local.get([SERVER_CLOCK_KEY, RECEIVED_KEY]);
    const kept = values[SERVER_CLOCK_KEY];
    if (typeof kept === 'number' && kept >= at) {
      at = kept;
      const local = values[RECEIVED_KEY];
      received = typeof local === 'number' ? local : at;
    }
  } catch {
    // A completed pull may still provide the time.
  }
  return at > 0 && Date.now() - received < maxAge ? at : undefined;
}
