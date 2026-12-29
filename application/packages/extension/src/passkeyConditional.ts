/**
 * Conditional WebAuthn (`mediation: 'conditional'`) passkey registry for inline
 * autofill. Stores silent `get` slots per tab/frame and asserts on inline click.
 */
import { browser, type Browser } from 'wxt/browser';
import {
  assertSitePasskey,
  authenticationResponseJson,
  isAppBoundLogin,
  type LoginCopyEntry,
  type PrfValues,
  type SitePasskey,
} from '@notes/shared/extension';
import { displayHost, faviconOf, letterOf } from './favicon';
import { originOf } from './fill/choose';
import { visibleFrames } from './fillRun';
import type { InlinePasskeyItem } from './inlineTypes';
import { allEntries, isUnlocked } from './logins';
import { loginsOf } from './match';
import { isDomainExcluded } from './notifyDecision';
import {
  ABORT_ID_RE,
  answerTab,
  candidates,
  explicitRpId,
  isHttpsNonIpOrigin,
  parseAllowedOrigin,
  recordPasskeyTrace,
  requestRpId,
  sameSiteChain,
  senderContext,
  serial,
  type DoorDeps,
  type StoredRequest,
} from './passkeyDoor';
import { reserveConditionalRor } from './passkeyHolds';
import { fetchRelatedOriginsDetail } from './passkeyWellKnown';
import {
  fromB64url,
  REQUEST_MAX_CHARS,
  type ConditionalDoorReply,
  type PasskeyConditionalMessage,
  type PasskeyRequestMessage,
  type WireCredential,
  type WireGetOptions,
  type WirePrf,
} from './passkeyWire';
import { readPrefs } from './prefs';

export const CONDITIONAL_REQUESTS_KEY = 'passkeyConditional';
const CONDITIONAL_TTL_MS = 30 * 60_000;

interface CondInFlightEntry {
  ctrl: AbortController;
  tabId: number;
  frameId: number;
  topOrigin: string;
  gen: number;
  cancelled: boolean;
}

const condFrameGen = new Map<string, number>();
const condInFlight = new Map<string, CondInFlightEntry>();
const abortedCondIds = new Map<string, { tabId: number; at: number }>();

const condFrameKey = (tabId: number, frameId: number) => `${tabId}:${frameId}`;

function pruneAbortedCond(now: number): void {
  for (const [key, entry] of abortedCondIds) {
    if (now - entry.at >= CONDITIONAL_TTL_MS) abortedCondIds.delete(key);
  }
}

function consumeAbortedCond(id: string, tabId: number, now: number): boolean {
  pruneAbortedCond(now);
  const entry = abortedCondIds.get(id);
  if (!entry || entry.tabId !== tabId) return false;
  abortedCondIds.delete(id);
  return true;
}

function bumpFrameGen(tabId: number, frameId: number): number {
  const fk = condFrameKey(tabId, frameId);
  const next = (condFrameGen.get(fk) ?? 0) + 1;
  condFrameGen.set(fk, next);
  return next;
}

interface StoredConditionalRequest {
  id: string;
  tabId: number;
  frameId: number;
  documentId?: string;
  origin: string;
  topOrigin: string;
  crossOrigin?: boolean;
  rpId: string;
  relatedOrigin?: boolean;
  options: WireGetOptions;
  at: number;
}

export interface ConditionalDeps extends Pick<DoorDeps, 'chrome' | 'logins' | 'offer' | 'excluded' | 'checkFrameAllow' | 'passkeys' | 'fetchWellKnown' | 'now'> {
  onConditionalChange?: (tabId: number) => void;
}

export type ConditionalRelayMessage = PasskeyConditionalMessage & Partial<Pick<PasskeyRequestMessage, 'visible' | 'focused'>>;

function wellFormedConditional(msg: PasskeyConditionalMessage): boolean {
  if (typeof msg.id !== 'string' || !ABORT_ID_RE.test(msg.id)) return false;
  const o = msg.options as Partial<WireGetOptions> | null;
  if (!o || typeof o !== 'object' || typeof o.challenge !== 'string' || !Array.isArray(o.allowCredentials)) return false;
  return JSON.stringify(o).length <= REQUEST_MAX_CHARS;
}

async function readConditional(now: number): Promise<Record<string, StoredConditionalRequest>> {
  const all = ((await browser.storage.session.get(CONDITIONAL_REQUESTS_KEY))[CONDITIONAL_REQUESTS_KEY] as Record<string, StoredConditionalRequest> | undefined) ?? {};
  return Object.fromEntries(Object.entries(all).filter(([, r]) => r && now - r.at < CONDITIONAL_TTL_MS));
}

async function writeConditional(all: Record<string, StoredConditionalRequest>): Promise<void> {
  await browser.storage.session.set({ [CONDITIONAL_REQUESTS_KEY]: all });
}

/** Count of active conditional passkey slots (for secret-free diagnostics). */
export async function conditionalSlotCount(now = Date.now()): Promise<number> {
  return Object.keys(await readConditional(now)).length;
}

function targetFromConditional(req: StoredConditionalRequest): StoredRequest {
  return {
    id: req.id,
    tabId: req.tabId,
    ...(req.documentId ? { documentId: req.documentId } : {}),
    ...(req.frameId > 0 ? { frameId: req.frameId } : {}),
    origin: req.origin,
    ...(req.crossOrigin ? { crossOrigin: true, topOrigin: req.topOrigin } : {}),
    rpId: req.rpId,
    ...(req.relatedOrigin ? { relatedOrigin: true } : {}),
    kind: 'get',
    options: req.options,
    at: req.at,
  };
}

/** Register a silent `mediation: 'conditional'` get request for inline autofill. */
export async function onPasskeyConditional(
  msg: ConditionalRelayMessage,
  sender: Browser.runtime.MessageSender,
  deps: ConditionalDeps,
): Promise<ConditionalDoorReply> {
  const fallback: ConditionalDoorReply = { kind: 'fallback' };
  const ctx = senderContext(sender, deps.chrome);
  const tab = sender.tab;
  if (!ctx || !tab || tab.id == null) {
    if (sender.id === browser.runtime.id) void recordPasskeyTrace('get', sender.tab?.url ?? sender.url ?? '', 'fallback', 'cond_bad_sender', deps.now());
    return fallback;
  }
  if (!ctx.sameSite) {
    void recordPasskeyTrace('get', ctx.topOrigin, 'fallback', 'cond_cross_site', deps.now());
    return fallback;
  }
  if (!wellFormedConditional(msg)) {
    void recordPasskeyTrace('get', ctx.topOrigin, 'fallback', 'cond_malformed', deps.now());
    return fallback;
  }
  const { origin, topOrigin, frameId } = ctx;
  const crossOrigin = ctx.crossOrigin || msg.sameOriginWithAncestors === false;
  const tabId = tab.id;
  const documentId = deps.chrome ? (sender as { documentId?: string }).documentId : undefined;
  const fail = async (reason: Parameters<typeof recordPasskeyTrace>[3]): Promise<ConditionalDoorReply> => {
    await recordPasskeyTrace('get', topOrigin, 'fallback', reason, deps.now());
    return fallback;
  };
  if (condInFlight.has(msg.id)) return fallback;
  if (consumeAbortedCond(msg.id, tabId, deps.now())) return fallback;
  const fk = condFrameKey(tabId, frameId);
  const gen = bumpFrameGen(tabId, frameId);
  for (const existing of condInFlight.values()) {
    if (existing.tabId === tabId && existing.frameId === frameId) {
      existing.cancelled = true;
      existing.ctrl.abort();
    }
  }
  const ctrl = new AbortController();
  const entry: CondInFlightEntry = { ctrl, tabId, frameId, topOrigin, gen, cancelled: false };
  condInFlight.set(msg.id, entry);
  const isStale = () => entry.cancelled || condFrameGen.get(fk) !== gen;
  let waitedAsync = false;
  try {
    if (!(await deps.logins()) || !(await deps.offer())) return fail('cond_disabled');
    if (deps.excluded && (await deps.excluded(origin, topOrigin))) return fail('cond_excluded');
    if (isStale()) return fallback;
    const intermediate = deps.chrome ? msg.intermediateOrigins : [];
    // Run Firefox frame-policy IPC on every subframe (including same-origin `allow="... 'none'"`).
    if (!deps.chrome && frameId > 0) {
      waitedAsync = true;
      if ((await deps.checkFrameAllow?.(tabId, origin, 'get', frameId, msg.parentFrameId, topOrigin, intermediate)) !== true) {
        return isStale() ? fallback : fail('cond_policy_denied');
      }
    }
    if (isStale()) return fallback;
    if (!sameSiteChain(ctx, msg.sameOriginWithAncestors === false, intermediate)) return fail('cond_cross_site');
    let rpId = requestRpId('get', msg.options, origin);
    let relatedOrigin = false;
    if (!rpId) {
      const candidate = explicitRpId('get', msg.options);
      if (!candidate || !isHttpsNonIpOrigin(origin)) return fail('cond_rp_denied');
      if (tab.active !== true || msg.visible !== true || msg.focused !== true) return fail('not_in_front');
      const reserved = await serial(() => reserveConditionalRor(origin, deps.now()));
      if (isStale()) return fallback;
      if (!reserved) return fail('held_no_match');
      waitedAsync = true;
      const ror = await fetchRelatedOriginsDetail(candidate, deps.fetchWellKnown, deps.now(), ctrl.signal);
      if (isStale()) return fallback;
      if (!ror.origins.has(origin)) return fail(ror.transientError ? 'cond_ror_fetch_failed' : 'cond_ror_denied');
      const stored = await deps.passkeys();
      if (isStale()) return fallback;
      if (!stored || candidates(stored, candidate, msg.options.allowCredentials).length === 0) return fail('cond_ror_no_match');
      rpId = candidate;
      relatedOrigin = true;
    }
    const committed = await serial(async () => {
      const now = deps.now();
      if (isStale() || consumeAbortedCond(msg.id, tabId, now)) return null;
      if (waitedAsync) {
        if (!(await deps.logins()) || !(await deps.offer())) return null;
        if (deps.excluded && (await deps.excluded(origin, topOrigin))) return null;
      }
      const all = await readConditional(now);
      const removed: StoredConditionalRequest[] = [];
      // WebAuthn allows at most one active conditional request per frame.
      for (const [key, r] of Object.entries(all)) {
        if (r.tabId === tabId && r.frameId === frameId) {
          removed.push(r);
          delete all[key];
        }
      }
      all[msg.id] = {
        id: msg.id,
        tabId,
        frameId,
        ...(documentId ? { documentId } : {}),
        origin,
        topOrigin,
        ...(crossOrigin ? { crossOrigin: true } : {}),
        rpId: rpId!,
        ...(relatedOrigin ? { relatedOrigin: true } : {}),
        options: msg.options,
        at: now,
      };
      await writeConditional(all);
      return removed;
    });
    if (!committed) return fallback;
    // Answer superseded slots so the relay releases `conditionalOpen` and `raceConditional` settles.
    for (const old of committed) void answerTab(targetFromConditional(old), { kind: 'fallback', waitFocus: false });
    void recordPasskeyTrace('get', topOrigin, 'armed', 'cond_armed', deps.now());
    deps.onConditionalChange?.(tabId);
    return { kind: 'armed' } satisfies ConditionalDoorReply;
  } finally {
    if (condInFlight.get(msg.id)?.ctrl === ctrl) condInFlight.delete(msg.id);
  }
}

/** Drop a conditional passkey slot when the page aborts or unloads. */
export async function onPasskeyConditionalAbort(
  id: unknown,
  sender: Browser.runtime.MessageSender,
  onConditionalChange?: (tabId: number) => void,
  now = Date.now(),
): Promise<void> {
  if (typeof id !== 'string' || !ABORT_ID_RE.test(id) || sender.id !== browser.runtime.id || sender.tab?.id == null) return;
  const tabId = sender.tab.id;
  pruneAbortedCond(now);
  const live = condInFlight.get(id);
  if (live) {
    if (live.tabId === tabId) {
      live.cancelled = true;
      live.ctrl.abort();
    }
  } else {
    abortedCondIds.set(id, { tabId, at: now });
  }
  await serial(async () => {
    const all = await readConditional(now);
    const req = all[id];
    if (!req || req.tabId !== tabId) return;
    abortedCondIds.delete(id);
    delete all[id];
    await writeConditional(all);
    onConditionalChange?.(tabId);
  });
}

/** Forget every conditional request of a closed tab. */
export function dropConditionalForTab(tabId: number, now = Date.now()): Promise<void> {
  for (const entry of condInFlight.values()) {
    if (entry.tabId === tabId) {
      entry.cancelled = true;
      entry.ctrl.abort();
    }
  }
  for (const key of condFrameGen.keys()) {
    if (key.startsWith(`${tabId}:`)) condFrameGen.delete(key);
  }
  return serial(async () => {
    const all = await readConditional(now);
    const kept = Object.fromEntries(Object.entries(all).filter(([, r]) => r.tabId !== tabId));
    if (Object.keys(kept).length === Object.keys(all).length) return;
    await writeConditional(kept);
  });
}

/** Forget a tab's conditional requests when its top-level URL navigates to another origin. */
export function dropConditionalForOriginChange(tabId: number, newUrl: string, now = Date.now()): Promise<void> {
  const next = parseAllowedOrigin(newUrl);
  for (const entry of condInFlight.values()) {
    if (entry.tabId === tabId && (!next || next.origin !== entry.topOrigin)) {
      entry.cancelled = true;
      entry.ctrl.abort();
      bumpFrameGen(tabId, entry.frameId);
    }
  }
  return serial(async () => {
    const all = await readConditional(now);
    let changed = false;
    for (const [key, r] of Object.entries(all)) {
      if (r.tabId === tabId && (!next || next.origin !== r.topOrigin)) {
        delete all[key];
        changed = true;
      }
    }
    if (changed) await writeConditional(all);
  });
}

/** Display-only passkey rows for an active conditional request in `(tabId, frameId)`.
 *  Called only while unlocked; never emits private keys or raw secrets. */
export async function matchingConditionalPasskeys(
  tabId: number,
  frameId: number,
  tabUrl: string,
  frameUrl: string,
  logins: readonly LoginCopyEntry[],
  faviconsOn: boolean,
  filterQuery = '',
  now = Date.now(),
): Promise<InlinePasskeyItem[]> {
  const topOrigin = originOf(tabUrl);
  const frameOrigin = originOf(frameUrl || tabUrl);
  if (!topOrigin || !frameOrigin) return [];
  const all = await readConditional(now);
  const req = Object.values(all).find(
    (r) => r.tabId === tabId && r.frameId === frameId && r.origin === frameOrigin && r.topOrigin === topOrigin,
  );
  if (!req) return [];
  let rows: InlinePasskeyItem[] = [];
  for (const login of logins) {
    if (isAppBoundLogin(login.urls)) continue;
    const matched = candidates(login.passkeys ?? [], req.rpId, req.options.allowCredentials);
    if (!matched.length) continue;
    const primaryUrl = login.urls.find((u) => /^https?:\/\//i.test(u)) ?? '';
    for (const passkey of matched) {
      const name = login.name || displayHost(primaryUrl) || req.rpId;
      const username = passkey.userName || passkey.displayName || login.username || req.rpId;
      rows.push({
        requestId: req.id,
        credentialId: passkey.credentialId,
        itemId: login.item,
        rpId: req.rpId,
        name,
        username,
        faviconUrl: faviconsOn && primaryUrl ? faviconOf(primaryUrl) : null,
        letter: letterOf(name, username),
      });
    }
  }
  const q = filterQuery.trim().toLowerCase();
  if (q && rows.length > 1) {
    const filtered = rows.filter((r) => r.name.toLowerCase().includes(q) || r.username.toLowerCase().includes(q));
    if (filtered.length > 0) rows = filtered;
  }
  return rows;
}

const bytes = (text: string): Uint8Array => fromB64url(text) ?? new Uint8Array(0);

export function prfValues(p: { first: string; second?: string } | undefined): PrfValues | undefined {
  return p ? { first: bytes(p.first), ...(p.second !== undefined ? { second: bytes(p.second) } : {}) } : undefined;
}

export function prfByCredential(prf: WirePrf | undefined): Record<string, PrfValues> | undefined {
  if (!prf?.evalByCredential) return undefined;
  return Object.fromEntries(Object.entries(prf.evalByCredential).map(([id, v]) => [id, prfValues(v)!]));
}

/** Sign and answer a live conditional passkey request after user confirmation in the inline menu. */
export async function assertConditionalPasskey(
  tabId: number,
  frameId: number,
  requestId: string,
  credentialId: string,
  now = Date.now(),
): Promise<boolean> {
  if (!(await isUnlocked())) {
    void recordPasskeyTrace('get', '', 'fallback', 'cond_assert_locked', now);
    return false;
  }
  const prefs = await readPrefs();
  if (!prefs.offerPasskeys) {
    void recordPasskeyTrace('get', '', 'fallback', 'cond_assert_disabled', now);
    return false;
  }
  const matchesRequest = (
    found: StoredConditionalRequest | undefined,
    excludedDomains: readonly string[],
  ): found is StoredConditionalRequest =>
    !!found &&
    found.tabId === tabId &&
    found.frameId === frameId &&
    !isDomainExcluded(found.origin, excludedDomains) &&
    !isDomainExcluded(found.topOrigin, excludedDomains);

  // Measure subframe visibility before consuming the slot so transient occlusion never drops the request (extensionPasskeyParity.test.ts).
  let expectedDocumentId: string | undefined;
  let expectedOrigin: string | undefined;
  let expectedTopOrigin: string | undefined;
  if (frameId !== 0) {
    const pending = await serial(async () => {
      const all = await readConditional(now);
      const found = all[requestId];
      return matchesRequest(found, prefs.excludedDomains) ? found : null;
    });
    if (!pending) {
      void recordPasskeyTrace('get', '', 'fallback', 'cond_assert_missing', now);
      return false;
    }
    expectedDocumentId = pending.documentId;
    expectedOrigin = pending.origin;
    expectedTopOrigin = pending.topOrigin;
    const focused = pending.documentId ? { tabId, documentIds: [pending.documentId] } : { tabId, frameIds: [frameId] };
    const visible = await visibleFrames(tabId, [frameId], focused, true);
    if (!visible.has(frameId)) {
      void recordPasskeyTrace('get', pending.topOrigin, 'fallback', 'cond_assert_occluded', now);
      return false;
    }
  }

  const req = await serial(async () => {
    if (!(await isUnlocked())) return null;
    const latestPrefs = frameId !== 0 ? await readPrefs() : prefs;
    if (!latestPrefs.offerPasskeys) return null;
    const all = await readConditional(now);
    const found = all[requestId];
    if (!matchesRequest(found, latestPrefs.excludedDomains)) return null;
    if (frameId !== 0 && (found.documentId !== expectedDocumentId || found.origin !== expectedOrigin || found.topOrigin !== expectedTopOrigin)) {
      return null;
    }
    delete all[requestId];
    await writeConditional(all);
    return found;
  });
  if (!req) {
    void recordPasskeyTrace('get', expectedTopOrigin ?? '', 'fallback', 'cond_assert_missing', now);
    return false;
  }
  const vault = await allEntries('privateAutofill');
  if (!vault) {
    void recordPasskeyTrace('get', req.topOrigin, 'fallback', 'cond_assert_locked', now);
    return false;
  }
  let chosen: SitePasskey | null = null;
  for (const login of loginsOf(vault.entries)) {
    if (isAppBoundLogin(login.urls)) continue;
    const match = candidates(login.passkeys ?? [], req.rpId, req.options.allowCredentials).find((p) => p.credentialId === credentialId);
    if (match) {
      chosen = match;
      break;
    }
  }
  if (!chosen) {
    void recordPasskeyTrace('get', req.topOrigin, 'fallback', 'cond_assert_no_match', now);
    return false;
  }
  let credential: WireCredential;
  try {
    const json = authenticationResponseJson(assertSitePasskey({
      passkey: chosen,
      origin: req.origin,
      relatedOriginVerified: req.relatedOrigin === true,
      crossOrigin: req.crossOrigin === true,
      topOrigin: req.topOrigin,
      challenge: bytes(req.options.challenge),
      prf: !!req.options.extensions?.prf,
      prfEval: prfValues(req.options.extensions?.prf?.eval),
      prfEvalByCredential: prfByCredential(req.options.extensions?.prf),
    }));
    credential = {
      kind: 'get',
      id: json.id,
      clientDataJSON: json.response.clientDataJSON,
      authenticatorData: json.response.authenticatorData,
      signature: json.response.signature,
      userHandle: json.response.userHandle,
      clientExtensionResults: json.clientExtensionResults,
    };
  } catch {
    void recordPasskeyTrace('get', req.topOrigin, 'error', 'cond_assert_crypto_failed', now);
    return false;
  }
  await answerTab(targetFromConditional(req), { kind: 'credential', credential });
  void recordPasskeyTrace('get', req.topOrigin, 'done', 'cond_asserted', now);
  return true;
}
