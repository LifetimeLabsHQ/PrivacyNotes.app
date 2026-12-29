/**
 * The popup's remembered choices, in this browser only: Include pictures,
 * when the vault locks, the type filter, the generator's options, and the
 * tab used last.
 */
import { withPrefs } from './accountStore';
import { browser } from 'wxt/browser';
import { readPwGen, type PwGen } from '@web/passwordGen';
import { isSpaceId } from '@web/spaceIds';
import { isSharedSpace } from './loginSpaces';
import { COPY_KINDS, type CopyKind } from '@notes/shared/extension';

/** When the vault locks: after that many seconds with no input, when the
 *  computer locks, or when the browser closes. Every choice also locks when
 *  the browser closes, since the key lives in session storage. Bitwarden's
 *  list. */
export type LockAfter = 60 | 300 | 900 | 1800 | 3600 | 7200 | 14400 | 21600 | 28800 | 43200 | 'system' | 'restart';

export const LOCK_CHOICES: readonly LockAfter[] = [60, 300, 900, 1800, 3600, 7200, 14400, 21600, 28800, 43200, 'system', 'restart'];
const LOCK_DEFAULT: LockAfter = 900;

/** Seconds before a copied secret is cleared from the clipboard (0 = off). */
export type ClearClipboardAfter = 0 | 10 | 20 | 30 | 60 | 120 | 300;
export const CLEAR_CLIPBOARD_CHOICES: readonly ClearClipboardAfter[] = [0, 10, 20, 30, 60, 120, 300];
export const CLEAR_CLIPBOARD_DEFAULT: ClearClipboardAfter = 60;

/** The type pill remembers a filter, never a result. */
export const LOGIN_FILTERS = ['passkey', 'totp', 'oauth'] as const;
export const HEALTH_FILTERS = ['weak', 'reused', 'expired', 'expiring', 'http', 'noCode'] as const;
export type TypeFilter = 'all' | typeof LOGIN_FILTERS[number] | typeof HEALTH_FILTERS[number] | CopyKind;

export function isLoginFilter(value: unknown): value is typeof LOGIN_FILTERS[number] {
  return LOGIN_FILTERS.some((filter) => filter === value);
}

export function isHealthFilter(value: unknown): value is typeof HEALTH_FILTERS[number] {
  return HEALTH_FILTERS.some((filter) => filter === value);
}

/** When the inline autofill icon and dropdown appear on qualifying fields. */
export type InlineMenuMode = 'focus' | 'click' | 'off';
export const INLINE_MENU_CHOICES: readonly InlineMenuMode[] = ['focus', 'click', 'off'];
const INLINE_MENU_DEFAULT: InlineMenuMode = 'focus';

/** The popup's two tabs. It always opens on the one used last;
 *  a menu item, the address bar or a shortcut opens the one its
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
   *  menu still copies a code. */
  showTotp: boolean;
  /** The moving bar under a 2FA code; off keeps the code and its seconds still. */
  totpBar: boolean;
  /** Website icons through our favicon proxy; off shows the letter. */
  favicons: boolean;
  /** "Offer passkeys": off, every passkey request goes to the browser. */
  offerPasskeys: boolean;
  /** Automatically trigger biometric unlock when the locked popup opens (default on). */
  biometricAutoPrompt: boolean;
  /** Whether the "Folder & tags" section starts expanded (default collapsed). */
  organizeOpen: boolean;
  /** Inline autofill menu visibility on login, 2FA, and new-password fields. */
  inlineMenu: InlineMenuMode;
  /** Fill matching logins automatically when a page finishes loading (off by default). */
  autofillOnPageLoad: boolean;
  /** Offer to save newly submitted logins in the post-submit notification bar. */
  askToSaveLogins: boolean;
  /** Offer to update existing saved passwords when a password change is submitted. */
  askToUpdatePasswords: boolean;
  /** Copy the live 2FA code to the clipboard after autofilling a login with TOTP. */
  copyTotpOnFill: boolean;
  /** Normalized hostnames/registrable domains excluded from post-submit save prompts. */
  neverSaveDomains: string[];
  /** Normalized hostnames/registrable domains excluded from all autofill, save prompts, and passkeys. */
  excludedDomains: string[];
  excludedSpaceIds: string[];
}

export const NEVER_SAVE_DOMAINS_MAX = 200;
const KEY = 'prefs';

/** Normalize a domain/host entry for `neverSaveDomains`, returning `null` if invalid. */
export function sanitizeNeverDomain(raw: string): string | null {
  const s = raw.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!s || s.length > 253 || !/^[a-z0-9.-]+$/.test(s)) return null;
  if (s.includes('..') || s.startsWith('-') || s.endsWith('-')) return null;
  return s;
}

function sanitizeNeverDomains(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const norm = sanitizeNeverDomain(item);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
    if (out.length >= NEVER_SAVE_DOMAINS_MAX) break;
  }
  return out;
}

export async function readPrefs(): Promise<Prefs> {
  const got = (await browser.storage.local.get(KEY))[KEY] as Partial<Prefs> | undefined;
  const lock = got?.lockAfter as LockAfter | 'popup' | undefined;
  const inlineMenu: InlineMenuMode = INLINE_MENU_CHOICES.includes(got?.inlineMenu as InlineMenuMode)
    ? (got!.inlineMenu as InlineMenuMode)
    : INLINE_MENU_DEFAULT;
  // Preserve THREAT_MODEL Off contract when upgrading an install that set Autofill menu to Off.
  const absentDefault = inlineMenu !== 'off';
  return {
    pictures: got?.pictures !== false,
    // The retired "when the popup closes" becomes the shortest time left.
    lockAfter: lock === 'popup' ? 60 : LOCK_CHOICES.includes(lock as LockAfter) ? (lock as LockAfter) : LOCK_DEFAULT,
    clearClipboard: CLEAR_CLIPBOARD_CHOICES.includes(got?.clearClipboard as ClearClipboardAfter)
      ? (got!.clearClipboard as ClearClipboardAfter)
      : CLEAR_CLIPBOARD_DEFAULT,
    typeFilter: isLoginFilter(got?.typeFilter) || isHealthFilter(got?.typeFilter) || (COPY_KINDS as readonly string[]).includes(got?.typeFilter as string) ? (got!.typeFilter as TypeFilter) : 'all',
    pwGen: readPwGen(got?.pwGen),
    tab: got?.tab === 'vault' ? 'vault' : 'clip',
    showTotp: got?.showTotp !== false,
    totpBar: got?.totpBar !== false,
    favicons: got?.favicons !== false,
    offerPasskeys: got?.offerPasskeys !== false,
    biometricAutoPrompt: got?.biometricAutoPrompt !== false,
    organizeOpen: got?.organizeOpen === true,
    inlineMenu,
    autofillOnPageLoad: got?.autofillOnPageLoad === true,
    askToSaveLogins: typeof got?.askToSaveLogins === 'boolean' ? got.askToSaveLogins : absentDefault,
    askToUpdatePasswords: typeof got?.askToUpdatePasswords === 'boolean' ? got.askToUpdatePasswords : absentDefault,
    copyTotpOnFill: got?.copyTotpOnFill === true,
    neverSaveDomains: sanitizeNeverDomains(got?.neverSaveDomains),
    excludedDomains: sanitizeNeverDomains(got?.excludedDomains),
    excludedSpaceIds: Array.isArray(got?.excludedSpaceIds) ? got.excludedSpaceIds.filter(id => isSpaceId(id) || isSharedSpace(id)) : [],
  };
}

export function updateDomain(key: 'excludedDomains' | 'neverSaveDomains', domain: string, add: boolean, active = () => true): Promise<void> {
  return withPrefs(async () => {
    const cur = await readPrefs();
    if (!active() || cur[key].includes(domain) === add) return;
    const list = add ? [...cur[key], domain] : cur[key].filter((d) => d !== domain);
    await storePrefs(cur, { [key]: list });
  });
}

export function writePrefs(patch: Partial<Prefs>): Promise<void> {
  return withPrefs(async () => storePrefs(await readPrefs(), patch));
}

async function storePrefs(cur: Prefs, patch: Partial<Prefs>): Promise<void> {
  const next: Prefs = {
    ...cur,
    ...patch,
    ...(patch.neverSaveDomains !== undefined ? { neverSaveDomains: sanitizeNeverDomains(patch.neverSaveDomains) } : {}),
    ...(patch.excludedDomains !== undefined ? { excludedDomains: sanitizeNeverDomains(patch.excludedDomains) } : {}),
  };
  await browser.storage.local.set({ [KEY]: next });
}
