import { browser } from 'wxt/browser';
import type { LoginCopyEntry } from '@notes/shared/extension';
import { newLoginField } from '@web/loginExtras';
import { bindingKeyText } from '@web/shortcutMatch';
import { readConnection } from '../connection';
import type { LoginFormDraft } from '../draft';
import { originOf } from '../fill/choose';
import { startI18n, t, uiDir } from '../i18n';
import { INLINE_CLICK_GUARD_MS } from '../inlineSecurity';
import type {
  InlineNotifyCandidate,
  InlineNotifyLabels,
  InlineNotifyRender,
  InlineTheme,
  NotifyCapturedCredentials,
} from '../inlineTypes';
import { readLastFill } from '../lastFill';
import { allEntries, isUnlocked } from '../logins';
import { loginsOf } from '../match';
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

export async function labelsForNotify(): Promise<InlineNotifyLabels> {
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

export async function evaluateAndRender(
  pending: PendingSavePrompt,
  tabUrlNow: string | undefined,
  opts: { pushOnly?: boolean; lockGen: number },
): Promise<void> {
  const gen = opts.lockGen;
  if (gen !== lockGeneration) return;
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
    confirmedMessage: message,
    confirmedError: error,
  };
  const wrote = await writePendingForTab(tabId, updated, expectedLockGen, true);
  if (!wrote || expectedLockGen !== lockGeneration) return;
  const slot = livePorts.get(tabId);
  const labels = await labelsForNotify();
  if (expectedLockGen !== lockGeneration) return;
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
