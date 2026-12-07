/**
 * One fill, from the background: check the login against the tab, put the
 * fill script into the tab's frames, hear what each could fill, and send the
 * login to one frame. The secret stays here until that last step.
 *
 * The frames answer the probe with a message, not a return value, because a
 * message carries the frame's address from the browser. That message is the
 * only one the background takes from a script inside a site, and it can do
 * one thing: help choose a frame of a run that is open for its own tab.
 * Spec: docs/internal/plans/click-to-fill.md (sections 3.2, 3.8 and 8)
 */
import { browser, type Browser } from 'wxt/browser';
import { generateTotpCode, parseTotpInput, totpSecondsRemaining } from '@notes/shared';
import type { IdentityCopyEntry } from '@notes/shared/extension';
import { clippable } from './clipping';
import { readConnection } from './connection';
import { chooseFrame, originOf, secure, type ProbedFrame } from './fill/choose';
import {
  identityFillValues,
  type FillApi,
  type FillOutcome,
  type FillPart,
  type FillReason,
  type FillRequest,
  type FrameReport,
  type FrameResult,
  type IdentityFillRequest,
  type IdentityFrameResult,
  type IdentityProbeReport,
  type NewPasswordFillRequest,
} from './fill/types';
import { allEntries, copyLoginShortcut, isUnlocked, lastPullAt, pull } from './logins';
import { markFilled, nextFill, readLastFill, type Cycle } from './lastFill';
import { keyLogins, loginMatchTier, loginsOf, matchLogins, sameSite, SAME_SITE_TIER, type MatchTier } from './match';
import { isOurOrigin } from './passkeyWire';
import { flashBadge } from './queue';
import { copySecret } from './clipboard';
import { readPrefs } from './prefs';
import { activeTab } from './tabs';

// Spec: docs/internal/plans/click-to-fill.md (section 3.2, steps 4 and 8)
const COLLECT_MS = 1200;
const SUBFRAME_GRACE_MS = 350;
const RUN_LIMIT_MS = 4000;
// Spec: docs/internal/plans/click-to-fill.md (section 4.4)
const CODE_MIN_LEFT_S = 3;
// Spec: docs/internal/plans/click-to-fill.md (section 3.8)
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

interface Run {
  tabId: number;
  frames: ProbedFrame[];
  /** The frames that answered, with or without something to fill. */
  answered: Set<number>;
  onAnswer?: () => void;
}

interface ProbedIdentityFrame {
  frameId: number;
  documentId?: string;
  url: string;
  report: IdentityProbeReport;
}

interface IdentityRun {
  tabId: number;
  frames: ProbedIdentityFrame[];
  answered: Set<number>;
  onAnswer?: () => void;
}

const runs = new Map<string, Run>();
const identityRuns = new Map<string, IdentityRun>();
let beforeFillHook: ((tabId: number) => void) | null = null;

/** Let the inline autofill controller suppress re-opening during synthetic focus events. */
export function registerInlineFillHook(hook: (tabId: number) => void): void {
  beforeFillHook = hook;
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
export function onFillProbe(msg: unknown, sender: Browser.runtime.MessageSender): void {
  const m = msg as { runId?: unknown; report?: unknown } | null;
  const run = typeof m?.runId === 'string' ? runs.get(m.runId) : undefined;
  const frameId = sender.frameId;
  if (!run || sender.id !== browser.runtime.id || sender.tab?.id !== run.tabId || typeof frameId !== 'number') return;
  if (run.answered.has(frameId)) return;
  run.answered.add(frameId);
  const report = sender.url ? parseReport(m?.report) : null;
  if (report && sender.url) run.frames.push({ frameId, documentId: (sender as { documentId?: string }).documentId, url: sender.url, report });
  run.onAnswer?.();
}

/** A frame's answer to an identity probe, bound to the open run and tab. */
export function onIdentityFillProbe(msg: unknown, sender: Browser.runtime.MessageSender): void {
  const m = msg as { runId?: unknown; report?: unknown } | null;
  const run = typeof m?.runId === 'string' ? identityRuns.get(m.runId) : undefined;
  const frameId = sender.frameId;
  if (!run || sender.id !== browser.runtime.id || sender.tab?.id !== run.tabId || typeof frameId !== 'number') return;
  if (run.answered.has(frameId)) return;
  run.answered.add(frameId);
  const report = sender.url ? parseIdentityReport(m?.report) : null;
  if (report && sender.url) run.frames.push({ frameId, documentId: (sender as { documentId?: string }).documentId, url: sender.url, report });
  run.onAnswer?.();
}

type Target = Parameters<typeof browser.scripting.executeScript>[0]['target'];

/** Put the script into the tab and ask every frame. Returns how many frames
 *  actually started a probe. Some browsers refuse the whole call when one
 *  frame cannot be entered: then the top frame alone is asked. */
async function ask(tabId: number, runId: string, kind: 'login' | 'identity' = 'login'): Promise<number> {
  const call = async (target: Target): Promise<number> => {
    await browser.scripting.executeScript({ target, files: ['/fill.js' as never] });
    const asked = await browser.scripting.executeScript({
      target,
      func: (id: string, mode: 'login' | 'identity') => {
        const api = (globalThis as { __pnFill?: FillApi }).__pnFill;
        return Boolean(mode === 'identity' ? api?.probeIdentity(id) : api?.probe(id));
      },
      args: [runId, kind],
    });
    return asked.filter((r) => r.result === true).length;
  };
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

/**
 * The frames of the tab where the page's own scripts run. A sub-frame
 * sandboxed without `allow-scripts` runs none, and the fill script cannot see
 * that from inside a frame of another origin of the same site, where its
 * frame element is hidden from it (beta #217). A constant function sent to
 * the frame's own world runs only where scripts run. No answer at all: none.
 */
async function scriptedFrames(tabId: number): Promise<Set<number>> {
  const results = await within(
    browser.scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', func: () => true }).catch(() => null),
    RUN_LIMIT_MS,
    null,
  );
  return new Set((results ?? []).filter((r) => r.result === true).map((r) => r.frameId));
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
 * Fill the identity `identity` into the best secure frame of `tabId`: the top
 * frame, or a sub-frame of the tab's own site (`sameSite`, the rule a login
 * match uses). A frame of another site (an ad, a widget) never gets it, however
 * many fields or focus it reports: its own page writes that report.
 */
async function runIdentityFill(identity: IdentityCopyEntry, tabId: number, tab: Browser.tabs.Tab): Promise<FillOutcome> {
  if (!tab.url || !clippable(tab.url)) return 'blockedPage';

  const runId = crypto.randomUUID();
  const run: IdentityRun = { tabId, frames: [], answered: new Set() };
  identityRuns.set(runId, run);
  try {
    const asked = await within(ask(tabId, runId, 'identity'), RUN_LIMIT_MS, 0);
    if (!asked) return 'nothing';
    await collected(run, asked);

    const inFrames = run.frames.some((f) => f.frameId !== 0) ? await scriptedFrames(tabId) : null;
    const frames = run.frames.filter((f) => (f.frameId === 0 ? sameOrigin(f.url, tab.url!) : !!inFrames?.has(f.frameId) && sameSite(f.url, tab.url!)));
    const matching = frames.filter((f) => f.report.count > 0);
    const eligible = matching.filter((f) => secure(f.url));
    if (!eligible.length) return matching.length ? 'insecure' : 'nothing';

    eligible.sort(
      (a, b) =>
        Number(b.report.focused) - Number(a.report.focused) ||
        b.report.count - a.report.count ||
        Number(b.frameId === 0) - Number(a.frameId === 0) ||
        a.frameId - b.frameId,
    );
    const frame = eligible[0]!;

    const now = await browser.tabs.get(tabId).catch(() => null);
    if (!now?.url || !sameOrigin(now.url, tab.url)) return 'nothing';

    const request: IdentityFillRequest = { runId, identity: identityFillValues(identity) };
    const target: Target = frame.documentId ? { tabId, documentIds: [frame.documentId] } : { tabId, frameIds: [frame.frameId] };
    const fillCall = browser.scripting
      .executeScript({
        target,
        func: (r: IdentityFillRequest) => (globalThis as { __pnFill?: FillApi }).__pnFill?.fillIdentity(r),
        args: [request],
      })
      .then((res) => res[0]?.result)
      .catch(() => null);
    const result = parseIdentityResult(await within(fillCall, RUN_LIMIT_MS, null));
    if (result.filled > 0) {
      void flashBadge('saved');
      await markFilled(identity.item);
      return 'filled';
    }
    return result.reason ?? 'nothing';
  } finally {
    identityRuns.delete(runId);
  }
}

export interface FillOptions {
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

/** Fill the login or identity `item` into the tab `tabId`. */
export async function runFill(
  item: string,
  tabId: number,
  { allowDomainMismatch = false, minTier = SAME_SITE_TIER, pageUrl, onlyPassword = false, codeOnly = false, onPageLoad = false }: FillOptions = {},
): Promise<FillOutcome> {
  if (!(await isUnlocked())) return 'locked';
  const found = await allEntries();
  if (!found) return 'nothing';
  // One read of the tab for the whole run: the checks below and the
  // re-check before the secret leaves all compare against it.
  const tab = await browser.tabs.get(tabId).catch(() => null);
  if (!tab?.url) return 'blockedPage';
  if (pageUrl !== undefined && (originOf(tab.url) === null || originOf(tab.url) !== originOf(pageUrl))) return 'pageChanged';
  const entry = found.entries.find((e) => e.item === item);
  if (entry?.kind === 'identity') return runIdentityFill(entry, tabId, tab);
  const login = entry?.kind === 'login' ? entry : undefined;
  if (!login) return 'nothing';
  if (!clippable(tab.url)) return 'blockedPage';
  if (onPageLoad && (!secure(tab.url) || isOurOrigin(tab.url))) return 'blockedPage';
  if (!allowDomainMismatch && loginMatchTier(login, tab.url) < Math.max(1, minTier)) return 'noMatch';

  const runId = crypto.randomUUID();
  const run: Run = { tabId, frames: [], answered: new Set() };
  runs.set(runId, run);
  try {
    const asked = await within(ask(tabId, runId), RUN_LIMIT_MS, 0);
    if (!asked) return 'nothing';
    await collected(run, asked);

    // Frame 0 must stay on the same origin as the tab (client-side SPA
    // navigation via pushState/replaceState/hash keeps Firefox's sender.url on
    // the initial document URL, while remaining same-origin). A sub-frame is
    // filled only where the page's own scripts run; skip the MAIN-world check
    // when no sub-frame answered.
    const inFrames = run.frames.some((f) => f.frameId !== 0) ? await scriptedFrames(tabId) : null;
    const frames = run.frames.filter((f) => (f.frameId === 0 ? sameOrigin(f.url, tab.url!) : !!inFrames?.has(f.frameId)));
    const totp = login.totp ? parseTotpInput(login.totp) : null;
    const tabOrigin = originOf(tab.url);
    const { frame, insecure } = chooseFrame(frames, login, onPageLoad ? false : !!totp, { allowDomainMismatch, tabOrigin, onPageLoad });
    if (!frame) {
      const reason =
        frames.find((f) => f.frameId === 0)?.report.reason ??
        (allowDomainMismatch
          ? frames.find((f) => originOf(f.url) === tabOrigin && f.report.reason)?.report.reason
          : frames.find((f) => matchLogins([login], f.url).length > 0 && f.report.reason)?.report.reason);
      return insecure ? 'insecure' : (reason ?? 'nothing');
    }

    const code = !onPageLoad && totp && (codeOnly || frame.report.code) ? await freshCode(totp) : '';
    const now = await browser.tabs.get(tabId).catch(() => null);
    if (!now?.url || !sameOrigin(now.url, tab.url)) return 'nothing';

    beforeFillHook?.(tabId);
    const request: FillRequest = {
      runId,
      username: codeOnly ? '' : login.username,
      password: codeOnly ? '' : login.password,
      code,
      wait: !codeOnly && !onlyPassword,
      ...(onlyPassword ? { onlyPassword: true } : {}),
      ...(codeOnly ? { codeOnly: true } : {}),
      ...(onPageLoad ? { onPageLoad: true } : {}),
    };
    const target: Target = frame.documentId ? { tabId, documentIds: [frame.documentId] } : { tabId, frameIds: [frame.frameId] };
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
      if (!onPageLoad) await markFilled(login.item);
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
export async function runGeneratedPasswordFill(tabId: number, frameId: number, password: string, pageUrl: string): Promise<FillOutcome> {
  if (!password) return 'nothing';
  const tab = await browser.tabs.get(tabId).catch(() => null);
  if (!tab?.url || !clippable(tab.url) || !sameOrigin(tab.url, pageUrl)) return 'pageChanged';
  if (frameId !== 0) {
    const inFrames = await scriptedFrames(tabId);
    if (!inFrames.has(frameId)) return 'nothing';
  }
  beforeFillHook?.(tabId);
  const target: Target = { tabId, frameIds: [frameId] };
  try {
    await browser.scripting.executeScript({ target, files: ['/fill.js' as never] });
    const req: NewPasswordFillRequest = { password };
    const call = browser.scripting
      .executeScript({
        target,
        func: (r: NewPasswordFillRequest) => (globalThis as { __pnFill?: FillApi }).__pnFill?.fillNewPassword(r),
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
 * The login key: fill a login of this page. Only logins of the page's own
 * site count (`SAME_SITE_TIER`): one saved for an equivalent domain fills
 * from the window, which names the site it was saved for. The first press
 * fills the strongest match, the one filled last among equals; a press
 * within `CYCLE_MS` of a fill fills the next one, and the list wraps. On a
 * cache miss while unlocked, runs one bounded delta pull (10s throttle)
 * before falling back. Where the page has no field for it, copy as the key
 * always did (the username, then the password); with no match, or several
 * and nothing to fill, the window opens.
 */
export function fillLoginShortcut(): Promise<void> {
  const run = (): Promise<void> => runFillLoginShortcut();
  shortcutTask = shortcutTask.then(run, run);
  return shortcutTask;
}

async function runFillLoginShortcut(): Promise<void> {
  const tab = await activeTab();
  const unlocked = tab?.url ? await isUnlocked() : false;
  let found = tab?.url && unlocked ? await allEntries() : null;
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
      found = await allEntries();
      matches = found ? keyLogins(loginsOf(found.entries), tab.url, lastFill) : [];
    }
  }
  if (matches.length && tab?.url && tab.id != null) {
    const order = matches.map((e) => e.item);
    const prev = (await browser.storage.session.get(CYCLE_KEY))[CYCLE_KEY] as Cycle | undefined;
    const press = nextFill(order, tab.url, prev, Date.now(), CYCLE_MS);
    const outcome = await runFill(press.order[press.index]!, tab.id);
    if (outcome === 'filled' || outcome === 'waiting' || outcome === 'usernameOnly') {
      await browser.storage.session.set({ [CYCLE_KEY]: { ...press, at: Date.now() } satisfies Cycle });
      return;
    }
  }
  await copyLoginShortcut();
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

  const found = await allEntries();
  if (!found) return;
  const lastFill = await readLastFill();
  const matches = keyLogins(loginsOf(found.entries), tabUrl, lastFill).filter((l) => Boolean(l.username || l.password));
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
      if (!latestPrefs.autofillOnPageLoad || !stillOpen) return;
      await runFill(loginId, tabId, { minTier: SAME_SITE_TIER, pageUrl: tab.url, onPageLoad: true });
    })();
  }, PAGE_LOAD_SPA_RETRY_MS);
}
