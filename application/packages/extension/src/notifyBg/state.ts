import { browser, type Browser } from 'wxt/browser';
import type { LoginCopyEntry } from '@notes/shared/extension';
import { clippable } from '../clipping';
import { originOf } from '../fill/choose';
import type { InlineTheme, NotifyFormKind, NotifyHostCommand } from '../inlineTypes';
import { isUnlocked, PENDING_SAVE_KEY, STAGE_USERNAME_KEY } from '../logins';
import { matchLogins, sameSite } from '../match';
import { isOurOrigin } from '../passkeyWire';
import type { PopupRoute } from '../route';

export const SAVE_PROMPT_TTL_MS = 180_000;
export const STAGE_USERNAME_TTL_MS = 120_000;
export const SPA_SETTLE_MS = 1200;
export const CONFIRM_HOLD_MS = 2200;
export const RATE_WINDOW_MS = 300_000;
export const MAX_PROMPTS_PER_TAB = 5;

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
  state: 'settling' | 'ready' | 'confirmed';
  theme: InlineTheme;
  notifyNonce: string;
  candidateIds: string[];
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
  port: Browser.runtime.Port;
  portKey: string;
  verified: boolean;
}

interface RateBucket {
  timestamps: number[];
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

export async function readAllPending(now = Date.now()): Promise<Record<string, PendingSavePrompt>> {
  const raw =
    ((await browser.storage.session.get(PENDING_SAVE_KEY))[PENDING_SAVE_KEY] as
      | Record<string, PendingSavePrompt>
      | undefined) ?? {};
  const live: Record<string, PendingSavePrompt> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v && typeof v === 'object' && v.expiresAt > now) live[k] = v;
  }
  return live;
}

export async function readPendingForTab(tabId: number, now = Date.now()): Promise<PendingSavePrompt | null> {
  const all = await readAllPending(now);
  return all[String(tabId)] ?? null;
}

export function writePendingForTab(tabId: number, pending: null): Promise<boolean>;
export function writePendingForTab(
  tabId: number,
  pending: PendingSavePrompt,
  expectedLockGen: number,
  requireUnlocked?: boolean,
): Promise<boolean>;
export async function writePendingForTab(
  tabId: number,
  pending: PendingSavePrompt | null,
  expectedLockGen?: number,
  requireUnlocked = false,
): Promise<boolean> {
  return enqueuePendingWrite(async () => {
    if (pending && expectedLockGen !== lockGeneration) {
      return false;
    }
    if (pending && requireUnlocked && !(await isUnlocked())) {
      return false;
    }
    const all = await readAllPending();
    if (pending) {
      if (expectedLockGen !== lockGeneration) {
        return false;
      }
      all[String(tabId)] = pending;
    } else {
      delete all[String(tabId)];
    }
    await browser.storage.session.set({ [PENDING_SAVE_KEY]: all }).catch(() => undefined);
    return true;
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
    if (expectedLockGen !== lockGeneration) return false;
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
      if (expectedLockGen !== lockGeneration) return;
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
    livePorts.delete(tabId);
    try {
      slot.port.disconnect();
    } catch {
      // already closed
    }
  }
  void sendNotifyHost(tabId, { type: 'notify:teardown' }, 0);
}

export async function dropNotifyTab(tabId: number): Promise<void> {
  clearNotifyTab(tabId);
  await writePendingForTab(tabId, null);
}

export function isSameOrEquivDestination(
  pendingUrl: string,
  destUrl: string,
  logins: readonly LoginCopyEntry[],
): boolean {
  if (!clippable(destUrl) || isOurOrigin(destUrl)) return false;
  if (originOf(pendingUrl) === originOf(destUrl) || sameSite(pendingUrl, destUrl)) return true;
  if (!logins.length) return false;
  const fromPending = new Set(matchLogins(logins, pendingUrl).map((l) => l.item));
  if (!fromPending.size) return false;
  return matchLogins(logins, destUrl).some((l) => fromPending.has(l.item));
}
