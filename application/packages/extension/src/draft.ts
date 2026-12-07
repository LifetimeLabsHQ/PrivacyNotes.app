/**
 * In-memory session draft persistence for browser extension popup Add/Edit
 * sheets (`storage.session` only - never touches disk, 10-minute TTL, cleared
 * immediately on Cancel, Back, Save, lock, Settings, route override, or
 * disconnect).
 *
 * Never persists SSH private keys, SSH passphrases, or card CVVs. Secret-bearing
 * vault drafts are written and restored only while the vault is unlocked, and
 * edit drafts record a hash of the source entry so a stale draft never reverts
 * newer changes synced from the app.
 */
import type { CopyEntry } from '@notes/shared/extension';
import { browser } from 'wxt/browser';
import type { LoginField } from '@web/loginExtras';
import type { GeneratorTab } from '@web/passwordGen';

export const POPUP_DRAFT_KEY = 'popupDraft';
export const POPUP_VIEW_KEY = 'popupView';
export const POPUP_QUERY_KEY = 'popupQuery';
const CONNECT_DRAFT_KEY = 'connectDraft';
const DRAFT_TTL_MS = 10 * 60 * 1000;

export type SavedPopupView =
  | { kind: 'main' }
  | { kind: 'settings' }
  | { kind: 'shortcuts' }
  | { kind: 'biometric' }
  | { kind: 'changeSecret' }
  | { kind: 'generator'; tab?: GeneratorTab }
  | { kind: 'viewItem'; itemId: string }
  | { kind: 'editLogin'; itemId: string; returnTo?: string }
  | { kind: 'editCard'; itemId: string; returnTo?: string }
  | { kind: 'editIdentity'; itemId: string; returnTo?: string }
  | { kind: 'editSsh'; itemId: string; returnTo?: string }
  | { kind: 'note' }
  | { kind: 'saveTabs'; onlyHighlighted?: boolean }
  | { kind: 'addLogin' }
  | { kind: 'addCard' }
  | { kind: 'addIdentity' }
  | { kind: 'addSsh' };

export interface ConnectDraft {
  step: 'paste' | 'protect';
  code: string;
  kind: 'pin' | 'passcode';
  fingerprint: boolean;
  at?: number;
}

/** Views that depend on an unlocked vault and must clear when the vault locks. */
export function isVaultOnlyView(view: SavedPopupView | null | undefined): boolean {
  if (!view) return false;
  return (
    view.kind === 'viewItem' ||
    view.kind === 'editLogin' ||
    view.kind === 'editCard' ||
    view.kind === 'editIdentity' ||
    view.kind === 'editSsh' ||
    view.kind === 'addLogin' ||
    view.kind === 'addCard' ||
    view.kind === 'addIdentity' ||
    view.kind === 'addSsh' ||
    view.kind === 'changeSecret'
  );
}

export interface LoginFormDraft {
  name: string;
  site: string;
  extraSites: string[];
  username: string;
  password: string;
  totp: string;
  expires?: string;
  customFields: LoginField[];
  notes: string;
  pinned: boolean;
  folderId: string | null;
  tags: string[];
  tagDraft: string;
}

export interface CardFormDraft {
  name: string;
  cardholderName: string;
  cardNumber: string;
  expMonth: string;
  expYear: string;
  billingZip: string;
  customFields: LoginField[];
  notes: string;
  pinned: boolean;
  folderId: string | null;
  tags: string[];
  tagDraft: string;
}

export interface SshFormDraft {
  name: string;
  label: string;
  host?: string;
  publicKey: string;
  expires?: string;
  customFields: LoginField[];
  notes: string;
  pinned: boolean;
  folderId: string | null;
  tags: string[];
  tagDraft: string;
}

export interface IdentityFormDraft {
  name: string;
  title: string;
  firstName: string;
  middleName: string;
  lastName: string;
  suffix: string;
  birthDate: string;
  username: string;
  company: string;
  jobTitle: string;
  licenseNumber: string;
  email: string;
  phone: string;
  address1: string;
  address2: string;
  address3: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  expires?: string;
  customFields: LoginField[];
  notes: string;
  pinned: boolean;
  folderId: string | null;
  tags: string[];
  tagDraft: string;
}

export type PopupDraft =
  | { kind: 'note'; at?: number }
  | { kind: 'addLogin'; data: LoginFormDraft; at?: number }
  | { kind: 'editLogin'; itemId: string; baseHash: string; returnTo?: string; data: LoginFormDraft; at?: number }
  | { kind: 'addCard'; data: CardFormDraft; at?: number }
  | { kind: 'editCard'; itemId: string; baseHash: string; returnTo?: string; data: CardFormDraft; at?: number }
  | { kind: 'addIdentity'; data: IdentityFormDraft; at?: number }
  | { kind: 'editIdentity'; itemId: string; baseHash: string; returnTo?: string; data: IdentityFormDraft; at?: number }
  | { kind: 'addSsh'; data: SshFormDraft; at?: number }
  | { kind: 'editSsh'; itemId: string; baseHash: string; returnTo?: string; data: SshFormDraft; at?: number };

/** Fast deterministic 64-bit fingerprint of a CopyEntry to detect stale edit drafts.
 *  Strips `cvv`, `ssn`, and `passportNumber` before hashing so `baseHash` never leaks brute-forceable digests. */
export function entryDraftHash(entry: CopyEntry): string {
  const hashable =
    entry.kind === 'card'
      ? { ...entry, cvv: '' }
      : entry.kind === 'identity'
        ? { ...entry, ssn: '', passportNumber: '' }
        : entry;
  const s = JSON.stringify(hashable);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function readPopupDraft(): Promise<PopupDraft | null> {
  try {
    const raw = (await browser.storage.session.get(POPUP_DRAFT_KEY))[POPUP_DRAFT_KEY];
    if (!raw || typeof raw !== 'object') return null;
    const d = raw as Record<string, unknown>;
    if (typeof d.at !== 'number' || !Number.isFinite(d.at) || Date.now() - d.at > DRAFT_TTL_MS || d.at > Date.now() + 60_000) {
      void clearPopupDraft();
      return null;
    }
    if (d.kind === 'note') return { kind: 'note', at: d.at };
    if (d.kind === 'addLogin' || d.kind === 'addCard' || d.kind === 'addIdentity' || d.kind === 'addSsh') {
      if (!d.data || typeof d.data !== 'object') return null;
      return raw as PopupDraft;
    }
    if (d.kind === 'editLogin' || d.kind === 'editCard' || d.kind === 'editIdentity' || d.kind === 'editSsh') {
      if (
        typeof d.itemId !== 'string' || !d.itemId ||
        typeof d.baseHash !== 'string' || !d.baseHash ||
        !d.data || typeof d.data !== 'object'
      ) return null;
      return raw as PopupDraft;
    }
    return null;
  } catch {
    return null;
  }
}

export async function writePopupDraft(draft: PopupDraft): Promise<void> {
  try {
    await browser.storage.session.set({ [POPUP_DRAFT_KEY]: { ...draft, at: Date.now() } });
  } catch {
    /* ignore storage quota/availability errors */
  }
}

export async function clearPopupDraft(): Promise<void> {
  try {
    await browser.storage.session.remove(POPUP_DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

export async function readPopupView(): Promise<SavedPopupView | null> {
  try {
    const raw = (await browser.storage.session.get(POPUP_VIEW_KEY))[POPUP_VIEW_KEY];
    if (!raw || typeof raw !== 'object') return null;
    const v = raw as Record<string, unknown>;
    switch (v.kind) {
      case 'main':
      case 'settings':
      case 'shortcuts':
      case 'biometric':
      case 'changeSecret':
      case 'note':
      case 'addLogin':
      case 'addCard':
      case 'addIdentity':
      case 'addSsh':
        return { kind: v.kind };
      case 'generator':
        return v.tab === 'password' || v.tab === 'passphrase' || v.tab === 'username' || v.tab === 'alias'
          ? { kind: 'generator', tab: v.tab }
          : { kind: 'generator' };
      case 'saveTabs':
        return { kind: 'saveTabs', ...(v.onlyHighlighted === true ? { onlyHighlighted: true } : {}) };
      case 'viewItem':
        return typeof v.itemId === 'string' && v.itemId ? { kind: 'viewItem', itemId: v.itemId } : null;
      case 'editLogin':
      case 'editCard':
      case 'editIdentity':
      case 'editSsh':
        return typeof v.itemId === 'string' && v.itemId
          ? { kind: v.kind, itemId: v.itemId, ...(typeof v.returnTo === 'string' && v.returnTo ? { returnTo: v.returnTo } : {}) }
          : null;
      default:
        return null;
    }
  } catch {
    return null;
  }
}

export async function writePopupView(view: SavedPopupView): Promise<void> {
  try {
    if (view.kind === 'main') {
      await browser.storage.session.remove(POPUP_VIEW_KEY);
      return;
    }
    await browser.storage.session.set({ [POPUP_VIEW_KEY]: view });
  } catch {
    /* ignore */
  }
}

export async function clearPopupView(): Promise<void> {
  try {
    await browser.storage.session.remove(POPUP_VIEW_KEY);
  } catch {
    /* ignore */
  }
}

export async function readPopupQuery(): Promise<string> {
  try {
    const raw = (await browser.storage.session.get(POPUP_QUERY_KEY))[POPUP_QUERY_KEY];
    return typeof raw === 'string' ? raw : '';
  } catch {
    return '';
  }
}

export async function writePopupQuery(query: string): Promise<void> {
  try {
    if (!query) await browser.storage.session.remove(POPUP_QUERY_KEY);
    else await browser.storage.session.set({ [POPUP_QUERY_KEY]: query });
  } catch {
    /* ignore */
  }
}

export async function readConnectDraft(): Promise<ConnectDraft | null> {
  try {
    const raw = (await browser.storage.session.get(CONNECT_DRAFT_KEY))[CONNECT_DRAFT_KEY];
    if (!raw || typeof raw !== 'object') return null;
    const d = raw as Record<string, unknown>;
    if (typeof d.at !== 'number' || !Number.isFinite(d.at) || Date.now() - d.at > DRAFT_TTL_MS || d.at > Date.now() + 60_000) {
      void clearConnectDraft();
      return null;
    }
    if ((d.step !== 'paste' && d.step !== 'protect') || typeof d.code !== 'string') return null;
    return {
      step: d.step,
      code: d.code,
      kind: d.kind === 'passcode' ? 'passcode' : 'pin',
      fingerprint: d.fingerprint === true,
      at: d.at,
    };
  } catch {
    return null;
  }
}

export async function writeConnectDraft(draft: ConnectDraft): Promise<void> {
  try {
    await browser.storage.session.set({ [CONNECT_DRAFT_KEY]: { ...draft, at: Date.now() } });
  } catch {
    /* ignore */
  }
}

export async function clearConnectDraft(): Promise<void> {
  try {
    await browser.storage.session.remove(CONNECT_DRAFT_KEY);
  } catch {
    /* ignore */
  }
}
