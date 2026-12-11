import { browser } from 'wxt/browser';
import type { CardCopyEntry, IdentityCopyEntry, LoginCopyEntry, SshKeyCopyEntry } from '@notes/shared/extension';
import type { GeneratorTab } from '@web/passwordGen';
import type { KeyBinding } from '@web/shortcutMatch';
import { displayHost } from '../favicon';
import { originOf } from '../fill/choose';
import type { BackgroundMessage } from '../messages';
import type { CardFormDraft, IdentityFormDraft, LoginFormDraft, SavedPopupView, SshFormDraft } from '../draft';

export async function readAddLoginPrefillDraft(pageUrl: string, targetTabId: number | null): Promise<LoginFormDraft | undefined> {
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

/** In-popup shortcut for Add login, matching the extension's Alt+Shift+<letter> family. */
export const ADD_LOGIN_KEY: readonly KeyBinding[] = [{ alt: true, shift: true, key: 'a', optionWhileTyping: true }];

export type PopupView =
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

export function toSavedPopupView(view: PopupView): SavedPopupView {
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
