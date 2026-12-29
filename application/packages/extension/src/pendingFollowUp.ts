/**
 * Follow-up edits attached to a newly added pending vault item before the app
 * adopts its creation row and assigns a real vault item id. Keeps the original
 * creation snapshot untouched so `overlayPending` can still match the arrived
 * copy row and promote the follow-up into a real proof-bearing `*edit` row.
 */
import { isSignInProvider, type SignInProvider } from '@notes/shared';
import { browser } from 'wxt/browser';
import { isSpaceId } from '@web/spaceIds';
import { SESSION_KEY } from './accountStore';
import {
  CARD_EDIT_FIELDS,
  CUSTOM_EDIT_FIELDS,
  IDENTITY_BODY_FIELDS,
  IDENTITY_EDIT_FIELDS,
  LOGIN_EDIT_FIELDS,
  isIsoExpiryDay,
  parseInboxCustomFields,
  parseInboxCustomItemFields,
  type CopyEntry,
  type CustomEditField,
  type IdentityBodyField,
  type IdentityEditField,
  type InboxCustomField,
  type InboxCustomItemField,
} from '@notes/shared/extension';

export type PendingKind = 'login' | 'card' | 'ssh' | 'identity' | 'custom';
export type LoginEditSet = Partial<Record<'name' | 'url' | 'username' | 'password' | 'totp' | 'notes', string>>;
export type CardEditSet = Partial<Record<'name' | 'cardholderName' | 'cardNumber' | 'expMonth' | 'expYear' | 'cvv' | 'billingZip' | 'notes', string>>;
/** Non-secret SSH fields only; privateKey and passphrase never enter pending storage. */
export type SshEditSet = Partial<Record<'name' | 'label' | 'host' | 'publicKey' | 'notes', string>>;
export type IdentityEditSet = Partial<Record<IdentityEditField, string>>;
export type CustomEditSet = Partial<Record<CustomEditField, string>>;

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

export interface CustomPendingBase {
  name: string;
  preset?: string;
  website?: string;
  notes?: string;
  fields?: InboxCustomItemField[];
  expires?: string;
  pinned?: boolean;
}

export interface PendingFollowUp {
  spaceId?: string;
  set?: LoginEditSet;
  cardSet?: CardEditSet;
  sshSet?: SshEditSet;
  identitySet?: IdentityEditSet;
  customSet?: CustomEditSet;
  setPreset?: string | null;
  upsertFields?: InboxCustomItemField[];
  removeFieldIds?: string[];
  fieldOrder?: string[];
  sshFingerprint?: string;
  sshKeyType?: string;
  setSignIn?: SignInProvider | null;
  setExtraUrls?: string[];
  setExtraUsernames?: string[];
  setFields?: InboxCustomField[];
  addFields?: InboxCustomField[];
  setExpires?: string | null;
  pinned?: boolean;
  pinProtected?: true;
}

export interface ReadyPendingFollowUp {
  row: string;
  kind: PendingKind;
  target: CopyEntry;
  followUp: PendingFollowUp;
}

export const PENDING_RESOLVED_KEY = 'pendingResolved';
const MAX_RESOLVED = 50;

function pickStrings<K extends string>(raw: unknown, keys: readonly K[]): Partial<Record<K, string>> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const s = raw as Record<string, unknown>;
  const out: Partial<Record<K, string>> = {};
  for (const k of keys) if (typeof s[k] === 'string') out[k] = s[k] as string;
  return Object.keys(out).length ? out : undefined;
}

export function parseCardBase(raw: unknown): CardPendingBase | undefined {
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

export function parseSshBase(raw: unknown): SshPendingBase | undefined {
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

export function parseIdentityBase(raw: unknown): IdentityPendingBase | undefined {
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

export function parseCustomBase(raw: unknown): CustomPendingBase | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const b = raw as Record<string, unknown>;
  const fields = b.fields !== undefined ? parseInboxCustomItemFields(b.fields) : null;
  return {
    name: String(b.name ?? ''),
    ...(typeof b.preset === 'string' && b.preset ? { preset: b.preset } : {}),
    ...(typeof b.website === 'string' && b.website ? { website: b.website } : {}),
    ...(typeof b.notes === 'string' && b.notes ? { notes: b.notes } : {}),
    ...(fields?.length ? { fields } : {}),
    ...(isIsoExpiryDay(b.expires) ? { expires: b.expires } : {}),
    ...(typeof b.pinned === 'boolean' ? { pinned: b.pinned } : {}),
  };
}

export function parseFollowUp(raw: unknown): PendingFollowUp | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const patch = parsePatchFields(r);
  if (patch.setFields !== undefined) delete patch.addFields;
  if (r.pinProtected === true) patch.pinProtected = true;
  // SSH display metadata alone cannot be promoted to an edit.
  return Object.keys(patch).some((key) => key !== 'sshFingerprint' && key !== 'sshKeyType') ? patch : undefined;
}

export function parsePatchFields(r: Record<string, unknown>): PendingFollowUp {
  const set = pickStrings(r.set, LOGIN_EDIT_FIELDS);
  const cardSet = pickStrings(r.cardSet, CARD_EDIT_FIELDS);
  const sshSet = pickStrings(r.sshSet, SSH_SET_FIELDS);
  const identitySet = pickStrings(r.identitySet, IDENTITY_EDIT_FIELDS);
  const customSet = pickStrings(r.customSet, CUSTOM_EDIT_FIELDS);
  const setPreset = r.setPreset === null ? null : typeof r.setPreset === 'string' && r.setPreset ? r.setPreset : undefined;
  const upsertFieldsRaw = r.upsertFields !== undefined ? parseInboxCustomItemFields(r.upsertFields) : null;
  const upsertFields = upsertFieldsRaw?.length ? upsertFieldsRaw : undefined;
  const removeFieldIds = Array.isArray(r.removeFieldIds)
    ? r.removeFieldIds.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : undefined;
  const fieldOrder = Array.isArray(r.fieldOrder)
    ? r.fieldOrder.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : undefined;
  const setSignIn = r.setSignIn === null || isSignInProvider(r.setSignIn) ? r.setSignIn : undefined;
  const setExtraUrls = Array.isArray(r.setExtraUrls)
    ? r.setExtraUrls.filter((u): u is string => typeof u === 'string')
    : undefined;
  const setExtraUsernames = Array.isArray(r.setExtraUsernames)
    ? r.setExtraUsernames.filter((u): u is string => typeof u === 'string')
    : undefined;
  const setFields = r.setFields !== undefined ? (parseInboxCustomFields(r.setFields) ?? undefined) : undefined;
  const addFieldsRaw = r.addFields !== undefined ? parseInboxCustomFields(r.addFields) : null;
  const addFields = addFieldsRaw?.length ? addFieldsRaw : undefined;
  const setExpires = r.setExpires === null ? null : isIsoExpiryDay(r.setExpires) ? r.setExpires : undefined;
  const pinned = typeof r.pinned === 'boolean' ? r.pinned : undefined;
  const sshFingerprint = typeof r.sshFingerprint === 'string' ? r.sshFingerprint : undefined;
  const sshKeyType = typeof r.sshKeyType === 'string' ? r.sshKeyType : undefined;
  return {
    ...(set ? { set } : {}),
    ...(isSpaceId(r.spaceId) ? { spaceId: r.spaceId } : {}),
    ...(cardSet ? { cardSet } : {}),
    ...(sshSet ? { sshSet } : {}),
    ...(identitySet ? { identitySet } : {}),
    ...(customSet ? { customSet } : {}),
    ...(setPreset !== undefined ? { setPreset } : {}),
    ...(upsertFields ? { upsertFields } : {}),
    ...(removeFieldIds?.length ? { removeFieldIds } : {}),
    ...(fieldOrder?.length ? { fieldOrder } : {}),
    ...(sshFingerprint !== undefined ? { sshFingerprint } : {}),
    ...(sshKeyType !== undefined ? { sshKeyType } : {}),
    ...(setSignIn !== undefined ? { setSignIn } : {}),
    ...(setExtraUrls !== undefined ? { setExtraUrls } : {}),
    ...(setExtraUsernames !== undefined ? { setExtraUsernames } : {}),
    ...(setFields !== undefined ? { setFields } : {}),
    ...(addFields !== undefined ? { addFields } : {}),
    ...(setExpires !== undefined ? { setExpires } : {}),
    ...(pinned !== undefined ? { pinned } : {}),
  };
}

export function mergeFollowUp(prev: PendingFollowUp | undefined, patch: PendingFollowUp): PendingFollowUp | undefined {
  const merged: PendingFollowUp = { ...prev };
  if (patch.set) merged.set = { ...merged.set, ...patch.set };
  if (patch.spaceId) merged.spaceId = patch.spaceId;
  if (patch.cardSet) merged.cardSet = { ...merged.cardSet, ...patch.cardSet };
  if (patch.sshSet) merged.sshSet = { ...merged.sshSet, ...patch.sshSet };
  if (patch.identitySet) merged.identitySet = { ...merged.identitySet, ...patch.identitySet };
  if (patch.customSet) merged.customSet = { ...merged.customSet, ...patch.customSet };
  if (patch.setPreset !== undefined) merged.setPreset = patch.setPreset;
  if (patch.upsertFields?.length || patch.removeFieldIds?.length) {
    const removed = new Set(merged.removeFieldIds ?? []);
    const upsertMap = new Map((merged.upsertFields ?? []).map((f) => [f.id, f] as const));
    for (const id of patch.removeFieldIds ?? []) {
      upsertMap.delete(id);
      removed.add(id);
    }
    for (const f of patch.upsertFields ?? []) {
      removed.delete(f.id);
      upsertMap.set(f.id, f);
    }
    merged.upsertFields = upsertMap.size ? [...upsertMap.values()] : undefined;
    merged.removeFieldIds = removed.size ? [...removed] : undefined;
  }
  if (patch.fieldOrder !== undefined) merged.fieldOrder = patch.fieldOrder;
  if (merged.removeFieldIds?.length && merged.fieldOrder?.length) {
    const removed = new Set(merged.removeFieldIds);
    merged.fieldOrder = merged.fieldOrder.filter((id) => !removed.has(id));
  }
  if (patch.sshFingerprint !== undefined) merged.sshFingerprint = patch.sshFingerprint;
  if (patch.sshKeyType !== undefined) merged.sshKeyType = patch.sshKeyType;
  if (patch.setSignIn !== undefined) merged.setSignIn = patch.setSignIn;
  if (patch.setExtraUrls !== undefined) merged.setExtraUrls = patch.setExtraUrls;
  if (patch.setExtraUsernames !== undefined) merged.setExtraUsernames = patch.setExtraUsernames;
  if (patch.setFields !== undefined) {
    merged.setFields = patch.setFields;
    delete merged.addFields;
  } else if (patch.addFields?.length) {
    if (merged.setFields !== undefined) merged.setFields = [...merged.setFields, ...patch.addFields];
    else merged.addFields = [...(merged.addFields ?? []), ...patch.addFields];
  }
  if (patch.setExpires !== undefined) merged.setExpires = patch.setExpires;
  if (patch.pinned !== undefined) merged.pinned = patch.pinned;
  if (patch.pinProtected === true) merged.pinProtected = true;
  return parseFollowUp(merged);
}

/** Remember recently adopted `pending:<row>` -> real vault UUID mappings in RAM-only session storage. */
export async function rememberResolvedPending(pairs: readonly { row: string; item: string }[]): Promise<void> {
  if (!pairs.length) return;
  try {
    const got = (await browser.storage.session.get(PENDING_RESOLVED_KEY))[PENDING_RESOLVED_KEY];
    // Both writers hold withPendingStore, which shares the lock with lockLogins.
    if (!(await browser.storage.session.get(SESSION_KEY))[SESSION_KEY]) return;
    const map: Record<string, string> = Object.assign(Object.create(null), got && typeof got === 'object' ? got : {});
    for (const { row, item } of pairs) map[row] = item;
    const keys = Object.keys(map);
    if (keys.length > MAX_RESOLVED) {
      for (const drop of keys.slice(0, keys.length - MAX_RESOLVED)) delete map[drop];
    }
    await browser.storage.session.set({ [PENDING_RESOLVED_KEY]: map });
  } catch {
    /* ignore */
  }
}

export async function lookupResolvedPending(row: string): Promise<string | null> {
  try {
    const got = (await browser.storage.session.get(PENDING_RESOLVED_KEY))[PENDING_RESOLVED_KEY];
    if (!got || typeof got !== 'object' || !Object.hasOwn(got, row)) return null;
    const val = (got as Record<string, unknown>)[row];
    return typeof val === 'string' && val ? val : null;
  } catch {
    return null;
  }
}
