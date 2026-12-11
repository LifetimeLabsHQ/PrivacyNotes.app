import type { Dispatch, MouseEvent, RefObject, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { browser } from 'wxt/browser';
import { Browsers, CaretDown, CreditCard, GearSix, IdentificationCard, Key, LockSimple, NotePencil, Password, Question, Scissors, Terminal } from '@web/icons';
import { Button, IconButton } from '@web/ui/Button';
import { HoverLabel } from '@web/HoverLabel';
import { Badge } from '@web/ui/feedback';
import { ListSearchInput } from '@web/ListSearchInput';
import type { ContextMenuItem } from '@web/ContextMenu';
import { bindingKeyText, keyText } from '@web/shortcutMatch';
import { SETTINGS_TRACK, settingsSegClass } from '@web/settingsUI';
import { Brand } from '@web/Brand';
import type { Connection } from '../connection';
import { writePrefs, type PopupTab, type TypeFilter } from '../prefs';
import type { Shortcuts } from '../shortcuts';
import { HELP_URL, HOME_URL } from '../config';
import { ADD_LOGIN_KEY, readAddLoginPrefillDraft, type PopupView } from './popupViewState';
import { ConnectView } from '../../entrypoints/popup/ConnectView';
import { SettingsView, type ViewPrefs } from '../../entrypoints/popup/SettingsView';
import { SheetHeader } from '../../entrypoints/popup/Sheet';
import { ShortcutsView } from '../../entrypoints/popup/ShortcutsView';
import { KIND_ORDER, TYPE_ICONS, typeLabel as kindLabel } from '../../entrypoints/popup/VaultView';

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

export function DisconnectedShell({ view, setView, viewPrefs, changeView, onConnected }: {
  view: PopupView;
  setView: Dispatch<SetStateAction<PopupView>>;
  viewPrefs: ViewPrefs;
  changeView: (patch: Partial<ViewPrefs>) => void;
  onConnected: (c: Connection, note?: string) => void;
}) {
  const { t } = useTranslation('extension');
  const toMain = () => setView({ kind: 'main' });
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
          <ConnectView onConnected={onConnected} />
        </>
      )}
    </div>
  );
}

export function PopupMainHeader({ connection, bothTabs, shownTab, siteLogins, unlocked, keys, query, setQuery, typeFilter, setTypeFilter, url, tabId, searchRef, searchFocused, setSearchFocused, setFocusNonce, openUnder, pickTab, setView, lockVault }: {
  connection: Connection;
  bothTabs: boolean;
  shownTab: PopupTab;
  siteLogins: number;
  unlocked: boolean;
  keys: Shortcuts;
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
  typeFilter: TypeFilter;
  setTypeFilter: Dispatch<SetStateAction<TypeFilter>>;
  url: string;
  tabId: number | null;
  searchRef: RefObject<HTMLInputElement | null>;
  searchFocused: boolean;
  setSearchFocused: Dispatch<SetStateAction<boolean>>;
  setFocusNonce: Dispatch<SetStateAction<number>>;
  openUnder: (el: HTMLElement | null, items: ContextMenuItem[]) => void;
  pickTab: (next: PopupTab) => void;
  setView: Dispatch<SetStateAction<PopupView>>;
  lockVault: () => Promise<void>;
}) {
  const { t } = useTranslation('extension');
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
  const addItems = (): ContextMenuItem[] => {
    const items: ContextMenuItem[] = [];
    if (connection.logins) {
      items.push(
        {
          label: t('notes:newMenu.login'),
          icon: <Key />,
          shortcut: keys['add-login'] || bindingKeyText(ADD_LOGIN_KEY[0]!),
          onSelect: () => {
            void readAddLoginPrefillDraft(url, tabId).then((prefillDraft) => {
              setView(prefillDraft ? { kind: 'addLogin', draft: prefillDraft } : { kind: 'addLogin' });
            });
          },
        },
        { label: t('shell:vaultItem.badgeCard'), icon: <CreditCard />, onSelect: () => setView({ kind: 'addCard' }) },
        { label: t('shell:vaultItem.badgeIdentity'), icon: <IdentificationCard />, onSelect: () => setView({ kind: 'addIdentity' }) },
        { label: t('shell:vaultItem.badgeSshKey'), icon: <Terminal />, onSelect: () => setView({ kind: 'addSsh' }) },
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

  // The header, the tabs and the search stay put while the vault scrolls (Bitwarden).
  // z-[60]: over a row's tooltip (56, style.css) while the list scrolls under it, under a menu (z-[1000]).
  // Its height goes to --pn-head, where a vault group's heading sticks.
  return (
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
  );
}
