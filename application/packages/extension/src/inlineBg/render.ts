import { BIP39_WORDS, generateTotpCode, isSignInProvider, parseTotpInput, totpSecondsRemaining } from '@notes/shared';
import type { CardCopyEntry, IdentityCopyEntry, LoginCopyEntry } from '@notes/shared/extension';
import { generateFrom, generateUsername, parseAliasDomain, parseAliasEmail, usernameOptions, type PwGen } from '@web/passwordGen';
import { SIGN_IN_NAMES } from '@web/loginExtras';
import { passwordCharClass } from '@web/PasswordText';
import { groupTotpCode } from '@web/TotpRing';
import { readConnection } from '../connection';
import { entryDraftHash } from '../draft';
import { displayHost, faviconOf, letterOf } from '../favicon';
import { isInsecureHttp, originOf, secure } from '../fill/choose';
import { hasCardFillValues, hasIdentityFillValues } from '../fill/types';
import { startI18n, t, uiDir } from '../i18n';
import { computeListRect } from '../inlinePos';
import {
  MAX_INLINE_LOGINS,
  siteWarningText,
  type InlineButtonRender,
  type InlineCardItem,
  type InlineIdentityItem,
  type InlineListLabels,
  type InlineListRender,
  type InlineLoginItem,
  type InlinePasskeyItem,
  type InlineTotpItem,
  type PasswordSegment,
} from '../inlineTypes';
import { inlineSpaces } from '../loginSpaces';
import { readLastFill } from '../lastFill';
import { allEntries, proHint, watchUnlock } from '../logins';
import { getSiteWarning } from '../lookalike';
import { byName, equivalentSiteOf, loginMatchTier, loginsOf, loginUsernames, matchedUsername, matchLogins, SAME_SITE_TIER } from '../match';
import { matchingConditionalPasskeys } from '../passkeyConditional';
import { passkeysReleased } from '../passkeyRelease';
import { readPrefs } from '../prefs';
import { isDomainExcluded } from '../notifyDecision';
import { readShortcuts, withKeys } from '../shortcuts';
import { armGuardIfShifted, clearInlineTab, clearWarning, randomHex, sendHost, tabs, type TabState } from './state';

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

async function labelsForList(): Promise<InlineListLabels> {
  await startI18n();
  return {
    listLabel: t('inline.listLabel'),
    usernameLabel: t('auth:loginForm.usernameLabel'),
    aliasLabel: t('auth:loginForm.usernameAlias'),
    useAlias: t('inline.useAlias'),
    newAlias: t('inline.newAlias'),
    openGenerator: t('inline.openGenerator'),
    moreFields: t('inline.moreFields'),
    copyField: t('auth:loginForm.copyField'),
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
    excludeSite: t('inline.excludeSite'),
    passkeyBadge: t('autofill:badgePasskey'),
  };
}

export async function matchingPasskeysForTab(
  tabId: number,
  frameId: number,
  tabUrl: string,
  frameUrl: string,
  onlyPassword: boolean,
  filterQuery = '',
): Promise<InlinePasskeyItem[]> {
  if (!passkeysReleased() || onlyPassword || isInsecureHttp(tabUrl) || isInsecureHttp(frameUrl)) return [];
  const [prefs, found] = await Promise.all([readPrefs(), allEntries('privateAutofill')]);
  if (!prefs.offerPasskeys || !found) return [];
  return matchingConditionalPasskeys(tabId, frameId, tabUrl, frameUrl, loginsOf(found.entries), prefs.favicons, filterQuery);
}

export async function matchingCardsForTab(): Promise<CardCopyEntry[]> {
  const found = await allEntries();
  if (!found) return [];
  const lastFill = await readLastFill();
  return found.entries
    .filter((e): e is CardCopyEntry => e.kind === 'card' && hasCardFillValues(e))
    .sort((a, b) => (lastFill[b.item] ?? 0) - (lastFill[a.item] ?? 0) || byName(a, b))
    .slice(0, MAX_INLINE_LOGINS);
}

export async function matchingIdentitiesForTab(): Promise<IdentityCopyEntry[]> {
  const found = await allEntries();
  if (!found) return [];
  const lastFill = await readLastFill();
  return found.entries
    .filter((e): e is IdentityCopyEntry => e.kind === 'identity' && hasIdentityFillValues(e))
    .sort((a, b) => (lastFill[b.item] ?? 0) - (lastFill[a.item] ?? 0) || byName(a, b))
    .slice(0, MAX_INLINE_LOGINS);
}

function buildCardRows(cards: readonly CardCopyEntry[]): InlineCardItem[] {
  return cards.map((c) => {
    const digits = c.number.replace(/\D/g, '');
    const masked = digits.length >= 4 ? `•••• ${digits.slice(-4)}` : '';
    const summary = [c.network, masked, c.holder].filter(Boolean).slice(0, 2).join(' · ');
    const mm = c.expMonth.replace(/\D/g, '').padStart(2, '0');
    const yy = c.expYear.replace(/\D/g, '').slice(-2);
    const expiry = mm.length === 2 && Number(mm) >= 1 && Number(mm) <= 12 && yy.length === 2 ? `${mm}/${yy}` : '';
    return {
      itemId: c.item,
      name: c.name || c.network || masked || 'Card',
      summary,
      expiry,
    };
  });
}

function buildIdentityRows(identities: readonly IdentityCopyEntry[]): InlineIdentityItem[] {
  return identities.map((id) => {
    const fullName = [id.firstName, id.lastName].map((s) => s.trim()).filter(Boolean).join(' ');
    const name = id.name || fullName || id.email || 'Identity';
    const detail = [fullName && fullName !== name ? fullName : '', id.email || id.city || id.phone || id.company]
      .filter(Boolean)
      .join(' · ');
    return {
      itemId: id.item,
      name,
      subtitle: detail,
    };
  });
}

export async function matchingLoginsForTab(tabUrl: string, frameUrl: string, filterQuery = '', available?: LoginCopyEntry[]): Promise<LoginCopyEntry[]> {
  const lastFill = await readLastFill();
  const logins = available ?? loginsOf((await allEntries('privateAutofill'))?.entries ?? []);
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
    const exactMatch = combined.some((l) => matchedUsername(l, q));
    if (!exactMatch) {
      const filtered = combined.filter(
        (l) => l.name.toLowerCase().includes(q) || loginUsernames(l).some((u) => u.toLowerCase().includes(q)),
      );
      if (filtered.length > 0) combined = filtered;
    }
  }
  return combined.slice(0, MAX_INLINE_LOGINS);
}

export function aliasOptions(gen: PwGen, synced: { aliasEmail?: string; aliasDomain?: string } | null) {
  const aliasEmail = gen.aliasEmail || synced?.aliasEmail || '';
  const aliasDomain = gen.aliasDomain || synced?.aliasDomain || '';
  if (gen.aliasStyle === 'plus' ? !parseAliasEmail(aliasEmail) : !parseAliasDomain(aliasDomain)) return null;
  return { ...usernameOptions(gen), kind: 'alias' as const, aliasEmail, aliasDomain };
}

export async function generateCandidatePassword(): Promise<string> {
  const [{ pwGen }, pro] = await Promise.all([readPrefs(), proHint()]);
  const effective = pwGen.mode === 'passphrase' && !pro ? { ...pwGen, mode: 'password' as const } : pwGen;
  // Inline new-password field always generates a strong password (or passphrase if chosen on Pro).
  return generateFrom(effective, BIP39_WORDS);
}

export function fieldChoices(login: LoginCopyEntry, state: TabState) {
  if (!login.fields?.length || login.fieldsOmitted ||
      ![state.tabUrl, state.frameUrl].every((url) => secure(url) && loginMatchTier(login, url) >= SAME_SITE_TIER)) return [];
  const fields = login.fields.map((f, index) => ({ label: f.label.trim(), index }));
  if (state.fieldKind === 'custom') {
    const label = state.customLabel?.trim().toLowerCase();
    const matches = fields.filter((f) => label && f.label.toLowerCase() === label);
    if (matches.length !== 1 || login.fields[matches[0]!.index]?.type !== 'text') return [];
    return login.fields[matches[0]!.index]?.value.trim() ? matches : [];
  }
  return fields.filter((f) => f.label && login.fields![f.index]!.value);
}

function buildLoginRows(matches: readonly LoginCopyEntry[], state: TabState, faviconsOn: boolean): InlineLoginItem[] {
  const { tabUrl } = state;
  return matches.map((l) => {
    const names = loginUsernames(l);
    const choices = fieldChoices(l, state);
    const custom = state.fieldKind === 'custom';
    const username = matchedUsername(l, state.typedUsername) ?? names[0];
    const provider = isSignInProvider(l.signIn)
      ? { id: l.signIn, label: t('auth:loginForm.signInAccount', { provider: SIGN_IN_NAMES[l.signIn] }) }
      : undefined;
    const tier = loginMatchTier(l, tabUrl);
    const eqSite = tier === 1 ? equivalentSiteOf(l, tabUrl) : null;
    const savedFor = eqSite ? t('logins.savedFor', { site: eqSite }) : null;
    const primaryUrl = l.urls.find((u) => /^https?:\/\//i.test(u)) ?? '';
    return {
      itemId: l.item,
      spaceId: l.spaceId ?? 'personal',
      name: l.name || displayHost(primaryUrl) || l.username || 'Login',
      username: username || (l.passkeys?.length ? t('notes:vaultPasskey.hasPasskey') : ''),
      usernames: !custom && !state.onlyPassword && names.length > 1 ? names : undefined,
      fields: !custom && choices.length ? choices : undefined,
      customIndex: custom ? choices[0]?.index : undefined,
      provider,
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

// Allow both shells to finish connecting before a render retries a lost mount.
const REMOUNT_GRACE_MS = 250;
const MOUNT_NONCE_BYTES = 16;

export async function renderState(state: TabState, opts?: { opening?: boolean; auto?: boolean; newAlias?: boolean }): Promise<void> {
  const targetId = state.targetId;
  const [conn, prefs, active, labels, shortcuts] = await Promise.all([
    readConnection(),
    readPrefs(),
    watchUnlock(),
    labelsForList(),
    readShortcuts(),
  ]);
  if (tabs.get(state.tabId) !== state) return;
  if (
    !conn?.logins ||
    prefs.inlineMenu === 'off' ||
    isDomainExcluded(state.tabUrl, prefs.excludedDomains) ||
    isDomainExcluded(state.frameUrl, prefs.excludedDomains)
  ) {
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
  const unlocked = !!active;
  const available = unlocked && state.listOpen ? await allEntries(state.fieldKind === 'login' ? 'autofill' : 'privateAutofill') : null;
  if (unlocked && state.listOpen && (!available || !(await active()))) return;
  const logins = available && loginsOf(available.entries);
  const risk = logins && await getSiteWarning(state.tabId, state.tabUrl, logins);
  if (tabs.get(state.tabId) !== state || state.targetId !== targetId || risk === 'locked') return;
  if (!unlocked || !state.listOpen || (risk && state.destination)) clearWarning(state);
  const changedWarning = state.trustChallenge !== risk?.challenge;
  state.trustChallenge = risk?.challenge;

  if (!unlocked) {
    // Security invariant (section 7.7): zero site-existence oracle while locked!
    // Stay quiet on bare email-only, card, and identity fields while locked so
    // we never leak vault state or disturb native browser autofill.
    if (state.candidateEmailOnly || ['card', 'identity', 'alias', 'custom'].includes(state.fieldKind)) {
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
  } else if (risk || state.destination) {
    const prompt = state.destination?.prompt;
    hasMatches = true;
    if (risk) state.offer = undefined;
    listPayload = {
      mode: 'warning', theme: state.theme, dir, insecureHttp, labels, guardUntilMs: state.guardUntilMs,
      ...(risk ? siteWarningText(risk, t) : {
        requestId: prompt!.challenge,
        hosts: prompt!.hosts,
        title: t('fill.destinationTitle'),
        body: [!prompt!.challenge && t('fill.insecureDestination'),
          t('fill.destinationBody', { username: prompt!.username })].filter(Boolean).join(' '),
        confirm: prompt!.challenge ? t('fill.fillAnyway') : undefined,
        cancel: t('common:actions.cancel'),
      }),
    };
  } else if (state.fieldKind === 'alias') {
    const previous = state.offer;
    const check = !insecureHttp && targetId ? active : null;
    const local = prefs.pwGen.aliasStyle === 'plus' ? prefs.pwGen.aliasEmail : prefs.pwGen.aliasDomain;
    const synced = check && !local ? (available ?? await allEntries())?.organizer ?? null : null;
    const options = aliasOptions(prefs.pwGen, synced);
    if (tabs.get(state.tabId) !== state || state.offer !== previous) return;
    hasMatches = !!(check && options);
    if (!hasMatches) shouldShowButton = state.listOpen = false;
    const requestId = crypto.randomUUID();
    let alias = '';
    if (state.listOpen && options && check) {
      if (!(await check()) || (previous && !(await previous.check())) || tabs.get(state.tabId) !== state ||
          state.offer !== previous || !state.listOpen) return;
      if (opts?.newAlias) options.aliasRandom = true;
      alias = !opts?.opening && !opts?.newAlias && previous?.alias || generateUsername(options, BIP39_WORDS, state.tabUrl);
      state.offer = { requestId, check, alias };
    } else state.offer = undefined;
    listPayload = { mode: 'alias', alias, requestId, theme: state.theme, dir, insecureHttp, labels, guardUntilMs: state.guardUntilMs };
  } else if (state.fieldKind === 'card') {
    const check = state.listOpen && targetId ? active : null;
    const cards = insecureHttp ? [] : await matchingCardsForTab();
    hasMatches = cards.length > 0;
    if (!hasMatches) {
      shouldShowButton = false;
      state.listOpen = false;
    }
    const requestId = crypto.randomUUID();
    if (tabs.get(state.tabId) !== state || state.targetId !== targetId) return;
    state.offer = check && hasMatches ? { requestId, check, hashes: new Map(cards.map((c) => [c.item, entryDraftHash(c)])) } : undefined;
    listPayload = {
      mode: 'cards',
      requestId,
      theme: state.theme,
      dir,
      insecureHttp,
      items: buildCardRows(cards),
      labels,
      guardUntilMs: state.guardUntilMs,
    };
  } else if (state.fieldKind === 'identity') {
    const check = state.listOpen && targetId ? active : null;
    const identities = insecureHttp ? [] : await matchingIdentitiesForTab();
    hasMatches = identities.length > 0;
    if (!hasMatches) {
      shouldShowButton = false;
      state.listOpen = false;
    }
    const requestId = crypto.randomUUID();
    if (tabs.get(state.tabId) !== state || state.targetId !== targetId) return;
    state.offer = check && hasMatches ? { requestId, check, hashes: new Map(identities.map((id) => [id.item, entryDraftHash(id)])) } : undefined;
    listPayload = {
      mode: 'identities',
      requestId,
      theme: state.theme,
      dir,
      insecureHttp,
      items: buildIdentityRows(identities),
      labels,
      guardUntilMs: state.guardUntilMs,
    };
  } else if (state.fieldKind === 'newPassword') {
    const check = state.listOpen && targetId ? active : null;
    if (!state.generatedPassword) {
      const password = await generateCandidatePassword();
      if (tabs.get(state.tabId) !== state || state.targetId !== targetId) return;
      state.generatedPassword = password;
    }
    hasMatches = true;
    const requestId = crypto.randomUUID();
    state.offer = check ? { requestId, check } : undefined;
    listPayload = {
      mode: 'generate',
      requestId,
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
    const check = state.listOpen && targetId ? active : null;
    const matches = insecureHttp ? [] : await matchingLoginsForTab(state.tabUrl, state.frameUrl, '', logins ?? undefined);
    const totpItems = buildTotpRows(matches, prefs.favicons);
    hasMatches = totpItems.length > 0;
    if (!hasMatches) {
      shouldShowButton = false;
      state.listOpen = false;
    }
    const requestId = crypto.randomUUID();
    if (tabs.get(state.tabId) !== state || state.targetId !== targetId) return;
    state.offer = check && hasMatches ? { requestId, check, hashes: new Map(matches.map((l) => [l.item, entryDraftHash(l)])) } : undefined;
    listPayload = {
      mode: 'totp',
      requestId,
      theme: state.theme,
      dir,
      insecureHttp,
      items: totpItems,
      labels,
      guardUntilMs: state.guardUntilMs,
    };
  } else {
    const check = state.listOpen && targetId ? active : null;
    const custom = state.fieldKind === 'custom';
    const [matches, passkeys] = await Promise.all([
      matchingLoginsForTab(state.tabUrl, state.frameUrl, state.filterQuery, logins ?? undefined),
      custom ? [] : matchingPasskeysForTab(state.tabId, state.frameId, state.tabUrl, state.frameUrl, state.onlyPassword, state.filterQuery),
    ]);
    const items = buildLoginRows(matches, state, prefs.favicons).filter((item) => !custom || item.customIndex !== undefined);
    hasMatches = items.length > 0 || passkeys.length > 0;
    // An empty menu stays closed on focus. A warning still needs a visible review.
    if (opts?.auto && !hasMatches) state.listOpen = false;
    if ((custom || state.candidateEmailOnly) && !hasMatches) {
      shouldShowButton = false;
      state.listOpen = false;
    }
    const requestId = crypto.randomUUID();
    if (tabs.get(state.tabId) !== state || state.targetId !== targetId) return;
    state.offer = check ? { requestId, check, hashes: new Map(matches.map((l) => [l.item, entryDraftHash(l)])) } : undefined;
    listPayload = {
      mode: 'logins',
      spaces: inlineSpaces(available?.organizer?.spaces, t, items.map(i => i.spaceId ?? 'personal')),
      requestId,
      theme: state.theme,
      dir,
      insecureHttp,
      items,
      customLabel: state.customLabel,
      ...(passkeys.length > 0 ? { passkeys } : {}),
      labels,
      guardUntilMs: state.guardUntilMs,
      fillKeys,
      addLoginKeys,
    };
  }

  if ((active && !(await active())) || tabs.get(state.tabId) !== state || state.targetId !== targetId) return;
  state.showButton = shouldShowButton;
  if (!shouldShowButton) state.listOpen = false;

  const placement = state.listOpen
    ? computeListRect(state.anchorRect, state.listHeight, state.viewport, state.rtl)
    : null;
  if (state.listOpen && !placement) {
    state.listOpen = false;
  }

  if (!state.listOpen) clearWarning(state);
  armGuardIfShifted(state, placement?.rect ?? null, !!((opts?.opening || changedWarning) && state.listOpen));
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

  const now = Date.now();
  if (state.showButton && !state.buttonPort && (!state.buttonNonce || now - state.buttonMountAt > REMOUNT_GRACE_MS)) {
    state.buttonNonce = randomHex(MOUNT_NONCE_BYTES);
    state.buttonMountAt = now;
  }
  if (state.listOpen && !state.listPort && (!state.listNonce || now - state.listMountAt > REMOUNT_GRACE_MS)) {
    state.listNonce = randomHex(MOUNT_NONCE_BYTES);
    state.listMountAt = now;
  }
  sendHost(
    state.tabId,
    {
      type: 'inline:mount',
      buttonRect: state.buttonRect,
      listRect: placement?.rect ?? null,
      showButton: state.showButton,
      showList: state.listOpen,
      buttonNonce: state.buttonNonce,
      listNonce: state.listNonce,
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
  if (state.listOpen || !unlocked) {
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
        if (!cur || cur !== state || !cur.listOpen || cur.fieldKind !== 'totp') {
          if (state.totpTimer) {
            clearInterval(state.totpTimer);
            state.totpTimer = undefined;
          }
          return;
        }
        void tickTotpList(cur);
      }, 1000);
    }
  } else if (state.totpTimer) {
    clearInterval(state.totpTimer);
    state.totpTimer = undefined;
  }
}

async function tickTotpList(state: TabState): Promise<void> {
  if (tabs.get(state.tabId) !== state || !state.listOpen || state.fieldKind !== 'totp') return;
  if (!state.listPort) {
    await renderState(state);
    return;
  }
  const targetId = state.targetId;
  const [conn, prefs, active, labels] = await Promise.all([
    readConnection(),
    readPrefs(),
    watchUnlock(),
    labelsForList(),
  ]);
  if (tabs.get(state.tabId) !== state || state.targetId !== targetId || !state.listOpen || state.fieldKind !== 'totp') return;
  if (
    !conn?.logins ||
    prefs.inlineMenu === 'off' ||
    isDomainExcluded(state.tabUrl, prefs.excludedDomains) ||
    isDomainExcluded(state.frameUrl, prefs.excludedDomains) ||
    !active
  ) {
    await renderState(state);
    return;
  }
  const available = await allEntries('privateAutofill');
  if (!available || !(await active()) || tabs.get(state.tabId) !== state || state.targetId !== targetId || !state.listOpen) return;
  const logins = loginsOf(available.entries);
  const risk = await getSiteWarning(state.tabId, state.tabUrl, logins);
  if (tabs.get(state.tabId) !== state || state.targetId !== targetId || !state.listOpen || risk === 'locked') return;
  if (risk || state.destination) {
    await renderState(state);
    return;
  }
  const matches = await matchingLoginsForTab(state.tabUrl, state.frameUrl, '', logins);
  if (!(await active()) || tabs.get(state.tabId) !== state || state.targetId !== targetId || !state.listOpen) return;
  const insecureHttp = isInsecureHttp(state.tabUrl) || isInsecureHttp(state.frameUrl);
  if (insecureHttp) return renderState(state);
  const totpItems = buildTotpRows(matches, prefs.favicons);
  const currentOffer = state.offer;
  const offerMatches = !targetId || (
    !!currentOffer?.hashes &&
    currentOffer.hashes.size === matches.length &&
    matches.every((l) => currentOffer.hashes!.get(l.item) === entryDraftHash(l))
  );
  if (totpItems.length === 0 || !offerMatches) {
    await renderState(state);
    return;
  }
  const listPayload: InlineListRender = {
    mode: 'totp',
    requestId: currentOffer?.requestId ?? '',
    theme: state.theme,
    dir: uiDir(),
    insecureHttp,
    items: totpItems,
    labels,
    guardUntilMs: state.guardUntilMs,
  };
  try {
    state.listPort?.postMessage({ type: 'render', data: listPayload });
  } catch {
    state.listPort = null;
  }
}
