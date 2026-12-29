import { browser, type Browser } from 'wxt/browser';
import type { LoginCopyEntry } from '@notes/shared/extension';
import { readConnection } from '../connection';
import { clippable } from '../clipping';
import { originOf, secure } from '../fill/choose';
import type { InlineTheme, NotifyFormKind, NotifyHostCommand } from '../inlineTypes';
import { isUnlocked, PENDING_SAVE_KEY, STAGE_USERNAME_KEY } from '../logins';
import { clearSiteTrust } from '../lookalike';
import { matchLogins, sameSite } from '../match';
import { isOurOrigin } from '../passkeyWire';
import type { PopupRoute } from '../route';

export const SAVE_PROMPT_TTL_MS = 180_000;
export const STAGE_USERNAME_TTL_MS = 120_000;
export const SPA_SETTLE_MS = 1200;
export const CONFIRM_HOLD_MS = 2200;
const RATE_WINDOW_MS = 300_000;
const MAX_PROMPTS_PER_ORIGIN = 5;
const RATE_KEY = 'notifyOriginRates';

export interface NotifyBgDeps {
  openPopupOn: (route: Omit<PopupRoute, 'at'>) => void;
}

export interface PendingSavePrompt {
  id: string;
  tabId: number;
  submittingFrameId: number;
  documentId?: string;
  url: string;
  tabUrl: string;
  username: string;
  password: string;
  currentPassword: string;
  newPassword: string;
  isSignup: boolean;
  formKind: NotifyFormKind;
  generatedFilled: boolean;
  state: 'guiding' | 'settling' | 'ready' | 'confirmed';
  guided?: { item: string; hash: string; unlock: string };
  mode?: 'unlock' | 'add' | 'update';
  theme: InlineTheme;
  notifyNonce: string;
  candidateIds: string[];
  sharedCandidates?: boolean;
  guardUntilMs: number;
  createdAt: number;
  expiresAt: number;
  /** True once `tabs.onUpdated` observed a page load after capture (for Firefox,
   *  where `MessageSender.documentId` is unavailable). */
  navigated?: boolean;
  confirmedMessage?: string;
  confirmedError?: boolean;
}

interface StagedUsername {
  username: string;
  url: string;
  expiresAt: number;
}

export interface NotifyPortSlot {
  trustChallenge?: string | null;
  port: Browser.runtime.Port;
  portKey: string;
  verified: boolean;
  choices?: { requestId: string; promptId: string; nonce: string; hashes: Map<string, string> };
}

interface RateBucket {
  lastAt: number;
  lastFingerprint: string;
}

export let deps: NotifyBgDeps = { openPopupOn: () => {} };
export const settleTimers = new Map<number, ReturnType<typeof setTimeout>>();
export const confirmTimers = new Map<number, ReturnType<typeof setTimeout>>();
export const livePorts = new Map<number, NotifyPortSlot>();
export const tabRates = new Map<number, RateBucket>();
export let lockGeneration = 0;
let pendingWriteQueue: Promise<unknown> = Promise.resolve();
let stageWriteQueue: Promise<unknown> = Promise.resolve();

export function bumpLockGeneration(): void {
  lockGeneration += 1;
}

export function enqueuePendingWrite<T>(fn: () => Promise<T>): Promise<T> {
  const next = pendingWriteQueue.then(fn, fn);
  pendingWriteQueue = next.catch(() => undefined);
  return next;
}

export function reservePrompt(tabId: number, origin: string, fingerprint: string, now: number, gen: number): Promise<boolean> {
  return enqueuePendingWrite(async () => {
    const last = tabRates.get(tabId);
    if (last?.lastFingerprint === fingerprint && now - last.lastAt < 5000) return false;
    const stored = (await browser.storage.session.get(RATE_KEY))[RATE_KEY] as Record<string, number[]> | undefined;
    const rates: Record<string, number[]> = {};
    for (const [site, times] of Object.entries(stored ?? {})) {
      const recent = times.filter((ts) => now - ts < RATE_WINDOW_MS);
      if (recent.length) rates[site] = recent;
    }
    const bucket = (rates[origin] ??= []);
    if (bucket.length >= MAX_PROMPTS_PER_ORIGIN || gen !== lockGeneration) return false;
    bucket.push(now);
    await browser.storage.session.set({ [RATE_KEY]: rates });
    if (gen !== lockGeneration) return false;
    tabRates.set(tabId, { lastAt: now, lastFingerprint: fingerprint });
    return true;
  });
}

export function enqueueStageWrite<T>(fn: () => Promise<T>): Promise<T> {
  const next = stageWriteQueue.then(fn, fn);
  stageWriteQueue = next.catch(() => undefined);
  return next;
}

export function configureNotifyBg(next: NotifyBgDeps): void {
  deps = next;
}

export function clearTimer(map: Map<number, ReturnType<typeof setTimeout>>, tabId: number): void {
  const tmr = map.get(tabId);
  if (tmr) {
    clearTimeout(tmr);
    map.delete(tabId);
  }
}

export function sendNotifyHost(
  tabId: number,
  cmd: NotifyHostCommand,
  frameId = 0,
  documentId?: string,
): Promise<unknown> {
  const opts: Record<string, unknown> = { frameId };
  if (documentId && frameId === 0) opts.documentId = documentId;
  return browser.tabs.sendMessage(tabId, cmd, opts as never).catch(() => undefined);
}

async function storedPending(): Promise<Record<string, PendingSavePrompt>> {
  const stored = await browser.storage.session.get(PENDING_SAVE_KEY);
  return (stored[PENDING_SAVE_KEY] as Record<string, PendingSavePrompt> | undefined) ?? {};
}

function livePending(raw: Record<string, PendingSavePrompt>, now: number): Record<string, PendingSavePrompt> {
  const live: Record<string, PendingSavePrompt> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v && typeof v === 'object' && v.expiresAt > now) live[k] = v;
  }
  return live;
}

export async function readAllPending(now = Date.now()): Promise<Record<string, PendingSavePrompt>> {
  return livePending(await storedPending(), now);
}

export async function readPendingForTab(tabId: number, now = Date.now()): Promise<PendingSavePrompt | null> {
  const all = await readAllPending(now);
  return all[String(tabId)] ?? null;
}

export async function writePendingForTab(
  tabId: number,
  pending: PendingSavePrompt,
  expectedLockGen: number,
  requireUnlocked = false,
  expectedId?: string,
  expectedNonce?: string,
): Promise<boolean> {
  return enqueuePendingWrite(async () => {
    if (expectedLockGen !== lockGeneration) return false;
    if (requireUnlocked && !(await isUnlocked())) return false;
    const all = await readAllPending();
    if (!(await readConnection())?.logins || expectedLockGen !== lockGeneration) return false;
    const current = all[String(tabId)];
    if (expectedId !== undefined && (current?.id !== expectedId || current.state === 'confirmed')) return false;
    // Navigation can replace the bar without changing the prompt ID. A late refresh must not restore the old nonce.
    if (expectedNonce !== undefined && current?.notifyNonce !== expectedNonce) return false;
    all[String(tabId)] = pending;
    return browser.storage.session.set({ [PENDING_SAVE_KEY]: all }).then(() => true, () => false);
  });
}

/** Atomically mark a still-settling pending save prompt as navigated so a
 *  concurrent drop/promotion/lock can never be overwritten with stale data. */
export async function markPendingNavigated(
  tabId: number,
  pendingId: string,
  expectedLockGen: number,
  requireUnlocked: boolean,
): Promise<boolean> {
  return enqueuePendingWrite(async () => {
    if (expectedLockGen !== lockGeneration) return false;
    if (requireUnlocked && !(await isUnlocked())) return false;
    const all = await readAllPending();
    if (!(await readConnection())?.logins || expectedLockGen !== lockGeneration) return false;
    const cur = all[String(tabId)];
    if (!cur || cur.id !== pendingId || cur.state !== 'settling' || cur.navigated) return false;
    all[String(tabId)] = { ...cur, navigated: true };
    await browser.storage.session.set({ [PENDING_SAVE_KEY]: all }).catch(() => undefined);
    return true;
  });
}

export async function readStageUsername(tabId: number, url: string, now = Date.now()): Promise<string> {
  const all =
    ((await browser.storage.session.get(STAGE_USERNAME_KEY))[STAGE_USERNAME_KEY] as
      | Record<string, StagedUsername>
      | undefined) ?? {};
  const entry = all[String(tabId)];
  if (!entry || entry.expiresAt <= now) return '';
  if (secure(entry.url) && !secure(url)) return '';
  if (!sameSite(entry.url, url) && originOf(entry.url) !== originOf(url)) return '';
  return entry.username;
}

export function writeStageUsername(tabId: number, entry: null): Promise<void>;
export function writeStageUsername(
  tabId: number,
  entry: StagedUsername,
  expectedLockGen: number,
  requireUnlocked?: boolean,
): Promise<void>;
export async function writeStageUsername(
  tabId: number,
  entry: StagedUsername | null,
  expectedLockGen?: number,
  requireUnlocked = false,
): Promise<void> {
  return enqueueStageWrite(async () => {
    if (entry && expectedLockGen !== lockGeneration) {
      return;
    }
    if (entry && requireUnlocked && !(await isUnlocked())) {
      return;
    }
    const now = Date.now();
    const raw =
      ((await browser.storage.session.get(STAGE_USERNAME_KEY))[STAGE_USERNAME_KEY] as
        | Record<string, StagedUsername>
        | undefined) ?? {};
    const next: Record<string, StagedUsername> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v && v.expiresAt > now && k !== String(tabId)) next[k] = v;
    }
    if (entry) {
      if (!(await readConnection())?.logins || expectedLockGen !== lockGeneration) return;
      next[String(tabId)] = entry;
    }
    await browser.storage.session.set({ [STAGE_USERNAME_KEY]: next }).catch(() => undefined);
  });
}

export function clearNotifyTab(tabId: number): void {
  clearTimer(settleTimers, tabId);
  clearTimer(confirmTimers, tabId);
  const slot = livePorts.get(tabId);
  if (slot) {
    if (slot.trustChallenge) clearSiteTrust(tabId, slot.trustChallenge);
    livePorts.delete(tabId);
    try {
      slot.port.disconnect();
    } catch {
      // already closed
    }
  }
  void sendNotifyHost(tabId, { type: 'notify:teardown' }, 0);
}

export async function dropNotifyTab(tabId: number, expectedId?: string): Promise<void> {
  if (expectedId === undefined) clearNotifyTab(tabId);
  await enqueuePendingWrite(async () => {
    // A confirmation can outlive its prompt. Check ownership before expiry
    // filtering so the timer still closes its own bar.
    const stored = await storedPending();
    if (expectedId !== undefined) {
      if (stored[String(tabId)]?.id !== expectedId) return;
      clearNotifyTab(tabId);
    }
    const all = livePending(stored, Date.now());
    delete all[String(tabId)];
    await browser.storage.session.set({ [PENDING_SAVE_KEY]: all }).catch(() => undefined);
  });
}

export function isSameOrEquivDestination(
  pendingUrl: string,
  destUrl: string,
  logins: readonly LoginCopyEntry[],
): boolean {
  if (secure(pendingUrl) && !secure(destUrl)) return false;
  if (!clippable(destUrl) || isOurOrigin(destUrl)) return false;
  if (originOf(pendingUrl) === originOf(destUrl) || sameSite(pendingUrl, destUrl)) return true;
  if (!logins.length) return false;
  const fromPending = new Set(matchLogins(logins, pendingUrl).map((l) => l.item));
  if (!fromPending.size) return false;
  return matchLogins(logins, destUrl).some((l) => fromPending.has(l.item));
}
