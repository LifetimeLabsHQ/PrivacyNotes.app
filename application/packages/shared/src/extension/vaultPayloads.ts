import { ITEM_ID, isBoundedString, isIsoExpiryDay, parseInboxCustomFields, parseInboxFolder, parseInboxNewFolder, parseInboxTags } from './payloads.js';
import type { InboxCustomField, InboxNewFolder } from './payloads.js';

// ── Cards and SSH keys through the sealed inbox ──────────────────────

export const INBOX_CARD_LIMITS = { text: 1000, number: 32, cvv: 8, billingZip: 64, notes: 10_000 } as const;

export interface InboxCard {
  v: 1;
  id: string;
  name: string;
  cardholderName: string;
  cardNumber: string;
  expMonth: string;
  expYear: string;
  cvv: string;
  billingZip?: string;
  notes?: string;
  fields?: InboxCustomField[];
  pinned?: boolean;
  pinProtected?: boolean;
  tags?: string[];
  folder?: string;
  newFolder?: InboxNewFolder;
}

export const CARD_EDIT_FIELDS = ['name', 'cardholderName', 'cardNumber', 'expMonth', 'expYear', 'cvv', 'billingZip', 'notes'] as const;
export type CardEditField = (typeof CARD_EDIT_FIELDS)[number];

export interface InboxCardEdit {
  v: 1;
  id: string;
  item: string;
  set: Partial<Record<CardEditField, string>>;
  pinned?: boolean;
  pinProtected?: true;
  addFields?: InboxCustomField[];
  setFields?: InboxCustomField[];
  proof?: { tag: string; mac: string };
  queuedAt?: number;
}

const EXP_MONTH_RE = /^(0[1-9]|1[0-2])$/;
const EXP_YEAR_RE = /^(\d{2}|\d{4})$/;
const validExpMonth = (v: unknown): v is string => v === '' || (typeof v === 'string' && EXP_MONTH_RE.test(v));
const validExpYear = (v: unknown): v is string => v === '' || (typeof v === 'string' && EXP_YEAR_RE.test(v));

function parseEditProof(raw: unknown): { tag: string; mac: string } | null {
  const pr = raw as Record<string, unknown> | null;
  if (!pr || typeof pr !== 'object' || Array.isArray(pr)) return null;
  if (typeof pr.tag !== 'string' || !/^[0-9a-f]{1,64}$/.test(pr.tag)) return null;
  if (typeof pr.mac !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(pr.mac)) return null;
  return { tag: pr.tag, mac: pr.mac };
}

/** Shared shape check for a `card` inbox row. */
export function parseInboxCard(value: unknown, rowId: string): InboxCard | null {
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.v !== 1 || r.id !== rowId) return null;
  if (!isBoundedString(r.name, INBOX_CARD_LIMITS.text) || !isBoundedString(r.cardholderName, INBOX_CARD_LIMITS.text)) return null;
  if (!isBoundedString(r.cardNumber, INBOX_CARD_LIMITS.number) || !isBoundedString(r.cvv, INBOX_CARD_LIMITS.cvv)) return null;
  if (!validExpMonth(r.expMonth) || !validExpYear(r.expYear)) return null;
  if (Boolean(r.expMonth) !== Boolean(r.expYear)) return null;
  const billingZip = r.billingZip === undefined ? '' : r.billingZip;
  const notes = r.notes === undefined ? '' : r.notes;
  if (!isBoundedString(billingZip, INBOX_CARD_LIMITS.billingZip) || !isBoundedString(notes, INBOX_CARD_LIMITS.notes)) return null;
  const fields = parseInboxCustomFields(r.fields);
  if (!fields) return null;
  if (r.pinned !== undefined && typeof r.pinned !== 'boolean') return null;
  if (r.pinProtected !== undefined && typeof r.pinProtected !== 'boolean') return null;
  const tags = parseInboxTags(r.tags);
  if (tags === null) return null;
  const folder = parseInboxFolder(r.folder);
  if (folder === null) return null;
  const newFolder = parseInboxNewFolder(r.newFolder);
  if (newFolder === null) return null;
  if (!r.name && !r.cardholderName && !r.cardNumber && !r.cvv && !billingZip && !notes && !fields.length) return null;
  return {
    v: 1,
    id: rowId,
    name: r.name,
    cardholderName: r.cardholderName,
    cardNumber: r.cardNumber,
    expMonth: r.expMonth,
    expYear: r.expYear,
    cvv: r.cvv,
    ...(billingZip ? { billingZip } : {}),
    ...(notes ? { notes } : {}),
    ...(fields.length ? { fields } : {}),
    ...(r.pinned === true ? { pinned: true } : {}),
    ...(r.pinProtected === true ? { pinProtected: true } : {}),
    ...(tags.length ? { tags } : {}),
    ...(folder ? { folder } : {}),
    ...(newFolder ? { newFolder } : {}),
  };
}

/** Shared shape check for a `cardedit` inbox row. */
export function parseInboxCardEdit(value: unknown, rowId: string): InboxCardEdit | null {
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.v !== 1 || r.id !== rowId) return null;
  if (typeof r.item !== 'string' || !ITEM_ID.test(r.item)) return null;
  const set = r.set === undefined ? {} : r.set;
  if (!set || typeof set !== 'object' || Array.isArray(set)) return null;
  const cleanSet: Partial<Record<CardEditField, string>> = {};
  for (const [key, v] of Object.entries(set)) {
    if (!(CARD_EDIT_FIELDS as readonly string[]).includes(key)) return null;
    if (key === 'cardNumber') {
      if (!isBoundedString(v, INBOX_CARD_LIMITS.number)) return null;
      cleanSet.cardNumber = v;
    } else if (key === 'expMonth') {
      if (!validExpMonth(v)) return null;
      cleanSet.expMonth = v;
    } else if (key === 'expYear') {
      if (!validExpYear(v)) return null;
      cleanSet.expYear = v;
    } else if (key === 'cvv') {
      if (!isBoundedString(v, INBOX_CARD_LIMITS.cvv)) return null;
      cleanSet.cvv = v;
    } else if (key === 'billingZip') {
      if (!isBoundedString(v, INBOX_CARD_LIMITS.billingZip)) return null;
      cleanSet.billingZip = v;
    } else if (key === 'notes') {
      if (!isBoundedString(v, INBOX_CARD_LIMITS.notes)) return null;
      cleanSet.notes = v;
    } else {
      if (!isBoundedString(v, INBOX_CARD_LIMITS.text)) return null;
      cleanSet[key as 'name' | 'cardholderName'] = v;
    }
  }
  const hasMonth = cleanSet.expMonth !== undefined;
  const hasYear = cleanSet.expYear !== undefined;
  if (hasMonth !== hasYear) return null;
  if (hasMonth && Boolean(cleanSet.expMonth) !== Boolean(cleanSet.expYear)) return null;
  const edit: InboxCardEdit = {
    v: 1,
    id: rowId,
    item: r.item,
    set: cleanSet,
  };
  if (r.pinned !== undefined) {
    if (typeof r.pinned !== 'boolean') return null;
    edit.pinned = r.pinned;
  }
  if (r.pinProtected !== undefined) {
    if (r.pinProtected !== true) return null;
    edit.pinProtected = true;
  }
  if (r.addFields !== undefined && r.setFields !== undefined) return null;
  if (r.addFields !== undefined) {
    const fields = parseInboxCustomFields(r.addFields);
    if (!fields) return null;
    if (fields.length) edit.addFields = fields;
  }
  if (r.setFields !== undefined) {
    const fields = parseInboxCustomFields(r.setFields);
    if (!fields) return null;
    edit.setFields = fields;
  }
  if (r.proof !== undefined) {
    const proof = parseEditProof(r.proof);
    if (!proof) return null;
    edit.proof = proof;
  }
  if (r.queuedAt !== undefined) {
    if (typeof r.queuedAt !== 'number' || !Number.isSafeInteger(r.queuedAt) || r.queuedAt < 0) return null;
    edit.queuedAt = r.queuedAt;
  }
  if (!Object.keys(edit.set).length && edit.pinned === undefined && edit.pinProtected !== true && !edit.addFields?.length && edit.setFields === undefined) {
    return null;
  }
  return edit;
}

export const INBOX_SSH_LIMITS = { text: 1000, publicKey: 16_384, privateKey: 65_536, passphrase: 1000, notes: 10_000 } as const;

export interface InboxSshKey {
  v: 1;
  id: string;
  name: string;
  label: string;
  host?: string;
  publicKey: string;
  privateKey: string;
  passphrase: string;
  notes?: string;
  fields?: InboxCustomField[];
  /** Optional expiration date (`YYYY-MM-DD`). */
  expires?: string;
  pinned?: boolean;
  pinProtected?: boolean;
  tags?: string[];
  folder?: string;
  newFolder?: InboxNewFolder;
}

export const SSH_EDIT_FIELDS = ['name', 'label', 'host', 'publicKey', 'privateKey', 'passphrase', 'notes'] as const;
export type SshEditField = (typeof SSH_EDIT_FIELDS)[number];

export interface InboxSshKeyEdit {
  v: 1;
  id: string;
  item: string;
  set: Partial<Record<SshEditField, string>>;
  pinned?: boolean;
  pinProtected?: true;
  addFields?: InboxCustomField[];
  setFields?: InboxCustomField[];
  /** Optional expiration date update (`YYYY-MM-DD` to set, `null` to clear). */
  setExpires?: string | null;
  proof?: { tag: string; mac: string };
  queuedAt?: number;
}

/** Shared shape check for an `ssh` inbox row. */
export function parseInboxSshKey(value: unknown, rowId: string): InboxSshKey | null {
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.v !== 1 || r.id !== rowId) return null;
  if (
    !isBoundedString(r.name, INBOX_SSH_LIMITS.text) ||
    !isBoundedString(r.label, INBOX_SSH_LIMITS.text) ||
    !isBoundedString(r.publicKey, INBOX_SSH_LIMITS.publicKey) ||
    !isBoundedString(r.privateKey, INBOX_SSH_LIMITS.privateKey) ||
    !isBoundedString(r.passphrase, INBOX_SSH_LIMITS.passphrase)
  ) return null;
  const host = r.host === undefined ? '' : r.host;
  if (!isBoundedString(host, INBOX_SSH_LIMITS.text)) return null;
  const notes = r.notes === undefined ? '' : r.notes;
  if (!isBoundedString(notes, INBOX_SSH_LIMITS.notes)) return null;
  const fields = parseInboxCustomFields(r.fields);
  if (!fields) return null;
  let expires: string | undefined;
  if (r.expires !== undefined && r.expires !== '') {
    if (!isIsoExpiryDay(r.expires)) return null;
    expires = r.expires;
  }
  if (r.pinned !== undefined && typeof r.pinned !== 'boolean') return null;
  if (r.pinProtected !== undefined && typeof r.pinProtected !== 'boolean') return null;
  const tags = parseInboxTags(r.tags);
  if (tags === null) return null;
  const folder = parseInboxFolder(r.folder);
  if (folder === null) return null;
  const newFolder = parseInboxNewFolder(r.newFolder);
  if (newFolder === null) return null;
  if (!r.name && !r.label && !host && !r.publicKey && !r.privateKey && !r.passphrase && !notes && !fields.length && !expires) return null;
  return {
    v: 1,
    id: rowId,
    name: r.name,
    label: r.label,
    ...(host ? { host } : {}),
    publicKey: r.publicKey,
    privateKey: r.privateKey,
    passphrase: r.passphrase,
    ...(notes ? { notes } : {}),
    ...(fields.length ? { fields } : {}),
    ...(expires ? { expires } : {}),
    ...(r.pinned === true ? { pinned: true } : {}),
    ...(r.pinProtected === true ? { pinProtected: true } : {}),
    ...(tags.length ? { tags } : {}),
    ...(folder ? { folder } : {}),
    ...(newFolder ? { newFolder } : {}),
  };
}

/** Shared shape check for an `sshedit` inbox row. */
export function parseInboxSshKeyEdit(value: unknown, rowId: string): InboxSshKeyEdit | null {
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.v !== 1 || r.id !== rowId) return null;
  if (typeof r.item !== 'string' || !ITEM_ID.test(r.item)) return null;
  const set = r.set === undefined ? {} : r.set;
  if (!set || typeof set !== 'object' || Array.isArray(set)) return null;
  const cleanSet: Partial<Record<SshEditField, string>> = {};
  for (const [key, v] of Object.entries(set)) {
    if (!(SSH_EDIT_FIELDS as readonly string[]).includes(key)) return null;
    if (key === 'publicKey') {
      if (!isBoundedString(v, INBOX_SSH_LIMITS.publicKey)) return null;
      cleanSet.publicKey = v;
    } else if (key === 'privateKey') {
      if (!isBoundedString(v, INBOX_SSH_LIMITS.privateKey)) return null;
      cleanSet.privateKey = v;
    } else if (key === 'passphrase') {
      if (!isBoundedString(v, INBOX_SSH_LIMITS.passphrase)) return null;
      cleanSet.passphrase = v;
    } else if (key === 'notes') {
      if (!isBoundedString(v, INBOX_SSH_LIMITS.notes)) return null;
      cleanSet.notes = v;
    } else {
      if (!isBoundedString(v, INBOX_SSH_LIMITS.text)) return null;
      cleanSet[key as 'name' | 'label' | 'host'] = v;
    }
  }
  const edit: InboxSshKeyEdit = {
    v: 1,
    id: rowId,
    item: r.item,
    set: cleanSet,
  };
  if (r.pinned !== undefined) {
    if (typeof r.pinned !== 'boolean') return null;
    edit.pinned = r.pinned;
  }
  if (r.pinProtected !== undefined) {
    if (r.pinProtected !== true) return null;
    edit.pinProtected = true;
  }
  if (r.addFields !== undefined && r.setFields !== undefined) return null;
  if (r.addFields !== undefined) {
    const fields = parseInboxCustomFields(r.addFields);
    if (!fields) return null;
    if (fields.length) edit.addFields = fields;
  }
  if (r.setFields !== undefined) {
    const fields = parseInboxCustomFields(r.setFields);
    if (!fields) return null;
    edit.setFields = fields;
  }
  if (r.setExpires !== undefined) {
    if (r.setExpires !== null && !isIsoExpiryDay(r.setExpires)) return null;
    edit.setExpires = r.setExpires;
  }
  if (r.proof !== undefined) {
    const proof = parseEditProof(r.proof);
    if (!proof) return null;
    edit.proof = proof;
  }
  if (r.queuedAt !== undefined) {
    if (typeof r.queuedAt !== 'number' || !Number.isSafeInteger(r.queuedAt) || r.queuedAt < 0) return null;
    edit.queuedAt = r.queuedAt;
  }
  if (!Object.keys(edit.set).length && edit.pinned === undefined && edit.pinProtected !== true && !edit.addFields?.length && edit.setFields === undefined && edit.setExpires === undefined) {
    return null;
  }
  return edit;
}

export const INBOX_IDENTITY_LIMITS = { text: 500, notes: 10_000 } as const;

export const IDENTITY_BODY_FIELDS = [
  'title',
  'firstName',
  'middleName',
  'lastName',
  'suffix',
  'birthDate',
  'username',
  'company',
  'jobTitle',
  'ssn',
  'passportNumber',
  'licenseNumber',
  'email',
  'phone',
  'address1',
  'address2',
  'address3',
  'city',
  'state',
  'postalCode',
  'country',
] as const;
export type IdentityBodyField = (typeof IDENTITY_BODY_FIELDS)[number];

export interface InboxIdentity {
  v: 1;
  id: string;
  name: string;
  title?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  suffix?: string;
  birthDate?: string;
  username?: string;
  company?: string;
  jobTitle?: string;
  ssn?: string;
  passportNumber?: string;
  licenseNumber?: string;
  email?: string;
  phone?: string;
  address1?: string;
  address2?: string;
  address3?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  notes?: string;
  fields?: InboxCustomField[];
  /** Optional expiration date (`YYYY-MM-DD`). */
  expires?: string;
  pinned?: boolean;
  pinProtected?: boolean;
  tags?: string[];
  folder?: string;
  newFolder?: InboxNewFolder;
}

export const IDENTITY_EDIT_FIELDS = ['name', ...IDENTITY_BODY_FIELDS, 'notes'] as const;
export type IdentityEditField = (typeof IDENTITY_EDIT_FIELDS)[number];

export interface InboxIdentityEdit {
  v: 1;
  id: string;
  item: string;
  set: Partial<Record<IdentityEditField, string>>;
  pinned?: boolean;
  pinProtected?: true;
  addFields?: InboxCustomField[];
  setFields?: InboxCustomField[];
  /** Optional expiration date update (`YYYY-MM-DD` to set, `null` to clear). */
  setExpires?: string | null;
  proof?: { tag: string; mac: string };
  queuedAt?: number;
}

/** Shared shape check for an `identity` inbox row. */
export function parseInboxIdentity(value: unknown, rowId: string): InboxIdentity | null {
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.v !== 1 || r.id !== rowId) return null;
  if (!isBoundedString(r.name, INBOX_IDENTITY_LIMITS.text)) return null;
  const body: Partial<Record<IdentityBodyField, string>> = {};
  let hasBody = false;
  for (const key of IDENTITY_BODY_FIELDS) {
    const raw = r[key];
    if (raw === undefined || raw === '') continue;
    if (!isBoundedString(raw, INBOX_IDENTITY_LIMITS.text)) return null;
    body[key] = raw;
    hasBody = true;
  }
  const notes = r.notes === undefined ? '' : r.notes;
  if (!isBoundedString(notes, INBOX_IDENTITY_LIMITS.notes)) return null;
  const fields = parseInboxCustomFields(r.fields);
  if (!fields) return null;
  let expires: string | undefined;
  if (r.expires !== undefined && r.expires !== '') {
    if (!isIsoExpiryDay(r.expires)) return null;
    expires = r.expires;
  }
  if (r.pinned !== undefined && typeof r.pinned !== 'boolean') return null;
  if (r.pinProtected !== undefined && typeof r.pinProtected !== 'boolean') return null;
  const tags = parseInboxTags(r.tags);
  if (tags === null) return null;
  const folder = parseInboxFolder(r.folder);
  if (folder === null) return null;
  const newFolder = parseInboxNewFolder(r.newFolder);
  if (newFolder === null) return null;
  if (!r.name && !hasBody && !notes && !fields.length && !expires) return null;
  return {
    v: 1,
    id: rowId,
    name: r.name,
    ...body,
    ...(notes ? { notes } : {}),
    ...(fields.length ? { fields } : {}),
    ...(expires ? { expires } : {}),
    ...(r.pinned === true ? { pinned: true } : {}),
    ...(r.pinProtected === true ? { pinProtected: true } : {}),
    ...(tags.length ? { tags } : {}),
    ...(folder ? { folder } : {}),
    ...(newFolder ? { newFolder } : {}),
  };
}

/** Shared shape check for an `identityedit` inbox row. */
export function parseInboxIdentityEdit(value: unknown, rowId: string): InboxIdentityEdit | null {
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.v !== 1 || r.id !== rowId) return null;
  if (typeof r.item !== 'string' || !ITEM_ID.test(r.item)) return null;
  const set = r.set === undefined ? {} : r.set;
  if (!set || typeof set !== 'object' || Array.isArray(set)) return null;
  const cleanSet: Partial<Record<IdentityEditField, string>> = {};
  for (const [key, v] of Object.entries(set)) {
    if (!(IDENTITY_EDIT_FIELDS as readonly string[]).includes(key)) return null;
    const max = key === 'notes' ? INBOX_IDENTITY_LIMITS.notes : INBOX_IDENTITY_LIMITS.text;
    if (!isBoundedString(v, max)) return null;
    cleanSet[key as IdentityEditField] = v;
  }
  const edit: InboxIdentityEdit = {
    v: 1,
    id: rowId,
    item: r.item,
    set: cleanSet,
  };
  if (r.pinned !== undefined) {
    if (typeof r.pinned !== 'boolean') return null;
    edit.pinned = r.pinned;
  }
  if (r.pinProtected !== undefined) {
    if (r.pinProtected !== true) return null;
    edit.pinProtected = true;
  }
  if (r.addFields !== undefined && r.setFields !== undefined) return null;
  if (r.addFields !== undefined) {
    const fields = parseInboxCustomFields(r.addFields);
    if (!fields) return null;
    if (fields.length) edit.addFields = fields;
  }
  if (r.setFields !== undefined) {
    const fields = parseInboxCustomFields(r.setFields);
    if (!fields) return null;
    edit.setFields = fields;
  }
  if (r.setExpires !== undefined) {
    if (r.setExpires !== null && !isIsoExpiryDay(r.setExpires)) return null;
    edit.setExpires = r.setExpires;
  }
  if (r.proof !== undefined) {
    const proof = parseEditProof(r.proof);
    if (!proof) return null;
    edit.proof = proof;
  }
  if (r.queuedAt !== undefined) {
    if (typeof r.queuedAt !== 'number' || !Number.isSafeInteger(r.queuedAt) || r.queuedAt < 0) return null;
    edit.queuedAt = r.queuedAt;
  }
  if (!Object.keys(edit.set).length && edit.pinned === undefined && edit.pinProtected !== true && !edit.addFields?.length && edit.setFields === undefined && edit.setExpires === undefined) {
    return null;
  }
  return edit;
}
