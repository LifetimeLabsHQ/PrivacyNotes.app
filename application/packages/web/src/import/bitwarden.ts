import { normalizeTag } from '../notesRepo';
import { serializeLoginBody } from '../loginBody';
import { newLoginField, withCardExtras, withCustomExtras, withIdentityExtras, withLoginExtras, withSshExtras, withWifiExtras, type LoginField } from '../loginExtras';
import { serializeCardBody } from '../cardBody';
import { serializeCustomBody } from '../customBody';
import { serializeIdentityBody } from '../identityBody';
import { serializeSshKeyBody } from '../sshKeyBody';
import { normalizeWifiSecurity, serializeWifiBody } from '../wifiBody';
import { isValidExpiryDay, withVaultExpiry } from '../vaultExpiry';
import { BW_EXPORTED_BY, BW_OWN_FIELDS } from '../export';
import { buildFolderTree } from './folderImport';
import type { Importer, ImportBlob, ImportedNote, ParsedImport } from './types';
import { mimeFromExt } from './blobImport';
import { mediaTooLargeWarning, zipEntryMedia, zipEntryText } from './zipEntry';
import { openZip } from './zipOpen';
import type JSZip from 'jszip';
import i18n from '../i18n';
import { withBareLinks } from './bareLinks';
import { FilePasskeys, isEmptyPasskeyShell, loadPasskeyKeys, otherSites, sitePasskeysOf } from './passkeyImport';

/** A Bitwarden import log line; the KeePass importer reuses the ones it shares. */
export const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:bitwarden.${key}`, options);

/**
 * Bitwarden import adapter.
 *
 * Reads the unencrypted .json export from Bitwarden's vault export
 * (Tools > Export vault > File format: .json), and the ".zip (with
 * attachments)" export: `data.json` (the same .json) plus
 * `attachments/<folder>/<file>`. Bitwarden names each folder after its item,
 * not its id: the name with `/\><:"|?*` as `_` and runs of `_` as one, and
 * `_1`, `_2` on the second and later item of the same name, counted over the
 * items with attachments only (`getDecryptedExportZip` in
 * bitwarden/clients `individual-vault-export.service.ts`, read 2026-11-16).
 * data.json does not say which items have attachments, so a folder goes to
 * the one item whose name gives it (or whose id is the folder name). A folder
 * that fits no item, or several, becomes a note of its own named after the
 * folder. Folders that may belong to an organization are skipped.
 * Vault files go to the Files section, a note's files to the end of its body.
 *
 * Supported item types:
 *   1 = Login  -> PN 'login' vault item
 *   2 = Secure Note -> PN 'note'
 *   3 = Card   -> PN 'card' vault item
 *   4 = Identity -> PN 'identity' vault item
 *   5 = SSH Key -> PN 'ssh-key' vault item
 *
 * Folders map to tags, except in a file our own vault export wrote, where
 * they come back as folders. Favorites map to starred. Reprompt (1) maps to
 * pinProtected. TOTP authenticator keys are kept as-is on the login item.
 * The custom fields our vault export writes for what Bitwarden has no slot
 * for go back into their places. A login's other custom fields become its
 * custom fields and every website it lists is kept; on any other item type
 * they are appended to the notes field so nothing is lost.
 */

// Bitwarden export schema - intentionally loose, only the fields we use.
interface BwUri {
  match?: number | null;
  uri?: string;
}
interface BwLogin {
  uris?: BwUri[] | null;
  username?: string | null;
  password?: string | null;
  totp?: string | null;
  fido2Credentials?: unknown[] | null;
}
interface BwCard {
  cardholderName?: string | null;
  brand?: string | null;
  number?: string | null;
  expMonth?: string | null;
  expYear?: string | null;
  code?: string | null;
}
export interface BwIdentity {
  title?: string | null;
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  address1?: string | null;
  address2?: string | null;
  address3?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  company?: string | null;
  email?: string | null;
  phone?: string | null;
  ssn?: string | null;
  username?: string | null;
  passportNumber?: string | null;
  licenseNumber?: string | null;
  /** Not a native Bitwarden field; populated by our own export and other password managers. */
  birthDate?: string | null;
  /** Not native Bitwarden fields either; our own export writes them as custom fields. */
  suffix?: string | null;
  jobTitle?: string | null;
}
interface BwSshKey {
  privateKey?: string | null;
  publicKey?: string | null;
  keyFingerprint?: string | null;
}
interface BwField {
  name?: string | null;
  value?: string | null;
  type?: number; // 0=Text, 1=Hidden, 2=Boolean, 3=Linked
}
interface BwItem {
  id?: string;
  organizationId?: string | null;
  folderId?: string | null;
  type: number;
  name?: string;
  notes?: string | null;
  favorite?: boolean;
  login?: BwLogin | null;
  card?: BwCard | null;
  identity?: BwIdentity | null;
  sshKey?: BwSshKey | null;
  fields?: BwField[] | null;
  reprompt?: number;
  creationDate?: string;
  revisionDate?: string;
}
interface BwFolder {
  id: string;
  name: string;
}
interface BwExport {
  encrypted?: boolean;
  exportedBy?: string;
  folders?: BwFolder[];
  items?: BwItem[];
}

// Bitwarden item type constants.
const BW_TYPE_LOGIN = 1;
const BW_TYPE_SECURE_NOTE = 2;
const BW_TYPE_CARD = 3;
const BW_TYPE_IDENTITY = 4;
const BW_TYPE_SSH_KEY = 5;

const bitwardenImporterBase: Importer = {
  id: 'bitwarden',
  label: 'Bitwarden',
  description:
    'Unencrypted vault export from Bitwarden (Tools > Export vault > .json, or .zip (with attachments)).',
  accept: '.json,application/json,.zip,application/zip',
  enabled: true,
  sourceTag: 'bitwarden',

  async parse(file, onProgress) {
    onProgress?.(i18n.t('importExport:status.readingFile'));
    const { text, folders: fileFolders } = await readExport(file);

    onProgress?.(i18n.t('importLog:shared.parsingJson'));
    let data: BwExport | null;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(msg('invalidJson'));
    }

    if (data?.encrypted === true) {
      throw new Error(msg('encryptedExport'));
    }

    if (!data || !Array.isArray(data.items)) {
      throw new Error(msg('missingItems'));
    }

    const ownExport = data.exportedBy === BW_EXPORTED_BY;
    const { byItem: filesByItem, unmatched, skippedOrgFiles } = matchAttachmentFolders(fileFolders, data.items);
    const blobs = new Map<string, ImportBlob>();
    const fileCounts = { tooLarge: 0 };

    // Build folder ID -> name map: tags for a Bitwarden file, folders for
    // our own.
    const folderMap = new Map<string, string>();
    if (Array.isArray(data.folders)) {
      for (const f of data.folders) {
        if (f.id && f.name) folderMap.set(f.id, f.name);
      }
    }

    onProgress?.(msg('convertingItems'));
    const notes: ImportedNote[] = [];
    const warnings: string[] = [];
    const transforms: string[] = [];

    let loginCount = 0;
    let cardCount = 0;
    let secureNoteCount = 0;
    let identityCount = 0;
    let sshKeyCount = 0;
    let wifiCount = 0;
    let customItemCount = 0;
    let totpCount = 0;
    let starredCount = 0;
    let pinProtectedCount = 0;
    let customFieldCount = 0;
    let loginFieldCount = 0;
    let extraUrlCount = 0;
    let skippedOrg = 0;
    let unmatchedFiles = 0;
    const filePasskeys = new FilePasskeys(await loadPasskeyKeys());

    for (const item of data.items) {
      // Skip organization vault items - user exported an individual vault
      // but BW sometimes includes org items in the JSON anyway.
      if (item.organizationId) {
        skippedOrg++;
        continue;
      }

      const tags: string[] = [];
      // Bitwarden uses "/" for nested folders. Split into individual tags,
      // or keep the path to rebuild the folder when the file is our own.
      const folderPath = (item.folderId ? folderMap.get(item.folderId) ?? '' : '')
        .split('/').map((part) => part.trim()).filter(Boolean);
      if (!ownExport) {
        for (const part of folderPath) {
          const t = normalizeTag(part);
          if (t) tags.push(t);
        }
      }
      const { own, rest } = takeOwnFields(item.fields, item.type);
      // A set for the duplicate check: a crafted file can carry tens of
      // thousands of tags in one field, and a list scan per tag is quadratic.
      const seen = new Set(tags);
      for (const part of (own.tags ?? '').split(',')) {
        const t = normalizeTag(part);
        if (t && !seen.has(t)) {
          seen.add(t);
          tags.push(t);
        }
      }

      const starred = item.favorite === true;
      if (starred) starredCount++;

      const pinProtected = item.reprompt === 1;
      if (pinProtected) pinProtectedCount++;

      const createdAt = isoOrNow(item.creationDate);
      const updatedAt = isoOrNow(item.revisionDate ?? item.creationDate);

      const pushedAt = notes.length;
      switch (item.type) {
        case BW_TYPE_LOGIN: {
          const login = item.login ?? {};
          const uris = [...new Set((login.uris ?? []).map((u) => (typeof u?.uri === 'string' ? u.uri.trim() : '')).filter(Boolean))];
          const fields = loginFields(rest, own.dateFields);
          const passkeys = sitePasskeysOf(login.fido2Credentials, filePasskeys);
          const offered = Array.isArray(login.fido2Credentials) ? login.fido2Credentials.length : 0;
          const held = { username: login.username ?? '', password: login.password ?? '', totp: login.totp ?? '', notes: item.notes ?? '' };
          // A login that only carried passkeys, none of which came in. Its
          // attached files count as content: the row keeps them.
          if (isEmptyPasskeyShell(held, offered, passkeys.length, fields.length + (filesByItem.get(item)?.length ?? 0))) break;
          loginCount++;
          loginFieldCount += fields.length;
          extraUrlCount += Math.max(0, uris.length - 1);
          const trackers = withLoginExtras(undefined, { extraUrls: uris.slice(1), fields });

          if (login.totp) totpCount++;
          // A passkey for a site none of the login's websites names (beta
          // #131) still comes in, since the file says it belongs here; the
          // summary names that site so the person can check it.
          for (const site of otherSites(passkeys, uris)) {
            warnings.push(msg('passkeyOtherSite', { name: item.name || uris[0], site }));
          }

          notes.push({
            title: item.name ?? '',
            body: serializeLoginBody({ url: uris[0] ?? '', ...held, passkeys }),
            ...(Object.keys(trackers).length > 0 ? { trackers } : {}),
            tags,
            createdAt,
            updatedAt,
            starred,
            pinProtected,
            type: 'login',
          });
          break;
        }

        case BW_TYPE_CARD: {
          cardCount++;
          const card = item.card ?? {};
          const fields = loginFields(rest, own.dateFields);
          loginFieldCount += fields.length;
          const trackers = withCardExtras(undefined, { fields });

          notes.push({
            title: item.name ?? '',
            body: serializeCardBody({
              cardholderName: card.cardholderName ?? '',
              cardNumber: card.number ?? '',
              expMonth: card.expMonth ?? '',
              expYear: card.expYear ?? '',
              cvv: card.code ?? '',
              billingZip: own.billingZip ?? '',
              notes: item.notes ?? '',
            }),
            ...(Object.keys(trackers).length > 0 ? { trackers } : {}),
            tags,
            createdAt,
            updatedAt,
            starred,
            pinProtected,
            type: 'card',
          });
          break;
        }

        case BW_TYPE_SECURE_NOTE: {
          if (own.wifi === '1') {
            wifiCount++;
            const fields = loginFields(rest, own.dateFields);
            loginFieldCount += fields.length;
            const trackers = withWifiExtras(undefined, { fields });
            const hiddenVal = (own.wifiHidden ?? '').trim().toLowerCase();
            notes.push({
              title: item.name ?? '',
              body: serializeWifiBody({
                ssid: own.wifiSsid ?? '',
                password: own.wifiPassword ?? '',
                security: normalizeWifiSecurity(own.wifiSecurity),
                hidden: hiddenVal === 'yes' || hiddenVal === 'true' || hiddenVal === '1',
                notes: item.notes ?? '',
              }),
              ...(Object.keys(trackers).length > 0 ? { trackers } : {}),
              tags,
              createdAt,
              updatedAt,
              starred,
              pinProtected,
              type: 'wifi',
            });
            break;
          }
          if (own.custom === '1') {
            customItemCount++;
            const fields = loginFields(rest, own.dateFields, own.customSlots);
            loginFieldCount += fields.length;
            let trackers = withCustomExtras(undefined, { fields });
            if (own.customExpiry && isValidExpiryDay(own.customExpiry)) {
              trackers = withVaultExpiry(trackers, { day: own.customExpiry });
            }
            notes.push({
              title: item.name ?? '',
              body: serializeCustomBody({
                preset: own.customPreset ?? '',
                website: own.customWebsite ?? '',
                notes: item.notes ?? '',
              }),
              ...(Object.keys(trackers).length > 0 ? { trackers } : {}),
              tags,
              createdAt,
              updatedAt,
              starred,
              pinProtected,
              type: 'custom',
            });
            break;
          }
          secureNoteCount++;
          const body = appendCustomFields(item.notes ?? '', rest);
          customFieldCount += rest.length;

          notes.push({
            title: item.name ?? '',
            body,
            tags,
            createdAt,
            updatedAt,
            starred,
            pinProtected,
            type: 'note',
          });
          break;
        }

        case BW_TYPE_IDENTITY: {
          identityCount++;
          const id = item.identity ?? {};
          const fields = loginFields(rest, own.dateFields);
          loginFieldCount += fields.length;
          const trackers = withIdentityExtras(undefined, { fields });

          notes.push({
            title: item.name ?? '',
            body: serializeIdentityBody({
              title: id.title ?? '',
              firstName: id.firstName ?? '',
              middleName: id.middleName ?? '',
              lastName: id.lastName ?? '',
              username: id.username ?? '',
              company: id.company ?? '',
              birthDate: own.birthDate ?? '',
              suffix: own.suffix ?? '',
              jobTitle: own.jobTitle ?? '',
              ssn: id.ssn ?? '',
              passportNumber: id.passportNumber ?? '',
              licenseNumber: id.licenseNumber ?? '',
              email: id.email ?? '',
              phone: id.phone ?? '',
              address1: id.address1 ?? '',
              address2: id.address2 ?? '',
              address3: id.address3 ?? '',
              city: id.city ?? '',
              state: id.state ?? '',
              postalCode: id.postalCode ?? '',
              country: id.country ?? '',
              notes: item.notes ?? '',
            }),
            ...(Object.keys(trackers).length > 0 ? { trackers } : {}),
            tags,
            createdAt,
            updatedAt,
            starred,
            pinProtected,
            type: 'identity',
          });
          break;
        }

        case BW_TYPE_SSH_KEY: {
          sshKeyCount++;
          const ssh = item.sshKey ?? {};
          const fields = loginFields(rest, own.dateFields);
          loginFieldCount += fields.length;
          const trackers = withSshExtras(undefined, { fields });

          notes.push({
            title: item.name ?? '',
            body: serializeSshKeyBody({
              label: own.label ?? ssh.keyFingerprint ?? '',
              host: own.host ?? '',
              privateKey: ssh.privateKey ?? '',
              publicKey: ssh.publicKey ?? '',
              passphrase: own.passphrase ?? '',
              notes: item.notes ?? '',
            }),
            ...(Object.keys(trackers).length > 0 ? { trackers } : {}),
            tags,
            createdAt,
            updatedAt,
            starred,
            pinProtected,
            type: 'ssh-key',
          });
          break;
        }

        default:
          warnings.push(
            msg('unknownType', { name: item.name ?? '(unnamed)', type: item.type })
          );
      }
      if (item.id && notes.length > pushedAt) {
        notes[pushedAt]!.sourceKey = item.id;
      }
      if (ownExport && folderPath.length > 0 && notes.length > pushedAt) {
        notes[pushedAt]!.folderPath = folderPath;
      }
      const entries = filesByItem.get(item);
      if (entries && notes.length > pushedAt) {
        notes[pushedAt] = withFiles(notes[pushedAt]!, await attachFiles(entries, blobs, fileCounts));
      }
    }

    // A folder that fits no item, or several, keeps its files on a note of its own.
    for (const [folder, { entries, pinProtected }] of unmatched) {
      const keys = await attachFiles(entries, blobs, fileCounts);
      if (keys.length === 0) continue;
      unmatchedFiles += keys.length;
      const now = new Date().toISOString();
      if (pinProtected) pinProtectedCount++;
      notes.push(withFiles({ title: folder, body: '', tags: [], createdAt: now, updatedAt: now, type: 'note', ...(pinProtected ? { pinProtected } : {}) }, keys));
    }

    // Our own export's folders, rebuilt once across all paths so siblings
    // share their ancestors. The apply step reuses a folder the account
    // already has under the same path instead of making a second one.
    const rebuilt = ownExport
      ? buildFolderTree(notes.map((n) => (n.folderPath ?? []).join('/')).filter(Boolean))
      : null;
    if (rebuilt) {
      for (const n of notes) {
        const key = (n.folderPath ?? []).join('/');
        if (key) n.folderId = rebuilt.dirToFolderId.get(key) ?? null;
      }
    }

    // Build transform messages.
    if (loginCount > 0) {
      transforms.push(i18n.t('importLog:shared.importedLogins', { count: loginCount }));
    }
    if (cardCount > 0) {
      transforms.push(msg('importedCards', { count: cardCount }));
    }
    if (secureNoteCount > 0) {
      transforms.push(msg('importedSecureNotes', { count: secureNoteCount }));
    }
    if (sshKeyCount > 0) {
      transforms.push(msg('importedSshKeys', { count: sshKeyCount }));
    }
    if (identityCount > 0) {
      transforms.push(msg('importedIdentities', { count: identityCount }));
    }
    if (wifiCount > 0) {
      transforms.push(msg('importedWifis', { count: wifiCount }));
    }
    if (customItemCount > 0) {
      transforms.push(msg('importedCustomItems', { count: customItemCount }));
    }
    if (loginFieldCount > 0) {
      transforms.push(msg('keptLoginFields', { count: loginFieldCount }));
    }
    if (extraUrlCount > 0) {
      transforms.push(msg('keptExtraUrls', { count: extraUrlCount }));
    }
    if (customFieldCount > 0) {
      transforms.push(msg('preservedCustomFields', { count: customFieldCount }));
    }
    if (starredCount > 0) {
      transforms.push(msg('keptStarred', { count: starredCount }));
    }
    if (pinProtectedCount > 0) {
      transforms.push(msg('markedPinProtected', { count: pinProtectedCount }));
    }
    if (totpCount > 0) {
      transforms.push(i18n.t('importLog:shared.keptTotp', { count: totpCount }));
    }
    if (filePasskeys.kept > 0) {
      transforms.push(msg('keptPasskeys', { count: filePasskeys.kept }));
    }
    if (blobs.size > 0) {
      transforms.push(i18n.t('importLog:shared.foundAttachments', { count: blobs.size }));
    }

    // Warnings.
    if (skippedOrg > 0) {
      warnings.push(msg('skippedOrg', { count: skippedOrg }));
    }
    const { skipped, duplicates, overLimit } = filePasskeys;
    // Nothing but logins whose passkeys could not come in: no import to offer.
    if (notes.length === 0 && skipped + duplicates + overLimit > 0) {
      throw new Error(i18n.t('importLog:shared.lostPasskeys', { count: skipped + duplicates + overLimit }));
    }
    if (skipped > 0) {
      warnings.push(msg('skippedPasskeys', { count: skipped }));
    }
    // A second copy in the file is no passkey the Vault cannot hold: its first came in.
    if (duplicates > 0) {
      warnings.push(i18n.t('importLog:cxf.skippedDuplicatePasskeys', { count: duplicates }));
    }
    if (overLimit > 0) {
      warnings.push(i18n.t('importLog:shared.passkeysOverLimit', { count: overLimit }));
    }
    if (skippedOrgFiles > 0) warnings.push(msg('skippedOrgFiles', { count: skippedOrgFiles }));
    if (unmatchedFiles > 0) {
      warnings.push(msg('unmatchedAttachments', { count: unmatchedFiles }));
    }
    if (fileCounts.tooLarge > 0) {
      warnings.push(mediaTooLargeWarning(fileCounts.tooLarge));
    }

    return {
      notes,
      warnings,
      transforms,
      source: 'bitwarden',
      ...(rebuilt ? { folders: rebuilt.folders } : {}),
      ...(blobs.size > 0 ? { blobs } : {}),
    } satisfies ParsedImport;
  },
};

/** The importer with the bare-link pass after its parse (bareLinks.ts). */
export const bitwardenImporter: Importer = { ...bitwardenImporterBase, parse: withBareLinks(bitwardenImporterBase.parse) };

/**
 * The export's JSON text, and for a zip the files under `attachments/` by
 * folder name. A zip is known by its first two bytes, whatever the file name.
 */
async function readExport(file: File): Promise<{ text: string; folders: Map<string, JSZip.JSZipObject[]> }> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const folders = new Map<string, JSZip.JSZipObject[]>();
  if (head[0] !== 0x50 || head[1] !== 0x4b) return { text: await file.text(), folders };
  let zip: JSZip;
  try {
    zip = await openZip(file);
  } catch {
    throw new Error(msg('notZipExport'));
  }
  const data = Object.values(zip.files).find((e) => !e.dir && e.name === 'data.json');
  if (!data) throw new Error(msg('notZipExport'));
  for (const entry of Object.values(zip.files)) {
    const m = /^attachments\/([^/]+)\/([^/]+)$/.exec(entry.name);
    if (!m || entry.dir) continue;
    const list = folders.get(m[1]!) ?? [];
    list.push(entry);
    folders.set(m[1]!, list);
  }
  return { text: await zipEntryText(data), folders };
}

/** An item's name as Bitwarden writes it for its attachments folder. */
const folderNameOf = (name: string): string => name.replace(/[/\\><:"|?*]/g, '_').replace(/__+/g, '_');

/**
 * Each attachments folder to the one item it names, by id or by name; a
 * name that more than one item gives cannot be placed and stays unmatched.
 */
function matchAttachmentFolders(
  folders: Map<string, JSZip.JSZipObject[]>,
  items: BwItem[],
) {
  const byItem = new Map<BwItem, JSZip.JSZipObject[]>();
  const unmatched = new Map<string, { entries: JSZip.JSZipObject[]; pinProtected: boolean }>();
  let skippedOrgFiles = 0;
  if (folders.size === 0) return { byItem, unmatched, skippedOrgFiles };

  // Names can collide after Bitwarden substitutes punctuation. Summarize a
  // group once, even when the ZIP also contains hundreds of numbered folders.
  type Matches = { first: BwItem; count: number; protected: boolean; organization: boolean };
  const names = new Map<string, Matches>();
  const ids = new Map<string, Matches>();
  function record(index: Map<string, Matches>, key: string, item: BwItem) {
    if (!key) return;
    const group = index.get(key) ?? { first: item, count: 0, protected: false, organization: false };
    group.count++;
    group.protected ||= item.reprompt === 1;
    group.organization ||= !!item.organizationId;
    index.set(key, group);
  }
  for (const item of items) {
    if (item.id) record(ids, item.id, item);
    if (typeof item.name === 'string') record(names, folderNameOf(item.name), item);
  }
  for (const [folder, entries] of folders) {
    const exact = ids.get(folder);
    const named = exact ?? names.get(folder);
    const suffix = exact ? null : /_([1-9]\d*)$/.exec(folder);
    const base = suffix ? names.get(folder.slice(0, suffix.index)) : undefined;
    const numbered = suffix && base && base.count > Number(suffix[1]) ? base : undefined;
    if (named?.organization || numbered?.organization) {
      skippedOrgFiles += entries.length;
      continue;
    }
    if (named?.count !== 1 || numbered) {
      unmatched.set(folder, { entries, pinProtected: !!(named?.protected || numbered?.protected) });
      continue;
    }
    const list = byItem.get(named.first);
    if (list) for (const entry of entries) list.push(entry);
    else byItem.set(named.first, entries.slice());
  }
  return { byItem, unmatched, skippedOrgFiles };
}

/** Each file as a blob under a key only this import uses; returns the keys of the ones that came along. */
async function attachFiles(entries: JSZip.JSZipObject[], blobs: Map<string, ImportBlob>, counts: { tooLarge: number }): Promise<string[]> {
  const keys: string[] = [];
  for (const entry of entries) {
    const data = await zipEntryMedia(entry);
    if (data === null) { counts.tooLarge++; continue; }
    const name = entry.name.slice(entry.name.lastIndexOf('/') + 1) || 'Attachment';
    const key = `bitwardenfile:${blobs.size}`;
    blobs.set(key, { data, name, mime: mimeFromExt(name), file: true });
    keys.push(key);
  }
  return keys;
}

/**
 * The note with these blob keys: in a login's, card's or SSH key's `files`
 * list, or as file links at the end of a note's body. `importBlobs` swaps
 * each key for the stored file.
 */
function withFiles(note: ImportedNote, keys: string[]): ImportedNote {
  if (keys.length === 0) return note;
  const links = keys.map((key) => `[file](${key})`);
  if (note.type === 'note') return { ...note, body: [note.body, ...links].filter(Boolean).join('\n\n') };
  return { ...note, body: JSON.stringify({ ...JSON.parse(note.body), files: links }) };
}

/**
 * Split an item's custom fields into the ones our vault export writes for
 * what Bitwarden has no slot for, and the rest. A named field is taken only on
 * an item type that has its place, and only once; anything else stays with
 * the rest, which goes into the notes.
 */
function takeOwnFields(
  fields: BwField[] | null | undefined,
  type: number
): { own: Partial<Record<keyof typeof BW_OWN_FIELDS, string>>; rest: BwField[] } {
  const isWifiNote = type === BW_TYPE_SECURE_NOTE && (fields ?? []).some(
    (f) => f.name === BW_OWN_FIELDS.wifi && f.value === '1' && (f.type ?? 0) === 0,
  );
  const isCustomNote = !isWifiNote && type === BW_TYPE_SECURE_NOTE && (fields ?? []).some(
    (f) => f.name === BW_OWN_FIELDS.custom && f.value === '1' && (f.type ?? 0) === 0,
  );
  const keys: (keyof typeof BW_OWN_FIELDS)[] =
    type === BW_TYPE_SSH_KEY ? ['tags', 'dateFields', 'label', 'host', 'passphrase']
      : type === BW_TYPE_CARD ? ['tags', 'dateFields', 'billingZip']
        : type === BW_TYPE_IDENTITY ? ['tags', 'dateFields', 'birthDate', 'suffix', 'jobTitle']
          : isWifiNote ? ['tags', 'dateFields', 'wifi', 'wifiSsid', 'wifiPassword', 'wifiSecurity', 'wifiHidden']
            : isCustomNote ? ['tags', 'dateFields', 'custom', 'customPreset', 'customWebsite', 'customExpiry', 'customSlots']
              : type === BW_TYPE_LOGIN ? ['tags', 'dateFields']
                : ['tags'];
  const own: Partial<Record<keyof typeof BW_OWN_FIELDS, string>> = {};
  const rest: BwField[] = [];
  for (const f of fields ?? []) {
    // A hidden value can only fill a masked slot (importManagerFields.test.ts).
    const key =
      typeof f.value === 'string'
        ? keys.find((k) => f.name === BW_OWN_FIELDS[k] && own[k] === undefined
          && ((f.type ?? 0) === 0 || k === 'passphrase' || k === 'wifiPassword'))
        : undefined;
    if (key) own[key] = f.value as string;
    else rest.push(f);
  }
  return { own, rest };
}

/**
 * A login's Bitwarden custom fields as its own custom fields. Text stays
 * text, a boolean becomes its text value, and a linked field (type 3, a
 * pointer with no value of its own) is skipped. Hidden and any type this
 * build does not know import hidden: the safe side for a value we cannot
 * classify.
 */
function loginFields(fields: BwField[], dateFieldsRaw?: string, customSlotsRaw?: string): LoginField[] {
  const dateIdx = new Set<number>();
  if (dateFieldsRaw) {
    try {
      const parsed: unknown = JSON.parse(dateFieldsRaw);
      if (Array.isArray(parsed)) {
        for (const n of parsed) if (typeof n === 'number' && Number.isInteger(n)) dateIdx.add(n);
      }
    } catch {
      // ignore malformed date field metadata
    }
  }
  const slots = new Map<number, string>();
  if (customSlotsRaw) {
    try {
      const parsed: unknown = JSON.parse(customSlotsRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          const idx = Number(k);
          if (Number.isInteger(idx) && typeof v === 'string' && v.length > 0 && v.length <= 64) {
            slots.set(idx, v);
          }
        }
      }
    } catch {
      // ignore malformed slot metadata
    }
  }
  const out: LoginField[] = [];
  let idx = 0;
  for (const f of fields) {
    if (f.type === 3) continue;
    const value = f.value == null ? '' : String(f.value);
    const isText = f.type === 0 || f.type === 2 || f.type === undefined;
    const type = !isText ? 'hidden' : dateIdx.has(idx) ? 'date' : 'text';
    out.push(newLoginField(type, f.name ?? '', value, slots.get(idx)));
    idx++;
  }
  return out;
}

/**
 * Append Bitwarden custom fields to a notes string. Custom fields are
 * stored as name/value pairs and have no PN equivalent, so we render
 * them as "Name: Value" lines at the end of the notes.
 */
function appendCustomFields(
  notes: string,
  fields: BwField[] | null | undefined
): string {
  if (!fields || fields.length === 0) return notes;
  const lines: string[] = [];
  for (const f of fields) {
    // Skip linked fields (type 3) - they're Bitwarden autofill metadata
    // with no actual value, just a pointer to another field on the item.
    if (f.type === 3) continue;
    const name = f.name ?? '';
    const value = f.value ?? '';
    lines.push(`${name}: ${value}`);
  }
  if (!lines.length) return notes;
  const suffix = lines.join('\n');
  if (!notes.trim()) return suffix;
  return notes + '\n\n' + suffix;
}

function isoOrNow(s: string | undefined | null): string {
  if (!s) return new Date().toISOString();
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  return d.toISOString();
}
