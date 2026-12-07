/**
 * The towns a persona lives in: every US town of 5,000 people or more, with
 * the real ZIP codes of that town (persona/usTowns.ts, from GeoNames). The
 * list is its own chunk, loaded when a persona form opens, so the identity
 * form that shares the forms chunk never downloads it. Until it is there a
 * place roll uses the built-in cities (persona/usData.ts).
 * Spec: docs/contrib/personas.md (sections 5.2, 5.4)
 */

export interface Town {
  city: string;
  /** Two-letter state, or DC. */
  state: string;
  /** The town's ZIP codes as inclusive ranges, in order. */
  ranges: readonly (readonly [number, number])[];
}

/** One town per line, "Name|ST|97201-97213 97215". A line it cannot read is skipped. */
export function parseTowns(data: string): Town[] {
  const towns: Town[] = [];
  for (const line of data.split('\n')) {
    const [city, state, zips] = line.split('|');
    if (!city || !state || !/^[A-Z]{2}$/.test(state) || !zips) continue;
    const ranges: [number, number][] = [];
    let ok = true;
    for (const part of zips.split(' ')) {
      const m = /^(\d{5})(?:-(\d{5}))?$/.exec(part);
      if (!m) { ok = false; break; }
      const lo = Number(m[1]);
      const hi = m[2] ? Number(m[2]) : lo;
      if (hi < lo) { ok = false; break; }
      ranges.push([lo, hi]);
    }
    if (ok && ranges.length) towns.push({ city, state, ranges });
  }
  return towns;
}

import { prefetchChunk } from '../chunkLoad';

let loading: Promise<readonly Town[] | null> | null = null;
let loaded: readonly Town[] | null = null;

/** Loads the town list once; null when its chunk cannot load (offline before
 *  it was ever fetched), and the next call tries again. It loads through the
 *  app's prefetch guard: a failed chunk here is not a broken app (no reload,
 *  no offline notice), because a place roll has the built-in cities. */
export function loadTowns(): Promise<readonly Town[] | null> {
  loading ??= new Promise((resolve) => {
    prefetchChunk(() => import('./usTowns').then(
      (m) => { loaded = parseTowns(m.US_TOWNS_DATA); resolve(loaded); },
      (err: unknown) => { loading = null; resolve(null); throw err; },
    ));
  });
  return loading;
}

/** The town list if it has loaded, else null. */
export function loadedTowns(): readonly Town[] | null {
  return loaded;
}
