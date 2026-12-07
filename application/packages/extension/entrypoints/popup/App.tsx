/**
 * The popup: Connect when this browser is not connected; then two tabs, Clip
 * and Vault, when both features are on (one of them alone needs no tabs).
 * It opens on the tab used last; a menu item, the address bar or a shortcut
 * opens the one its job needs. Clip holds the page card; Vault holds the
 * search with the type pill and the vault in Bitwarden's order. Each screen
 * sizes the popup to its content, up to 600 px; a menu that needs more room
 * grows it first (`useRoomyMenu`). The footer is for 4 seconds the message of a copy or a save. The generator, Add login and New note open over it with a
 * back arrow. The logo links to privacynotes.app; every setting, Change PIN,
 * Keyboard shortcuts and Disconnect are on the one Settings page (the gear).
 * Spec: docs/internal/plans/browser-extension-build.md (sections 1 and 3, decisions E13 and E17); picture mockups/browser-extension-redesign-11nov2026.html
 */
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { Browsers, CaretDown, CreditCard, GearSix, GlobeSimple, IdentificationCard, Key, LockSimple, NotePencil, Password, Question, Scissors } from '@web/icons';
import { Button, IconButton } from '@web/ui/Button';
import { HoverLabel } from '@web/HoverLabel';
import { Badge, Spinner } from '@web/ui/feedback';
import { ListSearchInput } from '@web/ListSearchInput';
import { ContextMenu, type ContextMenuItem } from '@web/ContextMenu';
import { useRoomyMenu } from './roomyMenu';
import { useEscapeToClose } from '@web/useEscapeToClose';
import { APP_KEYS, bindingKeyText, keyText, matchesKey, type KeyBinding } from '@web/shortcutMatch';
import { SETTINGS_TRACK, settingsSegClass } from '@web/settingsUI';
import { disconnect, readConnection, type Connection } from '../../src/connection';
import { knownPro, PRO_HINT_KEY, SESSION_KEY } from '../../src/logins';
import { CLEAR_CLIPBOARD_CHOICES, CLEAR_CLIPBOARD_DEFAULT, INLINE_MENU_CHOICES, LOCK_CHOICES, readPrefs, writePrefs, type ClearClipboardAfter, type InlineMenuMode, type LockAfter, type PopupTab, type TypeFilter } from '../../src/prefs';
import { takeRoute } from '../../src/route';
import { displayHost } from '../../src/favicon';
import { originOf } from '../../src/fill/choose';
import { activeTab, listWindowTabs, PAGE_SWAP_SETTLE_MS, siteMovedTo } from '../../src/tabs';
import { bookmarkOfPage, bookmarksOf, loginMatchTier, loginsOf, matchLogins, SAME_SITE_TIER } from '../../src/match';
import { ConnectView } from './ConnectView';
import { Brand } from '@web/Brand';
import { BiometricView } from './BiometricView';
import { biometricPossible, biometricReady, forgetBiometric, takeBiometricRedo } from '../../src/biometric';
import { HELP_URL, HOME_URL } from '../../src/config';
import { ClipView } from './ClipView';
import { AddCardView } from './AddCardView';
import { AddIdentityView } from './AddIdentityView';
import { AddLoginView } from './AddLoginView';
import { AddSshKeyView } from './AddSshKeyView';
import { ChangeSecretView } from './ChangeSecretView';
import { Footer, NotifyProvider, useNotices, type Notice } from './Footer';
import { GeneratorView } from './GeneratorView';
import { GENERATOR_TAB_ICONS, GENERATOR_TAB_TITLES } from '@web/PasswordGeneratorPanel';
import type { GeneratorTab } from '@web/passwordGen';
import { NoteView } from './NoteView';
import { SaveTabsView } from './SaveTabsView';
import { SettingsView, ViewPrefsProvider, type ViewPrefs } from './SettingsView';
import { SheetHeader } from './Sheet';
import { ShortcutsView, useShortcuts } from './ShortcutsView';
import { KIND_ORDER, TYPE_ICONS, Unlock, VaultSections, fillNotice, hasLoginFillValues, typeLabel as kindLabel, useVault, type OpenMenu } from './VaultView';
import { VaultItemView } from './VaultItemView';
import { PasskeyPrompt } from './PasskeyView';
import { clippable } from '../../src/clipping';
import type { BackgroundMessage } from '../../src/messages';
import { hasIdentityFillValues, type FillOutcome } from '../../src/fill/types';
import { clearPopupDraft, clearPopupView, entryDraftHash, isVaultOnlyView, readPopupDraft, readPopupQuery, readPopupView, writePopupQuery, writePopupView, type CardFormDraft, type IdentityFormDraft, type LoginFormDraft, type PopupDraft, type SavedPopupView, type SshFormDraft } from '../../src/draft';
import { passkeysReleased } from '../../src/passkeyRelease';
import { isPendingItem, pendingHoldsPasskey } from '../../src/pending';
import type { CardCopyEntry, IdentityCopyEntry, LoginCopyEntry, SshKeyCopyEntry } from '@notes/shared/extension';

async function readAddLoginPrefillDraft(pageUrl: string, targetTabId: number | null): Promise<LoginFormDraft | undefined> {
  if (targetTabId == null) return undefined;
  const prefill = (await browser.runtime
    .sendMessage({ type: 'getAddLoginPrefill', tabId: targetTabId } satisfies BackgroundMessage)
    .catch(() => null)) as { username?: string; password?: string } | null | undefined;
  if (!prefill || (!prefill.username && !prefill.password)) return undefined;
  return {
    name: displayHost(pageUrl),
    site: originOf(pageUrl) ?? '',
    extraSites: [],
    username: prefill.username ?? '',
    password: prefill.password ?? '',
    totp: '',
    customFields: [],
    notes: '',
    pinned: false,
    folderId: null,
    tags: [],
    tagDraft: '',
  };
}

/** The passkey request this popup was opened for (passkeys.md section 5.4):
 *  by its id in the address, never through the one-slot route. */
const PASSKEY_REQUEST = passkeysReleased() ? new URLSearchParams(location.search).get('passkey') : null;

/** Opened as a small window of its own (`openPopupWindow` in the background),
 *  which stays open while the person moves on in the browser. */
const AS_WINDOW = new URLSearchParams(location.search).get('window') === '1';

/** In-popup shortcut for Add login, matching the extension's Alt+Shift+<letter> family. */
const ADD_LOGIN_KEY: readonly KeyBinding[] = [{ alt: true, shift: true, key: 'a', optionWhileTyping: true }];

type View =
  | { kind: 'main' }
  | { kind: 'settings' }
  | { kind: 'biometric' }
  | { kind: 'generator'; tab?: GeneratorTab }
  | { kind: 'viewItem'; itemId: string }
  | { kind: 'addLogin'; draft?: LoginFormDraft }
  | { kind: 'editLogin'; login: LoginCopyEntry; returnTo?: string; draft?: LoginFormDraft }
  | { kind: 'addCard'; draft?: CardFormDraft }
  | { kind: 'editCard'; card: CardCopyEntry; returnTo?: string; draft?: CardFormDraft }
  | { kind: 'addIdentity'; draft?: IdentityFormDraft }
  | { kind: 'editIdentity'; identity: IdentityCopyEntry; returnTo?: string; draft?: IdentityFormDraft }
  | { kind: 'addSsh'; draft?: SshFormDraft }
  | { kind: 'editSsh'; ssh: SshKeyCopyEntry; returnTo?: string; draft?: SshFormDraft }
  | { kind: 'note'; start?: string }
  | { kind: 'saveTabs'; onlyHighlighted?: boolean }
  | { kind: 'shortcuts' }
  | { kind: 'changeSecret' };

function toSavedPopupView(view: View): SavedPopupView {
  switch (view.kind) {
    case 'editLogin':
      return { kind: 'editLogin', itemId: view.login.item, ...(view.returnTo ? { returnTo: view.returnTo } : {}) };
    case 'editCard':
      return { kind: 'editCard', itemId: view.card.item, ...(view.returnTo ? { returnTo: view.returnTo } : {}) };
    case 'editIdentity':
      return { kind: 'editIdentity', itemId: view.identity.item, ...(view.returnTo ? { returnTo: view.returnTo } : {}) };
    case 'editSsh':
      return { kind: 'editSsh', itemId: view.ssh.item, ...(view.returnTo ? { returnTo: view.returnTo } : {}) };
    case 'generator':
      return { kind: 'generator', ...(view.tab ? { tab: view.tab } : {}) };
    case 'saveTabs':
      return { kind: 'saveTabs', ...(view.onlyHighlighted ? { onlyHighlighted: true } : {}) };
    case 'viewItem':
      return { kind: 'viewItem', itemId: view.itemId };
    case 'addLogin':
    case 'addCard':
    case 'addIdentity':
    case 'addSsh':
    case 'note':
    case 'main':
    case 'settings':
    case 'shortcuts':
    case 'biometric':
    case 'changeSecret':
      return { kind: view.kind };
  }
}


function openHomepage(e: MouseEvent<HTMLAnchorElement>) {
  e.preventDefault();
  void browser.tabs.create({ url: HOME_URL });
}

/** The logo and the app's two-tone wordmark, at the start of every header:
 *  28 px, near the Add button's height, linking to privacynotes.app. */
function HeaderBrand() {
  return (
    <HoverLabel label="privacynotes.app" position="below-start" className="min-w-0">
      <a
        href={HOME_URL}
        target="_blank"
        rel="noopener noreferrer"
        onClick={openHomepage}
        className="flex min-w-0 items-center gap-2 py-1 text-body truncate rounded transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pn-accent"
      >
        <img src="/icon/48.png" alt="" className="w-7 h-7 rounded shrink-0" />
        <Brand />
      </a>
    </HoverLabel>
  );
}

export function App() {
  const { t } = useTranslation('extension');
  const [connection, setConnection] = useState<Connection | null | undefined>(undefined);
  const [view, setView] = useState<View>({ kind: 'main' });
  const [tab, setTab] = useState<PopupTab>('clip');
  const [url, setUrl] = useState('');
  const [openTabCount, setOpenTabCount] = useState(0);
  /** The tab a fill goes to: the one this window was opened for. */
  const [tabId, setTabId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [viewPrefs, setViewPrefs] = useState<ViewPrefs>({ showTotp: true, totpBar: true, favicons: true, clearClipboard: CLEAR_CLIPBOARD_DEFAULT });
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
  // Spec: docs/internal/plans/click-to-fill.md (section 6, the tab)
  useEffect(() => {
    if (!AS_WINDOW || PASSKEY_REQUEST) return;
    let ownWindow: number | undefined;
    void browser.windows.getCurrent().then((w) => { ownWindow = w.id; }).catch(() => undefined);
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
      void browser.tabs.get(id).then((tab) => show(id, tab.url ?? '')).catch(() => undefined);
    };
    browser.tabs.onUpdated.addListener(updated);
    browser.tabs.onActivated.addListener(activated);
    return () => {
      browser.tabs.onUpdated.removeListener(updated);
      browser.tabs.onActivated.removeListener(activated);
    };
  }, []);
  const searchRef = useRef<HTMLInputElement>(null);
  const wasUnlockedRef = useRef(false);
  /** True on a fresh popup open; flipped false after the first auto-prompt or
   *  when the vault locks during this popup session, so canceling Touch ID or
   *  clicking Lock never re-prompts in a loop (matches Bitwarden). */
  const allowBioAutoPromptRef = useRef(true);
  const menu = useRoomyMenu();
  const vault = useVault(!!connection?.logins);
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
  const editLocked = (view.kind === 'viewItem' || view.kind === 'editLogin' || view.kind === 'editCard' || view.kind === 'editIdentity' || view.kind === 'editSsh' || view.kind === 'changeSecret') && vault.unlocked !== true;
  useEffect(() => {
    if (vault.unlocked === true) {
      wasUnlockedRef.current = true;
      return;
    }
    if (vault.unlocked === false && wasUnlockedRef.current) {
      wasUnlockedRef.current = false;
      void clearPopupDraft();
      setQuery('');
      void writePopupQuery('');
      if (view.kind === 'addLogin' || view.kind === 'addCard' || view.kind === 'addIdentity' || view.kind === 'addSsh') {
        setView({ kind: 'main' });
      }
    }
  }, [vault.unlocked, view.kind]);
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
    if (pendingVaultView.kind === 'addLogin' || pendingVaultView.kind === 'addCard' || pendingVaultView.kind === 'addIdentity' || pendingVaultView.kind === 'addSsh' || pendingVaultView.kind === 'changeSecret') {
      setPendingVaultView(null);
      setView({ kind: pendingVaultView.kind });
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
      setTypeFilter(prefs.typeFilter);
      setOfferPasskeys(prefs.offerPasskeys);
      setBiometricAutoPrompt(prefs.biometricAutoPrompt);
      setOrganizeOpen(prefs.organizeOpen);
      setProKnown(pro);
      setViewPrefs({ showTotp: prefs.showTotp, totpBar: prefs.totpBar, favicons: prefs.favicons, clearClipboard: prefs.clearClipboard });
      setLockAfter(prefs.lockAfter);
      setInlineMenu(prefs.inlineMenu);
      setAutofillOnPageLoad(prefs.autofillOnPageLoad);
      setAskToSaveLogins(prefs.askToSaveLogins);
      setAskToUpdatePasswords(prefs.askToUpdatePasswords);
      setCopyTotpOnFill(prefs.copyTotpOnFill);
      setNeverSaveDomains(prefs.neverSaveDomains);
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
        const tabs = await browser.tabs.query({ active: true }).catch(() => []);
        resolvedTabId = tabs.find((x) => x.url === shown)?.id ?? null;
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
          const targetId = resolvedTabId ?? active?.id ?? null;
          const prefillDraft = await readAddLoginPrefillDraft(shown, targetId);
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
        } else if (savedView.kind === 'biometric' && c.logins) {
          setView({ kind: bioOn ? 'settings' : 'biometric' });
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
    // A page opened from Settings goes back to Settings (owner, 2026-11-11).
    if (view.kind === 'changeSecret' || view.kind === 'shortcuts' || view.kind === 'biometric') return setView({ kind: 'settings' });
    if ((view.kind === 'editLogin' || view.kind === 'editCard' || view.kind === 'editIdentity' || view.kind === 'editSsh') && view.returnTo) {
      void clearPopupDraft();
      return setView({ kind: 'viewItem', itemId: view.returnTo });
    }
    if (view.kind !== 'main') {
      void clearPopupDraft();
      return setView({ kind: 'main' });
    }
    window.close();
  }, connection != null);

  const openMenu: OpenMenu = (e, items) => menu.open({ clientX: e.clientX, clientY: e.clientY, preventDefault() {}, stopPropagation() {} }, items);
  const openUnder = (el: HTMLElement | null, items: ContextMenuItem[]) => {
    const r = el?.getBoundingClientRect();
    if (!r) return;
    // The menu's end edge sits at the button's end edge: its left edge in a
    // right-to-left page.
    const end = document.documentElement.dir === 'rtl' ? r.left : r.right;
    menu.open({ clientX: end, clientY: r.bottom + 4, preventDefault() {}, stopPropagation() {} }, items, true, undefined, true);
  };

  // The vault's search takes the keyboard whenever it shows: when the popup
  // opens on the Vault tab, after an unlock, after a sheet and on a switch to
  // the tab, so a person can type at once (Bitwarden; owner, 2026-11-12).
  // Locked, the PIN field has it instead.
  const searchShown = !!connection?.logins && view.kind === 'main' && vault.unlocked === true && (!connection.clips || tab === 'vault');
  useEffect(() => {
    if (searchShown) requestAnimationFrame(() => searchRef.current?.focus());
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
  // settings that need no account (owner, 2026-11-11).
  if (!connection) {
    const toMain = () => setView({ kind: 'main' });
    onKey.current = (e) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      const typing = !!el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
      if (matchesKey(e, APP_KEYS.openSettings, typing)) {
        e.preventDefault();
        setView({ kind: 'settings' });
      }
    };
    return (
      <div className="flex flex-1 flex-col">
        {view.kind === 'settings' ? (
          <>
            <SheetHeader title={t('notes:footer.settings')} onBack={toMain} />
            <SettingsView prefs={viewPrefs} onChange={changeView} onShortcuts={() => setView({ kind: 'shortcuts' })} />
          </>
        ) : view.kind === 'shortcuts' ? (
          <>
            <SheetHeader title={t('common:palette.commands.help')} onBack={() => setView({ kind: 'settings' })} />
            <ShortcutsView />
          </>
        ) : (
          <>
            <header className="flex items-center gap-2 px-3 py-2 border-b border-divider bg-surface-0">
              <HeaderBrand />
              <span className="flex-1" />
              <IconButton label={t('connect.help')} position="below" onClick={() => void browser.tabs.create({ url: HELP_URL })}>
                <Question aria-hidden="true" />
              </IconButton>
              <IconButton label={t('notes:footer.settings')} keys={keyText('openSettings')} position="below-end" onClick={() => setView({ kind: 'settings' })}>
                <GearSix aria-hidden="true" />
              </IconButton>
            </header>
            <ConnectView
              onConnected={(c, note) => {
                setConnection(c);
                setUnlockingFromOrganize(false);
                void knownPro().then(setProKnown);
                notices.notify({ title: t('connect.connected'), detail: note ?? (c.logins && c.clips ? t('connect.connectedBoth') : c.logins ? t('notes:vaultFilter.logins') : t('connect.connectedClips')) });
              }}
            />
          </>
        )}
      </div>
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
  // and search (/), shown in the tooltips as the app shows them (owner, 2026-11-11).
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
  // The site's logins, the same count as the toolbar badge; none while locked.
  const siteLogins = unlocked && url ? matchLogins(loginsOf(vault.entries), url).length : 0;
  const backFrom = (notice: Notice | null, returnTo?: string) => {
    if (notice) notices.notify(notice);
    setView(returnTo ? { kind: 'viewItem', itemId: returnTo } : { kind: 'main' });
  };
  const viewedEntry = view.kind === 'viewItem'
    ? vault.entries.find((e): e is LoginCopyEntry | CardCopyEntry | IdentityCopyEntry | SshKeyCopyEntry => e.item === view.itemId && e.kind !== 'bookmark') ?? null
    : null;
  const fillFromView = async (item: string, kind: 'login' | 'identity' = 'login', allowDomainMismatch = false): Promise<void> => {
    if (tabId == null || !clippable(url) || Date.now() < settleUntil) return;
    const message: BackgroundMessage = allowDomainMismatch
      ? { type: 'fill', item, tabId, pageUrl: url, allowDomainMismatch: true }
      : { type: 'fill', item, tabId, pageUrl: url };
    const outcome = (await browser.runtime.sendMessage(message).catch(() => 'nothing')) as FillOutcome | null;
    if (outcome === 'filled' || outcome === 'waiting') return window.close();
    if (outcome === 'locked') return void (await vault.lock());
    notices.notify(fillNotice(outcome ?? 'nothing', t, kind));
  };

  const typeLabel = (f: TypeFilter) => kindLabel(f, t);
  const typeItems = (): ContextMenuItem[] =>
    (['all', ...KIND_ORDER] as const).flatMap((f, i): ContextMenuItem[] => {
      const Glyph = TYPE_ICONS[f];
      const row: ContextMenuItem = {
        label: typeLabel(f),
        icon: <Glyph />,
        checked: typeFilter === f,
        onSelect: () => {
          setTypeFilter(f);
          void writePrefs({ typeFilter: f });
        },
      };
      return i === 1 ? [{ type: 'separator' }, row] : [row];
    });
  // The app's own timeout words, where it has them.
  const lockLabel = (c: LockAfter) =>
    c === 'system' ? t('logins.lockSystem') : c === 'restart' ? t('security:timeout.browserRestart') : t(`security:timeout.${c < 3600 ? `min${c / 60}` : `hour${c / 3600}`}`);
  const lockItems = (): ContextMenuItem[] =>
    LOCK_CHOICES.flatMap((c, i): ContextMenuItem[] => {
      const row: ContextMenuItem = {
        label: lockLabel(c),
        checked: lockAfter === c,
        onSelect: () => {
          setLockAfter(c);
          void writePrefs({ lockAfter: c });
        },
      };
      return i === 6 ? [{ type: 'separator' }, row] : [row];
    });
  const clearLabel = (c: ClearClipboardAfter) =>
    c === 0
      ? t('security:twoFactor.offBadge')
      : t(`security:timeout.${c < 60 ? `sec${c}` : `min${c / 60}`}`);
  const clearItems = (): ContextMenuItem[] =>
    CLEAR_CLIPBOARD_CHOICES.flatMap((c, i): ContextMenuItem[] => {
      const row: ContextMenuItem = {
        label: clearLabel(c),
        checked: viewPrefs.clearClipboard === c,
        onSelect: () => changeView({ clearClipboard: c }),
      };
      return i === 1 ? [{ type: 'separator' }, row] : [row];
    });

  const inlineMenuLabel = (m: InlineMenuMode) =>
    m === 'focus' ? t('settings.inlineMenuFocus') : m === 'click' ? t('settings.inlineMenuClick') : t('security:twoFactor.offBadge');
  const inlineMenuItems = (): ContextMenuItem[] =>
    INLINE_MENU_CHOICES.map((m): ContextMenuItem => ({
      label: inlineMenuLabel(m),
      checked: inlineMenu === m,
      onSelect: () => {
        setInlineMenu(m);
        void writePrefs({ inlineMenu: m });
      },
    }));

  const addItems = (): ContextMenuItem[] => {
    const items: ContextMenuItem[] = [];
    if (connection.logins) {
      items.push(
        {
          label: t('notes:newMenu.login'),
          icon: <GlobeSimple />,
          shortcut: keys['add-login'] || bindingKeyText(ADD_LOGIN_KEY[0]!),
          onSelect: () => {
            void readAddLoginPrefillDraft(url, tabId).then((prefillDraft) => {
              setView(prefillDraft ? { kind: 'addLogin', draft: prefillDraft } : { kind: 'addLogin' });
            });
          },
        },
        { label: t('shell:vaultItem.badgeCard'), icon: <CreditCard />, onSelect: () => setView({ kind: 'addCard' }) },
        { label: t('shell:vaultItem.badgeIdentity'), icon: <IdentificationCard />, onSelect: () => setView({ kind: 'addIdentity' }) },
        { label: t('shell:vaultItem.badgeSshKey'), icon: <Key />, onSelect: () => setView({ kind: 'addSsh' }) },
      );
    }
    if (connection.logins && connection.clips) items.push({ type: 'separator' });
    if (connection.clips) {
      items.push(
        { label: t('notes:newMenu.note'), icon: <NotePencil />, shortcut: keys['new-note'] || keyText('newNote'), onSelect: () => setView({ kind: 'note' }) },
        { label: t('menu.saveOpenTabs'), icon: <Browsers />, shortcut: keys['save-tabs'], onSelect: () => setView({ kind: 'saveTabs' }) },
      );
    }
    return items;
  };

  const inlineTabs = bothTabs && (
    <div role="group" aria-label={t('tabs.label')} className={`${SETTINGS_TRACK} !p-0.5 !gap-0.5 border border-divider/70 min-w-0 shrink overflow-hidden`}>
      <button
        type="button"
        aria-pressed={shownTab === 'clip'}
        onClick={() => pickTab('clip')}
        className={`${settingsSegClass(shownTab === 'clip')} !flex-[0_1_auto] !px-2 !py-1 inline-flex items-center justify-center gap-1 min-w-0 whitespace-nowrap`}
      >
        <Scissors aria-hidden="true" className="shrink-0" />
        <span className="truncate">{t('tabs.clip')}</span>
      </button>
      <button
        type="button"
        aria-pressed={shownTab === 'vault'}
        onClick={() => pickTab('vault')}
        className={`${settingsSegClass(shownTab === 'vault')} !flex-[0_1_auto] !px-2 !py-1 inline-flex items-center justify-center gap-1 min-w-0 whitespace-nowrap`}
      >
        <LockSimple aria-hidden="true" className="shrink-0" />
        <span className="truncate">{t('shell:tagsRail.vault')}</span>
        {siteLogins > 0 && <span className="shrink-0"><Badge tone="info">{siteLogins.toLocaleString()}</Badge></span>}
      </button>
    </div>
  );

  const searchRow = (
    <div
      className="flex items-center gap-2 px-3 py-2.5 border-b border-divider bg-surface-0"
      // Locked, the search is a door to the PIN.
      onFocusCapture={(e) => {
        if (e.target instanceof HTMLInputElement) setSearchFocused(true);
        if (!unlocked && e.target instanceof HTMLInputElement) {
          e.target.blur();
          setSearchFocused(false);
          setFocusNonce((n) => n + 1);
        }
      }}
      onBlurCapture={(e) => {
        if (e.target instanceof HTMLInputElement) setSearchFocused(false);
      }}
    >
      <HoverLabel
        label={t('vault.search')}
        keys={keyText('focusSearch')}
        position="below"
        disabled={!unlocked || searchFocused || query.length > 0}
        className="flex-1 min-w-0"
      >
        <ListSearchInput
          value={query}
          onChange={setQuery}
          inputRef={searchRef}
          placeholder={!unlocked ? t('vault.unlockToSearch') : typeFilter === 'all' ? t('vault.search') : t('vault.searchKind', { kind: typeLabel(typeFilter).toLowerCase() })}
          ariaLabel={t('vault.search')}
        />
      </HoverLabel>
      <Button icon={<CaretDown aria-hidden="true" />} onClick={(e) => openUnder(e.currentTarget, typeItems())} aria-haspopup="menu" className="shrink-0 max-w-[45%] bg-surface-2 shadow-xs">
        <span className="truncate">{typeLabel(typeFilter)}</span>
      </Button>
    </div>
  );

  const main = (
    <>
      {/* The header, the tabs and the search stay put while the vault scrolls (Bitwarden). */}
      {/* z-[60]: over a row's tooltip (56, style.css) while the list scrolls under it, under a menu (z-[1000]). */}
      {/* Its height goes to --pn-head, where a vault group's heading sticks. */}
      <div ref={(el) => void (el && document.body.style.setProperty('--pn-head', `${el.offsetHeight}px`))} className="sticky top-0 z-[60] bg-surface-0">
        <header className="flex items-center gap-1.5 px-2.5 py-2 border-b border-divider bg-surface-0">
          {bothTabs ? (
            <>
              <HoverLabel label="privacynotes.app" position="below-start" className="shrink-0">
                <a
                  href={HOME_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={openHomepage}
                  aria-label={t('notes:settings.groupBrand')}
                  className="flex items-center rounded transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pn-accent"
                >
                  <img src="/icon/48.png" alt="" className="w-6 h-6 rounded" />
                </a>
              </HoverLabel>
              {inlineTabs}
            </>
          ) : (
            <HeaderBrand />
          )}
          <div className="ms-auto flex items-center gap-1 min-w-0 shrink-0">
            {/* Compact "+ v" icon dropdown with HoverLabel so Clip/Vault tabs stay untruncated in every language. */}
            {(connection.logins || connection.clips) && (
              <HoverLabel label={t('common:actions.add')} position="below" className="shrink-0">
                <Button
                  action="add"
                  aria-label={t('common:actions.add')}
                  aria-haspopup="menu"
                  onClick={(e) => openUnder(e.currentTarget, addItems())}
                  className="!px-2 !py-1.5 !gap-0.5"
                >
                  <CaretDown aria-hidden="true" className="shrink-0" />
                </Button>
              </HoverLabel>
            )}
            {(connection.clips || connection.logins) && (
              <span aria-hidden="true" className="h-4 w-px bg-divider mx-0.5 shrink-0" />
            )}
            {/* Lock and Settings sit in the header with the generator; the
                footer is only the home of a message (owner, 2026-11-11). */}
            <div className="flex items-center shrink-0">
              {connection.logins && unlocked && (
                <IconButton label={t('logins.lock')} keys={keys['lock-vault']} position="below" onClick={() => void lockVault()}>
                  <LockSimple aria-hidden="true" />
                </IconButton>
              )}
              <IconButton label={t('auth:loginForm.generatePassword')} keys={keys['generate-password']} position="below" onClick={() => setView({ kind: 'generator' })}>
                <Password aria-hidden="true" />
              </IconButton>
              <IconButton label={t('notes:footer.settings')} keys={keyText('openSettings')} position="below-end" onClick={() => setView({ kind: 'settings' })}>
                <GearSix aria-hidden="true" />
              </IconButton>
            </div>
          </div>
        </header>
        {shownTab === 'vault' && searchRow}
      </div>
      <main className="flex-1">
        {shownTab === 'clip' ? (
          <div className="p-3">
            <ClipView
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
            menu={openMenu}
            onView={(entry) => setView({ kind: 'viewItem', itemId: entry.item })}
            onEdit={(login) => setView({ kind: 'editLogin', login })}
            onEditCard={(card) => setView({ kind: 'editCard', card })}
            onEditIdentity={(identity) => setView({ kind: 'editIdentity', identity })}
            onEditSsh={(ssh) => setView({ kind: 'editSsh', ssh })}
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
        {view.kind === 'changeSecret' && !editLocked ? (
          <ChangeSecretView
            connection={connection}
            onBack={() => setView({ kind: 'settings' })}
            onChanged={(c) => {
              setConnection(c);
              setView({ kind: 'settings' });
            }}
          />
        ) : view.kind === 'settings' ? (
          <>
            <SheetHeader title={t('notes:footer.settings')} onBack={() => setView({ kind: 'main' })} />
            <SettingsView
              prefs={viewPrefs}
              onChange={changeView}
              vault={connection.logins ? {
                lockLabel: lockLabel(lockAfter),
                openLock: (el) => openUnder(el, lockItems()),
                clearLabel: clearLabel(viewPrefs.clearClipboard),
                openClear: (el) => openUnder(el, clearItems()),
                inlineMenu: {
                  label: inlineMenuLabel(inlineMenu),
                  open: (el) => openUnder(el, inlineMenuItems()),
                },
                autofillOnPageLoad: {
                  on: autofillOnPageLoad,
                  set: (on) => {
                    setAutofillOnPageLoad(on);
                    void writePrefs({ autofillOnPageLoad: on });
                  },
                },
                // A new PIN or passcode needs the open vault: the server checks its ticket.
                biometric: bio.possible ? {
                  on: bio.on,
                  set: (on) => {
                    if (on) return setView({ kind: 'biometric' });
                    void forgetBiometric().then(() => {
                      setBio((b) => ({ ...b, on: false }));
                      notices.notify({ title: t('settings.biometricOff') });
                    });
                  },
                  autoPrompt: biometricAutoPrompt,
                  setAutoPrompt: (on) => {
                    setBiometricAutoPrompt(on);
                    void writePrefs({ biometricAutoPrompt: on });
                  },
                } : undefined,
                // "Offer passkeys" (P29), under biometric unlock, while the switch is on.
                passkeys: passkeysReleased() ? {
                  on: offerPasskeys,
                  set: (on) => {
                    setOfferPasskeys(on);
                    void writePrefs({ offerPasskeys: on });
                  },
                } : undefined,
                askToSave: {
                  on: askToSaveLogins,
                  set: (on) => {
                    setAskToSaveLogins(on);
                    void writePrefs({ askToSaveLogins: on });
                  },
                },
                askToUpdate: {
                  on: askToUpdatePasswords,
                  set: (on) => {
                    setAskToUpdatePasswords(on);
                    void writePrefs({ askToUpdatePasswords: on });
                  },
                },
                copyTotp: {
                  on: copyTotpOnFill,
                  set: (on) => {
                    setCopyTotpOnFill(on);
                    void writePrefs({ copyTotpOnFill: on });
                  },
                },
                neverSave: {
                  domains: neverSaveDomains,
                  remove: (domain) => {
                    const next = neverSaveDomains.filter((d) => d !== domain);
                    setNeverSaveDomains(next);
                    void writePrefs({ neverSaveDomains: next });
                  },
                },
                changeSecret: unlocked ? {
                  label: connection.secretKind === 'passcode' ? t('changeSecret.titlePasscode') : t('changeSecret.titlePin'),
                  open: () => setView({ kind: 'changeSecret' }),
                } : undefined,
              } : undefined}
              onShortcuts={() => setView({ kind: 'shortcuts' })}
              disconnectLoses={pendingPasskey}
              onDisconnect={() => disconnect(connection).then(() => {
                setConnection(null);
                setUnlockingFromOrganize(false);
                setProKnown(null);
                setOrganizeOpen(false);
                setView({ kind: 'main' });
              })}
            />
          </>
        ) : view.kind === 'biometric' ? (
          <>
            <SheetHeader title={t('settings.biometric')} onBack={() => setView({ kind: 'settings' })} />
            <BiometricView
              connection={connection}
              onDone={() => {
                setBio((b) => ({ ...b, on: true }));
                notices.notify({ title: t('biometric.enrolledHere') });
                setView({ kind: 'settings' });
              }}
            />
          </>
        ) : view.kind === 'shortcuts' ? (
          <>
            <SheetHeader title={t('common:palette.commands.help')} onBack={() => setView({ kind: 'settings' })} />
            <ShortcutsView />
          </>
        ) : view.kind === 'generator' ? (
          <StandaloneGenerator
            siteHint={url}
            syncedAlias={unlocked && vault.loaded ? { email: vault.organizer?.aliasEmail, domain: vault.organizer?.aliasDomain } : undefined}
            pro={unlocked && vault.loaded ? vault.pro : proKnown === true}
            initialTab={view.tab}
            onTabChange={(nextTab) => setView((prev) => (prev.kind === 'generator' && prev.tab !== nextTab ? { kind: 'generator', tab: nextTab } : prev))}
            onBack={() => setView({ kind: 'main' })}
          />
        ) : view.kind === 'note' ? (
          <NoteView start={view.start} organize={organize} onDone={backFrom} />
        ) : view.kind === 'saveTabs' ? (
          <SaveTabsView
            bookmarks={unlocked ? bookmarksOf(vault.entries) : []}
            organize={organize}
            onlyHighlighted={view.onlyHighlighted}
            onDone={backFrom}
          />
        ) : view.kind === 'viewItem' && !editLocked && viewedEntry ? (
          <VaultItemView
            entry={viewedEntry}
            canFill={
              tabId != null && clippable(url) && (
                (viewedEntry.kind === 'login' && hasLoginFillValues(viewedEntry)) ||
                (viewedEntry.kind === 'identity' && hasIdentityFillValues(viewedEntry))
              )
            }
            domainMismatch={viewedEntry.kind === 'login' && loginMatchTier(viewedEntry, url) === 0}
            pageUrl={url}
            // The key takes only the site's own logins (match.ts).
            fillKeys={viewedEntry.kind === 'login' && loginMatchTier(viewedEntry, url) >= SAME_SITE_TIER ? keys['copy-login'] : undefined}
            pendingState={vault.pendingStates[viewedEntry.item]}
            pulling={vault.pulling}
            onRefresh={vault.refresh}
            onFill={
              viewedEntry.kind === 'login' || viewedEntry.kind === 'identity'
                ? (allowDomainMismatch = false) => fillFromView(viewedEntry.item, viewedEntry.kind, allowDomainMismatch)
                : undefined
            }
            onEdit={
              isPendingItem(viewedEntry.item)
                ? undefined
                : () => {
                    if (viewedEntry.kind === 'login') setView({ kind: 'editLogin', login: viewedEntry, returnTo: viewedEntry.item });
                    else if (viewedEntry.kind === 'card') setView({ kind: 'editCard', card: viewedEntry, returnTo: viewedEntry.item });
                    else if (viewedEntry.kind === 'identity') setView({ kind: 'editIdentity', identity: viewedEntry, returnTo: viewedEntry.item });
                    else setView({ kind: 'editSsh', ssh: viewedEntry, returnTo: viewedEntry.item });
                  }
            }
            onBack={() => setView({ kind: 'main' })}
            onLock={lockVault}
          />
        ) : view.kind === 'addLogin' ? (
          <AddLoginView
            url={url}
            logins={loginsOf(vault.entries)}
            pro={pro}
            organize={organize}
            syncedAlias={unlocked && vault.loaded ? { email: vault.organizer?.aliasEmail, domain: vault.organizer?.aliasDomain } : undefined}
            persistDraft={unlocked}
            initialDraft={view.draft}
            onDone={backFrom}
          />
        ) : view.kind === 'editLogin' && !editLocked ? (
          <AddLoginView
            url={url}
            logins={loginsOf(vault.entries)}
            pro={vault.pro}
            syncedAlias={unlocked && vault.loaded ? { email: vault.organizer?.aliasEmail, domain: vault.organizer?.aliasDomain } : undefined}
            persistDraft={unlocked}
            initialDraft={view.draft}
            returnTo={view.returnTo}
            onDone={(n) => backFrom(n, view.returnTo)}
            edit={view.login}
          />
        ) : view.kind === 'addCard' ? (
          <AddCardView organize={organize} persistDraft={unlocked} initialDraft={view.draft} onDone={backFrom} />
        ) : view.kind === 'editCard' && !editLocked ? (
          <AddCardView persistDraft={unlocked} initialDraft={view.draft} returnTo={view.returnTo} onDone={(n) => backFrom(n, view.returnTo)} edit={view.card} />
        ) : view.kind === 'addIdentity' ? (
          <AddIdentityView
            pro={pro}
            syncedAlias={unlocked && vault.loaded ? { email: vault.organizer?.aliasEmail, domain: vault.organizer?.aliasDomain } : undefined}
            organize={organize}
            persistDraft={unlocked}
            initialDraft={view.draft}
            onDone={backFrom}
          />
        ) : view.kind === 'editIdentity' && !editLocked ? (
          <AddIdentityView
            pro={vault.pro}
            syncedAlias={unlocked && vault.loaded ? { email: vault.organizer?.aliasEmail, domain: vault.organizer?.aliasDomain } : undefined}
            persistDraft={unlocked}
            initialDraft={view.draft}
            returnTo={view.returnTo}
            onDone={(n) => backFrom(n, view.returnTo)}
            edit={view.identity}
          />
        ) : view.kind === 'addSsh' ? (
          <AddSshKeyView organize={organize} persistDraft={unlocked} initialDraft={view.draft} onDone={backFrom} />
        ) : view.kind === 'editSsh' && !editLocked ? (
          <AddSshKeyView persistDraft={unlocked} initialDraft={view.draft} returnTo={view.returnTo} onDone={(n) => backFrom(n, view.returnTo)} edit={view.ssh} />
        ) : (
          main
        )}
        </div>
        {/* The footer shows only a message, under the screen: the popup grows
            by its height while it shows. */}
        {notices.shown && <Footer notice={notices.shown} onGone={notices.clear} />}
        <ContextMenu state={menu.state} onClose={menu.close} />
      </div>
      </ViewPrefsProvider>
    </NotifyProvider>
  );
}

function StandaloneGenerator({ siteHint, syncedAlias, pro, initialTab, onTabChange, onBack }: {
  siteHint: string;
  syncedAlias?: { email?: string; domain?: string };
  pro: boolean;
  initialTab?: GeneratorTab;
  onTabChange?: (tab: GeneratorTab) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation('extension');
  const [tab, setTab] = useState<GeneratorTab>(initialTab ?? 'password');
  const TabIcon = GENERATOR_TAB_ICONS[tab];
  return (
    <>
      <SheetHeader
        icon={<TabIcon />}
        title={t(GENERATOR_TAB_TITLES[tab])}
        onBack={onBack}
      />
      <GeneratorView
        siteHint={siteHint}
        syncedAlias={syncedAlias}
        pro={pro}
        initialMode={initialTab}
        onTabChange={(nextTab) => {
          setTab(nextTab);
          onTabChange?.(nextTab);
        }}
      />
    </>
  );
}
