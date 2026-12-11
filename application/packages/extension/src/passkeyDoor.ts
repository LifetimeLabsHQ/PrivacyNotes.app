/**
 * The background's passkey door: the one entry for a page's passkey request. It
 * trusts the browser's sender, never the page, and answers `fallback` at once if it
 * should not offer a passkey; the popup answers the tab, safe from worker idle stop.
 */
import { browser, type Browser } from 'wxt/browser';
import { getDomain, parse } from 'tldts';
import { isPrivateHost } from '@notes/clipper';
import type { SitePasskey } from '@notes/shared/extension';
import {
  COOLDOWN_MS,
  ES256,
  fromB64url,
  isOurOrigin,
  PASSKEY_TRACE_KEY,
  REQUEST_MAX_CHARS,
  REQUEST_MAX_MS,
  type DoorReply,
  type PasskeyAnswerMessage,
  type PasskeyKind,
  type PasskeyRequestMessage,
  type PasskeyResult,
  type WireCreateOptions,
  type WireGetOptions,
} from './passkeyWire';
import { parseWellKnownOrigins } from './wellKnownOrigins';

export const REQUESTS_KEY = 'passkeyRequests';
const COOLDOWN_KEY = 'passkeyCooldown';
/** The sites whose page ended a prompt itself, each until a time. */
const ABORTED_KEY = 'passkeyAborted';
/** The sites whose sign-in found no passkey of theirs, each until a time.
 *  It holds sign-ins only: a create there can still help. */
const NO_MATCH_KEY = 'passkeyNoMatch';
/** The sites a sign-in prompt opened for, each until a time: held when the
 *  prompt opens, not when it ends, so a page that loads again after each
 *  matched prompt (and so never dismisses or aborts it) still gets one
 *  answer a minute. */
const SIGN_IN_KEY = 'passkeySignIn';
/** Sites where the user closed our visible popup without picking an action:
 *  allows bounded retries of the exact same request (0 new bits leaked to the
 *  site) so an accidental click outside a toolbar popup does not lock the user
 *  out for 60 seconds. */
const RETRY_KEY = 'passkeyRetry';
/** Sites where a top-frame `create` ran after its 5 s transient activation
 *  expired: at most one such prompt per minute per site. */
const PASSIVE_CREATE_KEY = 'passkeyPassiveCreate';
const MAX_DISMISS_RETRIES = 3;
const WELL_KNOWN_TIMEOUT_MS = 8_000;
const WELL_KNOWN_MAX_BYTES = 16_384;
const WELL_KNOWN_HIT_TTL_MS = 5 * 60_000;
const WELL_KNOWN_MISS_TTL_MS = 30_000;
const WELL_KNOWN_MAX_CACHE = 64;
const PASSKEY_TRACE_MAX = 20;

interface PasskeyTraceEntry {
  at: number;
  kind: PasskeyKind;
  host: string;
  outcome: 'prompt' | 'fallback';
  reason: string;
}

/** Secret-free ring buffer in `storage.session` so cross-browser fallbacks are
 *  diagnosable from the extension console without ever storing credentials. */
async function recordTrace(kind: PasskeyKind, origin: string, outcome: 'prompt' | 'fallback', reason: string, at: number): Promise<void> {
  try {
    let host = '';
    try { host = new URL(origin).host; } catch { host = 'invalid'; }
    const prev = ((await browser.storage.session.get(PASSKEY_TRACE_KEY))[PASSKEY_TRACE_KEY] as PasskeyTraceEntry[] | undefined) ?? [];
    const next = [...prev.slice(-(PASSKEY_TRACE_MAX - 1)), { at, kind, host, outcome, reason }];
    await browser.storage.session.set({ [PASSKEY_TRACE_KEY]: next });
  } catch {
    // Diagnostic trace must never affect passkey decisions.
  }
}

/** True when every listed credential explicitly requires a non-platform
 *  hardware transport (usb/nfc/ble/smart-card), so a locked vault skips prompting. */
function isHardwareOnlyAllow(allow: readonly { id: string; transports?: readonly string[] }[]): boolean {
  if (allow.length === 0) return false;
  return allow.every(
    (c) => Array.isArray(c.transports) && c.transports.length > 0 && !c.transports.includes('internal') && !c.transports.includes('hybrid'),
  );
}

/** The number of site passkeys in the copy, written at each pull and when a passkey is saved, so a
 *  locked extension knows whether a sign-in prompt can help. Not a secret. */
export const PASSKEY_COUNT_KEY = 'passkeyCount';

export interface StoredRequest {
  id: string;
  tabId: number;
  /** Chrome's id of the asking document; the answer goes to it alone. */
  documentId?: string;
  /** Asking frame id when non-zero, for browsers without `documentId` (Firefox). */
  frameId?: number;
  origin: string;
  /** Top-level tab origin when the request came from a cross-origin frame. */
  topOrigin?: string;
  /** True when the asking frame is cross-origin with its top-level document or an ancestor. */
  crossOrigin?: boolean;
  rpId: string;
  /** True when `rpId` is cross-origin and authorized via `https://<rpId>/.well-known/webauthn`. */
  relatedOrigin?: boolean;
  kind: PasskeyKind;
  options: WireCreateOptions | WireGetOptions;
  at: number;
  /** The background is saving its passkey and answers the tab itself. */
  saving?: boolean;
  /** The background fell back from the toolbar popup to a standalone window. */
  windowFallback?: boolean;
}

// ── The pure rules ───────────────────────────────────────────────────

export { isOurOrigin };

interface SenderContext {
  origin: string;
  topOrigin: string;
  frameId: number;
  crossOrigin: boolean;
  sameSite: boolean;
}

function parseAllowedOrigin(rawUrl: string | undefined): { url: URL; origin: string } | null {
  if (!rawUrl) return null;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) return null;
  if (isOurOrigin(url.origin)) return null;
  return { url, origin: url.origin };
}

function sameRegistrableDomain(aHost: string, bHost: string): boolean {
  if (parse(aHost).isIp || parse(bHost).isIp || /^\[.*\]$/.test(aHost) || /^\[.*\]$/.test(bHost)) return false;
  if (aHost === bHost) return true;
  const domain = getDomain(aHost, { allowPrivateDomains: true });
  return domain !== null && domain === getDomain(bHost, { allowPrivateDomains: true });
}

/**
 * The asking frame and its tab's top document, as the browser reports them: only
 * this extension's script, in a tab; an origin that is not opaque (a sandboxed
 * document's URL still looks normal) and equals its URL's; both https or
 * http://localhost and not ours; on Chrome an active document (not prerendered or cached).
 */
function senderContext(sender: Browser.runtime.MessageSender, chrome: boolean): SenderContext | null {
  const s = sender as Browser.runtime.MessageSender & { documentLifecycle?: string };
  if (!s.tab || s.tab.id == null || typeof s.frameId !== 'number' || s.frameId < 0 || s.id !== browser.runtime.id || !s.url) return null;
  if (chrome && s.documentLifecycle !== 'active') return null;
  const origin = s.origin;
  if (!origin || origin === 'null') return null;
  const frame = parseAllowedOrigin(s.url);
  if (!frame || frame.origin !== origin) return null;
  if (s.frameId === 0) {
    return { origin, topOrigin: origin, frameId: 0, crossOrigin: false, sameSite: true };
  }
  const top = parseAllowedOrigin(s.tab.url);
  if (!top) return null;
  const crossOrigin = top.origin !== origin;
  const sameSite = !crossOrigin || sameRegistrableDomain(frame.url.hostname.toLowerCase(), top.url.hostname.toLowerCase());
  return { origin, topOrigin: top.origin, frameId: s.frameId, crossOrigin, sameSite };
}

/**
 * The asking document's origin, or null. Only this extension's script, in the top
 * frame of a tab, and on Chrome an active document (not prerendered or cached),
 * with the origin rules of `senderContext`.
 */
export function senderOrigin(sender: Browser.runtime.MessageSender, chrome: boolean): string | null {
  const ctx = senderContext(sender, chrome);
  return ctx && ctx.frameId === 0 ? ctx.origin : null;
}

/**
 * The RP ID rule: the RP ID is the page's host, or a parent of it
 * that is still at or below the registrable domain, with private suffixes on
 * as `match.ts` reads them, so `github.io` is never an RP ID for
 * `me.github.io`. An IP address is never one.
 */
export function rpIdAllowed(rpId: string, host: string): boolean {
  if (!rpId || rpId !== rpId.toLowerCase() || rpId.endsWith('.')) return false;
  if (parse(rpId).isIp || parse(host).isIp || /^\[.*\]$/.test(host)) return false;
  if (rpId === host) return true;
  if (!host.endsWith(`.${rpId}`)) return false;
  const domain = getDomain(rpId, { allowPrivateDomains: true });
  return domain !== null && domain === getDomain(host, { allowPrivateDomains: true }) && rpId.endsWith(domain);
}

/** The RP ID a request asks for: its own, or the page's host. An empty
 *  string stands for omitted; domain matching is case-insensitive. */
export function requestRpId(kind: PasskeyKind, options: WireCreateOptions | WireGetOptions, origin: string): string | null {
  const host = new URL(origin).hostname.toLowerCase();
  const asked = kind === 'create' ? (options as WireCreateOptions).rp?.id : (options as WireGetOptions).rpId;
  const rpId = typeof asked === 'string' && asked.length > 0 ? asked.toLowerCase() : asked === undefined || asked === '' ? host : null;
  return typeof rpId === 'string' && rpIdAllowed(rpId, host) ? rpId : null;
}

/** The explicit RP ID string a request asked for (lowercased), or null when omitted/invalid. */
function explicitRpId(kind: PasskeyKind, options: WireCreateOptions | WireGetOptions): string | null {
  const asked = kind === 'create' ? (options as WireCreateOptions).rp?.id : (options as WireGetOptions).rpId;
  if (typeof asked !== 'string' || asked.length === 0) return null;
  const rpId = asked.toLowerCase();
  // A bare host name, the shape the authenticator stores: `tldts` reads a
  // domain out of `evil.example/x` or `site.example:443` too.
  if (!/^[a-z0-9.-]+$/.test(rpId)) return null;
  if (rpId.endsWith('.') || parse(rpId).isIp || /^\[.*\]$/.test(rpId)) return null;
  if (getDomain(rpId, { allowPrivateDomains: true }) === null) return null;
  return rpId;
}

const wellKnownCache = new Map<string, { origins: Set<string>; until: number }>();

/** Clear the in-memory `/.well-known/webauthn` cache (for tests). */
export function clearWellKnownCache(): void {
  wellKnownCache.clear();
}

async function defaultFetchWellKnown(rpId: string): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), WELL_KNOWN_TIMEOUT_MS);
  try {
    const res = await fetch(`https://${rpId}/.well-known/webauthn`, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
      headers: { accept: 'application/json' },
      signal: ctrl.signal,
    });
    // Server errors are transient: throw so callers do not cache a 30 s miss.
    if (res.status >= 500) throw new Error('well-known server error');
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > WELL_KNOWN_MAX_BYTES) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null;
    }
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch and parse W3C WebAuthn Level 3 Related Origin Requests for `rpId`.
 * Transient network/timeout/5xx errors are not cached as 30 s misses so an
 * immediate user retry can succeed.
 */
async function fetchRelatedOrigins(
  rpId: string,
  fetchJson?: (rpId: string) => Promise<unknown>,
  now = Date.now(),
): Promise<Set<string>> {
  const empty = new Set<string>();
  if (!rpId || rpId !== rpId.toLowerCase() || rpId.endsWith('.') || parse(rpId).isIp) return empty;
  if (getDomain(rpId, { allowPrivateDomains: true }) === null) return empty;
  // The well-known fetch leaves from the background with every host
  // allowed, so a name on the person's own network is never asked, as
  // `publicFetch.ts` refuses it for a clip.
  if (!/^[a-z0-9.-]+$/.test(rpId) || isPrivateHost(new URL(`https://${rpId}/`))) return empty;
  if (!fetchJson) {
    const cached = wellKnownCache.get(rpId);
    if (cached && cached.until > now) return cached.origins;
  }
  let raw: unknown;
  let transportFailed = false;
  try {
    raw = await (fetchJson ?? defaultFetchWellKnown)(rpId);
  } catch {
    raw = null;
    transportFailed = true;
  }
  const origins = parseWellKnownOrigins(raw);
  if (!fetchJson && !transportFailed) {
    if (wellKnownCache.size >= WELL_KNOWN_MAX_CACHE) {
      const oldest = wellKnownCache.keys().next().value;
      if (oldest !== undefined) wellKnownCache.delete(oldest);
    }
    wellKnownCache.set(rpId, { origins, until: now + (raw ? WELL_KNOWN_HIT_TTL_MS : WELL_KNOWN_MISS_TTL_MS) });
  }
  return origins;
}

function isHttpsNonIpOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    return u.protocol === 'https:' && u.origin === origin && !parse(u.hostname).isIp;
  } catch {
    return false;
  }
}

/** The stored passkeys a sign-in may use: the RP ID's, narrowed by
 *  `allowCredentials` when the site lists any. */
export function candidates<T extends Pick<SitePasskey, 'rpId' | 'credentialId'>>(stored: readonly T[], rpId: string, allow: readonly { id: string }[]): T[] {
  const ids = new Set(allow.map((a) => a.id));
  return stored.filter((p) => p.rpId === rpId && (ids.size === 0 || ids.has(p.credentialId)));
}

/** The stored passkey ids a create excludes: the site has one already. */
export function excluded(stored: readonly Pick<SitePasskey, 'rpId' | 'credentialId'>[], rpId: string, exclude: readonly { id: string }[]): boolean {
  const ids = new Set(exclude.map((e) => e.id));
  return stored.some((p) => p.rpId === rpId && ids.has(p.credentialId));
}

function wellFormed(msg: PasskeyRequestMessage): boolean {
  if (typeof msg.id !== 'string' || !/^[0-9a-f-]{36}$/.test(msg.id)) return false;
  const o = msg.options as Partial<WireCreateOptions & WireGetOptions> | null;
  if (!o || typeof o !== 'object' || typeof o.challenge !== 'string') return false;
  // The options (including long challenges such as Google's >2 KB protobuf
  // tokens) go into session storage as they came: a page cannot fill it.
  if (JSON.stringify(o).length > REQUEST_MAX_CHARS) return false;
  if (msg.kind === 'get') return Array.isArray(o.allowCredentials);
  // A user id the authenticator cannot hold (WebAuthn: 1 to 64 bytes) goes to the browser before any prompt.
  const userId = fromB64url(o.user?.id);
  return msg.kind === 'create' && !!o.rp && !!userId && userId.length >= 1 && userId.length <= 64 && Array.isArray(o.pubKeyCredParams) && Array.isArray(o.excludeCredentials);
}

// ── Session storage ──────────────────────────────────────────────────

async function readRequests(now: number): Promise<Record<string, StoredRequest>> {
  const all = ((await browser.storage.session.get(REQUESTS_KEY))[REQUESTS_KEY] as Record<string, StoredRequest> | undefined) ?? {};
  // A request lives 3 minutes at most.
  return Object.fromEntries(Object.entries(all).filter(([, r]) => now - r.at < REQUEST_MAX_MS));
}

/** Whether `tabId` currently holds an unexpired active passkey request. */
export async function hasActivePasskeyRequest(tabId: number, now = Date.now()): Promise<boolean> {
  const all = await readRequests(now);
  return Object.values(all).some((r) => r.tabId === tabId);
}

async function writeRequests(all: Record<string, StoredRequest>): Promise<void> {
  await browser.storage.session.set({ [REQUESTS_KEY]: all });
}

/** The names a hold is kept under: the origin, any distinct top-level origin,
 *  and the RP ID it asked for (an origin always has a scheme, an RP ID never),
 *  so another host or frame of the same site shares one budget. */
function siteNames(req: Pick<StoredRequest, 'origin' | 'rpId' | 'topOrigin'>): string[] {
  return req.topOrigin && req.topOrigin !== req.origin ? [req.origin, req.topOrigin, req.rpId] : [req.origin, req.rpId];
}

/** The names under `key` whose time has not passed. */
async function readHeld(key: string, now: number): Promise<Record<string, number>> {
  const all = ((await browser.storage.session.get(key))[key] as Record<string, number> | undefined) ?? {};
  return Object.fromEntries(Object.entries(all).filter(([, until]) => until > now));
}

async function isHeld(key: string, names: readonly string[], now: number): Promise<boolean> {
  const held = await readHeld(key, now);
  return names.some((n) => held[n] !== undefined);
}

async function hold(key: string, names: readonly string[], now: number): Promise<void> {
  const held = await readHeld(key, now);
  for (const n of names) held[n] = now + COOLDOWN_MS;
  await browser.storage.session.set({ [key]: held });
}

/** One abort is free; a second within the cooldown time holds the site as a
 *  dismissal does. */
async function strike(key: string, names: readonly string[], now: number): Promise<void> {
  await hold((await isHeld(key, names, now)) ? COOLDOWN_KEY : key, names, now);
}

interface RetryEntry {
  until: number;
  count: number;
  fingerprint: string;
}

function retryKeyOf(origin: string, rpId: string): string {
  return `${origin}\0${rpId}`;
}

/** The exact credential query of a request, so a dismiss-retry only matches
 *  the same query (0 new bits leaked). The sorted id list itself, not a hash
 *  of it: a short hash can be matched by a different list made for it. */
function requestFingerprint(kind: PasskeyKind, options: WireCreateOptions | WireGetOptions): string {
  if (kind === 'create') return 'create';
  return `get:${JSON.stringify((options as WireGetOptions).allowCredentials.map((c) => c.id).sort())}`;
}

async function readRetries(now: number): Promise<Record<string, RetryEntry>> {
  const all = ((await browser.storage.session.get(RETRY_KEY))[RETRY_KEY] as Record<string, RetryEntry> | undefined) ?? {};
  return Object.fromEntries(Object.entries(all).filter(([, e]) => e && e.until > now));
}

async function clearRetriesFor(names: readonly string[], now: number): Promise<void> {
  const all = await readRetries(now);
  let changed = false;
  for (const key of Object.keys(all)) {
    const [origin, rpId] = key.split('\0');
    if ((origin && names.includes(origin)) || (rpId && names.includes(rpId))) {
      delete all[key];
      changed = true;
    }
  }
  if (changed) await browser.storage.session.set({ [RETRY_KEY]: all });
}

/** Remove `names` from each hold map: after the person approves a save or
 *  sign-in in our own popup, they are never locked out of that site on their
 *  next try. */
async function clearHolds(keys: readonly string[], names: readonly string[], now: number): Promise<void> {
  const patch: Record<string, Record<string, number>> = {};
  for (const key of keys) {
    const held = await readHeld(key, now);
    let changed = false;
    for (const n of names) {
      if (n in held) {
        delete held[n];
        changed = true;
      }
    }
    if (changed) patch[key] = held;
  }
  if (Object.keys(patch).length) await browser.storage.session.set(patch);
  await clearRetriesFor(names, now);
}

/** Drop every no-match hold after a fresh unlock so newly pulled passkeys
 *  are offered at once. */
export function clearNoMatchHolds(): Promise<void> {
  return serial(async () => {
    await browser.storage.session.set({ [NO_MATCH_KEY]: {} });
  });
}

/**
 * Clear passkey holds for a tab's site when the user explicitly opens our
 * extension popup on that tab (a page cannot open the normal popup), so a
 * person who dismissed or fell back by mistake is never locked out for 60 s.
 */
export function clearSiteHoldsForOrigin(origin: string, now = Date.now()): Promise<void> {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return Promise.resolve();
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === 'localhost')) return Promise.resolve();
  const host = u.hostname.toLowerCase();
  const domain = getDomain(host, { allowPrivateDomains: true });
  const names = new Set<string>([u.origin, host]);
  if (domain) names.add(domain);
  for (const [rpId, entry] of wellKnownCache) {
    if (entry.origins.has(u.origin)) names.add(rpId);
    // Drop cached misses for this site so a manual popup open lets the next try re-fetch.
    if (entry.origins.size === 0 && (names.has(rpId) || (domain && (rpId === domain || rpId.endsWith(`.${domain}`))))) {
      wellKnownCache.delete(rpId);
    }
  }
  return serial(async () => {
    const keys = [COOLDOWN_KEY, ABORTED_KEY, NO_MATCH_KEY, SIGN_IN_KEY, PASSIVE_CREATE_KEY];
    const patch: Record<string, Record<string, number>> = {};
    for (const key of keys) {
      const held = await readHeld(key, now);
      let changed = false;
      for (const name of Object.keys(held)) {
        if (names.has(name) || (domain && (name === domain || name.endsWith(`.${domain}`)))) {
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
  });
}

/** One change to the stored requests at a time, in this context. */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = chain.then(task);
  chain = next.catch(() => undefined);
  return next;
}

/** The request the popup was opened for, or null when it is gone or old. */
export async function readRequest(id: string, now = Date.now()): Promise<StoredRequest | null> {
  return (await readRequests(now))[id] ?? null;
}

/** Mark a request as having fallen back to a standalone popup window so any
 *  late-mounting toolbar popup closes silently instead of cancelling it. */
export function markWindowFallback(id: string, now = Date.now()): Promise<boolean> {
  return serial(async () => {
    const all = await readRequests(now);
    const req = all[id];
    if (!req) return false;
    all[id] = { ...req, windowFallback: true };
    await writeRequests(all);
    return true;
  });
}

export type FinishDismiss = boolean | 'close' | 'unmounted';

async function finishRequestInner(id: string, dismissed: FinishDismiss, now: number, approved: boolean): Promise<StoredRequest | null> {
  const all = await readRequests(now);
  const req = all[id] ?? null;
  if (!req || (dismissed && req.saving)) return null;
  delete all[id];
  await restorePopup(req.tabId);
  await writeRequests(all);
  if (dismissed === true) {
    await hold(COOLDOWN_KEY, siteNames(req), now);
    await clearRetriesFor(siteNames(req), now);
  } else if (dismissed === 'close') {
    const retries = await readRetries(now);
    const rk = retryKeyOf(req.origin, req.rpId);
    const fp = requestFingerprint(req.kind, req.options);
    const prev = retries[rk];
    const nextCount = prev && prev.fingerprint === fp ? prev.count + 1 : 1;
    if (nextCount > MAX_DISMISS_RETRIES) {
      delete retries[rk];
      await browser.storage.session.set({ [RETRY_KEY]: retries });
      await hold(COOLDOWN_KEY, siteNames(req), now);
    } else {
      retries[rk] = { until: now + COOLDOWN_MS, count: nextCount, fingerprint: fp };
      await browser.storage.session.set({ [RETRY_KEY]: retries });
    }
  } else if (dismissed === 'unmounted') {
    // The prompt never mounted: let the user immediately retry the exact same
    // sign-in query (0 new bits leaked) without starting any cooldown.
    if (req.kind === 'get') {
      const retries = await readRetries(now);
      const rk = retryKeyOf(req.origin, req.rpId);
      const fp = requestFingerprint(req.kind, req.options);
      const prev = retries[rk];
      retries[rk] = { until: now + COOLDOWN_MS, count: prev && prev.fingerprint === fp ? prev.count : 0, fingerprint: fp };
      await browser.storage.session.set({ [RETRY_KEY]: retries });
    }
  } else if (approved) {
    await clearHolds([COOLDOWN_KEY, ABORTED_KEY, NO_MATCH_KEY, SIGN_IN_KEY, PASSIVE_CREATE_KEY], siteNames(req), now);
  }
  return req;
}

/** Forget a request. `dismissed = true` (explicit "Use another passkey app")
 *  starts the origin's 60 s cooldown. `dismissed = 'close'` (popup lost focus
 *  or closed without choosing) allows up to 3 immediate retries of the exact
 *  same request before cooldown. A dismissal leaves a request alone while its
 *  passkey is being saved: the save answers it. An approved save or sign-in
 *  clears that site's holds. */
export function finishRequest(id: string, dismissed: FinishDismiss, now = Date.now(), approved = false): Promise<StoredRequest | null> {
  return serial(() => finishRequestInner(id, dismissed, now, approved));
}

/** Forget every request of a tab: its page went away. */
export function dropTabRequests(tabId: number): Promise<void> {
  return serial(async () => {
    const all = await readRequests(Date.now());
    const kept = Object.fromEntries(Object.entries(all).filter(([, r]) => r.tabId !== tabId));
    if (Object.keys(kept).length === Object.keys(all).length) return;
    await writeRequests(kept);
    await restorePopup(tabId);
  });
}

/** On Firefox (no `documentId`), drop a tab's requests only when the tab's top
 *  URL actually navigates to a different origin, so SPA route/loading updates
 *  (e.g. `accounts.google.com`) never kill a live passkey prompt mid-open. */
export function dropTabRequestsForOriginChange(tabId: number, newUrl: string, now = Date.now()): Promise<void> {
  const next = parseAllowedOrigin(newUrl);
  return serial(async () => {
    const all = await readRequests(now);
    const dropped: StoredRequest[] = [];
    const kept: Record<string, StoredRequest> = {};
    for (const [key, req] of Object.entries(all)) {
      if (req.tabId === tabId) {
        const expectedTop = req.topOrigin ?? req.origin;
        if (!next || next.origin !== expectedTop) {
          dropped.push(req);
          continue;
        }
      }
      kept[key] = req;
    }
    if (!dropped.length) return;
    await writeRequests(kept);
    for (const req of dropped) await clearRetriesFor(siteNames(req), now);
    await restorePopup(tabId);
  });
}

/** The answer to the asking document, sent by whoever holds it (the popup,
 *  or the background when the popup went away without one). */
export async function answerTab(req: StoredRequest, result: PasskeyResult): Promise<void> {
  const msg: PasskeyAnswerMessage = { type: 'passkey-answer', id: req.id, result };
  const target = req.documentId ? { documentId: req.documentId } : { frameId: req.frameId ?? 0 };
  await browser.tabs.sendMessage(req.tabId, msg, target as never).catch(() => undefined);
}

// ── The door ─────────────────────────────────────────────────────────

export interface DoorDeps {
  /** Chrome or Edge: the sender carries `documentLifecycle` and `documentId`. */
  chrome: boolean;
  /** The connection's logins scope; false when not connected. */
  logins: () => Promise<boolean>;
  /** The "Offer passkeys" setting (P29). */
  offer: () => Promise<boolean>;
  /** The tab is the active one of a focused window. */
  inFront: (tab: Browser.tabs.Tab) => Promise<boolean>;
  /** Every site passkey the extension holds (copy and pending store), or
   *  null while locked. */
  passkeys: () => Promise<Pick<SitePasskey, 'rpId' | 'credentialId'>[] | null>;
  /** Optional bounded refresh when an unlocked sign-in finds no cached match
   *  yet (a passkey saved in another browser or device). */
  refresh?: () => Promise<void>;
  /** Optional fetcher for `https://<rpId>/.well-known/webauthn` (for tests). */
  fetchWellKnown?: (rpId: string) => Promise<unknown>;
  /** The count written at the last pull, for a locked extension. */
  count: () => Promise<number>;
  openPrompt: (req: StoredRequest, tab: Browser.tabs.Tab) => void;
  now: () => number;
}

/** Aborts that arrived while `onPasskeyRequest` was still awaiting (for
 *  example during an unlocked miss refresh), so the request never opens a
 *  prompt after the page already ended its call. */
const abortedInFlight = new Map<string, { tabId: number; at: number }>();

function pruneAbortedInFlight(now: number): void {
  for (const [key, entry] of abortedInFlight) {
    if (now - entry.at >= REQUEST_MAX_MS) abortedInFlight.delete(key);
  }
}

function consumeAbortedInFlight(id: string, tabId: number, now: number): boolean {
  pruneAbortedInFlight(now);
  const entry = abortedInFlight.get(id);
  if (!entry || entry.tabId !== tabId) return false;
  abortedInFlight.delete(id);
  return true;
}

/**
 * A request from the relay. `fallback` sends the page to the browser's own
 * prompt at once; `prompt` means the popup will answer.
 */
export function onPasskeyRequest(msg: PasskeyRequestMessage, sender: Browser.runtime.MessageSender, deps: DoorDeps): Promise<DoorReply> {
  const fallback: DoorReply = { kind: 'fallback' };
  const ctx = senderContext(sender, deps.chrome);
  const tab = sender.tab;
  if (!ctx || !tab || tab.id == null || !wellFormed(msg)) return Promise.resolve(fallback);
  // Before the queue: subframes always require a live user click; top-frame
  // requests without transient activation only proceed from an active tab
  // whose document is visible and focused (and for create, had prior user
  // interaction), so background, hidden and framed pages never fill the queue.
  if (ctx.frameId > 0 && msg.active !== true) return Promise.resolve(fallback);
  if (msg.kind === 'create' && msg.active !== true && (msg.hasBeenActive !== true || tab.active !== true || msg.visible !== true || msg.focused !== true)) {
    return Promise.resolve(fallback);
  }
  if (msg.kind === 'get' && msg.active !== true && (tab.active !== true || msg.visible !== true || msg.focused !== true)) {
    return Promise.resolve(fallback);
  }
  const { origin, topOrigin, frameId, sameSite } = ctx;
  const crossOrigin = ctx.crossOrigin || msg.sameOriginWithAncestors === false;
  const tabId = tab.id;
  return serial(async () => {
    const now = deps.now();
    const fail = async (reason: string): Promise<DoorReply> => {
      await recordTrace(msg.kind, topOrigin, 'fallback', reason, now);
      return fallback;
    };
    if (consumeAbortedInFlight(msg.id, tabId, now)) return fail('aborted_before_start');
    if (!(await deps.logins()) || !(await deps.offer())) return fail('disabled');
    if (!(await deps.inFront(tab))) return fail('not_in_front');
    const documentId = deps.chrome ? (sender as { documentId?: string }).documentId : undefined;
    const requests = await readRequests(now);
    // One request per tab. Evict only a stale non-saving request from the SAME
    // frame whose document navigated away (`documentId` changed); never let one
    // frame evict a live prompt or in-flight save in a sibling frame.
    for (const [key, r] of Object.entries(requests)) {
      if (r.tabId === tabId && !r.saving && (r.frameId ?? 0) === frameId && documentId && r.documentId && r.documentId !== documentId) {
        delete requests[key];
        await clearRetriesFor(siteNames(r), now);
      }
    }
    if (Object.values(requests).some((r) => r.tabId === tabId)) return fail('tab_busy');
    let rpId = requestRpId(msg.kind, msg.options, origin);
    let relatedOrigin = false;
    let wellKnownOrigins: Set<string> | null = null;
    let preloadedPasskeys: Pick<SitePasskey, 'rpId' | 'credentialId'>[] | null | undefined;
    // Until the RP's well-known file authorizes the caller, a hold or strike lands
    // on the caller alone (the top origin for a cross-site frame), never on an RP
    // ID the page merely named.
    const unverifiedCallerNames = ctx.crossOrigin && !sameSite ? [topOrigin] : [origin];
    if (!rpId) {
      const candidate = explicitRpId(msg.kind, msg.options);
      if (!candidate || !isHttpsNonIpOrigin(origin)) return fail('rp_denied');
      const candidateNames = siteNames({ origin, topOrigin, rpId: candidate });
      if (await isHeld(COOLDOWN_KEY, candidateNames, now)) return fail('held_cooldown');
      if (msg.kind === 'create' && msg.active !== true && (await isHeld(PASSIVE_CREATE_KEY, candidateNames, now))) return fail('held_passive_create');
      if (msg.kind === 'get') {
        if (await isHeld(NO_MATCH_KEY, candidateNames, now)) return fail('held_no_match');
        if (await isHeld(ABORTED_KEY, candidateNames, now)) return fail('held_aborted');
        if (await isHeld(SIGN_IN_KEY, candidateNames, now)) {
          const retries = await readRetries(now);
          const entry = retries[retryKeyOf(origin, candidate)];
          if (!entry || entry.fingerprint !== requestFingerprint(msg.kind, msg.options)) return fail('held_sign_in');
        }
        // Only contact `/.well-known/webauthn` on sign-in when we could actually
        // have a passkey for `candidate`, avoiding pings to unrelated domains.
        preloadedPasskeys = await deps.passkeys();
        const allow = (msg.options as WireGetOptions).allowCredentials;
        if (preloadedPasskeys === null) {
          if ((await deps.count()) === 0) return fail('locked_empty');
          if (isHardwareOnlyAllow(allow)) return fail('hardware_only_locked');
        } else if (candidates(preloadedPasskeys, candidate, allow).length === 0) {
          if (deps.refresh) {
            await deps.refresh().catch(() => undefined);
            if (consumeAbortedInFlight(msg.id, tabId, deps.now())) {
              await strike(ABORTED_KEY, unverifiedCallerNames, deps.now());
              return fail('aborted_refresh');
            }
            preloadedPasskeys = await deps.passkeys();
          }
          if (preloadedPasskeys === null || candidates(preloadedPasskeys, candidate, allow).length === 0) {
            await hold(NO_MATCH_KEY, unverifiedCallerNames, now);
            return fail('no_match');
          }
        }
      }
      wellKnownOrigins = await fetchRelatedOrigins(candidate, deps.fetchWellKnown, now);
      if (!wellKnownOrigins.has(origin)) {
        // Hold the caller origin on unauthorized `get` too so match vs no-match
        // cannot be probed repeatedly across arbitrary unverified RP IDs.
        if (msg.kind === 'get') await hold(NO_MATCH_KEY, unverifiedCallerNames, now);
        return fail('ror_denied');
      }
      rpId = candidate;
      relatedOrigin = true;
    }
    const names = siteNames({ origin, topOrigin, rpId });
    if (await isHeld(COOLDOWN_KEY, names, now)) return fail('held_cooldown');
    if (msg.kind === 'create') {
      if (msg.active !== true && (await isHeld(PASSIVE_CREATE_KEY, names, now))) return fail('held_passive_create');
      // WebAuthn Level 3: an empty pubKeyCredParams defaults to ES256 and RS256.
      const params = (msg.options as WireCreateOptions).pubKeyCredParams;
      if (params.length > 0 && !params.some((p) => p?.type === 'public-key' && p.alg === ES256)) return fail('alg_unsupported');
    }
    if (msg.kind === 'get') {
      // A page can post to the relay without calling the browser, and reads
      // a prompt it then aborts as a match. So a site gets one answer a
      // minute of either kind: after a "none of these" or an abort, a
      // sign-in there answers the same for a match, before the Vault is read.
      // An accidental popup close allows bounded retries of the exact same
      // query (0 new bits leaked).
      if (await isHeld(NO_MATCH_KEY, names, now)) return fail('held_no_match');
      if (await isHeld(ABORTED_KEY, names, now)) return fail('held_aborted');
      if (await isHeld(SIGN_IN_KEY, names, now)) {
        const retries = await readRetries(now);
        const entry = retries[retryKeyOf(origin, rpId)];
        if (!entry || entry.fingerprint !== requestFingerprint(msg.kind, msg.options)) return fail('held_sign_in');
      }
      const allow = (msg.options as WireGetOptions).allowCredentials;
      let stored = preloadedPasskeys !== undefined ? preloadedPasskeys : await deps.passkeys();
      if (stored === null) {
        if ((await deps.count()) === 0) return fail('locked_empty');
        if (isHardwareOnlyAllow(allow)) return fail('hardware_only_locked');
      } else if (candidates(stored, rpId, allow).length === 0) {
        if (deps.refresh) {
          await deps.refresh().catch(() => undefined);
          if (consumeAbortedInFlight(msg.id, tabId, deps.now())) {
            await strike(ABORTED_KEY, names, deps.now());
            return fail('aborted_refresh');
          }
          stored = await deps.passkeys();
        }
        if (stored === null || candidates(stored, rpId, allow).length === 0) {
          await hold(NO_MATCH_KEY, ctx.crossOrigin && !sameSite ? [topOrigin] : names, now);
          return fail('no_match');
        }
      }
    }
    // A cross-site iframe (e.g. thinkorswim embedding Schwab) is allowed only
    // when the RP's own `/.well-known/webauthn` explicitly authorizes the top
    // origin too, so an untrusted site can never frame a bank's login widget.
    if (ctx.crossOrigin && !sameSite) {
      if (!isHttpsNonIpOrigin(topOrigin)) {
        if (msg.kind === 'get') await hold(NO_MATCH_KEY, [topOrigin], now);
        return fail('untrusted_frame');
      }
      const origins = wellKnownOrigins ?? (await fetchRelatedOrigins(rpId, deps.fetchWellKnown, now));
      if (!origins.has(topOrigin)) {
        if (msg.kind === 'get') await hold(NO_MATCH_KEY, [topOrigin], now);
        return fail('untrusted_frame');
      }
    }
    if (consumeAbortedInFlight(msg.id, tabId, deps.now())) {
      await strike(ABORTED_KEY, names, deps.now());
      return fail('aborted_late');
    }
    // Re-read requests after any async refresh so we never overwrite a
    // concurrent finishRequest from another popup.
    const latest = await readRequests(deps.now());
    for (const [key, r] of Object.entries(latest)) {
      if (r.tabId === tabId && !r.saving && (r.frameId ?? 0) === frameId && documentId && r.documentId && r.documentId !== documentId) {
        delete latest[key];
        await clearRetriesFor(siteNames(r), deps.now());
      }
    }
    if (Object.values(latest).some((r) => r.tabId === tabId)) return fail('tab_busy');
    const req: StoredRequest = {
      id: msg.id,
      tabId,
      ...(documentId ? { documentId } : {}),
      ...(frameId > 0 ? { frameId } : {}),
      origin,
      ...(crossOrigin ? { crossOrigin: true, topOrigin } : {}),
      rpId,
      ...(relatedOrigin ? { relatedOrigin: true } : {}),
      kind: msg.kind,
      options: msg.options,
      at: now,
    };
    await writeRequests({ ...latest, [req.id]: req });
    // The answer of a sign-in is given here, however the prompt ends: the
    // site's next sign-in within the minute goes to the browser's prompt
    // unless the user simply closed our visible popup and retries the exact
    // same request.
    if (msg.kind === 'get') await hold(SIGN_IN_KEY, names, now);
    if (msg.kind === 'create' && msg.active !== true) await hold(PASSIVE_CREATE_KEY, names, now);
    await recordTrace(msg.kind, topOrigin, 'prompt', 'prompt_opened', now);
    deps.openPrompt(req, tab);
    return { kind: 'prompt' } satisfies DoorReply;
  });
}

const ABORT_ID_RE = /^[0-9a-f-]{36}$/i;

/**
 * The page aborted its call: the request goes, the popup closes, and the site's
 * sign-ins are held for the cooldown. A create stays free after one abort (pages
 * end calls for their own reasons); a second abort within the cooldown holds it
 * too, so a page cannot open the prompt again and again.
 */
export async function onPasskeyAbort(id: unknown, sender: Browser.runtime.MessageSender, now = Date.now()): Promise<void> {
  if (typeof id !== 'string' || !ABORT_ID_RE.test(id) || sender.id !== browser.runtime.id || sender.tab?.id == null) return;
  const tabId = sender.tab.id;
  pruneAbortedInFlight(now);
  abortedInFlight.set(id, { tabId, at: now });
  await serial(async () => {
    // Runs strictly after any in-flight onPasskeyRequest (including writeRequests):
    // either onPasskeyRequest already consumed the abort and returned fallback,
    // or the request was stored and we remove it and record the strike here.
    abortedInFlight.delete(id);
    const all = await readRequests(now);
    const req = all[id] ?? null;
    if (!req || req.tabId !== tabId) return;
    if (!(await finishRequestInner(id, false, now, false))) return;
    await clearRetriesFor(siteNames(req), now);
    await strike(ABORTED_KEY, siteNames(req), now);
  });
}

/** The asking document unloaded (`pagehide`): remove its pending request
 *  without counting it as a page-script `AbortController` strike. `SIGN_IN_KEY`
 *  stays armed for `get`, preserving the one-prompt-per-minute reload bound. */
export async function onPasskeyUnload(id: unknown, sender: Browser.runtime.MessageSender, now = Date.now()): Promise<void> {
  if (typeof id !== 'string' || !ABORT_ID_RE.test(id) || sender.id !== browser.runtime.id || sender.tab?.id == null) return;
  const tabId = sender.tab.id;
  const frameId = sender.frameId ?? 0;
  const documentId = (sender as { documentId?: string }).documentId;
  await serial(async () => {
    const all = await readRequests(now);
    const req = all[id] ?? null;
    if (!req || req.tabId !== tabId || (req.frameId ?? 0) !== frameId) return;
    if (req.documentId && documentId && req.documentId !== documentId) return;
    await finishRequestInner(id, false, now, false);
    await clearRetriesFor(siteNames(req), now);
  });
}

/** The page asks whether a platform passkey can be made: yes while this
 *  extension would offer one there, never to a cross-site frame. */
export async function onUvpaQuery(sender: Browser.runtime.MessageSender, deps: Pick<DoorDeps, 'chrome' | 'logins' | 'offer'>): Promise<{ available: boolean }> {
  const ctx = senderContext(sender, deps.chrome);
  if (!ctx || !ctx.sameSite) return { available: false };
  return { available: (await deps.logins()) && (await deps.offer()) };
}

/** The popup's port for one request closed: closing a visible prompt cancels
 *  the WebAuthn call (`NotAllowedError`) so the browser's native QR/security-
 *  key dialog does not hijack the page, and allows bounded retries of the same
 *  request. When the popup never mounted (`dismissed = false`), it falls back
 *  to the browser without cooldown and lets the exact same sign-in retry. */
export async function onPromptGone(id: string, dismissed = true, now = Date.now()): Promise<void> {
  const req = await finishRequest(id, dismissed ? 'close' : 'unmounted', now);
  if (req) {
    if (!dismissed) await recordTrace(req.kind, req.topOrigin ?? req.origin, 'fallback', 'prompt_unmounted', now);
    await answerTab(req, dismissed ? { kind: 'error', name: 'NotAllowedError' } : { kind: 'fallback', waitFocus: false });
  }
}

/** The toolbar popup opens on a request through a per-tab popup page; it
 *  goes back to the plain popup as soon as that page has read it, and when
 *  the request ends any other way. */
export async function restorePopup(tabId: number): Promise<void> {
  try {
    const popup = browser.runtime.getManifest().action?.default_popup ?? 'popup.html';
    await browser.action.setPopup({ tabId, popup });
  } catch {
    // A tab that is gone, or no action API: nothing to restore.
  }
}

// ── Saving a passkey (P24) ───────────────────────────────────────────

/** Take a request for its save: from now on a closed popup is no
 *  dismissal. Null when it is gone (answered, aborted, or dismissed first). */
function claimForSave(id: string, now = Date.now()): Promise<StoredRequest | null> {
  return serial(async () => {
    const all = await readRequests(now);
    const req = all[id];
    if (!req || req.saving || req.kind !== 'create') return null;
    all[id] = { ...req, saving: true };
    await writeRequests(all);
    return all[id]!;
  });
}

/**
 * The popup's Save, run in the background so a popup that closes (a toolbar
 * popup closes when it loses focus) changes nothing: the row is posted, and
 * the tab gets the credential only once the row is on the server, else the
 * browser's own prompt. A request that is gone is not saved at all.
 */
export async function savePasskeyFor<R extends { state: string }>(id: string, credential: PasskeyResult, save: () => Promise<R>, failed: R): Promise<R> {
  const req = await claimForSave(id);
  if (!req) return failed;
  let result = failed;
  try {
    result = await save();
  } finally {
    const sent = result.state === 'sent';
    // Clear the request and site holds before answering the page so a site
    // that immediately authenticates or navigates never races with cleanup.
    await finishRequest(id, false, Date.now(), sent).catch(() => undefined);
    await answerTab(req, sent ? credential : { kind: 'fallback' });
  }
  return result;
}

/** The port name the popup opens for a request. */
export const PROMPT_PORT = 'passkey-prompt:';

// ── The two content scripts ──────────────────────────────────────────

export { injectPasskeyScriptsIntoOpenTabs, passkeyScriptsWanted, syncPasskeyScripts } from './passkeyScripts';
