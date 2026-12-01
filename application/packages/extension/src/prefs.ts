/**
 * The popup's remembered choices, in this browser only: Include pictures,
 * when the vault locks, the type filter, the generator's options, and the
 * tab used last.
 * Spec: docs/internal/plans/browser-extension-build.md (section 3.4, lock time)
 */
import { browser } from 'wxt/browser';
import { readPwGen, type PwGen } from '@web/passwordGen';
import { COPY_KINDS, type CopyKind } from '@notes/shared/extension';

/** When the vault locks: after that many seconds with no input, when the
 *  computer locks, or when the browser closes. Every choice also locks when
 *  the browser closes, since the key lives in session storage. Bitwarden's
 *  list; "when the popup closes" went on 2026-11-01, nobody could use it. */
export type LockAfter = 60 | 300 | 900 | 1800 | 3600 | 14400 | 'system' | 'restart';

export const LOCK_CHOICES: readonly LockAfter[] = [60, 300, 900, 1800, 3600, 14400, 'system', 'restart'];
const LOCK_DEFAULT: LockAfter = 900;

/** Seconds before a copied secret is cleared from the clipboard (0 = off). */
export type ClearClipboardAfter = 0 | 10 | 20 | 30 | 60 | 120 | 300;
export const CLEAR_CLIPBOARD_CHOICES: readonly ClearClipboardAfter[] = [0, 10, 20, 30, 60, 120, 300];
const CLEAR_CLIPBOARD_DEFAULT: ClearClipboardAfter = 30;

/** The type pill: every kind, or one of them. */
export type TypeFilter = 'all' | CopyKind;

/** The popup's two tabs. It always opens on the one used last (owner,
 *  2026-11-11); a menu item, the address bar or a shortcut opens the one its
 *  job needs without changing this. */
export type PopupTab = 'clip' | 'vault';

export interface Prefs {
  pictures: boolean;
  lockAfter: LockAfter;
  clearClipboard: ClearClipboardAfter;
  typeFilter: TypeFilter;
  pwGen: PwGen;
  tab: PopupTab;
  /** The 2FA code lines under the logins; off hides them, and the row's
   *  menu still copies a code (owner, 2026-11-11). */
  showTotp: boolean;
  /** The moving bar under a 2FA code; off keeps the code and its seconds still. */
  totpBar: boolean;
  /** Website icons through our favicon proxy; off shows the letter. */
  favicons: boolean;
  /** "Offer passkeys": off, every passkey request goes to the browser.
   *  Spec: docs/contrib/passkeys.md (P29) */
  offerPasskeys: boolean;
  /** Whether the "Folder & tags" section starts expanded (default collapsed). */
  organizeOpen: boolean;
}

const KEY = 'prefs';

export async function readPrefs(): Promise<Prefs> {
  const got = (await browser.storage.local.get(KEY))[KEY] as Partial<Prefs> | undefined;
  const lock = got?.lockAfter as LockAfter | 'popup' | undefined;
  return {
    pictures: got?.pictures !== false,
    // The retired "when the popup closes" becomes the shortest time left.
    lockAfter: lock === 'popup' ? 60 : LOCK_CHOICES.includes(lock as LockAfter) ? (lock as LockAfter) : LOCK_DEFAULT,
    clearClipboard: CLEAR_CLIPBOARD_CHOICES.includes(got?.clearClipboard as ClearClipboardAfter)
      ? (got!.clearClipboard as ClearClipboardAfter)
      : CLEAR_CLIPBOARD_DEFAULT,
    typeFilter: (COPY_KINDS as readonly string[]).includes(got?.typeFilter as string) ? (got!.typeFilter as TypeFilter) : 'all',
    pwGen: readPwGen(got?.pwGen),
    tab: got?.tab === 'vault' ? 'vault' : 'clip',
    showTotp: got?.showTotp !== false,
    totpBar: got?.totpBar !== false,
    favicons: got?.favicons !== false,
    offerPasskeys: got?.offerPasskeys !== false,
    organizeOpen: got?.organizeOpen === true,
  };
}

export async function writePrefs(patch: Partial<Prefs>): Promise<void> {
  await browser.storage.local.set({ [KEY]: { ...(await readPrefs()), ...patch } });
}
