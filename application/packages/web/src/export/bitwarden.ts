import { base64urlToBytes } from '@notes/shared';
import type { SitePasskey } from '@notes/shared';
import type { LocalNote } from '../db';
import { editedAtOf, toLocalIso } from '../notesViewUtils';
import { parseLoginBody } from '../loginBody';
import { cardExtrasOf, customExtrasOf, identityExtrasOf, isPublicField, loginExtrasOf, personaExtrasOf, sshExtrasOf, wifiExtrasOf, type LoginField } from '../loginExtras';
import { parseCardBody, detectCardNetwork } from '../cardBody';
import { parseCustomBody } from '../customBody';
import { parseIdentityBody } from '../identityBody';
import { parsePersonaBody } from '../personaBody';
import { parseSshKeyBody } from '../sshKeyBody';
import { parseWifiBody } from '../wifiBody';
import { vaultFiles } from '../vaultBody';
import { storedVaultExpiryDay, vaultExpiryAlertsOf } from '../vaultExpiry';
import { ancestorIds, folderNamePath, type FolderDef } from '../folders';
import { windowsSafeFileName } from '../exportNames';
import type { SaveSignal } from '../saveFile';
import { extensionFromName, uniqueAttachmentName } from './attachments';
import { readForExport, type AttachmentStore, type MissingBlob } from './blobs';
import { downloadBlob, saveBulkBlob, type BulkExportResult, type ExportStep } from './save';

// ─── Bitwarden-compatible vault export ───────────────────────────────
//
// Exports only vault items (login, card, ssh-key) in Bitwarden's
// unencrypted JSON format. The output is importable by Bitwarden,
// 1Password, KeePass, and most other password managers.
//
// Bitwarden item types: 1=Login, 2=SecureNote, 3=Card, 4=Identity, 5=SshKey.
//
// What Bitwarden has no slot for travels as a custom field on its item, so
// every manager that reads the file shows it: an SSH key's label and
// passphrase, a card's billing ZIP, an identity's date of birth, name
// suffix and job title, and the tags. Folders are Bitwarden
// folders. The Bitwarden importer puts each of them back in its place.

/**
 * The custom fields written for what Bitwarden has no slot for. The names
 * are part of the file format: the Bitwarden importer finds the fields by
 * name, so renaming one strands every file already written.
 */
export const BW_OWN_FIELDS = {
  tags: 'PrivacyNotes tags',
  label: 'PrivacyNotes key label',
  host: 'PrivacyNotes key host',
  passphrase: 'PrivacyNotes key passphrase',
  billingZip: 'PrivacyNotes billing ZIP',
  birthDate: 'PrivacyNotes date of birth',
  suffix: 'PrivacyNotes name suffix',
  jobTitle: 'PrivacyNotes job title',
  dateFields: 'PrivacyNotes date fields',
  wifi: 'PrivacyNotes Wi-Fi',
  wifiSsid: 'SSID',
  wifiPassword: 'Wi-Fi password',
  wifiSecurity: 'Security',
  wifiHidden: 'Hidden network',
  custom: 'PrivacyNotes custom item',
  customPreset: 'PrivacyNotes preset',
  customWebsite: 'Website',
  customExpiry: 'Expiry date',
  customSlots: 'PrivacyNotes field slots',
} as const;

/** A persona's values Bitwarden's identity has no slot for, as custom fields
 *  under plain names a person reads in the next password manager. The file's
 *  field names are data in English, like BW_OWN_FIELDS. */
export const BW_PERSONA_FIELDS = {
  displayName: 'Display name',
  gender: 'Gender',
  pin: 'PIN',
  language: 'Language',
  favoriteColor: 'Favorite color',
  hobby: 'Hobby',
  bio: 'Bio',
} as const;

/**
 * The file's `exportedBy`. The Bitwarden importer turns a folder into tags,
 * which is the documented mapping for a file Bitwarden wrote; in a file
 * carrying this, a folder comes back as a folder.
 */
export const BW_EXPORTED_BY = 'PrivacyNotes';

interface BwExportUri {
  match: null;
  uri: string;
}

interface BwExportLogin {
  uris: BwExportUri[];
  username: string;
  password: string;
  totp: string | null;
  fido2Credentials?: BwExportFido2[];
}

/** A site passkey as Bitwarden's JSON export writes it: every value a string. */
export interface BwExportFido2 {
  credentialId: string;
  keyType: 'public-key';
  keyAlgorithm: 'ECDSA';
  keyCurve: 'P-256';
  keyValue: string;
  rpId: string;
  userHandle: string;
  userName: string;
  counter: '0';
  userDisplayName: string;
  discoverable: 'true';
  creationDate: string;
  /** Not Bitwarden's: the passkey's PRF secret, so a re-import into
   *  PrivacyNotes gives a site the same PRF outputs. Bitwarden ignores it. */
  prfSecret: string;
}

/**
 * A login's site passkeys as Bitwarden `fido2Credentials`. Bitwarden reads a
 * credential id as a GUID, or as `b64.` and base64url for any other length;
 * ours are 16 bytes, so they go out as a GUID. The key is the stored PKCS#8 in
 * unpadded base64url, the form Bitwarden itself writes and reads. The counter
 * is 0: the extension does not count signatures. `prfSecret` is a field of
 * our own beside the key, which the file already holds in the clear; the
 * Bitwarden importer reads both back (code review 3, finding 11).
 */
export function bitwardenFido2Credentials(passkeys: readonly SitePasskey[]): BwExportFido2[] {
  return passkeys.map((p) => ({
    credentialId: bitwardenCredentialId(p.credentialId),
    keyType: 'public-key',
    keyAlgorithm: 'ECDSA',
    keyCurve: 'P-256',
    keyValue: p.key,
    rpId: p.rpId,
    userHandle: p.userHandle,
    userName: p.userName,
    counter: '0',
    userDisplayName: p.displayName,
    discoverable: 'true',
    creationDate: p.created,
    prfSecret: p.prfSecret,
  }));
}

function bitwardenCredentialId(credentialId: string): string {
  const bytes = base64urlToBytes(credentialId);
  if (bytes.length !== 16) return `b64.${credentialId}`;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

interface BwExportCard {
  cardholderName: string;
  brand: string;
  number: string;
  expMonth: string;
  expYear: string;
  code: string;
}

interface BwExportIdentity {
  title: string;
  firstName: string;
  middleName: string;
  lastName: string;
  address1: string;
  address2: string;
  address3: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  company: string;
  email: string;
  phone: string;
  ssn: string;
  username: string;
  passportNumber: string;
  licenseNumber: string;
}

interface BwExportSshKey {
  privateKey: string;
  publicKey: string;
  keyFingerprint: string;
}

/** Bitwarden's custom field. Type 0 is text, 1 is hidden. */
interface BwExportField {
  name: string;
  value: string;
  type: 0 | 1;
  linkedId: null;
}

interface BwExportFolder {
  id: string;
  /** The full path, "Parent/Child", because Bitwarden nests folders by name. */
  name: string;
}

interface BwExportItem {
  id: string;
  organizationId: null;
  folderId: string | null;
  type: number;
  reprompt: number;
  name: string;
  notes: string;
  favorite: boolean;
  fields?: BwExportField[];
  login?: BwExportLogin | null;
  card?: BwExportCard | null;
  identity?: BwExportIdentity | null;
  sshKey?: BwExportSshKey | null;
  creationDate: string;
  revisionDate: string;
}

interface BwExportPayload {
  encrypted: false;
  exportedBy: typeof BW_EXPORTED_BY;
  folders: BwExportFolder[];
  items: BwExportItem[];
}

/** Build the unencrypted Bitwarden payload shared by the JSON and ZIP vault exports. */
function buildBitwardenVaultPayload(
  notes: LocalNote[],
  folders: FolderDef[],
): {
  payload: BwExportPayload;
  vaultNotes: LocalNote[];
  omittedFiles: number;
  omittedReminders: number;
} {
  const vaultNotes = notes.filter(
    (n) => n.deleted !== 1 && n.trashed !== 1 && (n.type === 'login' || n.type === 'card' || n.type === 'identity' || n.type === 'persona' || n.type === 'ssh-key' || n.type === 'wifi' || n.type === 'custom'),
  );
  let omittedFiles = 0;
  let omittedReminders = 0;
  for (const n of vaultNotes) {
    omittedFiles += vaultFiles(n.body).length;
    const alerts = vaultExpiryAlertsOf(n.trackers);
    if (alerts && alerts.length > 0) omittedReminders++;
  }

  // Each folder an item sits in goes out under its full path, with every
  // ancestor beside it: Bitwarden nests by name, and a child whose parent is
  // missing shows there as one flat folder.
  const bwFolders = new Map<string, BwExportFolder>();
  for (const id of new Set(vaultNotes.map((n) => n.folderId))) {
    if (!id) continue;
    for (const fid of [...ancestorIds(folders, id).reverse(), id]) {
      const path = folderNamePath(folders, fid);
      if (path.length > 0 && !bwFolders.has(fid)) bwFolders.set(fid, { id: fid, name: path.join('/') });
    }
  }

  const items: BwExportItem[] = vaultNotes.map((note) => {
    const base: BwExportItem = {
      id: note.id,
      organizationId: null,
      folderId: note.folderId && bwFolders.has(note.folderId) ? note.folderId : null,
      type: 1,
      reprompt: note.pinProtected === 1 ? 1 : 0,
      name: note.title || 'Untitled',
      notes: '',
      favorite: note.starred === 1,
      creationDate: note.createdAt,
      revisionDate: editedAtOf(note),
    };
    const fields: BwExportField[] = [];
    const addField = (name: string, value: string, type: 0 | 1 = 0) => {
      if (value) fields.push({ name, value, type, linkedId: null });
    };
    // A login's own custom fields, written after ours so the importer finds
    // our tags field first even when a user field carries the same name.
    const userFields: BwExportField[] = [];
    const pushUserFields = (list: readonly LoginField[]) => {
      const dateIdx: number[] = [];
      list.forEach((f, idx) => {
        if (f.type === 'date') dateIdx.push(idx);
        userFields.push({ name: f.label, value: f.value, type: isPublicField(f) ? 0 : 1, linkedId: null });
      });
      if (dateIdx.length > 0) addField(BW_OWN_FIELDS.dateFields, JSON.stringify(dateIdx));
    };

    if (note.type === 'login') {
      const login = parseLoginBody(note.body);
      const extras = loginExtrasOf(note.trackers);
      base.type = 1;
      base.notes = login.notes;
      for (const u of extras.extraUsernames ?? []) {
        if (u) userFields.push({ name: 'Username', value: u, type: 0, linkedId: null });
      }
      pushUserFields(extras.fields);
      base.login = {
        uris: [login.url, ...extras.extraUrls].filter(Boolean).map((uri) => ({ match: null, uri })),
        username: login.username,
        password: login.password,
        totp: login.totp || null,
        ...(login.passkeys.length ? { fido2Credentials: bitwardenFido2Credentials(login.passkeys) } : {}),
      };
    } else if (note.type === 'card') {
      const card = parseCardBody(note.body);
      const extras = cardExtrasOf(note.trackers);
      base.type = 3;
      base.notes = card.notes;
      pushUserFields(extras.fields);
      base.card = {
        cardholderName: card.cardholderName,
        brand: detectCardNetwork(card.cardNumber),
        number: card.cardNumber,
        expMonth: card.expMonth,
        expYear: card.expYear,
        code: card.cvv,
      };
      addField(BW_OWN_FIELDS.billingZip, card.billingZip);
    } else if (note.type === 'identity') {
      const identity = parseIdentityBody(note.body);
      const extras = identityExtrasOf(note.trackers);
      base.type = 4;
      base.notes = identity.notes;
      pushUserFields(extras.fields);
      base.identity = {
        title: identity.title,
        firstName: identity.firstName,
        middleName: identity.middleName,
        lastName: identity.lastName,
        address1: identity.address1,
        address2: identity.address2,
        address3: identity.address3,
        city: identity.city,
        state: identity.state,
        postalCode: identity.postalCode,
        country: identity.country,
        company: identity.company,
        email: identity.email,
        phone: identity.phone,
        ssn: identity.ssn,
        username: identity.username,
        passportNumber: identity.passportNumber,
        licenseNumber: identity.licenseNumber,
      };
      addField(BW_OWN_FIELDS.birthDate, identity.birthDate);
      addField(BW_OWN_FIELDS.suffix, identity.suffix);
      addField(BW_OWN_FIELDS.jobTitle, identity.jobTitle);
    } else if (note.type === 'persona') {
      // Bitwarden has no persona: it goes out as an identity, and comes back
      // as one. The picture's style and number mean nothing elsewhere.
      const p = parsePersonaBody(note.body);
      const extras = personaExtrasOf(note.trackers);
      base.type = 4;
      base.notes = p.notes;
      pushUserFields(extras.fields);
      base.identity = {
        title: '', firstName: p.firstName, middleName: '', lastName: p.lastName,
        address1: p.street, address2: '', address3: '', city: p.city, state: p.state, postalCode: p.postalCode, country: p.country,
        company: p.company, email: p.email, phone: p.phone, ssn: '', username: p.username, passportNumber: '', licenseNumber: '',
      };
      addField(BW_OWN_FIELDS.birthDate, p.birthDate);
      // The identity's own job title: it comes back as the identity's job title.
      addField(BW_OWN_FIELDS.jobTitle, p.occupation);
      // The persona's values with no identity slot go out after its custom fields: the importer marks a date field
      // by its place among the fields it keeps, so a value written before them would move the mark.
      const addAfter = (name: string, value: string, type: 0 | 1 = 0) => {
        if (value) userFields.push({ name, value, type, linkedId: null });
      };
      addAfter(BW_PERSONA_FIELDS.displayName, p.displayName);
      addAfter(BW_PERSONA_FIELDS.gender, p.gender);
      addAfter(BW_PERSONA_FIELDS.pin, p.pin, 1);
      addAfter(BW_PERSONA_FIELDS.language, p.language);
      addAfter(BW_PERSONA_FIELDS.favoriteColor, p.favoriteColor);
      addAfter(BW_PERSONA_FIELDS.hobby, p.hobby);
      addAfter(BW_PERSONA_FIELDS.bio, p.bio);
    } else if (note.type === 'ssh-key') {
      const key = parseSshKeyBody(note.body);
      const extras = sshExtrasOf(note.trackers);
      base.type = 5;
      base.notes = key.notes;
      pushUserFields(extras.fields);
      base.sshKey = {
        privateKey: key.privateKey,
        publicKey: key.publicKey,
        keyFingerprint: '',
      };
      addField(BW_OWN_FIELDS.label, key.label);
      addField(BW_OWN_FIELDS.host, key.host);
      addField(BW_OWN_FIELDS.passphrase, key.passphrase, 1);
    } else if (note.type === 'wifi') {
      const wifi = parseWifiBody(note.body);
      const extras = wifiExtrasOf(note.trackers);
      base.type = 2;
      base.notes = wifi.notes;
      addField(BW_OWN_FIELDS.wifi, '1');
      addField(BW_OWN_FIELDS.wifiSsid, wifi.ssid);
      addField(BW_OWN_FIELDS.wifiPassword, wifi.password, 1);
      addField(BW_OWN_FIELDS.wifiSecurity, wifi.security);
      if (wifi.hidden) addField(BW_OWN_FIELDS.wifiHidden, 'Yes');
      pushUserFields(extras.fields);
    } else if (note.type === 'custom') {
      const custom = parseCustomBody(note.body);
      const extras = customExtrasOf(note.trackers);
      base.type = 2;
      base.notes = custom.notes;
      addField(BW_OWN_FIELDS.custom, '1');
      addField(BW_OWN_FIELDS.customPreset, custom.preset);
      addField(BW_OWN_FIELDS.customWebsite, custom.website);
      const expiry = storedVaultExpiryDay(note.trackers);
      if (expiry) addField(BW_OWN_FIELDS.customExpiry, expiry);
      const slots: Record<string, string> = {};
      extras.fields.forEach((f, idx) => {
        if (f.slot) slots[String(idx)] = f.slot;
      });
      if (Object.keys(slots).length > 0) addField(BW_OWN_FIELDS.customSlots, JSON.stringify(slots));
      pushUserFields(extras.fields);
    }

    // One field for all of them: a tag cannot hold a comma.
    addField(BW_OWN_FIELDS.tags, note.tags.join(', '));
    fields.push(...userFields);
    if (fields.length > 0) base.fields = fields;
    return base;
  });

  return {
    payload: {
      encrypted: false,
      exportedBy: BW_EXPORTED_BY,
      folders: [...bwFolders.values()],
      items,
    },
    vaultNotes,
    omittedFiles,
    omittedReminders,
  };
}

/**
 * Export vault items (logins, cards, identities, personas, SSH keys) in Bitwarden's
 * unencrypted JSON format. Non-vault notes are excluded, and so is what sits
 * in the Trash, as in the other exports of one kind: the format would write a
 * deleted item as a live one. `folders` is the account's folder tree, which
 * names the folders the items sit in.
 */
export async function exportVaultBitwarden(
  notes: LocalNote[],
  folders: FolderDef[],
): Promise<{ omittedFiles: number; omittedReminders: number }> {
  const { payload, omittedFiles, omittedReminders } = buildBitwardenVaultPayload(notes, folders);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const stamp = toLocalIso(new Date());
  await downloadBlob(blob, `privacynotes-vault-${stamp}.json`);
  return { omittedFiles, omittedReminders };
}

/** An item's name as Bitwarden writes it for its attachments folder. */
export const bwAttachmentFolderName = (name: string): string => name.replace(/[/\\><:"|?*]/g, '_').replace(/__+/g, '_');

const UNSAFE_ZIP_DIR_EDGE = /^[\s.]|[\s.]$|\.\.|[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

function hasControlChar(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Pick an unambiguous, filesystem-safe folder name under `attachments/` for an item.
 * Uses Bitwarden's readable item-name folder whenever it is safe, unique (case-blind),
 * and free of the importer's `_N` duplicate-name ambiguity; otherwise falls back to
 * `item.id`, which the Bitwarden importer always resolves directly to that item.
 */
function vaultAttachmentFolder(
  item: BwExportItem,
  nameCounts: ReadonlyMap<string, number>,
  lowerNameCounts: ReadonlyMap<string, number>,
  allIds: ReadonlySet<string>,
): string {
  const raw = bwAttachmentFolderName(item.name);
  if (!raw || UNSAFE_ZIP_DIR_EDGE.test(raw) || hasControlChar(raw) || windowsSafeFileName(raw) !== raw) return item.id;
  if ((lowerNameCounts.get(raw.toLowerCase()) ?? 0) !== 1) return item.id;
  if (allIds.has(raw) && raw !== item.id) return item.id;
  const suffix = /_([1-9]\d*)$/.exec(raw);
  if (suffix && (nameCounts.get(raw.slice(0, suffix.index)) ?? 0) > Number(suffix[1])) return item.id;
  return raw;
}

/**
 * Export vault items and their attached files in Bitwarden's unencrypted `.zip`
 * layout (`data.json` plus `attachments/<item>/<file>`). Re-importing this ZIP
 * into PrivacyNotes restores items, timestamps, folders, and attachments.
 */
export async function exportVaultBitwardenZip(
  notes: LocalNote[],
  folders: FolderDef[],
  attachmentStore?: AttachmentStore | null,
  onProgress?: (at: ExportStep) => void,
  signal?: SaveSignal,
): Promise<BulkExportResult & { omittedReminders: number }> {
  const progress = (at: ExportStep) => {
    signal?.throwIfAborted();
    onProgress?.(at);
  };
  const { payload, vaultNotes, omittedReminders } = buildBitwardenVaultPayload(notes, folders);

  const nameCounts = new Map<string, number>();
  const lowerNameCounts = new Map<string, number>();
  const allIds = new Set<string>();
  for (const item of payload.items) {
    allIds.add(item.id);
    const key = bwAttachmentFolderName(item.name);
    if (!key) continue;
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    const low = key.toLowerCase();
    lowerNameCounts.set(low, (lowerNameCounts.get(low) ?? 0) + 1);
  }

  const itemAttachments = vaultNotes.map((note, i) => ({
    item: payload.items[i]!,
    files: vaultFiles(note.body),
  })).filter((entry) => entry.files.length > 0);

  // Count references per UUID so shared blobs are fetched once and single-use buffers are not cached.
  const refCounts = new Map<string, number>();
  for (const { files } of itemAttachments) {
    for (const f of files) refCounts.set(f.uuid, (refCounts.get(f.uuid) ?? 0) + 1);
  }
  const totalUnique = refCounts.size;

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  zip.file('data.json', JSON.stringify(payload, null, 2));

  const missing: MissingBlob[] = [];
  const taken = new Set<string>();
  const cached = new Map<string, { data: Uint8Array; name: string; mime: string } | null>();
  const seenMissing = new Set<string>();
  let done = 0;

  for (const { item, files } of itemAttachments) {
    const folder = vaultAttachmentFolder(item, nameCounts, lowerNameCounts, allIds);
    for (const f of files) {
      let resolved: { data: Uint8Array; name: string; mime: string } | null;
      if (cached.has(f.uuid)) {
        resolved = cached.get(f.uuid) ?? null;
      } else {
        progress({ step: 'files', done: ++done, total: totalUnique });
        const att = await readForExport(
          attachmentStore && (() => attachmentStore.getAttachment(f.uuid)),
          { id: f.uuid, kind: 'file' },
          seenMissing.has(f.uuid) ? [] : missing,
        );
        if (!att) seenMissing.add(f.uuid);
        resolved = att ? { data: att.data, name: att.meta.name || f.name, mime: att.meta.mime || f.mime } : null;
        if ((refCounts.get(f.uuid) ?? 0) > 1) cached.set(f.uuid, resolved);
      }
      if (!resolved) continue;
      const ext = extensionFromName(resolved.name || f.name, resolved.mime || f.mime);
      const fileName = uniqueAttachmentName(resolved.name || f.name || 'Attachment', ext, folder, taken);
      zip.file(`attachments/${folder}/${fileName}`, resolved.data);
    }
  }
  cached.clear();

  progress({ step: 'zip' });
  const blob = await zip.generateAsync({ type: 'blob' });
  signal?.throwIfAborted();
  const stamp = toLocalIso(new Date());
  return {
    missing,
    omittedReminders,
    ...(await saveBulkBlob(blob, `privacynotes-vault-${stamp}.zip`, signal)),
  };
}
