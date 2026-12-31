import { browser } from 'wxt/browser';
import type { LoginCopyEntry } from '@notes/shared/extension';
import { newLoginField } from '@web/loginExtras';
import { bindingKeyText } from '@web/shortcutMatch';
import { readConnection } from '../connection';
import { entryDraftHash, type LoginFormDraft } from '../draft';
import { originOf } from '../fill/choose';
import { startI18n, t, uiDir } from '../i18n';
import { INLINE_CLICK_GUARD_MS } from '../inlineSecurity';
import { siteWarningText } from '../inlineTypes';
import type {
  InlineNotifyCandidate,
  InlineNotifyLabels,
  InlineNotifyRender,
  InlineTheme,
  NotifyCapturedCredentials,
} from '../inlineTypes';
import { canShareLogin, inlineSpaces, isSharedLogin } from '../loginSpaces';
import { readLastFill } from '../lastFill';
import { allEntries, isUnlocked, unlockId } from '../logins';
import { clearSiteTrust, getSiteWarning } from '../lookalike';
import { loginsOf, matchedUsername } from '../match';
import { decideSavePrompt } from '../notifyDecision';
import { hasActivePasskeyRequest } from '../passkeyDoor';
import { readPrefs } from '../prefs';
import { readShortcuts } from '../shortcuts';
import {
  CONFIRM_HOLD_MS,
  clearTimer,
  confirmTimers,
  dropNotifyTab,
  isSameOrEquivDestination,
  livePorts,
  lockGeneration,
  readPendingForTab,
  sendNotifyHost,
  writePendingForTab,
  type PendingSavePrompt,
} from './state';

export async function labelsForNotify(shared = false): Promise<InlineNotifyLabels> {
  await startI18n();
  return {
    cancel: t('common:actions.cancel'),
    saveTitle: t('notify.saveTitle'),
    loginLabel: t('notes:newMenu.login'),
    chooseLogin: t('notes:totpAttach.allLoginsHeading'),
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
    savedNotice: t(shared ? 'notice.spaceSent' : 'notice.loginSaved'),
    updatedNotice: t(shared ? 'notice.spaceSent' : 'notify.updated'),
    updateFailed: t(shared ? 'notice.spaceFailed' : 'notify.updateFailed'),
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
    username: entry.username || (matchedUsername(entry, fallbackUsername) ? '' : fallbackUsername),
    extraUsernames: entry.extraUsernames,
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

export async function evaluateAndRender(
  pending: PendingSavePrompt,
  tabUrlNow: string | undefined,
  opts: { pushOnly?: boolean; lockGen: number },
): Promise<void> {
  const gen = opts.lockGen;
  if (gen !== lockGeneration || pending.state === 'guiding') return;
  const [conn, prefs, unlocked, passkeyActive, found, lastFill, labels, shortcuts] = await Promise.all([
    readConnection(),
    readPrefs(),
    isUnlocked(),
    hasActivePasskeyRequest(pending.tabId),
    allEntries('autofill'),
    readLastFill(),
    labelsForNotify(),
    readShortcuts(),
  ]);
  if (gen !== lockGeneration) return;
  const [tab, current, unlock] = await Promise.all([
    browser.tabs.get(pending.tabId).catch(() => null),
    readPendingForTab(pending.tabId),
    pending.guided ? unlockId() : null,
  ]);
  if (gen !== lockGeneration || current?.id !== pending.id || current.state === 'confirmed') return;
  if (!conn?.logins) {
    await dropNotifyTab(pending.tabId);
    return;
  }
  if (!tab?.url || (tabUrlNow && originOf(tab.url) !== originOf(tabUrlNow))) return;
  const effectiveTabUrl = tab.url;
  const guided = pending.guided;
  let logins = unlocked && found ? loginsOf(found.entries) : [];
  if (guided) {
    logins = logins.filter((l) => l.item === guided.item && entryDraftHash(l) === guided.hash);
    if (logins.length !== 1 || guided.unlock !== unlock || originOf(effectiveTabUrl) !== originOf(pending.url)) {
      await dropNotifyTab(pending.tabId, pending.id);
      return;
    }
  }
  if (!isSameOrEquivDestination(pending.url, effectiveTabUrl, logins)) {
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

  const sharedCandidates = decision.kind === 'update' && decision.candidates.some(isSharedLogin);
  if (decision.kind === 'none' || (guided && decision.kind !== 'update') || (pending.sharedCandidates && !sharedCandidates)) {
    await dropNotifyTab(pending.tabId);
    return;
  }

  const slot = livePorts.get(pending.tabId);
  const warning = opts.pushOnly && unlocked && found ? await getSiteWarning(pending.tabId, effectiveTabUrl, loginsOf(found.entries)) : null;
  if (gen !== lockGeneration || warning === 'locked' || livePorts.get(pending.tabId) !== slot) return;
  const changedReview = (slot?.trustChallenge ?? undefined) !== warning?.challenge;
  const nextCandidateIds = decision.kind === 'update' ? decision.candidates.filter(c => !isSharedLogin(c)).map(c => c.item) : [];
  const nextGuard = opts.pushOnly && !changedReview && pending.mode === decision.kind ? pending.guardUntilMs : Date.now() + INLINE_CLICK_GUARD_MS;
  const pushOnly = Boolean(opts?.pushOnly);
  const nextNonce = pushOnly && pending.notifyNonce ? pending.notifyNonce : crypto.randomUUID();
  const updated: PendingSavePrompt = {
    ...pending,
    tabUrl: effectiveTabUrl,
    state: 'ready',
    mode: decision.kind,
    notifyNonce: nextNonce,
    candidateIds: nextCandidateIds,
    sharedCandidates,
    guardUntilMs: nextGuard,
  };
  const wrote = await writePendingForTab(
    pending.tabId, updated, gen, unlocked, pending.id, pushOnly ? pending.notifyNonce : undefined,
  );
  if (!wrote || gen !== lockGeneration) return;

  const dir = uiDir();
  const theme: InlineTheme = pending.theme ?? 'light';
  const saveHint = bindingKeyText({ mod: true, key: 'Enter' });
  let render: InlineNotifyRender;
  if (warning) {
    render = {
      mode: 'warning', theme, dir, host: warning.host, labels, guardUntilMs: nextGuard,
      insecureHttp: decision.insecureHttp, ...siteWarningText(warning, t),
    };
  } else if (decision.kind === 'unlock') {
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
      spaces: inlineSpaces(found?.organizer?.spaces, t),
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
      spaceId: c.spaceId ?? 'personal',
      canMoveShared: isSharedLogin(c) ? !c.moveRestricted : canShareLogin(c),
      name: c.name || decision.host || c.username || t('notes:newMenu.login'),
      username: c.username,
    }));
    render = {
      mode: 'update',
      spaces: !guided ? inlineSpaces(found?.organizer?.spaces, t) : undefined,
      guided: !!guided,
      theme,
      dir,
      insecureHttp: decision.insecureHttp,
      host: decision.host,
      username: pending.username,
      candidates,
      requestId: crypto.randomUUID(),
      chosenItemId: decision.chosenItemId,
      labels: guided ? { ...labels, updateTitle: t('notify.changeAccepted', { site: decision.host }),
        updateButton: t('notify.confirmChange') } : labels,
      guardUntilMs: nextGuard,
      saveHint: guided ? undefined : saveHint,
    };
  }

  if (pushOnly) {
    if (slot?.verified && livePorts.get(pending.tabId) === slot) {
      if (warning || slot.trustChallenge) slot.trustChallenge = warning?.challenge ?? null;
      slot.choices = render.mode === 'update' && decision.kind === 'update' ? {
        requestId: render.requestId,
        promptId: pending.id,
        nonce: nextNonce,
        hashes: new Map(decision.candidates.map((c) => [c.item, entryDraftHash(c)])),
      } : undefined;
      try {
        slot.port.postMessage({ type: 'render', data: render });
      } catch {
        if (slot.trustChallenge) clearSiteTrust(pending.tabId, slot.trustChallenge);
        livePorts.delete(pending.tabId);
      }
    }
    return;
  }

  const prevSlot = livePorts.get(pending.tabId);
  if (prevSlot) {
    if (prevSlot.trustChallenge) clearSiteTrust(pending.tabId, prevSlot.trustChallenge);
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
      dir,
      nonce: nextNonce,
      expectedOrigin: topOrigin,
      remount: true,
    },
    0,
  );
}

export async function renderConfirmed(
  tabId: number,
  pending: PendingSavePrompt,
  message: string,
  expectedLockGen: number,
  error = false,
): Promise<void> {
  if (expectedLockGen !== lockGeneration) return;
  const updated: PendingSavePrompt = {
    ...pending,
    password: '',
    currentPassword: '',
    newPassword: '',
    state: 'confirmed',
    candidateIds: [],
    confirmedMessage: message,
    confirmedError: error,
  };
  const wrote = await writePendingForTab(tabId, updated, expectedLockGen, true, pending.id);
  if (!wrote || expectedLockGen !== lockGeneration) return;
  const slot = livePorts.get(tabId);
  const labels = await labelsForNotify();
  const current = await readPendingForTab(tabId);
  if (expectedLockGen !== lockGeneration || livePorts.get(tabId) !== slot || current?.id !== pending.id) return;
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
  const timer = setTimeout(() => {
    if (confirmTimers.get(tabId) !== timer) return;
    confirmTimers.delete(tabId);
    void dropNotifyTab(tabId, pending.id);
  }, CONFIRM_HOLD_MS);
  confirmTimers.set(tabId, timer);
}

export async function pushCurrentRenderToVerifiedPort(tabId: number, expectedLockGen: number): Promise<void> {
  if (expectedLockGen !== lockGeneration) return;
  const pending = await readPendingForTab(tabId);
  if (expectedLockGen !== lockGeneration) return;
  const slot = livePorts.get(tabId);
  if (!pending || !slot?.verified) return;
  if (pending.state === 'confirmed' && pending.confirmedMessage) {
    const labels = await labelsForNotify();
    if (expectedLockGen !== lockGeneration || livePorts.get(tabId) !== slot || !slot.verified) return;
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
  if (expectedLockGen !== lockGeneration) return;
  await evaluateAndRender(pending, tab?.url, { pushOnly: true, lockGen: expectedLockGen });
}
