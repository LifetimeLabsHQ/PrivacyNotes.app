import { faviconLookupHost } from '../src/faviconHost';
import { faviconAllowed, readCapped } from '../clipFetchRoute';
import { APEX_HOST, type Env, type ExecutionContext } from './shared';

const CACHE_TTL = 90 * 24 * 60 * 60;

/** 24 hours - cache misses to avoid hammering upstream for unknown domains. */
const MISS_TTL = 24 * 60 * 60;

/**
 * Bump to invalidate every edge-cached favicon at once. Needed when the
 * cached response headers change (e.g. CORS) so stale entries are not served
 * to the native apps, which read the proxy cross-origin from tauri://localhost.
 */
const CACHE_VERSION = 'v5';

/**
 * The PrivacyTools.io listing badge, carrying our live star rating.
 * Proxied for the same reason favicons are: the homepage promises no
 * tracking on the very same screen, so it must not hand every visitor's
 * IP to a second host. Upstream recomputes the rating once a day.
 */
const BADGE_UPSTREAM = 'https://privacytools.io/badge/privacynotes/rating-light.svg';

/** 24 hours - the upstream refresh cadence, so a longer cache buys nothing. */
const BADGE_TTL = 24 * 60 * 60;
const BADGE_TIMEOUT_MS = 5_000;
const BADGE_MAX_BYTES = 64 * 1024;

/**
 * The only types this proxy serves, mapped to the name it serves them under.
 * Echoing upstream's header would put a stranger's choice on our origin, and
 * "contains image" admits image/svg+xml, a document that can carry script.
 * An unlisted type is a miss: the vault row falls back to its letter tile.
 */
const RASTER_TYPES: Record<string, string> = {
  'image/x-icon': 'image/x-icon',
  'image/vnd.microsoft.icon': 'image/x-icon',
  'image/png': 'image/png',
  'image/jpeg': 'image/jpeg',
  'image/gif': 'image/gif',
  'image/webp': 'image/webp',
};

/** The served type for an upstream content-type header, or null to refuse it. */
function rasterType(contentType: string): string | null {
  const type = contentType.split(';')[0]!.trim().toLowerCase();
  // Own keys only: `constructor` from upstream is no type of ours.
  return Object.hasOwn(RASTER_TYPES, type) ? RASTER_TYPES[type]! : null;
}

/** Upstream favicon sources. */
const SOURCES = {
  ddg: (d: string) => `https://icons.duckduckgo.com/ip3/${encodeURIComponent(d)}.ico`,
  google: (d: string) => `https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(d)}`,
} as const;

type SourceKey = keyof typeof SOURCES;

/** Simple string hash to deterministically assign a domain to a source. */
function hashDomain(domain: string): number {
  let h = 0;
  for (let i = 0; i < domain.length; i++) {
    h = ((h << 5) - h + domain.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/** Try one upstream source: the icon, 'miss' when the source answered that it
 *  has none, or 'error' when it could not answer (network, 429, 5xx). */
async function trySource(
  source: SourceKey,
  domain: string,
): Promise<{ body: Uint8Array<ArrayBuffer>; contentType: string } | 'miss' | 'error'> {
  try {
    const res = await fetch(SOURCES[source](domain), {
      headers: { 'User-Agent': 'PrivacyNotes-Favicon-Proxy/1.0' },
      signal: AbortSignal.timeout(5_000),
    });
    const contentType = rasterType(res.headers.get('content-type') || '');
    if (!res.ok || !contentType) {
      await res.body?.cancel();
      return res.status === 429 || res.status >= 500 ? 'error' : 'miss';
    }
    const body = await readCapped(res, 256 * 1024);
    // DDG returns 200 with a tiny 1x1 placeholder for unknown domains.
    if (body.byteLength < 100) return 'miss';
    return { body, contentType };
  } catch (err) {
    // The source and the error only: the domain is the one thing this proxy
    // keeps out of every record.
    console.error(`favicon: ${source} unreachable: ${err instanceof Error ? err.name : 'error'}`);
    return 'error';
  }
}

export async function handleFavicon(request: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  // A lookup only: any other method is refused before it can reach upstream.
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' } });
  }
  // Module imports can reach the proxy before MIME checks. faviconQueue uses
  // fetch (empty), and older clients can omit fetch metadata entirely.
  const dest = request.headers.get('Sec-Fetch-Dest');
  if (dest !== null && dest !== 'image' && dest !== 'empty') {
    return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  const domain = faviconLookupHost(url.searchParams.get('domain') ?? '');
  if (!domain) {
    return new Response('Bad domain', { status: 400 });
  }

  // Serve our own site icon directly from ASSETS so vault entries pointing at
  // privacynotes.app (or any subdomain) get the crisp PNG immediately without
  // waiting on DuckDuckGo or Google to re-crawl us.
  if (domain === APEX_HOST || domain.endsWith(`.${APEX_HOST}`)) {
    const own = await env.ASSETS.fetch(new Request(`${url.origin}/icon-192.png`));
    const ownType = rasterType(own.headers.get('content-type') || '');
    if (own.ok && ownType) {
      return new Response(request.method === 'HEAD' ? null : own.body, {
        status: 200,
        headers: {
          'Content-Type': ownType,
          'Cache-Control': 'private, no-store',
          'Access-Control-Allow-Origin': '*',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'",
        },
      });
    }
  }

  // Check edge cache first.
  const cache = caches.default;
  // Always a GET key: the edge cache stores and matches GET only, and a HEAD
  // shares the GET's answer.
  const cacheKey = new Request(`${url.origin}/favicon?domain=${domain}&_cv=${CACHE_VERSION}`);
  const cached = await cache.match(cacheKey);
  if (cached) return keptByEdgeOnly(cached);

  // A miss asks DuckDuckGo or Google, so it is counted per address; a refusal
  // is never cached and the app shows its letter tile.
  if (!(await faviconAllowed(request, env))) {
    return new Response(null, { status: 429, headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
  }

  // Hash-based source assignment with fallback.
  const primary: SourceKey = hashDomain(domain) % 2 === 0 ? 'ddg' : 'google';
  const secondary: SourceKey = primary === 'ddg' ? 'google' : 'ddg';

  const first = await trySource(primary, domain);
  const result = typeof first === 'object' ? first : await trySource(secondary, domain);

  if (typeof result !== 'object') {
    // Neither source had an icon. Only a "no icon" from both is cached for the
    // day; a source that could not answer (a brief throttle, an outage) is
    // asked again soon, or every domain looked up then would stay blank for a
    // day.
    const answered = first === 'miss' && result === 'miss';
    const miss = new Response(null, { status: 404 });
    miss.headers.set('Cache-Control', `public, max-age=${MISS_TTL}`);
    miss.headers.set('Access-Control-Allow-Origin', '*');
    if (answered) ctx.waitUntil(cache.put(cacheKey, miss.clone()));
    return keptByEdgeOnly(miss);
  }

  // Build a cacheable response.
  const response = new Response(result.body, {
    status: 200,
    headers: {
      'Content-Type': result.contentType,
      'Cache-Control': `public, max-age=${CACHE_TTL}`,
      // Public icons, no credentials - allow any origin so the native apps
      // (tauri://localhost / http://tauri.localhost) can read the response.
      'Access-Control-Allow-Origin': '*',
      // The bytes came from a stranger's host, so the response says what it
      // is and refuses to be anything else. Same pair handleBadge sets on its
      // own SVG: nosniff stops a browser guessing a document out of a raster
      // type, and the policy leaves nothing for one to do if it did.
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  });

  ctx.waitUntil(cache.put(cacheKey, response.clone()));

  return keptByEdgeOnly(response);
}

/**
 * The copy of a /favicon answer the browser gets: the edge copy keeps its
 * `public, max-age`, the browser keeps nothing, or its HTTP cache would hold
 * the domains in the notes past sign-out, which clears only the app's icon store.
 * Spec: docs/public/THREAT_MODEL.md (sign-out clears the favicon cache)
 */
function keptByEdgeOnly(response: Response): Response {
  const forBrowser = new Response(response.body, response);
  forBrowser.headers.set('Cache-Control', 'private, no-store');
  return forBrowser;
}

/**
 * Serves the PrivacyTools.io rating badge from our own origin, with its own
 * CSP: an SVG opened directly is a document that can run script in our
 * origin, and default-src 'none' removes that if the upstream file changes
 * hands. Upstream unreachable: an opaque 502, and the homepage shows the alt text.
 */
const badgeUnavailable = (request: Request): Response =>
  new Response(request.method === 'HEAD' ? null : 'Badge unavailable', {
    status: 502,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });

export async function handleBadge(request: Request, url: URL, ctx: ExecutionContext): Promise<Response> {
  // A lookup only: any other method is refused before it reaches the cache or upstream.
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' } });
  }

  const cache = caches.default;
  // Fixed GET key with no caller headers: the edge cache stores GET only, and HEAD shares it.
  const cacheKey = new Request(`${url.origin}/badge/privacytools.svg?_cv=${CACHE_VERSION}`);
  const cached = await cache.match(cacheKey);
  if (cached) return request.method === 'HEAD' ? new Response(null, cached) : cached;

  let svg: string;
  try {
    const upstream = await fetch(BADGE_UPSTREAM, {
      headers: { 'User-Agent': 'PrivacyNotes-Badge-Proxy/1.0' },
      signal: AbortSignal.timeout(BADGE_TIMEOUT_MS),
    });
    const contentType = upstream.headers.get('content-type') || '';
    if (!upstream.ok || !contentType.includes('image/svg')) {
      await upstream.body?.cancel();
      console.error(`badge: upstream answered ${upstream.status} ${contentType}`);
      return badgeUnavailable(request);
    }
    svg = new TextDecoder().decode(await readCapped(upstream, BADGE_MAX_BYTES));
  } catch (err) {
    console.error(`badge: upstream unreachable: ${err instanceof Error ? err.name : 'error'}`);
    return badgeUnavailable(request);
  }

  const response = new Response(svg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': `public, max-age=${BADGE_TTL}`,
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
      'X-Content-Type-Options': 'nosniff',
    },
  });

  ctx.waitUntil(cache.put(cacheKey, response.clone()));

  return request.method === 'HEAD' ? new Response(null, response) : response;
}
