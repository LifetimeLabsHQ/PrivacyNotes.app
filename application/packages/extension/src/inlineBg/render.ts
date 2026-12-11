import { BIP39_WORDS, generateTotpCode, parseTotpInput, totpSecondsRemaining } from '@notes/shared';
import type { LoginCopyEntry } from '@notes/shared/extension';
import { generateFrom } from '@web/passwordGen';
import { passwordCharClass } from '@web/PasswordText';
import { groupTotpCode } from '@web/TotpRing';
import { readConnection } from '../connection';
import { displayHost, faviconOf } from '../favicon';
import { isInsecureHttp, originOf } from '../fill/choose';
import { startI18n, t, uiDir } from '../i18n';
import { computeListRect } from '../inlinePos';
import {
  MAX_INLINE_LOGINS,
  type InlineButtonRender,
  type InlineListLabels,
  type InlineListRender,
  type InlineLoginItem,
  type InlineTotpItem,
  type PasswordSegment,
} from '../inlineTypes';
import { readLastFill } from '../lastFill';
import { allEntries, isUnlocked, proHint } from '../logins';
import { equivalentSiteOf, loginMatchTier, loginsOf, matchLogins } from '../match';
import { readPrefs } from '../prefs';
import { readShortcuts, withKeys } from '../shortcuts';
import { armGuardIfShifted, clearInlineTab, sendHost, tabs, type TabState } from './state';

/** Convert a generated password into character-class segments matching PasswordText.tsx. */
function colorizePassword(pw: string): PasswordSegment[] {
  const out: PasswordSegment[] = [];
  for (const ch of pw) {
    const cls = passwordCharClass(ch);
    const prev = out[out.length - 1];
    if (prev && prev.cls === cls) prev.text += ch;
    else out.push({ text: ch, cls });
  }
  return out;
}

function letterOf(name: string, fallback: string): string {
  const src = (name.trim() || fallback.trim() || '?').replace(/^https?:\/\/(www\.)?/i, '');
  return (src[0] ?? '?').toUpperCase();
}

async function labelsForList(): Promise<InlineListLabels> {
  await startI18n();
  return {
    listLabel: t('inline.listLabel'),
    lockedTitle: t('common:quickSwitcher.ninjaLockedTitle'),
    unlockAction: t('security:lockScreen.unlock'),
    emptyTitle: t('logins.none'),
    addLogin: t('menu.addLogin'),
    viewItem: t('inline.viewItem'),
    suggestedPassword: t('inline.suggestedPassword'),
    fillPassword: t('inline.fillPassword'),
    regenerate: t('auth:loginForm.regenerate'),
    saveGenerated: t('inline.saveGenerated'),
    httpWarning: t('inline.httpWarning'),
  };
}

export async function matchingLoginsForTab(tabUrl: string, frameUrl: string, filterQuery = ''): Promise<LoginCopyEntry[]> {
  const found = await allEntries();
  if (!found) return [];
  const lastFill = await readLastFill();
  const logins = loginsOf(found.entries);
  const byTab = matchLogins(logins, tabUrl, { lastFill });
  let combined = byTab;
  if (frameUrl && originOf(frameUrl) !== originOf(tabUrl)) {
    const byFrame = matchLogins(logins, frameUrl, { lastFill });
    const seen = new Set(byTab.map((l) => l.item));
    combined = [...byTab, ...byFrame.filter((l) => !seen.has(l.item))];
  }
  const q = filterQuery.trim().toLowerCase();
  if (q && combined.length > 1) {
    // If the field holds an exact username already (e.g. just filled), show all
    // site logins so the user can switch accounts in one click.
    const exactMatch = combined.some((l) => l.username.trim().toLowerCase() === q);
    if (!exactMatch) {
      const filtered = combined.filter(
        (l) => l.name.toLowerCase().includes(q) || l.username.toLowerCase().includes(q),
      );
      if (filtered.length > 0) combined = filtered;
    }
  }
  return combined.slice(0, MAX_INLINE_LOGINS);
}

export async function generateCandidatePassword(): Promise<string> {
  const [{ pwGen }, pro] = await Promise.all([readPrefs(), proHint()]);
  const effective = pwGen.mode === 'passphrase' && !pro ? { ...pwGen, mode: 'password' as const } : pwGen;
  // Inline new-password field always generates a strong password (or passphrase if chosen on Pro).
  return generateFrom(effective, BIP39_WORDS);
}

function buildLoginRows(matches: readonly LoginCopyEntry[], tabUrl: string, faviconsOn: boolean): InlineLoginItem[] {
  return matches.map((l) => {
    const tier = loginMatchTier(l, tabUrl);
    const eqSite = tier === 1 ? equivalentSiteOf(l, tabUrl) : null;
    const savedFor = eqSite ? t('logins.savedFor', { site: eqSite }) : null;
    const primaryUrl = l.urls.find((u) => /^https?:\/\//i.test(u)) ?? '';
    return {
      itemId: l.item,
      name: l.name || displayHost(primaryUrl) || l.username || 'Login',
      username: l.username || (l.passkeys?.length ? t('notes:vaultPasskey.hasPasskey') : ''),
      faviconUrl: faviconsOn && primaryUrl ? faviconOf(primaryUrl) : null,
      letter: letterOf(l.name, primaryUrl || l.username),
      tier,
      savedFor,
      hasTotp: Boolean(l.totp && parseTotpInput(l.totp)),
      hasPasskey: Boolean(l.passkeys?.length),
    };
  });
}

export function buildTotpRows(matches: readonly LoginCopyEntry[], faviconsOn: boolean, nowMs = Date.now()): InlineTotpItem[] {
  const out: InlineTotpItem[] = [];
  for (const l of matches) {
    if (!l.totp) continue;
    const parsed = parseTotpInput(l.totp);
    if (!parsed) continue;
    const primaryUrl = l.urls.find((u) => /^https?:\/\//i.test(u)) ?? '';
    out.push({
      itemId: l.item,
      name: l.name || displayHost(primaryUrl) || l.username || '2FA',
      username: l.username,
      faviconUrl: faviconsOn && primaryUrl ? faviconOf(primaryUrl) : null,
      letter: letterOf(l.name, primaryUrl || l.username),
      code: groupTotpCode(generateTotpCode(parsed, nowMs)),
      remainingSec: totpSecondsRemaining(parsed.period, nowMs),
      period: parsed.period,
    });
  }
  return out;
}

export async function renderState(state: TabState, opts?: { opening?: boolean }): Promise<void> {
  const [conn, prefs, unlocked, labels, shortcuts] = await Promise.all([
    readConnection(),
    readPrefs(),
    isUnlocked(),
    labelsForList(),
    readShortcuts(),
  ]);
  if (tabs.get(state.tabId) !== state) return;
  if (!conn?.logins || prefs.inlineMenu === 'off') {
    sendHost(state.tabId, { type: 'inline:teardown' }, 0);
    clearInlineTab(state.tabId);
    return;
  }

  const insecureHttp = isInsecureHttp(state.tabUrl) || isInsecureHttp(state.frameUrl);
  const dir = uiDir();
  const fillKeys = shortcuts['copy-login'];
  const addLoginKeys = shortcuts['add-login'];

  let listPayload: InlineListRender;
  let hasMatches = false;
  let shouldShowButton = Boolean(state.buttonRect);

  if (!unlocked) {
    // Security invariant (section 7.7): zero site-existence oracle while locked!
    // Never run matchLogins; on bare email-only fields with no login context,
    // stay quiet while locked so we never leak match state or spam non-login inputs.
    if (state.candidateEmailOnly) {
      shouldShowButton = false;
      state.listOpen = false;
    }
    listPayload = {
      mode: 'locked',
      theme: state.theme,
      dir,
      insecureHttp,
      labels,
      guardUntilMs: state.guardUntilMs,
    };
  } else if (state.fieldKind === 'newPassword') {
    if (!state.generatedPassword) {
      state.generatedPassword = await generateCandidatePassword();
    }
    hasMatches = true;
    listPayload = {
      mode: 'generate',
      theme: state.theme,
      dir,
      insecureHttp,
      segments: colorizePassword(state.generatedPassword),
      canSaveLogin: state.generatedFilled,
      labels,
      guardUntilMs: state.guardUntilMs,
      addLoginKeys,
    };
  } else if (state.fieldKind === 'totp') {
    const matches = await matchingLoginsForTab(state.tabUrl, state.frameUrl);
    const totpItems = buildTotpRows(matches, prefs.favicons);
    hasMatches = totpItems.length > 0;
    if (!hasMatches) {
      shouldShowButton = false;
      state.listOpen = false;
    }
    listPayload = {
      mode: 'totp',
      theme: state.theme,
      dir,
      insecureHttp,
      items: totpItems,
      labels,
      guardUntilMs: state.guardUntilMs,
    };
  } else {
    const matches = await matchingLoginsForTab(state.tabUrl, state.frameUrl, state.filterQuery);
    hasMatches = matches.length > 0;
    if (state.candidateEmailOnly && !hasMatches) {
      shouldShowButton = false;
      state.listOpen = false;
    }
    listPayload = {
      mode: 'logins',
      theme: state.theme,
      dir,
      insecureHttp,
      items: buildLoginRows(matches, state.tabUrl, prefs.favicons),
      labels,
      guardUntilMs: state.guardUntilMs,
      fillKeys,
      addLoginKeys,
    };
  }

  if (tabs.get(state.tabId) !== state) return;
  state.showButton = shouldShowButton;
  if (!shouldShowButton) state.listOpen = false;

  const placement = state.listOpen
    ? computeListRect(state.anchorRect, state.listHeight, state.viewport, state.rtl)
    : null;
  if (state.listOpen && !placement) {
    state.listOpen = false;
  }

  armGuardIfShifted(state, placement?.rect ?? null, Boolean(opts?.opening && state.listOpen));
  listPayload.guardUntilMs = state.guardUntilMs;

  const baseTitle = t('security:phoneAutofill.toggleLabel');
  const buttonPayload: InlineButtonRender = {
    state: unlocked ? 'unlocked' : 'locked',
    theme: state.theme,
    listOpen: state.listOpen,
    hasMatches: unlocked ? hasMatches : false,
    fieldKind: state.fieldKind,
    dir,
    title: unlocked && hasMatches && state.fieldKind === 'login' ? withKeys(baseTitle, fillKeys) : baseTitle,
  };

  sendHost(
    state.tabId,
    {
      type: 'inline:mount',
      buttonRect: state.buttonRect,
      listRect: placement?.rect ?? null,
      showButton: state.showButton,
      showList: state.listOpen,
      remountButton: state.showButton && !state.buttonPort,
      remountList: state.listOpen && !state.listPort,
    },
    0,
  );
  if (state.frameId !== 0) {
    sendHost(
      state.tabId,
      { type: 'inline:subframeState', showButton: state.showButton, listOpen: state.listOpen },
      state.frameId,
    );
  }

  try {
    state.buttonPort?.postMessage({ type: 'render', data: buttonPayload });
  } catch {
    state.buttonPort = null;
  }
  if (state.listOpen) {
    try {
      state.listPort?.postMessage({ type: 'render', data: listPayload });
    } catch {
      state.listPort = null;
    }
  }

  // Keep live 2FA codes ticking while a 2FA dropdown is open.
  if (state.listOpen && listPayload.mode === 'totp' && listPayload.items.length > 0) {
    if (!state.totpTimer) {
      state.totpTimer = setInterval(() => {
        const cur = tabs.get(state.tabId);
        if (!cur || !cur.listOpen || cur.fieldKind !== 'totp') {
          if (cur?.totpTimer) {
            clearInterval(cur.totpTimer);
            cur.totpTimer = undefined;
          }
          return;
        }
        void renderState(cur);
      }, 1000);
    }
  } else if (state.totpTimer) {
    clearInterval(state.totpTimer);
    state.totpTimer = undefined;
  }
}
