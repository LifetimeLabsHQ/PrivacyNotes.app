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
import { originOf } from './fill/choose';
import { getInlineCaptureContext, isSubframeAllowed } from './inlineBg';
import { INLINE_CLICK_GUARD_MS } from './inlineSecurity';
import type { NotifyFieldMessage } from './inlineTypes';
import { allEntries, isUnlocked, PENDING_SAVE_KEY, STAGE_USERNAME_KEY } from './logins';
import { loginsOf } from './match';
import { isOurOrigin } from './passkeyWire';
import { readPrefs } from './prefs';
import { CAPTURE_TEXT_MAX, isObfuscatedMask } from './saveCapture';
import { evaluateAndRender } from './notifyBg/render';
import {
  MAX_PROMPTS_PER_TAB,
  RATE_WINDOW_MS,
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
        if (captureGen !== lockGeneration) return undefined;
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
      if (!pending || captureGen !== lockGeneration || pending.state === 'confirmed') return undefined;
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
  const found = (await isUnlocked()) ? await allEntries() : null;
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
export async function onNotifySessionChanged(): Promise<void> {
  const unlocked = await isUnlocked();
  if (!unlocked) {
    bumpLockGeneration();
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
    if (gen !== lockGeneration) return;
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
