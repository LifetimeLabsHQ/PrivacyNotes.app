import { browser } from 'wxt/browser';
import { showQueueCount } from './badge';
import type { Queued } from './queue';
import type { Connection } from './connection';

export function sameConnection(active: Connection | null, expected: Connection): boolean {
  return !!active && active.account === expected.account && active.tokenId === expected.tokenId && active.token === expected.token;
}

/** Popup and background share storage, but not a JS event loop. The promise
 * chain also serializes a single context where Web Locks are unavailable. */
function coordinator(name: string) {
  let pending: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    if (globalThis.navigator?.locks) return navigator.locks.request(name, work);
    const result = pending.then(work, work);
    pending = result.catch(() => undefined);
    return result;
  };
}

// Promotion waits for delivery. Keep its lock separate so a post can use
// the queue and a lock or disconnect can still finish while it is out.
export const withPromotion = coordinator('pn-follow-up');
export const withAccountStore = coordinator('pn-account-store');
export const withPrefs = coordinator('pn-prefs');
export const withClipboard = coordinator('pn-clipboard');

export const SESSION_KEY = 'unlocked';
export const QUEUE_KEY = 'queue';
export const FLUSH_ALARM = 'flush-queue';

export async function readQueue(): Promise<Queued[]> {
  return ((await browser.storage.local.get(QUEUE_KEY))[QUEUE_KEY] as Queued[] | undefined) ?? [];
}

export function belongs(row: Queued, connection: Connection): boolean {
  return (row.account === undefined && row.tokenId === undefined)
    || (row.account === connection.account && row.tokenId === connection.tokenId);
}

export function bindQueue(rows: Queued[], owner: Connection | null): Queued[] {
  return rows.map((r) => r.account === undefined && r.tokenId === undefined
    ? { ...r, account: owner?.account ?? '', tokenId: owner?.tokenId ?? '' } : r);
}

export async function schedule(items: Queued[]): Promise<void> {
  if (items.length) await browser.alarms.create(FLUSH_ALARM, { periodInMinutes: 1 });
  else await browser.alarms.clear(FLUSH_ALARM);
}

export const groups = (items: Queued[]) => new Set(items.map((i) => i.group)).size;

// A badge write can finish after another context paired or changed the queue.
// Let storage proceed while the browser paints, then correct an outdated count.
export async function refreshQueueBadge(readConnection: () => Promise<Connection | null>, initial?: number): Promise<void> {
  const count = () => withAccountStore(async () => {
    const active = await readConnection();
    return active ? groups((await readQueue()).filter((r) => belongs(r, active))) : 0;
  });
  try {
    let next = initial ?? await count();
    for (;;) {
      await showQueueCount(next);
      const current = await count();
      if (current === next) return;
      next = current;
    }
  } catch {
    // A badge failure cannot undo a saved connection or clip.
  }
}
