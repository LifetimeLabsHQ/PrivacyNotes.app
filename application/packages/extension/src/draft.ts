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

export const POPUP_DRAFT_KEY = 'popupDraft';
const DRAFT_TTL_MS = 10 * 60 * 1000;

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

export type PopupDraft =
  | { kind: 'note'; at?: number }
  | { kind: 'addLogin'; data: LoginFormDraft; at?: number }
  | { kind: 'editLogin'; itemId: string; baseHash: string; returnTo?: string; data: LoginFormDraft; at?: number }
  | { kind: 'addCard'; data: CardFormDraft; at?: number }
  | { kind: 'editCard'; itemId: string; baseHash: string; returnTo?: string; data: CardFormDraft; at?: number }
  | { kind: 'addSsh'; data: SshFormDraft; at?: number }
  | { kind: 'editSsh'; itemId: string; baseHash: string; returnTo?: string; data: SshFormDraft; at?: number };

/** Fast deterministic 64-bit fingerprint of a CopyEntry to detect stale edit drafts.
 *  Strips `cvv` before hashing so `baseHash` never leaks a brute-forceable CVV digest. */
export function entryDraftHash(entry: CopyEntry): string {
  const hashable = entry.kind === 'card' ? { ...entry, cvv: '' } : entry;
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
    if (d.kind === 'addLogin' || d.kind === 'addCard' || d.kind === 'addSsh') {
      if (!d.data || typeof d.data !== 'object') return null;
      return raw as PopupDraft;
    }
    if (d.kind === 'editLogin' || d.kind === 'editCard' || d.kind === 'editSsh') {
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
