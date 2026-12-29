/**
 * The background: the PrivacyNotes right-click submenu (with the logins of
 * the page under Copy login), the address-bar keyword, the queue's retry
 * alarm, the clipboard clear, the keyboard commands (fill, save as note,
 * bookmark, new note, lock, generate), the idle lock, and the saves the popup
 * hands over. It reads a page when the person clips it from the menu or the
 * keyboard, by injecting the capture script into that one tab (the popup
 * reads the page in front when it opens on the Clip tab, `ClipView.tsx`), and
 * writes into a page only when the person fills a login (`src/fillRun.ts`).
 */
import { browser, type Browser } from 'wxt/browser';
import { clipboardPictures, clipNoteBody } from '@notes/clipper';
import { BIP39_WORDS, bip39WordlistLangForLocale, bytesToBase64, generateTotpCode, loadBip39Wordlist, parseTotpInput } from '@notes/shared';
import { generateFrom } from '@web/passwordGen';
import { vendorHost } from '@web/customBody';
import { customPresetBadgeKey } from '@web/customPresets';
import { isAppBoundLogin, type CopyEntry, type LoginCopyEntry } from '@notes/shared/extension';
import { capturePage, type CapturedPage } from '../src/capture';
import { buildClip, clippable, escapeMarkup, type Built, type ClipMode } from '../src/clipping';
import { ENROLL_ALARM, expireEnrollment } from '../src/biometric';
import { CLEAR_ALARM, clearIfStill, copySecret, offscreen, writeClipboard } from '../src/clipboard';
import { PENDING_KEY } from '../src/pending';
import { FLUSH_ALARM, flashBadge, flush } from '../src/queue';
import { promotePendingFollowUps, saveCard, saveCardEdit, saveClip, saveIdentity, saveIdentityEdit, saveLogin, saveLoginEdit, saveNote, saveSsh, saveSshEdit, saveTabs, type SaveResult } from '../src/save';
import { saveCustom, saveCustomEdit } from '../src/saveCustom';
import { fetchLinkedPage } from '../src/publicFetch';
import { readPrefs } from '../src/prefs';
import { isDomainExcluded } from '../src/notifyDecision';
import { startI18n, t } from '../src/i18n';
import { APP_URL } from '../src/config';
import { readConnection, redeem } from '../src/connection';
import { clearConnectDraft } from '../src/draft';
import { allEntries, applyLockTime, copyLoginShortcut, isUnlocked, proHint, KEEP_ALARM, lastPullAt, lockLogins, locksOn, pull, ROWS_KEY, PENDING_SAVE_KEY, SESSION_KEY, setFollowUpPromoter, shortcutUrl, unlock, watchUnlock } from '../src/logins';
import { readLastFill } from '../src/lastFill';
import { keyLogins, loginsOf, matchLogins, searchEntries } from '../src/match';
import { clearAutoFillTab, clearDestination, fillLoginShortcut, handlePopupFill, maybeAutofillOnPageLoad, onCardFillProbe, onFillProbe, onIdentityFillProbe, registerInlineFillHook, registerShortcutPopupOpener, runFill } from '../src/fillRun';
import { getSiteWarning, onTrustTabChanged } from '../src/lookalike';
import { permitsLoginTransport } from '../src/fill/choose';
import {
  clearInlineTab,
  configureInlineBg,
  onInlineFieldMessage,
  onInlinePortConnect,
  onInlineSessionChanged,
  refreshInlineTab,
  suppressInlineForTab,
  teardownAllInlineOverlays,
  teardownInlineTabForUrl,
} from '../src/inlineBg';
import { injectInlineIntoActiveTab, inlineScriptsWanted, syncInlineScripts } from '../src/inlineDoor';
import type { InlineFieldMessage, NotifyFieldMessage } from '../src/inlineTypes';
import {
  clearNotifyTab,
  configureNotifyBg,
  getAddLoginPrefillForTab,
  onNotifyMessage,
  onNotifyPortConnect,
  onNotifySessionChanged,
  onNotifyTabRemoved,
  onNotifyTabUpdated,
  startPasswordChange,
} from '../src/notifyBg';
import { clearFillApprovals, popupSiteWarning, type BackgroundMessage, type ConnectMessageResult } from '../src/messages';
import { ROUTE_KEY, type PopupRoute } from '../src/route';
import { readShortcuts, withKeys } from '../src/shortcuts';
import { clearSiteCounts, onMarkEnd, showLocked, showSiteCount } from '../src/badge';
import { activeTab } from '../src/tabs';
import { checkFrameChain } from '../src/passkeyFrameAllow';
import { injectPasskeyScriptsIntoOpenTabs, passkeyScriptsWanted, syncPasskeyScripts } from '../src/passkeyScripts';
import { passkeysReleased } from '../src/passkeyRelease';
import { closeStorageToPageScripts } from '../src/storageAccess';
import { installPasskeyDiag, recordPasskeyTrace } from '../src/passkeyDiag';
import { activePasskeyRequestCount, clearSiteHoldsForOrigin, dropTabRequests, dropTabRequestsForOriginChange, finishPasskeyPrompt, markWindowFallback, onPasskeyAbort, onPasskeyRequest, onPasskeySkip, onPasskeyUnload, onPromptGone, onUvpaQuery, PASSKEY_COUNT_KEY, PROMPT_PORT, readRequest, restorePopup, savePasskeyFor, type DoorDeps, type StoredRequest } from '../src/passkeyDoor';
import { conditionalSlotCount, dropConditionalForOriginChange, dropConditionalForTab, onPasskeyConditional, onPasskeyConditionalAbort, type ConditionalDeps } from '../src/passkeyConditional';
import { fromOwnPage, PASSKEY_EXCLUDES, PASSKEY_MATCHES, REQUEST_MAX_MS, type PasskeyAbortMessage, type PasskeyCheckFrameAllowMessage, type PasskeyConditionalAbortMessage, type PasskeyConditionalMessage, type PasskeyRequestMessage, type PasskeySkipMessage, type PasskeyUnloadMessage } from '../src/passkeyWire';

const MENU_ROOT = 'pn';
const COPY_MENU = 'login-copy';
const FILL_MENU = 'login-fill';
/** At most this many logins get a submenu of their own under Copy login. */
const COPY_MENU_MAX = 6;

type Context = 'page' | 'selection' | 'link' | 'editable';
const ALL_CONTEXTS: Context[] = ['page', 'selection', 'link', 'editable'];

/** Keep only item IDs so Copy resolves the current value for the live tab. */
let copyMenuLogins = new Map<string, string>();
/** The logins the Fill login rows were built from, by their menu id. */
let fillMenuLogins = new Map<string, LoginCopyEntry>();
/** The vault was locked when the menu was built: a click on Fill opens the window. */
let fillMenuLocked = false;

function menuItem(id: string, title: string, contexts: Context[], parentId: string = MENU_ROOT): void {
  browser.contextMenus.create({ id, parentId, title, contexts: contexts as never }, readMenuError);
}

/** A create that finds its id taken leaves the item as it is. That happens
 *  when two builds overlap, which the queue below cannot stop: an update or
 *  a reload starts a new background while the old one may still build. Read
 *  the error so Chrome does not list it as unchecked. */
function readMenuError(): void {
  void browser.runtime.lastError;
}

/**
 * The whole submenu, built again for the page in front: the static rows,
 * then under Copy login the logins of that page (one match: its values; two
 * to six: a row per login). Locked, one row says so and opens the popup.
 * The copy is local, so this costs no request.
 */
async function buildMenus(): Promise<void> {
  await startI18n();
  await browser.contextMenus.removeAll();
  // A row that has a shortcut names it, so the menu teaches the key. Read
  // on every build: the person may have changed it since (section 3.5).
  const keys = await readShortcuts();
  void browser.action.setTitle({ title: withKeys(t('notes:settings.groupBrand'), keys._execute_action) });
  browser.contextMenus.create({ id: MENU_ROOT, title: t('notes:settings.groupBrand'), contexts: ALL_CONTEXTS as never }, readMenuError);
  menuItem('page-note', withKeys(t('menu.savePageNote'), keys['save-note']), ['page']);
  menuItem('page-bookmark', withKeys(t('menu.savePageBookmark'), keys['save-bookmark']), ['page']);
  menuItem('page-markdown', t('menu.copyPageMarkdown'), ['page']);
  browser.contextMenus.create({ id: 'tabs-sep', parentId: MENU_ROOT, type: 'separator', contexts: ['page'] as never }, readMenuError);
  menuItem('page-save-tabs', withKeys(t('menu.saveOpenTabs'), keys['save-tabs']), ['page']);
  // With text selected the page comes first, then the selection.
  menuItem('selection-page-note', withKeys(t('menu.savePageNote'), keys['save-note']), ['selection']);
  menuItem('selection-note', t('menu.saveSelection'), ['selection']);
  menuItem('selection-new-note', withKeys(t('menu.newNoteFromSelection'), keys['new-note']), ['selection']);
  menuItem('link-bookmark', t('menu.saveLinkBookmark'), ['link']);
  menuItem('link-note', t('menu.saveLinkedPage'), ['link']);
  // The vault half: each opens the popup on its view, or copies at once.
  browser.contextMenus.create({ id: 'logins-sep', parentId: MENU_ROOT, type: 'separator', contexts: ALL_CONTEXTS as never }, readMenuError);
  // The login key fills, so the Fill row carries it.
  menuItem(FILL_MENU, withKeys(t('menu.fillLogin'), keys['copy-login']), ALL_CONTEXTS);
  menuItem(COPY_MENU, t('menu.copyLogin'), ALL_CONTEXTS);
  menuItem('login-add', withKeys(t('menu.addLogin'), keys['add-login']), ALL_CONTEXTS);
  browser.contextMenus.create({ id: 'generate-sep', parentId: MENU_ROOT, type: 'separator', contexts: ALL_CONTEXTS as never }, readMenuError);
  menuItem('login-generate', withKeys(t('auth:loginForm.generatePassword'), keys['generate-password']), ALL_CONTEXTS);
  // Tab-strip right-click menu (#998): registered separately so browsers
  // without the `'tab'` context (Chrome <150) skip it silently. Firefox gets
  // a full submenu; Chrome/Edge 150+ gets one flat item to avoid Chromium
  // bug 514442561 (2+ tab context items crash the browser).
  try {
    if (import.meta.env.FIREFOX) {
      browser.contextMenus.create({ id: 'tab-root', title: t('notes:settings.groupBrand'), contexts: ['tab'] as never }, readMenuError);
      browser.contextMenus.create({ id: 'tab-bookmark', parentId: 'tab-root', title: t('menu.saveTabBookmark'), contexts: ['tab'] as never }, readMenuError);
      browser.contextMenus.create({ id: 'tab-note', parentId: 'tab-root', title: t('menu.saveTabNote'), contexts: ['tab'] as never }, readMenuError);
      browser.contextMenus.create({ id: 'tab-sep', parentId: 'tab-root', type: 'separator', contexts: ['tab'] as never }, readMenuError);
      browser.contextMenus.create({ id: 'tab-save-all', parentId: 'tab-root', title: withKeys(t('menu.saveOpenTabs'), keys['save-tabs']), contexts: ['tab'] as never }, readMenuError);
      browser.contextMenus.create({ id: 'tab-save-selected', parentId: 'tab-root', title: t('menu.saveSelectedTabs'), contexts: ['tab'] as never }, readMenuError);
    } else {
      browser.contextMenus.create({ id: 'tab-save-all', title: withKeys(t('menu.saveTabsInBrand'), keys['save-tabs']), contexts: ['tab'] as never }, readMenuError);
    }
  } catch {
    // Older Chromium builds throw synchronously on unknown `'tab'` context.
  }

  copyMenuLogins = new Map();
  fillMenuLogins = new Map();
  fillMenuLocked = false;
  // The Fill row shows only where it can do something: locked (it opens the
  // window), or a login for this site.
  const hideFill = () => void browser.contextMenus.update(FILL_MENU, { visible: false }).catch(() => undefined);
  const connection = await readConnection();
  if (!connection?.logins) {
    hideFill();
    await showLocked(false);
    return clearSiteCounts();
  }
  const lockedMenus = async () => {
    await showLocked(true);
    await clearSiteCounts();
    fillMenuLocked = true;
    menuItem(`${FILL_MENU}:unlock`, t('vault.unlockToCopy'), ALL_CONTEXTS, FILL_MENU);
    return menuItem(`${COPY_MENU}:unlock`, t('vault.unlockToCopy'), ALL_CONTEXTS, COPY_MENU);
  };
  const unlocked = await watchUnlock();
  if (!unlocked) return lockedMenus();
  await showLocked(false);
  const tab = await activeTab();
  const found = tab?.url ? await allEntries('privateAutofill') : null;
  if (!(await unlocked())) return lockedMenus();
  const logins = found ? loginsOf(found.entries) : [];
  if (tab?.id != null) await showSiteCount(tab.id, tab.url ? matchLogins(logins, tab.url).length : 0);
  // Equivalent domains need the saved site's name in the popup.
  const all = tab?.url ? keyLogins(logins, tab.url, await readLastFill()) : [];
  const current = await activeTab();
  if (!(await unlocked())) return lockedMenus();
  if (!tab?.url || current?.url !== tab.url || current.id !== tab.id) return hideFill();
  const matches = all.slice(0, COPY_MENU_MAX);
  // Fill: one match is the row itself; two to six get a row each.
  const [only] = matches;
  if (!only) hideFill();
  else if (matches.length === 1) fillMenuLogins.set(FILL_MENU, only);
  else {
    for (const login of matches) {
      const id = `${FILL_MENU}:${login.item}`;
      fillMenuLogins.set(id, login);
      menuItem(id, login.username ? `${login.name} · ${login.username}` : login.name, ALL_CONTEXTS, FILL_MENU);
    }
  }
  const valueRows = (parent: string, login: LoginCopyEntry) => {
    copyMenuLogins.set(parent, login.item);
    if (login.username) menuItem(`${parent}:username`, t('auth:loginForm.copyUsername'), ALL_CONTEXTS, parent);
    if (login.password) menuItem(`${parent}:password`, t('auth:loginForm.copyPassword'), ALL_CONTEXTS, parent);
    if (login.totp && parseTotpInput(login.totp)) menuItem(`${parent}:code`, t('logins.copyCode'), ALL_CONTEXTS, parent);
  };
  if (matches.length === 1) return valueRows(COPY_MENU, matches[0]!);
  for (const login of matches) {
    const id = `${COPY_MENU}:${login.item}`;
    menuItem(id, login.username ? `${login.name} · ${login.username}` : login.name, ALL_CONTEXTS, COPY_MENU);
    valueRows(id, login);
  }
}

/** One build at a time: a tab switch during a build waits for it. */
let menuTask: Promise<void> = Promise.resolve();
function refreshMenus(): void {
  menuTask = menuTask.then(buildMenus).catch((err: unknown) => {
    console.warn('[privacynotes] menu build failed:', err instanceof Error ? err.message : 'unknown');
  });
}

/** A cold worker has only the menu ID. A single-login row uses the site's top match. */
async function resolveMenuLogin(itemId: string | null, tab?: Browser.tabs.Tab): Promise<LoginCopyEntry | null> {
  if (!tab?.url || tab.id == null || !(await isUnlocked())) return null;
  const found = await allEntries('privateAutofill');
  if (!found) return null;
  const logins = loginsOf(found.entries);
  if (await getSiteWarning(tab.id, tab.url, logins)) return null;
  const matches = keyLogins(logins, tab.url, await readLastFill());
  const login = itemId ? matches.find(l => l.item === itemId) : matches[0];
  return login && permitsLoginTransport(login, tab.url) ? login : null;
}

/** A click on a Copy login row: the value, cleared after 30 seconds. */
async function copyFromMenu(menuId: string, tab?: Browser.tabs.Tab): Promise<boolean> {
  if (!menuId.startsWith(`${COPY_MENU}:`)) return false;
  if (menuId === `${COPY_MENU}:unlock`) {
    openTabPopup('search', tab);
    return true;
  }
  const at = menuId.lastIndexOf(':');
  const parent = menuId.slice(0, at);
  const field = menuId.slice(at + 1);
  const itemId = copyMenuLogins.get(parent) ?? (parent.startsWith(`${COPY_MENU}:`) ? parent.slice(COPY_MENU.length + 1) : null);
  const unlocked = await watchUnlock();
  const login = unlocked && await resolveMenuLogin(itemId, tab);
  const current = login ? await activeTab() : null;
  if (!login || !tab?.url || current?.url !== tab.url || current.id !== tab.id || !(await unlocked())) {
    await flashBadge('problem');
    return true;
  }
  const value = field === 'username' ? login.username
    : field === 'password' ? login.password
    : field === 'code' ? (() => { const totp = parseTotpInput(login.totp); return totp ? generateTotpCode(totp, Date.now()) : ''; })()
    : '';
  if (!value || !(await copySecret(value))) await flashBadge('problem');
  return true;
}

/** A click on a Fill login row: the login goes into the page of that tab.
 *  The badge says how it went: the tick, or the mark for a problem. */
async function fillFromMenu(menuId: string, tab?: Browser.tabs.Tab): Promise<void> {
  // Before any await: the click is what lets the window open.
  if (menuId === `${FILL_MENU}:unlock` || fillMenuLocked) return openTabPopup('search', tab);
  let login = fillMenuLogins.get(menuId) ?? null;
  if (!login) {
    if (!(await isUnlocked())) return openTabPopup('search', tab);
    const itemId = menuId.startsWith(`${FILL_MENU}:`) ? menuId.slice(FILL_MENU.length + 1) : null;
    login = await resolveMenuLogin(itemId, tab);
  }
  if (!login || tab?.id == null) return flashBadge('problem');
  const outcome = await runFill(login.item, tab.id);
  if (outcome !== 'filled' && outcome !== 'waiting' && outcome !== 'usernameOnly') await flashBadge('problem');
}

/** Call before the first await so the browser still recognizes the menu click. */
function openPopupOn(route: Omit<PopupRoute, 'at'>, incognito?: boolean): void {
  void browser.storage.session.set({ [ROUTE_KEY]: { ...route, at: Date.now() } satisfies PopupRoute });
  // Snapshot before focus can move, without awaiting and losing the click.
  const mode = incognito === undefined
    ? (route.tabId == null ? browser.windows.getLastFocused() : browser.tabs.get(route.tabId))
      .then((source) => source.incognito).catch(() => undefined)
    : Promise.resolve(incognito);
  const fallback = () => mode.then((value) => {
    if (value !== undefined) return openPopupWindow('', value);
  }).catch(() => undefined);
  try {
    const opened = browser.action.openPopup?.();
    if (opened) void opened.catch(() => void fallback());
    else void fallback();
  } catch {
    void fallback();
  }
}

function openTabPopup(view: PopupRoute['view'], tab?: Browser.tabs.Tab, query?: string): void {
  openPopupOn({ view, url: tab?.url ?? '', tabId: tab?.id, query }, tab?.incognito);
}

/** Standalone fallback for browsers that refuse the toolbar popup. */
async function openPopupWindow(extra: string, incognito: boolean, size?: { width?: number; height?: number }): Promise<void> {
  const width = size?.width ?? 480;
  const height = size?.height ?? 640;
  const url = browser.runtime.getURL(`/popup.html?window=1${extra}` as '/');
  const win = await browser.windows.getLastFocused().catch(() => null);
  const canPlace = win?.left != null && win.top != null && win.width != null && win.height != null
    && win.width >= width + 32 && win.height >= height + 96;
  const left = canPlace ? Math.round(win.left! + win.width! - width - 16) : undefined;
  const top = canPlace ? Math.round(win.top! + 72) : undefined;
  const bounds = left != null && top != null && left >= 0 && top >= 0 ? { left, top } : {};
  const popup = { url, type: 'popup' as const, width, height, incognito };
  try {
    await browser.windows.create({ ...popup, ...bounds, focused: true });
  } catch {
    try {
      // Multi-monitor, Wayland, or small screens can reject explicit bounds.
      await browser.windows.create({ ...popup, focused: true });
    } catch {
      await browser.windows.create(popup);
    }
  }
}

/** Prompts whose popup has already connected its port, prompts that have
 *  fallen back from the toolbar popup to a standalone window (id -> timestamp,
 *  kept until the window disconnects so even a toolbar popup arriving after
 *  the window connected is still recognized as superseded), and any watchdog
 *  waiting for one to mount before falling back to a popup window or browser. */
const connectedPrompts = new Set<string>();
const windowFallbackPrompts = new Map<string, number>();
const promptWaiters = new Map<string, () => void>();
const PROMPT_OPEN_WAIT_MS = 1_200;
const WINDOW_OPEN_WAIT_MS = 4_000;

function pruneWindowFallbackPrompts(now = Date.now()): void {
  for (const [id, at] of windowFallbackPrompts) {
    if (now - at >= REQUEST_MAX_MS) windowFallbackPrompts.delete(id);
  }
}

function waitForPromptPort(id: string, ms: number): Promise<boolean> {
  if (connectedPrompts.has(id)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (connected: boolean) => {
      clearTimeout(timer);
      if (promptWaiters.get(id) === onConnect) promptWaiters.delete(id);
      resolve(connected);
    };
    const onConnect = () => done(true);
    const timer = setTimeout(() => done(false), ms);
    promptWaiters.set(id, onConnect);
  });
}

/** A passkey prompt: the toolbar popup of the asking tab opens on the
 *  request, by its id in the address (never the one-slot route, review 7),
 *  or the same page in a small window. A watchdog checks that the popup
 *  actually mounted and connected its port, so a browser that swallows
 *  `action.openPopup` never leaves the site hung for 3 minutes. */
function openPasskeyPrompt(req: StoredRequest, tab: Browser.tabs.Tab): void {
  void (async () => {
    let mounted = false;
    // Firefox rejects `action.openPopup()` without an extension-origin user
    // gesture, so open the standalone popup window directly (no 1.2 s stall or
    // toolbar popup mutation race).
    if (!import.meta.env.FIREFOX) {
      try {
        await browser.action.setPopup({ tabId: req.tabId, popup: `popup.html?passkey=${req.id}` });
        await browser.action.openPopup({ windowId: tab.windowId });
        mounted = await waitForPromptPort(req.id, PROMPT_OPEN_WAIT_MS);
      } catch {
        mounted = false;
      }
      if (mounted || connectedPrompts.has(req.id)) return;
    }
    // Mark fallback before opening the standalone window so a late toolbar
    // popup closing when focus shifts never cancels the fallback or triggers
    // a 60s site cooldown.
    pruneWindowFallbackPrompts();
    windowFallbackPrompts.set(req.id, Date.now());
    if (!(await markWindowFallback(req.id))) {
      windowFallbackPrompts.delete(req.id);
      return;
    }
    if (connectedPrompts.has(req.id)) {
      windowFallbackPrompts.delete(req.id);
      return;
    }
    if (!import.meta.env.FIREFOX) { await restorePopup(req.tabId); void recordPasskeyTrace(req.kind, req.topOrigin ?? req.origin, 'prompt', 'prompt_window_fallback'); }
    try {
      await openPopupWindow(`&passkey=${req.id}`, tab.incognito, { width: 440, height: 460 });
      mounted = await waitForPromptPort(req.id, WINDOW_OPEN_WAIT_MS);
    } catch {
      mounted = false;
    }
    if (!mounted) {
      windowFallbackPrompts.delete(req.id);
      if (await readRequest(req.id)) await onPromptGone(req.id, false);
    }
  })();
}

/** High-signal background pulls: pull when returning from another OS app
 *  (e.g. PrivacyNotes desktop, 5 min cap) or immediately after leaving a
 *  PrivacyNotes web app tab (10s cap). Normal window or tab switching within
 *  the browser makes zero background requests. */
const FOCUS_PULL_MIN_MS = 5 * 60_000;
const APP_LEAVE_PULL_MIN_MS = 10_000;
const PREV_FOCUS_WINDOW_KEY = 'pn.prevFocusWindowId';
const WAS_ON_APP_TAB_KEY = 'pn.wasOnAppTab';
let lastBgPullAttempt = 0;
let wasOnAppTab = false;
let prevWindowId: number = browser.windows.WINDOW_ID_NONE;
let prevWindowHydrated = false;
const focusStateReady = browser.storage.session?.get([PREV_FOCUS_WINDOW_KEY, WAS_ON_APP_TAB_KEY]).then((got) => {
  if (!prevWindowHydrated && typeof got?.[PREV_FOCUS_WINDOW_KEY] === 'number') {
    prevWindowId = got[PREV_FOCUS_WINDOW_KEY] as number;
  }
  if (!wasOnAppTab && got?.[WAS_ON_APP_TAB_KEY] === true) {
    wasOnAppTab = true;
  }
  prevWindowHydrated = true;
}).catch(() => { prevWindowHydrated = true; }) ?? Promise.resolve();

function rememberAppTabState(url: string): void {
  const onApp = isAppTabUrl(url);
  if (onApp === wasOnAppTab) return;
  wasOnAppTab = onApp;
  void browser.storage.session?.set({ [WAS_ON_APP_TAB_KEY]: onApp }).catch(() => undefined);
}

function isAppTabUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith(APP_URL)) return true;
  return import.meta.env.DEV === true && (url.startsWith('http://localhost:5173') || url.startsWith('http://localhost:5174'));
}

function pullIfStale(minGapMs: number): void {
  const now = Date.now();
  if (now - lastBgPullAttempt < minGapMs) return;
  void (async () => {
    if (!(await isUnlocked())) return;
    const synced = await lastPullAt();
    if (synced && Date.now() - synced < minGapMs) return;
    lastBgPullAttempt = Date.now();
    await pull().catch(() => undefined);
  })();
}

/** A bounded delta pull when an unlocked sign-in finds no cached passkey yet
 *  (e.g. one saved in another browser or device), throttled so rapid retries
 *  never hammer the server and capped so browser fallback keeps user activation. */
const PASSKEY_REFRESH_MIN_MS = 10_000;
const PASSKEY_REFRESH_WAIT_MS = 1_200;
let lastPasskeyRefresh = 0;

async function refreshPasskeys(): Promise<void> {
  const now = Date.now();
  if (now - lastPasskeyRefresh < PASSKEY_REFRESH_MIN_MS) return;
  const synced = await lastPullAt();
  if (synced && now - synced < PASSKEY_REFRESH_MIN_MS) return;
  lastPasskeyRefresh = now;
  await Promise.race([
    pull().catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, PASSKEY_REFRESH_WAIT_MS)),
  ]);
}

const doorDeps: DoorDeps = {
  chrome: !import.meta.env.FIREFOX,
  logins: async () => (await readConnection())?.logins === true,
  offer: async () => (await readPrefs()).offerPasskeys,
  excluded: async (origin, topOrigin) => {
    const { excludedDomains } = await readPrefs();
    return isDomainExcluded(origin, excludedDomains) || (Boolean(topOrigin) && isDomainExcluded(topOrigin!, excludedDomains));
  },
  checkFrameAllow: (tabId, origin, kind, frameId, parentFrameId, topOrigin, intermediate) =>
    checkFrameChain(frameId, parentFrameId, origin, topOrigin, async (parent, childFrameId, frameOrigin) => {
      const message = { type: 'passkey-check-frame-allow', frameOrigin, childFrameId, kind } satisfies PasskeyCheckFrameAllowMessage;
      return browser.tabs.sendMessage(tabId, message, { frameId: parent }).catch(() => undefined);
    }, intermediate),
  inFront: async (tab, msg) => {
    if (tab.active !== true) return false;
    if ((await browser.windows.get(tab.windowId).catch(() => null))?.focused === true) return true;
    if (msg?.visible !== true || msg.focused !== true) return false;
    const wins = await browser.windows.getAll().catch(() => []);
    return wins.length > 0 && wins.every((w) => !w.focused);
  },
  passkeys: async () => {
    if (!(await isUnlocked())) return null;
    const found = await allEntries('privateAutofill');
    return found ? loginsOf(found.entries).flatMap((l) => (isAppBoundLogin(l.urls) ? [] : l.passkeys ?? [])) : null;
  },
  refresh: refreshPasskeys,
  count: async () => Number((await browser.storage.local.get(PASSKEY_COUNT_KEY))[PASSKEY_COUNT_KEY]) || 0,
  openPrompt: openPasskeyPrompt,
  now: () => Date.now(),
};

const conditionalDeps: ConditionalDeps = {
  chrome: doorDeps.chrome,
  logins: doorDeps.logins,
  offer: doorDeps.offer,
  excluded: doorDeps.excluded,
  checkFrameAllow: doorDeps.checkFrameAllow,
  passkeys: doorDeps.passkeys,
  now: doorDeps.now,
  onConditionalChange: (tabId) => void refreshInlineTab(tabId),
};

/** The clip engine needs a DOM: Firefox's background has one, Chrome's
 *  worker borrows the offscreen document. */
function build(page: CapturedPage, mode: ClipMode, anyway: boolean): Promise<Built> {
  if (typeof DOMParser === 'function') return Promise.resolve(buildClip(page, mode, anyway));
  return offscreen<Built>({ target: 'offscreen', type: 'clip', page, mode, anyway });
}

async function capture(tabId: number): Promise<CapturedPage | null> {
  try {
    const [res] = await browser.scripting.executeScript({ target: { tabId }, func: capturePage });
    return (res?.result as CapturedPage | undefined) ?? null;
  } catch {
    return null;
  }
}

/** A page the person never opened (a link): fetched without cookies, only
 *  from the public web, within 20 seconds and 5 MB (`fetchLinkedPage`). */
async function fetchPage(url: string): Promise<CapturedPage | null> {
  const page = await fetchLinkedPage(url);
  return page ? { ...page, title: '', selectionHtml: '' } : null;
}

function report(result: SaveResult): void {
  void flashBadge(result.state === 'sent' || result.state === 'queued' ? 'saved' : 'problem');
}

/** A right-click save: no popup, so a short page is saved anyway and a long
 *  one as a bookmark, and the icon says how it went. */
async function savePage(page: CapturedPage | null, mode: ClipMode, incognito: boolean): Promise<void> {
  if (!page || !clippable(page.url)) return void flashBadge('problem');
  const built = await build(page, mode, true);
  const { pictures } = await readPrefs();
  if (built.kind === 'clip') report(await saveClip({ mode, url: page.url, title: page.title || built.clip.title, clip: built.clip, pictures }, incognito));
  else report(await saveClip({ mode: 'bookmark', url: page.url, title: page.title }, incognito));
}

/** The Generate key: a new value from the generator's remembered settings,
 *  copied and cleared after 30 seconds like any secret. A passphrase is Pro,
 *  so a free account gets a password. The icon says how it went. */
async function generateAndCopy(): Promise<void> {
  const [{ pwGen }, pro] = await Promise.all([readPrefs(), proHint()]);
  const effective = pwGen.mode === 'passphrase' && !pro ? { ...pwGen, mode: 'password' as const } : pwGen;
  let words: readonly string[] = BIP39_WORDS;
  if (effective.mode === 'passphrase') {
    const lang = effective.passphraseLanguage === 'auto'
      ? (bip39WordlistLangForLocale(browser.i18n?.getUILanguage?.()) ?? 'en')
      : effective.passphraseLanguage;
    words = await loadBip39Wordlist(lang);
  }
  const value = generateFrom(effective, words);
  await flashBadge((await copySecret(value)) ? 'saved' : 'problem');
}

/** The Bookmark key, and the menu row: the page in front as a bookmark; the icon
 *  says it is done. */
async function bookmarkTab(tab: Browser.tabs.Tab | undefined): Promise<void> {
  if (!clippable(tab?.url)) return void flashBadge('problem');
  const result = await saveClip({ mode: 'bookmark', url: tab!.url!, title: tab?.title ?? '' }, tab?.incognito);
  if (result.state === 'sent' || result.state === 'queued') await flashBadge('saved');
  else report(result);
}

async function copyMarkdown(page: CapturedPage | null): Promise<void> {
  if (!page || !clippable(page.url)) return void flashBadge('problem');
  const built = await build(page, 'note', true);
  if (built.kind !== 'clip') return void flashBadge('problem');
  const { clip } = built;
  const markdown = clipboardPictures(clip);
  const body = clipNoteBody({ ...clip, markdown }, page.url, {
    sourceLabel: t('shell:clipper.sourceLabel'),
    formatDate: (d) => d.toLocaleDateString(),
  });
  if (await writeClipboard(body)) await flashBadge('saved');
  else await flashBadge('problem');
}

/** New note from selection: the selected text as a quote, the page under it. */
function quoteOf(text: string, url: string): string {
  const quote = text.trim().split(/\r?\n/).map((line) => (line.trim() ? `> ${line}` : '>')).join('\n');
  return /^https?:\/\//i.test(url) ? `${quote}\n\n${url}\n` : `${quote}\n`;
}

async function onMenu(info: Browser.contextMenus.OnClickData, tab?: Browser.tabs.Tab): Promise<void> {
  const id = String(info.menuItemId);
  if (id === 'login-add') return openTabPopup('addLogin', tab);
  if (id === 'login-generate') return openTabPopup('generator', tab);
  if (id === 'selection-new-note') return openTabPopup('note', tab, quoteOf(info.selectionText ?? '', tab?.url ?? ''));
  if (id === 'tab-save-all' || id === 'page-save-tabs') return openTabPopup('saveTabs', tab);
  if (id === 'tab-save-selected') return openTabPopup('saveTabs', tab, 'selected');
  if (id === FILL_MENU || id.startsWith(`${FILL_MENU}:`)) return fillFromMenu(id, tab);
  if (id === COPY_MENU) return copyLoginShortcut((url) => openPopupOn({ view: 'search', url, tabId: tab?.id }, tab?.incognito));
  if (await copyFromMenu(id, tab)) return;
  await startI18n();
  const tabId = tab?.id;
  switch (id) {
    case 'page-note':
    case 'selection-page-note':
    case 'tab-note':
      return tabId === undefined ? undefined : savePage(await capture(tabId), 'note', !!tab?.incognito);
    case 'selection-note':
      return tabId === undefined ? undefined : savePage(await capture(tabId), 'selection', !!tab?.incognito);
    case 'page-bookmark':
    case 'tab-bookmark':
      return bookmarkTab(tab);
    case 'page-markdown':
      return tabId === undefined ? undefined : copyMarkdown(await capture(tabId));
    case 'link-bookmark':
      if (!clippable(info.linkUrl)) return void flashBadge('problem');
      return report(await saveClip({ mode: 'bookmark', url: info.linkUrl!, title: info.selectionText ?? '' }, tab?.incognito));
    case 'link-note':
      if (!clippable(info.linkUrl)) return void flashBadge('problem');
      return savePage(await fetchPage(info.linkUrl!), 'note', !!tab?.incognito);
  }
}

// ── The address bar: "pn <words>" ────────────────────────────────────

const UNLOCK_SUGGESTION = 'pn:unlock';

function secondLine(e: CopyEntry): string {
  switch (e.kind) {
    case 'login':
      return e.username || e.urls[0] || '';
    case 'card':
      return [e.network, e.number ? `•••• ${e.number.replace(/\D/g, '').slice(-4)}` : ''].filter(Boolean).join(' ');
    case 'ssh':
      return [e.host, e.keyType].filter(Boolean).join(' · ');
    case 'identity':
      return [e.email || e.company || e.username, e.phone].filter(Boolean).join(' · ');
    case 'custom':
      return [t(customPresetBadgeKey(e.preset)), e.website ? vendorHost(e.website) : ''].filter(Boolean).join(' · ');
    case 'bookmark':
      return e.url.replace(/^https?:\/\/(www\.)?/, '');
  }
}

/** What Enter opens: a bookmark's site, or the item in the app. */
function destination(e: CopyEntry): string {
  return e.kind === 'bookmark' ? e.url : shortcutUrl(e.item);
}

async function omniboxSuggestions(text: string): Promise<Browser.omnibox.SuggestResult[]> {
  await startI18n();
  if (!(await isUnlocked())) return [{ content: UNLOCK_SUGGESTION, description: escapeMarkup(t('vault.omniboxUnlock')) }];
  const found = await allEntries();
  if (!found) return [{ content: UNLOCK_SUGGESTION, description: escapeMarkup(t('vault.omniboxUnlock')) }];
  const tab = await activeTab();
  const seen = new Set<string>();
  const out: Browser.omnibox.SuggestResult[] = [];
  for (const e of searchEntries(found.entries.filter((x) => x.kind !== 'custom'), text, 12, tab?.url ?? '')) {
    const content = destination(e);
    if (seen.has(content)) continue;
    seen.add(content);
    out.push({ content, description: escapeMarkup([e.name, secondLine(e)].filter(Boolean).join(' · ')) });
    if (out.length === 6) break;
  }
  return out;
}

async function omniboxEntered(text: string, disposition: string): Promise<void> {
  if (/^https?:\/\//i.test(text) && text !== UNLOCK_SUGGESTION) {
    if (disposition === 'currentTab') await browser.tabs.update({ url: text });
    else await browser.tabs.create({ url: text, active: disposition === 'newForegroundTab' });
    return;
  }
  // Words with no pick, or the vault locked: the popup, on the search.
  openPopupOn({ view: 'search', url: '', query: text === UNLOCK_SUGGESTION ? '' : text });
}

async function onMessage(msg: BackgroundMessage): Promise<unknown> {
  switch (msg.type) {
    case 'connect': {
      // Run redeem + initial unlock in the background so closing the popup
      // mid-connect never leaves the connection locked or without proHint.
      const result = await redeem(msg.code, msg.secret);
      if (!result.ok) return result satisfies ConnectMessageResult;
      await clearConnectDraft();
      if (result.proof) await unlock({ proof: result.proof }).catch(() => undefined);
      return {
        ok: true,
        connection: result.connection,
        proof: result.proof ? bytesToBase64(result.proof) : null,
      } satisfies ConnectMessageResult;
    }
    case 'save':
      return saveClip(msg.request, msg.incognito);
    case 'saveTabs':
      return saveTabs(msg.request, msg.incognito);
    case 'saveLogin':
      return saveLogin(msg.request);
    case 'saveLoginEdit':
      return saveLoginEdit({ ...msg.request, mustSend: false });
    case 'startPasswordChange':
      return startPasswordChange(msg.item, msg.site);
    case 'saveCard':
      return saveCard(msg.request);
    case 'saveCardEdit':
      return saveCardEdit(msg.request);
    case 'saveSsh':
      return saveSsh(msg.request);
    case 'saveSshEdit':
      return saveSshEdit(msg.request);
    case 'saveIdentity':
      return saveIdentity(msg.request);
    case 'saveIdentityEdit':
      return saveIdentityEdit(msg.request);
    case 'saveCustom':
      return saveCustom(msg.request);
    case 'saveCustomEdit':
      return saveCustomEdit(msg.request);
    case 'savePasskey':
      return passkeysReleased() ? savePasskeyFor(msg.id, { kind: 'credential', credential: msg.credential }, () => saveLoginEdit({ ...msg.request, mustSend: true }), { state: 'failed' as const }) : null;
    case 'finishPasskey': return passkeysReleased() ? finishPasskeyPrompt(msg.id, msg.dismissed, msg.approved === true, msg.refocus === true, msg.result) : false;
    case 'passkeyTrace': if (passkeysReleased()) void recordPasskeyTrace(msg.kind, msg.origin, msg.outcome, msg.reason); return true;
    case 'clearPasskeyHolds': if (passkeysReleased()) await clearSiteHoldsForOrigin(msg.origin); return true;
    case 'saveNote':
      return saveNote(msg.request);
    case 'flush':
      return flush();
    case 'promotePendingFollowUps':
      return promotePendingFollowUps().then(() => true);
    case 'fill':
      return handlePopupFill(msg);
    case 'siteWarning':
    case 'trustSite':
      return popupSiteWarning(msg);
    case 'cancelFill':
      return clearFillApprovals(msg.tabId, msg.challenge);
    case 'copy':
      return msg.clearAfter ? copySecret(msg.text) : true;
    case 'getAddLoginPrefill':
      return getAddLoginPrefillForTab(msg.tabId);
  }
}

export default defineBackground(() => {
  // Before anything else: the stored connection and keys are for the
  // extension's own pages and this worker, not for its scripts in pages.
  closeStorageToPageScripts();
  installPasskeyDiag(async () => ({ activeRequests: await activePasskeyRequestCount(), conditionalSlots: await conditionalSlotCount() }));
  // Wire inline autofill menu controller & fill suppression hook (decision E18).
  configureInlineBg({ openPopupOn });
  configureNotifyBg({ openPopupOn });
  registerInlineFillHook((tabId) => suppressInlineForTab(tabId));
  registerShortcutPopupOpener((url) => openPopupOn({ view: 'search', url }));
  let inlineWasWanted: boolean | null = null;
  // A setting can change while the browser is registering the previous scripts.
  let scriptRevision = 0;
  const syncScripts = (injectOpenTabs = false, forcePasskeyReregister = false) => {
    const revision = ++scriptRevision;
    const current = () => revision === scriptRevision;
    void Promise.all([readConnection(), readPrefs()])
      .then(async ([connection, prefs]) => {
        if (!current()) return;
        const wantPasskeys = passkeyScriptsWanted(passkeysReleased(), connection, prefs);
        const repaired = await syncPasskeyScripts(wantPasskeys, PASSKEY_MATCHES, PASSKEY_EXCLUDES, forcePasskeyReregister, prefs.excludedDomains);
        if (!current()) return;
        if (wantPasskeys && (repaired || injectOpenTabs)) {
          await injectPasskeyScriptsIntoOpenTabs(prefs.excludedDomains, current);
          if (!current()) return;
        }
        const wantInline = inlineScriptsWanted(connection, prefs);
        await syncInlineScripts(wantInline);
        if (!current()) return;
        if (!wantInline || prefs.inlineMenu === 'off') await teardownAllInlineOverlays();
        if (wantInline && (inlineWasWanted === false || injectOpenTabs)) await injectInlineIntoActiveTab(true);
        inlineWasWanted = wantInline;
      })
      .catch(() => undefined);
  };
  setFollowUpPromoter(() => void promotePendingFollowUps());
  syncScripts();
  // Firefox MV3 treats broad host_permissions as optional until the user
  // grants them: re-sync and inject into already-open tabs as soon as granted.
  browser.permissions?.onAdded?.addListener(() => {
    syncScripts(true);
    refreshMenus();
  });
  // The chosen lock time drives the idle detection (the browser's default
  // is one minute); a change of the choice applies at once.
  void applyLockTime();
  browser.storage.onChanged.addListener((changes, area) => {
    if ((area === 'local' && 'connection' in changes) || (area === 'session' && SESSION_KEY in changes)) clearFillApprovals();
    if (area === 'local' && 'prefs' in changes) void applyLockTime();
    if (area === 'local' && ('prefs' in changes || 'connection' in changes)) {
      const prev = (changes.prefs?.oldValue as Record<string, unknown> | undefined) ?? {};
      const next = (changes.prefs?.newValue as Record<string, unknown> | undefined) ?? {};
      const scriptPrefChanged = 'connection' in changes ||
        ['offerPasskeys', 'inlineMenu', 'askToSaveLogins', 'askToUpdatePasswords'].some((key) => prev[key] !== next[key]);
      const prevEx = Array.isArray(prev.excludedDomains) ? prev.excludedDomains.join(',') : '';
      const nextEx = Array.isArray(next.excludedDomains) ? next.excludedDomains.join(',') : '';
      if (scriptPrefChanged || prevEx !== nextEx) syncScripts(true);
      if ('connection' in changes && !changes.connection?.newValue) {
        void onNotifySessionChanged(true);
      } else if (prevEx !== nextEx || JSON.stringify(prev.excludedSpaceIds) !== JSON.stringify(next.excludedSpaceIds)) {
        refreshMenus();
        void onInlineSessionChanged();
        void onNotifySessionChanged();
      }
    }
    const pendingRemoved = changes[PENDING_SAVE_KEY]?.oldValue && !changes[PENDING_SAVE_KEY]?.newValue;
    if (area === 'session' && (SESSION_KEY in changes || pendingRemoved)) {
      // Run post-unlock delta pull in the background so closing a toolbar popup
      // or Firefox's 700 ms auto-closing biometric window never aborts the sync.
      if (!changes[SESSION_KEY]?.oldValue && changes[SESSION_KEY]?.newValue) {
        void pull().catch(() => undefined);
      }
      void onInlineSessionChanged();
      void onNotifySessionChanged();
    }
    // The vault opened, closed, pulled, edited or disconnected: the Copy login rows follow.
    if ((area === 'session' && SESSION_KEY in changes) || (area === 'local' && (ROWS_KEY in changes || PENDING_KEY in changes || 'connection' in changes))) refreshMenus();
  });
  browser.runtime.onInstalled.addListener(() => {
    syncScripts(true, true);
    refreshMenus();
  });
  onMarkEnd(refreshMenus);
  browser.runtime.onStartup.addListener(() => {
    syncScripts(true);
    refreshMenus();
    void flush();
  });
  // The page in front changed: its logins go under Copy login. Only pull if
  // the person just left a PrivacyNotes web app tab (where they may have edited
  // a login or folder); normal browsing makes zero background requests.
  browser.tabs.onActivated.addListener(() => {
    onTrustTabChanged();
    clearDestination();
    refreshMenus();
    void focusStateReady.then(async () => {
      const leftApp = wasOnAppTab;
      const tab = await activeTab();
      const nextUrl = tab?.url ?? '';
      rememberAppTabState(nextUrl);
      if (leftApp && !isAppTabUrl(nextUrl)) pullIfStale(APP_LEAVE_PULL_MIN_MS);
    });
  });
  browser.tabs.onUpdated.addListener((id, change, tab) => {
    if (change.url !== undefined || change.status === 'loading') {
      onTrustTabChanged(id, change.url ?? tab.url);
      clearDestination(id);
    }
    if (change.url && tab.active) {
      rememberAppTabState(change.url);
      refreshMenus();
    }
    if (change.status === 'loading') clearAutoFillTab(id);
    if (change.url) {
      teardownInlineTabForUrl(id, change.url);
      if (change.status === 'loading') clearNotifyTab(id);
    }
    if (change.status === 'complete' && tab.active && tab.url) {
      void maybeAutofillOnPageLoad(id, tab.url);
    }
    void onNotifyTabUpdated(id, change, tab.url);
    // A page that navigated to another origin takes its passkey request with it.
    if (change.url && passkeysReleased()) { void dropConditionalForOriginChange(id, change.url); void dropTabRequestsForOriginChange(id, change.url); }
  });
  browser.tabs.onRemoved.addListener((id) => {
    clearFillApprovals(id);
    clearAutoFillTab(id);
    clearInlineTab(id);
    void onNotifyTabRemoved(id);
    if (passkeysReleased()) { void dropTabRequests(id); void dropConditionalForTab(id); }
  });
  browser.runtime.onConnect.addListener((port) => {
    if (onNotifyPortConnect(port) || onInlinePortConnect(port) || !passkeysReleased()) return;
    // An own page by its address: a popup window carries `sender.tab` too.
    const own = fromOwnPage(port.sender, browser.runtime.id, browser.runtime.getURL('/'));
    if (!own || !port.name.startsWith(PROMPT_PORT)) return;
    const id = port.name.slice(PROMPT_PORT.length);
    const isWindow = (() => {
      try { return !!port.sender?.url && new URL(port.sender.url).searchParams.get('window') === '1'; }
      catch { return false; }
    })();
    // A toolbar popup that finished booting after we already fell back to a
    // standalone window is superseded: close quietly and ignore disconnect.
    if (windowFallbackPrompts.has(id) && !isWindow) {
      try { port.postMessage({ superseded: true }); } catch { /* ignore */ }
      return;
    }
    connectedPrompts.add(id);
    promptWaiters.get(id)?.();
    promptWaiters.delete(id);
    port.onDisconnect.addListener(() => {
      connectedPrompts.delete(id);
      if (windowFallbackPrompts.has(id) && !isWindow) return;
      windowFallbackPrompts.delete(id);
      void onPromptGone(id);
    });
  });
  browser.windows.onFocusChanged.addListener((id) => {
    void focusStateReady.then(() => {
      const wasNone = prevWindowId === browser.windows.WINDOW_ID_NONE;
      prevWindowId = id;
      prevWindowHydrated = true;
      void browser.storage.session?.set({ [PREV_FOCUS_WINDOW_KEY]: id }).catch(() => {});
      if (id !== browser.windows.WINDOW_ID_NONE) {
        refreshMenus();
        if (wasNone) pullIfStale(FOCUS_PULL_MIN_MS);
      }
    });
  });
  browser.contextMenus.onClicked.addListener((info, tab) => void onMenu(info, tab));
  browser.runtime.onMessage.addListener((msg: BackgroundMessage & { target?: string }, sender, sendResponse) => {
    // Only the extension's own pages (a script injected into a site carries
    // the site's address), and never the offscreen document's mail.
    const own = sender.id === browser.runtime.id && !!sender.url?.startsWith(browser.runtime.getURL('/'));
    // The fill script's answer to a probe: it comes from inside a site, so
    // it has its own door, which checks it against the run that asked.
    if ((msg as { type?: string } | null)?.type === 'fillProbe') return void onFillProbe(msg, sender);
    if ((msg as { type?: string } | null)?.type === 'fillIdentityProbe') return void onIdentityFillProbe(msg, sender);
    if ((msg as { type?: string } | null)?.type === 'fillCardProbe') return void onCardFillProbe(msg, sender);
    // Inline autofill content-script messages (checked against sender.id, tab.url, frameId).
    const msgType = (msg as { type?: unknown } | null)?.type;
    if (typeof msgType === 'string' && msgType.startsWith('inline:')) {
      void onInlineFieldMessage(msg as unknown as InlineFieldMessage, sender).then(sendResponse, () => sendResponse(undefined));
      return true;
    }
    if (typeof msgType === 'string' && msgType.startsWith('notify:')) {
      void onNotifyMessage(msg as unknown as NotifyFieldMessage, sender).then(sendResponse, () => sendResponse(undefined));
      return true;
    }
    // The passkey relay's request and abort come from inside a site too:
    // their door checks the sender as the browser reports it. Off until the
    // release switch is on, so the relay's call finds no answer.
    if (passkeysReleased() && msgType === 'passkey-skip') {
      void onPasskeySkip(msg as unknown as PasskeySkipMessage, sender, doorDeps).then(sendResponse, () => sendResponse(undefined));
      return true;
    }
    if (passkeysReleased() && msgType === 'passkey') {
      void onPasskeyRequest(msg as unknown as PasskeyRequestMessage, sender, doorDeps).then(sendResponse, () => { void recordPasskeyTrace((msg as { kind?: unknown }).kind === 'create' ? 'create' : 'get', sender.tab?.url ?? sender.url ?? '', 'error', 'door_handler_error'); sendResponse({ kind: 'fallback' }); });
      return true;
    }
    if (passkeysReleased() && (msg as { type?: string } | null)?.type === 'passkey-abort') return void onPasskeyAbort((msg as unknown as PasskeyAbortMessage).id, sender, undefined, (msg as unknown as PasskeyAbortMessage).reason);
    if (passkeysReleased() && (msg as { type?: string } | null)?.type === 'passkey-unload') return void onPasskeyUnload((msg as unknown as PasskeyUnloadMessage).id, sender);
    if (passkeysReleased() && (msg as { type?: string } | null)?.type === 'passkey-conditional') {
      void onPasskeyConditional(msg as unknown as PasskeyConditionalMessage, sender, conditionalDeps).then(sendResponse, () => { void recordPasskeyTrace('get', sender.tab?.url ?? sender.url ?? '', 'error', 'door_handler_error'); sendResponse({ kind: 'fallback' }); });
      return true;
    }
    if (passkeysReleased() && (msg as { type?: string } | null)?.type === 'passkey-conditional-abort') {
      return void onPasskeyConditionalAbort((msg as unknown as PasskeyConditionalAbortMessage).id, sender, conditionalDeps.onConditionalChange);
    }
    if (passkeysReleased() && (msg as { type?: string } | null)?.type === 'passkey-uvpa') {
      void onUvpaQuery(sender, doorDeps).then(sendResponse, () => sendResponse({ available: false }));
      return true;
    }
    if (msg?.target === 'offscreen' || !own) return;
    void onMessage(msg).then(sendResponse, (err: unknown) => {
      console.warn('[privacynotes] message failed:', err instanceof Error ? err.message : 'unknown');
      sendResponse(null);
    });
    return true;
  });
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === FLUSH_ALARM) void flush();
    else if (alarm.name === ENROLL_ALARM) void expireEnrollment();
    else if (alarm.name === CLEAR_ALARM) void clearIfStill(alarm.scheduledTime);
    else if (alarm.name === KEEP_ALARM) {
      void isUnlocked().then((open) => { void (open ? pull() : browser.alarms.clear(KEEP_ALARM)); });
    }
  });
  browser.commands.onCommand.addListener((command, tab) => {
    // Before any await: the key press is what lets the popup open.
    if (command === 'new-note') openTabPopup('note', tab);
    else if (command === 'add-login') openTabPopup('addLogin', tab);
    else if (command === 'save-tabs') openTabPopup('saveTabs', tab);
    else if (command === 'copy-login') void fillLoginShortcut();
    else if (command === 'save-bookmark') void activeTab().then(bookmarkTab);
    else if (command === 'save-note') void activeTab().then(async (tab) => (tab?.id === undefined ? flashBadge('problem') : savePage(await capture(tab.id), 'note', tab.incognito)));
    else if (command === 'lock-vault') void lockLogins();
    else if (command === 'generate-password') void generateAndCopy();
  });
  browser.idle.onStateChanged.addListener((state) => {
    void locksOn(state).then((lock) => (lock ? lockLogins() : undefined));
  });
  // The address bar: "pn" then words. Only the local copy is searched.
  void startI18n().then(() => browser.omnibox.setDefaultSuggestion({ description: escapeMarkup(t('vault.omniboxDefault')) }));
  browser.omnibox.onInputChanged.addListener((text, suggest) => {
    void omniboxSuggestions(text).then(suggest, () => suggest([]));
  });
  browser.omnibox.onInputEntered.addListener((text, disposition) => void omniboxEntered(text, disposition));
});
