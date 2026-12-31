/**
 * One fill, from the background: check the login against the tab, probe its
 * frames, send the login to one; the secret stays here until then. Frames
 * answer by message, as only a message carries the address from the browser.
 */
import { browser, type Browser } from 'wxt/browser';
import { generateTotpCode, parseTotpInput, totpSecondsRemaining } from '@notes/shared';
import type { CardCopyEntry, IdentityCopyEntry } from '@notes/shared/extension';
import { clippable } from './clipping';
import { readConnection } from './connection';
import { entryDraftHash } from './draft';
import { chooseFrame, matchesTarget, originOf, permitsLoginTransport, secure, senderFrameUrl, type FrameTarget, type ProbedFrame } from './fill/choose';
import {
  cardFillValues,
  frameChainVisible,
  identityFillValues,
  type CardFillRequest,
  type DestinationMode,
  type DestinationPrompt,
  type DestinationReport,
  type FillApi,
  type FillOutcome,
  type FillPart,
  type FillReason,
  type FillRequest,
  type FrameLayout,
  type FrameReport,
  type FrameResult,
  type IdentityFillRequest,
  type IdentityFrameResult,
  type IdentityProbeReport,
  type NewPasswordFillRequest,
  type TextFillRequest,
} from './fill/types';
import { allEntries, copyLoginShortcut, isUnlocked, lastPullAt, pull, watchUnlock } from './logins';
import { getSiteWarning } from './lookalike';
import type { BackgroundMessage } from './messages';
import { markFilled, nextFill, readLastFill, type Cycle } from './lastFill';
import { destinationHosts, keyLogins, loginMatchTier, loginsOf, loginUsernames, matchLogins, pageLoadMatch, sameSite, SAME_SITE_TIER, type MatchTier } from './match';
import { isOurOrigin } from './passkeyWire';
import { flashBadge } from './queue';
import { copySecret } from './clipboard';
import { readPrefs } from './prefs';
import { isDomainExcluded } from './notifyDecision';
import { activeTab } from './tabs';

const COLLECT_MS = 1200;
const SUBFRAME_GRACE_MS = 350;
const RUN_LIMIT_MS = 4000;
const CODE_MIN_LEFT_S = 3;
const CYCLE_MS = 3000;
const CYCLE_KEY = 'fillCycle';

const STEPS = ['login', 'code', 'username', 'none'];
const PARTS = ['username', 'password', 'code'];
const REASONS = ['signup', 'otherAccount', 'readonly', 'tooLong', 'refused'];

/** Two web addresses share the same scheme, host and port. Used for Frame 0 so
 *  client-side SPA routes (`history.pushState`/`replaceState` and `#hash`
 *  updates) still fill even in Firefox, where `MessageSender.url` stays at the
 *  document's initial URL until a full page reload. */
const sameOrigin = (a: string, b: string): boolean => {
  const oa = originOf(a);
  return oa !== null && oa === originOf(b);
};

interface Run<Report = FrameReport> {
  tabId: number;
  frames: (Omit<ProbedFrame, 'report'> & { report: Report })[];
  /** The frames that answered, with or without something to fill. */
  answered: Set<number>;
  onAnswer?: () => void;
}

type IdentityRun = Run<IdentityProbeReport>;

const runs = new Map<string, Run>();
const identityRuns = new Map<string, IdentityRun>();
const cardRuns = new Map<string, IdentityRun>();
let beforeFillHook: ((tabId: number) => Promise<void> | void) | null = null;
let openPopupHook: ((url: string) => void) | null = null;

/** Let the inline autofill controller hide overlays and suppress re-opening before a fill probes the page. */
export function registerInlineFillHook(hook: (tabId: number) => Promise<void> | void): void {
  beforeFillHook = hook;
}

/** Let `fillLoginShortcut` fall back to the background's standalone popup window when `action.openPopup` rejects (Firefox MV3). */
export function registerShortcutPopupOpener(opener: (url: string) => void): void {
  openPopupHook = opener;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const within = <T>(work: Promise<T>, ms: number, late: T): Promise<T> => Promise.race([work, sleep(ms).then(() => late)]);

/** A report is hostile until it has exactly the known shape. */
function parseReport(value: unknown): FrameReport | null {
  const r = value as Partial<Record<keyof FrameReport, unknown>> | null;
  if (!r || typeof r !== 'object') return null;
  if (typeof r.step !== 'string' || !STEPS.includes(r.step)) return null;
  if (typeof r.sure !== 'boolean' || typeof r.focused !== 'boolean' || typeof r.code !== 'boolean') return null;
  if (r.reason !== undefined && r.reason !== 'signup' && r.reason !== 'readonly') return null;
  return { step: r.step as FrameReport['step'], sure: r.sure, focused: r.focused, code: r.code, reason: r.reason };
}

function parseResult(value: unknown): FrameResult {
  const r = value as { filled?: unknown; waiting?: unknown; reason?: unknown } | null;
  const filled = Array.isArray(r?.filled) ? r.filled.filter((p): p is FillPart => typeof p === 'string' && PARTS.includes(p)) : [];
  const reason = typeof r?.reason === 'string' && REASONS.includes(r.reason) ? (r.reason as FillReason) : undefined;
  return { filled, waiting: r?.waiting === true, reason };
}

function parseIdentityReport(value: unknown): IdentityProbeReport | null {
  const r = value as Partial<Record<keyof IdentityProbeReport, unknown>> | null;
  if (!r || typeof r !== 'object') return null;
  if (typeof r.count !== 'number' || !Number.isInteger(r.count) || r.count < 0 || r.count > 300) return null;
  if (typeof r.focused !== 'boolean') return null;
  return { count: r.count, focused: r.focused };
}

function parseIdentityResult(value: unknown): IdentityFrameResult {
  const r = value as { filled?: unknown; reason?: unknown } | null;
  const filled = typeof r?.filled === 'number' && Number.isInteger(r.filled) && r.filled > 0 ? r.filled : 0;
  const reason = typeof r?.reason === 'string' && REASONS.includes(r.reason) ? (r.reason as FillReason) : undefined;
  return { filled, reason };
}

/**
 * A frame's answer to the probe. Taken only from this extension's own script,
 * in the tab of a run that is open, once for each frame. The frame's address
 * is the sender's, which the browser sets.
 */
function recordProbe<Report>(
  map: Map<string, Run<Report>>,
  parse: (value: unknown) => Report | null,
  msg: unknown,
  sender: Browser.runtime.MessageSender,
): void {
  const m = msg as { runId?: unknown; report?: unknown } | null;
  const run = typeof m?.runId === 'string' ? map.get(m.runId) : undefined;
  const frameId = sender.frameId;
  if (!run || sender.id !== browser.runtime.id || sender.tab?.id !== run.tabId || typeof frameId !== 'number') return;
  if (run.answered.has(frameId)) return;
  run.answered.add(frameId);
  const url = senderFrameUrl(sender);
  const report = url ? parse(m?.report) : null;
  if (report && url) run.frames.push({ frameId, documentId: (sender as { documentId?: string }).documentId, url, report });
  run.onAnswer?.();
}

export function onFillProbe(msg: unknown, sender: Browser.runtime.MessageSender): void {
  recordProbe(runs, parseReport, msg, sender);
}

/** A frame's answer to an identity probe, bound to the open run and tab. */
export function onIdentityFillProbe(msg: unknown, sender: Browser.runtime.MessageSender): void {
  recordProbe(identityRuns, parseIdentityReport, msg, sender);
}

/** A frame's answer to a payment card probe, bound to the open run and tab. */
export function onCardFillProbe(msg: unknown, sender: Browser.runtime.MessageSender): void {
  recordProbe(cardRuns, parseIdentityReport, msg, sender);
}

type Target = Parameters<typeof browser.scripting.executeScript>[0]['target'];

/** Put the script into the tab and ask every frame. Returns how many frames
 *  actually started a probe. Some browsers refuse the whole call when one
 *  frame cannot be entered: then the top frame alone is asked. */
async function ask(tabId: number, runId: string, kind: 'login' | 'identity' | 'card' = 'login', focused?: { target: Target; frameId: number }): Promise<number> {
  const call = async (target: Target): Promise<number> => {
    const inject = (where: Target) => browser.scripting.executeScript({ target: where, files: ['/fill.js' as never] });
    try {
      await inject(target);
    } catch (error) {
      if (!focused || !target.allFrames) throw error;
      // A sibling can vanish. Load both ends before probing, never after.
      await Promise.all([inject({ tabId, frameIds: [0] }), inject(focused.target)]);
    }
    const asked = await browser.scripting.executeScript({
      target: focused?.target ?? target,
      func: (id: string, mode: 'login' | 'identity' | 'card') => {
        const api = (globalThis as { __pnFill?: FillApi }).__pnFill;
        if (mode === 'identity') return Boolean(api?.probeIdentity(id));
        if (mode === 'card') return Boolean(api?.probeCard(id));
        return Boolean(api?.probe(id));
      },
      args: [runId, kind],
    });
    return asked.filter((r) => r.result === true).length;
  };
  if (focused) return call(focused.frameId === 0 ? focused.target : { tabId, allFrames: true });
  try {
    const count = await call({ tabId, allFrames: true });
    if (count > 0) return count;
  } catch {
    // Fall back to the top frame alone.
  }
  try {
    return await call({ tabId, frameIds: [0] });
  } catch {
    return 0;
  }
}

export async function visibleFrames(
  tabId: number,
  subIds: readonly number[],
  focused?: Target,
  inject = false,
): Promise<Set<number>> {
  if (inject) {
    const load = (target: Target) => browser.scripting.executeScript({ target, files: ['/fill.js' as never] });
    try {
      await within(load({ tabId, allFrames: true }), RUN_LIMIT_MS, []);
    } catch {
      const targets: Target[] = [{ tabId, frameIds: [0] }, ...(focused ? [focused] : subIds.map((id) => ({ tabId, frameIds: [id] })))];
      await within(Promise.all(targets.map((target) => load(target).catch(() => []))), RUN_LIMIT_MS, []);
    }
  }
  const measure = (target: Target) => browser.scripting.executeScript({
    target, func: () => (globalThis as { __pnFill?: FillApi }).__pnFill?.frameLayout(),
  });
  const layouts = measure({ tabId, allFrames: true }).catch(async () => {
    const targets: Target[] = [{ tabId, frameIds: [0] }, ...(focused ? [focused] : subIds.map((id) => ({ tabId, frameIds: [id] })))];
    const ends = await Promise.all(targets.map((target) => measure(target).catch(() => [])));
    return ends.flat();
  });
  const results = await within(layouts.catch(() => []), RUN_LIMIT_MS, []);
  const parents = new Map<string, FrameLayout | null>();
  for (const { frameId, result } of results) {
    if (!result || (frameId === 0) !== (result.path.length === 0)) continue;
    const path = result.path.join('/');
    parents.set(path, parents.has(path) ? null : result);
  }
  const visible = new Set<number>();
  for (const { frameId, result } of results) {
    if (!result?.path.length || parents.get(result.path.join('/')) !== result) continue;
    const chain = result.path.map((index, depth) => parents.get(result.path.slice(0, depth).join('/'))?.bounds[index]);
    if (frameChainVisible(chain)) visible.add(frameId);
  }
  return visible;
}

/** Sub-frames where page scripts run (sandboxed frames without `allow-scripts`
 *  fail MAIN injection). Probing each subframe independently prevents one
 *  broken or navigating ad iframe from dropping valid SSO login frames. */
async function scriptedFrames(tabId: number, frameIds: readonly number[], focused?: Target): Promise<Set<number>> {
  const unique = [...new Set(frameIds.filter((id) => id !== 0))];
  if (!unique.length) return new Set();
  const results = await Promise.all(
    unique.map((id) =>
      within(
        browser.scripting
          .executeScript({ target: focused ?? { tabId, frameIds: [id] }, world: 'MAIN', func: () => true })
          .then((res) => (res?.[0]?.result === true ? id : null))
          .catch(() => null),
        RUN_LIMIT_MS,
        null,
      ),
    ),
  );
  const visible = await visibleFrames(tabId, unique, focused);
  return new Set(results.filter((id): id is number => id !== null && visible.has(id)));
}

/** Wait until every asked frame answered, at most a moment. Once frame 0 has
 *  replied, bound the wait for straggler third-party sub-frames so a slow or
 *  navigating ad iframe never stalls the click. */
function collected(run: Pick<Run, 'answered' | 'onAnswer'>, asked: number): Promise<void> {
  if (run.answered.size >= asked) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(hard);
      clearTimeout(grace);
      run.onAnswer = undefined;
      resolve();
    };
    const hard = setTimeout(finish, COLLECT_MS);
    const armGrace = (): void => {
      if (grace === undefined && run.answered.has(0)) grace = setTimeout(finish, SUBFRAME_GRACE_MS);
    };
    run.onAnswer = () => {
      if (run.answered.size >= asked) finish();
      else armGrace();
    };
    armGrace();
  });
}

/** The digits, made now. A code about to run out would be old by the time
 *  the person presses Enter, so the next one is waited for. */
async function freshCode(totp: NonNullable<ReturnType<typeof parseTotpInput>>): Promise<string> {
  const left = totpSecondsRemaining(totp.period, Date.now());
  if (left < CODE_MIN_LEFT_S) await sleep(left * 1000 + 200);
  return generateTotpCode(totp, Date.now());
}

function outcomeOf(result: FrameResult): FillOutcome {
  if (result.filled.includes('password') || result.filled.includes('code')) return 'filled';
  if (result.waiting) return 'waiting';
  if (result.reason) return result.reason;
  return result.filled.includes('username') ? 'usernameOnly' : 'nothing';
}

/**
 * Fill a structured item (identity or payment card) into the best secure frame
 * of `tabId`: the top frame, or a scripted sub-frame of the tab's own site
 * (`sameSite`). A cross-site frame (an ad or widget) never receives it.
 */
async function runStructuredFill(
  kind: 'identity' | 'card',
  itemId: string,
  hash: string,
  tabId: number,
  tab: Browser.tabs.Tab,
  choice: FrameTarget,
  active: () => Promise<boolean>,
  inline: FillOptions['inline'],
  execute: (target: Target, runId: string, destinationKey: string) => Promise<unknown>,
): Promise<FillOutcome> {
  if (!tab.url || !clippable(tab.url)) return 'blockedPage';

  const runMap = kind === 'card' ? cardRuns : identityRuns;
  const runId = crypto.randomUUID();
  const run: IdentityRun = { tabId, frames: [], answered: new Set() };
  runMap.set(runId, run);
  try {
    await beforeFillHook?.(tabId);
    const asked = await within(ask(tabId, runId, kind), RUN_LIMIT_MS, 0);
    if (!asked) return 'nothing';
    await collected(run, asked);

    const subIds = run.frames.map((f) => f.frameId).filter((id) => id !== 0);
    const inFrames = subIds.length ? await scriptedFrames(tabId, subIds) : null;
    const frames = run.frames.filter((f) => (f.frameId === 0 ? sameOrigin(f.url, tab.url!) : !!inFrames?.has(f.frameId) && sameSite(f.url, tab.url!)));
    const matching = frames.filter((f) => f.report.count > 0 && matchesTarget(f, choice));
    const eligible = matching.filter((f) => secure(tab.url!) && secure(f.url));
    if (!eligible.length) return matching.length ? 'insecure' : 'nothing';

    eligible.sort(
      (a, b) =>
        Number(b.report.focused) - Number(a.report.focused) ||
        Number(b.frameId === 0) - Number(a.frameId === 0) ||
        b.report.count - a.report.count ||
        a.frameId - b.frameId,
    );
    const frame = eligible[0]!;

    const target: Target = frame.documentId ? { tabId, documentIds: [frame.documentId] } : { tabId, frameIds: [frame.frameId] };
    // Refuse plaintext HTTP and cross-site form actions before sending card or identity data.
    const report = await inspectDestination(target, runId, kind);
    if (!report) return 'refused';
    const hosts = destinationHosts(frame.url, report.origins);
    if (hosts === 'insecureDestination') return hosts;
    if (hosts === 'refused' || hosts.length) return 'refused';

    const now = await browser.tabs.get(tabId).catch(() => null);
    if (!now?.url || !sameOrigin(now.url, tab.url)) return 'nothing';

    await beforeFillHook?.(tabId);
    if (!(await active())) return 'locked';
    const current = await allEntries();
    if (!(await active())) return 'locked';
    const live = current?.entries.find((e) => e.item === itemId);
    if (!live || live.kind !== kind || entryDraftHash(live) !== hash) return 'refused';
    if (inline) {
      if (frame.documentId !== inline.documentId || frame.frameId !== choice.preferredFrameId || !now.active) return 'pageChanged';
      const prefs = await readPrefs();
      if (
        prefs.inlineMenu === 'off' ||
        isDomainExcluded(now.url, prefs.excludedDomains) ||
        isDomainExcluded(frame.url, prefs.excludedDomains)
      ) return 'nothing';
      if (!(await active())) return 'locked';
      if (!(await inline.check())) return 'nothing';
    }
    if (!(await active())) return 'locked';

    const result = parseIdentityResult(await within(execute(target, runId, report.key), RUN_LIMIT_MS, null));
    if (result.filled > 0) {
      void flashBadge('saved');
      await markFilled(itemId);
      return 'filled';
    }
    return result.reason ?? 'nothing';
  } finally {
    runMap.delete(runId);
  }
}

function runIdentityFill(
  identity: IdentityCopyEntry,
  tabId: number,
  tab: Browser.tabs.Tab,
  choice: FrameTarget,
  active: () => Promise<boolean>,
  inline: FillOptions['inline'],
): Promise<FillOutcome> {
  return runStructuredFill('identity', identity.item, entryDraftHash(identity), tabId, tab, choice, active, inline, (target, runId, destinationKey) => {
    const request: IdentityFillRequest = {
      runId,
      destinationKey,
      ...(inline ? { targetId: inline.targetId } : {}),
      identity: identityFillValues(identity),
    };
    return browser.scripting
      .executeScript({
        target,
        func: (r: IdentityFillRequest) => (globalThis as { __pnFill?: FillApi }).__pnFill?.fillIdentity(r),
        args: [request],
      })
      .then((res) => res[0]?.result)
      .catch(() => null);
  });
}

function runCardFill(
  card: CardCopyEntry,
  tabId: number,
  tab: Browser.tabs.Tab,
  choice: FrameTarget,
  active: () => Promise<boolean>,
  inline: FillOptions['inline'],
): Promise<FillOutcome> {
  return runStructuredFill('card', card.item, entryDraftHash(card), tabId, tab, choice, active, inline, (target, runId, destinationKey) => {
    const request: CardFillRequest = {
      runId,
      destinationKey,
      ...(inline ? { targetId: inline.targetId } : {}),
      card: cardFillValues(card),
    };
    return browser.scripting
      .executeScript({
        target,
        func: (r: CardFillRequest) => (globalThis as { __pnFill?: FillApi }).__pnFill?.fillCard(r),
        args: [request],
      })
      .then((res) => res[0]?.result)
      .catch(() => null);
  });
}

export interface FillOptions extends FrameTarget {
  onDestination?: (prompt: DestinationPrompt) => void;
  destinationChallenge?: string;
  inline?: { targetId: string; documentId?: string; hash: string; index: number; check: () => Promise<boolean> };
  /** The person confirmed, in the window, a login saved for another site. */
  allowDomainMismatch?: boolean;
  /** The weakest match the tab may have (`match.ts`). The window passes 1:
   *  its row names the site an equivalent login was saved for. The key and
   *  the right-click rows keep `SAME_SITE_TIER`. A frame inside the page may
   *  match at any tier: the page embeds it (an SSO frame, as idmsa.apple.com
   *  in icloud.com). */
  minTier?: MatchTier;
  /** The address the window showed the row for: the fill stops when the
   *  tab is on another origin now. */
  pageUrl?: string;
  /** Change-password form: write only the current password field. */
  onlyPassword?: boolean;
  /** Inline 2FA click: write only the 2FA code field(s). */
  codeOnly?: boolean;
  /** Opt-in automatic fill on page load (strict HTTPS/localhost + same-origin + no clipboard TOTP). */
  onPageLoad?: boolean;
}

/**
 * Copy the live 2FA code to the clipboard after a full login fill when
 * `prefs.copyTotpOnFill` is enabled and no separate TOTP input was already filled.
 */
export async function maybeCopyTotpOnFill(
  outcome: FillOutcome,
  {
    codeOnly,
    frameHasCode,
    totp,
  }: {
    codeOnly: boolean;
    frameHasCode: boolean;
    totp: ReturnType<typeof parseTotpInput> | null;
  },
  deps: {
    readPrefs?: typeof readPrefs;
    freshCode?: typeof freshCode;
    copySecret?: typeof copySecret;
  } = {},
): Promise<boolean> {
  if ((outcome !== 'filled' && outcome !== 'waiting') || codeOnly || frameHasCode || !totp) {
    return false;
  }
  const prefs = await (deps.readPrefs ?? readPrefs)();
  if (!prefs.copyTotpOnFill) return false;
  const live = await (deps.freshCode ?? freshCode)(totp).catch(() => '');
  if (!live) return false;
  await (deps.copySecret ?? copySecret)(live);
  return true;
}

/** The page and the caller never supply a permission bit. Bind one
 *  confirmation to the selected account, document, form and unlock. */
const destinations = new Map<number, { challenge: string; used: boolean; binding: string; active: () => Promise<boolean> }>();

export function clearDestination(tabId?: number, challenge?: string): void {
  if (tabId === undefined) destinations.clear();
  else if (!challenge || destinations.get(tabId)?.challenge === challenge) destinations.delete(tabId);
}

async function inspectDestination(target: Target, runId: string, mode: DestinationMode, targetId?: string): Promise<DestinationReport | null> {
  const call = browser.scripting.executeScript({
    target,
    func: (id: string, kind: DestinationMode, field: string) =>
      (globalThis as { __pnFill?: FillApi }).__pnFill?.destinations(id, kind, field),
    args: [runId, mode, targetId ?? ''],
  }).then(res => res[0]?.result).catch(() => null);
  const report = await within(call, RUN_LIMIT_MS, null);
  if (!report || typeof report.key !== 'string' || !report.key || !Array.isArray(report.origins) ||
      !report.origins.every(url => typeof url === 'string' && originOf(url) === url)) return null;
  return report;
}

export async function handlePopupFill(msg: Extract<BackgroundMessage, { type: 'fill' }>): Promise<FillOutcome | DestinationPrompt> {
  let prompt: DestinationPrompt | undefined;
  const outcome = await runFill(msg.item, msg.tabId, {
    allowDomainMismatch: msg.allowDomainMismatch === true, minTier: 1, pageUrl: msg.pageUrl,
    destinationChallenge: msg.destinationChallenge,
    onDestination: p => { prompt = p; },
  });
  return prompt ?? outcome;
}

/** Fill the login or identity `item` into the tab `tabId`. */
export async function runFill(
  item: string,
  tabId: number,
  { allowDomainMismatch = false, minTier = SAME_SITE_TIER, pageUrl, onlyPassword = false, codeOnly = false, onPageLoad = false, preferredFrameId, frameUrl, inline, onDestination, destinationChallenge }: FillOptions = {},
): Promise<FillOutcome> {
  // Chromium throws synchronously on a missing tab ID, before .catch can run.
  if (!Number.isInteger(tabId) || tabId < 0) return 'blockedPage';
  const pending = destinationChallenge === undefined ? undefined : destinations.get(tabId);
  if (destinationChallenge !== undefined) {
    if (!pending || pending.used || pending.challenge !== destinationChallenge || !onDestination || onPageLoad) return 'refused';
    pending.used = true;
  } else destinations.delete(tabId);
  const active = await watchUnlock();
  if (!active || (pending && !(await pending.active()))) return 'locked';
  const scope = !onPageLoad && item.startsWith('shared:') ? 'autofill' : 'privateAutofill';
  const found = await allEntries(scope);
  if (!found) return 'nothing';
  // One read of the tab for the whole run: the checks below and the
  // re-check before the secret leaves all compare against it.
  const tab = await browser.tabs.get(tabId).catch(() => null);
  if (!tab?.url) return 'blockedPage';
  if (pageUrl !== undefined && (originOf(tab.url) === null || originOf(tab.url) !== originOf(pageUrl))) return 'pageChanged';
  const warning = await getSiteWarning(tabId, tab.url, loginsOf(found.entries));
  if (warning) return warning === 'locked' ? 'locked' : 'lookalike';
  const entry = found.entries.find((e) => e.item === item);
  if (pending && entry?.kind !== 'login') return 'refused';
  if (inline && (!entry || (entry.kind !== 'login' && entry.kind !== 'card' && entry.kind !== 'identity') ||
      !inline.targetId || entryDraftHash(entry) !== inline.hash || !Number.isSafeInteger(inline.index))) return 'nothing';
  if (entry?.kind === 'identity') return runIdentityFill(entry, tabId, tab, { preferredFrameId, frameUrl }, active, inline);
  if (entry?.kind === 'card') return runCardFill(entry, tabId, tab, { preferredFrameId, frameUrl }, active, inline);
  const login = entry?.kind === 'login' ? entry : undefined;
  if (!login) return 'nothing';
  const hash = entryDraftHash(login);
  let username = login.username;
  if (inline) {
    const names = loginUsernames(login);
    if (inline.index < 0 || inline.index >= Math.max(1, names.length)) return 'nothing';
    username = names[inline.index] ?? '';
  }
  if (!clippable(tab.url)) return 'blockedPage';
  if (onPageLoad && (!secure(tab.url) || isOurOrigin(tab.url))) return 'blockedPage';
  if (onPageLoad && !pageLoadMatch(login, tab.url)) return 'noMatch';
  if (!allowDomainMismatch && loginMatchTier(login, tab.url) < Math.max(1, minTier)) return 'noMatch';

  const runId = crypto.randomUUID();
  const run: Run = { tabId, frames: [], answered: new Set() };
  runs.set(runId, run);
  try {
    // Hide any open inline dropdown BEFORE probing so our own overlay never
    // covers the password input underneath and makes `onTop()` treat it as hidden.
    await beforeFillHook?.(tabId);
    const asked = await within(ask(tabId, runId), RUN_LIMIT_MS, 0);
    if (!asked) return 'nothing';
    await collected(run, asked);

    // Frame 0 must stay on the same origin as the tab (client-side SPA
    // navigation via pushState/replaceState/hash keeps Firefox's sender.url on
    // the initial document URL, while remaining same-origin). A sub-frame is
    // filled only where the page's own scripts run; skip the MAIN-world check
    // when no sub-frame answered.
    const subIds = run.frames.map((f) => f.frameId).filter((id) => id !== 0);
    const inFrames = subIds.length ? await scriptedFrames(tabId, subIds) : null;
    const frames = run.frames.filter((f) => (f.frameId === 0 ? sameOrigin(f.url, tab.url!) : !!inFrames?.has(f.frameId)));
    const usernameOnly = login.signIn && !login.password && !codeOnly;
    const totp = !usernameOnly && login.totp ? parseTotpInput(login.totp) : null;
    const tabOrigin = originOf(tab.url);
    const { frame, insecure } = chooseFrame(frames, login, onPageLoad ? false : !!totp, { allowDomainMismatch, tabOrigin, onPageLoad, codeOnly, preferredFrameId, frameUrl, minTier });
    if (!frame) {
      const reason =
        frames.find((f) => f.frameId === 0)?.report.reason ??
        (allowDomainMismatch
          ? frames.find((f) => originOf(f.url) === tabOrigin && f.report.reason)?.report.reason
          : frames.find((f) => matchLogins([login], f.url).length > 0 && f.report.reason)?.report.reason);
      return insecure ? 'insecure' : (reason ?? 'nothing');
    }

    const target: Target = frame.documentId ? { tabId, documentIds: [frame.documentId] } : { tabId, frameIds: [frame.frameId] };
    const report = await inspectDestination(target, runId, codeOnly ? 'code' : 'login');
    if (!report) return 'refused';
    const allowSameOriginHttp = !allowDomainMismatch && (secure(frame.url) || (!onPageLoad && permitsLoginTransport(login, frame.url)));
    const hosts = destinationHosts(frame.url, report.origins, { allowSameOriginHttp });
    if (hosts === 'refused') return 'refused';
    const binding = JSON.stringify([hash, item, inline?.index, onlyPassword, codeOnly, allowDomainMismatch, tabOrigin, originOf(frame.url), frame.frameId, frame.documentId, report]);
    if (pending && pending.binding !== binding) return 'refused';
    const prompt = !onPageLoad && onDestination;
    if (hosts === 'insecureDestination' || (hosts.length && !pending)) {
      if (!(await active()) || (inline && !(await inline.check()))) return 'locked';
      if (hosts === 'insecureDestination') {
        if (prompt) prompt({ kind: 'destinations', challenge: null, hosts: [...new Set(report.origins.map(url => new URL(url).host))], username });
        return hosts;
      }
      if (!prompt) return 'refused';
      const challenge = crypto.randomUUID();
      destinations.set(tabId, { challenge, binding, active, used: false });
      prompt({ kind: 'destinations', challenge, hosts, username });
      return 'destination';
    }
    const code = !onPageLoad && totp && (codeOnly || frame.report.code) ? await freshCode(totp) : '';
    await beforeFillHook?.(tabId);
    const current = await allEntries(scope);
    const live = current?.entries.find(e => e.item === item);
    if (!live || entryDraftHash(live) !== hash) return 'refused';
    const now = await browser.tabs.get(tabId).catch(() => null);
    if (!now?.url || !sameOrigin(now.url, tab.url)) return 'nothing';
    if (inline) {
      if (frame.documentId !== inline.documentId || frame.frameId !== preferredFrameId || !now.active) return 'pageChanged';
      const prefs = await readPrefs();
      if (prefs.inlineMenu === 'off' ||
          isDomainExcluded(now.url, prefs.excludedDomains) || isDomainExcluded(frame.url, prefs.excludedDomains) ||
          !(await inline.check())) return 'nothing';
    }
    if (!(await active())) return 'locked';
    if (pending) {
      if (destinations.get(tabId) !== pending) return 'refused';
      destinations.delete(tabId);
    }
    const request: FillRequest = {
      runId,
      destinationKey: report.key,
      ...(inline ? { targetId: inline.targetId } : {}),
      username: codeOnly ? '' : username,
      password: codeOnly ? '' : login.password,
      code,
      wait: !pending && !codeOnly && !onlyPassword,
      ...(onlyPassword ? { onlyPassword: true } : {}),
      ...(codeOnly ? { codeOnly: true } : {}),
      ...(onPageLoad ? { onPageLoad: true } : {}),
      ...(allowSameOriginHttp && originOf(frame.url)?.startsWith('http://') ? { allowSameOriginHttp: true } : {}),
    };
    const fillCall = browser.scripting
      .executeScript({
        target,
        func: (r: FillRequest) => (globalThis as { __pnFill?: FillApi }).__pnFill?.fill(r),
        args: [request],
      })
      .then((res) => res[0]?.result)
      .catch(() => null);
    const outcome = outcomeOf(parseResult(await within(fillCall, RUN_LIMIT_MS, null)));
    if (outcome === 'filled' || outcome === 'waiting' || outcome === 'usernameOnly') {
      void flashBadge('saved');
      if (!onPageLoad && !login.item.startsWith('shared:')) await markFilled(login.item);
    }
    if (!onPageLoad) {
      await maybeCopyTotpOnFill(outcome, {
        codeOnly,
        frameHasCode: frame.report.code,
        totp,
      });
    }
    return outcome;
  } finally {
    runs.delete(runId);
  }
}

/** Fill a freshly generated password into the focused new-password / confirm-password fields in `frameId`. */
export async function runGeneratedPasswordFill(
  tabId: number,
  frameId: number,
  password: string,
  pageUrl: string,
  frameUrl = pageUrl,
  documentId?: string,
  targetId?: string,
  check: () => Promise<boolean> = isUnlocked,
  allowWhenInlineOff = false,
): Promise<FillOutcome> {
  if (!password) return 'nothing';
  return runFocusedFill(tabId, frameId, { password, ...(targetId !== undefined ? { targetId } : {}) }, pageUrl, frameUrl, documentId, check, allowWhenInlineOff);
}

export async function runFocusedFill(
  tabId: number, frameId: number, payload: Omit<TextFillRequest, 'runId'> | { password: string; targetId?: string },
  pageUrl: string, frameUrl: string, documentId: string | undefined, check: () => Promise<boolean>,
  allowWhenInlineOff = false,
): Promise<FillOutcome> {
  const active = await watchUnlock();
  if (!active) return 'locked';
  if (!secure(pageUrl) || !secure(frameUrl)) return 'insecure';
  if ((!('password' in payload) && !payload.targetId) || (payload.targetId !== undefined && !payload.targetId) || !(await check())) return 'nothing';
  const tab = await browser.tabs.get(tabId).catch(() => null);
  if (!tab?.url || !clippable(tab.url) || !sameOrigin(tab.url, pageUrl)) return 'pageChanged';
  if (!sameSite(frameUrl, tab.url)) return 'pageChanged';
  const found = await allEntries('autofill');
  if (!found) return 'locked';
  const warning = await getSiteWarning(tabId, tab.url, loginsOf(found.entries));
  if (warning) return warning === 'locked' ? 'locked' : 'lookalike';
  const runId = crypto.randomUUID();
  const run: Run = { tabId, frames: [], answered: new Set() };
  runs.set(runId, run);
  try {
    await beforeFillHook?.(tabId);
    const focused: Target = documentId ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [frameId] };
    const asked = await within(ask(tabId, runId, 'login', { target: focused, frameId }), RUN_LIMIT_MS, 0);
    if (!asked) return 'nothing';
    await collected(run, asked);
    const frame = run.frames.find((f) => f.frameId === frameId);
    if (!frame || !sameOrigin(frame.url, frameUrl) || (documentId && frame.documentId !== documentId)) return 'pageChanged';
    if (frameId !== 0 && !documentId && frame.url.split('#', 1)[0] !== frameUrl.split('#', 1)[0]) return 'pageChanged';
    if (frameId !== 0 && !(await scriptedFrames(tabId, [frameId], focused)).has(frameId)) return 'nothing';
    const current = await browser.tabs.get(tabId);
    if (!current.url || !sameOrigin(current.url, tab.url)) return 'pageChanged';
    const prefs = await readPrefs();
    if (!current.active || (!allowWhenInlineOff && prefs.inlineMenu === 'off') || isDomainExcluded(current.url, prefs.excludedDomains) ||
        isDomainExcluded(frame.url, prefs.excludedDomains)) return 'pageChanged';
    const target: Target = frame.documentId ? { tabId, documentIds: [frame.documentId] } : { tabId, frameIds: [frameId] };
    const report = await inspectDestination(target, runId, 'password' in payload ? 'generated' : 'text', payload.targetId);
    if (!report) return 'refused';
    const hosts = destinationHosts(frame.url, report.origins);
    if (hosts === 'insecureDestination') return hosts;
    if (hosts === 'refused' || hosts.length) return 'refused';
    if (!(await check()) || !(await active())) return 'locked';
    const req = { runId, ...payload, destinationKey: report.key };
    const call = browser.scripting
      .executeScript({
        target,
        func: (r: NewPasswordFillRequest | TextFillRequest) => {
          const api = (globalThis as { __pnFill?: FillApi }).__pnFill;
          return 'password' in r ? api?.fillNewPassword(r) : api?.fillText(r);
        },
        args: [req],
      })
      .then((res) => res[0]?.result)
      .catch(() => null);
    const result = parseResult(await within(call, RUN_LIMIT_MS, null));
    if (result.filled.length > 0) {
      void flashBadge('saved');
      return 'filled';
    }
    return result.reason ?? 'nothing';
  } catch {
    return 'nothing';
  } finally {
    runs.delete(runId);
  }
}

const FILL_REFRESH_MIN_MS = 10_000;
const FILL_REFRESH_WAIT_MS = 1_200;
let lastFillRefresh = 0;
/** Serialize rapid presses of the fill shortcut so a quick second press waits
 *  for the first fill to save `CYCLE_KEY` and finish its `fill.js` run instead
 *  of colliding on `open.clear()` and falling back to copy/popup. */
let shortcutTask: Promise<void> = Promise.resolve();

/**
 * The login key: fill a login of this page's own site (`SAME_SITE_TIER`); an
 * equivalent domain fills from the window. A press fills the strongest match,
 * one within `CYCLE_MS` the next (the list wraps). No field for it: copy
 * (username, then password); without one match, the window opens.
 */
export function fillLoginShortcut(): Promise<void> {
  shortcutTask = shortcutTask.then(runFillLoginShortcut, runFillLoginShortcut);
  return shortcutTask;
}

async function runFillLoginShortcut(): Promise<void> {
  const tab = await activeTab();
  const unlocked = tab?.url ? await isUnlocked() : false;
  let found = tab?.url && unlocked ? await allEntries('privateAutofill') : null;
  if (found && tab?.id != null && tab.url && await getSiteWarning(tab.id, tab.url, loginsOf(found.entries))) {
    openPopupHook?.(tab.url);
    return;
  }
  const lastFill = unlocked ? await readLastFill() : {};
  let matches = found && tab?.url ? keyLogins(loginsOf(found.entries), tab.url, lastFill) : [];
  // Only a login of an equivalent domain: the copy holds the site's logins,
  // so no pull; the window opens at once and names their sites.
  const equivalentOnly = !!found && !!tab?.url && matches.length === 0 && matchLogins(loginsOf(found.entries), tab.url).length > 0;
  if (unlocked && tab?.url && matches.length === 0 && !equivalentOnly) {
    const now = Date.now();
    const synced = await lastPullAt();
    if (now - lastFillRefresh >= FILL_REFRESH_MIN_MS && (!synced || now - synced >= FILL_REFRESH_MIN_MS)) {
      lastFillRefresh = now;
      await within(pull().catch(() => undefined), FILL_REFRESH_WAIT_MS, undefined);
      found = await allEntries('privateAutofill');
      matches = found ? keyLogins(loginsOf(found.entries), tab.url, lastFill) : [];
    }
  }
  if (matches.length && tab?.url && tab.id != null) {
    const url = tab.url;
    const order = matches.filter((login) => permitsLoginTransport(login, url)).map((e) => e.item);
    if (!order.length) {
      await flashBadge('problem');
      return;
    }
    const prev = (await browser.storage.session.get(CYCLE_KEY))[CYCLE_KEY] as Cycle | undefined;
    const press = nextFill(order, tab.url, prev, Date.now(), CYCLE_MS);
    const outcome = await runFill(press.order[press.index]!, tab.id);
    if (outcome === 'insecure' || outcome === 'insecureDestination' || outcome === 'refused' || outcome === 'lookalike' || outcome === 'locked') {
      await flashBadge('problem');
      return;
    }
    if (outcome === 'filled' || outcome === 'waiting' || outcome === 'usernameOnly') {
      await browser.storage.session.set({ [CYCLE_KEY]: { ...press, at: Date.now() } satisfies Cycle });
      return;
    }
  }
  await copyLoginShortcut(openPopupHook ?? undefined);
}

const PAGE_LOAD_SPA_RETRY_MS = 600;
const pageLoadState = new Map<number, { key: string; retryTimer?: ReturnType<typeof setTimeout> }>();

function pageLoadKey(url: string): string | null {
  try {
    const u = new URL(url);
    return u.origin && u.origin !== 'null' ? `${u.origin}${u.pathname}` : null;
  } catch {
    return null;
  }
}

/** Forget a tab's page-load autofill dedupe state (called on navigation start or tab close). */
export function clearAutoFillTab(tabId: number): void {
  const cur = pageLoadState.get(tabId);
  if (cur?.retryTimer) clearTimeout(cur.retryTimer);
  pageLoadState.delete(tabId);
}

/**
 * Opt-in automatic autofill when an active tab finishes loading.
 * Runs only while connected with logins, unlocked, and `prefs.autofillOnPageLoad`
 * is on; requires HTTPS/localhost, strict same-site match (`SAME_SITE_TIER`),
 * and same-origin frame; injects nothing on non-matching sites.
 */
export async function maybeAutofillOnPageLoad(tabId: number, tabUrl: string): Promise<void> {
  if (!tabUrl || !clippable(tabUrl) || !secure(tabUrl) || isOurOrigin(tabUrl)) return;
  const key = pageLoadKey(tabUrl);
  if (!key || pageLoadState.get(tabId)?.key === key) return;

  const [conn, prefs, unlocked] = await Promise.all([readConnection(), readPrefs(), isUnlocked()]);
  if (!conn?.logins || !prefs.autofillOnPageLoad || !unlocked) return;
  if (isDomainExcluded(tabUrl, prefs.excludedDomains)) return;

  const found = await allEntries('privateAutofill');
  if (!found) return;
  const lastFill = await readLastFill();
  const matches = keyLogins(loginsOf(found.entries), tabUrl, lastFill).filter((l) => Boolean(l.username || l.password) && pageLoadMatch(l, tabUrl));
  if (!matches.length) return;
  if (pageLoadState.get(tabId)?.key === key) return;

  clearAutoFillTab(tabId);
  const slot: { key: string; retryTimer?: ReturnType<typeof setTimeout> } = { key };
  pageLoadState.set(tabId, slot);

  const loginId = matches[0]!.item;
  const outcome = await runFill(loginId, tabId, { minTier: SAME_SITE_TIER, pageUrl: tabUrl, onPageLoad: true });
  if (outcome !== 'nothing' || pageLoadState.get(tabId) !== slot) return;

  // One bounded retry for client-rendered SPAs that mount login fields shortly after load.
  slot.retryTimer = setTimeout(() => {
    slot.retryTimer = undefined;
    if (pageLoadState.get(tabId) !== slot) return;
    void (async () => {
      const [tab, latestPrefs, stillOpen] = await Promise.all([
        browser.tabs.get(tabId).catch(() => null),
        readPrefs(),
        isUnlocked(),
      ]);
      if (pageLoadState.get(tabId) !== slot) return;
      if (!tab?.active || !tab.url || pageLoadKey(tab.url) !== key) return;
      if (!latestPrefs.autofillOnPageLoad || !stillOpen || isDomainExcluded(tab.url, latestPrefs.excludedDomains)) return;
      await runFill(loginId, tabId, { minTier: SAME_SITE_TIER, pageUrl: tab.url, onPageLoad: true });
    })();
  }, PAGE_LOAD_SPA_RETRY_MS);
}
