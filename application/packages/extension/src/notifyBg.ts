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
 */
import { browser, type Browser } from 'wxt/browser';
import { clippable } from './clipping';
import { readConnection } from './connection';
import { entryDraftHash } from './draft';
import { originOf, senderFrameUrl } from './fill/choose';
import { getInlineCaptureContext, isSubframeAllowed } from './inlineBg';
import { INLINE_CLICK_GUARD_MS } from './inlineSecurity';
import type { NotifyFieldMessage } from './inlineTypes';
import { allEntries, isUnlocked, PENDING_SAVE_KEY, STAGE_USERNAME_KEY, unlockId } from './logins';
import { getSiteWarning } from './lookalike';
import { loginsOf, matchedUsername } from './match';
import { isOurOrigin } from './passkeyWire';
import { promptAllowed } from './notifyDecision';
import { openWebTabIds } from './inlineDoor';
import { readPrefs } from './prefs';
import { CAPTURE_TEXT_MAX, isObfuscatedMask } from './saveCapture';
import { evaluateAndRender } from './notifyBg/render';
import {
  SAVE_PROMPT_TTL_MS,
  SPA_SETTLE_MS,
  STAGE_USERNAME_TTL_MS,
  bumpLockGeneration,
  clearNotifyTab,
  clearTimer,
  confirmTimers,
  dropNotifyTab,
  enqueuePendingWrite,
  enqueueStageWrite,
  isSameOrEquivDestination,
  livePorts,
  lockGeneration,
  markPendingNavigated,
  readAllPending,
  readPendingForTab,
  readStageUsername,
  reservePrompt,
  sendNotifyHost,
  settleTimers,
  tabRates,
  writePendingForTab,
  writeStageUsername,
  type PendingSavePrompt,
} from './notifyBg/state';

export { clearNotifyTab, configureNotifyBg } from './notifyBg/state';
export { editLoginDraftFromEntry } from './notifyBg/render';
export { onNotifyPortConnect } from './notifyBg/ports';

const CHANGE_WINDOW_MS = 15 * 60_000;

export async function startPasswordChange(item: string, site: string): Promise<boolean> {
  const gen = lockGeneration;
  const unlock = await unlockId();
  if (!unlock) return false;
  const [found, prefs] = await Promise.all([allEntries('privateAutofill'), readPrefs()]);
  const login = found?.entries.find((l) => l.item === item);
  if (login?.kind !== 'login' || !login.password || !login.urls.includes(site) || !/^https:\/\//i.test(site) ||
      !clippable(site) || isOurOrigin(site) || !prefs.askToUpdatePasswords || !promptAllowed(prefs, site, site)) return false;
  const origin = originOf(site);
  if (!origin || await unlockId() !== unlock || gen !== lockGeneration) return false;
  const tab = await browser.tabs.create({ url: origin + '/.well-known/change-password' });
  if (tab.id == null || await unlockId() !== unlock || gen !== lockGeneration) return false;
  const now = Date.now();
  return writePendingForTab(tab.id, {
    id: crypto.randomUUID(), tabId: tab.id, submittingFrameId: 0, url: origin, tabUrl: origin,
    username: '', password: '', currentPassword: '', newPassword: '', isSignup: false, formKind: 'change',
    generatedFilled: false, theme: 'light', state: 'guiding', candidateIds: [], notifyNonce: '', guardUntilMs: 0,
    createdAt: now, expiresAt: now + CHANGE_WINDOW_MS, guided: { item, hash: entryDraftHash(login), unlock },
  }, gen, true);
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
  const senderUrl = senderFrameUrl(sender);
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
      const [conn, prefs, stageUnlocked] = await Promise.all([readConnection(), readPrefs(), isUnlocked()]);
      if (captureGen !== lockGeneration || !conn?.logins || !promptAllowed(prefs, senderUrl, tabUrl)) return undefined;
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
      const currentPw = msg.currentPasswordTrusted === true && typeof msg.currentPassword === 'string' ? msg.currentPassword : '';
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

      const [conn, prefs, captureUnlocked, previous] = await Promise.all([
        readConnection(), readPrefs(), isUnlocked(), readPendingForTab(tabId),
      ]);
      if (captureGen !== lockGeneration) return undefined;
      if (!conn?.logins || !promptAllowed(prefs, senderUrl, tabUrl)) return undefined;

      const now = Date.now();
      let username = typeof msg.username === 'string' ? msg.username.trim() : '';
      if (!username) {
        const staged = await readStageUsername(tabId, senderUrl, now);
        if (captureGen !== lockGeneration) return undefined;
        username = staged || inlineCtx.typedUsername.trim();
      }
      if (username.length > CAPTURE_TEXT_MAX) return undefined;

      const origin = originOf(senderUrl);
      if (!origin) return undefined;
      const guided = previous?.guided;
      if (guided && previous) {
        if (frameId !== 0 || msg.formKind !== 'change' || !captureUnlocked || !prefs.askToUpdatePasswords || !newPw ||
            previous.state === 'confirmed' || origin !== originOf(previous.url) || origin !== originOf(tabUrl)) return undefined;
        const target = (await allEntries('privateAutofill'))?.entries.find((l) => l.item === guided.item);
        if (target?.kind !== 'login' || entryDraftHash(target) !== guided.hash || newPw === target.password ||
            (username && !matchedUsername(target, username)) || (currentPw && currentPw !== target.password) ||
            await unlockId() !== guided.unlock || captureGen !== lockGeneration) return undefined;
      }
      const fingerprint = `${origin}\0${username.toLowerCase()}\0${effectivePw}`;
      if (!(await reservePrompt(tabId, origin, fingerprint, now, captureGen)) || captureGen !== lockGeneration) return undefined;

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
        guided,
        generatedFilled: matchesBgGenerated,
        state: 'settling',
        theme: msg.theme === 'dark' ? 'dark' : 'light',
        notifyNonce: crypto.randomUUID(),
        candidateIds: [],
        guardUntilMs: now + INLINE_CLICK_GUARD_MS,
        createdAt: now,
        expiresAt: guided && previous ? Math.min(previous.expiresAt, now + SAVE_PROMPT_TTL_MS) : now + SAVE_PROMPT_TTL_MS,
      };
      clearNotifyTab(tabId);
      const wrote = await writePendingForTab(tabId, pending, captureGen, captureUnlocked, guided ? previous?.id : undefined);
      if (!wrote || captureGen !== lockGeneration) return undefined;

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
            const found = (await isUnlocked()) ? await allEntries('autofill') : null;
            if (captureGen !== lockGeneration) return;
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
      if (!pending || captureGen !== lockGeneration || pending.state === 'confirmed' || pending.state === 'guiding') return undefined;
      if (pending.state === 'settling') {
        // A full navigation to a new document already reached document_end:
        // promote now rather than waiting for slow third-party subresources.
        // Only compare `documentId` when capture came from frame 0 (an iframe's
        // documentId always differs from frame 0's), and honor `pending.navigated`
        // for Firefox where `sender.documentId` is undefined.
        const docChanged =
          pending.submittingFrameId === 0 &&
          Boolean(sender.documentId && pending.documentId && sender.documentId !== pending.documentId);
        const navigated = pending.navigated === true || docChanged;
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
  if (!change.url && change.status !== 'complete' && change.status !== 'loading') return;
  const gen = lockGeneration;
  const pending = await readPendingForTab(tabId);
  if (!pending || gen !== lockGeneration) return;
  const liveUrl = change.url ?? tabUrl ?? '';
  if (!liveUrl) return;
  if (pending.guided && originOf(liveUrl) !== originOf(pending.url)) {
    await dropNotifyTab(tabId, pending.id);
    return;
  }
  if (pending.state === 'guiding') return;
  const found = (await isUnlocked()) ? await allEntries('autofill') : null;
  if (gen !== lockGeneration) return;
  const logins = found ? loginsOf(found.entries) : [];
  if (!isSameOrEquivDestination(pending.url, liveUrl, logins)) {
    await dropNotifyTab(tabId);
    return;
  }
  if (change.status === 'loading' && change.url && pending.state === 'settling' && !pending.navigated) {
    await markPendingNavigated(tabId, pending.id, gen, found !== null);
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
export async function onNotifySessionChanged(disconnected = false): Promise<void> {
  if (disconnected || !(await isUnlocked())) {
    bumpLockGeneration();
    for (const bucket of tabRates.values()) bucket.lastFingerprint = '';
    const tracked = new Set([...livePorts.keys(), ...settleTimers.keys(), ...confirmTimers.keys()]);
    for (const tabId of tracked) clearNotifyTab(tabId);
    await Promise.all([
      openWebTabIds().then((ids) => {
        for (const id of ids) {
          if (!tracked.has(id) && !livePorts.has(id) && !settleTimers.has(id)) clearNotifyTab(id);
        }
      }),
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
    if (pending.state !== 'ready') continue;
    if (!activeIds.has(pending.tabId)) continue;
    const tab = await browser.tabs.get(pending.tabId).catch(() => null);
    if (gen !== lockGeneration) return;
    if (tab?.url) await evaluateAndRender(pending, tab.url, { lockGen: gen });
  }
}

/** Hydrate `addLogin` sheet when opened via `'add-login'` shortcut or toolbar menu. */
export async function getAddLoginPrefillForTab(tabId: number | null): Promise<{ url: string; username: string; password: string } | null> {
  const gen = lockGeneration;
  if (typeof tabId !== 'number' || !(await isUnlocked())) return null;
  const [pending, tab, found] = await Promise.all([readPendingForTab(tabId), browser.tabs.get(tabId).catch(() => null), allEntries('autofill')]);
  const origin = originOf(tab?.url ?? '');
  if (!found || !tab?.url || await getSiteWarning(tabId, tab.url, loginsOf(found.entries))) return null;
  if (!origin || !(await isUnlocked()) || gen !== lockGeneration) return null;
  if (pending?.guided || pending?.sharedCandidates) return null;
  if (pending && originOf(pending.url) === origin) {
    return { url: pending.url, username: pending.username, password: pending.password };
  }
  const ctx = getInlineCaptureContext(tabId);
  if (originOf(ctx.frameUrl) === origin && (ctx.generatedPassword || ctx.typedUsername)) {
    return { url: ctx.frameUrl, username: ctx.typedUsername, password: ctx.generatedPassword };
  }
  return null;
}
