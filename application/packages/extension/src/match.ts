import { getDomain, getHostname } from 'tldts';
import type { BookmarkCopyEntry, CopyEntry, LoginCopyEntry } from '@notes/shared/extension';
import { foldForMatch, parseSearchQuery, textTermsMatcher } from '@web/textMatch';
import { isEquivalentCredentialMatch, searchAliasesForHost } from './equivalentDomains';

/**
 * Domain match strength against the active page:
 *   3 - exact host match (treating `www.example.com` and `example.com` as equal)
 *   2 - same registrable domain (`eTLD+1` with private suffixes on, so
 *       `id.apple.com` matches `appstoreconnect.apple.com` while
 *       `alice.github.io` never matches `bob.github.io`)
 *   1 - known equivalent domain group (e.g. `apple.com` <-> `icloud.com`,
 *       `microsoft.com` <-> `live.com` <-> `office.com`)
 *   0 - no match
 */
export type MatchTier = 0 | 1 | 2 | 3;

/**
 * The weakest match a fill may use when the person did not pick the login
 * from a row that names its site: the login key and the right-click menu's
 * rows. A login that matches only through an equivalent domain (tier 1)
 * fills only from the window, whose row says which site it was saved for:
 * Apple's list must never release a login without the person's review.
 * Spec: docs/internal/plans/click-to-fill.md (section 3.8)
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
 * All logins for a page, ranked exact host first, then sibling subdomains on
 * the same registrable domain (private suffixes on), then known equivalent
 * domains. Never drops sibling subdomains when an exact host also matches.
 * Within one tier, the login filled last comes first when `lastFill` is
 * given, then by name: a login filled recently never outranks a stronger
 * match (another tenant's login on a shared host, a sibling brand's).
 * Spec: docs/internal/plans/click-to-fill.md (section 3.8)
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

/**
 * The logins a fill without a look at the row may take: the login key, its
 * copy fallback and the right-click rows. The page's own site only
 * (`SAME_SITE_TIER`), in `matchLogins` order.
 * Spec: docs/internal/plans/click-to-fill.md (section 3.10)
 */
export function keyLogins(logins: readonly LoginCopyEntry[], pageUrl: string, lastFill?: Readonly<Record<string, number>>): LoginCopyEntry[] {
  return matchLogins(logins, pageUrl, { minTier: SAME_SITE_TIER, lastFill });
}

/** The first section of the popup: the page's logins (in `matchLogins`
 *  order) and bookmarks. */
export function forSite(entries: readonly CopyEntry[], pageUrl: string, lastFill?: Readonly<Record<string, number>>): CopyEntry[] {
  return [...matchLogins(loginsOf(entries), pageUrl, { lastFill }), ...matchBookmarks(bookmarksOf(entries), pageUrl)];
}

/** One address, as the app's bookmark dedupe sees it: no scheme, no www,
 *  no hash, no trailing slash, case-folded host. */
export function addressKey(url: string): string {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = u.pathname.replace(/\/+$/, '');
    return `${host}${path}${u.search}`;
  } catch {
    return url;
  }
}

/** The bookmark of this very page, or null. */
export function bookmarkOfPage(entries: readonly CopyEntry[], pageUrl: string): BookmarkCopyEntry | null {
  const key = addressKey(pageUrl);
  return bookmarksOf(entries).find((b) => addressKey(b.url) === key) ?? null;
}

interface SearchBuckets {
  title: string;
  urls: string[];
  primary: string[];
  secondary: string[];
  notes: string;
}

function searchBucketsOf(e: CopyEntry): SearchBuckets {
  const custom = (fields?: { label: string; value: string; type: string }[]): string[] => {
    const out: string[] = [];
    for (const f of fields ?? []) {
      if (f.label) out.push(f.label);
      if (f.type === 'text' && f.value) out.push(f.value);
    }
    return out;
  };
  switch (e.kind) {
    case 'login':
      return {
        title: e.name,
        urls: e.urls,
        primary: [e.username, ...(e.passkeys ?? []).flatMap((p) => [p.userName, p.displayName, p.rpId])],
        secondary: custom(e.fields),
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
 * Ranked multi-term search over every entry: names, sites, equivalent domain
 * aliases (e.g. searching "twitter" finds x.com, "icloud" finds apple.com),
 * usernames, passkey accounts, card metadata, SSH metadata, non-secret
 * identity fields, non-hidden custom fields, and notes. Never searches
 * passwords, TOTP keys, full card numbers, CVVs, SSNs, passports, SSH private
 * keys, or hidden custom fields.
 *
 * When `pageUrl` is given, entries matching the active page (exact host, same
 * registrable domain, or equivalent domain) rank ahead of notes-only hits.
 */
export function searchEntries(entries: readonly CopyEntry[], query: string, limit = 50, pageUrl = ''): CopyEntry[] {
  const terms = parseSearchQuery(query);
  if (!terms.length) return [];
  const fullFolded = foldForMatch(query).trim();
  const termMatchers = terms.map((t) => textTermsMatcher(t.quoted ? `"${t.raw}"` : t.raw));
  const target = pageUrl ? pageTarget(pageUrl) : null;

  const scored: { entry: CopyEntry; score: number }[] = [];
  for (const entry of entries) {
    const b = searchBucketsOf(entry);
    const termBest = new Array<number>(terms.length).fill(0);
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

/** The logins of a page's registrable domain (plus known equivalent domains),
 *  the places a new site passkey may go. Pinned order is the caller's.
 *  Spec: docs/contrib/passkeys.md (section 5.4, Save to) */
export function loginsOfDomain(logins: readonly LoginCopyEntry[], pageUrl: string): LoginCopyEntry[] {
  return matchLogins(logins, pageUrl);
}
