/**
 * The mass delete guard. The count spans a day and takes only unsealed
 * deletes (tombstoneSeal.ts). See scenarios-mass-delete.test.ts.
 */
import { createListeners } from './listeners';

const MASS_DELETE_LIMIT = 10;
const MASS_DELETE_WINDOW_MS = 24 * 60 * 60 * 1000;

const HOLD_KEY = 'privacynotes.tombstoneHold';
const LOG_KEY = 'privacynotes.tombstoneLog';
const REFUSED_KEY = 'privacynotes.tombstoneRefused';

export function countRestoredDeletes(pubkey: string): void {
  log.write({ pubkey, deletes: [{ at: Date.now(), n: MASS_DELETE_LIMIT }] });
}

type Hold = { pubkey: string; ids: string[] };
type Refused = { pubkey: string; count: number };
type DeleteLog = { pubkey: string; deletes: Array<{ at: number; n: number }> };

const { subscribe, notify } = createListeners();

// The snapshot must stay stable for React, including when storage is full.
// Compare with the last persisted value so a failed write beats its stale
// predecessor but a change in another tab still takes effect.
function slot<T>(key: string, parse: (value: Partial<T>) => T | null) {
  let raw: string | null = null;
  let current: T | null = null;
  function read() {
    try {
      const next = localStorage.getItem(key);
      if (next !== raw) {
        raw = next;
        current = null;
        if (next) current = parse(JSON.parse(next) ?? {});
      }
    } catch { /* keep the in-memory answer when storage is unavailable */ }
    return current;
  }
  function write(value: T | null) {
    read();
    current = value;
    try {
      const next = value && JSON.stringify(value);
      if (next) localStorage.setItem(key, next);
      else localStorage.removeItem(key);
      raw = next;
    } catch { /* read() keeps this answer */ }
  }
  return { key, read, write, reset: () => { current = null; raw = null; } };
}

const hold = slot<Hold>(HOLD_KEY, (h) => {
  if (typeof h.pubkey !== 'string' || !Array.isArray(h.ids)) return null;
  const ids = h.ids.filter((id): id is string => typeof id === 'string');
  return ids.length ? { pubkey: h.pubkey, ids } : null;
});
const log = slot<DeleteLog>(LOG_KEY, (l) => typeof l.pubkey === 'string' && Array.isArray(l.deletes)
  ? { pubkey: l.pubkey, deletes: l.deletes } : null);
const refused = slot<Refused>(REFUSED_KEY, (r) => typeof r.pubkey === 'string' && typeof r.count === 'number' && r.count > 0
  ? { pubkey: r.pubkey, count: r.count } : null);

// The pull can set a hold inside a transaction. A render must run outside it.
const publish = () => setTimeout(notify, 0);
const slots = [hold, log, refused];

export function forgetMassDeleteState(): void {
  for (const item of slots) item.reset();
  publish();
}

if (typeof window !== 'undefined') window.addEventListener?.('storage', (event) => {
  if (event.key === null) forgetMassDeleteState();
  else if (slots.some((item) => item.key === event.key)) publish();
});

export function holdTombstones(pubkey: string, removable: string[]): string[] {
  if (!removable.length) return [];
  const held = heldTombstones(pubkey);
  const now = Date.now();
  const before = log.read();
  const recent = (before?.pubkey === pubkey ? before.deletes : [])
    .filter((d) => d && Number.isFinite(d.at) && d.n > 0 && Number.isFinite(d.n) && now - d.at < MASS_DELETE_WINDOW_MS)
    .map((d) => ({ at: Math.min(now, d.at), n: d.n }));
  const counted = recent.reduce((sum, d) => sum + d.n, 0);
  if (!held.length && counted + removable.length <= MASS_DELETE_LIMIT) {
    log.write({ pubkey, deletes: [...recent, { at: now, n: removable.length }] });
    return [];
  }
  hold.write({ pubkey, ids: [...new Set([...held, ...removable])] });
  publish();
  return removable;
}

export function heldTombstones(pubkey: string): string[] {
  const h = hold.read();
  return h?.pubkey === pubkey ? h.ids : [];
}

export function releaseTombstoneHold(): void {
  hold.write(null);
  publish();
}

/** A forced sign-out keeps these notes like unsynced edits. */
export function storedHoldIds(): string[] {
  return hold.read()?.ids ?? [];
}

export function clearMassDeleteState(): void {
  for (const item of slots) item.write(null);
  publish();
}

export const getTombstoneHold = hold.read;
export const subscribeTombstoneHold = subscribe;
export const getRefusedDelete = refused.read;

export function noteRefusedDelete(pubkey: string, n: number): void {
  const before = refused.read();
  const count = (before?.pubkey === pubkey ? before.count : 0) + n;
  refused.write({ pubkey, count });
  publish();
}

export function dismissRefusedDelete(): void {
  refused.write(null);
  publish();
}
