import { pageAlias } from './pageAlias';
import { getDomain, getHostname } from 'tldts';
import { isSignInProvider } from '@notes/shared';
import type { BookmarkCopyEntry, CopyEntry, LoginCopyEntry } from '@notes/shared/extension';
import { linkDedupeKey } from '@web/linkBody';
import { vendorHost } from '@web/customBody';
import { customPresetBadgeKey } from '@web/customPresets';
import { SIGN_IN_NAMES } from '@web/loginExtras';
import { foldForMatch, parseSearchQuery, textTermsMatcher } from '@web/textMatch';
import { isEquivalentCredentialMatch, searchAliasesForHost } from './equivalentDomains';

/**
 * Domain match strength against the active page: 3 exact host (`www.` ignored),
 * 2 same registrable domain (`eTLD+1`, private suffixes on: `id.apple.com`
 * matches `appstoreconnect.apple.com`, `alice.github.io` never `bob.github.io`),
 * 1 known equivalent domain group (`apple.com` <-> `icloud.com`), 0 none.
 */
export type MatchTier = 0 | 1 | 2 | 3;

/**
 * The weakest match a fill may use without the person picking a row that names
 * its site (login key, right-click rows). Tier 1 (equivalent domain) fills only
 * from the window: Apple's list must never release a login unreviewed.
 */
export const SAME_SITE_TIER: MatchTier = 2;

export interface LoginMatchOptions {
  /** The weakest tier kept. Default 1: every match. */
  minTier?: MatchTier;
  /** When each login was last filled in this browser (`lastFill.ts`):
   *  within one tier the login filled last comes first. */
  lastFill?: Readonly<Record<string, number>>;
}

/**
 * Only a web address has a host to match: `https://`, `http://`, a bare
 * host, or a host with a port. An address of another scheme (an app id such
 * as `androidapp://com.example.app`, `ftp://`, `mailto:`) matches no page.
 */
function matchableHost(u: string): string | null {
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(u)?.[1];
  if (scheme) return /^https?$/i.test(scheme) ? getHostname(u) : null;
  // A scheme with no `//` (`mailto:name`), unless what follows is a port.
  if (/^[a-z][a-z0-9+.-]*:(?!\d{1,5}(?:[/?#]|$))/i.test(u)) return null;
  return getHostname(`https://${u}`);
}

const bareWww = (host: string): string => host.replace(/^www\./, '');

function pageTarget(pageUrl: string): { host: string; bare: string; domain: string | null } | null {
  const host = getHostname(pageUrl);
  if (!host) return null;
  const domain = getDomain(pageUrl, { allowPrivateDomains: true });
  return {
    host,
    bare: bareWww(host),
    domain,
  };
}

function hostTier(savedHost: string, target: NonNullable<ReturnType<typeof pageTarget>>, allowEquivalent: boolean): MatchTier {
  if (savedHost === target.host || bareWww(savedHost) === target.bare) return 3;
  const savedDomain = getDomain(savedHost, { allowPrivateDomains: true });
  if (target.domain && savedDomain && savedDomain === target.domain) return 2;
  if (allowEquivalent && isEquivalentCredentialMatch(savedHost, savedDomain, target.host, target.domain)) return 1;
  return 0;
}

/** The registrable domain, with private suffixes on: one github.io site is not another. */
const siteOf = (urlOrHost: string): string | null => getDomain(urlOrHost, { allowPrivateDomains: true });

/** Two addresses of one site, as a login match sees it: the same host, or the
 *  same registrable domain. A host with no registrable domain (an IP address,
 *  localhost) is one site only with itself. */
export function sameSite(a: string, b: string): boolean {
  const host = getHostname(a);
  if (!host) return false;
  if (host === getHostname(b)) return true;
  const domain = siteOf(a);
  return !!domain && domain === siteOf(b);
}

/** A submission can have several destinations. Any HTTP downgrade or cross-origin
 *  HTTP destination rules out the whole form; a same-origin HTTP form is allowed
 *  only when the caller already verified an explicit HTTP login or loopback. */
export function destinationHosts(
  pageUrl: string,
  urls: readonly string[],
  { allowSameOriginHttp = false }: { allowSameOriginHttp?: boolean } = {},
): string[] | 'insecureDestination' | 'refused' {
  try {
    const page = new URL(pageUrl);
    if (!['https:', 'http:'].includes(page.protocol)) return 'refused';
    const hosts = new Set<string>();
    for (const url of urls) {
      const u = new URL(url);
      if (u.username || u.password) return 'refused';
      if (u.protocol === 'http:') {
        if (allowSameOriginHttp && page.protocol === 'http:' && u.origin === page.origin) continue;
        return 'insecureDestination';
      }
      if (u.protocol !== 'https:') return 'refused';
      const target = pageTarget(u.href);
      if (!target) return 'refused';
      if (!hostTier(page.hostname, target, true)) hosts.add(u.host);
    }
    return [...hosts];
  } catch {
    return 'refused';
  }
}

/** Punycode (RFC 3492 sections 6.1 and 6.2), only for comparing URL-validated
 *  labels. The warning and its exception always keep the browser's host. */
function labelText(label: string): string {
  if (!label.startsWith('xn--') || label.length > 63) return label;
  const encoded = label.slice(4);
  const split = encoded.lastIndexOf('-');
  const chars = split < 0 ? [] : encoded.slice(0, split).split('');
  let at = split + 1;
  let point = 128;
  let bias = 72;
  let index = 0;
  while (at < encoded.length) {
    const start = index;
    let weight = 1;
    for (let k = 36; ; k += 36) {
      const code = encoded.charCodeAt(at++);
      const digit = code >= 97 && code <= 122 ? code - 97 : code >= 48 && code <= 57 ? code - 22 : 36;
      if (digit === 36) return label;
      index += digit * weight;
      if (!Number.isSafeInteger(index)) return label;
      const threshold = Math.min(26, Math.max(1, k - bias));
      if (digit < threshold) break;
      weight *= 36 - threshold;
    }
    const size = chars.length + 1;
    let delta = Math.floor((index - start) / (start === 0 ? 700 : 2));
    delta += Math.floor(delta / size);
    bias = 0;
    while (delta > 455) {
      delta = Math.floor(delta / 35);
      bias += 36;
    }
    bias += Math.floor(36 * delta / (delta + 38));
    point += Math.floor(index / size);
    if (point > 0x10ffff) return label;
    index %= size;
    chars.splice(index++, 0, String.fromCodePoint(point));
  }
  return chars.join('');
}

function similarLetters(label: string): string {
  return labelText(label).normalize('NFKD').replace(/\p{Mn}/gu, '')
    .replace(/[0οо]/gu, 'o').replace(/[1iıіΙӏ]/gu, 'l').replace(/[аα]/gu, 'a').replace(/[еε]/gu, 'e')
    .replace(/[рρ]/gu, 'p').replace(/[сϲ]/gu, 'c').replace(/[хχ]/gu, 'x').replace(/[уү]/gu, 'y')
    .replace(/ѕ/gu, 's').replace(/һ/gu, 'h').replace(/ԁ/gu, 'd').replace(/ɡ/gu, 'g').replace(/rn/g, 'm');
}

function typo(a: string, b: string): boolean {
  if (a.length < 6 || b.length < 6 || Math.abs(a.length - b.length) > 1) return false;
  if (b.length > a.length) return typo(b, a);
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length > b.length) return i > 0 && a[i] === a[i - 1] && a.slice(i + 1) === b.slice(i);
  return i + 1 < a.length && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
}

/** Warning only. A spelling resemblance never becomes a login match. */
export function lookalikeSite(logins: readonly LoginCopyEntry[], pageUrl: string): { host: string; savedHost: string } | null {
  if (!/^https?:\/\//i.test(pageUrl)) return null;
  let page: URL;
  try { page = new URL(pageUrl); } catch { return null; }
  const target = pageTarget(page.href);
  if (!target?.domain) return null;
  const { domain, host } = target;
  const name = domain.split('.')[0]!;
  const pageName = similarLetters(name);
  const prefix = host.slice(0, -domain.length);
  const stripped = name.replace(/^(?:sign-?in|log-?in|secure|verify|account|auth)-?|-?(?:sign-?in|log-?in|secure|verify|account|auth)$/g, '');
  const checked = new Set<string>();
  let match: string | undefined;
  for (const login of logins) {
    for (const raw of login.urls) {
      if (checked.has(raw)) continue;
      checked.add(raw);
      const candidate = matchableHost(raw);
      if (!candidate) continue;
      let savedHost: string;
      try { savedHost = new URL('https://' + candidate).hostname; } catch { continue; }
      if (hostTier(savedHost, target, true)) return null;
      if (match) continue;
      const saved = siteOf(savedHost);
      if (!saved) continue;
      const label = saved.split('.')[0]!;
      if (labelText(label).length < 5) continue;
      if ((name !== label && pageName === similarLetters(label)) ||
        (stripped !== name && stripped === label) ||
        ('.' + prefix).includes('.' + saved + '.') ||
        (domain.slice(name.length) === saved.slice(label.length) && typo(name, label))) match = savedHost;
    }
  }
  return match ? { host: page.hostname, savedHost: match } : null;
}

const loginHosts = (l: LoginCopyEntry) => l.urls.map(matchableHost).filter(Boolean) as string[];
const bookmarkHosts = (b: BookmarkCopyEntry) => [matchableHost(b.url)].filter(Boolean) as string[];

/** The strongest tier of any saved host against the page, and that host. */
function bestMatch(hosts: readonly string[], target: NonNullable<ReturnType<typeof pageTarget>>, allowEquivalent: boolean): { tier: MatchTier; host: string | null } {
  let tier: MatchTier = 0;
  let host: string | null = null;
  for (const h of hosts) {
    const t = hostTier(h, target, allowEquivalent);
    if (t > tier) {
      tier = t;
      host = h;
    }
    if (tier === 3) break;
  }
  return { tier, host };
}

const bestTier = (hosts: readonly string[], target: NonNullable<ReturnType<typeof pageTarget>>, allowEquivalent: boolean): MatchTier =>
  bestMatch(hosts, target, allowEquivalent).tier;

/** Match strength of one login against `pageUrl` (3 exact host, 2 same domain, 1 equivalent domain, 0 none). */
export function loginMatchTier(login: LoginCopyEntry, pageUrl: string): MatchTier {
  const target = pageTarget(pageUrl);
  if (!target) return 0;
  return bestTier(loginHosts(login), target, true);
}

const TENANT_SUFFIXES = new Set([
  'atlassian.net', 'zendesk.com', 'okta.com', 'okta-emea.com',
  'wordpress.com', 'slack.com', 'myshopify.com', 'auth0.com',
]);

/** A shared hosting domain can span separate accounts. Keep ordinary
 *  ranking for manual choices (extensionFillSandboxedFrame.test.ts). */
export function pageLoadMatch(login: LoginCopyEntry, pageUrl: string): boolean {
  const host = getHostname(pageUrl);
  if (!host) return false;
  const domain = getDomain(host, { allowPrivateDomains: true });
  if (!domain || !TENANT_SUFFIXES.has(domain)) return loginMatchTier(login, pageUrl) >= SAME_SITE_TIER;
  const depth = domain.split('.').length + 1;
  const tenant = (name: string) => name.split('.').slice(-depth).join('.');
  return loginHosts(login).some((saved) => tenant(saved) === tenant(host));
}

/** Match strength of one raw saved URL against `pageUrl` without equivalent domains (used for plain-http checks). */
export function sameDomainTier(savedUrl: string, pageUrl: string): MatchTier {
  const target = pageTarget(pageUrl);
  const host = matchableHost(savedUrl);
  if (!target || !host) return 0;
  return hostTier(host, target, false);
}

/** The saved site, without `www.`, of a login that matches the page only
 *  through an equivalent domain (tier 1), for its row's "Saved for" line;
 *  null for any other match or none. */
export function equivalentSiteOf(login: LoginCopyEntry, pageUrl: string): string | null {
  const target = pageTarget(pageUrl);
  if (!target) return null;
  const { tier, host } = bestMatch(loginHosts(login), target, true);
  return tier === 1 && host ? bareWww(host) : null;
}

/**
 * All logins for a page: exact host, then sibling subdomains (kept when an exact
 * host also matches), then equivalent domains. Within a tier the login filled
 * last (`lastFill`) comes first, then name; recency never outranks a stronger tier.
 */
export function matchLogins(logins: readonly LoginCopyEntry[], pageUrl: string, { minTier = 1, lastFill }: LoginMatchOptions = {}): LoginCopyEntry[] {
  const target = pageTarget(pageUrl);
  if (!target) return [];
  const floor = Math.max(1, minTier);
  const ranked: { item: LoginCopyEntry; tier: MatchTier }[] = [];
  for (const item of logins) {
    const tier = bestTier(loginHosts(item), target, floor <= 1);
    if (tier >= floor) ranked.push({ item, tier });
  }
  const filled = (l: LoginCopyEntry): number => lastFill?.[l.item] ?? 0;
  ranked.sort((a, b) => b.tier - a.tier || filled(b.item) - filled(a.item) || byName(a.item, b.item));
  return ranked.map((r) => r.item);
}

export function matchBookmarks(bookmarks: readonly BookmarkCopyEntry[], pageUrl: string): BookmarkCopyEntry[] {
  const target = pageTarget(pageUrl);
  if (!target) return [];
  const ranked: { item: BookmarkCopyEntry; tier: MatchTier }[] = [];
  for (const item of bookmarks) {
    const tier = bestTier(bookmarkHosts(item), target, false);
    if (tier > 0) ranked.push({ item, tier });
  }
  ranked.sort((a, b) => b.tier - a.tier || byName(a.item, b.item));
  return ranked.map((r) => r.item);
}

export const loginsOf = (entries: readonly CopyEntry[]): LoginCopyEntry[] => entries.filter((e): e is LoginCopyEntry => e.kind === 'login');
export const bookmarksOf = (entries: readonly CopyEntry[]): BookmarkCopyEntry[] => entries.filter((e): e is BookmarkCopyEntry => e.kind === 'bookmark');

/** Keep the first spelling of each nonempty username, in saved order. */
export function loginUsernames(login: Pick<LoginCopyEntry, 'username' | 'extraUsernames'>): string[] {
  const names = new Map<string, string>();
  for (const raw of [login.username, ...(login.extraUsernames ?? [])]) {
    const name = raw.trim();
    const key = name.toLowerCase();
    if (key && !names.has(key)) names.set(key, name);
  }
  return [...names.values()];
}

export function matchedUsername(login: LoginCopyEntry, input: string): string | undefined {
  const key = input.trim().toLowerCase();
  return loginUsernames(login).find((u) => u.toLowerCase() === key);
}

/**
 * The logins a fill without a look at the row may take: the login key, its
 * copy fallback and the right-click rows. The page's own site only
 * (`SAME_SITE_TIER`), in `matchLogins` order.
 */
export function keyLogins(logins: readonly LoginCopyEntry[], pageUrl: string, lastFill?: Readonly<Record<string, number>>): LoginCopyEntry[] {
  return matchLogins(logins, pageUrl, { minTier: SAME_SITE_TIER, lastFill });
}

/** The first section of the popup: the page's logins (in `matchLogins`
 *  order) and bookmarks. */
export function forSite(entries: readonly CopyEntry[], pageUrl: string, lastFill?: Readonly<Record<string, number>>): CopyEntry[] {
  return [...matchLogins(loginsOf(entries), pageUrl, { lastFill }), ...matchBookmarks(bookmarksOf(entries), pageUrl)];
}

// The popup also recognizes simple anchor and host aliases. Separate
// application ports and hash routes just as Save open tabs does.
export function addressKey(url: string): string {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);
    return pageAlias(u);
  } catch {
    return url;
  }
}

/** The bookmark of this very page, or null. */
export function bookmarkOfPage(entries: readonly CopyEntry[], pageUrl: string): BookmarkCopyEntry | null {
  const bookmarks = bookmarksOf(entries);
  const exact = linkDedupeKey(pageUrl);
  const key = addressKey(pageUrl);
  let alias: BookmarkCopyEntry | null | undefined;
  for (const bookmark of bookmarks) {
    if (linkDedupeKey(bookmark.url) === exact) return bookmark;
    if (addressKey(bookmark.url) === key) alias = alias === undefined ? bookmark : null;
  }
  return alias ?? null;
}

interface SearchBuckets {
  title: string;
  urls: string[];
  primary: string[];
  secondary: string[];
  notes: string;
}

function searchBucketsOf(e: CopyEntry, translate?: (key: string) => string): SearchBuckets {
  const custom = (fields?: { label: string; value: string; type: string }[]): string[] => {
    const out: string[] = [];
    for (const f of fields ?? []) {
      if (f.label) out.push(f.label);
      if ((f.type === 'text' || f.type === 'date') && f.value) out.push(f.value);
    }
    return out;
  };
  switch (e.kind) {
    case 'login':
      return {
        title: e.name,
        urls: e.urls,
        primary: [...loginUsernames(e), ...(e.passkeys ?? []).flatMap((p) => [p.userName, p.displayName, p.rpId])],
        secondary: [isSignInProvider(e.signIn) ? SIGN_IN_NAMES[e.signIn] : '', ...custom(e.fields)],
        notes: e.notes ?? '',
      };
    case 'card':
      return {
        title: e.name,
        urls: [],
        primary: [e.holder, e.network, e.number.slice(-4)],
        secondary: custom(e.fields),
        notes: e.notes ?? '',
      };
    case 'ssh':
      return {
        title: e.name,
        urls: e.host ? [e.host] : [],
        primary: [e.label ?? '', e.keyType, e.fingerprint],
        secondary: custom(e.fields),
        notes: e.notes ?? '',
      };
    case 'identity':
      return {
        title: e.name,
        urls: [],
        primary: [
          [e.firstName, e.middleName, e.lastName].filter(Boolean).join(' '),
          e.email,
          e.username,
          e.company,
          e.phone,
        ],
        secondary: [e.title, e.address1, e.address2, e.address3, e.city, e.state, e.postalCode, e.country, ...custom(e.fields)],
        notes: e.notes ?? '',
      };
    case 'custom': {
      const host = e.website ? vendorHost(e.website) : '';
      const badge = translate ? translate(customPresetBadgeKey(e.preset)) : (e.preset ?? '');
      return {
        title: e.name,
        urls: [],
        primary: [badge, host].filter(Boolean),
        secondary: custom(e.fields),
        notes: e.notes ?? '',
      };
    }
    case 'bookmark':
      return {
        title: e.name,
        urls: [e.url],
        primary: [],
        secondary: [],
        notes: '',
      };
  }
}

function equivDomainsForLogin(login: LoginCopyEntry): string[] {
  const seen = new Set<string>();
  for (const host of loginHosts(login)) {
    const dom = getDomain(host, { allowPrivateDomains: true });
    for (const eq of searchAliasesForHost(host, dom)) seen.add(eq);
  }
  return [...seen];
}

/**
 * Ranked multi-term search over names, sites, equivalent domain aliases
 * ("twitter" finds x.com), usernames, passkey accounts, card and SSH metadata,
 * non-secret identity fields, non-hidden custom fields, and notes. Never searches
 * passwords, TOTP keys, card numbers, CVVs, SSNs, passports, SSH keys or hidden fields.
 */
export function searchEntries(entries: readonly CopyEntry[], query: string, limit = 50, pageUrl = '', translate?: (key: string) => string): CopyEntry[] {
  const terms = parseSearchQuery(query);
  if (!terms.length) return [];
  const fullFolded = foldForMatch(query).trim();
  const termMatchers = terms.map((t) => textTermsMatcher(t.quoted ? `"${t.raw}"` : t.raw));
  const target = pageUrl ? pageTarget(pageUrl) : null;

  const scored: { entry: CopyEntry; score: number }[] = [];
  for (const entry of entries) {
    const b = searchBucketsOf(entry, translate);
    const termBest = Array.from({ length: terms.length }, () => 0);
    let exactBonus = 0;
    let samePrimaryFieldBonus = 0;

    const consider = (texts: readonly string[], wPrefix: number, wWord: number, wSub: number, allowExact: boolean) => {
      for (const t of texts) {
        if (!t) continue;
        let fieldHits = 0;
        for (let i = 0; i < termMatchers.length; i++) {
          const m = termMatchers[i]!(t);
          if (!m) continue;
          fieldHits++;
          const pts = m.rank === 3 ? wPrefix : m.rank === 2 ? wWord : wSub;
          if (pts > termBest[i]!) termBest[i] = pts;
        }
        if (fieldHits === terms.length) {
          if (allowExact && terms.length > 1) samePrimaryFieldBonus = Math.max(samePrimaryFieldBonus, 10);
          if (allowExact && fullFolded) {
            const folded = foldForMatch(t).trim();
            if (folded === fullFolded || bareWww(matchableHost(t) ?? '') === bareWww(fullFolded)) {
              exactBonus = 25;
            }
          }
        }
      }
    };

    consider([b.title], 75, 55, 30, true);
    consider(b.urls, 70, 55, 35, true);
    consider(b.primary, 50, 35, 20, false);
    consider(b.secondary, 22, 18, 12, false);
    consider([b.notes], 8, 6, 4, false);

    // Equivalent domain bridge: e.g. searching "icloud" or "twitter" also
    // surfaces apple.com / x.com logins, without matching tiny 1-2 char words
    // against short domains like me.com or x.com unless typed in full.
    if (entry.kind === 'login' && termBest.some((s) => s < 20)) {
      const equivs = equivDomainsForLogin(entry);
      for (const eq of equivs) {
        for (let i = 0; i < terms.length; i++) {
          if (termBest[i]! >= 20 || terms[i]!.quoted) continue;
          const q = terms[i]!.folded;
          const matchesEquiv = eq === q || (q.length >= 3 && eq.startsWith(q));
          if (matchesEquiv) termBest[i] = 20;
        }
      }
    }

    if (termBest.some((s) => s === 0)) continue;

    let total = termBest.reduce((sum, s) => sum + s, 0) / terms.length + exactBonus + samePrimaryFieldBonus;
    if (target) {
      if (entry.kind === 'login') {
        const tier = bestTier(loginHosts(entry), target, true);
        if (tier === 3) total += 120;
        else if (tier === 2) total += 90;
        else if (tier === 1) total += 65;
      } else if (entry.kind === 'bookmark') {
        const tier = bestTier(bookmarkHosts(entry), target, false);
        if (tier > 0) total += 40;
      }
    }
    if (entry.pinned) total += 8;
    scored.push({ entry, score: total });
  }

  scored.sort((a, b) => b.score - a.score || byName(a.entry, b.entry));
  return scored.slice(0, limit).map((s) => s.entry);
}

/** The list's order: pinned first, then by name, the way the app sorts. */
export function byName(a: CopyEntry, b: CopyEntry): number {
  return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
}
