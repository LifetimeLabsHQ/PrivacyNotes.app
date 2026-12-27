/** Sent rows are a cache (P24). A follow-up lives only here until the app assigns an item ID.
 * The store is encrypted under P with account-bound additional data and rekeyed while unlocked.
 * Only SSH display fields may persist. Private keys and passphrases must stay out of the
 * browser copy and this overlay (extensionVaultAddEdit.test.ts).
 */
import { browser } from 'wxt/browser';
import { withAccountStore } from './accountStore';
import { base64ToBytes, bytesToBase64, decryptJsonAad, encryptJsonAad, parseSitePasskey, type SignInProvider } from '@notes/shared';
import {
  COPY_VERSION, IDENTITY_BODY_FIELDS,
  type CardCopyEntry, type CopyEntry, type IdentityBodyField, type IdentityCopyEntry, type InboxCustomField,
  type InboxCustomItemField, type LoginCopyEntry, type SitePasskey, type SshKeyCopyEntry,
} from '@notes/shared/extension';
import { applyCustomSet, buildPendingCustomEntry, matchesCustomSnapshot, overlayExistingCustomEdit } from './pendingCustom';
import { detectCardNetwork } from '@web/cardBody';
import { isUuid } from '@web/uuid';
import {
  mergeFollowUp, parseCardBase, parseCustomBase, parseFollowUp, parseIdentityBase, parsePatchFields, parseSshBase,
  type CardEditSet, type CardPendingBase, type CustomEditSet, type CustomPendingBase,
  type IdentityEditSet, type IdentityPendingBase, type LoginEditSet, type PendingFollowUp,
  type PendingKind, type ReadyPendingFollowUp, type SshEditSet, type SshPendingBase,
} from './pendingFollowUp';

export type { CardEditSet, CardPendingBase, CustomPendingBase, IdentityPendingBase, LoginEditSet, PendingFollowUp, ReadyPendingFollowUp, SshPendingBase };
export const PENDING_KEY = 'pendingLogins';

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
  setSignIn?: SignInProvider | null;
  /** Updated web extra URLs from Edit Login, laid over local copy immediately
   *  while preserving any non-web `androidapp://` / `android:apk-key-hash:` entries. */
  setExtraUrls?: string[];
  /** Updated extra usernames from Add/Edit Login, laid over local copy immediately. */
  setExtraUsernames?: string[];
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
  /** Exact arrivals for other rows cannot be this item's renamed copy. */
  notItems?: string[];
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
  /** Custom item edit changes (when `kind === 'custom'`). */
  customSet?: CustomEditSet;
  setPreset?: string | null;
  upsertFields?: InboxCustomItemField[];
  removeFieldIds?: string[];
  fieldOrder?: string[];
  /** Custom item display snapshot (when `kind === 'custom'`). */
  customBase?: CustomPendingBase;
  /** Deferred edit made to a newly added pending item before the app assigns its real item id. */
  followUp?: PendingFollowUp;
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
async function readPendingInside(p: Uint8Array, tag: string, account: string): Promise<PendingEdit[]> {
  const stored = await browser.storage.local.get([PENDING_KEY, DROPPED_KEY]);
  const got = stored[PENDING_KEY] as StoredPending | undefined;
  const dropped = new Set((stored[DROPPED_KEY] as string[] | undefined) ?? []);
  if (!got || got.tag !== tag) return [];
  let list: PendingEdit[] | null = null;
  try {
    const raw = decryptJsonAad<unknown>(base64ToBytes(got.ciphertext), base64ToBytes(got.nonce), p, pendingAad(account));
    if (Array.isArray(raw)) list = raw.map(parseEdit).filter((e): e is PendingEdit => e !== null);
  } catch {
    // Not under this key.
  }
  if (list) {
    if (!list.some((e) => dropped.has(e.row))) return list;
    const kept = list.map((e): PendingEdit => (dropped.has(e.row) ? { ...e, notSaved: true } : e));
    await writePendingInside(kept, p, tag, account);
    for (const e of list) dropped.delete(e.row);
    if (dropped.size) await browser.storage.local.set({ [DROPPED_KEY]: [...dropped] });
    else await browser.storage.local.remove(DROPPED_KEY);
    return kept;
  }
  await browser.storage.local.remove(PENDING_KEY);
  return [];
}

/** The queue dropped a row for good: the next read marks its edit not saved. */
async function markPendingDroppedInside(row: string): Promise<void> {
  const list = ((await browser.storage.local.get(DROPPED_KEY))[DROPPED_KEY] as string[] | undefined) ?? [];
  await browser.storage.local.set({ [DROPPED_KEY]: [...list.filter((r) => r !== row), row].slice(-200) });
}

/** Whether the store holds a passkey the copy does not show yet. */
export async function pendingHoldsPasskey(): Promise<boolean> {
  const got = (await browser.storage.local.get(PENDING_KEY))[PENDING_KEY] as StoredPending | undefined;
  return got?.passkeys === true;
}

async function writePendingInside(list: PendingEdit[], p: Uint8Array, tag: string, account: string, expectedTag = tag): Promise<void> {
  // An empty view from a stale reader never authorizes replacing the store.
  const current = (await browser.storage.local.get(PENDING_KEY))[PENDING_KEY] as StoredPending | undefined;
  if (current && current.tag !== expectedTag) return;
  if (!list.length) return void (await browser.storage.local.remove(PENDING_KEY));
  const { ciphertext, nonce } = encryptJsonAad(list, p, pendingAad(account));
  const passkeys = list.some((e) => !e.notSaved && e.addPasskeys.length > 0);
  await browser.storage.local.set({ [PENDING_KEY]: { tag, ciphertext: bytesToBase64(ciphertext), nonce: bytesToBase64(nonce), passkeys } satisfies StoredPending });
}

/** The apps moved to a new key while this browser is unlocked: the store
 *  moves with it. Called with both keys before the old one is forgotten. */
async function rekeyPendingInside(oldP: Uint8Array, oldTag: string, newP: Uint8Array, newTag: string, account: string): Promise<void> {
  const list = await readPendingInside(oldP, oldTag, account);
  if (!list.length) return;
  await writePendingInside(list, newP, newTag, account, oldTag);
}

/** Add one accepted post. */
async function addPendingInside(edit: PendingEdit, p: Uint8Array, tag: string, account: string): Promise<void> {
  const list = await readPendingInside(p, tag, account);
  // Strip any unexpected fields (defensive barrier against SSH secrets).
  const safe = parseEdit(edit);
  if (!safe) return;
  await writePendingInside([...list.filter((e) => e.row !== safe.row), safe], p, tag, account);
}

/** Attach or merge a follow-up edit onto an existing pending new item (`item === null`). */
async function updatePendingFollowUpInside(row: string, patch: PendingFollowUp, p: Uint8Array, tag: string, account: string): Promise<boolean> {
  const list = await readPendingInside(p, tag, account);
  const idx = list.findIndex((e) => e.row === row && e.item === null && !e.notSaved);
  if (idx < 0) return false;
  const cur = list[idx]!;
  const followUp = mergeFollowUp(cur.followUp, patch);
  const next = [...list];
  next[idx] = followUp ? { ...cur, followUp } : cur;
  await writePendingInside(next, p, tag, account);
  return true;
}

type Arrival = { row: string; kind: PendingKind; item: string };

function excludeClaimedItems(kept: PendingEdit[], arrivals: Arrival[]) {
  if (!arrivals.length) return;
  for (const [i, edit] of kept.entries()) {
    if (!edit.pendingNew || edit.item !== null || edit.notSaved) continue;
    const ids = arrivals.filter(a => a.kind === (edit.kind ?? 'login') && a.row !== edit.row).map(a => a.item);
    if (ids.length) kept[i] = { ...edit, notItems: [...new Set([...(edit.notItems ?? []), ...ids])] };
  }
}

/** Atomically swap a promoted pending new row with its real `*edit` pending row (or drop it). */
async function replacePendingRowInside(oldRow: string, replacement: PendingEdit | null, p: Uint8Array, tag: string, account: string, claimedItem?: string): Promise<boolean> {
  const list = await readPendingInside(p, tag, account);
  const previous = list.find((e) => e.row === oldRow);
  if (!previous) return false;
  const filtered = list.filter((e) => e.row !== oldRow && (!replacement || e.row !== replacement.row));
  const safe = replacement ? parseEdit(replacement) : null;
  const item = safe?.item ?? claimedItem;
  if (item) excludeClaimedItems(filtered, [{ row: oldRow, kind: (safe ?? previous).kind ?? 'login', item }]);
  await writePendingInside(safe ? [...filtered, safe] : filtered, p, tag, account);
  return true;
}

const store = {
  readPending: readPendingInside,
  writePending: writePendingInside,
  rekeyPending: rekeyPendingInside,
  addPending: addPendingInside,
  updatePendingFollowUp: updatePendingFollowUpInside,
  replacePendingRow: replacePendingRowInside,
  markPendingDropped: markPendingDroppedInside,
};

export function withPendingStore<T>(work: (locked: typeof store) => Promise<T>): Promise<T> {
  return withAccountStore(() => work(store));
}

function serialized<A extends unknown[], T>(op: (...args: A) => Promise<T>) {
  return (...args: A) => withAccountStore(() => op(...args));
}

export const readPending = serialized(store.readPending);
export const writePending = serialized(store.writePending);
export const rekeyPending = serialized(store.rekeyPending);
export const addPending = serialized(store.addPending);
export const updatePendingFollowUp = serialized(store.updatePendingFollowUp);
export const replacePendingRow = serialized(store.replacePendingRow);
export const markPendingDropped = serialized(store.markPendingDropped);

function parseEdit(x: unknown): PendingEdit | null {
  const r = x as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || typeof r.row !== 'string' || !(r.item === null || typeof r.item === 'string') || typeof r.at !== 'number') return null;
  const kind: PendingKind | undefined =
    r.kind === 'card' || r.kind === 'ssh' || r.kind === 'identity' || r.kind === 'custom' || r.kind === 'login' ? r.kind : undefined;
  const patch = parsePatchFields(r);
  const b = (r.base ?? {}) as Record<string, unknown>;
  const base = { name: String(b.name ?? ''), username: String(b.username ?? ''), url: String(b.url ?? '') };
  const addPasskeys = Array.isArray(r.addPasskeys) ? r.addPasskeys.map(parseSitePasskey).filter((p): p is SitePasskey => p !== null) : [];
  const cardBase = parseCardBase(r.cardBase);
  const sshBase = parseSshBase(r.sshBase);
  const identityBase = parseIdentityBase(r.identityBase);
  const customBase = parseCustomBase(r.customBase);
  const followUp = parseFollowUp(r.followUp);
  const notItems = r.pendingNew === true && Array.isArray(r.notItems) ? r.notItems.filter(isUuid) : [];
  return {
    row: r.row,
    ...(kind && kind !== 'login' ? { kind } : {}),
    item: r.item,
    at: r.at,
    ...patch,
    set: patch.set ?? {},
    addPasskeys,
    ...(r.pendingNew === true ? { pendingNew: true as const } : {}),
    ...(notItems.length ? { notItems: [...new Set(notItems)] } : {}),
    base,
    ...(cardBase ? { cardBase } : {}),
    ...(sshBase ? { sshBase } : {}),
    ...(identityBase ? { identityBase } : {}),
    ...(customBase ? { customBase } : {}),
    ...(followUp ? { followUp } : {}),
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
  setSignIn?: SignInProvider | null,
  setExtraUsernames?: string[],
): LoginCopyEntry {
  const next = { ...e };
  if (set.name !== undefined) next.name = set.name;
  if (setSignIn === null) delete next.signIn;
  else if (setSignIn) next.signIn = setSignIn;
  if (set.username !== undefined) next.username = set.username;
  if (setExtraUsernames !== undefined) {
    if (setExtraUsernames.length) next.extraUsernames = setExtraUsernames;
    else delete next.extraUsernames;
  }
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
      e.customSet?.name ||
      e.base.name ||
      e.cardBase?.name ||
      e.sshBase?.name ||
      e.identityBase?.name ||
      e.customBase?.name ||
      '',
  }));
}

/** The id an item the extension made shows under until the copy has it. */
export const pendingItemId = (row: string) => `pending:${row}`;
/** True while an entry still carries its synthetic `pending:<row>` id. */
export const isPendingItem = (item: string) => item.startsWith(pendingItemId(''));
/** Extract the inbox row id from a synthetic `pending:<row>` item id. */
export const pendingRowId = (item: string): string | null => (isPendingItem(item) ? item.slice(pendingItemId('').length) : null);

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

/** Allow for clock skew between a pending creation and its first copy. */
const NEW_MATCH_SLACK_MS = 60_000;

function normUrl(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

function applyFollowUp(entry: CopyEntry, f: PendingFollowUp): CopyEntry {
  if (entry.kind === 'login') return applySet(entry, f.set ?? {}, f.setExtraUrls, f.pinned, f.setFields, f.addFields, f.setExpires, f.setSignIn, f.setExtraUsernames);
  if (entry.kind === 'card') return applyCardSet(entry, f.cardSet ?? {}, f.pinned, f.setFields, f.addFields);
  if (entry.kind === 'ssh') return applySshSet(entry, f.sshSet ?? {}, f.pinned, f.sshFingerprint, f.sshKeyType, f.setFields, f.addFields, f.setExpires);
  if (entry.kind === 'identity') return applyIdentitySet(entry, f.identitySet ?? {}, f.pinned, f.setFields, f.addFields, f.setExpires);
  if (entry.kind === 'custom') return applyCustomSet(entry, f.customSet ?? {}, f.setPreset, f.upsertFields, f.removeFieldIds, f.fieldOrder, f.pinned, f.setExpires);
  return entry;
}

function buildPendingLoginEntry(id: string, edit: PendingEdit): LoginCopyEntry {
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
  const baseEntry = applySet(made, edit.set, edit.setExtraUrls, edit.pinned, edit.setFields, edit.addFields, edit.setExpires, edit.setSignIn, edit.setExtraUsernames);
  return edit.followUp ? applyFollowUp(baseEntry, edit.followUp) as LoginCopyEntry : baseEntry;
}

function findArrivedNewItem(entries: readonly CopyEntry[], edit: PendingEdit, changedAt: ReadonlyMap<string, number>, claimedInPass: ReadonlySet<string>): CopyEntry | undefined {
  const fresh = (item: string) => !claimedInPass.has(item) && !edit.notItems?.includes(item) &&
    (!changedAt.size || (changedAt.get(item) ?? -Infinity) >= edit.at - NEW_MATCH_SLACK_MS);
  const kind = edit.kind ?? 'login';
  if (kind === 'card' && edit.cardBase) {
    const num = edit.cardBase.number.replace(/\D/g, '');
    return entries.find((e) =>
      e.kind === 'card' &&
      fresh(e.item) &&
      (e.name === edit.cardBase!.name || edit.cardBase!.name === '') &&
      e.number.replace(/\D/g, '') === num &&
      e.expMonth === edit.cardBase!.expMonth &&
      e.expYear === edit.cardBase!.expYear,
    );
  }
  if (kind === 'ssh' && edit.sshBase) {
    const fallbackName = edit.sshBase.name || edit.sshBase.label || edit.sshBase.host || '';
    return entries.find((e) =>
      e.kind === 'ssh' &&
      fresh(e.item) &&
      (e.name === edit.sshBase!.name || e.name === fallbackName) &&
      e.publicKey === edit.sshBase!.publicKey,
    );
  }
  if (kind === 'identity' && edit.identityBase) {
    const b = edit.identityBase;
    return entries.find((e) =>
      e.kind === 'identity' &&
      fresh(e.item) &&
      e.firstName === b.firstName &&
      e.lastName === b.lastName &&
      e.email === b.email &&
      e.company === b.company,
    );
  }
  if (kind === 'custom' && edit.customBase) {
    return entries.find((e) => e.kind === 'custom' && fresh(e.item) && matchesCustomSnapshot(e, edit.customBase!));
  }
  if (kind === 'login') {
    const name = edit.set.name ?? edit.base.name;
    const username = edit.set.username ?? edit.base.username;
    const url = edit.set.url ?? edit.base.url;
    const normTarget = url ? normUrl(url) : '';
    // Matches extensionSync.ts: `login.name || login.url || login.username` where `login.url` is `new URL(v).href`.
    const fallbackName = name || normTarget || username;
    const password = edit.set.password;
    return entries.find((e) =>
      e.kind === 'login' &&
      fresh(e.item) &&
      (e.name === name || e.name === fallbackName) &&
      e.username === username &&
      (e.signIn ?? null) === (edit.setSignIn ?? null) &&
      (!normTarget || e.urls.some((u) => normUrl(u) === normTarget)) &&
      (password === undefined || e.password === password),
    );
  }
  return undefined;
}

function matchesRenamedSnapshot(e: CopyEntry, edit: PendingEdit): boolean {
  if (e.kind === 'custom' && edit.customBase) return matchesCustomSnapshot(e, edit.customBase, true);
  const b = edit.sshBase;
  if (e.kind !== 'ssh' || !b?.publicKey || e.publicKey !== b.publicKey) return false;
  return e.label === b.label && e.host === b.host && e.fingerprint === b.fingerprint &&
    e.keyType === b.keyType && e.notes === b.notes && e.expires === b.expires &&
    e.pinned === (b.pinned ?? false) && (e.fields?.length ?? 0) === (b.fields?.length ?? 0) &&
    (b.fields ?? []).every((f, i) => {
      const other = e.fields![i]!;
      return f.label === other.label && f.type === other.type && f.value === other.value;
    });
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
export function overlayPending(entries: CopyEntry[], pending: readonly PendingEdit[], changedAt: ReadonlyMap<string, number>, now: number, syncedAt = 0, queued: ReadonlySet<string> = new Set()): { entries: CopyEntry[]; kept: PendingEdit[]; states: Record<string, PendingSyncState>; readyFollowUps: ReadyPendingFollowUp[]; settledNew: { row: string; item: string }[] } {
  const inCopy = new Set<string>();
  for (const e of entries) if (e.kind === 'login') for (const p of passkeysOf(e)) inCopy.add(p.credentialId);
  const kept: PendingEdit[] = [];
  const states: Record<string, PendingSyncState> = {};
  const readyFollowUps: ReadyPendingFollowUp[] = [];
  const arrivals: Arrival[] = [];
  const claimedInPass = new Set<string>();
  const settledNew: { row: string; item: string }[] = [];
  const markState = (item: string, row: string) => {
    const next: PendingSyncState = queued.has(row) ? 'saving' : 'waiting';
    if (states[item] !== 'saving') states[item] = next;
  };
  const byItem = new Map(entries.map((e, i) => [e.item, i]));
  const out = [...entries];
  // Only the app knows the inbox row's UUIDv8. A unique snapshot can retire a
  // display cache, but cannot resolve an edit target (extensionVaultAddEdit.test.ts).
  const renamed = (edit: PendingEdit) => {
    if (!edit.pendingNew || edit.followUp || queued.has(edit.row)) return false;
    const copies = entries.filter((e) => e.kind === edit.kind && e.item[14] === '8' && isUuid(e.item) &&
      /[89ab]/i.test(e.item[19]!) && (changedAt.get(e.item) ?? -Infinity) >= edit.at - NEW_MATCH_SLACK_MS &&
      !claimedInPass.has(e.item) && !edit.notItems?.includes(e.item) && matchesRenamedSnapshot(e, edit));
    if (copies.length !== 1) return false;
    const copy = copies[0]!;
    return !pending.some((other) => other !== edit && other.item === null && other.kind === edit.kind &&
      (matchesRenamedSnapshot(copy, other) || findArrivedNewItem(copies, other, changedAt, claimedInPass)));
  };
  const handleArrivedNew = (edit: PendingEdit, kind: PendingKind, arrived: CopyEntry) => {
    claimedInPass.add(arrived.item);
    arrivals.push({ row: edit.row, kind, item: arrived.item });
    if (!edit.followUp) {
      settledNew.push({ row: edit.row, item: arrived.item });
      return;
    }
    kept.push(edit);
    const idx = byItem.get(arrived.item);
    if (idx !== undefined) {
      out[idx] = applyFollowUp(out[idx]!, edit.followUp);
      states[arrived.item] = 'saving';
    }
    readyFollowUps.push({ row: edit.row, kind, target: arrived, followUp: edit.followUp });
  };
  for (const edit of pending) {
    // Never reached the Vault: the copy keeps its values, the notice stays.
    if (edit.notSaved) {
      kept.push(edit);
      continue;
    }
    const kind = edit.kind ?? 'login';
    // A follow-up cannot be sent until the copy supplies the new item's id.
    const hasUnsentEdit = edit.item === null && !!edit.followUp;
    const expired = !hasUnsentEdit && !queued.has(edit.row) && now - edit.at > PENDING_EDIT_MAX_MS;
    if (edit.item !== null && !byItem.has(edit.item) && syncedAt > edit.at) continue;

    if (kind === 'card' || kind === 'ssh' || kind === 'identity') {
      if (edit.item !== null) {
        const settled = (changedAt.get(edit.item) ?? 0) > edit.at || expired;
        const key = `${kind}Set` as const;
        const set = settled ? {} : (edit[key] ?? {});
        const left: PendingEdit = { ...edit, [key]: set };
        if (settled || edit.pinned === undefined) delete left.pinned;
        if (settled || edit.setFields === undefined) delete left.setFields;
        if (settled || edit.addFields === undefined) delete left.addFields;
        if (kind !== 'card' && (settled || edit.setExpires === undefined)) delete left.setExpires;
        const hasVisible = Object.keys(set).length > 0 || left.pinned !== undefined || left.setFields !== undefined ||
          !!left.addFields?.length || (kind !== 'card' && left.setExpires !== undefined);
        if (!hasVisible && !queued.has(edit.row)) continue;
        kept.push(left);
        if (!hasVisible) continue;
        const at = byItem.get(edit.item);
        if (at !== undefined && out[at]?.kind === kind) {
          out[at] = applyFollowUp(out[at], left);
          markState(edit.item, edit.row);
        }
        continue;
      }
      if (kind === 'card') {
        const arrived = edit.cardBase && !expired ? findArrivedNewItem(entries, edit, changedAt, claimedInPass) : undefined;
        if (arrived) {
          handleArrivedNew(edit, 'card', arrived);
          continue;
        }
        if (!edit.cardBase || expired) continue;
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
        const baseEntry = applyCardSet(made, edit.cardSet ?? {}, edit.pinned, edit.setFields, edit.addFields);
        out.push(edit.followUp ? applyFollowUp(baseEntry, edit.followUp) : baseEntry);
        continue;
      }
      if (kind === 'ssh') {
        const arrived = edit.sshBase && !expired ? findArrivedNewItem(entries, edit, changedAt, claimedInPass) : undefined;
        if (arrived) {
          handleArrivedNew(edit, 'ssh', arrived);
          continue;
        }
        if (!edit.sshBase || expired || renamed(edit)) continue;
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
        const baseEntry = applySshSet(made, edit.sshSet ?? {}, edit.pinned, edit.sshFingerprint, edit.sshKeyType, edit.setFields, edit.addFields, edit.setExpires);
        out.push(edit.followUp ? applyFollowUp(baseEntry, edit.followUp) : baseEntry);
        continue;
      }
      if (kind === 'identity') {
        const arrived = edit.identityBase && !expired ? findArrivedNewItem(entries, edit, changedAt, claimedInPass) : undefined;
        if (arrived) {
          handleArrivedNew(edit, 'identity', arrived);
          continue;
        }
        if (!edit.identityBase || expired) continue;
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
        const baseEntry = applyIdentitySet(made, edit.identitySet ?? {}, edit.pinned, edit.setFields, edit.addFields, edit.setExpires);
        out.push(edit.followUp ? applyFollowUp(baseEntry, edit.followUp) : baseEntry);
        continue;
      }
    }

    if (kind === 'custom') {
      if (edit.item === null) {
        const arrived = edit.customBase && !expired ? findArrivedNewItem(entries, edit, changedAt, claimedInPass) : undefined;
        if (arrived) { handleArrivedNew(edit, 'custom', arrived); continue; }
        if (!edit.customBase || expired || renamed(edit)) continue;
        kept.push(edit);
        const id = pendingItemId(edit.row);
        markState(id, edit.row);
        out.push(buildPendingCustomEntry(id, edit.customBase, edit, applyFollowUp));
        continue;
      }
      const settled = (changedAt.get(edit.item) ?? 0) > edit.at || expired;
      const at = byItem.get(edit.item);
      const res = overlayExistingCustomEdit(edit, settled, queued.has(edit.row), at !== undefined ? out[at] : undefined);
      if (res.kept) kept.push(res.kept);
      if (res.updated && at !== undefined) {
        out[at] = res.updated;
        markState(edit.item, edit.row);
      }
      continue;
    }

    // Login: newly added (without passkeys) or edit / passkey addition.
    if (edit.item === null && edit.pendingNew && !edit.addPasskeys.length) {
      const arrived = !expired ? findArrivedNewItem(entries, edit, changedAt, claimedInPass) : undefined;
      if (arrived) {
        handleArrivedNew(edit, 'login', arrived);
        continue;
      }
      if (expired) continue;
      kept.push(edit);
      const id = pendingItemId(edit.row);
      markState(id, edit.row);
      out.push(buildPendingLoginEntry(id, edit));
      continue;
    }

    const addPasskeys = edit.addPasskeys.filter((p) => !inCopy.has(p.credentialId));
    if (edit.item === null && !addPasskeys.length && edit.addPasskeys.length > 0) {
      const pkIds = new Set(edit.addPasskeys.map((p) => p.credentialId));
      const arrived = entries.find((e) => e.kind === 'login' && passkeysOf(e).some((p) => pkIds.has(p.credentialId)));
      if (arrived) handleArrivedNew(edit, 'login', arrived);
      continue;
    }
    const arrived = edit.item !== null && (changedAt.get(edit.item) ?? 0) > edit.at;
    const settled = arrived || (edit.item !== null && !addPasskeys.length && expired);
    const set = settled ? {} : edit.set;
    const setSignIn = settled ? undefined : edit.setSignIn;
    const setExtraUrls = settled ? undefined : edit.setExtraUrls;
    const setExtraUsernames = settled ? undefined : edit.setExtraUsernames;
    const pinned = settled ? undefined : edit.pinned;
    const setFields = settled ? undefined : edit.setFields;
    const addFields = settled ? undefined : edit.addFields;
    const setExpires = settled ? undefined : edit.setExpires;
    // A new login waits only for its passkeys; an edit for its fields, extra URLs/usernames, expiry, pin and passkeys.
    const hasVisible = Object.keys(set).length > 0 || setSignIn !== undefined || setExtraUrls !== undefined || setExtraUsernames !== undefined || pinned !== undefined || setFields !== undefined || !!addFields?.length || setExpires !== undefined;
    if (!addPasskeys.length && (edit.item === null || (!hasVisible && !queued.has(edit.row)))) continue;
    const left: PendingEdit = { ...edit, set, addPasskeys, ...(setExtraUrls !== undefined ? { setExtraUrls } : {}), ...(setExtraUsernames !== undefined ? { setExtraUsernames } : {}), ...(pinned !== undefined ? { pinned } : {}) };
    if (setSignIn === undefined) delete left.setSignIn;
    if (setExtraUrls === undefined) delete left.setExtraUrls;
    if (setExtraUsernames === undefined) delete left.setExtraUsernames;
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
      out[at!] = withPasskeys(applySet(target, set, setExtraUrls, pinned, setFields, addFields, setExpires, setSignIn, setExtraUsernames), addPasskeys);
      if (edit.item !== null) markState(edit.item, edit.row);
    } else {
      // A new login, or an edit whose login is gone: the app makes a new one.
      const id = pendingItemId(edit.row);
      markState(id, edit.row);
      out.push(withPasskeys(buildPendingLoginEntry(id, edit), addPasskeys));
    }
  }
  excludeClaimedItems(kept, arrivals);
  return { entries: out, kept, states, readyFollowUps, settledNew };
}
