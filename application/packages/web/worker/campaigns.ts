import { APEX_HOST, APEX_ORIGIN, DEMO_HOST, LOCALE_SLUGS, withEmptyFragment, type Env } from './shared';

/**
 * The attribution allowlist, fetched from the admin panel's list and cached
 * for the endpoint's max-age. `link-pubkey` is the one gate, the only place
 * the word is written. Every failure resolves to nothing: attribution lost, never wrong.
 */
const SOURCES_URL = 'https://sync.privacynotes.app/functions/v1/campaign-sources';

interface SourceRow {
  slug: string;
  hosts: string[];
  subdomains: boolean;
}

let sourcesCache: { at: number; rows: SourceRow[] } | null = null;
let sourcesFailedAt = 0;
const SOURCES_TTL_MS = 60 * 60 * 1000;
const SOURCES_FAIL_TTL_MS = 60 * 1000;
/**
 * How long a page waits for the list. The function usually answers in under
 * 2 s but has taken 24 s, and a page with a referrer on a fresh isolate waits
 * on this read. A read cut short resolves nothing, like a failed one.
 */
const SOURCES_TIMEOUT_MS = 3000;

export async function loadSources(): Promise<SourceRow[]> {
  const now = Date.now();
  if (sourcesCache && now - sourcesCache.at < SOURCES_TTL_MS) return sourcesCache.rows;
  if (sourcesFailedAt > 0 && now - sourcesFailedAt < SOURCES_FAIL_TTL_MS) return sourcesCache?.rows ?? [];
  try {
    const res = await fetch(SOURCES_URL, {
      cf: { cacheTtl: 3600, cacheEverything: true },
      signal: AbortSignal.timeout(SOURCES_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as { sources?: SourceRow[] };
    // The slug goes into page HTML (injectSource). The database CHECK keeps it
    // to this shape, and a row in any other shape is a tampered answer.
    const rows = (Array.isArray(body.sources) ? body.sources : []).filter(
      (r) => typeof r?.slug === 'string' && /^[a-z0-9-]{1,32}$/.test(r.slug) && Array.isArray(r.hosts),
    );
    sourcesCache = { at: now, rows };
    sourcesFailedAt = 0;
    return rows;
  } catch (err) {
    sourcesFailedAt = now;
    console.error(`campaign-sources: ${err instanceof Error ? err.message : 'error'}`);
    // Serve a stale list rather than nothing: a placement that worked a
    // minute ago should keep working through a blip.
    return sourcesCache?.rows ?? [];
  }
}

/**
 * A request that one of our own pages made: a click between pages, or a
 * page's own pictures and fonts. No partner host is ours, so the list cannot
 * name it, and skipping the read keeps these requests off it.
 */
export function fromOwnSite(referer: string): boolean {
  try {
    const host = new URL(referer).hostname.toLowerCase();
    return host === APEX_HOST || host.endsWith(`.${APEX_HOST}`);
  } catch {
    return false;
  }
}

/**
 * Resolves a referring origin to a slug, or null. A base domain covers its
 * subdomains; `subdomains: false` turns that off for search engines, where
 * mail.google.com is an inbox click, not a search. Anything unlisted resolves
 * to nothing, with no `other` bucket: a raw origin can name an employer.
 */
export function resolveReferrer(referer: string, rows: SourceRow[]): string | null {
  if (!referer) return null;
  let host: string;
  try {
    host = new URL(referer).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host) return null;
  const bare = host.startsWith('www.') ? host.slice(4) : host;
  for (const row of rows) {
    for (const h of row.hosts) {
      const base = h.toLowerCase();
      if (bare === base) return row.slug;
      if (row.subdomains && host.endsWith(`.${base}`)) return row.slug;
    }
  }
  return null;
}

/**
 * Counted download tiles; unknown keys redirect home uncounted. Copies live
 * here because the Worker builds without DOM/React; A test
 * and a test pin them to downloadLinks.ts and hosts.ts.
 */
const DOWNLOAD_TARGETS: Record<string, string> = {
  mac: 'https://releases.privacynotes.app/latest/PrivacyNotes_universal.dmg',
  windows: 'https://releases.privacynotes.app/latest/PrivacyNotes_x64-setup.exe',
  // Legacy alias kept for printed links; defaults to the primary x86_64 AppImage.
  linux: 'https://releases.privacynotes.app/latest/PrivacyNotes_x86_64.AppImage',
  'linux-x86-appimage': 'https://releases.privacynotes.app/latest/PrivacyNotes_x86_64.AppImage',
  'linux-x86-deb': 'https://releases.privacynotes.app/latest/PrivacyNotes_amd64.deb',
  'linux-arm-appimage': 'https://releases.privacynotes.app/latest/PrivacyNotes_aarch64.AppImage',
  'linux-arm-deb': 'https://releases.privacynotes.app/latest/PrivacyNotes_arm64.deb',
  apk: 'https://releases.privacynotes.app/latest/PrivacyNotes.apk',
  zapstore: 'https://zapstore.dev/apps/app.privacynotes',
  obtainium:
    'https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/%7B%22id%22%3A%22app.privacynotes%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2FLifetimeLabsHQ%2FPrivacyNotes.app%22%2C%22author%22%3A%22LifetimeLabsDev%22%2C%22name%22%3A%22PrivacyNotes%22%7D',
  play: 'https://play.google.com/store/apps/details?id=app.privacynotes',
  // APP_STORE_URL in src/hosts.ts, copied because that module reads `window`
  // and this file is type-checked without it. A test holds
  // the two equal.
  appstore: 'https://apps.apple.com/app/id6785958812',
};

/** Shape only. Membership is decided against the fetched list. */
function normalizeSlug(raw: string | undefined, rows: SourceRow[]): string | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (!v || v.length > 32 || !/^[a-z0-9-]+$/.test(v)) return null;
  const known = (x: string) => rows.some((r) => r.slug === x);
  if (known(v)) return v;
  // A campaign folds into its placement: `reddit-spring26` credits `reddit`.
  // The suffix stays in the aggregate click layer and never reaches an account.
  const base = v.split('-')[0]!;
  return known(base) ? base : null;
}

/**
 * The visitor's marketing locale slug, so a partner click lands on the page
 * the homepage would show. Never the bare apex: that smart entry drops a
 * signed-in reader into the app instead of the pitch.
 */
function localeSlugFor(request: Request): string {
  const header = request.headers.get('Accept-Language') ?? '';
  const first = header.split(',')[0]?.trim().toLowerCase() ?? '';
  if (!first) return '/en';
  if (first === 'pt-br') return '/br';
  if (first === 'pt' || first.startsWith('pt-')) return '/pt';
  if (first.startsWith('zh-hant') || first === 'zh-tw' || first === 'zh-hk' || first === 'zh-mo') return '/tw';
  if (first === 'zh' || first.startsWith('zh-')) return '/cn';
  if (LOCALE_SLUGS.has(`/${first}`)) return `/${first}`;
  const two = first.split('-')[0] ?? '';
  return LOCALE_SLUGS.has(`/${two}`) ? `/${two}` : '/en';
}

/**
 * Count one aggregate data point and 302, or return null when the path is
 * not ours. Never throws into the request path: a counting failure must
 * not cost a visitor their click.
 */
export async function handleCampaignRoute(
  url: URL,
  request: Request,
  env: Env,
): Promise<Response | null> {
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  const kind = parts[0];
  if (kind !== 'go' && kind !== 'dl') return null;

  const country = (request as { cf?: { country?: string } }).cf?.country ?? 'XX';
  // Cloudflare's own verified-bot flag where the plan exposes it. Bot traffic
  // on directory links is heavy and constant, so the click number is
  // directional only and a partner is never paid on our count.
  const bot = (request as { cf?: { botManagement?: { verifiedBot?: boolean } } }).cf
    ?.botManagement?.verifiedBot
    ? 1
    : 0;

  let target: string;
  let blobs: string[];

  // A path under /go or /dl always redirects, even when nothing resolves:
  // these links are printed where a typo cannot be fixed. An unresolved link
  // is not counted and carries no ref. The destination is always our own
  // origin, so this is not an open redirect.
  const home =
    url.hostname === DEMO_HOST
      ? `https://${DEMO_HOST}`
      : `${APEX_ORIGIN}${localeSlugFor(request)}`;

  if (kind === 'dl') {
    const platform = parts[1] ?? '';
    // Own keys only: `/dl/constructor` is no platform, and is not counted.
    const dest = Object.hasOwn(DOWNLOAD_TARGETS, platform) ? DOWNLOAD_TARGETS[platform] : undefined;
    if (!dest) return Response.redirect(home, 302);
    // A download target is a store or a release host, and a fragment the link
    // arrived with has nothing to do there.
    target = withEmptyFragment(dest);
    blobs = ['dl', platform, '', country];
  } else {
    const slug = normalizeSlug(parts[1], await loadSources());
    if (!slug) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: home,
          'X-Robots-Tag': 'noindex, nofollow',
          'Cache-Control': 'no-store',
        },
      });
    }
    const campaign = normalizeCampaign(parts[2]);
    // A /go link on the demo host lands on the demo, not the homepage: the
    // partner chose the sandbox as the destination and the redirect must not
    // second-guess that.
    target = `${home}?ref=${encodeURIComponent(slug)}`;
    blobs = ['go', slug, campaign, country];
  }

  try {
    env.CAMPAIGNS?.writeDataPoint({
      // One index only, and it is the dimension every query groups by.
      indexes: [blobs[1]!],
      blobs,
      doubles: [bot],
    });
  } catch {
    /* counting is best-effort; the redirect is not */
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: target,
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}

/** Campaign suffix for the aggregate layer only. Never reaches an account. */
function normalizeCampaign(raw: string | undefined): string {
  if (!raw) return '';
  const v = raw.trim().toLowerCase();
  return /^[a-z0-9-]{1,32}$/.test(v) ? v : '';
}

/**
 * Puts the resolved source into the page as a meta tag. A per-visitor value
 * in a cacheable page is cache poisoning (the next reader would be credited
 * to this one's partner), so such a response is marked no-store. Only a
 * resolved referrer injects, so most visits keep their cache.
 */
export function injectSource(response: Response, slug: string): Response {
  const ct = response.headers.get('content-type') ?? '';
  if (!ct.includes('text/html')) return response;
  const out = new HTMLRewriter()
    .on('head', {
      element(el) {
        el.append(`<meta name="pn-src" content="${slug}">`, { html: true });
      },
    })
    .transform(response);
  const headers = new Headers(out.headers);
  headers.set('Cache-Control', 'no-store');
  return new Response(out.body, { status: out.status, headers });
}
