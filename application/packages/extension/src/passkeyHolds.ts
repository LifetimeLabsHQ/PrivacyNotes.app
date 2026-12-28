/**
 * Session-scoped passkey hold and retry maps for `passkeyDoor.ts`.
 * Keeps anti-oracle rate limits, dismiss retry counters, and per-origin
 * hold clearing isolated from request routing.
 */
import { browser } from 'wxt/browser';
import { getDomain } from 'tldts';
import { normalizeNeverDomain } from './notifyDecision';
import { COOLDOWN_MS, type PasskeyKind, type PasskeyTraceReason, type WireCreateOptions, type WireGetOptions } from './passkeyWire';
import { cachedWellKnownOrigins, collectAndClearWellKnownForOrigin } from './passkeyWellKnown';

export const COOLDOWN_KEY = 'passkeyCooldown';
export const ABORTED_KEY = 'passkeyAborted';
export const ABORTED_CREATE_KEY = 'passkeyAbortedCreate';
export const NO_MATCH_KEY = 'passkeyNoMatch';
export const ROR_TRANSIENT_KEY = 'passkeyRorTransient';
const CONDITIONAL_ROR_KEY = 'passkeyConditionalRor';
export const SIGN_IN_KEY = 'passkeySignIn';
export const RETRY_KEY = 'passkeyRetry';
export const PASSIVE_CREATE_KEY = 'passkeyPassiveCreate';
export const MAX_DISMISS_RETRIES = 3;

const ALL_HOLD_KEYS = [COOLDOWN_KEY, ABORTED_KEY, ABORTED_CREATE_KEY, NO_MATCH_KEY, ROR_TRANSIENT_KEY, CONDITIONAL_ROR_KEY, SIGN_IN_KEY, PASSIVE_CREATE_KEY] as const;

export interface RetryEntry {
  until: number;
  count: number;
  fingerprint: string;
}

/** The names a hold is kept under: origin, any distinct top-level origin, and RP ID. */
export function siteNames(req: { origin: string; rpId: string; topOrigin?: string }): string[] {
  return req.topOrigin && req.topOrigin !== req.origin ? [req.origin, req.topOrigin, req.rpId] : [req.origin, req.rpId];
}

export async function readHeld(key: string, now: number): Promise<Record<string, number>> {
  const all = ((await browser.storage.session.get(key))[key] as Record<string, number> | undefined) ?? {};
  return Object.fromEntries(Object.entries(all).filter(([, until]) => until > now));
}

function holdNames(key: string, names: readonly string[]): readonly string[] {
  if (key !== NO_MATCH_KEY && key !== ROR_TRANSIENT_KEY && key !== CONDITIONAL_ROR_KEY) return names;
  // Even labels the site preferences reject (such as "_login") must share the hold.
  return names.map((name) => normalizeNeverDomain(name) ?? getDomain(name, { allowPrivateDomains: true, validateHostname: false }) ?? name);
}

async function isHeld(key: string, names: readonly string[], now: number): Promise<boolean> {
  const held = await readHeld(key, now);
  return holdNames(key, names).some((n) => held[n] !== undefined);
}

export async function hold(key: string, names: readonly string[], now: number): Promise<void> {
  const held = await readHeld(key, now);
  for (const n of holdNames(key, names)) held[n] = now + COOLDOWN_MS;
  await browser.storage.session.set({ [key]: held });
}

// Reserve before fetching so concurrent tabs share one attempt. A silent check
// must leave the site's interactive sign-in available.
export async function reserveConditionalRor(origin: string, now: number): Promise<boolean> {
  if (await isHeld(CONDITIONAL_ROR_KEY, [origin], now) || await isHeld(NO_MATCH_KEY, [origin], now)) return false;
  await hold(CONDITIONAL_ROR_KEY, [origin], now);
  return true;
}

/** One strike is free under `strikeKey`; a second within cooldown escalates to `escalateKey`. */
export async function strikeTo(strikeKey: string, escalateKey: string, names: readonly string[], now: number): Promise<void> {
  await hold((await isHeld(strikeKey, names, now)) ? escalateKey : strikeKey, names, now);
}

/** One strike is free (recorded under `key`); a second within cooldown escalates to `COOLDOWN_KEY`. */
export async function strike(key: string, names: readonly string[], now: number): Promise<void> {
  await strikeTo(key, COOLDOWN_KEY, names, now);
}

export function retryKeyOf(origin: string, rpId: string): string {
  return `${origin}\0${rpId}`;
}

/** Exact credential query so dismiss-retry only matches the same query (0 new bits leaked). */
export function requestFingerprint(kind: PasskeyKind, options: WireCreateOptions | WireGetOptions): string {
  if (kind === 'create') return 'create';
  return `get:${JSON.stringify((options as WireGetOptions).allowCredentials.map((c) => c.id).sort())}`;
}

export async function readRetries(now: number): Promise<Record<string, RetryEntry>> {
  const all = ((await browser.storage.session.get(RETRY_KEY))[RETRY_KEY] as Record<string, RetryEntry> | undefined) ?? {};
  return Object.fromEntries(Object.entries(all).filter(([, e]) => e && e.until > now));
}

export function pruneRetriesFor(all: Record<string, RetryEntry>, names: readonly string[]): boolean {
  let changed = false;
  for (const key of Object.keys(all)) {
    const [origin, rpId] = key.split('\0');
    if ((origin && names.includes(origin)) || (rpId && names.includes(rpId))) {
      delete all[key];
      changed = true;
    }
  }
  return changed;
}

export async function clearRetriesFor(names: readonly string[], now: number): Promise<void> {
  const all = await readRetries(now);
  if (pruneRetriesFor(all, names)) await browser.storage.session.set({ [RETRY_KEY]: all });
}

function matchesSiteScope(entry: string, exact: ReadonlySet<string>, rpId: string, domain: string | null): boolean {
  if (exact.has(entry) || entry === rpId || entry.endsWith(`.${rpId}`)) return true;
  if (domain && (entry === domain || entry.endsWith(`.${domain}`))) return true;
  if (entry.startsWith('https://') || entry.startsWith('http://')) {
    try {
      const host = new URL(entry).hostname.toLowerCase();
      if (host === rpId || host.endsWith(`.${rpId}`)) return true;
      if (domain && (host === domain || host.endsWith(`.${domain}`))) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function clearHoldsPatch(
  names: readonly string[],
  now: number,
  rpIdForNoMatch?: string,
  extraOrigins?: readonly string[],
): Promise<Record<string, unknown>> {
  const patch: Record<string, unknown> = {};
  const noMatchExact = rpIdForNoMatch
    ? new Set(holdNames(NO_MATCH_KEY, [...names, rpIdForNoMatch, ...cachedWellKnownOrigins(rpIdForNoMatch), ...(extraOrigins ?? [])]))
    : null;
  const noMatchDomain = rpIdForNoMatch ? getDomain(rpIdForNoMatch, { allowPrivateDomains: true }) : null;
  for (const key of ALL_HOLD_KEYS) {
    const held = await readHeld(key, now);
    let changed = false;
    if (rpIdForNoMatch && key === NO_MATCH_KEY && noMatchExact) {
      for (const entry of Object.keys(held)) {
        if (matchesSiteScope(entry, noMatchExact, rpIdForNoMatch, noMatchDomain)) {
          delete held[entry];
          changed = true;
        }
      }
    } else {
      for (const n of holdNames(key, names)) {
        if (n in held) {
          delete held[n];
          changed = true;
        }
      }
    }
    if (changed) patch[key] = held;
  }
  const retries = await readRetries(now);
  if (pruneRetriesFor(retries, names)) patch[RETRY_KEY] = retries;
  return patch;
}

export async function checkHolds(
  kind: PasskeyKind,
  origin: string,
  rpId: string,
  names: readonly string[],
  active: boolean,
  options: WireCreateOptions | WireGetOptions,
  now: number,
): Promise<PasskeyTraceReason | null> {
  if (await isHeld(COOLDOWN_KEY, names, now)) return 'held_cooldown';
  if (kind === 'create') {
    if (!active && (await isHeld(PASSIVE_CREATE_KEY, names, now))) return 'held_passive_create';
    return null;
  }
  if (await isHeld(NO_MATCH_KEY, names, now)) return 'held_no_match';
  if (await isHeld(ABORTED_KEY, names, now)) return 'held_aborted';
  if (await isHeld(SIGN_IN_KEY, names, now)) {
    const retries = await readRetries(now);
    const entry = retries[retryKeyOf(origin, rpId)];
    if (!entry || entry.fingerprint !== requestFingerprint(kind, options)) return 'held_sign_in';
  }
  return null;
}

export async function clearSiteHoldsInner(origin: string, now: number): Promise<void> {
  let u: URL;
  try { u = new URL(origin); } catch { return; }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === 'localhost')) return;
  const host = u.hostname.toLowerCase();
  const domain = getDomain(host, { allowPrivateDomains: true });
  const names = new Set<string>([u.origin, host]);
  if (domain) names.add(domain);
  collectAndClearWellKnownForOrigin(u.origin, names, domain);
  const patch: Record<string, Record<string, number>> = {};
  for (const key of ALL_HOLD_KEYS) {
    const held = await readHeld(key, now);
    const scoped = holdNames(key, [...names]);
    let changed = false;
    for (const name of Object.keys(held)) {
      if (scoped.includes(name) || (domain && (name === domain || name.endsWith(`.${domain}`)))) {
        delete held[name];
        changed = true;
      }
    }
    if (changed) patch[key] = held;
  }
  if (Object.keys(patch).length) await browser.storage.session.set(patch);
  const retries = await readRetries(now);
  let rChanged = false;
  for (const key of Object.keys(retries)) {
    const [rOrigin, rRpId] = key.split('\0');
    if (
      (rOrigin && names.has(rOrigin)) ||
      (rRpId && (names.has(rRpId) || (domain && rRpId.endsWith(`.${domain}`))))
    ) {
      delete retries[key];
      rChanged = true;
    }
  }
  if (rChanged) await browser.storage.session.set({ [RETRY_KEY]: retries });
}
