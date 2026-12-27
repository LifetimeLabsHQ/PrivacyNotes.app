// Bind each request to the browser sender and check the top origin for
// embedded frames. Page-supplied identity cannot authorize a passkey.
// The popup answers the tab directly to survive worker suspension.
import { browser, type Browser } from 'wxt/browser';
import { getDomain, parse } from 'tldts';
import type { SitePasskey } from '@notes/shared/extension';
import {
  COOLDOWN_MS,
  ES256,
  ES384,
  fromB64url,
  isOurOrigin,
  PASSKEY_SKIPS,
  PASSKEY_TRACE_KEY,
  REQUEST_MAX_CHARS,
  REQUEST_MAX_MS,
  type DoorReply,
  type PasskeyAnswerMessage,
  type PasskeyKind,
  type PasskeyRequestMessage,
  type PasskeyResult,
  type PasskeySkipMessage,
  type PasskeyTraceReason,
  type WireCreateOptions,
  type WireGetOptions,
} from './passkeyWire';
import { recordPasskeyTrace } from './passkeyDiag';
import {
  ABORTED_CREATE_KEY,
  ABORTED_KEY,
  checkHolds,
  clearHoldsPatch,
  clearRetriesFor,
  clearSiteHoldsInner,
  COOLDOWN_KEY,
  hold,
  MAX_DISMISS_RETRIES,
  NO_MATCH_KEY,
  PASSIVE_CREATE_KEY,
  pruneRetriesFor,
  readHeld,
  readRetries,
  requestFingerprint,
  RETRY_KEY,
  retryKeyOf,
  ROR_TRANSIENT_KEY,
  SIGN_IN_KEY,
  siteNames,
  strike,
  strikeTo,
} from './passkeyHolds';
import { clearWellKnownCache, fetchRelatedOrigins, fetchRelatedOriginsDetail } from './passkeyWellKnown';

export { clearWellKnownCache, fetchRelatedOrigins, PASSKEY_TRACE_KEY, recordPasskeyTrace };

export const REQUESTS_KEY = 'passkeyRequests';

/** A diagnostic never enters the prompt queue or affects a site's holds. */
export async function onPasskeySkip(msg: PasskeySkipMessage, sender: Browser.runtime.MessageSender, deps: DoorDeps): Promise<void> {
  if ((msg.kind !== 'create' && msg.kind !== 'get') || !PASSKEY_SKIPS.includes(msg.reason)) return;
  const ctx = senderContext(sender, deps.chrome);
  if (!ctx || !(await deps.logins()) || !(await deps.offer()) || await deps.excluded?.(ctx.origin, ctx.topOrigin)) return;
  await recordPasskeyTrace(msg.kind, ctx.topOrigin, 'fallback', msg.reason, deps.now());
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
  /** Owning window id so fallback from a standalone popup refocuses the site's window. */
  windowId?: number;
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
  /** Verified related origins from `/.well-known/webauthn` (for hold cleanup when uncached). */
  relatedOrigins?: string[];
  passiveCreate?: boolean;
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

export function parseAllowedOrigin(rawUrl: string | undefined): { url: URL; origin: string } | null {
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

// A different origin may still belong to the same site. Only confirmed
// intermediate sites qualify for the sign-in grace (extensionPasskeyParity.test.ts).
export function sameSiteChain(ctx: SenderContext, mixed: boolean, intermediate?: string[]): boolean {
  if (!ctx.sameSite || !mixed) return ctx.sameSite;
  if (!intermediate || (!intermediate.length && !ctx.crossOrigin)) return false;
  const host = new URL(ctx.origin).hostname;
  return intermediate.every((origin) => {
    const frame = parseAllowedOrigin(origin);
    return frame !== null && sameRegistrableDomain(host, frame.url.hostname);
  });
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
export function senderContext(sender: Browser.runtime.MessageSender, chrome: boolean): SenderContext | null {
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
export function explicitRpId(kind: PasskeyKind, options: WireCreateOptions | WireGetOptions): string | null {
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

export function isHttpsNonIpOrigin(origin: string): boolean {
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

function validateOptions(msg: PasskeyRequestMessage): 'ok' | 'malformed_options' | 'bad_user_id' {
  if (typeof msg.id !== 'string' || !/^[0-9a-f-]{36}$/.test(msg.id)) return 'malformed_options';
  const o = msg.options as Partial<WireCreateOptions & WireGetOptions> | null;
  if (!o || typeof o !== 'object' || typeof o.challenge !== 'string') return 'malformed_options';
  if (JSON.stringify(o).length > REQUEST_MAX_CHARS) return 'malformed_options';
  if (msg.kind === 'get') return Array.isArray(o.allowCredentials) ? 'ok' : 'malformed_options';
  if (msg.kind !== 'create' || !o.rp || !Array.isArray(o.pubKeyCredParams) || !Array.isArray(o.excludeCredentials)) {
    return 'malformed_options';
  }
  // A user id the authenticator cannot hold (WebAuthn: 1 to 64 bytes) goes to the browser before any prompt.
  const userId = fromB64url(o.user?.id);
  return userId && userId.length >= 1 && userId.length <= 64 ? 'ok' : 'bad_user_id';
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

/** Count of unexpired active passkey requests (for secret-free diagnostics). */
export async function activePasskeyRequestCount(now = Date.now()): Promise<number> {
  return Object.keys(await readRequests(now)).length;
}

async function writeRequests(all: Record<string, StoredRequest>): Promise<void> {
  await browser.storage.session.set({ [REQUESTS_KEY]: all });
}

/** Drop every no-match hold after a fresh unlock so newly pulled passkeys
 *  are offered at once. */
export function clearNoMatchHolds(): Promise<void> {
  return serial(async () => {
    await browser.storage.session.set({ [NO_MATCH_KEY]: {} });
  });
}

/** Clear passkey holds for a tab's site when the user explicitly opens our popup. */
export function clearSiteHoldsForOrigin(origin: string, now = Date.now()): Promise<void> {
  return serial(() => clearSiteHoldsInner(origin, now));
}

/** One change to the stored requests at a time, in this context. */
let chain: Promise<unknown> = Promise.resolve();
export function serial<T>(task: () => Promise<T>): Promise<T> {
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
  const patch: Record<string, unknown> = { [REQUESTS_KEY]: all };
  let traceReason: PasskeyTraceReason | null = null;
  let traceOutcome: 'fallback' | 'done' = 'fallback';
  if (dismissed === true) {
    const held = await readHeld(COOLDOWN_KEY, now);
    for (const n of siteNames(req)) held[n] = now + COOLDOWN_MS;
    patch[COOLDOWN_KEY] = held;
    const retries = await readRetries(now);
    if (pruneRetriesFor(retries, siteNames(req))) patch[RETRY_KEY] = retries;
    traceReason = 'prompt_dismissed';
  } else if (dismissed === 'close') {
    const retries = await readRetries(now);
    const rk = retryKeyOf(req.origin, req.rpId);
    const fp = requestFingerprint(req.kind, req.options);
    const prev = retries[rk];
    const nextCount = prev && prev.fingerprint === fp ? prev.count + 1 : 1;
    if (nextCount > MAX_DISMISS_RETRIES) {
      delete retries[rk];
      patch[RETRY_KEY] = retries;
      const held = await readHeld(COOLDOWN_KEY, now);
      for (const n of siteNames(req)) held[n] = now + COOLDOWN_MS;
      patch[COOLDOWN_KEY] = held;
      traceReason = 'prompt_closed_cooldown';
    } else {
      retries[rk] = { until: now + COOLDOWN_MS, count: nextCount, fingerprint: fp };
      patch[RETRY_KEY] = retries;
      traceReason = 'prompt_closed';
    }
  } else if (dismissed === 'unmounted') {
    if (req.passiveCreate) {
      const held = await readHeld(PASSIVE_CREATE_KEY, now);
      for (const name of siteNames(req)) {
        if (held[name] === req.at + COOLDOWN_MS) delete held[name];
      }
      patch[PASSIVE_CREATE_KEY] = held;
    }
    if (req.kind === 'get') {
      const retries = await readRetries(now);
      const rk = retryKeyOf(req.origin, req.rpId);
      const fp = requestFingerprint(req.kind, req.options);
      const prev = retries[rk];
      retries[rk] = { until: now + COOLDOWN_MS, count: prev && prev.fingerprint === fp ? prev.count : 0, fingerprint: fp };
      patch[RETRY_KEY] = retries;
    }
  } else if (approved) {
    Object.assign(patch, await clearHoldsPatch(siteNames(req), now, req.kind === 'create' ? req.rpId : undefined, req.relatedOrigins));
    if (req.kind === 'get') {
      traceReason = 'use_asserted';
      traceOutcome = 'done';
    }
  }
  // Single atomic session write so popup teardown cannot drop RETRY_KEY after deleting REQUESTS_KEY.
  await browser.storage.session.set(patch);
  await restorePopup(req.tabId);
  if (traceReason) void recordPasskeyTrace(req.kind, req.topOrigin ?? req.origin, traceOutcome, traceReason, now);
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

/** Single-owner popup completion: finish the request, refocus the asking tab on
 *  fallback, and deliver the answer from the background so popup teardown or
 *  toolbar focus shifts can never strand the page. */
export async function finishPasskeyPrompt(
  id: string,
  dismissed: FinishDismiss,
  approved: boolean,
  refocus: boolean,
  result?: PasskeyResult,
  now = Date.now(),
): Promise<boolean> {
  const done = await finishRequest(id, dismissed, now, approved);
  if (!done) return false;
  if (refocus) await refocusRequestTab(done);
  if (result) await answerTab(done, result);
  return true;
}

/** Return focus to the asking tab and window before native browser fallback runs
 *  so Firefox/Chrome do not reject `credentials.create`/`get` for lacking focus. */
export async function refocusRequestTab(req: Pick<StoredRequest, 'tabId' | 'windowId'>): Promise<void> {
  try {
    let windowId = req.windowId;
    if (windowId == null && browser.tabs?.get) {
      windowId = (await browser.tabs.get(req.tabId).catch(() => null))?.windowId;
    }
    if (windowId != null) await browser.windows?.update?.(windowId, { focused: true }).catch(() => undefined);
    await browser.tabs?.update?.(req.tabId, { active: true }).catch(() => undefined);
  } catch {
    // Best effort: tab or window may already be gone.
  }
}

/** Forget every request of a tab: its page went away. */
export function dropTabRequests(tabId: number): Promise<void> {
  for (const entry of inFlight.values()) {
    if (entry.tabId === tabId) cancelInFlight(entry, 'closed');
  }
  return serial(async () => {
    const now = Date.now();
    const all = await readRequests(now);
    const dropped: StoredRequest[] = [];
    const kept: Record<string, StoredRequest> = {};
    for (const [k, r] of Object.entries(all)) {
      if (r.tabId === tabId) dropped.push(r);
      else kept[k] = r;
    }
    if (!dropped.length) return;
    await writeRequests(kept);
    await restorePopup(tabId);
    for (const r of dropped) void recordPasskeyTrace(r.kind, r.topOrigin ?? r.origin, 'fallback', 'tab_closed', now);
  });
}

/** Drop a tab's non-saving requests when its top URL navigates to another origin,
 *  so SPA updates never kill a live prompt while cross-origin OOPIF nav clears stale slots. */
export function dropTabRequestsForOriginChange(tabId: number, newUrl: string, now = Date.now()): Promise<void> {
  const next = parseAllowedOrigin(newUrl);
  for (const entry of inFlight.values()) {
    if (entry.tabId === tabId && (!next || next.origin !== entry.topOrigin)) {
      cancelInFlight(entry, 'navigated');
    }
  }
  return serial(async () => {
    const all = await readRequests(now);
    const dropped: StoredRequest[] = [];
    const kept: Record<string, StoredRequest> = {};
    for (const [key, req] of Object.entries(all)) {
      if (req.tabId === tabId && !req.saving) {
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
    for (const req of dropped) {
      await clearRetriesFor(siteNames(req), now);
      void recordPasskeyTrace(req.kind, req.topOrigin ?? req.origin, 'fallback', 'tab_navigated', now);
    }
    await restorePopup(tabId);
  });
}

/** The answer to the asking document, sent by whoever holds it (the popup,
 *  or the background when the popup went away without one). */
export async function answerTab(req: StoredRequest, result: PasskeyResult): Promise<void> {
  const msg: PasskeyAnswerMessage = { type: 'passkey-answer', id: req.id, result };
  const target = req.documentId ? { documentId: req.documentId } : { frameId: req.frameId ?? 0 };
  await browser.tabs.sendMessage(req.tabId, msg, target as never).catch(() => {
    void recordPasskeyTrace(req.kind, req.topOrigin ?? req.origin, 'error', 'answer_tab_failed');
  });
}

// ── The door ─────────────────────────────────────────────────────────

export interface DoorDeps {
  /** Chrome or Edge: the sender carries `documentLifecycle` and `documentId`. */
  chrome: boolean;
  /** The connection's logins scope; false when not connected. */
  logins: () => Promise<boolean>;
  /** The "Offer passkeys" setting (P29). */
  offer: () => Promise<boolean>;
  /** True when the caller or top-level origin is in the user's excluded-sites list. */
  excluded?: (origin: string, topOrigin?: string) => Promise<boolean>;
  /** Firefox needs confirmation from each embedding frame. */
  checkFrameAllow?: (tabId: number, frameOrigin: string, kind: PasskeyKind, frameId: number, parentFrameId: number | undefined, topOrigin: string, intermediate?: string[]) => Promise<boolean | null>;
  /** The tab is the active one of a focused window. */
  inFront: (tab: Browser.tabs.Tab, msg?: PasskeyRequestMessage) => Promise<boolean>;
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

/** Aborts and unloads that arrived before `onPasskeyRequest` registered, plus
 *  live in-flight requests awaiting frame-policy IPC, vault refresh, or ROR. */
type InFlightCancel = 'abort' | 'unload' | 'navigated' | 'closed';
interface InFlightEntry {
  ctrl: AbortController;
  tabId: number;
  frameId: number;
  documentId?: string;
  topOrigin: string;
  cancelReason?: InFlightCancel;
  abortReason?: 'ack_timeout';
}
const abortedInFlight = new Map<string, { tabId: number; at: number; reason?: 'ack_timeout' }>();
const unloadedInFlight = new Map<string, { tabId: number; frameId: number; documentId?: string; at: number }>();
const inFlight = new Map<string, InFlightEntry>();

function cancelInFlight(entry: InFlightEntry, reason: InFlightCancel, abortReason?: 'ack_timeout'): void {
  if (!entry.cancelReason) entry.cancelReason = reason;
  if (abortReason) entry.abortReason = abortReason;
  entry.ctrl.abort();
}

function pruneEarlyCancels(now: number): void {
  for (const [key, entry] of abortedInFlight) {
    if (now - entry.at >= REQUEST_MAX_MS) abortedInFlight.delete(key);
  }
  for (const [key, entry] of unloadedInFlight) {
    if (now - entry.at >= REQUEST_MAX_MS) unloadedInFlight.delete(key);
  }
}

function consumeAbortedInFlight(id: string, tabId: number, now: number): { reason?: 'ack_timeout' } | null {
  pruneEarlyCancels(now);
  const entry = abortedInFlight.get(id);
  if (!entry || entry.tabId !== tabId) return null;
  abortedInFlight.delete(id);
  return { reason: entry.reason };
}

function consumeUnloadedInFlight(id: string, tabId: number, frameId: number, documentId: string | undefined, now: number): boolean {
  pruneEarlyCancels(now);
  const entry = unloadedInFlight.get(id);
  if (!entry || entry.tabId !== tabId || entry.frameId !== frameId) return false;
  if (entry.documentId && documentId && entry.documentId !== documentId) return false;
  unloadedInFlight.delete(id);
  return true;
}

function evictStaleForTab(
  requests: Record<string, StoredRequest>,
  tabId: number,
  frameId: number,
  topOrigin: string,
  documentId: string | undefined,
): StoredRequest[] {
  const evicted: StoredRequest[] = [];
  for (const [key, r] of Object.entries(requests)) {
    if (r.tabId !== tabId || r.saving) continue;
    const sameFrameStaleDoc = (r.frameId ?? 0) === frameId && documentId && r.documentId && r.documentId !== documentId;
    const differentTopOrigin = (r.topOrigin ?? r.origin) !== topOrigin;
    if (sameFrameStaleDoc || differentTopOrigin) {
      evicted.push(r);
      delete requests[key];
    }
  }
  return evicted;
}

/**
 * A request from the relay. `fallback` sends the page to the browser's own
 * prompt at once; `prompt` means the popup will answer.
 */
export async function onPasskeyRequest(msg: PasskeyRequestMessage, sender: Browser.runtime.MessageSender, deps: DoorDeps): Promise<DoorReply> {
  const fallback: DoorReply = { kind: 'fallback' };
  const earlyFail = (reason: PasskeyTraceReason, origin = sender.tab?.url ?? sender.url ?? ''): DoorReply => {
    if (sender.id === browser.runtime.id && (msg.kind === 'create' || msg.kind === 'get')) {
      void recordPasskeyTrace(msg.kind, origin, 'fallback', reason, deps.now());
    }
    return fallback;
  };
  const ctx = senderContext(sender, deps.chrome);
  const tab = sender.tab;
  if (!ctx || !tab || tab.id == null) return earlyFail('bad_sender');
  const valid = validateOptions(msg);
  if (valid !== 'ok') return earlyFail(valid, ctx.topOrigin);
  const { origin, topOrigin, frameId } = ctx;
  const crossOrigin = ctx.crossOrigin || msg.sameOriginWithAncestors === false;
  if (frameId > 0 && msg.active !== true && (!ctx.sameSite || msg.hasBeenActive !== true)) {
    return earlyFail('inactive_subframe', topOrigin);
  }
  if (msg.kind === 'create' && msg.active !== true && (crossOrigin || msg.hasBeenActive !== true || tab.active !== true || msg.visible !== true || msg.focused !== true)) {
    return earlyFail('inactive_create', topOrigin);
  }
  if (msg.kind === 'get' && msg.active !== true && (tab.active !== true || msg.visible !== true || msg.focused !== true)) {
    return earlyFail('inactive_get', ctx.topOrigin);
  }
  const tabId = tab.id;
  const documentId = deps.chrome ? (sender as { documentId?: string }).documentId : undefined;
  const fail = async (reason: PasskeyTraceReason): Promise<DoorReply> => {
    await recordPasskeyTrace(msg.kind, topOrigin, 'fallback', reason, deps.now());
    return fallback;
  };
  if (inFlight.has(msg.id)) return fail('tab_busy');
  const abortCtrl = new AbortController();
  const entry: InFlightEntry = { ctrl: abortCtrl, tabId, frameId, documentId, topOrigin };
  inFlight.set(msg.id, entry);
  const checkCancelled = async (strikeNames: readonly string[] | null, insideSerial: boolean, stage: 'start' | 'refresh' | 'late'): Promise<DoorReply | null> => {
    const t = deps.now();
    let cancelReason = entry.cancelReason;
    let abortReason = entry.abortReason;
    if (!cancelReason) {
      const earlyAbort = consumeAbortedInFlight(msg.id, tabId, t);
      if (earlyAbort) { cancelReason = 'abort'; abortReason = earlyAbort.reason; }
      else if (consumeUnloadedInFlight(msg.id, tabId, frameId, documentId, t)) cancelReason = 'unload';
    }
    if (!cancelReason) return null;
    if (cancelReason === 'abort') {
      if (strikeNames) {
        const key = msg.kind === 'get' ? ABORTED_KEY : ABORTED_CREATE_KEY;
        if (insideSerial) await strike(key, strikeNames, t);
        else await serial(() => strike(key, strikeNames, t));
      }
      return fail(abortReason === 'ack_timeout' ? 'ack_timeout' : stage === 'start' ? 'aborted_before_start' : stage === 'refresh' ? 'aborted_refresh' : 'aborted_late');
    }
    return fail(cancelReason === 'unload' ? 'page_unloaded' : cancelReason === 'navigated' ? 'tab_navigated' : 'tab_closed');
  };
  let waitedAsync = false;
  try {
    let cancelled = await checkCancelled(null, false, 'start');
    if (cancelled) return cancelled;
    if (!(await deps.logins())) return fail('disabled_disconnected');
    if (!(await deps.offer())) return fail('disabled_pref');
    if (deps.excluded && (await deps.excluded(origin, topOrigin))) return fail('excluded_domain');
    const intermediate = deps.chrome ? msg.intermediateOrigins : [];
    // Run Firefox frame-policy IPC on every subframe (including same-origin `allow="... 'none'"`).
    if (!deps.chrome && frameId > 0) {
      waitedAsync = true;
      if ((await deps.checkFrameAllow?.(tabId, origin, msg.kind, frameId, msg.parentFrameId, topOrigin, intermediate)) !== true) {
        return (await checkCancelled(null, false, 'late')) ?? fail('policy_denied');
      }
    }
    if ((cancelled = await checkCancelled(null, false, 'late'))) return cancelled;
    const sameSite = sameSiteChain(ctx, msg.sameOriginWithAncestors === false, intermediate);
    if (!sameSite && msg.active !== true) return fail('inactive_subframe');
    if (!(await deps.inFront(tab, msg))) return fail('not_in_front');
    if ((cancelled = await checkCancelled(null, false, 'late'))) return cancelled;

    // Fast pre-check inside `serial()` before any network or vault work.
    const preBusy = await serial(async () => {
      const t = deps.now();
      const requests = await readRequests(t);
      const evicted = evictStaleForTab(requests, tabId, frameId, topOrigin, documentId);
      if (evicted.length) {
        await writeRequests(requests);
        for (const r of evicted) await clearRetriesFor(siteNames(r), t);
      }
      return Object.values(requests).some((r) => r.tabId === tabId);
    });
    if (preBusy) return fail('tab_busy');

    let rpId = requestRpId(msg.kind, msg.options, origin);
    let relatedOrigin = false;
    let wellKnownOrigins: Set<string> | null = null;
    let preloadedPasskeys: Pick<SitePasskey, 'rpId' | 'credentialId'>[] | null | undefined;
    const unverifiedCallerNames = crossOrigin && !sameSite ? [topOrigin] : [origin];

    if (!rpId) {
      const candidate = explicitRpId(msg.kind, msg.options);
      if (!candidate || !isHttpsNonIpOrigin(origin)) return fail('rp_denied');
      const candidateNames = siteNames({ origin, topOrigin, rpId: candidate });
      const heldReason = await serial(() => checkHolds(msg.kind, origin, candidate, candidateNames, msg.active === true, msg.options, deps.now()));
      if (heldReason) return fail(heldReason);
      if (msg.kind === 'get') {
        preloadedPasskeys = await deps.passkeys();
        const allow = (msg.options as WireGetOptions).allowCredentials;
        if (preloadedPasskeys === null) {
          if ((await deps.count()) === 0) return fail('locked_empty');
          if (isHardwareOnlyAllow(allow)) return fail('hardware_only_locked');
        } else if (candidates(preloadedPasskeys, candidate, allow).length === 0) {
          if (deps.refresh) {
            waitedAsync = true;
            await deps.refresh().catch(() => undefined);
            const cancelledRef = await checkCancelled(unverifiedCallerNames, false, 'refresh');
            if (cancelledRef) return cancelledRef;
            preloadedPasskeys = await deps.passkeys();
          }
          if (preloadedPasskeys === null || candidates(preloadedPasskeys, candidate, allow).length === 0) {
            await serial(() => hold(NO_MATCH_KEY, unverifiedCallerNames, deps.now()));
            return fail('no_match');
          }
        }
      }
      // Run ROR network fetch outside `serial()` with abort support.
      waitedAsync = true;
      const ror = await fetchRelatedOriginsDetail(candidate, deps.fetchWellKnown, deps.now(), abortCtrl.signal);
      const cancelledRor = await checkCancelled(unverifiedCallerNames, false, 'late');
      if (cancelledRor) return cancelledRor;
      if (!ror.origins.has(origin)) {
        if (msg.kind === 'get') {
          // 1st transient fetch failure records ROR_TRANSIENT_KEY (1 immediate retry); 2nd escalates to NO_MATCH_KEY.
          await serial(() => (ror.transientError
            ? strikeTo(ROR_TRANSIENT_KEY, NO_MATCH_KEY, unverifiedCallerNames, deps.now())
            : hold(NO_MATCH_KEY, unverifiedCallerNames, deps.now())));
        }
        return fail(ror.transientError ? 'ror_fetch_failed' : 'ror_denied');
      }
      wellKnownOrigins = ror.origins;
      rpId = candidate;
      relatedOrigin = true;
    }

    const names = siteNames({ origin, topOrigin, rpId });
    const heldReason = await serial(() => checkHolds(msg.kind, origin, rpId!, names, msg.active === true, msg.options, deps.now()));
    if (heldReason) return fail(heldReason);

    if (msg.kind === 'create') {
      const params = (msg.options as WireCreateOptions).pubKeyCredParams;
      if (params.length > 0 && !params.some((p) => p?.type === 'public-key' && (p.alg === ES256 || p.alg === ES384))) return fail('alg_unsupported');
    }
    if (msg.kind === 'get') {
      const allow = (msg.options as WireGetOptions).allowCredentials;
      let stored = preloadedPasskeys !== undefined ? preloadedPasskeys : await deps.passkeys();
      if (stored === null) {
        if ((await deps.count()) === 0) return fail('locked_empty');
        if (isHardwareOnlyAllow(allow)) return fail('hardware_only_locked');
      } else if (candidates(stored, rpId, allow).length === 0) {
        if (deps.refresh) {
          waitedAsync = true;
          await deps.refresh().catch(() => undefined);
          const cancelledRef = await checkCancelled(names, false, 'refresh');
          if (cancelledRef) return cancelledRef;
          stored = await deps.passkeys();
        }
        if (stored === null || candidates(stored, rpId, allow).length === 0) {
          await serial(() => hold(NO_MATCH_KEY, crossOrigin && !sameSite ? [topOrigin] : names, deps.now()));
          return fail('no_match');
        }
      }
    }

    if (crossOrigin && !sameSite) {
      if (!isHttpsNonIpOrigin(topOrigin)) {
        if (msg.kind === 'get') await serial(() => hold(NO_MATCH_KEY, [topOrigin], deps.now()));
        return fail('untrusted_frame');
      }
      if (!wellKnownOrigins) waitedAsync = true;
      const ror = wellKnownOrigins
        ? { origins: wellKnownOrigins, transientError: false }
        : await fetchRelatedOriginsDetail(rpId, deps.fetchWellKnown, deps.now(), abortCtrl.signal);
      const cancelledFrameRor = await checkCancelled([topOrigin], false, 'late');
      if (cancelledFrameRor) return cancelledFrameRor;
      if (!ror.origins.has(topOrigin)) {
        if (msg.kind === 'get') {
          await serial(() => (ror.transientError
            ? strikeTo(ROR_TRANSIENT_KEY, NO_MATCH_KEY, [topOrigin], deps.now())
            : hold(NO_MATCH_KEY, [topOrigin], deps.now())));
        }
        return fail(ror.transientError ? 'frame_ror_fetch_failed' : 'untrusted_frame');
      }
      if (!wellKnownOrigins) wellKnownOrigins = ror.origins;
    }

    // Atomic commit inside `serial()`: re-verify cancellation, live prefs/tab, holds, and occupancy.
    return serial(async () => {
      const cancelledCommit = await checkCancelled(names, true, 'late');
      if (cancelledCommit) return cancelledCommit;
      if (waitedAsync) {
        if (!(await deps.logins())) return fail('disabled_disconnected');
        if (!(await deps.offer())) return fail('disabled_pref');
        if (deps.excluded && (await deps.excluded(origin, topOrigin))) return fail('excluded_domain');
      }
      let liveTab: Browser.tabs.Tab = tab;
      if (typeof browser.tabs?.get === 'function') {
        const currentTab = await browser.tabs.get(tabId).catch(() => null);
        if (currentTab === null) return fail('tab_closed');
        if (currentTab.url && parseAllowedOrigin(currentTab.url)?.origin !== topOrigin) return fail('tab_navigated');
        if (currentTab.active === false) return fail('not_in_front');
        liveTab = { ...tab, ...currentTab };
      }
      if (waitedAsync && !(await deps.inFront(liveTab, msg))) return fail('not_in_front');
      const t = deps.now();
      const latestHold = await checkHolds(msg.kind, origin, rpId!, names, msg.active === true, msg.options, t);
      if (latestHold) return fail(latestHold);
      const latest = await readRequests(t);
      const evicted = evictStaleForTab(latest, tabId, frameId, topOrigin, documentId);
      for (const r of evicted) await clearRetriesFor(siteNames(r), t);
      if (Object.values(latest).some((r) => r.tabId === tabId)) return fail('tab_busy');
      const req: StoredRequest = {
        id: msg.id,
        tabId,
        ...(liveTab.windowId != null ? { windowId: liveTab.windowId } : {}),
        ...(documentId ? { documentId } : {}),
        ...(frameId > 0 ? { frameId } : {}),
        origin,
        ...(crossOrigin ? { crossOrigin: true, topOrigin } : {}),
        rpId: rpId!,
        ...(relatedOrigin ? { relatedOrigin: true } : {}),
        ...(wellKnownOrigins?.size ? { relatedOrigins: [...wellKnownOrigins] } : {}),
        ...(msg.kind === 'create' && msg.active !== true ? { passiveCreate: true } : {}),
        kind: msg.kind,
        options: msg.options,
        at: t,
      };
      const patch: Record<string, unknown> = { [REQUESTS_KEY]: { ...latest, [req.id]: req } };
      if (msg.kind === 'get') {
        const held = await readHeld(SIGN_IN_KEY, t);
        for (const n of names) held[n] = t + COOLDOWN_MS;
        patch[SIGN_IN_KEY] = held;
      }
      if (req.passiveCreate) {
        const held = await readHeld(PASSIVE_CREATE_KEY, t);
        for (const n of names) held[n] = t + COOLDOWN_MS;
        patch[PASSIVE_CREATE_KEY] = held;
      }
      await browser.storage.session.set(patch);
      await recordPasskeyTrace(msg.kind, topOrigin, 'prompt', 'prompt_opened', t);
      deps.openPrompt(req, liveTab);
      return { kind: 'prompt' } satisfies DoorReply;
    });
  } finally {
    if (inFlight.get(msg.id)?.ctrl === abortCtrl) inFlight.delete(msg.id);
  }
}

export const ABORT_ID_RE = /^[0-9a-f-]{36}$/i;

/**
 * The page aborted its call: the request goes, the popup closes, and the site's
 * sign-ins are held for the cooldown. A create abort tracks separately so one
 * aborted create never locks out sign-in, while a second create abort within the
 * cooldown holds the site.
 */
export async function onPasskeyAbort(
  id: unknown,
  sender: Browser.runtime.MessageSender,
  now = Date.now(),
  reason?: 'ack_timeout',
): Promise<void> {
  if (typeof id !== 'string' || !ABORT_ID_RE.test(id) || sender.id !== browser.runtime.id || sender.tab?.id == null) return;
  const tabId = sender.tab.id;
  pruneEarlyCancels(now);
  const live = inFlight.get(id);
  if (live) {
    if (live.tabId === tabId) cancelInFlight(live, 'abort', reason);
  } else {
    abortedInFlight.set(id, { tabId, at: now, reason });
  }
  await serial(async () => {
    const all = await readRequests(now);
    const req = all[id] ?? null;
    if (!req || req.tabId !== tabId) return;
    abortedInFlight.delete(id);
    if (!(await finishRequestInner(id, false, now, false))) return;
    await clearRetriesFor(siteNames(req), now);
    await strike(req.kind === 'get' ? ABORTED_KEY : ABORTED_CREATE_KEY, siteNames(req), now);
    void recordPasskeyTrace(req.kind, req.topOrigin ?? req.origin, 'fallback', reason === 'ack_timeout' ? 'ack_timeout' : 'page_aborted', now);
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
  pruneEarlyCancels(now);
  const live = inFlight.get(id);
  if (live) {
    if (live.tabId === tabId && live.frameId === frameId && (!live.documentId || !documentId || live.documentId === documentId)) {
      cancelInFlight(live, 'unload');
    }
  } else {
    unloadedInFlight.set(id, { tabId, frameId, documentId, at: now });
  }
  await serial(async () => {
    const all = await readRequests(now);
    const req = all[id] ?? null;
    if (!req || req.tabId !== tabId || (req.frameId ?? 0) !== frameId) return;
    if (req.documentId && documentId && req.documentId !== documentId) return;
    unloadedInFlight.delete(id);
    await finishRequestInner(id, false, now, false);
    await clearRetriesFor(siteNames(req), now);
    void recordPasskeyTrace(req.kind, req.topOrigin ?? req.origin, 'fallback', 'page_unloaded', now);
  });
}

/** The page asks whether a platform passkey can be made: yes while this
 *  extension would offer one there, never to a cross-site frame. */
export async function onUvpaQuery(sender: Browser.runtime.MessageSender, deps: Pick<DoorDeps, 'chrome' | 'logins' | 'offer' | 'excluded'>): Promise<{ available: boolean }> {
  const ctx = senderContext(sender, deps.chrome);
  if (!ctx || !ctx.sameSite) return { available: false };
  if (deps.excluded && (await deps.excluded(ctx.origin, ctx.topOrigin))) return { available: false };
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
    if (!dismissed) await recordPasskeyTrace(req.kind, req.topOrigin ?? req.origin, 'fallback', 'prompt_unmounted', now);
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

function saveTraceReason(state: string): PasskeyTraceReason {
  if (state === 'sent') return 'save_sent';
  if (state === 'unknown') return 'save_unknown';
  if (state === 'revoked') return 'save_revoked';
  if (state === 'invalid') return 'save_invalid';
  if (state === 'notConnected' || state === 'notAllowed') return 'save_disconnected';
  return 'save_failed';
}

/**
 * The popup's Save, run in the background so a popup that closes (a toolbar
 * popup closes when it loses focus) changes nothing: the row is posted, and
 * the tab gets the credential only once the row is on the server, else the
 * browser's own prompt. A request that is gone is not saved at all.
 */
export async function savePasskeyFor<R extends { state: string }>(id: string, credential: PasskeyResult, save: () => Promise<R>, failed: R): Promise<R> {
  const req = await claimForSave(id);
  if (!req) {
    void recordPasskeyTrace('create', '', 'error', 'save_claim_lost');
    return failed;
  }
  let result = failed;
  try {
    result = await save();
  } finally {
    const sent = result.state === 'sent';
    void recordPasskeyTrace('create', req.topOrigin ?? req.origin, sent ? 'done' : 'fallback', saveTraceReason(result.state));
    // Clear the request and site holds before answering the page so a site
    // that immediately authenticates or navigates never races with cleanup.
    await finishRequest(id, false, Date.now(), sent).catch(() => undefined);
    if (!sent) await refocusRequestTab(req);
    await answerTab(req, sent ? credential : { kind: 'fallback' });
  }
  return result;
}

/** The port name the popup opens for a request. */
export const PROMPT_PORT = 'passkey-prompt:';
