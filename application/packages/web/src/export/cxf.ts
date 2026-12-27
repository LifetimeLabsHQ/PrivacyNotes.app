import { base64urlToBytes, bytesToBase64url, encodeBase32, hexToBytes, parseTotpScan, SITE_PASSKEY_PRF_SECRET_BYTES, UUID_SHAPE } from '@notes/shared';
import { isAppBoundLogin } from '@notes/shared/extension';
import type { SitePasskey } from '@notes/shared';
import type { LocalNote } from '../db';
import { editedAtOf, toLocalIso } from '../notesViewUtils';
import { parseLoginBody } from '../loginBody';
import { cardExtrasOf, customExtrasOf, identityExtrasOf, isPublicField, loginExtrasOf, personaExtrasOf, sshExtrasOf, wifiExtrasOf, type LoginField } from '../loginExtras';
import { cardExpiryYear, detectCardNetwork, parseCardBody } from '../cardBody';
import { parseCustomBody } from '../customBody';
import { parseIdentityBody } from '../identityBody';
import { parsePersonaBody } from '../personaBody';
import { extractKeyComment, parseSshKeyBody } from '../sshKeyBody';
import { parseWifiBody, type WifiSecurity } from '../wifiBody';
import { vaultFiles } from '../vaultBody';
import { storedVaultExpiryDay, vaultExpiryAlertsOf } from '../vaultExpiry';
import { pkcs8DerOf } from '../sshKeyFile';
import { ed25519SeedFromPkcs8 } from '../sshKeyGen';
import { ancestorIds, type FolderDef } from '../folders';
import { BW_PERSONA_FIELDS } from './bitwarden';
import { downloadBlob } from './save';

// ─── Credential Exchange Format (FIDO CXF 1.0) vault export ──────────
// The live Vault items as one unencrypted CXF 1.0 JSON document: only the six
// Vault kinds, nothing from the Trash. Apple's `ASExportedCredentialData`
// decoder refuses the whole document on one bad value (whole-second dates,
// unpadded base64url, kebab-case field types, upper-case unpadded Base32 TOTP).

/** The `label` of the custom-fields group that holds what CXF has no slot
 *  for. The importer puts a field of this group back in its place by its
 *  own label, so both names are part of the file format. */
export const CXF_OWN_GROUP = 'PrivacyNotes';

/** The fields of that group, by the place each one goes back to. */
export const CXF_OWN_FIELDS = {
  email: 'Email',
  company: 'Company',
  jobTitle: 'Job title',
  username: 'Username',
  birthDate: 'Date of birth',
  billingZip: 'Billing ZIP',
  keyLabel: 'Key label',
  host: 'Host',
  passphrase: 'Passphrase',
  publicKey: 'Public key',
  privateKey: 'Private key',
  customItem: 'Custom item',
  customPreset: 'Preset',
  customWebsite: 'Vendor website',
  customExpiry: 'Expiry date',
  dateFields: 'Date fields',
  fieldSlots: 'Field slots',
} as const;

// A value CXF cannot carry in its own slot goes out as an ordinary custom
// field under one of these names, and comes back as a custom field.
const DEMOTED_LABELS = { url: 'Website', totp: 'Authenticator key', expiry: 'Expiry' } as const;

type CxfFieldType = 'string' | 'concealed-string' | 'email' | 'boolean' | 'year-month' | 'wifi-network-security-type';

interface CxfField {
  fieldType: CxfFieldType;
  value: string;
  label?: string;
}

/** One credential of an item: its `type` and that type's own members. */
export type CxfCredential = { type: string } & Record<string, unknown>;

interface CxfAndroidApp {
  bundleId: string;
  certificate?: { fingerprint: string; hashAlg: 'sha256' };
}

export interface CxfItem {
  id: string;
  creationAt: number;
  modifiedAt: number;
  title: string;
  favorite: boolean;
  tags: string[];
  scope: { urls: string[]; androidApps: CxfAndroidApp[] };
  credentials: CxfCredential[];
}

interface CxfCollection {
  id: string;
  title: string;
  items: { item: string }[];
  subcollections: CxfCollection[];
}

export interface CxfDocument {
  version: { major: 1; minor: 0 };
  exporterRpId: 'privacynotes.app';
  exporterDisplayName: 'PrivacyNotes';
  timestamp: number;
  accounts: { id: string; username: ''; email: ''; collections: CxfCollection[]; items: CxfItem[] }[];
}

const field = (value: string, fieldType: CxfFieldType = 'string', label?: string): CxfField => ({ fieldType, value, ...(label ? { label } : {}) });

/** A credential of the fields that hold a value, or none when all are empty. */
function credential(type: string, fields: Record<string, CxfField>): CxfCredential[] {
  const filled = Object.entries(fields).filter(([, f]) => f.value !== '');
  return filled.length > 0 ? [{ type, ...Object.fromEntries(filled) }] : [];
}

function customFields(fields: CxfField[], label?: string): CxfCredential[] {
  const filled = fields.filter((f) => f.value !== '');
  return filled.length > 0 ? [{ type: 'custom-fields', ...(label ? { label } : {}), fields: filled }] : [];
}

const ownFields = (fields: CxfField[]): CxfCredential[] => customFields(fields, CXF_OWN_GROUP);

const noteCredential = (notes: string): CxfCredential[] => (notes ? [{ type: 'note', content: field(notes) }] : []);

const userFields = (list: readonly LoginField[]): CxfField[] => list.map((f) => field(f.value, isPublicField(f) ? 'string' : 'concealed-string', f.label));

/** A UUID as its 16 bytes, any other id as its text, in unpadded base64url. */
function idOf(id: string): string {
  return bytesToBase64url(UUID_SHAPE.test(id) ? hexToBytes(id.replace(/-/g, '')) : new TextEncoder().encode(id));
}

/** Whole seconds since the epoch; a stamp that does not parse reads as `now`. */
function seconds(iso: string, now: number): number {
  const at = Math.floor(Date.parse(iso) / 1000);
  return Number.isFinite(at) && at > 0 ? at : now;
}

// A bare host followed by a numeric port also resembles a URI scheme.
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i;
// Printable ASCII a URL may hold as typed; anything else is percent-encoded.
export const URL_AS_TYPED = /^[!#$%&'()*+,\-./0-9:;=?@A-Z[\]_a-z~]+$/;
const IP_HOST = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[.*\])$/;
// A host as RFC 3986 spells it: an IPv6 literal, or unreserved and sub-delims
// characters and whole percent escapes. The WHATWG parser lets `"`, `{` or a
// stray `%` into a host that Foundation's URL refuses.
const RFC3986_HOST = /^(?:\[[0-9a-f:]+\]|(?:[A-Za-z0-9._~!$&'()*+,;=-]|%[0-9A-Fa-f]{2})+)$/i;
// The certificate digest in either case, as the site matcher compares it.
const ANDROID_APP = /^androidapp:\/\/([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+)(?:#sha256:([0-9a-fA-F]{64}))?$/;

/**
 * A stored website as a URL the reader's decoder accepts, or null. A host
 * without a scheme gets `https://`, or `http://` when it is an IP address.
 * One address the decoder refuses would refuse the whole file, so an address
 * that does not parse here is kept as a custom field instead.
 */
function webUrl(raw: string): string | null {
  const explicit = HAS_SCHEME.test(raw);
  if (explicit && !/^https?:\/\//i.test(raw)) return null;
  const withScheme = (scheme: string) => (explicit ? raw : `${scheme}://${raw}`);
  try {
    const host = new URL(withScheme('https')).hostname;
    if (!host || !RFC3986_HOST.test(host)) return null;
    const url = withScheme(IP_HOST.test(host) ? 'http' : 'https');
    return URL_AS_TYPED.test(url) ? url : new URL(url).href;
  } catch {
    return null;
  }
}

/** A login's websites as `scope`: web addresses, and its Android apps. An
 *  entry that is neither goes into `demoted` as a custom field. */
function scopeOf(entries: string[], demoted: CxfField[]): CxfItem['scope'] {
  const urls: string[] = [];
  const androidApps: CxfAndroidApp[] = [];
  for (const raw of entries) {
    if (!raw) continue;
    const app = ANDROID_APP.exec(raw);
    if (app) {
      androidApps.push({ bundleId: app[1]!, ...(app[2] ? { certificate: { fingerprint: bytesToBase64url(hexToBytes(app[2])), hashAlg: 'sha256' as const } } : {}) });
      continue;
    }
    const url = /^android(?:app:|:apk-key-hash:)/i.test(raw) ? null : webUrl(raw);
    if (url) urls.push(url);
    else demoted.push(field(raw, 'string', DEMOTED_LABELS.url));
  }
  return { urls: [...new Set(urls)], androidApps };
}

/** The login's authenticator key as a `totp` credential. One this app cannot
 *  read as a TOTP key goes into `demoted` as a hidden custom field. */
function totpCredential(totp: string, username: string, demoted: CxfField[]): CxfCredential[] {
  if (!totp.trim()) return [];
  const scan = parseTotpScan(totp, { allowBareSecret: true });
  if (!scan.ok) {
    demoted.push(field(totp, 'concealed-string', DEMOTED_LABELS.totp));
    return [];
  }
  const { params, issuer, account } = scan.value;
  const name = account || username;
  return [{
    type: 'totp',
    secret: encodeBase32(params.secret),
    period: params.period,
    digits: params.digits,
    algorithm: params.algorithm.toLowerCase(),
    ...(name ? { username: name } : {}),
    ...(issuer ? { issuer } : {}),
  }];
}

/** The PRF secret goes out as both HMAC secrets: the reader's decoder takes
 *  the pair or nothing. */
function passkeyCredential(p: SitePasskey): CxfCredential {
  const hasPrf = base64urlToBytes(p.prfSecret).length === SITE_PASSKEY_PRF_SECRET_BYTES;
  return {
    type: 'passkey',
    credentialId: p.credentialId,
    rpId: p.rpId,
    username: p.userName,
    userDisplayName: p.displayName,
    userHandle: p.userHandle,
    key: p.key,
    ...(hasPrf ? { fido2Extensions: { hmacCredentials: { algorithm: 'hmac-sha256', credWithUV: p.prfSecret, credWithoutUV: p.prfSecret } } } : {}),
  };
}

const WIFI_SECURITY: ReadonlyMap<WifiSecurity, string> = new Map<WifiSecurity, string>([
  ['WPA3', 'wpa3-personal'],
  ['WPA2', 'wpa2-personal'],
  ['WPA', 'wpa-personal'],
  ['WEP', 'wep'],
  ['none', 'unsecured'],
]);

interface Built {
  credentials: CxfCredential[];
  scope?: CxfItem['scope'];
  demotedSshKey?: boolean;
}

/** The name, address and document credentials an identity or a persona shares. */
function personCredentials(p: {
  title: string; given: string; given2: string; surname: string; generation: string;
  street: string; postalCode: string; city: string; territory: string; country: string; tel: string;
}): CxfCredential[] {
  return [
    ...credential('person-name', { title: field(p.title), given: field(p.given), given2: field(p.given2), surname: field(p.surname), generation: field(p.generation) }),
    ...credential('address', { streetAddress: field(p.street), postalCode: field(p.postalCode), city: field(p.city), territory: field(p.territory), country: field(p.country), tel: field(p.tel) }),
  ];
}

/** The credentials of one Vault item, or null for anything that is not one. */
function build(note: LocalNote): Built | null {
  const own = CXF_OWN_FIELDS;
  switch (note.type) {
    case 'login': {
      const login = parseLoginBody(note.body);
      const extras = loginExtrasOf(note.trackers);
      const demoted: CxfField[] = [];
      for (const u of extras.extraUsernames ?? []) {
        if (u) demoted.push(field(u, 'string', own.username));
      }
      const urls = [login.url, ...extras.extraUrls].map((value) => {
        const raw = value.trim();
        const pin = ANDROID_APP.exec(raw)?.[2];
        return pin ? raw.slice(0, -pin.length) + pin.toLowerCase() : raw;
      });
      const scope = scopeOf(urls, demoted);
      return {
        scope,
        credentials: [
          ...credential('basic-auth', { username: field(login.username), password: field(login.password, 'concealed-string') }),
          ...totpCredential(login.totp, login.username, demoted),
          ...(isAppBoundLogin(urls) ? [] : login.passkeys.map(passkeyCredential)),
          ...noteCredential(login.notes),
          ...customFields([...userFields(extras.fields), ...demoted]),
        ],
      };
    }
    case 'card': {
      const card = parseCardBody(note.body);
      const year = cardExpiryYear(card.expYear);
      const month = /^\d{1,2}$/.test(card.expMonth.trim()) ? Number(card.expMonth) : 0;
      const expiry = year !== null && month >= 1 && month <= 12 ? `${year}-${String(month).padStart(2, '0')}` : '';
      const typed = [card.expMonth.trim(), card.expYear.trim()].filter(Boolean).join('/');
      return {
        credentials: [
          ...credential('credit-card', {
            number: field(card.cardNumber, 'concealed-string'),
            fullName: field(card.cardholderName),
            cardType: field(detectCardNetwork(card.cardNumber)),
            verificationNumber: field(card.cvv, 'concealed-string'),
            expiryDate: field(expiry, 'year-month'),
          }),
          ...noteCredential(card.notes),
          ...ownFields([field(card.billingZip, 'string', own.billingZip)]),
          ...customFields([...userFields(cardExtrasOf(note.trackers).fields), ...(expiry ? [] : [field(typed, 'string', DEMOTED_LABELS.expiry)])]),
        ],
      };
    }
    case 'identity': {
      const id = parseIdentityBody(note.body);
      return {
        credentials: [
          ...personCredentials({
            title: id.title, given: id.firstName, given2: id.middleName, surname: id.lastName, generation: id.suffix,
            street: [id.address1, id.address2, id.address3].filter(Boolean).join('\n'),
            postalCode: id.postalCode, city: id.city, territory: id.state, country: id.country, tel: id.phone,
          }),
          ...credential('passport', { passportNumber: field(id.passportNumber, 'concealed-string') }),
          ...credential('drivers-license', { licenseNumber: field(id.licenseNumber) }),
          ...credential('identity-document', { identificationNumber: field(id.ssn, 'concealed-string') }),
          ...noteCredential(id.notes),
          ...ownFields([
            field(id.email, 'email', own.email),
            field(id.company, 'string', own.company),
            field(id.jobTitle, 'string', own.jobTitle),
            field(id.username, 'string', own.username),
            field(id.birthDate, 'string', own.birthDate),
          ]),
          ...customFields(userFields(identityExtrasOf(note.trackers).fields)),
        ],
      };
    }
    case 'persona': {
      // CXF has no persona: it goes out as the person it describes, and comes
      // back as an identity. The picture means nothing elsewhere.
      const p = parsePersonaBody(note.body);
      return {
        credentials: [
          ...personCredentials({
            title: '', given: p.firstName, given2: '', surname: p.lastName, generation: '',
            street: p.street, postalCode: p.postalCode, city: p.city, territory: p.state, country: p.country, tel: p.phone,
          }),
          ...noteCredential(p.notes),
          ...ownFields([
            field(p.email, 'email', own.email),
            field(p.company, 'string', own.company),
            field(p.occupation, 'string', own.jobTitle),
            field(p.username, 'string', own.username),
            field(p.birthDate, 'string', own.birthDate),
          ]),
          ...customFields([
            ...userFields(personaExtrasOf(note.trackers).fields),
            field(p.displayName, 'string', BW_PERSONA_FIELDS.displayName),
            field(p.gender, 'string', BW_PERSONA_FIELDS.gender),
            field(p.pin, 'concealed-string', BW_PERSONA_FIELDS.pin),
            field(p.language, 'string', BW_PERSONA_FIELDS.language),
            field(p.favoriteColor, 'string', BW_PERSONA_FIELDS.favoriteColor),
            field(p.hobby, 'string', BW_PERSONA_FIELDS.hobby),
            field(p.bio, 'string', BW_PERSONA_FIELDS.bio),
          ]),
        ],
      };
    }
    case 'ssh-key': {
      const key = parseSshKeyBody(note.body);
      // CXF carries a private key as unencrypted PKCS#8 only. A key with no
      // such form goes out as text in a hidden custom field, so the file
      // still holds it and says what it is.
      const der = pkcs8DerOf(key.privateKey);
      const keyType = key.publicKey.trim().split(/\s+/)[0] || (der && ed25519SeedFromPkcs8(der) ? 'ssh-ed25519' : '');
      const comment = extractKeyComment(key.publicKey) || key.label;
      return {
        demotedSshKey: !der && key.privateKey.trim() !== '',
        credentials: [
          ...(der ? [{ type: 'ssh-key', keyType, privateKey: bytesToBase64url(der), ...(comment ? { keyComment: comment } : {}) }] : []),
          ...noteCredential(key.notes),
          ...ownFields([
            field(key.label, 'string', own.keyLabel),
            field(key.host, 'string', own.host),
            field(key.passphrase, 'concealed-string', own.passphrase),
            field(key.publicKey, 'string', own.publicKey),
            ...(der ? [] : [field(key.privateKey, 'concealed-string', own.privateKey)]),
          ]),
          ...customFields(userFields(sshExtrasOf(note.trackers).fields)),
        ],
      };
    }
    case 'wifi': {
      const wifi = parseWifiBody(note.body);
      return {
        credentials: [
          ...credential('wifi', {
            ssid: field(wifi.ssid),
            networkSecurityType: field(WIFI_SECURITY.get(wifi.security) ?? '', 'wifi-network-security-type'),
            passphrase: field(wifi.password, 'concealed-string'),
            hidden: field(wifi.hidden ? 'true' : '', 'boolean'),
          }),
          ...noteCredential(wifi.notes),
          ...customFields(userFields(wifiExtrasOf(note.trackers).fields)),
        ],
      };
    }
    case 'custom': {
      const custom = parseCustomBody(note.body);
      const extras = customExtrasOf(note.trackers);
      const expiry = storedVaultExpiryDay(note.trackers) ?? '';
      const nonEmpty = extras.fields.filter((f) => f.value !== '');
      const dateIdx: number[] = [];
      const slots: Record<string, string> = {};
      nonEmpty.forEach((f, idx) => {
        if (f.type === 'date') dateIdx.push(idx);
        if (f.slot) slots[String(idx)] = f.slot;
      });
      return {
        credentials: [
          ...noteCredential(custom.notes),
          ...ownFields([
            field('1', 'string', own.customItem),
            field(custom.preset, 'string', own.customPreset),
            field(custom.website, 'string', own.customWebsite),
            field(expiry, 'string', own.customExpiry),
            ...(dateIdx.length > 0 ? [field(JSON.stringify(dateIdx), 'string', own.dateFields)] : []),
            ...(Object.keys(slots).length > 0 ? [field(JSON.stringify(slots), 'string', own.fieldSlots)] : []),
          ]),
          ...customFields(userFields(nonEmpty)),
        ],
      };
    }
    default:
      return null;
  }
}

/** The folders that hold an exported item, and their ancestors, as nested
 *  collections: the same folders the Bitwarden export writes. */
function collectionsOf(items: readonly { id: string; folderId: string | null }[], folders: FolderDef[]): CxfCollection[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const used = new Set<string>();
  for (const { folderId } of items) {
    if (!folderId || !byId.has(folderId)) continue;
    for (const id of [...ancestorIds(folders, folderId), folderId]) used.add(id);
  }
  const under = (parentId: string | null): CxfCollection[] =>
    folders
      .filter((f) => used.has(f.id) && (parentId === null ? f.parentId === null || !used.has(f.parentId) : f.parentId === parentId))
      .sort((a, b) => a.order - b.order)
      .map((f) => ({
        id: idOf(f.id),
        title: f.name,
        items: items.filter((it) => it.folderId === f.id).map((it) => ({ item: idOf(it.id) })),
        subcollections: under(f.id),
      }));
  return under(null);
}

/**
 * The CXF 1.0 document of the live Vault items among `notes`, and how many SSH
 * keys went out as text because their private key has no unencrypted PKCS#8
 * form. `env` fixes the clock and the account id for a test (otherwise random).
 */
export function buildCxfPayload(
  notes: readonly LocalNote[],
  folders: FolderDef[],
  env: { now?: Date; accountId?: Uint8Array } = {},
): { doc: CxfDocument; demotedSshKeys: number; omittedFiles: number; omittedReminders: number } {
  const now = Math.floor((env.now ?? new Date()).getTime() / 1000);
  let demotedSshKeys = 0;
  let omittedFiles = 0;
  let omittedReminders = 0;
  const items: CxfItem[] = [];
  const placed: { id: string; folderId: string | null }[] = [];
  for (const note of notes) {
    if (note.deleted === 1 || note.trashed === 1) continue;
    const built = build(note);
    if (!built) continue;
    if (built.demotedSshKey) demotedSshKeys++;
    omittedFiles += vaultFiles(note.body).length;
    const alerts = vaultExpiryAlertsOf(note.trackers);
    if (alerts && alerts.length > 0) omittedReminders++;
    placed.push({ id: note.id, folderId: note.folderId ?? null });
    items.push({
      id: idOf(note.id),
      creationAt: seconds(note.createdAt, now),
      modifiedAt: seconds(editedAtOf(note), now),
      title: note.title || 'Untitled',
      favorite: note.starred === 1,
      tags: note.tags,
      scope: built.scope ?? { urls: [], androidApps: [] },
      credentials: built.credentials,
    });
  }
  const doc: CxfDocument = {
    version: { major: 1, minor: 0 },
    exporterRpId: 'privacynotes.app',
    exporterDisplayName: 'PrivacyNotes',
    timestamp: now,
    accounts: [{
      id: bytesToBase64url(env.accountId ?? crypto.getRandomValues(new Uint8Array(16))),
      username: '',
      email: '',
      collections: collectionsOf(placed, folders),
      items,
    }],
  };
  return { doc, demotedSshKeys, omittedFiles, omittedReminders };
}

/** Saves the Vault as `privacynotes-vault-cxf-<stamp>.json`. */
export async function exportVaultCxf(
  notes: LocalNote[],
  folders: FolderDef[],
): Promise<{ demotedSshKeys: number; omittedFiles?: number; omittedReminders?: number }> {
  const { doc, demotedSshKeys, omittedFiles, omittedReminders } = buildCxfPayload(notes, folders);
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
  await downloadBlob(blob, `privacynotes-vault-cxf-${toLocalIso(new Date())}.json`);
  return {
    demotedSshKeys,
    ...(omittedFiles > 0 ? { omittedFiles } : {}),
    ...(omittedReminders > 0 ? { omittedReminders } : {}),
  };
}
