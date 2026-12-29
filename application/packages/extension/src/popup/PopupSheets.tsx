import { useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import type { CardCopyEntry, CustomCopyEntry, IdentityCopyEntry, LoginCopyEntry, SshKeyCopyEntry } from '@notes/shared/extension';
import type { ContextMenuItem } from '@web/ContextMenu';
import { GENERATOR_TAB_ICONS, GENERATOR_TAB_TITLES } from '@web/PasswordGeneratorPanel';
import type { GeneratorTab } from '@web/passwordGen';
import { forgetBiometric } from '../biometric';
import { clippable } from '../clipping';
import { disconnect, type Connection } from '../connection';
import { hasCardFillValues, hasIdentityFillValues } from '../fill/types';
import { bookmarksOf, loginMatchTier, loginsOf, SAME_SITE_TIER } from '../match';
import { normalizeNeverDomain } from '../notifyDecision';
import { passkeysReleased } from '../passkeyRelease';
import { CLEAR_CLIPBOARD_CHOICES, INLINE_MENU_CHOICES, LOCK_CHOICES, updateDomain, writePrefs, type ClearClipboardAfter, type InlineMenuMode, type LockAfter } from '../prefs';
import type { Shortcuts } from '../shortcuts';
import type { PopupView } from './popupViewState';
import { hasLoginFillValues, type Vault } from './vaultShared';
import { AddCardView } from '../../entrypoints/popup/AddCardView';
import { AddCustomView } from '../../entrypoints/popup/AddCustomView';
import { AddIdentityView } from '../../entrypoints/popup/AddIdentityView';
import { AddLoginView } from '../../entrypoints/popup/AddLoginView';
import { AddSshKeyView } from '../../entrypoints/popup/AddSshKeyView';
import { BiometricView } from '../../entrypoints/popup/BiometricView';
import { ChangeSecretView } from '../../entrypoints/popup/ChangeSecretView';
import type { OrganizeContext } from '../../entrypoints/popup/ClipView';
import { ExcludedSitesView } from '../../entrypoints/popup/ExcludedSitesView';
import type { Notice, useNotices } from '../../entrypoints/popup/Footer';
import { GeneratorView } from '../../entrypoints/popup/GeneratorView';
import { NoteView } from '../../entrypoints/popup/NoteView';
import { SaveTabsView } from '../../entrypoints/popup/SaveTabsView';
import { SettingsView, type ViewPrefs } from '../../entrypoints/popup/SettingsView';
import { SheetHeader } from '../../entrypoints/popup/Sheet';
import { ShortcutsView } from '../../entrypoints/popup/ShortcutsView';
import { VaultItemView } from '../../entrypoints/popup/VaultItemView';
import { VaultMoreView, type VaultMoreState } from '../../entrypoints/popup/VaultMoreView';

export function PopupSheets({ view, setView, editLocked, connection, setConnection, vault, url, tabId, keys, unlocked, pro, proKnown, organize, notices, backFrom, moreState, setMoreState, onBackFromMore, viewedEntry, fillFromView, lockVault, openUnder, viewPrefs, changeView, lockAfter, setLockAfter, inlineMenu, setInlineMenu, autofillOnPageLoad, setAutofillOnPageLoad, bio, setBio, biometricAutoPrompt, setBiometricAutoPrompt, offerPasskeys, setOfferPasskeys, askToSaveLogins, setAskToSaveLogins, askToUpdatePasswords, setAskToUpdatePasswords, copyTotpOnFill, setCopyTotpOnFill, neverSaveDomains, setNeverSaveDomains, excludedDomains, setExcludedDomains, pendingPasskey, setUnlockingFromOrganize, setProKnown, setOrganizeOpen, children }: {
  view: PopupView;
  setView: Dispatch<SetStateAction<PopupView>>;
  editLocked: boolean;
  connection: Connection;
  setConnection: Dispatch<SetStateAction<Connection | null | undefined>>;
  vault: Vault;
  url: string;
  tabId: number | null;
  keys: Shortcuts;
  unlocked: boolean;
  pro: boolean;
  proKnown: boolean | null;
  organize: OrganizeContext;
  notices: Pick<ReturnType<typeof useNotices>, 'notify'>;
  backFrom: (notice: Notice | null, returnTo?: string) => void;
  moreState: VaultMoreState;
  setMoreState: Dispatch<SetStateAction<VaultMoreState>>;
  onBackFromMore: () => void;
  viewedEntry: LoginCopyEntry | CardCopyEntry | IdentityCopyEntry | SshKeyCopyEntry | CustomCopyEntry | null;
  fillFromView: (item: string, kind?: 'login' | 'identity' | 'card', allowDomainMismatch?: boolean) => Promise<void>;
  lockVault: () => Promise<void>;
  openUnder: (el: HTMLElement | null, items: ContextMenuItem[]) => void;
  viewPrefs: ViewPrefs;
  changeView: (patch: Partial<ViewPrefs>) => void;
  lockAfter: LockAfter;
  setLockAfter: Dispatch<SetStateAction<LockAfter>>;
  inlineMenu: InlineMenuMode;
  setInlineMenu: Dispatch<SetStateAction<InlineMenuMode>>;
  autofillOnPageLoad: boolean;
  setAutofillOnPageLoad: Dispatch<SetStateAction<boolean>>;
  bio: { possible: boolean; on: boolean };
  setBio: Dispatch<SetStateAction<{ possible: boolean; on: boolean }>>;
  biometricAutoPrompt: boolean;
  setBiometricAutoPrompt: Dispatch<SetStateAction<boolean>>;
  offerPasskeys: boolean;
  setOfferPasskeys: Dispatch<SetStateAction<boolean>>;
  askToSaveLogins: boolean;
  setAskToSaveLogins: Dispatch<SetStateAction<boolean>>;
  askToUpdatePasswords: boolean;
  setAskToUpdatePasswords: Dispatch<SetStateAction<boolean>>;
  copyTotpOnFill: boolean;
  setCopyTotpOnFill: Dispatch<SetStateAction<boolean>>;
  neverSaveDomains: string[];
  setNeverSaveDomains: Dispatch<SetStateAction<string[]>>;
  excludedDomains: string[];
  setExcludedDomains: Dispatch<SetStateAction<string[]>>;
  pendingPasskey: boolean;
  setUnlockingFromOrganize: Dispatch<SetStateAction<boolean>>;
  setProKnown: Dispatch<SetStateAction<boolean | null>>;
  setOrganizeOpen: Dispatch<SetStateAction<boolean>>;
  children: ReactNode;
}) {
  const { t } = useTranslation('extension');
  // The app's own timeout words, where it has them.
  const lockLabel = (c: LockAfter) =>
    c === 'system' ? t('logins.lockSystem') : c === 'restart' ? t('security:timeout.browserRestart') : t(`security:timeout.${c < 3600 ? `min${c / 60}` : `hour${c / 3600}`}`);
  const lockItems = (): ContextMenuItem[] =>
    LOCK_CHOICES.flatMap((c): ContextMenuItem[] => {
      const row: ContextMenuItem = {
        label: lockLabel(c),
        checked: lockAfter === c,
        onSelect: () => {
          setLockAfter(c);
          void writePrefs({ lockAfter: c });
        },
      };
      return c === 'system' ? [{ type: 'separator' }, row] : [row];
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

  return (
    <>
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
            locked={connection.logins && !unlocked}
            vault={connection.logins && unlocked ? {
              spaces: vault.organizer?.spaces,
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
              excluded: {
                count: excludedDomains.length,
                open: () => setView({ kind: 'excludedSites' }),
              },
              neverSave: {
                domains: neverSaveDomains,
                remove: (domain) => {
                  const next = neverSaveDomains.filter((d) => d !== domain);
                  setNeverSaveDomains(next);
                  void updateDomain('neverSaveDomains', domain, false);
                },
              },
              changeSecret: {
                label: connection.secretKind === 'passcode' ? t('changeSecret.titlePasscode') : t('changeSecret.titlePin'),
                open: () => setView({ kind: 'changeSecret' }),
              },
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
      ) : view.kind === 'biometric' && unlocked ? (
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
      ) : view.kind === 'excludedSites' && unlocked ? (
        <>
          <SheetHeader title={t('settings.excludedDomains')} onBack={() => setView({ kind: 'settings' })} />
          <ExcludedSitesView
            domains={excludedDomains}
            currentSite={clippable(url) ? normalizeNeverDomain(url) : null}
            onAdd={(domain) => {
              if (excludedDomains.includes(domain)) return;
              const next = [...excludedDomains, domain];
              setExcludedDomains(next);
              void updateDomain('excludedDomains', domain, true);
            }}
            onRemove={(domain) => {
              const next = excludedDomains.filter((d) => d !== domain);
              setExcludedDomains(next);
              void updateDomain('excludedDomains', domain, false);
            }}
          />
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
              (viewedEntry.kind === 'identity' && hasIdentityFillValues(viewedEntry)) ||
              (viewedEntry.kind === 'card' && hasCardFillValues(viewedEntry))
            )
          }
          domainMismatch={viewedEntry.kind === 'login' && !viewedEntry.item.startsWith('shared:') && loginMatchTier(viewedEntry, url) === 0}
          pageUrl={url}
          // The key takes only the site's own logins (match.ts).
          fillKeys={viewedEntry.kind === 'login' && !viewedEntry.item.startsWith('shared:') && loginMatchTier(viewedEntry, url) >= SAME_SITE_TIER ? keys['copy-login'] : undefined}
          pendingState={vault.pendingStates[viewedEntry.item]}
          pulling={vault.pulling}
          onRefresh={vault.refresh}
          onFill={
            viewedEntry.kind === 'login' || viewedEntry.kind === 'identity' || viewedEntry.kind === 'card'
              ? (allowDomainMismatch = false) => fillFromView(viewedEntry.item, viewedEntry.kind, allowDomainMismatch)
              : undefined
          }
          onEdit={() => {
            if (viewedEntry.kind === 'login') setView({ kind: 'editLogin', login: viewedEntry, returnTo: viewedEntry.item });
            else if (viewedEntry.kind === 'card') setView({ kind: 'editCard', card: viewedEntry, returnTo: viewedEntry.item });
            else if (viewedEntry.kind === 'identity') setView({ kind: 'editIdentity', identity: viewedEntry, returnTo: viewedEntry.item });
            else if (viewedEntry.kind === 'custom') setView({ kind: 'editCustom', custom: viewedEntry, returnTo: viewedEntry.item });
            else setView({ kind: 'editSsh', ssh: viewedEntry, returnTo: viewedEntry.item });
          }}
          onBack={() => setView({ kind: 'main' })}
          onLock={lockVault}
        />
      ) : view.kind === 'vaultMore' && connection.logins ? (
        <VaultMoreView
          state={moreState}
          onStateChange={setMoreState}
          onPickIdentity={() => setView({ kind: 'addIdentity', fromMore: true })}
          onPickSsh={() => setView({ kind: 'addSsh', fromMore: true })}
          onPickCustom={(preset) => setView({ kind: 'addCustom', preset, fromMore: true })}
          onBack={onBackFromMore}
        />
      ) : view.kind === 'addLogin' ? (
        <AddLoginView
          oauth={view.oauth ?? view.draft?.oauth}
          url={url}
          logins={unlocked ? loginsOf(vault.entries) : []}
          spaces={unlocked ? vault.organizer?.spaces : undefined}
          pro={pro}
          organize={organize}
          syncedAlias={unlocked && vault.loaded ? { email: vault.organizer?.aliasEmail, domain: vault.organizer?.aliasDomain } : undefined}
          persistDraft={unlocked}
          initialDraft={view.draft}
          onLiveSave={vault.refresh}
          onDone={backFrom}
        />
      ) : view.kind === 'editLogin' && !editLocked ? (
        <AddLoginView
          url={url}
          logins={loginsOf(vault.entries)}
          spaces={vault.organizer?.spaces}
          pro={vault.pro}
          syncedAlias={unlocked && vault.loaded ? { email: vault.organizer?.aliasEmail, domain: vault.organizer?.aliasDomain } : undefined}
          persistDraft={unlocked}
          initialDraft={view.draft}
          returnTo={view.returnTo}
          onLiveSave={vault.refresh}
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
        <AddSshKeyView
          organize={organize}
          persistDraft={unlocked}
          initialDraft={view.draft}
          onDone={backFrom}
        />
      ) : view.kind === 'editSsh' && !editLocked ? (
        <AddSshKeyView persistDraft={unlocked} initialDraft={view.draft} returnTo={view.returnTo} onDone={(n) => backFrom(n, view.returnTo)} edit={view.ssh} />
      ) : view.kind === 'addCustom' ? (
        <AddCustomView
          preset={view.preset}
          organize={organize}
          persistDraft={unlocked}
          initialDraft={view.draft}
          onDone={(n, untouched) => {
            if (n === null && untouched && view.fromMore) setView({ kind: 'vaultMore' });
            else backFrom(n);
          }}
        />
      ) : view.kind === 'editCustom' && !editLocked ? (
        <AddCustomView
          persistDraft={unlocked}
          initialDraft={view.draft}
          returnTo={view.returnTo}
          onDone={(n) => backFrom(n, view.returnTo)}
          edit={view.custom}
        />
      ) : (
        children
      )}
    </>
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
