/**
 * W3C WebAuthn Level 3 Related Origin Requests (`/.well-known/webauthn`)
 * fetcher and in-memory cache. An opaque redirect has no verifiable target
 * and must fall back to the browser.
 */
import { readCapped } from './publicFetch';
import { parseWellKnownOrigins, publicDomain } from './wellKnownOrigins';

// 4.5 s fits inside the browser's 5 s transient activation window on fallback.
const WELL_KNOWN_TIMEOUT_MS = 4_500;
const WELL_KNOWN_MAX_BYTES = 65_536;
const WELL_KNOWN_HIT_TTL_MS = 5 * 60_000;
const WELL_KNOWN_MISS_TTL_MS = 30_000;
const WELL_KNOWN_MAX_CACHE = 64;
const WELL_KNOWN_MAX_REDIRECTS = 5;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const wellKnownCache = new Map<string, { origins: Set<string>; until: number }>();

/** Clear the in-memory `/.well-known/webauthn` cache (for tests). */
export function clearWellKnownCache(): void {
  wellKnownCache.clear();
}

/** Collect cached RP IDs authorizing `origin` and drop cached misses for `names`/`domain`. */
export function collectAndClearWellKnownForOrigin(origin: string, names: Set<string>, domain: string | null): void {
  for (const [rpId, entry] of wellKnownCache) {
    if (entry.origins.has(origin)) names.add(rpId);
    if (entry.origins.size === 0 && (names.has(rpId) || (domain && (rpId === domain || rpId.endsWith(`.${domain}`))))) {
      wellKnownCache.delete(rpId);
    }
  }
}

/** Cached origins authorized by `rpId` (for scoping hold clears without touching unrelated sites). */
export function cachedWellKnownOrigins(rpId: string): readonly string[] {
  const entry = wellKnownCache.get(rpId);
  return entry ? [...entry.origins] : [];
}

function isSafeWellKnownUrl(url: URL): boolean {
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  return !!publicDomain(url.hostname);
}

/**
 * Fetch `https://<rpId>/.well-known/webauthn` without credentials or referrer,
 * following up to 5 HTTPS-only redirects (each checked against `isPrivateHost`).
 * Throws on network, timeout, 408, 429, or 5xx errors so callers skip caching.
 */
export async function defaultFetchWellKnown(
  rpId: string,
  fetchImpl: typeof fetch = fetch,
  externalSignal?: AbortSignal,
): Promise<{ json: unknown; cacheable: boolean } | null> {
  const timeoutSignal = AbortSignal.timeout(WELL_KNOWN_TIMEOUT_MS);
  const signal = externalSignal && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([timeoutSignal, externalSignal])
    : timeoutSignal;
  if (!/^[a-z0-9.-]+$/.test(rpId)) return null;
  let cacheable = true;
  let current = new URL(`https://${rpId}/.well-known/webauthn`);
  if (!isSafeWellKnownUrl(current)) return null;
  for (let hops = 0; hops <= WELL_KNOWN_MAX_REDIRECTS; hops++) {
    const res = await fetchImpl(current.href, {
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'manual',
      signal,
    });
    // Let the browser enforce explicit freshness and revalidation directives.
    if (res.headers.has('cache-control') || res.headers.has('expires')) cacheable = false;
    if (REDIRECT_STATUSES.has(res.status)) {
      await res.body?.cancel();
      const loc = res.headers.get('location');
      if (!loc || hops === WELL_KNOWN_MAX_REDIRECTS) return null;
      let next: URL;
      try {
        next = new URL(loc, current);
      } catch {
        return null;
      }
      if (!isSafeWellKnownUrl(next)) return null;
      current = next;
      continue;
    }
    const mime = res.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    if (res.status !== 200 || mime !== 'application/json') {
      await res.body?.cancel();
      if (res.status >= 500 || res.status === 429 || res.status === 408 || res.type === 'opaqueredirect') {
        throw new Error('well-known unavailable');
      }
      return { json: null, cacheable };
    }
    const text = await readCapped(res, WELL_KNOWN_MAX_BYTES, 'reject');
    if (text === null) return { json: null, cacheable };
    try {
      return { json: JSON.parse(text) as unknown, cacheable };
    } catch {
      return { json: null, cacheable };
    }
  }
  return null;
}

export interface RelatedOriginsResult {
  origins: Set<string>;
  /** True when the well-known request failed transiently (timeout, network, 408/429/5xx, opaque redirect). */
  transientError: boolean;
}

/**
 * Fetch and parse W3C WebAuthn Level 3 Related Origin Requests for `rpId`,
 * distinguishing transient fetch/network errors from authoritative misses.
 */
export async function fetchRelatedOriginsDetail(
  rpId: string,
  fetchJson?: (rpId: string) => Promise<unknown>,
  now = Date.now(),
  signal?: AbortSignal,
): Promise<RelatedOriginsResult> {
  const empty = new Set<string>();
  if (!rpId || rpId !== rpId.toLowerCase() || !publicDomain(rpId)) return { origins: empty, transientError: false };
  if (!fetchJson) {
    const cached = wellKnownCache.get(rpId);
    if (cached && cached.until > now) return { origins: cached.origins, transientError: false };
  }
  let raw: unknown;
  let cacheable = false;
  try {
    if (fetchJson) raw = await fetchJson(rpId);
    else {
      const response = await defaultFetchWellKnown(rpId, fetch, signal);
      raw = response?.json;
      cacheable = response?.cacheable ?? false;
    }
  } catch {
    return { origins: empty, transientError: true };
  }
  const origins = parseWellKnownOrigins(raw);
  if (cacheable) {
    if (wellKnownCache.size >= WELL_KNOWN_MAX_CACHE) {
      const oldest = wellKnownCache.keys().next().value;
      if (oldest !== undefined) wellKnownCache.delete(oldest);
    }
    wellKnownCache.set(rpId, { origins, until: now + (origins.size ? WELL_KNOWN_HIT_TTL_MS : WELL_KNOWN_MISS_TTL_MS) });
  }
  return { origins, transientError: false };
}

/**
 * Fetch and parse W3C WebAuthn Level 3 Related Origin Requests for `rpId`.
 * Transient network/timeout/408/429/5xx errors are not cached as 30 s misses
 * so an immediate user retry can succeed.
 */
export async function fetchRelatedOrigins(
  rpId: string,
  fetchJson?: (rpId: string) => Promise<unknown>,
  now = Date.now(),
): Promise<Set<string>> {
  return (await fetchRelatedOriginsDetail(rpId, fetchJson, now)).origins;
}
