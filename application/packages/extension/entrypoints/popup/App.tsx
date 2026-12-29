/**
 * The popup: Connect when this browser is not connected, else the Clip and
 * Vault tabs (no tabs if only one is on). It sizes to its content up to 600
 * px (`useRoomyMenu` grows it first); the footer shows a message for 4 seconds.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import type { CardCopyEntry, CustomCopyEntry, IdentityCopyEntry, LoginCopyEntry, SshKeyCopyEntry } from '@notes/shared/extension';
import { isCustomPresetId } from '@web/customPresets';
import { Spinner } from '@web/ui/feedback';
import { closedMenuJustNow, ContextMenu, type ContextMenuItem } from '@web/ContextMenu';
import { useRoomyMenu } from './roomyMenu';
import { useEscapeToClose } from '@web/useEscapeToClose';
import { APP_KEYS, matchesKey } from '@web/shortcutMatch';
import { readConnection, type Connection } from '../../src/connection';
import { knownPro, PRO_HINT_KEY, SESSION_KEY } from '../../src/logins';
import { CLEAR_CLIPBOARD_DEFAULT, readPrefs, writePrefs, type InlineMenuMode, type LockAfter, type PopupTab, type TypeFilter } from '../../src/prefs';
import { takeRoute } from '../../src/route';
import { activeTab, currentWindowPrivate, listWindowTabs, PAGE_SWAP_SETTLE_MS, siteMovedTo } from '../../src/tabs';
import { bookmarkOfPage, loginsOf, matchLogins } from '../../src/match';
import { biometricPossible, biometricReady, takeBiometricRedo } from '../../src/biometric';
import { ClipView } from './ClipView';
import { Footer, NotifyProvider, useNotices, type Notice } from './Footer';
import { ViewPrefsProvider, type ViewPrefs } from './SettingsView';
import { SheetHeader } from './Sheet';
import { useShortcuts } from './ShortcutsView';
import { Unlock, VaultSections, useVault, type OpenMenu } from './VaultView';
import { PasskeyPrompt } from './PasskeyView';
import { usePopupFill, useWeakRatings } from '../../src/popup/vaultShared';
import type { BackgroundMessage } from '../../src/messages';
import { clearPopupDraft, clearPopupView, entryDraftHash, isVaultOnlyView, readPopupDraft, readPopupQuery, readPopupView, writePopupQuery, writePopupView, type PopupDraft, type SavedPopupView } from '../../src/draft';
import { passkeysReleased } from '../../src/passkeyRelease';
import { pendingHoldsPasskey } from '../../src/pending';
import { DisconnectedShell, PopupMainHeader } from '../../src/popup/PopupHeader';
import { PopupSheets } from '../../src/popup/PopupSheets';
import { ADD_LOGIN_KEY, readAddLoginPrefillDraft, toSavedPopupView, type PopupView } from '../../src/popup/popupViewState';
import type { VaultMoreState } from './VaultMoreView';

/** The passkey request this popup was opened for (passkeys.md section 5.4):
 *  by its id in the address, never through the one-slot route. */
const PASSKEY_REQUEST = passkeysReleased() ? new URLSearchParams(location.search).get('passkey') : null;

/** Opened as a small window of its own (`openPopupWindow` in the background),
 *  which stays open while the person moves on in the browser. */
const AS_WINDOW = new URLSearchParams(location.search).get('window') === '1';

export function App() {
  const { t } = useTranslation('extension');
  const [connection, setConnection] = useState<Connection | null | undefined>(undefined);
  const [view, setView] = useState<PopupView>({ kind: 'main' });
  const [tab, setTab] = useState<PopupTab>('clip');
  const [url, setUrl] = useState('');
  const [openTabCount, setOpenTabCount] = useState(0);
  /** The tab a fill goes to: the one this window was opened for. */
  const [tabId, setTabId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [viewPrefs, setViewPrefs] = useState<ViewPrefs>({ showTotp: true, totpBar: true, favicons: true, clearClipboard: CLEAR_CLIPBOARD_DEFAULT, excludedSpaceIds: [] });
  const changeView = (patch: Partial<ViewPrefs>) => {
    setViewPrefs((v) => ({ ...v, ...patch }));
    void writePrefs(patch);
  };
  const [lockAfter, setLockAfter] = useState<LockAfter>(900);
  const [inlineMenu, setInlineMenu] = useState<InlineMenuMode>('focus');
  const [autofillOnPageLoad, setAutofillOnPageLoad] = useState(false);
  const [askToSaveLogins, setAskToSaveLogins] = useState(true);
  const [askToUpdatePasswords, setAskToUpdatePasswords] = useState(true);
  const [copyTotpOnFill, setCopyTotpOnFill] = useState(false);
  const [neverSaveDomains, setNeverSaveDomains] = useState<string[]>([]);
  const [excludedDomains, setExcludedDomains] = useState<string[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);
  const [offerPasskeys, setOfferPasskeys] = useState(true);
  const [biometricAutoPrompt, setBiometricAutoPrompt] = useState(true);
  const [organizeOpen, setOrganizeOpen] = useState(false);
  const [proKnown, setProKnown] = useState<boolean | null>(null);
  const [unlockingFromOrganize, setUnlockingFromOrganize] = useState(false);
  const [pendingPasskey, setPendingPasskey] = useState(false);
  const [pendingVaultDraft, setPendingVaultDraft] = useState<Exclude<PopupDraft, { kind: 'note' }> | null>(null);
  const [pendingVaultView, setPendingVaultView] = useState<SavedPopupView | null>(null);
  const [viewHydrated, setViewHydrated] = useState(false);
  const [focusNonce, setFocusNonce] = useState(0);
  const notices = useNotices();
  /** Until when a fill click is ignored: the page behind the window just changed. */
  const [settleUntil, setSettleUntil] = useState(0);
  const followRef = useRef({ url, tabId, notify: notices.notify, t });
  followRef.current = { url, tabId, notify: notices.notify, t };
  // As a window, the page behind it can change while it stays open: follow
  // the tab it fills to a new address, and the tab brought to the front in a
  // browser window, so the list is always for the page a fill would reach.
  useEffect(() => {
    if (!AS_WINDOW || PASSKEY_REQUEST) return;
    let ownWindow: number | undefined;
    let incognito: boolean | undefined;
    let activation = 0;
    void browser.windows.getCurrent().then((w) => { ownWindow = w.id; incognito = w.incognito; }).catch(() => undefined);
    const ownPages = browser.runtime.getURL('/');
    const show = (id: number, next: string | undefined) => {
      const now = followRef.current;
      if (next === undefined || next.startsWith(ownPages) || (id === now.tabId && next === now.url)) return;
      const site = siteMovedTo(now.url, next);
      setTabId(id);
      setUrl(next);
      setSettleUntil(Date.now() + PAGE_SWAP_SETTLE_MS);
      if (site) now.notify({ title: now.t('fill.nowShowing', { site }) });
    };
    const updated = (id: number, change: { url?: string }) => {
      if (id === followRef.current.tabId && change.url) show(id, change.url);
    };
    const activated = ({ tabId: id, windowId }: { tabId: number; windowId: number }) => {
      if (windowId === ownWindow) return;
      const sequence = ++activation;
      void browser.tabs.get(id).then((tab) => {
        if (sequence === activation && tab.incognito === incognito) show(id, tab.url ?? '');
      }).catch(() => undefined);
    };
    browser.tabs.onUpdated.addListener(updated);
    browser.tabs.onActivated.addListener(activated);
    return () => {
      browser.tabs.onUpdated.removeListener(updated);
      browser.tabs.onActivated.removeListener(activated);
    };
  }, []);
  const searchRef = useRef<HTMLInputElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const [moreState, setMoreState] = useState<VaultMoreState>({ scrollTop: 0, focusKey: null });
  const menuOpenerRef = useRef<HTMLElement | null>(null);
  const reopenAddAfterMainRef = useRef(false);
  const wasUnlockedRef = useRef(false);
  /** True on a fresh popup open; flipped false after the first auto-prompt or
   *  when the vault locks during this popup session, so canceling Touch ID or
   *  clicking Lock never re-prompts in a loop (matches Bitwarden). */
  const allowBioAutoPromptRef = useRef(true);
  const menu = useRoomyMenu();
  const vault = useVault(!!connection?.logins, !!PASSKEY_REQUEST);
  // Suppress auto-prompt synchronously before Unlock renders if the vault just
  // transitioned from unlocked -> locked while this popup stayed open.
  if (vault.unlocked === false && wasUnlockedRef.current) {
    allowBioAutoPromptRef.current = false;
  }
  const keys = useShortcuts();
  // Fingerprint or face: whether this computer has it, and whether it is set
  // up here. Read again each time Settings opens.
  const [bio, setBio] = useState({ possible: false, on: false });
  useEffect(() => {
    if (view.kind !== 'settings') return;
    void Promise.all([biometricPossible(), biometricReady()]).then(([possible, on]) => setBio({ possible, on }));
    if (passkeysReleased()) void pendingHoldsPasskey().then(setPendingPasskey);
  }, [view.kind]);
  // A lock while any Vault view/edit sheet is open takes the sheet and the item
  // it holds away; transitioning from unlocked -> locked also clears any open
  // Add sheet so unsaved secrets leave React state and storage.session immediately.
  const editLocked = (view.kind === 'viewItem' || view.kind === 'editLogin' || view.kind === 'editCard' || view.kind === 'editIdentity' || view.kind === 'editSsh' || view.kind === 'editCustom' || view.kind === 'changeSecret' || view.kind === 'excludedSites' || view.kind === 'biometric') && vault.unlocked !== true;
  useEffect(() => {
    if (vault.unlocked === true) {
      wasUnlockedRef.current = true;
      return;
    }
    if (vault.unlocked === false && wasUnlockedRef.current) {
      wasUnlockedRef.current = false;
      menu.close();
      void clearPopupDraft();
      setQuery('');
      void writePopupQuery('');
      setMoreState({ scrollTop: 0, focusKey: null });
      if (view.kind === 'addLogin' || view.kind === 'addCard' || view.kind === 'addIdentity' || view.kind === 'addSsh' || view.kind === 'addCustom' || view.kind === 'vaultMore') {
        setView({ kind: 'main' });
      }
    }
  }, [vault.unlocked, view.kind, menu]);
  useEffect(() => {
    if (editLocked) setView({ kind: 'main' });
  }, [editLocked]);
  useEffect(() => {
    if (vault.unlocked === true && unlockingFromOrganize) setUnlockingFromOrganize(false);
  }, [vault.unlocked, unlockingFromOrganize]);
  // The popup's own keys, the app's (Settings, search): the handler reads
  // this render's state, so it is set after the early returns below.
  const onKey = useRef<((e: KeyboardEvent) => void) | null>(null);
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey.current?.(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  useEffect(() => {
    if (!pendingVaultDraft) return;
    if (vault.unlocked === false) {
      setPendingVaultDraft(null);
      void clearPopupDraft();
      return;
    }
    if (vault.unlocked !== true) return;
    if (pendingVaultDraft.kind === 'addLogin') {
      setPendingVaultDraft(null);
      setView({ kind: 'addLogin', draft: pendingVaultDraft.data });
      return;
    }
    if (pendingVaultDraft.kind === 'addCard') {
      setPendingVaultDraft(null);
      setView({ kind: 'addCard', draft: pendingVaultDraft.data });
      return;
    }
    if (pendingVaultDraft.kind === 'addIdentity') {
      setPendingVaultDraft(null);
      setView({ kind: 'addIdentity', draft: pendingVaultDraft.data });
      return;
    }
    if (pendingVaultDraft.kind === 'addSsh') {
      setPendingVaultDraft(null);
      setView({ kind: 'addSsh', draft: pendingVaultDraft.data });
      return;
    }
    if (pendingVaultDraft.kind === 'addCustom') {
      setPendingVaultDraft(null);
      setView({ kind: 'addCustom', draft: pendingVaultDraft.data });
      return;
    }
    if (!vault.loaded) return;
    const found = vault.entries.find((e) => e.item === pendingVaultDraft.itemId);
    setPendingVaultDraft(null);
    if (!found || entryDraftHash(found) !== pendingVaultDraft.baseHash) {
      // Drop stale edit draft if the item was deleted or changed since the draft was saved.
      void clearPopupDraft();
      return;
    }
    if (pendingVaultDraft.kind === 'editLogin' && found.kind === 'login') {
      setView({ kind: 'editLogin', login: found, returnTo: pendingVaultDraft.returnTo, draft: pendingVaultDraft.data });
    } else if (pendingVaultDraft.kind === 'editCard' && found.kind === 'card') {
      setView({ kind: 'editCard', card: found, returnTo: pendingVaultDraft.returnTo, draft: pendingVaultDraft.data });
    } else if (pendingVaultDraft.kind === 'editIdentity' && found.kind === 'identity') {
      setView({ kind: 'editIdentity', identity: found, returnTo: pendingVaultDraft.returnTo, draft: pendingVaultDraft.data });
    } else if (pendingVaultDraft.kind === 'editSsh' && found.kind === 'ssh') {
      setView({ kind: 'editSsh', ssh: found, returnTo: pendingVaultDraft.returnTo, draft: pendingVaultDraft.data });
    } else if (pendingVaultDraft.kind === 'editCustom' && found.kind === 'custom') {
      setView({ kind: 'editCustom', custom: found, returnTo: pendingVaultDraft.returnTo, draft: pendingVaultDraft.data });
    } else {
      void clearPopupDraft();
    }
  }, [pendingVaultDraft, vault.unlocked, vault.loaded, vault.entries]);

  useEffect(() => {
    if (!pendingVaultView) return;
    if (vault.unlocked === false) {
      setPendingVaultView(null);
      void clearPopupView();
      return;
    }
    if (vault.unlocked !== true) return;
    if (pendingVaultView.kind === 'addLogin' || pendingVaultView.kind === 'addCard' || pendingVaultView.kind === 'addIdentity' || pendingVaultView.kind === 'addSsh' || pendingVaultView.kind === 'vaultMore' || pendingVaultView.kind === 'changeSecret' || pendingVaultView.kind === 'excludedSites' || pendingVaultView.kind === 'biometric') {
      setPendingVaultView(null);
      setView({ kind: pendingVaultView.kind });
      return;
    }
    if (pendingVaultView.kind === 'addCustom') {
      setPendingVaultView(null);
      setView({ kind: 'addCustom', preset: isCustomPresetId(pendingVaultView.preset) ? pendingVaultView.preset : undefined });
      return;
    }
    if (!vault.loaded) return;
    const found = 'itemId' in pendingVaultView ? vault.entries.find((e) => e.item === pendingVaultView.itemId) : undefined;
    setPendingVaultView(null);
    if (!found) {
      void clearPopupView();
      return;
    }
    if (pendingVaultView.kind === 'viewItem' && found.kind !== 'bookmark') {
      setView({ kind: 'viewItem', itemId: found.item });
    } else if (pendingVaultView.kind === 'editLogin' && found.kind === 'login') {
      setView({ kind: 'editLogin', login: found, returnTo: pendingVaultView.returnTo });
    } else if (pendingVaultView.kind === 'editCard' && found.kind === 'card') {
      setView({ kind: 'editCard', card: found, returnTo: pendingVaultView.returnTo });
    } else if (pendingVaultView.kind === 'editIdentity' && found.kind === 'identity') {
      setView({ kind: 'editIdentity', identity: found, returnTo: pendingVaultView.returnTo });
    } else if (pendingVaultView.kind === 'editSsh' && found.kind === 'ssh') {
      setView({ kind: 'editSsh', ssh: found, returnTo: pendingVaultView.returnTo });
    } else if (pendingVaultView.kind === 'editCustom' && found.kind === 'custom') {
      setView({ kind: 'editCustom', custom: found, returnTo: pendingVaultView.returnTo });
    } else {
      void clearPopupView();
    }
  }, [pendingVaultView, vault.unlocked, vault.loaded, vault.entries]);

  useEffect(() => {
    if (PASSKEY_REQUEST || !viewHydrated || pendingVaultDraft || pendingVaultView) return;
    void writePopupView(toSavedPopupView(view));
  }, [view, viewHydrated, pendingVaultDraft, pendingVaultView]);

  useEffect(() => {
    if (PASSKEY_REQUEST || !viewHydrated) return;
    if (vault.unlocked === true) void writePopupQuery(query);
    else if (vault.unlocked === false && query) {
      setQuery('');
      void writePopupQuery('');
    }
  }, [query, viewHydrated, vault.unlocked]);

  useEffect(() => {
    // A passkey prompt leaves a route for the next popup.
    void Promise.all([
      readConnection(),
      PASSKEY_REQUEST ? null : takeRoute(),
      PASSKEY_REQUEST ? null : readPopupDraft(),
      PASSKEY_REQUEST ? null : readPopupView(),
      PASSKEY_REQUEST ? '' : readPopupQuery(),
      readPrefs(),
      activeTab(),
      knownPro(),
      biometricReady(),
    ]).then(async ([c, r, draft, savedView, savedQuery, prefs, active, pro, bioOn]) => {
      setTypeFilter(prefs.typeFilter === 'passkey' && !passkeysReleased() ? 'all' : prefs.typeFilter);
      setOfferPasskeys(prefs.offerPasskeys);
      setBiometricAutoPrompt(prefs.biometricAutoPrompt);
      setOrganizeOpen(prefs.organizeOpen);
      setProKnown(pro);
      setViewPrefs({ showTotp: prefs.showTotp, totpBar: prefs.totpBar, favicons: prefs.favicons, clearClipboard: prefs.clearClipboard, excludedSpaceIds: prefs.excludedSpaceIds });
      setLockAfter(prefs.lockAfter);
      setInlineMenu(prefs.inlineMenu);
      setAutofillOnPageLoad(prefs.autofillOnPageLoad);
      setAskToSaveLogins(prefs.askToSaveLogins);
      setAskToUpdatePasswords(prefs.askToUpdatePasswords);
      setCopyTotpOnFill(prefs.copyTotpOnFill);
      setNeverSaveDomains(prefs.neverSaveDomains);
      setExcludedDomains(prefs.excludedDomains);
      // A route opens the tab its job needs, once; the remembered tab stays.
      setTab(r?.view === 'search' || r?.view === 'addLogin' || r?.view === 'editLogin' || r?.view === 'viewItem' ? 'vault' : prefs.tab);
      const shown = r?.url || active?.url || '';
      setUrl(shown);
      if (!PASSKEY_REQUEST && passkeysReleased() && shown) {
        try {
          const u = new URL(shown);
          if (u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === 'localhost')) {
            void browser.runtime.sendMessage({ type: 'clearPasskeyHolds', origin: u.origin } satisfies BackgroundMessage).catch(() => undefined);
          }
        } catch {
          // Ignore non-URL tabs (about:, chrome:, etc.).
        }
      }
      // As a small window of its own (where the browser refuses a popup),
      // the last focused tab is this window: find the page's tab by its address.
      let resolvedTabId: number | null = null;
      if (active?.id != null && active.url === shown) {
        resolvedTabId = active.id;
        setTabId(active.id);
      } else if (shown) {
        const incognito = await currentWindowPrivate();
        const tabs = await browser.tabs.query({ active: true }).catch(() => []);
        resolvedTabId = tabs.find((x) => x.url === shown && x.incognito === incognito)?.id ?? null;
        setTabId(resolvedTabId);
      }
      if (r?.view === 'generator') {
        if (draft) void clearPopupDraft();
        setView({ kind: 'generator' });
      } else if (r?.view === 'addLogin') {
        if (draft && draft.kind === 'addLogin') {
          setView({ kind: 'addLogin', draft: draft.data });
        } else {
          if (draft) void clearPopupDraft();
          // A matching address can belong to another tab after a switch.
          const prefillDraft = r.tabId === resolvedTabId ? await readAddLoginPrefillDraft(shown, resolvedTabId) : undefined;
          setView(prefillDraft ? { kind: 'addLogin', draft: prefillDraft } : { kind: 'addLogin' });
        }
      } else if (r?.view === 'editLogin' && r.itemId) {
        if (draft && draft.kind === 'editLogin' && draft.itemId === r.itemId) {
          setPendingVaultDraft(draft);
        } else {
          if (draft) void clearPopupDraft();
          setPendingVaultView({ kind: 'editLogin', itemId: r.itemId });
        }
      } else if (r?.view === 'viewItem' && r.itemId) {
        if (draft) void clearPopupDraft();
        setPendingVaultView({ kind: 'viewItem', itemId: r.itemId });
      } else if (r?.view === 'note') {
        if (draft && draft.kind !== 'note') void clearPopupDraft();
        setView({ kind: 'note', start: r.query });
      } else if (r?.view === 'saveTabs') {
        if (draft) void clearPopupDraft();
        setView({ kind: 'saveTabs', onlyHighlighted: r.query === 'selected' });
      } else if (r?.view === 'search') {
        if (draft) void clearPopupDraft();
        if (r.query) setQuery(r.query);
      } else if (c && draft) {
        // Restore an in-progress Note or (when unlocked) Vault Add/Edit sheet.
        if (draft.kind === 'note' && c.clips) setView({ kind: 'note' });
        else if (draft.kind !== 'note' && c.logins) setPendingVaultDraft(draft);
      } else if (savedView && savedView.kind !== 'main') {
        // Remember where the popup was left off when it closed (session-only).
        if (!c) {
          if (savedView.kind === 'settings' || savedView.kind === 'shortcuts') setView({ kind: savedView.kind });
        } else if (savedView.kind === 'settings' || savedView.kind === 'shortcuts') {
          setView({ kind: savedView.kind });
        } else if (savedView.kind === 'generator') {
          setView({ kind: 'generator', tab: savedView.tab });
        } else if (savedView.kind === 'biometric' && c.logins && bioOn) {
          setView({ kind: 'settings' });
        } else if (savedView.kind === 'note' && c.clips) {
          setView({ kind: 'note' });
        } else if (savedView.kind === 'saveTabs' && c.clips) {
          setView({ kind: 'saveTabs', onlyHighlighted: savedView.onlyHighlighted });
        } else if (isVaultOnlyView(savedView) && c.logins) {
          setPendingVaultView(savedView);
        }
      }
      if (r?.view !== 'search' && c?.logins && savedQuery) {
        setQuery(savedQuery);
      }
      setConnection(c);
      setViewHydrated(true);
      // An old Firefox set-up was dropped (its RP ID is retired): say so once.
      if (!PASSKEY_REQUEST) {
        void takeBiometricRedo().then((redo) => {
          if (redo) followRef.current.notify({ title: followRef.current.t('settings.biometricRedo') });
        });
      }
    });
    void listWindowTabs().then((snap) => setOpenTabCount(snap.tabs.length)).catch(() => undefined);
    // A revoke seen by the background forgets the connection: follow it. A
    // new connection is the Connect view's own, which shows its confirmation.
    const onChange = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && 'prefs' in changes) {
        void readPrefs().then(({ excludedDomains, neverSaveDomains, excludedSpaceIds }) => {
          setViewPrefs(v => ({ ...v, excludedSpaceIds }));
          setExcludedDomains(excludedDomains);
          setNeverSaveDomains(neverSaveDomains);
        });
      }
      if (area === 'local' && 'connection' in changes && !changes.connection?.newValue) {
        setConnection(null);
        setUnlockingFromOrganize(false);
        setProKnown(null);
        setOrganizeOpen(false);
        setQuery('');
        setView({ kind: 'main' });
      }
      if ((area === 'local' && PRO_HINT_KEY in changes) || (area === 'session' && SESSION_KEY in changes)) {
        void knownPro().then(setProKnown);
      }
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);

  // Escape: inline unlock overlay first, then search, then a sheet, then the popup itself.
  // The hook takes the key from the browser, so the last step closes it here.
  useEscapeToClose(() => {
    if (unlockingFromOrganize) return setUnlockingFromOrganize(false);
    if (query) return setQuery('');
    // A page opened from Settings goes back to Settings.
    if (view.kind === 'changeSecret' || view.kind === 'shortcuts' || view.kind === 'biometric' || view.kind === 'excludedSites') return setView({ kind: 'settings' });
    if ((view.kind === 'editLogin' || view.kind === 'editCard' || view.kind === 'editIdentity' || view.kind === 'editSsh' || view.kind === 'editCustom') && view.returnTo) {
      void clearPopupDraft();
      return setView({ kind: 'viewItem', itemId: view.returnTo });
    }
    if (view.kind === 'vaultMore') {
      setMoreState({ scrollTop: 0, focusKey: null });
      reopenAddAfterMainRef.current = true;
      return setView({ kind: 'main' });
    }
    if ((view.kind === 'addIdentity' || view.kind === 'addSsh' || view.kind === 'addCustom') && view.fromMore) {
      void clearPopupDraft();
      return setView({ kind: 'vaultMore' });
    }
    if (view.kind !== 'main') {
      void clearPopupDraft();
      return setView({ kind: 'main' });
    }
    window.close();
  }, connection != null);

  const openMenu: OpenMenu = (e, items) => {
    menuOpenerRef.current = null;
    menu.open({ clientX: e.clientX, clientY: e.clientY, preventDefault() {}, stopPropagation() {} }, items);
  };
  const openUnder = (el: HTMLElement | null, items: ContextMenuItem[], altItems?: ContextMenuItem[]) => {
    if (!el) return;
    // Clicking the button whose menu just closed on pointerdown dismisses it;
    // clicking a different dropdown switches straight to that menu.
    if (closedMenuJustNow(el) && menuOpenerRef.current === el) {
      menuOpenerRef.current = null;
      return;
    }
    const r = el.getBoundingClientRect();
    menuOpenerRef.current = el;
    // The menu's end edge sits at the button's end edge: its left edge in a
    // right-to-left page.
    const end = document.documentElement.dir === 'rtl' ? r.left : r.right;
    menu.open({ clientX: end, clientY: r.bottom + 4, preventDefault() {}, stopPropagation() {} }, items, true, undefined, true, undefined, undefined, undefined, altItems);
  };

  useEffect(() => {
    if (view.kind !== 'main' || !reopenAddAfterMainRef.current) return;
    reopenAddAfterMainRef.current = false;
    addBtnRef.current?.click();
  }, [view.kind]);

  // The vault's search takes the keyboard whenever it shows: when the popup
  // opens on the Vault tab, after an unlock, after a sheet and on a switch to
  // the tab, so a person can type at once (as in Bitwarden).
  // Locked, the PIN field has it instead.
  const searchShown = !!connection?.logins && view.kind === 'main' && vault.unlocked === true && (!connection.clips || tab === 'vault');
  const filterEntries = searchShown && !PASSKEY_REQUEST && vault.loaded ? vault.entries : undefined;
  const ratings = useWeakRatings(filterEntries);
  const review = !PASSKEY_REQUEST && !unlockingFromOrganize && (view.kind === 'viewItem' || (view.kind === 'main' && !searchShown));
  const { sendFill: fillFromView, warning } = usePopupFill(vault, review ? tabId : null, url, settleUntil, notices.notify,
    view.kind === 'viewItem' ? view.itemId : view.kind);
  useEffect(() => {
    if (searchShown) requestAnimationFrame(() => {
      if (!document.querySelector('[role="dialog"]')) searchRef.current?.focus();
    });
  }, [searchShown]);

  if (connection === undefined) {
    return (
      <div className="p-6 flex justify-center">
        <Spinner />
      </div>
    );
  }
  // Not connected: the same header with the full logo, so the extension is
  // known at first sight; the question mark opens the help, the gear the
  // settings that need no account.
  if (!connection) {
    onKey.current = (e) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      const typing = !!el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
      if (matchesKey(e, APP_KEYS.openSettings, typing)) {
        e.preventDefault();
        setView({ kind: 'settings' });
      }
    };
    return (
      <DisconnectedShell
        view={view}
        setView={setView}
        viewPrefs={viewPrefs}
        changeView={changeView}
        onConnected={(c, note) => {
          setConnection(c);
          setUnlockingFromOrganize(false);
          void knownPro().then(setProKnown);
          notices.notify({ title: t('connect.connected'), detail: note ?? (c.logins && c.clips ? t('connect.connectedBoth') : c.logins ? t('notes:vaultFilter.logins') : t('connect.connectedClips')) });
        }}
      />
    );
  }

  if (PASSKEY_REQUEST) {
    return (
      <NotifyProvider notify={notices.notify}>
        <ViewPrefsProvider value={viewPrefs}>
          <PasskeyPrompt id={PASSKEY_REQUEST} connection={connection} />
        </ViewPrefsProvider>
      </NotifyProvider>
    );
  }

  const unlocked = vault.unlocked === true;
  const hydrated = vault.unlocked !== null && (!unlocked || vault.loaded);
  const pro = unlocked && vault.loaded ? vault.pro : proKnown !== false;
  const bothTabs = !!connection.clips && !!connection.logins;
  const shownTab: PopupTab = bothTabs ? tab : connection.logins ? 'vault' : 'clip';
  const pickTab = (next: PopupTab) => {
    setUnlockingFromOrganize(false);
    setTab(next);
    void writePrefs({ tab: next });
    if (next === 'vault' && vault.unlocked === true) vault.refresh();
  };
  const handleUnlocked = () => {
    vault.onUnlocked();
    void knownPro().then(setProKnown);
    setUnlockingFromOrganize(false);
  };
  const lockVault = () => {
    allowBioAutoPromptRef.current = false;
    return vault.lock();
  };
  const autoBiometric = biometricAutoPrompt && allowBioAutoPromptRef.current;
  const markBioAutoPrompted = () => {
    allowBioAutoPromptRef.current = false;
  };
  const organize = {
    canFolder: !!connection.logins,
    hydrated,
    unlocked,
    // Known-free accounts see the Pro gate immediately, even while locked;
    // before the first unlock (`proKnown === null`) offer Unlock first.
    pro,
    folders: unlocked && vault.loaded && vault.pro ? (vault.organizer?.folders ?? []) : [],
    knownTags: unlocked && vault.loaded ? (vault.organizer?.tags ?? []) : [],
    open: organizeOpen,
    onOpenChange: (next: boolean) => {
      setOrganizeOpen(next);
      void writePrefs({ organizeOpen: next });
    },
    onUnlock: () => setUnlockingFromOrganize(true),
  };
  // The app's keys where the popup has the same command: Settings (Mod+,)
  // and search (/), shown in the tooltips as the app shows them.
  onKey.current = (e) => {
    if (unlockingFromOrganize) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    const typing = !!el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
    if (matchesKey(e, APP_KEYS.openSettings, typing)) {
      e.preventDefault();
      void clearPopupDraft();
      setView({ kind: 'settings' });
    } else if (connection.logins && view.kind === 'main' && matchesKey(e, ADD_LOGIN_KEY, typing)) {
      e.preventDefault();
      setView({ kind: 'addLogin' });
    } else if (connection.clips && view.kind === 'main' && matchesKey(e, APP_KEYS.newNote, typing)) {
      e.preventDefault();
      setView({ kind: 'note' });
    } else if (connection.logins && view.kind === 'main' && matchesKey(e, APP_KEYS.focusSearch, typing)) {
      e.preventDefault();
      pickTab('vault');
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  };
  const siteLogins = unlocked && url ? matchLogins(loginsOf(vault.entries), url).length : 0;
  const backFrom = (notice: Notice | null, returnTo?: string) => {
    if (notice) notices.notify(notice);
    setMoreState({ scrollTop: 0, focusKey: null });
    setView(returnTo ? { kind: 'viewItem', itemId: returnTo } : { kind: 'main' });
  };
  const onBackFromMore = () => {
    setMoreState({ scrollTop: 0, focusKey: null });
    reopenAddAfterMainRef.current = true;
    setView({ kind: 'main' });
  };
  const viewedEntry = view.kind === 'viewItem'
    ? vault.entries.find((e): e is LoginCopyEntry | CardCopyEntry | IdentityCopyEntry | SshKeyCopyEntry | CustomCopyEntry => e.item === view.itemId && e.kind !== 'bookmark') ?? null
    : null;

  const main = (
    <>
      <PopupMainHeader
        connection={connection}
        bothTabs={bothTabs}
        shownTab={shownTab}
        siteLogins={siteLogins}
        unlocked={unlocked}
        keys={keys}
        query={query}
        setQuery={setQuery}
        typeFilter={typeFilter}
        setTypeFilter={setTypeFilter}
        filterEntries={filterEntries}
        ratings={ratings}
        url={url}
        tabId={tabId}
        searchRef={searchRef}
        addBtnRef={addBtnRef}
        menuOpen={Boolean(menu.state)}
        searchFocused={searchFocused}
        setSearchFocused={setSearchFocused}
        setFocusNonce={setFocusNonce}
        openUnder={openUnder}
        setMenuItems={menu.setItems}
        pickTab={pickTab}
        setView={setView}
        lockVault={lockVault}
      />
      <main className="flex-1">
        {shownTab === 'clip' ? (
          <div className="p-3">
            <ClipView
              tabId={tabId}
              pageUrl={url}
              connection={connection}
              bookmarkKeys={keys['save-bookmark']}
              noteKeys={keys['save-note']}
              saveTabsKeys={keys['save-tabs']}
              bookmark={unlocked && url ? bookmarkOfPage(vault.entries, url) : null}
              organize={organize}
              openTabCount={openTabCount}
              onOpenSaveTabs={() => setView({ kind: 'saveTabs' })}
            />
          </div>
        ) : vault.unlocked === null ? null : !unlocked ? (
          <div className="p-3">
            <Unlock
              connection={connection}
              onUnlocked={handleUnlocked}
              focusNonce={focusNonce}
              autoBiometric={autoBiometric}
              onBiometricAutoPrompted={markBioAutoPrompted}
            />
          </div>
        ) : (
          <VaultSections
            vault={vault}
            url={url}
            tabId={tabId}
            settleUntil={settleUntil}
            loginKeys={keys['copy-login']}
            query={query}
            typeFilter={typeFilter}
            ratings={ratings}
            menu={openMenu}
            onView={(entry) => setView({ kind: 'viewItem', itemId: entry.item })}
            onEdit={(login) => setView({ kind: 'editLogin', login })}
            onEditCard={(card) => setView({ kind: 'editCard', card })}
            onEditIdentity={(identity) => setView({ kind: 'editIdentity', identity })}
            onEditSsh={(ssh) => setView({ kind: 'editSsh', ssh })}
            onEditCustom={(custom) => setView({ kind: 'editCustom', custom })}
          />
        )}
      </main>
    </>
  );

  const showOrganizeUnlock = unlockingFromOrganize && !!connection.logins;
  return (
    <NotifyProvider notify={notices.notify}>
      <ViewPrefsProvider value={viewPrefs}>
      <div className="flex flex-1 flex-col">
        {showOrganizeUnlock && (
          <>
            <SheetHeader title={t('security:lockScreen.unlock')} onBack={() => setUnlockingFromOrganize(false)} />
            <div className="p-3">
              <Unlock
                connection={connection}
                onUnlocked={handleUnlocked}
                focusNonce={focusNonce}
                autoBiometric={autoBiometric}
                onBiometricAutoPrompted={markBioAutoPrompted}
              />
            </div>
          </>
        )}
        {/* Keep Clip/New note/Add login mounted underneath the unlock overlay so in-progress form state survives unlock. */}
        <div className={showOrganizeUnlock ? 'hidden' : 'contents'}>
        <PopupSheets
          view={view}
          setView={setView}
          editLocked={editLocked}
          connection={connection}
          setConnection={setConnection}
          vault={vault}
          url={url}
          tabId={tabId}
          keys={keys}
          unlocked={unlocked}
          pro={pro}
          proKnown={proKnown}
          organize={organize}
          notices={notices}
          backFrom={backFrom}
          moreState={moreState}
          setMoreState={setMoreState}
          onBackFromMore={onBackFromMore}
          viewedEntry={viewedEntry}
          fillFromView={fillFromView}
          lockVault={lockVault}
          openUnder={openUnder}
          viewPrefs={viewPrefs}
          changeView={changeView}
          lockAfter={lockAfter}
          setLockAfter={setLockAfter}
          inlineMenu={inlineMenu}
          setInlineMenu={setInlineMenu}
          autofillOnPageLoad={autofillOnPageLoad}
          setAutofillOnPageLoad={setAutofillOnPageLoad}
          bio={bio}
          setBio={setBio}
          biometricAutoPrompt={biometricAutoPrompt}
          setBiometricAutoPrompt={setBiometricAutoPrompt}
          offerPasskeys={offerPasskeys}
          setOfferPasskeys={setOfferPasskeys}
          askToSaveLogins={askToSaveLogins}
          setAskToSaveLogins={setAskToSaveLogins}
          askToUpdatePasswords={askToUpdatePasswords}
          setAskToUpdatePasswords={setAskToUpdatePasswords}
          copyTotpOnFill={copyTotpOnFill}
          setCopyTotpOnFill={setCopyTotpOnFill}
          neverSaveDomains={neverSaveDomains}
          setNeverSaveDomains={setNeverSaveDomains}
          excludedDomains={excludedDomains}
          setExcludedDomains={setExcludedDomains}
          pendingPasskey={pendingPasskey}
          setUnlockingFromOrganize={setUnlockingFromOrganize}
          setProKnown={setProKnown}
          setOrganizeOpen={setOrganizeOpen}
        >
          {main}
        </PopupSheets>
        </div>
        {/* The footer shows only a message, under the screen: the popup grows
            by its height while it shows. */}
        {notices.shown && <Footer notice={notices.shown} onGone={notices.clear} />}
        {warning}
        <ContextMenu state={menu.state} onClose={menu.close} />
      </div>
      </ViewPrefsProvider>
    </NotifyProvider>
  );
}
