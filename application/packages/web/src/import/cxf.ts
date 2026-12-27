import { base64urlToBytesStrict, parseTotpScan, type SitePasskey } from '@notes/shared';
import { isAndroidAppUrl } from '@notes/shared/extension';
import i18n from '../i18n';
import { isRecord } from '../isRecord';
import { CXF_OWN_FIELDS, CXF_OWN_GROUP } from '../export/cxf';
import { pkcs8Pem } from '../sshKeyFile';
import { ed25519PublicLine, ed25519SeedFromPkcs8, openSshEd25519PrivateKey } from '../sshKeyGen';
import { isValidExpiryDay } from '../vaultExpiry';
import { withBareLinks } from './bareLinks';
import type { BwIdentity } from './bitwarden';
import { buildFolderTree } from './folderImport';
import { epochMs, normalizeTagList } from './importHelpers';
import { ManagerItems, type Field, type ItemCommon } from './managerItems';
import { asBase64url, FilePasskeys, isEmptyPasskeyShell, loadPasskeyKeys, otherSites, type PasskeyKeys } from './passkeyImport';
import type { Importer, ParsedImport } from './types';

/**
 * Credential Exchange Format (FIDO CXF 1.0) import: the unencrypted `.json`
 * that Apple Passwords, Google Password Manager and the password managers
 * following the FIDO Alliance's Credential Exchange write, and the document a
 * direct transfer between two apps carries.
 *
 * An item is a list of credentials, and the first kind below that it holds
 * decides what it becomes; what the other credentials hold stays on the item
 * as custom fields, so nothing the file holds is dropped without a word:
 *
 *   basic-auth, passkey, totp, generated-password -> login
 *   credit-card                                   -> card
 *   ssh-key                                       -> SSH key
 *   wifi                                          -> Wi-Fi network
 *   person-name, address, passport,
 *   drivers-license, identity-document            -> identity
 *   api-key, note, custom-fields                  -> note
 *
 * Collections come back as folders. A passkey is P-256 or it is left out
 * (`passkeyImport.ts`). An Android app comes in only with its signing
 * certificate, as the phone's autofill needs it to tell the app from a copy.
 *
 * Every value is a stranger's: byte values are read in any base64 spelling,
 * dates as seconds, milliseconds or ISO text, and a credential type this
 * build does not know is counted and named in the summary.
 */

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:cxf.${key}`, options);

/** The largest document read. A direct transfer hands one over as text. */
const MAX_CXF_BYTES = 16 * 1024 * 1024;
/** The most items one import takes, over every account of the file. */
const MAX_CXF_ITEMS = 10_000;
/** How deep collections may nest. */
const MAX_COLLECTION_DEPTH = 32;
// A PKCS#8 RSA key of 16,384 bits is about 9,500 bytes; nothing real is longer.
const SSH_KEY_MAX_CHARS = 16_384;

type Json = Record<string, unknown>;

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'boolean' ? String(v) : '');
/** An editable field's value. A draft of the format wrote the bare value. */
const valueOf = (v: unknown): string => (isRecord(v) ? text(v.value) : text(v));
const isConcealed = (v: unknown): boolean => isRecord(v) && v.fieldType === 'concealed-string';
const labelOf = (v: unknown, fallback: string): string => (isRecord(v) && typeof v.label === 'string' && v.label.trim() ? v.label : fallback);

// Members that are never a value of their own.
const STRUCTURE_KEYS = new Set(['type', 'id', 'extensions', 'label']);
// Members whose value is a secret whatever field type the file gives them.
const SECRET_KEYS = new Set(['privateKey', 'key', 'pin', 'verificationNumber', 'passphrase', 'password']);

/** Every value of a credential outside `taken`, as custom fields named after
 *  their members: what an item keeps of a credential it has no place for. */
function fieldsOf(cred: Json, taken: ReadonlySet<string> = new Set()): Field[] {
  const out: Field[] = [];
  for (const [key, v] of Object.entries(cred)) {
    if (STRUCTURE_KEYS.has(key) || taken.has(key)) continue;
    const value = valueOf(v);
    if (value) out.push({ label: labelOf(v, key), value, hidden: isConcealed(v) || SECRET_KEYS.has(key) });
  }
  return out;
}

/** An epoch count in any unit, or ISO text, as ISO, or null for anything else
 *  (a missing date, zero, a negative count some apps write for "never"). */
function isoOf(v: unknown): string | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : NaN;
  const ms = Number.isFinite(n) ? epochMs(n) : typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) && ms > 0 && ms < 8.64e15 ? new Date(ms).toISOString() : null;
}

/** What one item's credentials hold, before the item's kind is decided. */
interface Parts {
  basicAuth: Json | null;
  generatedPassword: string;
  passkeys: Json[];
  totps: Json[];
  notes: string[];
  fields: Field[];
  /** The fields of our own export's group, by the place each goes back to. */
  own: Map<string, Field>;
  card: Json | null;
  sshKey: Json | null;
  wifi: Json | null;
  person: Json[];
  apiKeys: Json[];
  /** A second credential of a kind an item holds one of. */
  spare: Json[];
  unknown: number;
}

const OWN_SLOT: ReadonlyMap<string, string> = new Map(Object.entries(CXF_OWN_FIELDS).map(([slot, label]) => [label, slot]));

/** One credential into `Parts`, by its `type`. A table and never a `switch`:
 *  the key comes from the file. */
const CXF_CRED_HANDLERS: Record<string, (cred: Json, p: Parts) => void> = {
  'basic-auth': (c, p) => {
    if (p.basicAuth) p.spare.push(c);
    else p.basicAuth = c;
  },
  'generated-password': (c, p) => {
    p.generatedPassword ||= text(c.password);
  },
  passkey: (c, p) => {
    p.passkeys.push(c);
  },
  totp: (c, p) => {
    p.totps.push(c);
  },
  note: (c, p) => {
    const content = valueOf(c.content);
    if (content) p.notes.push(content);
  },
  'custom-fields': (c, p) => {
    const ownGroup = c.label === CXF_OWN_GROUP;
    for (const f of list(c.fields)) {
      const value = valueOf(f);
      if (!value) continue;
      const entry: Field = { label: labelOf(f, text(c.label)), value, hidden: isConcealed(f) };
      const slot = ownGroup ? OWN_SLOT.get(entry.label) : undefined;
      if (slot && !p.own.has(slot)) p.own.set(slot, entry);
      else p.fields.push(entry);
    }
  },
  'credit-card': (c, p) => {
    if (p.card) p.spare.push(c);
    else p.card = c;
  },
  'ssh-key': (c, p) => {
    if (p.sshKey) p.spare.push(c);
    else p.sshKey = c;
  },
  wifi: (c, p) => {
    if (p.wifi) p.spare.push(c);
    else p.wifi = c;
  },
  'person-name': (c, p) => {
    p.person.push(c);
  },
  address: (c, p) => {
    p.person.push(c);
  },
  passport: (c, p) => {
    p.person.push(c);
  },
  'drivers-license': (c, p) => {
    p.person.push(c);
  },
  'identity-document': (c, p) => {
    p.person.push(c);
  },
  'api-key': (c, p) => {
    p.apiKeys.push(c);
  },
};

function partsOf(item: Json): Parts {
  const p: Parts = { basicAuth: null, generatedPassword: '', passkeys: [], totps: [], notes: [], fields: [], own: new Map(), card: null, sshKey: null, wifi: null, person: [], apiKeys: [], spare: [], unknown: 0 };
  for (const cred of list(item.credentials)) {
    const type = isRecord(cred) && typeof cred.type === 'string' ? cred.type : '';
    const handle = Object.hasOwn(CXF_CRED_HANDLERS, type) ? CXF_CRED_HANDLERS[type] : undefined;
    if (handle && isRecord(cred)) handle(cred, p);
    else p.unknown++;
  }
  return p;
}

/**
 * A `totp` credential as the text a login stores: the bare key for the
 * common parameters, an `otpauth://` address otherwise.
 */
function totpText(c: Json): string {
  const secret = text(c.secret).replace(/[\s=-]/g, '').toUpperCase();
  if (!secret) return '';
  const algorithm = text(c.algorithm).toUpperCase() || 'SHA1';
  const period = Number(c.period) || 30;
  const digits = Number(c.digits) || 6;
  if (algorithm === 'SHA1' && period === 30 && digits === 6) return secret;
  const issuer = text(c.issuer);
  const query = [['secret', secret], ['issuer', issuer], ['algorithm', algorithm], ['digits', String(digits)], ['period', String(period)]]
    .filter(([, value]) => value)
    .map(([name, value]) => `${name}=${encodeURIComponent(value!)}`)
    .join('&');
  const scan = parseTotpScan(`otpauth://totp/${encodeURIComponent(text(c.username) || issuer || 'Account')}?${query}`);
  // Parameters this app cannot use: the key alone is still worth keeping.
  return scan.ok ? scan.value.uri : secret;
}

// Preserve the spelling of web URLs, including paths and trailing slashes.
function website(raw: string): string | null {
  const absolute = /^https?:\/\//i.test(raw);
  const hostPort = /^(?:localhost|[\w-]+(?:\.[\w-]+)+):\d+(?:[/?#]|$)/i.test(raw);
  if (!absolute && !hostPort && (/^[a-z][a-z0-9+.-]*:/i.test(raw) || /^[/?#]/.test(raw))) return null;
  const url = absolute ? raw : `https://${raw}`;
  try {
    return new URL(url).hostname ? url : null;
  } catch {
    return null;
  }
}

function scopeOf(item: Json, basicAuth: Json | null, counts: Counts, fields: Field[]) {
  const scope = isRecord(item.scope) ? item.scope : {};
  const clean = (v: unknown) => [...new Set(list(v).map((u) => text(u).trim()).filter(Boolean))];
  const scoped = clean(scope.urls);
  const addresses = scoped.length > 0 ? scoped : clean(basicAuth?.urls);
  const urls: string[] = [];
  for (const address of addresses) {
    const url = website(address);
    if (url) urls.push(url);
    else fields.push({ label: 'Website', value: address, hidden: false });
  }
  const apps: string[] = [];
  const androidApps = list(scope.androidApps);
  for (const raw of androidApps) {
    const app = isRecord(raw) ? raw : {};
    const cert = isRecord(app.certificate) ? app.certificate : {};
    const print = text(cert.hashAlg).toLowerCase() === 'sha256' ? base64urlToBytesStrict(asBase64url(cert.fingerprint), 43) : null;
    const uri = print?.length === 32
      ? `androidapp://${text(app.bundleId)}#sha256:${Array.from(print, (b) => b.toString(16).padStart(2, '0')).join('')}`
      : null;
    if (isAndroidAppUrl(uri)) apps.push(uri);
    else counts.skippedUncertifiedApps++;
  }
  return { urls: [...new Set(urls)], apps, hasScope: addresses.length > 0 || androidApps.length > 0 };
}

/**
 * An `ssh-key` credential as the two texts an SSH key item stores. An
 * Ed25519 key becomes the OpenSSH file `ssh` reads on every build, with its
 * public key line; any other PKCS#8 key is kept as its PEM file. Null for a
 * private key that is neither.
 */
function sshKeyOf(cred: Json, keys: PasskeyKeys): { privateKey: string; publicKey: string } | null {
  const der = base64urlToBytesStrict(asBase64url(cred.privateKey), SSH_KEY_MAX_CHARS);
  if (!der || der.length === 0) return null;
  const comment = text(cred.keyComment).replace(/\s+/g, ' ').trim();
  const seed = ed25519SeedFromPkcs8(der);
  const publicKey = seed ? keys.ed25519PublicKeyFromSeed(seed) : null;
  if (seed && publicKey) {
    return { privateKey: openSshEd25519PrivateKey(seed, publicKey, comment).trimEnd(), publicKey: ed25519PublicLine(publicKey, comment) };
  }
  if (der[0] === 0x30) return { privateKey: pkcs8Pem(der).trimEnd(), publicKey: '' };
  // Some exporters put the key file's own text there.
  const asText = new TextDecoder().decode(der).trim();
  return asText.startsWith('-----BEGIN ') ? { privateKey: asText, publicKey: '' } : null;
}

const WIFI_SECURITY: ReadonlyMap<string, string> = new Map([
  ['unsecured', 'none'],
  ['wpa-personal', 'WPA'],
  ['wpa2-personal', 'WPA2'],
  ['wpa3-personal', 'WPA3'],
  ['wep', 'WEP'],
]);

/** Where each member of a credential about a person goes in an identity;
 *  every other member stays a custom field. */
const IDENTITY_SLOTS: ReadonlyMap<string, ReadonlyMap<string, keyof BwIdentity>> = new Map([
  ['person-name', new Map<string, keyof BwIdentity>([['title', 'title'], ['given', 'firstName'], ['given2', 'middleName'], ['surname', 'lastName'], ['generation', 'suffix']])],
  ['address', new Map<string, keyof BwIdentity>([['postalCode', 'postalCode'], ['city', 'city'], ['territory', 'state'], ['country', 'country'], ['tel', 'phone']])],
  ['passport', new Map<string, keyof BwIdentity>([['passportNumber', 'passportNumber'], ['birthDate', 'birthDate']])],
  ['drivers-license', new Map<string, keyof BwIdentity>([['licenseNumber', 'licenseNumber'], ['birthDate', 'birthDate']])],
  ['identity-document', new Map<string, keyof BwIdentity>([['identificationNumber', 'ssn'], ['birthDate', 'birthDate']])],
]);

const OWN_IDENTITY_KEYS = ['email', 'company', 'jobTitle', 'username', 'birthDate'] as const;

function identityOf(creds: Json[], own: Map<string, Field>): { identity: BwIdentity; extra: Field[] } {
  const identity: BwIdentity = {};
  const extra: Field[] = [];
  for (const cred of creds) {
    const slots = IDENTITY_SLOTS.get(text(cred.type));
    const taken = new Set<string>();
    for (const [key, slot] of slots ?? []) {
      const value = valueOf(cred[key]);
      if (!value || identity[slot]) continue;
      identity[slot] = value;
      taken.add(key);
    }
    // A street address is up to three lines of one field.
    const street = valueOf(cred.streetAddress).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (cred.type === 'address' && street.length > 0 && !identity.address1) {
      identity.address1 = street[0];
      identity.address2 = street[1] ?? '';
      identity.address3 = street.slice(2).join(', ');
      taken.add('streetAddress');
    }
    extra.push(...fieldsOf(cred, taken));
  }
  for (const slot of OWN_IDENTITY_KEYS) {
    const held = own.get(slot);
    if (!held || identity[slot]) continue;
    identity[slot] = held.value;
    own.delete(slot);
  }
  return { identity, extra };
}

interface Counts {
  truncatedItems: number;
  truncatedCollections: number;
  skippedUncertifiedApps: number;
  skippedSshKeys: number;
  skippedUnknown: number;
}

interface Run {
  ownExport: boolean;
  items: ManagerItems;
  passkeys: FilePasskeys;
  keys: PasskeyKeys;
  counts: Counts;
}

/** One item as a Vault item or a note, by the first kind it holds. */
function addItem(item: Json, folderPath: string[], run: Run): void {
  const { items, counts } = run;
  const p = partsOf(item);
  counts.skippedUnknown += p.unknown;
  const common: ItemCommon = {
    title: text(item.title),
    tags: normalizeTagList(list(item.tags).map(text)),
    notes: p.notes.join('\n\n'),
    created: isoOf(item.creationAt),
    changed: isoOf(item.modifiedAt),
    starred: item.favorite === true,
    folderPath,
  };
  // The key of an SSH key item; one that cannot be read is counted and left out.
  const ownPrivateKey = p.own.get('privateKey')?.value.trim();
  const ssh = p.sshKey ? sshKeyOf(p.sshKey, run.keys) : ownPrivateKey ? { privateKey: ownPrivateKey, publicKey: '' } : null;
  if (p.sshKey && !ssh) counts.skippedSshKeys++;
  const takeOwn = (slot: string): string => {
    const held = p.own.get(slot)?.value ?? '';
    p.own.delete(slot);
    return held;
  };
  // What the item's own kind has no place for, as custom fields.
  const rest = (...used: (Json | null)[]): Field[] => [
    ...p.fields,
    ...[...p.spare, p.card, ssh ? p.sshKey : null, p.wifi, ...p.person, ...p.apiKeys].filter((c): c is Json => c !== null && !used.includes(c)).flatMap((c) => fieldsOf(c)),
    ...p.own.values(),
  ];

  // Our writer omits an empty basic-auth group. Only a login gets scope.
  const isCustomOwn = run.ownExport && p.own.get('customItem')?.value === '1';
  const loginKind = p.basicAuth || p.passkeys.length > 0 || p.totps.length > 0 || p.generatedPassword;
  const scopeOnly = run.ownExport && !isCustomOwn && !p.card && !ssh && !p.wifi && !p.person.length && !p.apiKeys.length;
  const scope = loginKind || scopeOnly ? scopeOf(item, p.basicAuth, counts, p.fields) : null;
  if (scope && (loginKind || scope.urls.length || scope.apps.length)) {
    const { urls, apps, hasScope } = scope;
    // Keep a failed site or app restriction distinct from a missing address.
    const lostScope = hasScope && !urls.length && !apps.length;
    if (lostScope) items.lostPasskeys(p.passkeys.length);
    const passkeys = (lostScope ? [] : p.passkeys).flatMap((c): SitePasskey[] => {
      const hmac = isRecord(c.fido2Extensions) && isRecord(c.fido2Extensions.hmacCredentials) ? c.fido2Extensions.hmacCredentials : {};
      const withUv = asBase64url(hmac.credWithUV);
      const passkey = run.passkeys.add({
        credentialId: asBase64url(c.credentialId),
        rpId: c.rpId,
        userHandle: c.userHandle,
        userName: c.username ?? c.userName,
        displayName: c.userDisplayName,
        key: c.key,
        counters: [c.signCount, c.counter],
        prfSecret: base64urlToBytesStrict(withUv, 43)?.length === 32 ? withUv : hmac.credWithoutUV,
        created: common.created,
      });
      return passkey ? [passkey] : [];
    });
    const [totp = '', ...moreTotps] = p.totps.map(totpText).filter(Boolean);
    const fields = [...rest(), ...moreTotps.map((value): Field => ({ label: 'TOTP', value, hidden: true }))];
    const login = {
      username: valueOf(p.basicAuth?.username) || text(p.totps[0]?.username),
      password: valueOf(p.basicAuth?.password) || p.generatedPassword,
      totp,
      notes: common.notes ?? '',
    };
    if (isEmptyPasskeyShell(login, p.passkeys.length, passkeys.length, fields.length)) return;
    // A passkey names its site; a login that names no site and no app takes it.
    const sites = !hasScope && passkeys[0] ? [`https://${passkeys[0].rpId}`] : urls;
    for (const site of otherSites(passkeys, sites)) {
      items.warnings.push(i18n.t('importLog:bitwarden.passkeyOtherSite', { name: common.title || sites[0], site }));
    }
    items.login({ ...common, ...login, title: common.title.trim() || text(p.totps[0]?.issuer), url: sites[0] ?? '', extraUrls: [...sites.slice(1), ...apps], fields, passkeys });
    return;
  }
  if (p.card) {
    const c = p.card;
    const expiry = /^(\d{4})-(\d{2})$/.exec(valueOf(c.expiryDate));
    const taken = new Set(['number', 'fullName', 'verificationNumber', ...(expiry ? ['expiryDate'] : [])]);
    items.card({
      ...common,
      holder: valueOf(c.fullName),
      number: valueOf(c.number),
      cvv: valueOf(c.verificationNumber),
      expMonth: expiry?.[2] ?? '',
      expYear: expiry?.[1] ?? '',
      zip: takeOwn('billingZip'),
      fields: [...fieldsOf(c, taken), ...rest(c)],
    });
    return;
  }
  if (ssh) {
    const c = p.sshKey ?? {};
    const publicLine = takeOwn('publicKey');
    takeOwn('privateKey');
    items.sshKey({
      ...common,
      privateKey: ssh.privateKey,
      publicKey: publicLine || ssh.publicKey,
      label: takeOwn('keyLabel'),
      host: takeOwn('host'),
      passphrase: takeOwn('passphrase'),
      fields: [...fieldsOf(c, new Set(['privateKey', 'keyComment', 'keyType'])), ...rest(c)],
    });
    return;
  }
  if (p.wifi) {
    const w = p.wifi;
    const security = valueOf(w.networkSecurityType);
    items.wifi({
      ...common,
      ssid: valueOf(w.ssid),
      password: valueOf(w.passphrase),
      security: WIFI_SECURITY.get(security) ?? security,
      hidden: valueOf(w.hidden).toLowerCase() === 'true',
      fields: [...fieldsOf(w, new Set(['ssid', 'passphrase', 'networkSecurityType', 'hidden'])), ...rest(w)],
    });
    return;
  }
  if (p.person.length > 0 || (run.ownExport && OWN_IDENTITY_KEYS.some((key) => p.own.has(key)))) {
    const { identity, extra } = identityOf(p.person, p.own);
    items.identity({ ...common, identity, extra: [...extra, ...rest(...p.person)] });
    return;
  }
  if (isCustomOwn) {
    takeOwn('customItem');
    const preset = takeOwn('customPreset');
    const websiteVal = takeOwn('customWebsite');
    const expiryVal = takeOwn('customExpiry');
    const dateIdx = parseJsonIntSet(takeOwn('dateFields'));
    const slots = parseJsonSlotMap(takeOwn('fieldSlots'));
    const fields: Field[] = rest().map((f, idx) => ({
      ...f,
      ...(dateIdx.has(idx) && !f.hidden ? { type: 'date' as const } : {}),
      ...(slots.has(idx) ? { slot: slots.get(idx) } : {}),
    }));
    items.custom({
      ...common,
      preset,
      website: websiteVal,
      ...(expiryVal && isValidExpiryDay(expiryVal) ? { expiry: expiryVal } : {}),
      fields,
    });
    return;
  }
  const lines = rest();
  if (p.notes.length > 0 || lines.length > 0) items.note({ ...common, extra: lines });
  else if (run.ownExport && !p.unknown && !p.sshKey) counts.skippedUnknown++;
}

function parseJsonIntSet(raw: string): Set<number> {
  const out = new Set<number>();
  if (!raw) return out;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const n of parsed) if (typeof n === 'number' && Number.isInteger(n)) out.add(n);
    }
  } catch { /* ignore malformed metadata */ }
  return out;
}

function parseJsonSlotMap(raw: string): Map<number, string> {
  const out = new Map<number, string>();
  if (!raw) return out;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) {
      for (const [k, v] of Object.entries(parsed)) {
        const idx = Number(k);
        if (Number.isInteger(idx) && typeof v === 'string' && v.length > 0 && v.length <= 64) {
          out.set(idx, v);
        }
      }
    }
  } catch { /* ignore malformed metadata */ }
  return out;
}

/** Each item's folder path, from the account's collections. An item two
 *  collections name goes to the first. */
function foldersOf(account: Json, accountId: string, counts: Counts): Map<string, string[]> {
  const paths = new Map<string, string[]>();
  const walk = (collections: unknown, path: string[], depth: number): void => {
    for (const c of list(collections)) {
      if (!isRecord(c)) continue;
      if (depth >= MAX_COLLECTION_DEPTH) {
        counts.truncatedCollections++;
        continue;
      }
      // A slash would read as two folders when the tree is rebuilt.
      const title = text(c.title).replace(/\//g, '-').trim();
      const here = title ? [...path, title] : path;
      for (const link of list(c.items)) {
        const item = asBase64url(isRecord(link) ? link.item : link);
        const owner = (isRecord(link) && asBase64url(link.account)) || accountId;
        if (item && !paths.has(`${owner}:${item}`)) paths.set(`${owner}:${item}`, here);
      }
      walk(c.subcollections ?? c.subCollections, here, depth + 1);
    }
  };
  walk(account.collections, [], 0);
  return paths;
}

/**
 * A CXF document's text as an import. Throws the "not a Credential Exchange
 * file" message for anything that is not a version 0.x or 1.x document, and the
 * lost-passkeys message for one that held only passkeys which cannot come in.
 */
export async function parseCxfJson(source: string): Promise<ParsedImport> {
  if (source.length > MAX_CXF_BYTES) throw new Error(msg('tooLarge'));
  let doc: unknown;
  try {
    doc = JSON.parse(source);
  } catch {
    throw new Error(msg('notCxf'));
  }
  // Major 0 or 1, and a minor that is a whole number from 0 up.
  const version = isRecord(doc) && isRecord(doc.version) ? doc.version : null;
  const minor = version?.minor;
  const knownVersion = (version?.major === 0 || version?.major === 1) && typeof minor === 'number' && Number.isInteger(minor) && minor >= 0;
  if (!isRecord(doc) || !Array.isArray(doc.accounts) || !knownVersion) throw new Error(msg('notCxf'));

  const keys = await loadPasskeyKeys();
  const counts: Counts = { truncatedItems: 0, truncatedCollections: 0, skippedUncertifiedApps: 0, skippedSshKeys: 0, skippedUnknown: 0 };
  const run: Run = { ownExport: doc.exporterRpId === 'privacynotes.app', items: new ManagerItems(), passkeys: new FilePasskeys(keys), keys, counts };
  let taken = 0;
  for (const account of doc.accounts) {
    if (!isRecord(account)) continue;
    const accountId = asBase64url(account.id) ?? '';
    const paths = foldersOf(account, accountId, counts);
    for (const item of list(account.items)) {
      if (!isRecord(item)) continue;
      if (taken >= MAX_CXF_ITEMS) {
        counts.truncatedItems++;
        continue;
      }
      taken++;
      addItem(item, paths.get(`${accountId}:${asBase64url(item.id) ?? ''}`) ?? [], run);
    }
  }

  const { items, passkeys } = run;
  const warn = (count: number, key: string) => {
    if (count > 0) items.warnings.push(msg(key, { count }));
  };
  warn(counts.truncatedItems, 'truncatedItems');
  warn(counts.truncatedCollections, 'truncatedCollections');
  // With nothing else to import, the passkeys that could not come in are the
  // whole answer (`result` below); otherwise they are one line of the summary.
  if (items.notes.length === 0) items.lostPasskeys(passkeys.skipped + passkeys.overLimit);
  else if (passkeys.skipped > 0) items.warnings.push(i18n.t('importLog:bitwarden.skippedPasskeys', { count: passkeys.skipped }));
  if (passkeys.overLimit > 0) items.warnings.push(i18n.t('importLog:shared.passkeysOverLimit', { count: passkeys.overLimit }));
  warn(passkeys.duplicates, 'skippedDuplicatePasskeys');
  warn(counts.skippedUncertifiedApps, 'skippedUncertifiedApps');
  warn(counts.skippedSshKeys, 'skippedSshKeys');
  warn(counts.skippedUnknown, 'unknownTypes');
  const parsed = items.result('cxf', counts.skippedUnknown ? items.warnings.join('\n') : msg('notCxf'));

  // Collections as folders, built once so siblings share their ancestors.
  const pathOf = (n: { folderPath?: string[] }) => (n.folderPath ?? []).join('/');
  const tree = buildFolderTree(parsed.notes.map(pathOf).filter(Boolean));
  for (const n of parsed.notes) {
    const path = pathOf(n);
    if (path) n.folderId = tree.dirToFolderId.get(path) ?? null;
  }
  return { ...parsed, ...(tree.folders.length > 0 ? { folders: tree.folders } : {}) };
}

const cxfImporterBase: Importer = {
  id: 'cxf',
  label: 'Credential Exchange',
  description:
    'A Credential Exchange file (.json), the FIDO standard for moving a vault between password managers: logins, passkeys, 2FA keys, cards, identities, SSH keys, and Wi-Fi networks.',
  accept: '.json,application/json',
  enabled: true,
  // The collections come back as folders, which already say where an item was.
  sourceTag: '',
  async parse(file, onProgress) {
    if (file.size > MAX_CXF_BYTES) throw new Error(msg('tooLarge'));
    onProgress?.(i18n.t('importExport:status.readingFile'));
    const source = await file.text();
    onProgress?.(i18n.t('importLog:shared.parsingJson'));
    return parseCxfJson(source);
  },
};

/** The importer with the bare-link pass after its parse (bareLinks.ts). */
export const cxfImporter: Importer = { ...cxfImporterBase, parse: withBareLinks(cxfImporterBase.parse) };
