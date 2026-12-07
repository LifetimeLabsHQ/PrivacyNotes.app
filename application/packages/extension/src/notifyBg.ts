/**
 * Background coordinator for post-submit Add Login / Update Password / Unlock
 * notification bars (top-right double-iframe overlay, zero `webRequest`).
 *
 * Security invariants:
 * - Derives page/sub-frame URLs strictly from `MessageSender`, never payloads.
 * - Drops cross-site sub-frame captures via `isSubframeAllowed`.
 * - Enforces value-keyed `passwordTrusted` OR synchronous background
 *   `generatedPassword && generatedFilled` equivalence before storing pending state.
 * - Stores pending credentials strictly in MV3 RAM-only `browser.storage.session`
 *   (cleared deterministically in `lockLogins()`).
 * - Binds each notify bar iframe to a single per-mount `notifyNonce` (`notifyHello`)
 *   and runs synchronous 5-point `verifyHostNotObscured` before any mutation.
 * Spec: docs/internal/specs/save-login-parity.md (sections 1.1, 1.4 and 1.5)
 */
import { browser, type Browser } from 'wxt/browser';
import type { LoginCopyEntry } from '@notes/shared/extension';
import { newLoginField } from '@web/loginExtras';
import { bindingKeyText } from '@web/shortcutMatch';
import { clippable } from './clipping';
import { readConnection } from './connection';
import { entryDraftHash, writePopupDraft, type LoginFormDraft } from './draft';
import { displayHost } from './favicon';
import { originOf } from './fill/choose';
import { startI18n, t, uiDir } from './i18n';
import {
  clearInlineGeneratedContext,
  getInlineCaptureContext,
  isInsecureHttp,
  isOwnInlineShellSender,
  isSubframeAllowed,
  randomHex,
} from './inlineBg';
import { INLINE_CLICK_GUARD_MS } from './inlineSecurity';
import {
  ALLOWED_NOTIFY_COMMANDS,
  INLINE_PORT_NOTIFY,
  type InlineNotifyCandidate,
  type InlineNotifyLabels,
  type InlineNotifyRender,
  type InlineTheme,
  type InnerCommand,
  type NotifyCapturedCredentials,
  type NotifyFieldMessage,
  type NotifyFormKind,
  type NotifyHostCommand,
} from './inlineTypes';
import { readLastFill } from './lastFill';
import { allEntries, isUnlocked, PENDING_SAVE_KEY, STAGE_USERNAME_KEY } from './logins';
import { loginsOf, matchLogins, sameSite } from './match';
import { decideSavePrompt, normalizeNeverDomain } from './notifyDecision';
import { hasActivePasskeyRequest } from './passkeyDoor';
import { isOurOrigin } from './passkeyWire';
import { loginEditBase } from './pending';
import { readPrefs, writePrefs } from './prefs';
import type { PopupRoute } from './route';
import { saveLogin, saveLoginEdit } from './save';
import { CAPTURE_TEXT_MAX, isObfuscatedMask } from './saveCapture';
import { readShortcuts } from './shortcuts';

const SAVE_PROMPT_TTL_MS = 180_000;
const STAGE_USERNAME_TTL_MS = 120_000;
const SPA_SETTLE_MS = 1200;
const CONFIRM_HOLD_MS = 2200;
const RATE_WINDOW_MS = 300_000;
const MAX_PROMPTS_PER_TAB = 5;

export interface NotifyBgDeps {
  openPopupOn: (route: Omit<PopupRoute, 'at'>) => void;
}

interface PendingSavePrompt {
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
  confirmedMessage?: string;
  confirmedError?: boolean;
}

interface StagedUsername {
  username: string;
  url: string;
  expiresAt: number;
}

interface NotifyPortSlot {
  port: Browser.runtime.Port;
  portKey: string;
  verified: boolean;
}

interface RateBucket {
  timestamps: number[];
  lastFingerprint: string;
}

let deps: NotifyBgDeps = { openPopupOn: () => {} };
const settleTimers = new Map<number, ReturnType<typeof setTimeout>>();
const confirmTimers = new Map<number, ReturnType<typeof setTimeout>>();
const livePorts = new Map<number, NotifyPortSlot>();
const tabRates = new Map<number, RateBucket>();
let lockGeneration = 0;
let pendingWriteQueue: Promise<unknown> = Promise.resolve();
let stageWriteQueue: Promise<unknown> = Promise.resolve();

function enqueuePendingWrite<T>(fn: () => Promise<T>): Promise<T> {
  const next = pendingWriteQueue.then(fn, fn);
  pendingWriteQueue = next.catch(() => undefined);
  return next;
}

function enqueueStageWrite<T>(fn: () => Promise<T>): Promise<T> {
  const next = stageWriteQueue.then(fn, fn);
  stageWriteQueue = next.catch(() => undefined);
  return next;
}

export function configureNotifyBg(next: NotifyBgDeps): void {
  deps = next;
}

function clearTimer(map: Map<number, ReturnType<typeof setTimeout>>, tabId: number): void {
  const tmr = map.get(tabId);
  if (tmr) {
    clearTimeout(tmr);
    map.delete(tabId);
  }
}

function sendNotifyHost(
  tabId: number,
  cmd: NotifyHostCommand,
  frameId = 0,
  documentId?: string,
): Promise<unknown> {
  const opts: Record<string, unknown> = { frameId };
  if (documentId && frameId === 0) opts.documentId = documentId;
  return browser.tabs.sendMessage(tabId, cmd, opts as never).catch(() => undefined);
}

async function readAllPending(now = Date.now()): Promise<Record<string, PendingSavePrompt>> {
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

async function readPendingForTab(tabId: number, now = Date.now()): Promise<PendingSavePrompt | null> {
  const all = await readAllPending(now);
  return all[String(tabId)] ?? null;
}

async function writePendingForTab(
  tabId: number,
  pending: PendingSavePrompt | null,
  expectedLockGen?: number,
  requireUnlocked = false,
): Promise<boolean> {
  return enqueuePendingWrite(async () => {
    if (pending && typeof expectedLockGen === 'number' && expectedLockGen !== lockGeneration) {
      return false;
    }
    if (pending && requireUnlocked && !(await isUnlocked())) {
      return false;
    }
    const all = await readAllPending();
    if (pending) {
      if (typeof expectedLockGen === 'number' && expectedLockGen !== lockGeneration) {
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

async function readStageUsername(tabId: number, url: string, now = Date.now()): Promise<string> {
  const all =
    ((await browser.storage.session.get(STAGE_USERNAME_KEY))[STAGE_USERNAME_KEY] as
      | Record<string, StagedUsername>
      | undefined) ?? {};
  const entry = all[String(tabId)];
  if (!entry || entry.expiresAt <= now) return '';
  if (!sameSite(entry.url, url) && originOf(entry.url) !== originOf(url)) return '';
  return entry.username;
}

async function writeStageUsername(
  tabId: number,
  entry: StagedUsername | null,
  expectedLockGen?: number,
  requireUnlocked = false,
): Promise<void> {
  return enqueueStageWrite(async () => {
    if (entry && typeof expectedLockGen === 'number' && expectedLockGen !== lockGeneration) {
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
      if (typeof expectedLockGen === 'number' && expectedLockGen !== lockGeneration) return;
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

async function dropNotifyTab(tabId: number): Promise<void> {
  clearNotifyTab(tabId);
  await writePendingForTab(tabId, null);
}

function isSameOrEquivDestination(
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

async function labelsForNotify(): Promise<InlineNotifyLabels> {
  await startI18n();
  return {
    saveTitle: t('notify.saveTitle'),
    updateTitle: t('notify.updateTitle'),
    unlockTitle: t('notify.unlockTitle'),
    saveButton: t('common:actions.save'),
    updateButton: t('notify.updateButton'),
    saveAsNew: t('notify.saveAsNew'),
    editButton: t('common:actions.edit'),
    editTip: t('notify.editTip'),
    neverHere: t('notify.neverHere'),
    neverTip: t('notify.neverTip'),
    unlockButton: t('notify.unlockButton'),
    closeTip: t('common:actions.close'),
    httpWarning: t('inline.httpWarning'),
    savedNotice: t('notice.loginSaved'),
    updatedNotice: t('notify.updated'),
    updateFailed: t('notify.updateFailed'),
    usernameLabel: t('auth:loginForm.usernameLabel'),
    siteLabel: t('auth:loginForm.websiteLabel'),
  };
}

/** Build a complete `LoginFormDraft` from `entry`, preserving custom fields, notes, tags and extra URLs. */
export function editLoginDraftFromEntry(
  entry: LoginCopyEntry,
  nextPassword: string,
  fallbackUsername = '',
): LoginFormDraft {
  const isWeb = (u: string): boolean => /^https?:\/\//i.test(u);
  const primaryIdx = entry.urls.findIndex(isWeb);
  const site = primaryIdx >= 0 ? entry.urls[primaryIdx]! : '';
  const extraSites = entry.urls.filter((u, i) => i !== primaryIdx && isWeb(u));
  return {
    name: entry.name,
    site,
    extraSites,
    username: entry.username || fallbackUsername,
    password: nextPassword,
    totp: entry.totp,
    expires: entry.expires ?? '',
    customFields: entry.fieldsOmitted ? [] : (entry.fields ?? []).map((f) => newLoginField(f.type, f.label, f.value)),
    notes: entry.notesOmitted ? '' : (entry.notes ?? ''),
    pinned: Boolean(entry.pinned),
    folderId: null,
    tags: [],
    tagDraft: '',
  };
}

async function evaluateAndRender(
  pending: PendingSavePrompt,
  tabUrlNow?: string,
  opts?: { pushOnly?: boolean; lockGen?: number },
): Promise<void> {
  const gen = opts?.lockGen ?? lockGeneration;
  const [conn, prefs, unlocked, passkeyActive, found, lastFill, labels, shortcuts] = await Promise.all([
    readConnection(),
    readPrefs(),
    isUnlocked(),
    hasActivePasskeyRequest(pending.tabId),
    allEntries(),
    readLastFill(),
    labelsForNotify(),
    readShortcuts(),
  ]);
  if (gen !== lockGeneration) return;
  if (!conn?.logins) {
    await dropNotifyTab(pending.tabId);
    return;
  }
  const effectiveTabUrl = tabUrlNow ?? pending.tabUrl;
  const logins = unlocked && found ? loginsOf(found.entries) : [];
  if (tabUrlNow && !isSameOrEquivDestination(pending.url, tabUrlNow, logins)) {
    await dropNotifyTab(pending.tabId);
    return;
  }

  const captured: NotifyCapturedCredentials = {
    username: pending.username,
    password: pending.password,
    currentPassword: pending.currentPassword,
    newPassword: pending.newPassword,
    isSignup: pending.isSignup,
    formKind: pending.formKind,
    passwordTrusted: true,
    trigger: 'submit',
  };
  const decision = decideSavePrompt({
    unlocked,
    logins,
    tabUrl: effectiveTabUrl,
    senderUrl: pending.url,
    prefs,
    passkeyActive,
    lastFill,
    generatedFilled: pending.generatedFilled,
    captured,
  });

  if (decision.kind === 'none') {
    await dropNotifyTab(pending.tabId);
    return;
  }

  const nextCandidateIds = decision.kind === 'update' ? decision.candidates.map((c) => c.item) : [];
  const nextGuard = pending.state === 'ready' ? pending.guardUntilMs : Date.now() + INLINE_CLICK_GUARD_MS;
  const pushOnly = Boolean(opts?.pushOnly);
  const nextNonce = pushOnly && pending.notifyNonce ? pending.notifyNonce : crypto.randomUUID();
  const updated: PendingSavePrompt = {
    ...pending,
    tabUrl: effectiveTabUrl,
    state: 'ready',
    notifyNonce: nextNonce,
    candidateIds: nextCandidateIds,
    guardUntilMs: nextGuard,
  };
  const wrote = await writePendingForTab(pending.tabId, updated, gen, unlocked);
  if (!wrote || gen !== lockGeneration) return;

  const dir = uiDir();
  const theme: InlineTheme = pending.theme ?? 'light';
  const saveHint = bindingKeyText({ mod: true, key: 'Enter' });
  let render: InlineNotifyRender;
  if (decision.kind === 'unlock') {
    render = {
      mode: 'unlock',
      theme,
      dir,
      insecureHttp: decision.insecureHttp,
      host: decision.host,
      username: pending.username,
      labels,
      guardUntilMs: nextGuard,
    };
  } else if (decision.kind === 'add') {
    render = {
      mode: 'add',
      theme,
      dir,
      insecureHttp: decision.insecureHttp,
      host: decision.host,
      username: pending.username,
      labels,
      guardUntilMs: nextGuard,
      saveHint,
      addLoginKeys: shortcuts['add-login'],
    };
  } else {
    const candidates: InlineNotifyCandidate[] = decision.candidates.map((c) => ({
      itemId: c.item,
      name: c.name || decision.host || c.username || t('notes:newMenu.login'),
      username: c.username,
    }));
    render = {
      mode: 'update',
      theme,
      dir,
      insecureHttp: decision.insecureHttp,
      host: decision.host,
      username: pending.username,
      candidates,
      chosenItemId: decision.chosenItemId,
      labels,
      guardUntilMs: nextGuard,
      saveHint,
    };
  }

  if (pushOnly) {
    const slot = livePorts.get(pending.tabId);
    if (slot?.verified) {
      try {
        slot.port.postMessage({ type: 'render', data: render });
      } catch {
        livePorts.delete(pending.tabId);
      }
    }
    return;
  }

  const prevSlot = livePorts.get(pending.tabId);
  if (prevSlot) {
    livePorts.delete(pending.tabId);
    try {
      prevSlot.port.disconnect();
    } catch {
      // ignore
    }
  }
  const topOrigin = originOf(effectiveTabUrl) ?? '';
  await sendNotifyHost(
    pending.tabId,
    {
      type: 'notify:mount',
      nonce: nextNonce,
      expectedOrigin: topOrigin,
      remount: true,
    },
    0,
  );
}

async function renderConfirmed(
  tabId: number,
  pending: PendingSavePrompt,
  message: string,
  error = false,
): Promise<void> {
  const updated: PendingSavePrompt = {
    ...pending,
    state: 'confirmed',
    confirmedMessage: message,
    confirmedError: error,
  };
  await writePendingForTab(tabId, updated);
  const slot = livePorts.get(tabId);
  const labels = await labelsForNotify();
  if (slot?.verified) {
    const payload: InlineNotifyRender = {
      mode: 'confirmed',
      theme: pending.theme ?? 'light',
      dir: uiDir(),
      message,
      ...(error ? { error: true } : {}),
      labels,
    };
    try {
      slot.port.postMessage({ type: 'render', data: payload });
    } catch {
      // ignore if port already closed
    }
  }
  clearTimer(confirmTimers, tabId);
  confirmTimers.set(
    tabId,
    setTimeout(() => {
      confirmTimers.delete(tabId);
      void dropNotifyTab(tabId);
    }, CONFIRM_HOLD_MS),
  );
}

async function pushCurrentRenderToVerifiedPort(tabId: number): Promise<void> {
  const pending = await readPendingForTab(tabId);
  const slot = livePorts.get(tabId);
  if (!pending || !slot?.verified) return;
  if (pending.state === 'confirmed' && pending.confirmedMessage) {
    const labels = await labelsForNotify();
    try {
      slot.port.postMessage({
        type: 'render',
        data: {
          mode: 'confirmed',
          theme: pending.theme ?? 'light',
          dir: uiDir(),
          message: pending.confirmedMessage,
          ...(pending.confirmedError ? { error: true } : {}),
          labels,
        } satisfies InlineNotifyRender,
      });
    } catch {
      // ignore
    }
    return;
  }
  const tab = await browser.tabs.get(tabId).catch(() => null);
  await evaluateAndRender(pending, tab?.url, { pushOnly: true });
}

async function verifyNotifyVisible(tabId: number): Promise<boolean> {
  try {
    const reply = (await browser.tabs.sendMessage(
      tabId,
      { type: 'notify:verifyVisible' } satisfies NotifyHostCommand,
      { frameId: 0 },
    )) as { ok?: boolean } | undefined;
    return reply?.ok === true;
  } catch {
    return false;
  }
}

async function handleNotifyCommand(tabId: number, cmd: InnerCommand): Promise<void> {
  if (!ALLOWED_NOTIFY_COMMANDS.has(cmd.cmd)) return;
  if (cmd.cmd === 'notifyResize') {
    const height = Math.max(52, Math.min(340, Math.ceil(cmd.height)));
    void sendNotifyHost(tabId, { type: 'notify:resize', height }, 0);
    return;
  }

  const pending = await readPendingForTab(tabId);
  if (!pending) {
    clearNotifyTab(tabId);
    return;
  }

  if (cmd.cmd === 'notifyClose') {
    clearInlineGeneratedContext(tabId);
    await dropNotifyTab(tabId);
    return;
  }

  if (cmd.cmd === 'notifyUnlock') {
    deps.openPopupOn({ view: 'search', url: pending.tabUrl });
    return;
  }

  const mutating =
    cmd.cmd === 'notifySave' ||
    cmd.cmd === 'notifySaveAsNew' ||
    cmd.cmd === 'notifyUpdate' ||
    cmd.cmd === 'notifyNever';
  if (mutating && !(await verifyNotifyVisible(tabId))) {
    clearNotifyTab(tabId);
    return;
  }

  switch (cmd.cmd) {
    case 'notifyNever': {
      const dom = normalizeNeverDomain(pending.url);
      if (dom) {
        const prefs = await readPrefs();
        if (!prefs.neverSaveDomains.includes(dom)) {
          await writePrefs({ neverSaveDomains: [...prefs.neverSaveDomains, dom] });
        }
      }
      clearInlineGeneratedContext(tabId);
      await dropNotifyTab(tabId);
      return;
    }

    case 'notifySave':
    case 'notifySaveAsNew': {
      const res = await saveLogin({
        name: displayHost(pending.url),
        url: originOf(pending.url) ?? '',
        username: pending.username,
        password: pending.password,
      });
      clearInlineGeneratedContext(tabId);
      if (res.state === 'sent' || res.state === 'queued') {
        const labels = await labelsForNotify();
        await renderConfirmed(tabId, pending, labels.savedNotice);
      } else {
        await dropNotifyTab(tabId);
      }
      return;
    }

    case 'notifyUpdate': {
      const targetId = cmd.itemId || pending.candidateIds[0];
      if (!targetId || !pending.candidateIds.includes(targetId)) return;
      const found = await allEntries();
      const target = found ? loginsOf(found.entries).find((l) => l.item === targetId) : undefined;
      if (!target) {
        await dropNotifyTab(tabId);
        return;
      }
      const res = await saveLoginEdit({
        item: target.item,
        set: {
          password: pending.password,
          ...(!target.username && pending.username ? { username: pending.username } : {}),
        },
        addPasskeys: [],
        base: loginEditBase(target),
      });
      clearInlineGeneratedContext(tabId);
      const labels = await labelsForNotify();
      if (res.state === 'sent' || res.state === 'queued') {
        await renderConfirmed(tabId, pending, labels.updatedNotice);
      } else {
        await renderConfirmed(tabId, pending, labels.updateFailed, true);
      }
      return;
    }

    case 'notifyEdit': {
      const requestedId = cmd.itemId && pending.candidateIds.includes(cmd.itemId) ? cmd.itemId : pending.candidateIds[0];
      if (requestedId) {
        const found = await allEntries();
        const target = found ? loginsOf(found.entries).find((l) => l.item === requestedId) : undefined;
        if (target) {
          await writePopupDraft({
            kind: 'editLogin',
            itemId: target.item,
            baseHash: entryDraftHash(target),
            data: editLoginDraftFromEntry(target, pending.password, pending.username),
          });
          deps.openPopupOn({ view: 'editLogin', url: pending.tabUrl, itemId: target.item });
          await dropNotifyTab(tabId);
          return;
        }
      }
      await writePopupDraft({
        kind: 'addLogin',
        data: {
          name: displayHost(pending.url),
          site: originOf(pending.url) ?? '',
          extraSites: [],
          username: pending.username,
          password: pending.password,
          totp: '',
          expires: '',
          customFields: [],
          notes: '',
          pinned: false,
          folderId: null,
          tags: [],
          tagDraft: '',
        },
      });
      deps.openPopupOn({ view: 'addLogin', url: pending.tabUrl });
      await dropNotifyTab(tabId);
      return;
    }
  }
}

/** Accept ports from extension-origin `inline-shell.html#notify&nonce=...` iframes only. */
export function onNotifyPortConnect(port: Browser.runtime.Port): boolean {
  if (port.name !== INLINE_PORT_NOTIFY) return false;
  if (!isOwnInlineShellSender(port.sender)) {
    try {
      port.disconnect();
    } catch {
      // ignore
    }
    return true;
  }
  const tabId = port.sender?.tab?.id;
  if (typeof tabId !== 'number') {
    try {
      port.disconnect();
    } catch {
      // ignore
    }
    return true;
  }

  // Reject a duplicate notify port if an active verified notify shell is already attached.
  const existing = livePorts.get(tabId);
  if (existing?.verified && existing.port !== port) {
    try {
      port.disconnect();
    } catch {
      // ignore
    }
    return true;
  }

  const portKey = randomHex(32);
  const slot: NotifyPortSlot = { port, portKey, verified: false };
  livePorts.set(tabId, slot);

  try {
    port.postMessage({ type: 'init', portKey });
  } catch {
    livePorts.delete(tabId);
    return true;
  }

  port.onMessage.addListener((msg: unknown) => {
    const m = msg as { portKey?: string; payload?: Record<string, unknown> } | null;
    if (!m || typeof m !== 'object' || m.portKey !== portKey) return;
    const payload = m.payload;
    if (!payload || typeof payload !== 'object' || typeof payload.cmd !== 'string') return;

    if (!slot.verified) {
      if (payload.cmd !== 'notifyHello' || typeof payload.nonce !== 'string') {
        try {
          port.disconnect();
        } catch {
          // ignore
        }
        return;
      }
      const nonce = payload.nonce;
      void readPendingForTab(tabId).then((pending) => {
        if (!pending || pending.notifyNonce !== nonce || livePorts.get(tabId)?.port !== port) {
          if (livePorts.get(tabId)?.port === port) livePorts.delete(tabId);
          try {
            port.disconnect();
          } catch {
            // ignore
          }
          return;
        }
        slot.verified = true;
        void pushCurrentRenderToVerifiedPort(tabId);
      });
      return;
    }

    if (!ALLOWED_NOTIFY_COMMANDS.has(payload.cmd)) return;
    void handleNotifyCommand(tabId, payload as InnerCommand);
  });

  port.onDisconnect.addListener(() => {
    if (livePorts.get(tabId)?.port === port) {
      livePorts.delete(tabId);
    }
  });

  return true;
}

/** Handle `notify:*` runtime messages from `inline-field.content.ts`. */
export async function onNotifyMessage(
  msg: NotifyFieldMessage,
  sender: Browser.runtime.MessageSender,
): Promise<unknown> {
  if (sender.id !== browser.runtime.id) return undefined;
  const tabId = sender.tab?.id;
  const frameId = sender.frameId ?? 0;
  const tabUrl = sender.tab?.url ?? '';
  const senderUrl = sender.url ?? '';
  if (typeof tabId !== 'number' || !senderUrl || !tabUrl) return undefined;
  if (!clippable(senderUrl) || !clippable(tabUrl) || isOurOrigin(senderUrl) || isOurOrigin(tabUrl)) {
    return undefined;
  }
  const senderOrigin = typeof sender.origin === 'string' ? sender.origin : undefined;
  if (senderOrigin === 'null') return undefined;
  if (senderOrigin !== undefined && (isOurOrigin(senderOrigin) || senderOrigin !== originOf(senderUrl))) {
    return undefined;
  }
  if (frameId !== 0 && !isSubframeAllowed(senderUrl, tabUrl)) {
    return undefined;
  }

  const captureGen = lockGeneration;
  switch (msg.type) {
    case 'notify:stageUsername': {
      const clean = typeof msg.username === 'string' ? msg.username.trim() : '';
      if (!clean || clean.length > CAPTURE_TEXT_MAX) return undefined;
      const stageUnlocked = await isUnlocked();
      if (captureGen !== lockGeneration) return undefined;
      await writeStageUsername(
        tabId,
        {
          username: clean,
          url: senderUrl,
          expiresAt: Date.now() + STAGE_USERNAME_TTL_MS,
        },
        captureGen,
        stageUnlocked,
      );
      return undefined;
    }

    case 'notify:capture': {
      // Snapshot inline context SYNCHRONOUSLY before any async calls can clear inline state!
      const inlineCtx = getInlineCaptureContext(tabId, frameId);
      const currentPw = typeof msg.currentPassword === 'string' ? msg.currentPassword : '';
      const newPw = typeof msg.newPassword === 'string' ? msg.newPassword : '';
      if (currentPw.length > CAPTURE_TEXT_MAX || newPw.length > CAPTURE_TEXT_MAX) {
        return undefined;
      }
      if (msg.formKind !== 'login' && msg.formKind !== 'signup' && msg.formKind !== 'change') {
        return undefined;
      }
      const effectivePw = newPw || (typeof msg.password === 'string' ? msg.password : '');
      if (!effectivePw || effectivePw.length > CAPTURE_TEXT_MAX || isObfuscatedMask(effectivePw)) {
        return undefined;
      }

      // Enforce trusted provenance OR synchronous background-generated match.
      const trustedByProvenance = msg.passwordTrusted === true;
      const matchesBgGenerated =
        inlineCtx.generatedFilled &&
        Boolean(inlineCtx.generatedPassword) &&
        effectivePw === inlineCtx.generatedPassword;
      if (!trustedByProvenance && !matchesBgGenerated) {
        return undefined;
      }

      const [conn, prefs, captureUnlocked] = await Promise.all([readConnection(), readPrefs(), isUnlocked()]);
      if (captureGen !== lockGeneration) return undefined;
      if (!conn?.logins || (!prefs.askToSaveLogins && !prefs.askToUpdatePasswords)) return undefined;

      const now = Date.now();
      let username = typeof msg.username === 'string' ? msg.username.trim() : '';
      if (!username) {
        const staged = await readStageUsername(tabId, senderUrl, now);
        username = staged || inlineCtx.typedUsername.trim();
      }
      if (username.length > CAPTURE_TEXT_MAX) return undefined;

      // Per-tab sliding rate limit + identical repeat suppression.
      const bucket = tabRates.get(tabId) ?? { timestamps: [], lastFingerprint: '' };
      bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < RATE_WINDOW_MS);
      const fingerprint = `${originOf(senderUrl) ?? ''}\0${username.toLowerCase()}\0${effectivePw}`;
      if (bucket.lastFingerprint === fingerprint && bucket.timestamps.length > 0 && now - bucket.timestamps[bucket.timestamps.length - 1]! < 5000) {
        return undefined;
      }
      if (bucket.timestamps.length >= MAX_PROMPTS_PER_TAB) {
        return undefined;
      }
      bucket.timestamps.push(now);
      bucket.lastFingerprint = fingerprint;
      tabRates.set(tabId, bucket);

      const promptId = crypto.randomUUID();
      const pending: PendingSavePrompt = {
        id: promptId,
        tabId,
        submittingFrameId: frameId,
        documentId: sender.documentId,
        url: senderUrl,
        tabUrl,
        username,
        password: effectivePw,
        currentPassword: currentPw,
        newPassword: newPw,
        isSignup: Boolean(msg.isSignup),
        formKind: msg.formKind,
        generatedFilled: matchesBgGenerated,
        state: 'settling',
        theme: msg.theme === 'dark' ? 'dark' : 'light',
        notifyNonce: crypto.randomUUID(),
        candidateIds: [],
        guardUntilMs: now + INLINE_CLICK_GUARD_MS,
        createdAt: now,
        expiresAt: now + SAVE_PROMPT_TTL_MS,
      };
      clearNotifyTab(tabId);
      const wrote = await writePendingForTab(tabId, pending, captureGen, captureUnlocked);
      if (!wrote) return undefined;

      settleTimers.set(
        tabId,
        setTimeout(() => {
          settleTimers.delete(tabId);
          void (async () => {
            if (captureGen !== lockGeneration) return;
            const latest = await readPendingForTab(tabId);
            if (!latest || latest.id !== promptId || latest.state !== 'settling') return;
            const liveTab = await browser.tabs.get(tabId).catch(() => null);
            const liveUrl = liveTab?.url ?? '';
            if (!liveUrl || captureGen !== lockGeneration) return;
            const found = (await isUnlocked()) ? await allEntries() : null;
            const logins = found ? loginsOf(found.entries) : [];
            if (!isSameOrEquivDestination(latest.url, liveUrl, logins)) {
              await dropNotifyTab(tabId);
              return;
            }
            const formCheck = (await sendNotifyHost(
              tabId,
              { type: 'notify:checkSubmittedForm' },
              latest.submittingFrameId,
            )) as { stillConnectedVisible?: boolean } | undefined;
            if (captureGen !== lockGeneration) return;
            if (
              formCheck?.stillConnectedVisible === true &&
              !latest.isSignup &&
              latest.formKind !== 'change' &&
              !latest.generatedFilled
            ) {
              // Likely an SPA failed-login attempt keeping the form visible on screen.
              await dropNotifyTab(tabId);
              return;
            }
            await evaluateAndRender(latest, liveUrl, { lockGen: captureGen });
          })();
        }, SPA_SETTLE_MS),
      );

      return { ok: true };
    }

    case 'notify:checkTab': {
      if (frameId !== 0) return undefined;
      const pending = await readPendingForTab(tabId);
      if (!pending || pending.state === 'confirmed') return undefined;
      if (pending.state === 'settling') {
        // A full navigation to a new document already reached document_end:
        // promote now rather than waiting for slow third-party subresources.
        const navigated = Boolean(sender.documentId && pending.documentId && sender.documentId !== pending.documentId);
        if (!navigated) return undefined;
        clearTimer(settleTimers, tabId);
      }
      const next = msg.theme ? { ...pending, theme: msg.theme } : pending;
      const pushOnly =
        pending.state === 'ready' &&
        livePorts.get(tabId)?.verified === true &&
        originOf(tabUrl) === originOf(pending.tabUrl);
      await evaluateAndRender(next, tabUrl, { pushOnly, lockGen: captureGen });
      return undefined;
    }
  }
}

export async function onNotifyTabUpdated(tabId: number, change: { status?: string; url?: string }, tabUrl?: string): Promise<void> {
  if (!change.url && change.status !== 'complete') return;
  const gen = lockGeneration;
  const pending = await readPendingForTab(tabId);
  if (!pending) return;
  const liveUrl = change.url ?? tabUrl ?? '';
  if (!liveUrl) return;
  const found = (await isUnlocked()) ? await allEntries() : null;
  if (gen !== lockGeneration) return;
  const logins = found ? loginsOf(found.entries) : [];
  if (!isSameOrEquivDestination(pending.url, liveUrl, logins)) {
    await dropNotifyTab(tabId);
    return;
  }
  if (change.status === 'complete' && pending.state !== 'confirmed') {
    clearTimer(settleTimers, tabId);
    const alreadyLive =
      pending.state === 'ready' &&
      livePorts.get(tabId)?.verified === true &&
      originOf(liveUrl) === originOf(pending.tabUrl);
    if (alreadyLive) return;
    await evaluateAndRender(pending, liveUrl, { lockGen: gen });
  }
}

export async function onNotifyTabRemoved(tabId: number): Promise<void> {
  tabRates.delete(tabId);
  await dropNotifyTab(tabId);
  await writeStageUsername(tabId, null);
}

/** Tear down any open notify bars on lock; re-evaluate active pending bars on unlock. */
export async function onNotifySessionChanged(): Promise<void> {
  const unlocked = await isUnlocked();
  if (!unlocked) {
    lockGeneration += 1;
    for (const tabId of [...livePorts.keys(), ...settleTimers.keys(), ...confirmTimers.keys()]) {
      clearNotifyTab(tabId);
    }
    await Promise.all([
      enqueuePendingWrite(() => browser.storage.session.remove(PENDING_SAVE_KEY).catch(() => undefined)),
      enqueueStageWrite(() => browser.storage.session.remove(STAGE_USERNAME_KEY).catch(() => undefined)),
    ]);
    return;
  }
  const gen = lockGeneration;
  const [all, activeTabs] = await Promise.all([
    readAllPending(),
    browser.tabs.query?.({ active: true }).catch(() => []) ?? Promise.resolve([]),
  ]);
  if (gen !== lockGeneration) return;
  const activeIds = new Set(
    activeTabs.map((tb) => tb.id).filter((id): id is number => typeof id === 'number'),
  );
  for (const pending of Object.values(all)) {
    if (pending.state === 'confirmed' || pending.state === 'settling') continue;
    if (!activeIds.has(pending.tabId)) continue;
    const tab = await browser.tabs.get(pending.tabId).catch(() => null);
    if (tab?.url) await evaluateAndRender(pending, tab.url, { lockGen: gen });
  }
}

/** Hydrate `addLogin` sheet when opened via `'add-login'` shortcut or toolbar menu. */
export async function getAddLoginPrefillForTab(tabId: number | null): Promise<{ username: string; password: string } | null> {
  if (typeof tabId !== 'number') return null;
  const pending = await readPendingForTab(tabId);
  if (pending) {
    return { username: pending.username, password: pending.password };
  }
  const ctx = getInlineCaptureContext(tabId);
  if (ctx.generatedPassword || ctx.typedUsername) {
    return { username: ctx.typedUsername, password: ctx.generatedPassword };
  }
  return null;
}
