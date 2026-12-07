/**
 * Background controller for the isolated inline autofill menu.
 *
 * Responsibilities:
 * - Per-tab overlay state machine (`IDLE` -> `BUTTON_ONLY` -> `LIST_OPEN` -> `FILLING_SUPPRESSED`).
 * - Mints random 32-byte `portKey` nonces for extension-origin `inline-shell`
 *   ports and 16-byte one-time `offsetNonce` values for sub-frame coordinate chains.
 * - Assembles data-minimized render payloads (never sends vault passwords or
 *   TOTP seeds to iframes; never reveals site-match counts while locked).
 * - Runs the synchronous pre-fill obscuration check (`inline:verifyObscured`)
 *   against frame 0 before releasing credentials through `runFill`.
 * - Coordinates live 2FA countdown ticks, password generation + save-login
 *   drafts, and lock/unlock refreshes.
 * Spec: docs/internal/specs/inline-autofill-menu.md (sections 2, 5, 6 and 7)
 */
import { browser, type Browser } from 'wxt/browser';
import { BIP39_WORDS, generateTotpCode, parseTotpInput, totpSecondsRemaining } from '@notes/shared';
import type { LoginCopyEntry } from '@notes/shared/extension';
import { generateFrom } from '@web/passwordGen';
import { passwordCharClass } from '@web/PasswordText';
import { groupTotpCode } from '@web/TotpRing';
import { clippable } from './clipping';
import { readConnection } from './connection';
import { writePopupDraft } from './draft';
import { displayHost, faviconOf } from './favicon';
import { isInsecureHttp, originOf } from './fill/choose';
export { isInsecureHttp };
import { runFill, runGeneratedPasswordFill } from './fillRun';
import { startI18n, t, uiDir } from './i18n';
import { teardownInlineTabs } from './inlineDoor';
import { computeListRect } from './inlinePos';
import { INLINE_CLICK_GUARD_MS, INLINE_REPOSITION_GUARD_PX } from './inlineSecurity';
import {
  ALLOWED_BUTTON_COMMANDS,
  ALLOWED_INNER_TO_BG,
  ALLOWED_LIST_COMMANDS,
  INLINE_PORT_BUTTON,
  INLINE_PORT_LIST,
  MAX_INLINE_LOGINS,
  type InlineButtonRender,
  type InlineFieldMessage,
  type InlineFieldRole,
  type InlineHostCommand,
  type InlineListLabels,
  type InlineListRender,
  type InlineLoginItem,
  type InlineRect,
  type InlineTheme,
  type InlineTotpItem,
  type InlineViewport,
  type InnerCommand,
  type PasswordSegment,
} from './inlineTypes';
import { readLastFill } from './lastFill';
import { allEntries, isUnlocked, proHint } from './logins';
import { equivalentSiteOf, loginMatchTier, loginsOf, matchLogins, sameSite } from './match';
import { fromOwnPage } from './passkeyWire';
import { readPrefs } from './prefs';
import type { PopupRoute } from './route';
import { readShortcuts, withKeys } from './shortcuts';

const FILL_SUPPRESS_MS = 800;
const BLUR_GRACE_MS = 120;
const OFFSET_NONCE_TTL_MS = 500;
const DEFAULT_LIST_HEIGHT = 180;

export interface InlineBgDeps {
  openPopupOn: (route: Omit<PopupRoute, 'at'>) => void;
}

interface PendingNonce {
  nonce: string;
  frameId: number;
  expiresAt: number;
}

interface TabState {
  tabId: number;
  frameId: number;
  tabUrl: string;
  frameUrl: string;
  fieldKind: InlineFieldRole;
  onlyPassword: boolean;
  candidateEmailOnly: boolean;
  anchorRect: InlineRect;
  buttonRect: InlineRect | null;
  viewport: InlineViewport;
  rtl: boolean;
  theme: InlineTheme;
  listOpen: boolean;
  showButton: boolean;
  listHeight: number;
  lastListRect: InlineRect | null;
  guardUntilMs: number;
  filterQuery: string;
  typedUsername: string;
  generatedPassword: string;
  generatedFilled: boolean;
  buttonPort: Browser.runtime.Port | null;
  buttonPortKey: string;
  listPort: Browser.runtime.Port | null;
  listPortKey: string;
  pointerOver: boolean;
  pointerDown: boolean;
  blurTimer?: ReturnType<typeof setTimeout>;
  totpTimer?: ReturnType<typeof setInterval>;
  pendingNonce?: PendingNonce;
}

const tabs = new Map<number, TabState>();
const tabFocusSeq = new Map<number, number>();
const suppressUntil = new Map<number, number>();
let deps: InlineBgDeps = { openPopupOn: () => {} };

export function configureInlineBg(next: InlineBgDeps): void {
  deps = next;
}

export function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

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

function sendHost(tabId: number, cmd: InlineHostCommand, frameId = 0): void {
  void browser.tabs.sendMessage(tabId, cmd, { frameId }).catch(() => undefined);
}

function clearTimers(state: TabState): void {
  if (state.blurTimer) {
    clearTimeout(state.blurTimer);
    state.blurTimer = undefined;
  }
  if (state.totpTimer) {
    clearInterval(state.totpTimer);
    state.totpTimer = undefined;
  }
}

/** Suppress inline auto-open for 800 ms whenever ANY fill runs on `tabId`. */
export function suppressInlineForTab(tabId: number, nowMs = Date.now()): void {
  suppressUntil.set(tabId, nowMs + FILL_SUPPRESS_MS);
  const state = tabs.get(tabId);
  if (state) {
    state.listOpen = false;
    clearTimers(state);
    sendHost(tabId, { type: 'inline:hideList' }, 0);
  }
}

function isInlineSuppressed(tabId: number, nowMs = Date.now()): boolean {
  const until = suppressUntil.get(tabId);
  if (until === undefined) return false;
  if (nowMs >= until) {
    suppressUntil.delete(tabId);
    return false;
  }
  return true;
}

export function clearInlineTab(tabId: number): void {
  const state = tabs.get(tabId);
  if (state) {
    clearTimers(state);
    tabs.delete(tabId);
  }
  tabFocusSeq.delete(tabId);
  suppressUntil.delete(tabId);
}

function activeInlineTabIds(): number[] {
  return [...tabs.keys()];
}

export async function teardownAllInlineOverlays(): Promise<void> {
  const ids = activeInlineTabIds();
  for (const id of ids) clearInlineTab(id);
  await teardownInlineTabs(ids);
}

export function getInlineCaptureContext(
  tabId: number,
  frameId?: number,
): { generatedPassword: string; generatedFilled: boolean; typedUsername: string; frameUrl: string } {
  const state = tabs.get(tabId);
  if (!state) return { generatedPassword: '', generatedFilled: false, typedUsername: '', frameUrl: '' };
  if (frameId !== undefined && state.frameId !== frameId) {
    return { generatedPassword: '', generatedFilled: false, typedUsername: '', frameUrl: '' };
  }
  return {
    generatedPassword: state.generatedPassword,
    generatedFilled: state.generatedFilled,
    typedUsername: state.typedUsername,
    frameUrl: state.frameUrl,
  };
}

export function clearInlineGeneratedContext(tabId: number): void {
  const state = tabs.get(tabId);
  if (!state) return;
  state.generatedPassword = '';
  state.generatedFilled = false;
  state.typedUsername = '';
}

/** Validate whether a sub-frame is allowed to use inline autofill for `tabUrl`. */
export function isSubframeAllowed(frameUrl: string, tabUrl: string): boolean {
  if (!frameUrl || !tabUrl) return false;
  if (originOf(frameUrl) === null || originOf(tabUrl) === null) return false;
  if (!clippable(frameUrl) || !clippable(tabUrl)) return false;
  return sameSite(frameUrl, tabUrl) || originOf(frameUrl) === originOf(tabUrl);
}

async function matchingLoginsForTab(tabUrl: string, frameUrl: string, filterQuery = ''): Promise<LoginCopyEntry[]> {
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

async function generateCandidatePassword(): Promise<string> {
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

function buildTotpRows(matches: readonly LoginCopyEntry[], faviconsOn: boolean, nowMs = Date.now()): InlineTotpItem[] {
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

function armGuardIfShifted(state: TabState, nextListRect: InlineRect | null, opening: boolean): void {
  const now = Date.now();
  if (opening) {
    state.guardUntilMs = now + INLINE_CLICK_GUARD_MS;
    state.lastListRect = nextListRect;
    return;
  }
  if (!nextListRect) {
    state.lastListRect = null;
    return;
  }
  if (state.lastListRect) {
    const dx = Math.abs(nextListRect.left - state.lastListRect.left);
    const dy = Math.abs(nextListRect.top - state.lastListRect.top);
    if (dx > INLINE_REPOSITION_GUARD_PX || dy > INLINE_REPOSITION_GUARD_PX) {
      state.guardUntilMs = now + INLINE_CLICK_GUARD_MS;
    }
  }
  state.lastListRect = nextListRect;
}

async function renderState(state: TabState, opts?: { opening?: boolean }): Promise<void> {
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

async function verifyNotObscured(tabId: number): Promise<boolean> {
  try {
    const reply = (await browser.tabs.sendMessage(tabId, { type: 'inline:verifyObscured' } satisfies InlineHostCommand, { frameId: 0 })) as { ok?: boolean } | undefined;
    return reply?.ok === true;
  } catch {
    return false;
  }
}

async function handleInnerCommand(state: TabState, cmd: InnerCommand): Promise<void> {
  if (!ALLOWED_INNER_TO_BG.has(cmd.cmd)) return;

  switch (cmd.cmd) {
    case 'pointerState':
      state.pointerOver = cmd.over;
      if (cmd.down !== undefined) state.pointerDown = cmd.down;
      return;

    case 'resizeList': {
      const clamped = Math.max(64, Math.min(260, Math.ceil(cmd.height)));
      if (Math.abs(clamped - state.listHeight) >= 2) {
        state.listHeight = clamped;
        if (state.listOpen) {
          const placement = computeListRect(state.anchorRect, state.listHeight, state.viewport, state.rtl);
          if (placement) {
            armGuardIfShifted(state, placement.rect, false);
            sendHost(
              state.tabId,
              {
                type: 'inline:mount',
                buttonRect: state.buttonRect,
                listRect: placement.rect,
                showButton: state.showButton,
                showList: true,
              },
              0,
            );
          }
        }
      }
      return;
    }

    case 'buttonClick': {
      if (state.blurTimer) {
        clearTimeout(state.blurTimer);
        state.blurTimer = undefined;
      }
      const opening = !state.listOpen;
      state.listOpen = opening;
      if (opening) state.filterQuery = '';
      await renderState(state, { opening });
      if (!opening) sendHost(state.tabId, { type: 'inline:refocusInput' }, state.frameId);
      return;
    }

    case 'closeList': {
      state.listOpen = false;
      clearTimers(state);
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      await renderState(state);
      if (cmd.refocus) sendHost(state.tabId, { type: 'inline:refocusInput' }, state.frameId);
      return;
    }

    case 'redirectFocus': {
      state.listOpen = false;
      clearTimers(state);
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      sendHost(state.tabId, { type: 'inline:redirectFocus', direction: cmd.direction }, state.frameId);
      return;
    }

    case 'fillLogin': {
      if (!(await verifyNotObscured(state.tabId))) {
        state.listOpen = false;
        sendHost(state.tabId, { type: 'inline:hideList' }, 0);
        return;
      }
      suppressInlineForTab(state.tabId);
      await runFill(cmd.itemId, state.tabId, {
        minTier: 1,
        pageUrl: state.tabUrl,
        onlyPassword: state.onlyPassword,
      });
      return;
    }

    case 'fillTotp': {
      if (!(await verifyNotObscured(state.tabId))) {
        state.listOpen = false;
        sendHost(state.tabId, { type: 'inline:hideList' }, 0);
        return;
      }
      suppressInlineForTab(state.tabId);
      await runFill(cmd.itemId, state.tabId, {
        minTier: 1,
        pageUrl: state.tabUrl,
        codeOnly: true,
      });
      return;
    }

    case 'fillGenerated': {
      if (!state.generatedPassword) return;
      if (!(await verifyNotObscured(state.tabId))) {
        state.listOpen = false;
        sendHost(state.tabId, { type: 'inline:hideList' }, 0);
        return;
      }
      const pw = state.generatedPassword;
      suppressInlineForTab(state.tabId);
      const outcome = await runGeneratedPasswordFill(state.tabId, state.frameId, pw, state.tabUrl);
      if (outcome === 'filled') {
        state.generatedFilled = true;
      }
      return;
    }

    case 'regeneratePassword': {
      state.generatedPassword = await generateCandidatePassword();
      state.generatedFilled = false;
      await renderState(state);
      return;
    }

    case 'openViewItem': {
      state.listOpen = false;
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      deps.openPopupOn({ view: 'viewItem', url: state.tabUrl, itemId: cmd.itemId });
      return;
    }

    case 'openAddLogin': {
      state.listOpen = false;
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      const pw = cmd.saveGenerated ? state.generatedPassword : '';
      const siteOrigin = originOf(state.tabUrl) ?? '';
      await writePopupDraft({
        kind: 'addLogin',
        data: {
          name: displayHost(state.tabUrl),
          site: siteOrigin,
          extraSites: [],
          username: state.typedUsername,
          password: pw,
          totp: '',
          customFields: [],
          notes: '',
          pinned: false,
          folderId: null,
          tags: [],
          tagDraft: '',
        },
      });
      deps.openPopupOn({ view: 'addLogin', url: state.tabUrl });
      return;
    }

    case 'openUnlock': {
      state.listOpen = false;
      sendHost(state.tabId, { type: 'inline:hideList' }, 0);
      deps.openPopupOn({ view: 'search', url: state.tabUrl });
      return;
    }
  }
}

/** Accept both static extension URLs and Chrome `use_dynamic_url` GUID URLs for our own `inline-shell.html`. */
export function isOwnInlineShellSender(sender: Browser.runtime.MessageSender | undefined): boolean {
  if (!sender || sender.id !== browser.runtime.id || !sender.url) return false;
  if (fromOwnPage(sender, browser.runtime.id, browser.runtime.getURL('/'))) return true;
  try {
    const u = new URL(sender.url);
    return (u.protocol === 'chrome-extension:' || u.protocol === 'moz-extension:') && u.pathname === '/inline-shell.html';
  } catch {
    return false;
  }
}

/** Accept ports from extension-origin `inline-shell.html` iframes only. */
export function onInlinePortConnect(port: Browser.runtime.Port): boolean {
  if (port.name !== INLINE_PORT_BUTTON && port.name !== INLINE_PORT_LIST) return false;
  const own = isOwnInlineShellSender(port.sender);
  const tabId = port.sender?.tab?.id;
  if (!own || typeof tabId !== 'number') {
    try { port.disconnect(); } catch { /* ignore */ }
    return true;
  }

  const role = port.name === INLINE_PORT_BUTTON ? 'button' : 'list';
  const portKey = randomHex(32);
  const state = tabs.get(tabId);
  if (!state) {
    try { port.disconnect(); } catch { /* ignore */ }
    return true;
  }

  if (role === 'button') {
    state.buttonPort = port;
    state.buttonPortKey = portKey;
  } else {
    state.listPort = port;
    state.listPortKey = portKey;
  }

  try {
    port.postMessage({ type: 'init', role, portKey });
  } catch {
    return true;
  }

  void renderState(state);

  port.onMessage.addListener((raw: unknown) => {
    const m = raw as { portKey?: unknown; payload?: unknown } | null;
    if (!m || typeof m !== 'object' || typeof m.portKey !== 'string') return;
    const cur = tabs.get(tabId);
    if (!cur) return;
    const expected = role === 'button' ? cur.buttonPortKey : cur.listPortKey;
    if (m.portKey !== expected) return;
    const payload = m.payload as InnerCommand | null;
    if (!payload || typeof payload !== 'object' || typeof payload.cmd !== 'string') return;
    const roleSet = role === 'button' ? ALLOWED_BUTTON_COMMANDS : ALLOWED_LIST_COMMANDS;
    if (!roleSet.has(payload.cmd)) return;
    void handleInnerCommand(cur, payload);
  });

  port.onDisconnect.addListener(() => {
    const cur = tabs.get(tabId);
    if (!cur) return;
    if (role === 'button' && cur.buttonPort === port) cur.buttonPort = null;
    if (role === 'list' && cur.listPort === port) cur.listPort = null;
  });

  return true;
}

/** Handle messages from `inline-field.content.ts`. */
export async function onInlineFieldMessage(
  msg: InlineFieldMessage,
  sender: Browser.runtime.MessageSender,
): Promise<unknown> {
  if (sender.id !== browser.runtime.id) return undefined;
  const tabId = sender.tab?.id;
  const frameId = sender.frameId ?? 0;
  const tabUrl = sender.tab?.url ?? '';
  const frameUrl = sender.url ?? tabUrl;
  if (typeof tabId !== 'number' || !tabUrl || !clippable(tabUrl)) return undefined;

  switch (msg.type) {
    case 'inline:focus': {
      if (isInlineSuppressed(tabId)) return { ok: false, suppressed: true };
      if (!msg.isTopFrame && !isSubframeAllowed(frameUrl, tabUrl)) {
        return { ok: false, reason: 'disallowed_subframe' };
      }

      const seq = (tabFocusSeq.get(tabId) ?? 0) + 1;
      tabFocusSeq.set(tabId, seq);

      const [conn, prefs, unlocked] = await Promise.all([readConnection(), readPrefs(), isUnlocked()]);
      if (tabFocusSeq.get(tabId) !== seq) return { ok: false, stale: true };
      if (!conn?.logins || prefs.inlineMenu === 'off') return { ok: false, inlineOff: true };

      const prev = tabs.get(tabId);
      if (prev) clearTimers(prev);

      const insecureHttp = isInsecureHttp(tabUrl) || isInsecureHttp(frameUrl);
      let autoOpen = prefs.inlineMenu === 'focus' && !insecureHttp;
      if (autoOpen && msg.fieldKind === 'newPassword' && msg.hasValue) {
        autoOpen = false;
      }
      if (autoOpen && unlocked && msg.fieldKind === 'login') {
        const matches = await matchingLoginsForTab(tabUrl, frameUrl, msg.filterQuery ?? '');
        if (tabFocusSeq.get(tabId) !== seq) return { ok: false, stale: true };
        // D3: when unlocked with 0 matches, show quiet icon only (never auto-pop empty menu).
        if (matches.length === 0) autoOpen = false;
      }

      const sameFrame = prev?.frameId === frameId && originOf(prev.frameUrl) === originOf(frameUrl);
      const state: TabState = {
        tabId,
        frameId,
        tabUrl,
        frameUrl,
        fieldKind: msg.fieldKind,
        onlyPassword: msg.onlyPassword === true,
        candidateEmailOnly: msg.candidateEmailOnly === true,
        anchorRect: msg.rect,
        buttonRect: msg.buttonRect,
        viewport: msg.viewport,
        rtl: msg.rtl,
        theme: msg.theme,
        listOpen: autoOpen,
        showButton: Boolean(msg.buttonRect),
        listHeight: prev?.listHeight ?? DEFAULT_LIST_HEIGHT,
        lastListRect: null,
        guardUntilMs: Date.now() + INLINE_CLICK_GUARD_MS,
        filterQuery: msg.filterQuery ?? '',
        typedUsername: msg.typedUsername || (sameFrame ? prev.typedUsername : ''),
        generatedPassword: sameFrame ? prev.generatedPassword : '',
        generatedFilled: msg.generatedFilled === true || (sameFrame && prev.generatedFilled === true),
        buttonPort: prev?.buttonPort ?? null,
        buttonPortKey: prev?.buttonPortKey ?? '',
        listPort: prev?.listPort ?? null,
        listPortKey: prev?.listPortKey ?? '',
        pointerOver: false,
        pointerDown: false,
      };
      tabs.set(tabId, state);

      if (!msg.isTopFrame) {
        const nonce = randomHex(16);
        state.pendingNonce = { nonce, frameId, expiresAt: Date.now() + OFFSET_NONCE_TTL_MS };
        return { ok: true, nonce };
      }

      await renderState(state, { opening: autoOpen });
      return { ok: true };
    }

    case 'inline:subframeRect': {
      // Only top frame (frameId 0) may report the accumulated sub-frame coordinates.
      if (frameId !== 0) return { ok: false };
      const state = tabs.get(tabId);
      if (!state?.pendingNonce) return { ok: false };
      if (state.pendingNonce.nonce !== msg.nonce || Date.now() > state.pendingNonce.expiresAt) {
        state.pendingNonce = undefined;
        return { ok: false };
      }
      state.pendingNonce = undefined;
      state.anchorRect = msg.rect;
      state.buttonRect = msg.buttonRect;
      state.viewport = msg.viewport;
      state.rtl = msg.rtl;
      await renderState(state, { opening: state.listOpen });
      return { ok: true };
    }

    case 'inline:reposition': {
      const state = tabs.get(tabId);
      if (!state || state.frameId !== frameId) return undefined;
      if (!msg.isTopFrame) {
        const nonce = randomHex(16);
        state.pendingNonce = { nonce, frameId, expiresAt: Date.now() + OFFSET_NONCE_TTL_MS };
        return { ok: true, nonce };
      }
      state.anchorRect = msg.rect;
      state.buttonRect = msg.buttonRect;
      state.viewport = msg.viewport;
      state.rtl = msg.rtl;
      const placement = state.listOpen
        ? computeListRect(state.anchorRect, state.listHeight, state.viewport, state.rtl)
        : null;
      armGuardIfShifted(state, placement?.rect ?? null, false);
      sendHost(
        tabId,
        {
          type: 'inline:mount',
          buttonRect: state.buttonRect,
          listRect: placement?.rect ?? null,
          showButton: state.showButton && Boolean(state.buttonRect),
          showList: Boolean(state.listOpen && placement),
        },
        0,
      );
      return { ok: true };
    }

    case 'inline:filter': {
      const state = tabs.get(tabId);
      if (!state || state.frameId !== frameId) return undefined;
      state.filterQuery = msg.query;
      if (state.fieldKind === 'login') state.typedUsername = msg.query;
      if (state.listOpen) await renderState(state);
      return undefined;
    }

    case 'inline:typedUsername': {
      const state = tabs.get(tabId);
      if (state && state.frameId === frameId) state.typedUsername = msg.username;
      return undefined;
    }

    case 'inline:reopenOnClick': {
      const state = tabs.get(tabId);
      if (!state || state.frameId !== frameId || !state.showButton) {
        return { ok: false };
      }
      if (isInlineSuppressed(tabId)) return { ok: true };
      const [prefs, unlocked] = await Promise.all([readPrefs(), isUnlocked()]);
      if (tabs.get(tabId) !== state) return { ok: false };
      if (prefs.inlineMenu === 'off') return { ok: false, inlineOff: true };
      if (prefs.inlineMenu !== 'focus' || state.listOpen || isInsecureHttp(state.tabUrl)) {
        return { ok: true };
      }
      if (!unlocked) {
        if (state.candidateEmailOnly) return { ok: true };
        state.listOpen = true;
        await renderState(state, { opening: true });
        return { ok: true };
      }
      if (state.fieldKind === 'newPassword') {
        state.listOpen = true;
        await renderState(state, { opening: true });
        return { ok: true };
      }
      if (state.fieldKind === 'totp') {
        const matches = await matchingLoginsForTab(state.tabUrl, state.frameUrl);
        if (tabs.get(tabId) !== state) return { ok: false };
        if (buildTotpRows(matches, prefs.favicons).length > 0) {
          state.listOpen = true;
          await renderState(state, { opening: true });
        }
        return { ok: true };
      }
      state.filterQuery = '';
      const matches = await matchingLoginsForTab(state.tabUrl, state.frameUrl, state.filterQuery);
      if (tabs.get(tabId) !== state) return { ok: false };
      if (matches.length > 0) {
        state.listOpen = true;
        await renderState(state, { opening: true });
      }
      return { ok: true };
    }

    case 'inline:openFromInput': {
      const state = tabs.get(tabId);
      if (!state || state.frameId !== frameId) return undefined;
      const opening = !state.listOpen;
      state.listOpen = true;
      await renderState(state, { opening });
      try {
        state.listPort?.postMessage({
          type: 'key',
          key: msg.highlightLast ? 'ArrowUp' : 'ArrowDown',
          focus: true,
        });
      } catch {
        // ignore if list port not ready yet
      }
      return undefined;
    }

    case 'inline:listKey': {
      const state = tabs.get(tabId);
      if (!state || !state.listOpen) return undefined;
      if (msg.key === 'Escape') {
        state.listOpen = false;
        clearTimers(state);
        sendHost(tabId, { type: 'inline:hideList' }, 0);
        await renderState(state);
        return undefined;
      }
      try {
        state.listPort?.postMessage({ type: 'key', key: msg.key, focus: true });
      } catch {
        // ignore
      }
      return undefined;
    }

    case 'inline:closeList': {
      const state = tabs.get(tabId);
      if (!state) return undefined;
      state.listOpen = false;
      clearTimers(state);
      sendHost(tabId, { type: 'inline:hideList' }, 0);
      await renderState(state);
      if (msg.refocus) sendHost(tabId, { type: 'inline:refocusInput' }, state.frameId);
      return undefined;
    }

    case 'inline:blur': {
      const state = tabs.get(tabId);
      if (!state || state.frameId !== frameId) return undefined;
      if (state.blurTimer) clearTimeout(state.blurTimer);
      state.blurTimer = setTimeout(() => {
        const cur = tabs.get(tabId);
        if (!cur || cur !== state) return;
        cur.blurTimer = undefined;
        if (cur.pointerOver || cur.pointerDown) return;
        cur.listOpen = false;
        cur.showButton = false;
        cur.buttonPort = null;
        cur.listPort = null;
        clearTimers(cur);
        sendHost(tabId, { type: 'inline:teardown' }, 0);
      }, BLUR_GRACE_MS);
      return undefined;
    }

    case 'inline:teardownSelf': {
      const state = tabs.get(tabId);
      if (state) {
        clearInlineTab(tabId);
        sendHost(tabId, { type: 'inline:teardown' }, 0);
      }
      return undefined;
    }
  }
}

/** Refresh any active inline overlays when the vault locks or unlocks. */
export async function onInlineSessionChanged(): Promise<void> {
  const [unlocked, prefs] = await Promise.all([isUnlocked(), readPrefs()]);
  for (const state of [...tabs.values()]) {
    if (tabs.get(state.tabId) !== state) continue;
    if (unlocked) {
      // Refocus the active input and re-evaluate matches so locked card swaps immediately.
      sendHost(state.tabId, { type: 'inline:refocusInput' }, state.frameId);
      if (prefs.inlineMenu === 'focus' && !isInsecureHttp(state.tabUrl)) {
        state.listOpen = true;
        if (state.fieldKind === 'login') {
          state.filterQuery = '';
          const matches = await matchingLoginsForTab(state.tabUrl, state.frameUrl, state.filterQuery);
          if (tabs.get(state.tabId) !== state) continue;
          if (matches.length === 0) state.listOpen = false;
        }
      }
    }
    await renderState(state, { opening: unlocked && state.listOpen });
  }
}
