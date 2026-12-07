/**
 * Which other sites' logins a page may be offered, as an equivalent domain
 * (match tier 1 in `match.ts`). Three lists, all shipped in the bundle:
 *   1. Apple's MIT-licensed `apple/password-manager-resources`
 *      (`quirks/shared-credentials.json`, vendored in `appleSharedCredentials.json`,
 *      license in `LICENSE-apple-pmr.txt`), honoring both bidirectional `shared`
 *      clusters and one-way `from -> to` migrations (e.g. twitter.com -> x.com,
 *      transferwise.com -> wise.com, bitbucket.org -> id.atlassian.com), plus
 *      subdomain scoping (e.g. verify.salesforce.com, signin.costco.com).
 *   2. What the sites declare themselves (`declaredSharedLogins.json`): the
 *      hosts a site's WebAuthn related-origins file names, and the hosts its
 *      Digital Asset Links let get its logins when the other site names it
 *      back. One way, from the site to those exact hosts.
 *   3. Our own groups for what neither covers (Google, Microsoft, Amazon
 *      with Audible, GitHub, Tuta, Fastmail and others). A domain Apple's list
 *      names never appears here: a fix to one of its groups goes upstream.
 * `pnpm shared-logins` refreshes the first two (`scripts/shared-logins.mjs`).
 *
 * Local and synchronous: zero network requests, zero browsing telemetry, and
 * rejects bare public/private suffixes (never multi-tenant hosts like github.io).
 * A match here fills only from the window, whose row names the saved site.
 * Spec: docs/internal/plans/click-to-fill.md (section 3.10)
 */
import { getDomain } from 'tldts';
import appleSharedCredentials from './appleSharedCredentials.json';
import declaredSharedLogins from './declaredSharedLogins.json';

export type AppleRule =
  | { shared: readonly string[] }
  | { from: readonly string[]; to: readonly string[]; fromDomainsAreObsoleted?: boolean };

/** Our own groups, each of one company's sites that share one account.
 *  Never a domain Apple's list names (tests/extensionSharedLogins.test.ts). */
export const SUPPLEMENTAL_EQUIVALENT_GROUPS: readonly (readonly string[])[] = [
  ['apple.com', 'icloud.com', 'me.com', 'mac.com'],
  [
    'microsoft.com', 'live.com', 'outlook.com', 'office.com', 'office365.com',
    'microsoftonline.com', 'msn.com', 'skype.com', 'xbox.com', 'hotmail.com',
    'onedrive.com', 'sharepoint.com', 'azure.com', 'bing.com', 'onenote.com',
  ],
  [
    'google.com', 'gmail.com', 'youtube.com', 'android.com', 'blogger.com',
    'google.co.uk', 'google.de', 'google.fr', 'google.es', 'google.it', 'google.ca',
    'google.com.au', 'google.co.jp', 'google.nl', 'google.com.br', 'google.pt', 'google.pl',
    'google.ch', 'google.at', 'google.be', 'google.se', 'google.no', 'google.dk', 'google.ie',
    'google.co.in', 'google.com.sg', 'google.com.mx',
  ],
  [
    'amazon.com', 'amazon.co.uk', 'amazon.de', 'amazon.fr', 'amazon.es', 'amazon.it',
    'amazon.ca', 'amazon.co.jp', 'amazon.com.au', 'amazon.nl', 'amazon.se', 'amazon.pl',
    'amazon.com.br', 'amazon.com.mx', 'amazon.in', 'amazon.sg',
    'amazon.ae', 'amazon.sa', 'amazon.ie', 'amazon.com.tr',
    'audible.com', 'audible.co.uk', 'audible.de', 'audible.fr', 'audible.ca',
    'audible.com.au', 'audible.co.jp', 'primevideo.com',
  ],
  ['facebook.com', 'messenger.com', 'meta.com'],
  ['tuta.com', 'tutanota.com', 'tutanota.de', 'tutamail.com', 'tuta.io'],
  ['fastmail.com', 'fastmail.fm', 'fastmail.net', 'fastmail.org'],
  ['paypal.com', 'paypal.me'],
  ['github.com', 'github.dev'],
  ['wordpress.com', 'gravatar.com', 'woocommerce.com', 'jetpack.com'],
  ['yahoo.com', 'yahoo.co.uk', 'yahoo.de', 'yahoo.fr', 'ymail.com'],
  ['jetbrains.com', 'jetbrains.org'],
  ['nintendo.com', 'nintendo.co.uk', 'nintendo.de', 'nintendo.fr', 'nintendo.co.jp', 'nintendo.eu', 'nintendo.net'],
  ['battle.net', 'blizzard.com'],
  ['ea.com', 'origin.com'],
  ['ubisoft.com', 'ubi.com'],
  ['dropbox.com', 'getdropbox.com'],
  ['reddit.com', 'redd.it'],
  ['zoom.us', 'zoom.com'],
  ['hetzner.com', 'hetzner.de'],
  ['ovh.com', 'ovhcloud.com', 'ovh.net'],
  ['godaddy.com', 'secureserver.net'],
];

/** Normalize a rule entry; return null if it is a bare public/private suffix. */
function normalizeRuleHost(raw: string): string | null {
  const clean = raw.trim().toLowerCase().replace(/^www\./, '');
  if (!clean) return null;
  const reg = getDomain(clean, { allowPrivateDomains: true });
  return reg ? clean : null;
}

/** All rule keys that apply to `host` (from most specific down to its registrable domain). */
function scopeKeysOf(host: string, domain: string | null): string[] {
  const clean = host.toLowerCase().replace(/^www\./, '');
  if (!domain) return clean ? [clean] : [];
  const d = domain.toLowerCase();
  const keys: string[] = [];
  let cur = clean;
  while (cur.length > d.length && cur.endsWith(`.${d}`)) {
    keys.push(cur);
    cur = cur.slice(cur.indexOf('.') + 1);
  }
  keys.push(d);
  return keys;
}

const addEdge = (map: Map<string, Set<string>>, fromKey: string, toKey: string) => {
  if (fromKey === toKey) return;
  let set = map.get(fromKey);
  if (!set) {
    set = new Set();
    map.set(fromKey, set);
  }
  set.add(toKey);
};

/** What the sites declare themselves (`scripts/shared-logins.mjs`): for each
 *  site (a registrable domain), an index into `lists` per kind, each a list
 *  of exact hosts without `www.`: `webauthn`, its related origins, and
 *  `assetlinks`, the hosts its asset links let get its logins (the run keeps
 *  only those whose site names this one back). A list may hold the site's
 *  own hosts, so sites that serve one file share it; they are skipped. */
export interface DeclaredLogins {
  lists: readonly (readonly string[])[];
  sites: Readonly<Record<string, { webauthn?: number; assetlinks?: number }>>;
}

export interface EquivalenceSources {
  apple: readonly AppleRule[];
  supplemental: readonly (readonly string[])[];
  declared: DeclaredLogins;
}

export interface Equivalence {
  /** True when a login saved on `(savedHost, savedDomain)` may be offered on
   *  a page at `(pageHost, pageDomain)` as an equivalent domain. */
  matches(savedHost: string, savedDomain: string | null, pageHost: string, pageDomain: string | null): boolean;
  /** Related domains and hosts of a saved login's site, for the search bridge. */
  aliases(savedHost: string, savedDomain: string | null): string[];
}

/**
 * The three lists as one matcher, built once.
 * Spec: docs/internal/plans/click-to-fill.md (section 3.10)
 */
export function buildEquivalence({ apple, supplemental, declared }: EquivalenceSources): Equivalence {
  // A page's scope key (its host, then each parent down to its registrable
  // domain) -> the saved scope keys whose logins may be offered there.
  const allowed = new Map<string, Set<string>>();
  // A page's exact host (without `www.`) -> saved scope keys: the hosts a
  // site names in its own files. Never widened to a parent: Amazon names
  // www.amazon.com.be, and com.be belongs to someone else.
  const exact = new Map<string, Set<string>>();
  const aliases = new Map<string, Set<string>>();

  const clean = (list: readonly string[]) => [...new Set(list.map(normalizeRuleHost).filter((d): d is string => d !== null))];
  const addShared = (group: readonly string[]) => {
    const hosts = clean(group);
    for (const a of hosts) {
      for (const b of hosts) {
        addEdge(allowed, a, b);
        addEdge(aliases, a, b);
      }
    }
  };
  const addOneWay = (from: readonly string[], to: readonly string[]) => {
    const sources = clean(from);
    for (const t of clean(to)) {
      for (const f of sources) {
        // Credentials saved on `f` may be offered on `t`, never the reverse.
        addEdge(allowed, t, f);
        // The search bridge works both ways: "twitter" finds x.com and back.
        addEdge(aliases, f, t);
        addEdge(aliases, t, f);
      }
    }
  };

  for (const rule of apple) {
    if ('shared' in rule) addShared(rule.shared);
    else addOneWay(rule.from, rule.to);
  }
  for (const group of supplemental) addShared(group);

  // What the sites declare: the site's logins may be offered on each exact
  // host it names, never the reverse. Its own hosts are skipped (they are
  // tier 2 already). The search bridge takes only a host that is a
  // registrable domain itself: amazon.de, never amazon.com.be or com.be.
  const listOf = (i: number | undefined): readonly string[] => (i === undefined ? [] : (declared.lists[i] ?? []));
  const isDomain = new Map<string, boolean>();
  for (const [rawSite, kinds] of Object.entries(declared.sites)) {
    const site = normalizeRuleHost(rawSite);
    if (!site) continue;
    for (const raw of [...listOf(kinds.webauthn), ...listOf(kinds.assetlinks)]) {
      const host = normalizeRuleHost(raw);
      if (!host || host === site || host.endsWith(`.${site}`)) continue;
      addEdge(exact, host, site);
      if (!isDomain.has(host)) isDomain.set(host, getDomain(host, { allowPrivateDomains: true }) === host);
      if (isDomain.get(host)) {
        addEdge(aliases, site, host);
        addEdge(aliases, host, site);
      }
    }
  }

  return {
    matches(savedHost, savedDomain, pageHost, pageDomain) {
      const pageKeys = scopeKeysOf(pageHost, pageDomain);
      let savedKeys: string[] | null = null;
      const hit = (set: Set<string> | undefined): boolean => {
        if (!set) return false;
        savedKeys ??= scopeKeysOf(savedHost, savedDomain);
        return savedKeys.some((key) => set.has(key));
      };
      // `pageKeys[0]` is the page's own host without `www.`.
      return pageKeys.some((key) => hit(allowed.get(key))) || (pageKeys.length > 0 && hit(exact.get(pageKeys[0]!)));
    },
    aliases(savedHost, savedDomain) {
      const out = new Set<string>();
      const own = new Set(scopeKeysOf(savedHost, savedDomain));
      for (const key of own) {
        for (const alias of aliases.get(key) ?? []) {
          if (!own.has(alias)) out.add(alias);
        }
      }
      return [...out];
    },
  };
}

const EQUIVALENCE = buildEquivalence({
  apple: appleSharedCredentials as readonly AppleRule[],
  supplemental: SUPPLEMENTAL_EQUIVALENT_GROUPS,
  declared: declaredSharedLogins as DeclaredLogins,
});

/**
 * True when a login saved on `(savedHost, savedDomain)` is an equivalent or
 * migrated credential for a page at `(pageHost, pageDomain)`.
 */
export function isEquivalentCredentialMatch(
  savedHost: string,
  savedDomain: string | null,
  pageHost: string,
  pageDomain: string | null,
): boolean {
  return EQUIVALENCE.matches(savedHost, savedDomain, pageHost, pageDomain);
}

/** Related domains/hosts for a saved login host, used by the popup search bridge. */
export function searchAliasesForHost(savedHost: string, savedDomain: string | null): string[] {
  return EQUIVALENCE.aliases(savedHost, savedDomain);
}
