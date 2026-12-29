import { browser } from 'wxt/browser';
import type { CardCopyEntry, CustomCopyEntry, IdentityCopyEntry, LoginCopyEntry, SshKeyCopyEntry } from '@notes/shared/extension';
import type { CustomPresetId } from '@web/customPresets';
import type { GeneratorTab } from '@web/passwordGen';
import type { KeyBinding } from '@web/shortcutMatch';
import { displayHost } from '../favicon';
import { originOf } from '../fill/choose';
import type { BackgroundMessage } from '../messages';
import type { CardFormDraft, CustomFormDraft, IdentityFormDraft, LoginFormDraft, SavedPopupView, SshFormDraft } from '../draft';

export async function readAddLoginPrefillDraft(pageUrl: string, targetTabId: number | null): Promise<LoginFormDraft | undefined> {
  if (targetTabId == null) return undefined;
  const prefill = (await browser.runtime
    .sendMessage({ type: 'getAddLoginPrefill', tabId: targetTabId } satisfies BackgroundMessage)
    .catch(() => null)) as { url?: string; username?: string; password?: string } | null | undefined;
  if (!prefill?.url || (!prefill.username && !prefill.password)) return undefined;
  const site = originOf(prefill.url);
  if (!site || site !== originOf(pageUrl)) return undefined;
  return {
    name: displayHost(prefill.url),
    site,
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

/** In-popup shortcut for Add login, matching the extension's Alt+Shift+<letter> family. */
export const ADD_LOGIN_KEY: readonly KeyBinding[] = [{ alt: true, shift: true, key: 'a', optionWhileTyping: true }];

export type PopupView =
  | { kind: 'main' }
  | { kind: 'settings' }
  | { kind: 'biometric' }
  | { kind: 'generator'; tab?: GeneratorTab }
  | { kind: 'viewItem'; itemId: string }
  | { kind: 'vaultMore' }
  | { kind: 'addLogin'; oauth?: boolean; draft?: LoginFormDraft }
  | { kind: 'editLogin'; login: LoginCopyEntry; returnTo?: string; draft?: LoginFormDraft }
  | { kind: 'addCard'; draft?: CardFormDraft }
  | { kind: 'editCard'; card: CardCopyEntry; returnTo?: string; draft?: CardFormDraft }
  | { kind: 'addIdentity'; draft?: IdentityFormDraft; fromMore?: boolean }
  | { kind: 'editIdentity'; identity: IdentityCopyEntry; returnTo?: string; draft?: IdentityFormDraft }
  | { kind: 'addSsh'; draft?: SshFormDraft; fromMore?: boolean }
  | { kind: 'editSsh'; ssh: SshKeyCopyEntry; returnTo?: string; draft?: SshFormDraft }
  | { kind: 'addCustom'; preset?: CustomPresetId; draft?: CustomFormDraft; fromMore?: boolean }
  | { kind: 'editCustom'; custom: CustomCopyEntry; returnTo?: string; draft?: CustomFormDraft }
  | { kind: 'note'; start?: string }
  | { kind: 'saveTabs'; onlyHighlighted?: boolean }
  | { kind: 'shortcuts' }
  | { kind: 'excludedSites' }
  | { kind: 'changeSecret' };

export function toSavedPopupView(view: PopupView): SavedPopupView {
  switch (view.kind) {
    case 'editLogin':
      if (view.login.item.startsWith('shared:')) return { kind: 'main' };
      return { kind: 'editLogin', itemId: view.login.item, ...(view.returnTo ? { returnTo: view.returnTo } : {}) };
    case 'editCard':
      return { kind: 'editCard', itemId: view.card.item, ...(view.returnTo ? { returnTo: view.returnTo } : {}) };
    case 'editIdentity':
      return { kind: 'editIdentity', itemId: view.identity.item, ...(view.returnTo ? { returnTo: view.returnTo } : {}) };
    case 'editSsh':
      return { kind: 'editSsh', itemId: view.ssh.item, ...(view.returnTo ? { returnTo: view.returnTo } : {}) };
    case 'editCustom':
      return { kind: 'editCustom', itemId: view.custom.item, ...(view.returnTo ? { returnTo: view.returnTo } : {}) };
    case 'addCustom':
      return { kind: 'addCustom', ...(view.preset ? { preset: view.preset } : {}) };
    case 'vaultMore':
      return { kind: 'vaultMore' };
    case 'generator':
      return { kind: 'generator', ...(view.tab ? { tab: view.tab } : {}) };
    case 'saveTabs':
      return { kind: 'saveTabs', ...(view.onlyHighlighted ? { onlyHighlighted: true } : {}) };
    case 'viewItem':
      if (view.itemId.startsWith('shared:')) return { kind: 'main' };
      return { kind: 'viewItem', itemId: view.itemId };
    case 'addLogin':
    case 'addCard':
    case 'addIdentity':
    case 'addSsh':
    case 'note':
    case 'main':
    case 'settings':
    case 'shortcuts':
    case 'excludedSites':
    case 'biometric':
    case 'changeSecret':
      return { kind: view.kind };
  }
}
