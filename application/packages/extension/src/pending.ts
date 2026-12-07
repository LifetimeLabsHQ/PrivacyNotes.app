/**
 * The pending store: the vault adds, edits and site passkeys this browser sent
 * to the Vault that the copy does not show yet, so they show at once. It is a
 * cache, never the only copy: a passkey is written here only after its inbox
 * row is on the server (P24), so `forgetLocal()` clearing it loses nothing.
 *
 * Encrypted with the logins key P under additional data bound to the
 * account; re-encrypted while unlocked when the apps move to a new key; a
 * store that does not open is dropped. `allEntries` lays it over the copy.
 * A pending passkey leaves when a pulled copy row holds its credential id. A
 * pending edit leaves when a copy row for its item arrives that the server
 * changed after the post.
 *
 * Security boundary: SSH private keys and passphrases are NEVER stored here.
 * Only the non-secret display fields that the browser copy itself carries
 * (name, label, host, publicKey, fingerprint, keyType, notes, fields, pinned)
 * may appear in a pending SSH entry.
 * Spec: docs/contrib/passkeys.md (section 6, Pending store, review 16)
 */
import { browser } from 'wxt/browser';
import { base64ToBytes, bytesToBase64, decryptJsonAad, encryptJsonAad, parseSitePasskey } from '@notes/shared';
import {
  COPY_VERSION,
  IDENTITY_BODY_FIELDS,
  IDENTITY_EDIT_FIELDS,
  isIsoExpiryDay,
  parseInboxCustomFields,
  type CardCopyEntry,
  type CopyEntry,
  type IdentityBodyField,
  type IdentityCopyEntry,
  type IdentityEditField,
  type InboxCustomField,
  type LoginCopyEntry,
  type SitePasskey,
  type SshKeyCopyEntry,
} from '@notes/shared/extension';
import { detectCardNetwork } from '@web/cardBody';

export const PENDING_KEY = 'pendingLogins';

type PendingKind = 'login' | 'card' | 'ssh' | 'identity';

/** The fields the extension edits on a login. */
export type LoginEditSet = Partial<Record<'name' | 'url' | 'username' | 'password' | 'totp' | 'notes', string>>;
const SET_FIELDS = ['name', 'url', 'username', 'password', 'totp', 'notes'] as const;

/** The card fields the extension shows and edits. */
export type CardEditSet = Partial<Record<'name' | 'cardholderName' | 'cardNumber' | 'expMonth' | 'expYear' | 'cvv' | 'billingZip' | 'notes', string>>;
const CARD_SET_FIELDS = ['name', 'cardholderName', 'cardNumber', 'expMonth', 'expYear', 'cvv', 'billingZip', 'notes'] as const;

/** The non-secret SSH fields the extension shows in the copy. Private key and
 *  passphrase are deliberately absent and never persisted in pending storage. */
export type SshEditSet = Partial<Record<'name' | 'label' | 'host' | 'publicKey' | 'notes', string>>;
const SSH_SET_FIELDS = ['name', 'label', 'host', 'publicKey', 'notes'] as const;

export interface CardPendingBase {
  name: string;
  holder: string;
  number: string;
  expMonth: string;
  expYear: string;
  cvv: string;
  billingZip?: string;
  network: string;
  notes?: string;
  fields?: InboxCustomField[];
  pinned?: boolean;
}

export interface SshPendingBase {
  name: string;
  label?: string;
  host?: string;
  publicKey: string;
  fingerprint: string;
  keyType: string;
  notes?: string;
  fields?: InboxCustomField[];
  expires?: string;
  pinned?: boolean;
}

/** The identity fields the extension shows and edits. */
type IdentityEditSet = Partial<Record<IdentityEditField, string>>;

export interface IdentityPendingBase {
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
  ssn: string;
  passportNumber: string;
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
  notes?: string;
  fields?: InboxCustomField[];
  expires?: string;
  pinned?: boolean;
}

export interface PendingEdit {
  /** The inbox row id. */
  row: string;
  /** The kind of vault item; omitted defaults to `'login'` for older stored entries. */
  kind?: PendingKind;
  /** The vault item it changes; null for a new item. */
  item: string | null;
  /** When the post was accepted (ms). */
  at: number;
  set: LoginEditSet;
  addPasskeys: SitePasskey[];
  /** Updated web extra URLs from Edit Login, laid over local copy immediately
   *  while preserving any non-web `androidapp://` / `android:apk-key-hash:` entries. */
  setExtraUrls?: string[];
  /** Updated custom fields list (full replacement) laid over local copy immediately. */
  setFields?: InboxCustomField[];
  /** Appended custom fields laid over local copy immediately (when copy fields were omitted). */
  addFields?: InboxCustomField[];
  /** Updated expiration date (`YYYY-MM-DD` or `null` to clear) laid over local copy immediately. */
  setExpires?: string | null;
  /** Updated pinned flag for login, card or SSH edits. */
  pinned?: boolean;
  /** True for a newly created login/card/ssh item waiting for its first copy row. */
  pendingNew?: true;
  /** The copy entry as the extension saw it, for a login the edit makes. */
  base: { name: string; username: string; url: string };
  /** Card edit changes (when `kind === 'card'`). */
  cardSet?: CardEditSet;
  /** Card display snapshot (when `kind === 'card'`). */
  cardBase?: CardPendingBase;
  /** Non-secret SSH edit changes (when `kind === 'ssh'`). Never holds privateKey/passphrase. */
  sshSet?: SshEditSet;
  /** Non-secret SSH display snapshot (when `kind === 'ssh'`). Never holds privateKey/passphrase. */
  sshBase?: SshPendingBase;
  /** Precomputed display fingerprint/type when `sshSet.publicKey` changed. */
  sshFingerprint?: string;
  sshKeyType?: string;
  /** Identity edit changes (when `kind === 'identity'`). */
  identitySet?: IdentityEditSet;
  /** Identity display snapshot (when `kind === 'identity'`). */
  identityBase?: IdentityPendingBase;
  /** The queue refused the row for good, so the Vault never got it. Laid
   *  over nothing, and kept until the person dismisses it (beta #130). */
  notSaved?: true;
}

/** An edit without a passkey that never shows up in the copy (a clock far
 *  off, an app that never syncs) stops covering the copy after this long,
 *  counted only once its row has left the queue: while the row waits there,
 *  the edit really has not been sent, and the queue's drop must still find
 *  it to show the not-saved notice (beta #198 item 5). A passkey never
 *  expires here (P24). */
export const PENDING_EDIT_MAX_MS = 7 * 24 * 3600_000;

interface StoredPending {
  tag: string;
  ciphertext: string;
  nonce: string;
  /** Whether it holds a passkey, readable while locked: Disconnect warns,
   *  since the server drops the connection's rows the app has not adopted. */
  passkeys?: boolean;
}

/** Row ids the queue dropped for good, readable while locked; the next
 *  read under P marks their edits not saved (review finding 8, beta #130). */
export const DROPPED_KEY = 'pendingDropped';

const pendingAad = (account: string) => `privacynotes-ext-pending-v1:${account}`;

/** The store under P, or empty: one that does not open is dropped. */
export async function readPending(p: Uint8Array, tag: string, account: string): Promise<PendingEdit[]> {
  const stored = await browser.storage.local.get([PENDING_KEY, DROPPED_KEY]);
  const got = stored[PENDING_KEY] as StoredPending | undefined;
  const dropped = new Set((stored[DROPPED_KEY] as string[] | undefined) ?? []);
  if (!got) return [];
  if (got.tag === tag) {
    let list: PendingEdit[] | null = null;
    try {
      const raw = decryptJsonAad<unknown>(base64ToBytes(got.ciphertext), base64ToBytes(got.nonce), p, pendingAad(account));
      if (Array.isArray(raw)) list = raw.map(parseEdit).filter((e): e is PendingEdit => e !== null);
    } catch {
      // Not under this key.
    }
    if (list) {
      if (!dropped.size) return list;
      const kept = list.map((e): PendingEdit => (dropped.has(e.row) ? { ...e, notSaved: true } : e));
      await writePending(kept, p, tag, account);
      await browser.storage.local.remove(DROPPED_KEY);
      return kept;
    }
  }
  await browser.storage.local.remove([PENDING_KEY, DROPPED_KEY]);
  return [];
}

/** The queue dropped a row for good: the next read marks its edit not saved. */
export async function markPendingDropped(row: string): Promise<void> {
  const list = ((await browser.storage.local.get(DROPPED_KEY))[DROPPED_KEY] as string[] | undefined) ?? [];
  await browser.storage.local.set({ [DROPPED_KEY]: [...list.filter((r) => r !== row), row].slice(-200) });
}

/** Whether the store holds a passkey the copy does not show yet. */
export async function pendingHoldsPasskey(): Promise<boolean> {
  const got = (await browser.storage.local.get(PENDING_KEY))[PENDING_KEY] as StoredPending | undefined;
  return got?.passkeys === true;
}

export async function writePending(list: PendingEdit[], p: Uint8Array, tag: string, account: string): Promise<void> {
  if (!list.length) return void (await browser.storage.local.remove(PENDING_KEY));
  const { ciphertext, nonce } = encryptJsonAad(list, p, pendingAad(account));
  const passkeys = list.some((e) => !e.notSaved && e.addPasskeys.length > 0);
  await browser.storage.local.set({ [PENDING_KEY]: { tag, ciphertext: bytesToBase64(ciphertext), nonce: bytesToBase64(nonce), passkeys } satisfies StoredPending });
}

/** The apps moved to a new key while this browser is unlocked: the store
 *  moves with it. Called with both keys before the old one is forgotten. */
export async function rekeyPending(oldP: Uint8Array, oldTag: string, newP: Uint8Array, newTag: string, account: string): Promise<void> {
  const list = await readPending(oldP, oldTag, account);
  await writePending(list, newP, newTag, account);
}

/** Add one accepted post. */
export async function addPending(edit: PendingEdit, p: Uint8Array, tag: string, account: string): Promise<void> {
  const list = await readPending(p, tag, account);
  // Strip any unexpected fields (defensive barrier against SSH secrets).
  const safe = parseEdit(edit);
  if (!safe) return;
  await writePending([...list.filter((e) => e.row !== safe.row), safe], p, tag, account);
}

function parseCardSet(raw: unknown): CardEditSet | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const s = raw as Record<string, unknown>;
  const out: CardEditSet = {};
  for (const f of CARD_SET_FIELDS) if (typeof s[f] === 'string') out[f] = s[f] as string;
  return out;
}

function parseCardBase(raw: unknown): CardPendingBase | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const b = raw as Record<string, unknown>;
  const fields = b.fields !== undefined ? parseInboxCustomFields(b.fields) : null;
  return {
    name: String(b.name ?? ''),
    holder: String(b.holder ?? ''),
    number: String(b.number ?? ''),
    expMonth: String(b.expMonth ?? ''),
    expYear: String(b.expYear ?? ''),
    cvv: String(b.cvv ?? ''),
    ...(typeof b.billingZip === 'string' && b.billingZip ? { billingZip: b.billingZip } : {}),
    network: String(b.network ?? ''),
    ...(typeof b.notes === 'string' && b.notes ? { notes: b.notes } : {}),
    ...(fields?.length ? { fields } : {}),
    ...(typeof b.pinned === 'boolean' ? { pinned: b.pinned } : {}),
  };
}

function parseSshSet(raw: unknown): SshEditSet | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const s = raw as Record<string, unknown>;
  const out: SshEditSet = {};
  for (const f of SSH_SET_FIELDS) if (typeof s[f] === 'string') out[f] = s[f] as string;
  return out;
}

function parseSshBase(raw: unknown): SshPendingBase | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const b = raw as Record<string, unknown>;
  const fields = b.fields !== undefined ? parseInboxCustomFields(b.fields) : null;
  return {
    name: String(b.name ?? ''),
    ...(typeof b.label === 'string' && b.label ? { label: b.label } : {}),
    ...(typeof b.host === 'string' && b.host ? { host: b.host } : {}),
    publicKey: String(b.publicKey ?? ''),
    fingerprint: String(b.fingerprint ?? ''),
    keyType: String(b.keyType ?? ''),
    ...(typeof b.notes === 'string' && b.notes ? { notes: b.notes } : {}),
    ...(fields?.length ? { fields } : {}),
    ...(isIsoExpiryDay(b.expires) ? { expires: b.expires } : {}),
    ...(typeof b.pinned === 'boolean' ? { pinned: b.pinned } : {}),
  };
}

function parseIdentitySet(raw: unknown): IdentityEditSet | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const s = raw as Record<string, unknown>;
  const out: IdentityEditSet = {};
  for (const f of IDENTITY_EDIT_FIELDS) if (typeof s[f] === 'string') out[f] = s[f] as string;
  return out;
}

function parseIdentityBase(raw: unknown): IdentityPendingBase | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const b = raw as Record<string, unknown>;
  const fields = b.fields !== undefined ? parseInboxCustomFields(b.fields) : null;
  const body = {} as Record<IdentityBodyField, string>;
  for (const f of IDENTITY_BODY_FIELDS) body[f] = String(b[f] ?? '');
  return {
    name: String(b.name ?? ''),
    ...body,
    ...(typeof b.notes === 'string' && b.notes ? { notes: b.notes } : {}),
    ...(fields?.length ? { fields } : {}),
    ...(isIsoExpiryDay(b.expires) ? { expires: b.expires } : {}),
    ...(typeof b.pinned === 'boolean' ? { pinned: b.pinned } : {}),
  };
}

function parseEdit(x: unknown): PendingEdit | null {
  const r = x as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || typeof r.row !== 'string' || !(r.item === null || typeof r.item === 'string') || typeof r.at !== 'number') return null;
  const kind: PendingKind | undefined = r.kind === 'card' || r.kind === 'ssh' || r.kind === 'identity' || r.kind === 'login' ? r.kind : undefined;
  const set: LoginEditSet = {};
  const s = (r.set ?? {}) as Record<string, unknown>;
  for (const f of SET_FIELDS) if (typeof s[f] === 'string') set[f] = s[f] as string;
  const b = (r.base ?? {}) as Record<string, unknown>;
  const base = { name: String(b.name ?? ''), username: String(b.username ?? ''), url: String(b.url ?? '') };
  const addPasskeys = Array.isArray(r.addPasskeys) ? r.addPasskeys.map(parseSitePasskey).filter((p): p is SitePasskey => p !== null) : [];
  const setExtraUrls = Array.isArray(r.setExtraUrls)
    ? r.setExtraUrls.filter((u): u is string => typeof u === 'string')
    : undefined;
  const setFields = r.setFields !== undefined ? (parseInboxCustomFields(r.setFields) ?? undefined) : undefined;
  const addFieldsRaw = r.addFields !== undefined ? parseInboxCustomFields(r.addFields) : null;
  const addFields = addFieldsRaw?.length ? addFieldsRaw : undefined;
  const setExpires = r.setExpires === null ? null : isIsoExpiryDay(r.setExpires) ? r.setExpires : undefined;
  const cardSet = parseCardSet(r.cardSet);
  const cardBase = parseCardBase(r.cardBase);
  const sshSet = parseSshSet(r.sshSet);
  const sshBase = parseSshBase(r.sshBase);
  const identitySet = parseIdentitySet(r.identitySet);
  const identityBase = parseIdentityBase(r.identityBase);
  return {
    row: r.row,
    ...(kind && kind !== 'login' ? { kind } : {}),
    item: r.item,
    at: r.at,
    set,
    addPasskeys,
    ...(setExtraUrls !== undefined ? { setExtraUrls } : {}),
    ...(setFields !== undefined ? { setFields } : {}),
    ...(addFields !== undefined ? { addFields } : {}),
    ...(setExpires !== undefined ? { setExpires } : {}),
    ...(typeof r.pinned === 'boolean' ? { pinned: r.pinned } : {}),
    ...(r.pendingNew === true ? { pendingNew: true as const } : {}),
    base,
    ...(cardSet ? { cardSet } : {}),
    ...(cardBase ? { cardBase } : {}),
    ...(sshSet ? { sshSet } : {}),
    ...(sshBase ? { sshBase } : {}),
    ...(typeof r.sshFingerprint === 'string' ? { sshFingerprint: r.sshFingerprint } : {}),
    ...(typeof r.sshKeyType === 'string' ? { sshKeyType: r.sshKeyType } : {}),
    ...(identitySet ? { identitySet } : {}),
    ...(identityBase ? { identityBase } : {}),
    ...(r.notSaved === true ? { notSaved: true as const } : {}),
  };
}

const passkeysOf = (e: LoginCopyEntry): SitePasskey[] => e.passkeys ?? [];
const isWebUrl = (u: string): boolean => /^https?:\/\//i.test(u);

function withPasskeys(e: LoginCopyEntry, add: SitePasskey[]): LoginCopyEntry {
  if (!add.length) return e;
  const have = new Set(passkeysOf(e).map((p) => p.credentialId));
  return { ...e, passkeys: [...passkeysOf(e), ...add.filter((p) => !have.has(p.credentialId))] };
}

function applyPendingExtras<T extends { notes?: string; fields?: InboxCustomField[] }>(
  next: T,
  notes: string | undefined,
  setFields: InboxCustomField[] | undefined,
  addFields: InboxCustomField[] | undefined,
): T {
  if (notes !== undefined) {
    if (notes) next.notes = notes;
    else delete next.notes;
  }
  if (setFields !== undefined) {
    if (setFields.length) next.fields = setFields;
    else delete next.fields;
  } else if (addFields?.length) {
    next.fields = [...(next.fields ?? []), ...addFields];
  }
  return next;
}

function applySet(
  e: LoginCopyEntry,
  set: LoginEditSet,
  setExtraUrls?: string[],
  pinned?: boolean,
  setFields?: InboxCustomField[],
  addFields?: InboxCustomField[],
  setExpires?: string | null,
): LoginCopyEntry {
  const next = { ...e };
  if (set.name !== undefined) next.name = set.name;
  if (set.username !== undefined) next.username = set.username;
  if (set.password !== undefined) next.password = set.password;
  if (set.totp !== undefined) next.totp = set.totp;
  if (pinned !== undefined) next.pinned = pinned;
  if (setExpires !== undefined) {
    if (setExpires) next.expires = setExpires;
    else delete next.expires;
  }
  const primaryIdx = e.urls.findIndex(isWebUrl);
  const primary = set.url !== undefined ? set.url : (primaryIdx >= 0 ? e.urls[primaryIdx]! : '');
  const tail = e.urls.filter((_, i) => i !== primaryIdx);
  const extras = setExtraUrls !== undefined
    ? [...setExtraUrls, ...tail.filter((u) => !isWebUrl(u))]
    : tail;
  if (set.url !== undefined || setExtraUrls !== undefined) {
    next.urls = [...new Set([primary, ...extras].filter(Boolean))];
  }
  return applyPendingExtras(next, set.notes, setFields, addFields);
}

function applyCardSet(
  e: CardCopyEntry,
  set: CardEditSet,
  pinned?: boolean,
  setFields?: InboxCustomField[],
  addFields?: InboxCustomField[],
): CardCopyEntry {
  const next: CardCopyEntry = { ...e };
  if (set.name !== undefined) next.name = set.name;
  if (set.cardholderName !== undefined) next.holder = set.cardholderName;
  if (set.cardNumber !== undefined) {
    next.number = set.cardNumber;
    next.network = detectCardNetwork(set.cardNumber);
  }
  if (set.expMonth !== undefined) next.expMonth = set.expMonth;
  if (set.expYear !== undefined) next.expYear = set.expYear;
  if (set.cvv !== undefined) next.cvv = set.cvv;
  if (set.billingZip !== undefined) {
    if (set.billingZip) next.billingZip = set.billingZip;
    else delete next.billingZip;
  }
  if (pinned !== undefined) next.pinned = pinned;
  return applyPendingExtras(next, set.notes, setFields, addFields);
}

function applySshSet(
  e: SshKeyCopyEntry,
  set: SshEditSet,
  pinned?: boolean,
  sshFingerprint?: string,
  sshKeyType?: string,
  setFields?: InboxCustomField[],
  addFields?: InboxCustomField[],
  setExpires?: string | null,
): SshKeyCopyEntry {
  const next: SshKeyCopyEntry = { ...e };
  if (set.name !== undefined) next.name = set.name;
  if (set.label !== undefined) {
    if (set.label) next.label = set.label;
    else delete next.label;
  }
  if (set.host !== undefined) {
    if (set.host) next.host = set.host;
    else delete next.host;
  }
  if (set.publicKey !== undefined) {
    next.publicKey = set.publicKey;
    next.fingerprint = sshFingerprint ?? '';
    next.keyType = sshKeyType ?? '';
  }
  if (pinned !== undefined) next.pinned = pinned;
  if (setExpires !== undefined) {
    if (setExpires) next.expires = setExpires;
    else delete next.expires;
  }
  return applyPendingExtras(next, set.notes, setFields, addFields);
}

function applyIdentitySet(
  e: IdentityCopyEntry,
  set: IdentityEditSet,
  pinned?: boolean,
  setFields?: InboxCustomField[],
  addFields?: InboxCustomField[],
  setExpires?: string | null,
): IdentityCopyEntry {
  const next: IdentityCopyEntry = { ...e };
  if (set.name !== undefined) next.name = set.name;
  for (const f of IDENTITY_BODY_FIELDS) {
    if (set[f] !== undefined) next[f] = set[f]!;
  }
  if (pinned !== undefined) next.pinned = pinned;
  if (setExpires !== undefined) {
    if (setExpires) next.expires = setExpires;
    else delete next.expires;
  }
  return applyPendingExtras(next, set.notes, setFields, addFields);
}

/** An edit the Vault never got, as the popup's notice names it. */
export interface NotSavedEdit {
  row: string;
  name: string;
}

/** The not-saved edits, each named by its item in the copy, else by the
 *  name the edit carried. */
export function notSavedEdits(pending: readonly PendingEdit[], entries: readonly CopyEntry[]): NotSavedEdit[] {
  const names = new Map(entries.map((e) => [e.item, e.name]));
  return pending.filter((e) => e.notSaved).map((e) => ({
    row: e.row,
    name:
      (e.item !== null ? names.get(e.item) : '') ||
      e.set.name ||
      e.cardSet?.name ||
      e.sshSet?.name ||
      e.identitySet?.name ||
      e.base.name ||
      e.cardBase?.name ||
      e.sshBase?.name ||
      e.identityBase?.name ||
      '',
  }));
}

/** The id an item the extension made shows under until the copy has it. */
export const pendingItemId = (row: string) => `pending:${row}`;
/** An item only this browser shows yet: nothing to edit or add to. */
export const isPendingItem = (item: string) => item.startsWith(pendingItemId(''));

/** A copy login as an edit row's `base` carries it: its first web address
 *  only, since the row takes no other kind. */
export function loginEditBase(login: LoginCopyEntry): { name: string; username: string; url: string } {
  const url = login.urls.find((u) => /^https?:\/\//i.test(u)) ?? '';
  return { name: login.name.slice(0, 1000), username: login.username.slice(0, 1000), url };
}

/** A copy card as a pending snapshot carries it. */
export function cardEditBase(card: CardCopyEntry): CardPendingBase {
  return {
    name: card.name.slice(0, 1000),
    holder: card.holder.slice(0, 500),
    number: card.number,
    expMonth: card.expMonth,
    expYear: card.expYear,
    cvv: card.cvv,
    ...(card.billingZip ? { billingZip: card.billingZip } : {}),
    network: card.network,
    ...(card.notes ? { notes: card.notes } : {}),
    ...(card.fields?.length ? { fields: card.fields } : {}),
    pinned: card.pinned,
  };
}

/** A copy SSH key as a non-secret pending snapshot carries it. */
export function sshEditBase(ssh: SshKeyCopyEntry): SshPendingBase {
  return {
    name: ssh.name.slice(0, 1000),
    ...(ssh.label ? { label: ssh.label.slice(0, 500) } : {}),
    ...(ssh.host ? { host: ssh.host.slice(0, 500) } : {}),
    publicKey: ssh.publicKey,
    fingerprint: ssh.fingerprint,
    keyType: ssh.keyType,
    ...(ssh.notes ? { notes: ssh.notes } : {}),
    ...(ssh.fields?.length ? { fields: ssh.fields } : {}),
    ...(ssh.expires ? { expires: ssh.expires } : {}),
    pinned: ssh.pinned,
  };
}

/** A copy identity as a pending snapshot carries it. */
export function identityEditBase(identity: IdentityCopyEntry): IdentityPendingBase {
  const body = {} as Record<IdentityBodyField, string>;
  for (const f of IDENTITY_BODY_FIELDS) body[f] = identity[f];
  return {
    name: identity.name.slice(0, 500),
    ...body,
    ...(identity.notes ? { notes: identity.notes } : {}),
    ...(identity.fields?.length ? { fields: identity.fields } : {}),
    ...(identity.expires ? { expires: identity.expires } : {}),
    pinned: identity.pinned,
  };
}

/** Clock skew allowance when matching a newly adopted copy row back to a
 *  pending new item. */
const NEW_MATCH_SLACK_MS = 60_000;

function normUrl(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

function newItemArrived(entries: readonly CopyEntry[], edit: PendingEdit, changedAt: ReadonlyMap<string, number>): boolean {
  const fresh = (item: string) => {
    const at = changedAt.get(item);
    return at === undefined ? changedAt.size === 0 : at >= edit.at - NEW_MATCH_SLACK_MS;
  };
  const kind = edit.kind ?? 'login';
  if (kind === 'card' && edit.cardBase) {
    const num = edit.cardBase.number.replace(/\D/g, '');
    return entries.some((e) =>
      e.kind === 'card' &&
      fresh(e.item) &&
      (e.name === edit.cardBase!.name || (edit.cardBase!.name === '' && e.name === edit.cardBase!.holder)) &&
      e.number.replace(/\D/g, '') === num &&
      e.expMonth === edit.cardBase!.expMonth &&
      e.expYear === edit.cardBase!.expYear,
    );
  }
  if (kind === 'ssh' && edit.sshBase) {
    const fallbackName = edit.sshBase.name || edit.sshBase.label || edit.sshBase.host || '';
    return entries.some((e) =>
      e.kind === 'ssh' &&
      fresh(e.item) &&
      (e.name === edit.sshBase!.name || e.name === fallbackName) &&
      e.publicKey === edit.sshBase!.publicKey,
    );
  }
  if (kind === 'identity' && edit.identityBase) {
    const b = edit.identityBase;
    return entries.some((e) =>
      e.kind === 'identity' &&
      fresh(e.item) &&
      e.firstName === b.firstName &&
      e.lastName === b.lastName &&
      e.email === b.email &&
      e.company === b.company,
    );
  }
  if (kind === 'login') {
    const name = edit.set.name ?? edit.base.name;
    const username = edit.set.username ?? edit.base.username;
    const url = edit.set.url ?? edit.base.url;
    const normTarget = url ? normUrl(url) : '';
    // Matches extensionSync.ts: `login.name || login.url || login.username` where `login.url` is `new URL(v).href`.
    const fallbackName = name || normTarget || username;
    const password = edit.set.password;
    return entries.some((e) =>
      e.kind === 'login' &&
      fresh(e.item) &&
      (e.name === name || e.name === fallbackName) &&
      e.username === username &&
      (!normTarget || e.urls.some((u) => normUrl(u) === normTarget)) &&
      (password === undefined || e.password === password),
    );
  }
  return false;
}

/** Status of an item currently showing a local pending overlay:
 *  - `'saving'`: sealed row is still in this browser's upload queue (e.g. offline or sending)
 *  - `'waiting'`: sealed row reached the server inbox and waits for any PrivacyNotes app to adopt it */
export type PendingSyncState = 'saving' | 'waiting';

/**
 * The copy with the pending store laid over it, and the edits that still
 * wait. `changedAt` gives, per item, when the server last changed its copy
 * row (ms; absent for a row pulled before the times were kept); `syncedAt`
 * when the last pull ended, on the server's clock. An edit whose item is
 * gone from a copy pulled after the post leaves, passkeys and all.
 * `queued`: the row ids still in this browser's queue, unsent.
 */
export function overlayPending(entries: CopyEntry[], pending: readonly PendingEdit[], changedAt: ReadonlyMap<string, number>, now: number, syncedAt = 0, queued: ReadonlySet<string> = new Set()): { entries: CopyEntry[]; kept: PendingEdit[]; states: Record<string, PendingSyncState> } {
  const inCopy = new Set<string>();
  for (const e of entries) if (e.kind === 'login') for (const p of passkeysOf(e)) inCopy.add(p.credentialId);
  const kept: PendingEdit[] = [];
  const states: Record<string, PendingSyncState> = {};
  const markState = (item: string, row: string) => {
    const next: PendingSyncState = queued.has(row) ? 'saving' : 'waiting';
    if (states[item] !== 'saving') states[item] = next;
  };
  const byItem = new Map(entries.map((e, i) => [e.item, i]));
  const out = [...entries];
  for (const edit of pending) {
    // Never reached the Vault: the copy keeps its values, the notice stays.
    if (edit.notSaved) {
      kept.push(edit);
      continue;
    }
    const kind = edit.kind ?? 'login';
    if (edit.item !== null && !byItem.has(edit.item) && syncedAt > edit.at) continue;

    if (kind === 'card') {
      if (edit.item === null) {
        const expired = !queued.has(edit.row) && now - edit.at > PENDING_EDIT_MAX_MS;
        if (!edit.cardBase || expired || newItemArrived(entries, edit, changedAt)) continue;
        kept.push(edit);
        const id = pendingItemId(edit.row);
        markState(id, edit.row);
        const made: CardCopyEntry = {
          v: COPY_VERSION,
          kind: 'card',
          item: id,
          name: edit.cardBase.name,
          pinned: edit.pinned ?? edit.cardBase.pinned ?? false,
          holder: edit.cardBase.holder,
          number: edit.cardBase.number,
          expMonth: edit.cardBase.expMonth,
          expYear: edit.cardBase.expYear,
          cvv: edit.cardBase.cvv,
          ...(edit.cardBase.billingZip ? { billingZip: edit.cardBase.billingZip } : {}),
          network: edit.cardBase.network || detectCardNetwork(edit.cardBase.number),
          ...(edit.cardBase.notes ? { notes: edit.cardBase.notes } : {}),
          ...(edit.cardBase.fields?.length ? { fields: edit.cardBase.fields } : {}),
        };
        out.push(applyCardSet(made, edit.cardSet ?? {}, edit.pinned, edit.setFields, edit.addFields));
        continue;
      }
      const arrived = (changedAt.get(edit.item) ?? 0) > edit.at;
      const expired = !queued.has(edit.row) && now - edit.at > PENDING_EDIT_MAX_MS;
      const cardSet = arrived || expired ? {} : (edit.cardSet ?? {});
      const pinned = arrived || expired ? undefined : edit.pinned;
      const setFields = arrived || expired ? undefined : edit.setFields;
      const addFields = arrived || expired ? undefined : edit.addFields;
      const hasVisible = Object.keys(cardSet).length > 0 || pinned !== undefined || setFields !== undefined || !!addFields?.length;
      if (!hasVisible && !queued.has(edit.row)) continue;
      const left: PendingEdit = { ...edit, cardSet };
      if (pinned === undefined) delete left.pinned;
      if (setFields === undefined) delete left.setFields;
      if (addFields === undefined) delete left.addFields;
      kept.push(left);
      if (!hasVisible) continue;
      const at = byItem.get(edit.item);
      const target = at !== undefined ? out[at] : undefined;
      if (target && target.kind === 'card') {
        out[at!] = applyCardSet(target, cardSet, pinned, setFields, addFields);
        markState(edit.item, edit.row);
      }
      continue;
    }

    if (kind === 'ssh') {
      if (edit.item === null) {
        const expired = !queued.has(edit.row) && now - edit.at > PENDING_EDIT_MAX_MS;
        if (!edit.sshBase || expired || newItemArrived(entries, edit, changedAt)) continue;
        kept.push(edit);
        const id = pendingItemId(edit.row);
        markState(id, edit.row);
        const made: SshKeyCopyEntry = {
          v: COPY_VERSION,
          kind: 'ssh',
          item: id,
          name: edit.sshBase.name,
          ...(edit.sshBase.label ? { label: edit.sshBase.label } : {}),
          ...(edit.sshBase.host ? { host: edit.sshBase.host } : {}),
          pinned: edit.pinned ?? edit.sshBase.pinned ?? false,
          publicKey: edit.sshBase.publicKey,
          fingerprint: edit.sshBase.fingerprint,
          keyType: edit.sshBase.keyType,
          ...(edit.sshBase.notes ? { notes: edit.sshBase.notes } : {}),
          ...(edit.sshBase.fields?.length ? { fields: edit.sshBase.fields } : {}),
          ...(edit.sshBase.expires ? { expires: edit.sshBase.expires } : {}),
        };
        out.push(applySshSet(made, edit.sshSet ?? {}, edit.pinned, edit.sshFingerprint, edit.sshKeyType, edit.setFields, edit.addFields, edit.setExpires));
        continue;
      }
      const arrived = (changedAt.get(edit.item) ?? 0) > edit.at;
      const expired = !queued.has(edit.row) && now - edit.at > PENDING_EDIT_MAX_MS;
      const sshSet = arrived || expired ? {} : (edit.sshSet ?? {});
      const pinned = arrived || expired ? undefined : edit.pinned;
      const setFields = arrived || expired ? undefined : edit.setFields;
      const addFields = arrived || expired ? undefined : edit.addFields;
      const setExpires = arrived || expired ? undefined : edit.setExpires;
      const hasVisible = Object.keys(sshSet).length > 0 || pinned !== undefined || setFields !== undefined || !!addFields?.length || setExpires !== undefined;
      if (!hasVisible && !queued.has(edit.row)) continue;
      const left: PendingEdit = { ...edit, sshSet };
      if (pinned === undefined) delete left.pinned;
      if (setFields === undefined) delete left.setFields;
      if (addFields === undefined) delete left.addFields;
      if (setExpires === undefined) delete left.setExpires;
      kept.push(left);
      if (!hasVisible) continue;
      const at = byItem.get(edit.item);
      const target = at !== undefined ? out[at] : undefined;
      if (target && target.kind === 'ssh') {
        out[at!] = applySshSet(target, sshSet, pinned, edit.sshFingerprint, edit.sshKeyType, setFields, addFields, setExpires);
        markState(edit.item, edit.row);
      }
      continue;
    }

    if (kind === 'identity') {
      if (edit.item === null) {
        const expired = !queued.has(edit.row) && now - edit.at > PENDING_EDIT_MAX_MS;
        if (!edit.identityBase || expired || newItemArrived(entries, edit, changedAt)) continue;
        kept.push(edit);
        const id = pendingItemId(edit.row);
        markState(id, edit.row);
        const b = edit.identityBase;
        const made: IdentityCopyEntry = {
          v: COPY_VERSION,
          kind: 'identity',
          item: id,
          name: b.name,
          pinned: edit.pinned ?? b.pinned ?? false,
          title: b.title,
          firstName: b.firstName,
          middleName: b.middleName,
          lastName: b.lastName,
          suffix: b.suffix,
          birthDate: b.birthDate,
          username: b.username,
          company: b.company,
          jobTitle: b.jobTitle,
          ssn: b.ssn,
          passportNumber: b.passportNumber,
          licenseNumber: b.licenseNumber,
          email: b.email,
          phone: b.phone,
          address1: b.address1,
          address2: b.address2,
          address3: b.address3,
          city: b.city,
          state: b.state,
          postalCode: b.postalCode,
          country: b.country,
          ...(b.notes ? { notes: b.notes } : {}),
          ...(b.fields?.length ? { fields: b.fields } : {}),
          ...(b.expires ? { expires: b.expires } : {}),
        };
        out.push(applyIdentitySet(made, edit.identitySet ?? {}, edit.pinned, edit.setFields, edit.addFields, edit.setExpires));
        continue;
      }
      const arrived = (changedAt.get(edit.item) ?? 0) > edit.at;
      const expired = !queued.has(edit.row) && now - edit.at > PENDING_EDIT_MAX_MS;
      const identitySet = arrived || expired ? {} : (edit.identitySet ?? {});
      const pinned = arrived || expired ? undefined : edit.pinned;
      const setFields = arrived || expired ? undefined : edit.setFields;
      const addFields = arrived || expired ? undefined : edit.addFields;
      const setExpires = arrived || expired ? undefined : edit.setExpires;
      const hasVisible = Object.keys(identitySet).length > 0 || pinned !== undefined || setFields !== undefined || !!addFields?.length || setExpires !== undefined;
      if (!hasVisible && !queued.has(edit.row)) continue;
      const left: PendingEdit = { ...edit, identitySet };
      if (pinned === undefined) delete left.pinned;
      if (setFields === undefined) delete left.setFields;
      if (addFields === undefined) delete left.addFields;
      if (setExpires === undefined) delete left.setExpires;
      kept.push(left);
      if (!hasVisible) continue;
      const at = byItem.get(edit.item);
      const target = at !== undefined ? out[at] : undefined;
      if (target && target.kind === 'identity') {
        out[at!] = applyIdentitySet(target, identitySet, pinned, setFields, addFields, setExpires);
        markState(edit.item, edit.row);
      }
      continue;
    }

    // Login: newly added (without passkeys) or edit / passkey addition.
    if (edit.item === null && edit.pendingNew && !edit.addPasskeys.length) {
      const expired = !queued.has(edit.row) && now - edit.at > PENDING_EDIT_MAX_MS;
      if (expired || newItemArrived(entries, edit, changedAt)) continue;
      kept.push(edit);
      const id = pendingItemId(edit.row);
      markState(id, edit.row);
      const made: LoginCopyEntry = {
        v: COPY_VERSION,
        kind: 'login',
        item: id,
        name: edit.base.name,
        pinned: edit.pinned ?? false,
        username: edit.base.username,
        password: '',
        totp: '',
        urls: edit.base.url ? [edit.base.url] : [],
      };
      out.push(applySet(made, edit.set, edit.setExtraUrls, edit.pinned, edit.setFields, edit.addFields, edit.setExpires));
      continue;
    }

    const addPasskeys = edit.addPasskeys.filter((p) => !inCopy.has(p.credentialId));
    const arrived = edit.item !== null && (changedAt.get(edit.item) ?? 0) > edit.at;
    const expired = edit.item !== null && !addPasskeys.length && !queued.has(edit.row) && now - edit.at > PENDING_EDIT_MAX_MS;
    const set = arrived || expired ? {} : edit.set;
    const setExtraUrls = arrived || expired ? undefined : edit.setExtraUrls;
    const pinned = arrived || expired ? undefined : edit.pinned;
    const setFields = arrived || expired ? undefined : edit.setFields;
    const addFields = arrived || expired ? undefined : edit.addFields;
    const setExpires = arrived || expired ? undefined : edit.setExpires;
    // A new login waits only for its passkeys; an edit for its fields, extra URLs, expiry, pin and passkeys.
    const hasVisible = Object.keys(set).length > 0 || setExtraUrls !== undefined || pinned !== undefined || setFields !== undefined || !!addFields?.length || setExpires !== undefined;
    if (!addPasskeys.length && (edit.item === null || (!hasVisible && !queued.has(edit.row)))) continue;
    const left: PendingEdit = { ...edit, set, addPasskeys, ...(setExtraUrls !== undefined ? { setExtraUrls } : {}), ...(pinned !== undefined ? { pinned } : {}) };
    if (setExtraUrls === undefined) delete left.setExtraUrls;
    if (pinned === undefined) delete left.pinned;
    if (setFields === undefined) delete left.setFields;
    else left.setFields = setFields;
    if (addFields === undefined) delete left.addFields;
    else left.addFields = addFields;
    if (setExpires === undefined) delete left.setExpires;
    else left.setExpires = setExpires;
    kept.push(left);
    if (!addPasskeys.length && !hasVisible) continue;
    const at = edit.item !== null ? byItem.get(edit.item) : undefined;
    const target = at !== undefined ? out[at] : undefined;
    if (target && target.kind === 'login') {
      out[at!] = withPasskeys(applySet(target, set, setExtraUrls, pinned, setFields, addFields, setExpires), addPasskeys);
      if (edit.item !== null) markState(edit.item, edit.row);
    } else {
      // A new login, or an edit whose login is gone: the app makes a new one.
      const id = pendingItemId(edit.row);
      markState(id, edit.row);
      const made: LoginCopyEntry = {
        v: COPY_VERSION,
        kind: 'login',
        item: id,
        name: edit.base.name,
        pinned: pinned ?? false,
        username: edit.base.username,
        password: '',
        totp: '',
        urls: edit.base.url ? [edit.base.url] : [],
      };
      out.push(withPasskeys(applySet(made, edit.set, edit.setExtraUrls, edit.pinned, edit.setFields, edit.addFields, edit.setExpires), addPasskeys));
    }
  }
  return { entries: out, kept, states };
}
