/**
 * Cloudflare Worker: serves the SPA assets and two edge-cached image proxies,
 * /favicon and /badge/privacytools.svg. Through the favicon proxy the browser
 * never sends the user's domain list to a third party.
 */

import { liveVotes, parseShipped, rankThemes } from './themeVotes';
import { handleClipFetch } from './clipFetchRoute';
import { fromOwnSite, handleCampaignRoute, injectSource, loadSources, resolveReferrer } from './worker/campaigns';
import { helpPath, LOCALIZED_PAGES, LOCALE_TO_SLUG } from './src/localeRoutes';
import { handleBadge, handleFavicon } from './worker/imageProxies';
import { APEX_HOST, APEX_ORIGIN, DEMO_HOST, LOCALE_SLUGS, withEmptyFragment, type Env, type ExecutionContext, type ExportedHandler } from './worker/shared';

// The web clipper's counters live in a Durable Object, which the runtime
// finds by its export from the main module.
export { ClipLimits } from './clipFetchRoute';

const APP_HOST = 'use.privacynotes.app';
const PAY_HOST = 'pay.privacynotes.app';
const PAY_ORIGIN = 'https://pay.privacynotes.app';

/**
 * The CSP browsers enforce for HTML, sent as a header so Cloudflare can adjust
 * it for managed challenges. withSecurityHeaders() overwrites public/_headers:
 * keep the two in sync, or a host listed only there is silently blocked.
 * style-src keeps 'unsafe-inline': the app and landing page use inline styles.
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  // data: and blob: read bytes already on the device (a picture inside a
  // paste) and can send nothing out.
  "connect-src 'self' data: blob: https://sync.privacynotes.app https://files.privacynotes.app https://collab.privacynotes.app wss://collab.privacynotes.app https://releases.privacynotes.app https://maps.privacynotes.app https://plugins.privacynotes.app https://api.pwnedpasswords.com https://challenges.cloudflare.com",
  "img-src 'self' data: blob: https://sync.privacynotes.app",
  "frame-src https://challenges.cloudflare.com",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * Paddle loads only on /checkout of pay.privacynotes.app, an origin no version of the app ran
 * on, so it holds no phrase, wrap or session. No other page, /burn included, allows a payment CDN.
 */
const CSP_CHECKOUT = [
  "default-src 'none'",
  "script-src 'self' https://cdn.paddle.com https://sandbox-cdn.paddle.com https://public.profitwell.com",
  "style-src 'self' 'unsafe-inline' https://cdn.paddle.com https://sandbox-cdn.paddle.com",
  "connect-src 'self' https://*.paddle.com https://*.profitwell.com",
  "img-src 'self' data: https://*.paddle.com",
  "frame-src https://*.paddle.com",
  "font-src 'self' data:",
  "manifest-src 'self'",
  "base-uri 'none'",
  // The overlay's own forms live in Paddle's frame.
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** The checkout host asks for no camera, microphone or place; payment only for Paddle's frame. */
const PERMISSIONS_CHECKOUT = 'camera=(), microphone=(), geolocation=(), payment=(self "https://buy.paddle.com")';

/** The one path that may load Paddle. */
const CHECKOUT_PATH = '/checkout';

/**
 * Paddle approved the crypto route only with no Paddle flow involved, so this
 * page loads no third-party script. BlockBee's hosted page is a top-level
 * navigation, which a policy does not govern, so it needs no entry.
 */
const CSP_CRYPTO_CHECKOUT = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' https://sync.privacynotes.app",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** The one path that opens a crypto checkout. */
const CRYPTO_CHECKOUT_PATH = '/crypto-checkout';

/**
 * A copy of CRYPTO_CHECKOUT_RELEASED in src/cryptoRelease.ts, which this
 * separate bundle cannot read.
 * While false the path is a 404 and robots.txt does
 * not name it.
 */
const CRYPTO_CHECKOUT_RELEASED = true;

/** Security headers applied to every HTML response. */
const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': CSP,
  // HSTS is managed at the Cloudflare edge (SSL/TLS > Edge Certificates >
  // HSTS), so it applies to every response, including non-HTML and redirects.
  // Setting it here as well would emit a duplicate Strict-Transport-Security.
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(), payment=()',
};

const HELP_BY_LEGACY_PREFIX = new Map([
  ['', helpPath('en')],
  ...Object.entries(LOCALE_TO_SLUG).map(([locale, slug]): [string, string] => [slug, helpPath(locale)]),
]);
const LEGACY_FAQ = /^(\/[a-z]{2})?\/faq(\/.*)?$/;

// Every path the client-side app answers for; keep in sync with the route
// branches of src/main.tsx (the Worker cannot import app code). The assets
// layer uses "404-page", so the SPA fallback is applied here per route and
// any other path without a pre-rendered asset is a real 404, never a soft
// 404 duplicate. Locale slugs are marketing pages on the apex.
const APP_ROUTES = new Set(['/', '/burn', '/checkout', ...(CRYPTO_CHECKOUT_RELEASED ? [CRYPTO_CHECKOUT_PATH] : []), '/note']);
// Flat SEO landing pages (landing-pages.ts). Mirrors src/landingData/pages
// by hand like LOCALE_SLUGS above: add a slug here when a new feature page
// dataset ships, so the app host 301s it to the apex instead of serving a
// duplicate. /vs/ and /for/ pages are covered by prefix below.
const LANDING_SLUGS = new Set(['/markdown-editor']);
// Locale slugs are not served the SPA shell: each is a pre-rendered file
// (dist/de/index.html and friends, from marketing-shell.ts) with its own
// translated head, canonical and hreflang. LOCALE_SLUGS is the app host's 301 list.

// A help entry's id is its public URL. When an id is renamed, the old one
// stays here so indexed links, the .md twin and every locale slug land on the
// new page in one hop. Only ids listed here redirect.
const HELP_RENAMED: Record<string, string> = {
  'why-no-2fa': 'enable-2fa',
  'quick-switcher': 'ninja',
  'vibe-coded': 'how-we-build',
};
const HELP_ENTRY = /^(\/(?:[a-z]{2}\/)?help\/)([a-z0-9-]+)(\.md)?\/?$/;

// The policy pages live on the company site. A 301 here is unambiguous to
// crawlers, where main.tsx's JS redirect is not; those branches stay for the
// desktop build, which never goes through this Worker.
const OFFSITE: Record<string, string> = {
  '/privacy': 'https://lifetimelabs.dev/privacy/',
  '/terms': 'https://lifetimelabs.dev/terms/',
};

// robots.txt per hostname: the apex advertises the sitemap and keeps
// crawlers off /burn (a crawler following a shared link would destroy the
// note) and /checkout; every other host (demo, app, previews) is blocked
// entirely, a belt to their noindex meta.
const ROBOTS_APEX = `User-agent: *
Disallow: /burn
Disallow: /checkout
${CRYPTO_CHECKOUT_RELEASED ? `Disallow: ${CRYPTO_CHECKOUT_PATH}\n` : ''}
Sitemap: https://privacynotes.app/sitemap.xml
`;

const ROBOTS_BLOCKED = `User-agent: *
Disallow: /
`;

const NO_REFERRER_PATHS = new Set([CRYPTO_CHECKOUT_PATH, '/auth/connect', '/auth/desktop', '/auth/callback']);

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      const response = await route(request, env, ctx);
      const path = new URL(request.url).pathname.replace(/\/+$/, '');
      const noReferrer = NO_REFERRER_PATHS.has(path);
      if (path !== CHECKOUT_PATH && !noReferrer) return response;
      // Redirects (trailing-slash 301s, pay-host redirects) carry the query too.
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store');
      if (noReferrer) headers.set('Referrer-Policy', 'no-referrer');
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    } catch (err) {
      // The path and the error only. The query string stays out: the favicon
      // proxy carries a domain there.
      const path = new URL(request.url).pathname;
      console.error(`unhandled on ${path}: ${err instanceof Error ? `${err.name}: ${err.message}` : 'error'}`);
      throw err;
    }
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);

  // Only the country estimate leaves the edge. Checkout uses the provider's own billing country.
  if (url.pathname === '/pro-region' && [APEX_HOST, APP_HOST, PAY_HOST].includes(url.hostname)) {
    const country = (request as Request & { cf?: { country?: string } }).cf?.country ?? '';
    return new Response(/^[A-Z]{2}$/.test(country) ? country : '', {
      headers: { 'Cache-Control': 'private, no-store', 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/plain' },
    });
  }

  // ── The checkout host answers its one page and nothing else ──
  if (url.hostname === PAY_HOST) return routePayHost(request, url, env);

  // ── /checkout lives on the checkout host (301, query kept) ──
  // Shipped desktop builds and links Paddle already emailed (`?_ptxn=`) name
  // the apex. The empty fragment drops the request's own, so a token never
  // reaches the page that loads Paddle. The demo host keeps its own copy,
  // which can load no payment script.
  if (url.pathname === CHECKOUT_PATH && (url.hostname === APEX_HOST || url.hostname === APP_HOST)) {
    return Response.redirect(withEmptyFragment(`${PAY_ORIGIN}${CHECKOUT_PATH}${url.search}`), 301);
  }

  // ── /favicon?domain=X ────────────────────────────────────────
  if (url.hostname === DEMO_HOST && /^\/favicon[/]*$/.test(url.pathname)) return new Response(null, { status: 404 });
  if (url.pathname === '/favicon') {
    return handleFavicon(request, url, env, ctx);
  }

  // ── /clip-fetch (the web clipper's download) ─────────────────
  if (url.pathname === '/clip-fetch') {
    return handleClipFetch(request, url, env);
  }

  // ── /badge/privacytools.svg ──────────────────────────────────
  if (url.pathname === '/badge/privacytools.svg') {
    return handleBadge(request, url, ctx);
  }

  // ── robots.txt (per-hostname: apex vs everything else) ──────
  if (url.pathname === '/robots.txt') {
    const body = url.hostname === APEX_HOST ? ROBOTS_APEX : ROBOTS_BLOCKED;
    return new Response(body, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'max-age=3600' },
    });
  }

  // ── App host: marketing pages have one home, the apex (301) ──
  // use.privacynotes.app serves only app routes, so search signals are never
  // split across hosts. /help/icons/ is exempt: the Import modal shows those
  // icons in-app, and the document CSP has no apex img-src entry.
  // /crypto-checkout goes too, with an empty fragment like the card checkout.
  if (url.pathname === '/download' || url.pathname === '/en/downloads') {
    const origin = url.hostname === APP_HOST ? APEX_ORIGIN : url.origin;
    return Response.redirect(`${origin}/downloads${url.search}`, 301);
  }
  if (url.hostname === APP_HOST) {
    const p = url.pathname;
    const slug = '/' + p.split('/')[1];
    const sitePage = LOCALE_SLUGS.has(slug) ? p.slice(slug.length) : p;
    if (
      p === CRYPTO_CHECKOUT_PATH ||
      LOCALE_SLUGS.has(p) ||
      sitePage === '/help' ||
      (sitePage.startsWith('/help/') && !sitePage.startsWith('/help/icons/')) ||
      LOCALIZED_PAGES.includes(sitePage) ||
      p === '/changelog' ||
      p === '/changelog/feed.xml' ||
      p === '/changelog.md' ||
      p === '/features.md' ||
      p === '/templates' ||
      p === '/templates.md' ||
      p.startsWith('/docs/') ||
      p === '/roadmap' ||
      LANDING_SLUGS.has(p) ||
      p.startsWith('/vs/') ||
      p.startsWith('/for/') ||
      p === '/llms.txt' ||
      p === '/llms-full.txt' ||
      p === '/llms-index.txt' ||
      p.startsWith('/sitemap')
    ) {
      const target = `${APEX_ORIGIN}${p}${url.search}`;
      return Response.redirect(p === CRYPTO_CHECKOUT_PATH ? withEmptyFragment(target) : target, 301);
    }
  }

  // ── /go/<partner>[/<campaign>] and /dl/<platform> ────────────
  // Partner links and download buttons, counted at the edge; never on the app
  // host. Always 302: a 301 invites Google to fold the path into the target.
  // The demo host counts here, before any demo code runs, so the demo itself
  // still makes no server call.
  if (url.hostname === APEX_HOST || url.hostname === DEMO_HOST) {
    const campaign = await handleCampaignRoute(url, request, env);
    if (campaign) return campaign;
  }

  // ── Legacy /faq → /help (301) ────────────────────────────────
  const faqMatch = url.pathname.match(LEGACY_FAQ);
  const helpBase = faqMatch && HELP_BY_LEGACY_PREFIX.get(faqMatch[1] ?? '');
  if (faqMatch && helpBase) {
    const target = `${helpBase}${faqMatch[2] ?? ''}`.replace(/\/$/, '');
    return Response.redirect(`${url.origin}${target}${url.search}`, 301);
  }

  // ── Renamed help entries (301) ──────────────────────────────
  const helpMatch = url.pathname.match(HELP_ENTRY);
  const renamed = helpMatch?.[2] && Object.hasOwn(HELP_RENAMED, helpMatch[2]) ? HELP_RENAMED[helpMatch[2]] : undefined;
  if (helpMatch && renamed) {
    return Response.redirect(`${url.origin}${helpMatch[1]}${renamed}${helpMatch[3] ?? ''}${url.search}`, 301);
  }

  // ── Strip trailing slash on every other path (301) ──────────
  // Here, with the Worker first (assets.run_worker_first in wrangler.jsonc):
  // html_handling's own drop-trailing-slash answers 307, which Google does
  // not fold into its target, so each /help/<id>/ stays a duplicate URL.
  // Root "/" is exempt.
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    const target = url.pathname.slice(0, -1);
    return Response.redirect(`${url.origin}${target}${url.search}`, 301);
  }

  // ── /demo → https://try.privacynotes.app (301) ──────────────
  // beta.privacynotes.app (Pages, no Worker) serves dist/demo.html at /demo.
  // On the production hosts that share this bundle, send /demo straight to
  // the dedicated demo host (no trailing slash).
  if (url.pathname === '/demo') {
    return Response.redirect(`https://${DEMO_HOST}${url.search}`, 301);
  }

  // ── Policy pages moved off-site (301) ───────────────────────
  const offsite = OFFSITE[url.pathname];
  if (offsite) return Response.redirect(withEmptyFragment(offsite), 301);

  // Example note moved from /marketing to /help so the download URL matches
  // the help center that links it.
  if (url.pathname === '/marketing/table-formulas-examples.md') {
    return Response.redirect(`${url.origin}/help/table-formulas-examples.md`, 301);
  }

  // iOS asks for this name when a page is saved to the home screen, before
  // it reads the page's own apple-touch-icon link.
  if (url.pathname === '/apple-touch-icon-precomposed.png') {
    return Response.redirect(`${url.origin}/apple-touch-icon.png`, 301);
  }

  // ── Client-side app routes: serve the SPA shell ─────────────
  // On the apex, serve the pre-rendered English homepage at "/" directly so
  // crawlers and AI agents get full HTML at the canonical URL with no redirect.
  // Demo, OAuth return and legacy signed-in apex MoveScreen queries keep the SPA.
  const apexMarketingRoot =
    url.hostname === APEX_HOST &&
    url.pathname === '/' &&
    !url.searchParams.has('demo') &&
    !url.searchParams.has('code') &&
    !url.searchParams.has('legacy');

  if (APP_ROUTES.has(url.pathname) && !apexMarketingRoot) {
    const shell = await env.ASSETS.fetch(new Request(new URL('/', url).toString(), request));
    return withSecurityHeaders(shell, url, 200);
  }

  // Assets can serve HTML without an Accept header, including a real 404
  // that needs the page headers but no partner lookup.
  const assetReq = apexMarketingRoot ? new Request(new URL('/en', url).toString(), request) : request;
  const asset = await env.ASSETS.fetch(assetReq);
  const response = withSecurityHeaders(await withThemeVotes(asset, url, env, ctx), url);

  // Resolve here so the browser never sends a raw referrer to the list service.
  const referer = request.headers.get('Referer') ?? '';
  if (
    referer &&
    (url.hostname === APEX_HOST || url.hostname === DEMO_HOST) &&
    (request.method === 'GET' || request.method === 'HEAD') &&
    response.status === 200 &&
    response.headers.get('content-type')?.includes('text/html') &&
    !url.searchParams.has('ref') &&
    !fromOwnSite(referer)
  ) {
    const slug = resolveReferrer(referer, await loadSources());
    if (slug) return injectSource(response, slug);
  }
  return response;
}

/**
 * pay.privacynotes.app serves `/checkout` and the files it asks for; every
 * other page, `/` included, 301s to the apex, so no sign-in starts here and
 * no phrase, wrap or session ever sits beside Paddle's script.
 */
async function routePayHost(request: Request, url: URL, env: Env): Promise<Response> {
  if (url.pathname === CHECKOUT_PATH) {
    const shell = await env.ASSETS.fetch(new Request(new URL('/', url).toString(), request));
    return withSecurityHeaders(shell, url, 200);
  }
  if (url.pathname === '/robots.txt') {
    return new Response(ROBOTS_BLOCKED, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'max-age=3600' },
    });
  }
  // A file is served as it is; anything that answers with a page, a real
  // one or the 404 page, belongs to the apex.
  const file = await env.ASSETS.fetch(request);
  if (!(file.headers.get('content-type') ?? '').includes('text/html')) return file;
  return Response.redirect(`${APEX_ORIGIN}${url.pathname}${url.search}`, 301);
}

const THEME_PAGES = new Set(Object.keys(LOCALE_TO_SLUG).map(locale => locale === 'en' ? '/themes' : LOCALE_TO_SLUG[locale] + '/themes'));

/**
 * /themes with the current upvotes: the page lists its threads and their
 * baked counts in a meta tag, and each count and card carries its thread.
 * Rewrites only integers, and leaves the page as built when GitHub does not
 * answer.
 */
async function withThemeVotes(response: Response, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (!THEME_PAGES.has(url.pathname) || !response.ok || !(response.headers.get('content-type') ?? '').includes('text/html')) {
    return response;
  }
  const live = await liveVotes(env.GITHUB_TOKEN, ctx);
  if (!live) return response;
  let ranks = new Map<number, { votes: number; ov: number }>();
  let thread = 0;
  return new HTMLRewriter()
    .on('meta[name="pn-theme-votes"]', {
      element(el) {
        ranks = rankThemes(parseShipped(el.getAttribute('content') ?? ''), live);
      },
    })
    .on('article[data-thread]', {
      element(el) {
        const r = ranks.get(Number(el.getAttribute('data-thread')));
        // The palette is on the same style attribute as the vote rank.
        const style = el.getAttribute('style');
        if (r && style) el.setAttribute('style', style.replace(/--ov:\d+/, `--ov:${r.ov}`));
      },
    })
    .on('a.vote[data-thread]', {
      element(el) {
        thread = Number(el.getAttribute('data-thread'));
        const r = ranks.get(thread);
        if (r) {
          const label = el.getAttribute('data-vote-label');
          el.setAttribute('aria-label', label ? label.replace('{{votes}}', String(r.votes)) : `${r.votes} ${r.votes === 1 ? 'vote' : 'votes'}, upvote on GitHub`);
        }
      },
    })
    .on('a.vote .vc', {
      element(el) {
        const r = ranks.get(thread);
        if (r) el.setInnerContent(String(r.votes));
      },
    })
    .transform(response);
}

/**
 * Apply the HTML security headers to an asset response, passing non-HTML
 * (scripts, images, fonts) straight through so the long-lived cache rules
 * in public/_headers are left alone.
 */
function withSecurityHeaders(response: Response, url: URL, status?: number): Response {
  const ct = response.headers.get('content-type') || '';
  if (!ct.includes('text/html')) return response;
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  // The one page that may load Paddle, on the one host that serves it.
  // Everything else keeps the policy above, which names no payment host at
  // all. The host half matters as much as the path: the apex and the app
  // host redirect this route away, and the demo host must never reach a
  // payment CDN, so none may widen its own script-src by being asked for
  // /checkout.
  if (url.hostname === PAY_HOST && url.pathname === CHECKOUT_PATH) {
    headers.set('Content-Security-Policy', CSP_CHECKOUT);
    headers.set('Permissions-Policy', PERMISSIONS_CHECKOUT);
  }
  // The crypto checkout gets its own, narrower policy on every host: it is
  // never the Paddle one, and the demo host's copy of the page calls nothing.
  if (CRYPTO_CHECKOUT_RELEASED && url.pathname === CRYPTO_CHECKOUT_PATH) {
    headers.set('Content-Security-Policy', CSP_CRYPTO_CHECKOUT);
  }
  // Prevent edge cache from serving stale HTML without headers.
  headers.set('Cache-Control', 'no-cache');
  // The sign-in returns carry a one-time code in the address.
  if (url.pathname === '/auth/connect' || url.pathname === '/auth/desktop' || url.pathname === '/auth/callback') {
    headers.set('Cache-Control', 'no-store');
    headers.set('Referrer-Policy', 'no-referrer');
  }
  // A burn note is a stranger's content on the app origin, and the page opens
  // no window of its own, so it cuts every opener link. Only here: the app
  // keeps its opener for the account connection popup (accountConnection.ts).
  if (url.pathname === '/burn') headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  // A 304 has no body, so forcing it to 200 would hand the browser an empty
  // page as the new copy of the app.
  const finalStatus = response.status === 304 ? 304 : (status ?? response.status);
  const out = new Response(response.body, { status: finalStatus, headers });
  // Returning app users and the demo open NotesView rather than Onboarding;
  // strip Onboarding modulepreloads here so only marketing pages preload it.
  if (
    finalStatus === 200 &&
    (url.hostname === APP_HOST || url.hostname === DEMO_HOST) &&
    typeof HTMLRewriter !== 'undefined'
  ) {
    return new HTMLRewriter()
      .on('link[data-pn-onboarding]', { element(el) { el.remove(); } })
      .transform(out);
  }
  return out;
}

