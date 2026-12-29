import { isSignInProvider, type SignInProvider } from '../signInProviders.js';
import { parseSitePasskey } from '../sitePasskey.js';
import type { SitePasskey } from '../sitePasskey.js';
import { privateSpaceId, type AutofillSpace, INBOX_LOGINEDIT_LIMITS, isBoundedString, isIsoExpiryDay, parseInboxCustomFields } from './payloads.js';
import type { InboxCustomField } from './payloads.js';
import { IDENTITY_BODY_FIELDS, INBOX_CARD_LIMITS, INBOX_CUSTOM_LIMITS, parseInboxCustomItemFields } from './vaultPayloads.js';
import type { IdentityBodyField, InboxCustomItemField } from './vaultPayloads.js';

const utf8 = new TextEncoder();

/**
 * One row of the vault copy: only what the extension shows (with a card's billing ZIP, an SSH key's label, and
 * notes and custom fields that fit the row limits). Never an SSH key's private key or passphrase, or a note's text.
 * An extension skips a kind or version it does not know, so an older add-on keeps working on a newer copy.
 */
export const COPY_VERSION = 2;
export const COPY_KINDS = ['login', 'card', 'identity', 'ssh', 'custom', 'bookmark'] as const;
export type CopyKind = (typeof COPY_KINDS)[number];

interface CopyEntryBase {
  v: typeof COPY_VERSION;
  /** The vault item's id: the row's identity, and the item a shortcut opens. */
  item: string;
  name: string;
  /** The app's star (Pinned). */
  pinned: boolean;
}
/** Optional notes and custom fields carried on login, card, and SSH copy rows.
 *  When an item's notes or custom fields exceed copy bounds or hold unknown
 *  types, the corresponding `*Omitted` flag is set so Edit mode preserves the
 *  app's values instead of overwriting them. */
interface CopyVaultExtras {
  /** Marker emitted by apps that include notes/fields in copy rows; rows without it come from older apps and are treated as omitted. */
  extrasV?: 1;
  notes?: string;
  notesOmitted?: true;
  fields?: InboxCustomField[];
  fieldsOmitted?: true;
}
export interface LoginCopyEntry extends CopyEntryBase, CopyVaultExtras {
  kind: 'login';
  spaceId?: string;
  moveRestricted?: boolean;
  signIn?: SignInProvider;
  username: string;
  /** Additional usernames or emails after `username`; absent when none. Older extensions ignore it. */
  extraUsernames?: string[];
  password: string;
  totp: string;
  urls: string[];
  /** The login's site passkeys; absent when it holds none. An optional field,
   *  so the copy stays version 2 and an older extension ignores it. */
  passkeys?: SitePasskey[];
  /** Optional expiration date (`YYYY-MM-DD`); older extensions ignore it. */
  expires?: string;
  /** The persona the login links to, for the login view to name it; absent
   *  when it links none, or its persona is in Trash or gone. Older extensions
   *  ignore it. */
  persona?: CopyPersonaLink;
}
/** A login's persona as the extension shows it: the persona's id (Open in app
 *  opens it), its name ('' for none: the extension says Untitled persona), and
 *  `locked` when it is behind the app's PIN (its stored title only, then). */
export interface CopyPersonaLink {
  item: string;
  name: string;
  locked?: true;
}
/** The longest persona name a copied login carries. */
export const COPY_PERSONA_NAME_MAX = 200;
export interface CardCopyEntry extends CopyEntryBase, CopyVaultExtras {
  kind: 'card';
  holder: string;
  number: string;
  expMonth: string;
  expYear: string;
  cvv: string;
  /** Visa, Mastercard and so on, as the app detects it; empty when unknown. */
  network: string;
  /** Optional billing ZIP / postal code; older extensions ignore this field. */
  billingZip?: string;
}
export interface SshKeyCopyEntry extends CopyEntryBase, CopyVaultExtras {
  kind: 'ssh';
  /** Optional key label; older extensions ignore this field. Never privateKey or passphrase. */
  label?: string;
  /** Optional user / host target (e.g. ubuntu@192.168.1.100); older extensions ignore it. */
  host?: string;
  publicKey: string;
  /** `SHA256:<base64>` of the key blob, as ssh-keygen prints it; empty when the key does not parse. */
  fingerprint: string;
  /** ED25519, RSA, ECDSA; empty when unknown. */
  keyType: string;
  /** Optional expiration date (`YYYY-MM-DD`); older extensions ignore it. */
  expires?: string;
}
export interface IdentityCopyEntry extends CopyEntryBase, CopyVaultExtras {
  kind: 'identity';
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
  /** Optional expiration date (`YYYY-MM-DD`); older extensions ignore it. */
  expires?: string;
}
export interface CustomCopyEntry extends CopyEntryBase {
  kind: 'custom';
  extrasV?: 1;
  preset?: string;
  website?: string;
  notes?: string;
  fields?: InboxCustomItemField[];
  /** Optional expiration date (`YYYY-MM-DD`). */
  expires?: string;
}
export interface BookmarkCopyEntry extends CopyEntryBase {
  kind: 'bookmark';
  url: string;
  /** The note the page was clipped into, when there is one. */
  note: string | null;
  /** When the bookmark was made (ISO). */
  savedAt: string;
}
export type CopyEntry = LoginCopyEntry | CardCopyEntry | IdentityCopyEntry | SshKeyCopyEntry | CustomCopyEntry | BookmarkCopyEntry;

/** Fixed item id of the single organizer copy row (folders + unlocked tags),
 *  packed into one row under key P so the server never sees folder/tag counts
 *  and older extensions skip it via `parseCopyEntry`. */
export const ORGANIZER_ITEM_ID = 'pn-organizer';
export const ORGANIZER_LIMITS = { folders: 500, tags: 200, name: 200, tag: 100, padStep: 4096, maxBytes: 11 * 4096 } as const;

export interface OrganizerFolder {
  id: string;
  name: string;
  parentId: string | null;
  order: number;
}

export interface OrganizerCopyEntry {
  v: typeof COPY_VERSION;
  kind: 'organizer';
  item: typeof ORGANIZER_ITEM_ID;
  name: '';
  pinned: false;
  spaces?: AutofillSpace[];
  folders: OrganizerFolder[];
  /** Most-used tags from unlocked, non-trashed notes. */
  tags: string[];
  /** Synced base email for the username generator's + plus-address mode. */
  aliasEmail?: string;
  /** Synced catch-all domain for the username generator's catch-all mode. */
  aliasDomain?: string;
  /** Deterministic space padding to 4 KiB steps so small changes hide from server size observation. */
  pad?: string;
}

/** Trim to fit the copy row byte cap, then pad with spaces to an exact 4 KiB multiple. */
export function padOrganizerEntry(entry: Omit<OrganizerCopyEntry, 'pad'>): OrganizerCopyEntry {
  const { padStep, maxBytes } = ORGANIZER_LIMITS;
  let folders = entry.folders.slice(0, ORGANIZER_LIMITS.folders);
  let tags = entry.tags.slice(0, ORGANIZER_LIMITS.tags);
  const fits = (f: OrganizerFolder[], t: string[]) => {
    const len = utf8.encode(JSON.stringify({ ...entry, folders: f, tags: t })).length;
    return len <= maxBytes && (len % padStep === 0 || len + 9 <= maxBytes);
  };
  while (tags.length > 0 && !fits(folders, tags)) {
    tags = tags.slice(0, Math.floor(tags.length * 0.75));
  }
  while (folders.length > 0 && !fits(folders, tags)) {
    folders = folders.slice(0, Math.floor(folders.length * 0.75));
  }
  const base = { ...entry, folders, tags };
  const rawLen = utf8.encode(JSON.stringify(base)).length;
  if (rawLen % padStep === 0) return base;
  // Adding `,"pad":"..."` costs 9 bytes plus pad.length (including padLen === 0).
  const target = Math.ceil((rawLen + 9) / padStep) * padStep;
  const padLen = target - rawLen - 9;
  return { ...base, pad: ' '.repeat(padLen) };
}

/** Parse the single organizer copy row, stripping padding. Returns null for any other kind or bad shape. */
export function parseOrganizerEntry(value: unknown): OrganizerCopyEntry | null {
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || r.v !== COPY_VERSION || r.kind !== 'organizer' || r.item !== ORGANIZER_ITEM_ID) return null;
  if (!Array.isArray(r.folders) || r.folders.length > ORGANIZER_LIMITS.folders) return null;
  if (!Array.isArray(r.tags) || r.tags.length > ORGANIZER_LIMITS.tags) return null;
  const spaces: AutofillSpace[] = [];
  if (r.spaces !== undefined) {
    if (!Array.isArray(r.spaces) || r.spaces.length > 6) return null;
    for (const space of r.spaces) {
      if (!privateSpaceId(space?.id) || space.shared !== false || !isBoundedString(space.name, 256) ||
          !space.name.trim() || spaces.some(s => s.id === space.id)) return null;
      spaces.push({ id: space.id, name: space.name, shared: false });
    }
  }
  const folders: OrganizerFolder[] = [];
  const seenIds = new Set<string>();
  for (const raw of r.folders) {
    const f = raw as Record<string, unknown> | null;
    if (!f || typeof f !== 'object') return null;
    if (!str(f.id) || f.id.length === 0 || f.id.length > ORGANIZER_LIMITS.name) return null;
    if (!str(f.name) || f.name.length > ORGANIZER_LIMITS.name) return null;
    if (f.parentId !== null && (!str(f.parentId) || f.parentId.length === 0 || f.parentId.length > ORGANIZER_LIMITS.name)) return null;
    if (typeof f.order !== 'number' || !Number.isFinite(f.order)) return null;
    if (seenIds.has(f.id)) continue;
    seenIds.add(f.id);
    folders.push({ id: f.id, name: f.name, parentId: f.parentId, order: f.order });
  }
  const tags: string[] = [];
  const seenTags = new Set<string>();
  for (const raw of r.tags) {
    if (!str(raw) || raw.length === 0 || raw.length > ORGANIZER_LIMITS.tag) return null;
    if (seenTags.has(raw)) continue;
    seenTags.add(raw);
    tags.push(raw);
  }
  const aliasEmail = str(r.aliasEmail) ? r.aliasEmail.trim().slice(0, 254) : '';
  const aliasDomain = str(r.aliasDomain) ? r.aliasDomain.trim().slice(0, 254) : '';
  return {
    v: COPY_VERSION,
    kind: 'organizer',
    item: ORGANIZER_ITEM_ID,
    name: '',
    pinned: false,
    folders,
    ...(spaces.length ? { spaces } : {}),
    tags,
    ...(aliasEmail ? { aliasEmail } : {}),
    ...(aliasDomain ? { aliasDomain } : {}),
  };
}

const str = (v: unknown): v is string => typeof v === 'string';
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every(str);

/** The passkeys of an array that parse, the first of each credential id; an
 *  empty list for anything that is not an array. */
function sitePasskeys(value: unknown): SitePasskey[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: SitePasskey[] = [];
  for (const item of value) {
    const passkey = parseSitePasskey(item);
    if (!passkey || seen.has(passkey.credentialId)) continue;
    seen.add(passkey.credentialId);
    out.push(passkey);
  }
  return out;
}

/** A copied login's persona link when it is whole, else null. */
function copyPersonaLink(value: unknown): CopyPersonaLink | null {
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || !str(r.item) || !r.item || !isBoundedString(r.name, COPY_PERSONA_NAME_MAX)) return null;
  if (r.locked !== undefined && r.locked !== true) return null;
  return { item: r.item, name: r.name, ...(r.locked === true ? { locked: true as const } : {}) };
}

function parseCopyVaultExtras(r: Record<string, unknown>): CopyVaultExtras {
  // Copy rows written by apps before `extrasV` carry neither `extrasV: 1` nor
  // notes/fields; treat them as omitted so an updated extension never wipes
  // existing app notes or custom fields on edit.
  if (r.extrasV !== 1) {
    return { notesOmitted: true, fieldsOmitted: true };
  }
  const out: CopyVaultExtras = { extrasV: 1 };
  if (r.notesOmitted === true) {
    out.notesOmitted = true;
  } else if (r.notes !== undefined && r.notes !== '') {
    if (isBoundedString(r.notes, INBOX_CARD_LIMITS.notes)) out.notes = r.notes;
    else out.notesOmitted = true;
  }
  if (r.fieldsOmitted === true) {
    out.fieldsOmitted = true;
  } else if (r.fields !== undefined) {
    const parsed = parseInboxCustomFields(r.fields);
    if (parsed === null) out.fieldsOmitted = true;
    else if (parsed.length) out.fields = parsed;
  }
  return out;
}

/**
 * The extension's shape check on an opened row: a row that is not exactly one
 * of the kinds above, with every field of its kind, is left out, never shown
 * half. Returns a fresh object with the known fields only.
 */
export function parseCopyEntry(value: unknown): CopyEntry | null {
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || r.v !== COPY_VERSION || !str(r.item) || !str(r.name)) return null;
  const base = { v: COPY_VERSION as 2, item: r.item, name: r.name, pinned: r.pinned === true };
  switch (r.kind) {
    case 'login': {
      if (!str(r.username) || !str(r.password) || !str(r.totp) || !strs(r.urls)) return null;
      if (r.spaceId !== undefined && !privateSpaceId(r.spaceId)) return null;
      const login: LoginCopyEntry = {
        ...(r.moveRestricted === true ? { moveRestricted: true } : {}),
        ...(r.spaceId ? { spaceId: r.spaceId } : {}),
        ...base, ...parseCopyVaultExtras(r), kind: 'login', username: r.username, password: r.password, totp: r.totp, urls: r.urls,
        ...(isIsoExpiryDay(r.expires) ? { expires: r.expires } : {}),
      };
      if (isSignInProvider(r.signIn)) login.signIn = r.signIn;
      const extraUsernames = strs(r.extraUsernames)
        ? r.extraUsernames.map((u) => u.trim()).filter((u) => u.length > 0 && u.length <= INBOX_LOGINEDIT_LIMITS.text).slice(0, INBOX_LOGINEDIT_LIMITS.extraUsernames)
        : [];
      if (extraUsernames.length) login.extraUsernames = extraUsernames;
      // The login stays when its passkeys do not hold: only those go.
      const passkeys = sitePasskeys(r.passkeys);
      if (passkeys.length) login.passkeys = passkeys;
      // Likewise a persona link that does not hold: the login stays, unnamed.
      const persona = copyPersonaLink(r.persona);
      if (persona) login.persona = persona;
      return login;
    }
    case 'card':
      if (!str(r.holder) || !str(r.number) || !str(r.expMonth) || !str(r.expYear) || !str(r.cvv) || !str(r.network)) return null;
      return {
        ...base, ...parseCopyVaultExtras(r), kind: 'card', holder: r.holder, number: r.number, expMonth: r.expMonth, expYear: r.expYear, cvv: r.cvv, network: r.network,
        ...(str(r.billingZip) && r.billingZip ? { billingZip: r.billingZip } : {}),
      };
    case 'ssh':
      if (!str(r.publicKey) || !str(r.fingerprint) || !str(r.keyType)) return null;
      return {
        ...base, ...parseCopyVaultExtras(r), kind: 'ssh', publicKey: r.publicKey, fingerprint: r.fingerprint, keyType: r.keyType,
        ...(str(r.label) && r.label ? { label: r.label } : {}),
        ...(str(r.host) && r.host ? { host: r.host } : {}),
        ...(isIsoExpiryDay(r.expires) ? { expires: r.expires } : {}),
      };
    case 'identity': {
      const fields: Record<IdentityBodyField, string> = {
        title: '', firstName: '', middleName: '', lastName: '', suffix: '', birthDate: '', username: '', company: '', jobTitle: '',
        ssn: '', passportNumber: '', licenseNumber: '', email: '', phone: '',
        address1: '', address2: '', address3: '', city: '', state: '', postalCode: '', country: '',
      };
      for (const k of IDENTITY_BODY_FIELDS) {
        if (r[k] !== undefined) {
          if (!str(r[k])) return null;
          fields[k] = r[k];
        }
      }
      return {
        ...base, ...parseCopyVaultExtras(r), kind: 'identity', ...fields,
        ...(isIsoExpiryDay(r.expires) ? { expires: r.expires } : {}),
      };
    }
    case 'custom': {
      let preset: string | undefined;
      if (r.preset !== undefined && r.preset !== '') {
        if (!str(r.preset) || r.preset.length > INBOX_CUSTOM_LIMITS.preset) return null;
        preset = r.preset;
      }
      const website = r.website === undefined ? '' : r.website;
      const notes = r.notes === undefined ? '' : r.notes;
      if (!isBoundedString(website, INBOX_CUSTOM_LIMITS.website) || !isBoundedString(notes, INBOX_CUSTOM_LIMITS.notes)) return null;
      const fields = parseInboxCustomItemFields(r.fields);
      if (fields === null) return null;
      return {
        ...base,
        kind: 'custom',
        extrasV: 1,
        ...(preset ? { preset } : {}),
        ...(website ? { website } : {}),
        ...(notes ? { notes } : {}),
        ...(fields.length ? { fields } : {}),
        ...(isIsoExpiryDay(r.expires) ? { expires: r.expires } : {}),
      };
    }
    case 'bookmark':
      if (!str(r.url) || !(r.note === null || str(r.note)) || !str(r.savedAt)) return null;
      return { ...base, kind: 'bookmark', url: r.url, note: r.note, savedAt: r.savedAt };
    default:
      return null;
  }
}
