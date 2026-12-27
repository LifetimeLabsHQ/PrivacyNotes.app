// AliasVault's AvuxExportService and AliasVaultCsvExportService write the same
// system fields under different names. Only AVUX carries the item type and
// field definitions. Never promote an unknown field to a login credential.
import { base64urlToBytesStrict, bytesToBase64url, parseTotpScan, type SitePasskey } from '@notes/shared';
import { uuidToBytes } from '@notes/shared/chunked-blob';
import type JSZip from 'jszip';
import i18n from '../i18n';
import { isRecord } from '../isRecord';
import { withBareLinks } from './bareLinks';
import { mimeFromExt } from './blobImport';
import { FileKeys } from './fileRefs';
import { buildFolderTreeFromSegments, IMPORT_FOLDER_LIMIT, parseFolderPath } from './folderImport';
import { isUnsafeUrl, normalizeTagList, num, str, stripBom } from './importHelpers';
import { ManagerItems, type Field, type ItemCommon } from './managerItems';
import { asBase64url, FilePasskeys, isEmptyPasskeyShell, loadPasskeyKeys, otherSites } from './passkeyImport';
import { isoFromStamp, readCsvTable } from './passwordCsv';
import { buildVaultFolderResolver, isSafeExportFileName, protonUser, withAttachedFiles } from './protonPassFields';
import { plainTextToMarkdown } from './standardNotes';
import { tokenUri } from './twoFas';
import type { ImportedNote, ImportBlob, Importer, ParsedImport } from './types';
import { ImportBudget, ImportTooLargeError, mediaTooLargeWarning, zipEntryMedia, zipEntryText } from './zipEntry';
import { openZip, zipCentralEntryNames } from './zipOpen';

const msg = (key: string) => i18n.t(`importLog:aliasVault.${key}`);
const MAX_TEXT = 16 * 1024 * 1024;
const MAX_ITEMS = 10_000;
type Row = Record<string, unknown>;

function records(raw: unknown): Row[] {
  if (raw == null) return [];
  if (!Array.isArray(raw) || !raw.every(isRecord)) throw new Error(msg('invalid'));
  return raw;
}

// The CSV writer formats UTC as MM/dd/yyyy HH:mm:ss even on non-US clients.
function timestamp(raw: unknown): string | null {
  const iso = str(raw).replace(/^(\d\d)\/(\d\d)\/(\d{4}) (\d\d:\d\d:\d\d)$/, '$3-$1-$2T$4Z');
  const stamp = isoFromStamp(iso);
  return stamp && stamp.startsWith(iso.slice(0, 10)) ? stamp : null;
}

function warn(items: ManagerItems, key: string) {
  const message = msg(key);
  if (!items.warnings.includes(message)) items.warnings.push(message);
}

function safePath(parts: string[]): string[] {
  return parts.filter(part => part !== '.' && part !== '..' && !part.includes('\0'));
}

function finish(items: ManagerItems, blobs?: Map<string, ImportBlob>): ParsedImport {
  const paths = new Map<string, string[]>();
  const pending = new Map<ImportedNote, string>();
  for (const note of items.notes) {
    if (!note.folderPath?.length) continue;
    const key = JSON.stringify(note.folderPath);
    paths.set(key, note.folderPath);
    pending.set(note, key);
  }
  const { folders, keyToFolderId } = buildFolderTreeFromSegments(Array.from(paths, ([key, segments]) => ({ key, segments })));
  let partial = 0;
  const depths = new Map<string, number>();
  for (const folder of folders) depths.set(folder.id, 1 + (depths.get(folder.parentId ?? '') ?? 0));
  for (const [note, key] of pending) {
    note.folderId = keyToFolderId.get(key) ?? null;
    if (note.folderPath?.length !== depths.get(note.folderId ?? '')) partial++;
  }
  if (partial) items.warnings.push(i18n.t('importLog:privacynotes.folderOverflow', { count: partial, limit: IMPORT_FOLDER_LIMIT }));
  return items.result('aliasvault', msg('empty'), false, { folders, blobs, previewFileCount: blobs?.size, formatLabel: blobs ? 'AVUX' : 'CSV' });
}

function addLogin(items: ManagerItems, common: ItemCommon, fields: Field[], login: {
  urls: string[]; username: string; email: string; password: string; totp: string; passkeys?: SitePasskey[]; hidden?: boolean;
}) {
  const { urls, username, email, password, totp, passkeys = [], hidden } = login;
  const user = protonUser(username, email);
  fields.push(...user.extra);
  const websites: string[] = [];
  for (const url of urls) {
    if (!url) continue;
    if (hidden || isUnsafeUrl(url)) {
      fields.push({ label: 'URL', value: url, hidden: true });
      warn(items, hidden ? 'hidden' : 'review');
    } else websites.push(url);
  }
  if (otherSites(passkeys, websites).length) warn(items, 'otherSites');
  return items.login({ ...common, username: user.username, password, totp, url: websites[0] ?? '', extraUrls: websites.slice(1), fields, passkeys });
}

function addNote(items: ManagerItems, common: ItemCommon, fields: Field[]) {
  if (fields.length) {
    warn(items, 'review');
    return items.custom({ ...common, fields });
  }
  return items.note({ ...common, notes: plainTextToMarkdown(common.notes ?? '').markdown });
}

function addAliasFields(fields: Field[], first: string, last: string, gender: string, birth: string) {
  if (first) fields.push({ label: i18n.t('shell:contacts.firstName'), value: first, hidden: false });
  if (last) fields.push({ label: i18n.t('shell:contacts.lastName'), value: last, hidden: false });
  if (gender) fields.push({ label: i18n.t('common:personaForm.gender'), value: gender, hidden: false });
  if (birth) fields.push({ label: i18n.t('common:identityForm.birthDate'), value: birth, hidden: false });
}

async function readCsv(file: File): Promise<ParsedImport> {
  if (file.size > MAX_TEXT) throw new Error(msg('tooLarge'));
  const { header, rows, col } = await readCsvTable(file, (_, n) => {
    if (n > MAX_ITEMS + 1) throw new Error(msg('tooLarge'));
  });
  if (col('servicename') < 0 || col('currentpassword') < 0 || (col('username') < 0 && col('serviceurl') < 0)
    || new Set(header).size !== header.length) throw new Error(msg('invalid'));
  const items = new ManagerItems();
  warn(items, 'csv');
  let skipped = 0;
  for (const row of rows) {
    if (row.length !== header.length) throw new Error(msg('invalid'));
    const get = (name: string) => row[col(name)] ?? '';
    const common = {
      title: get('servicename'), notes: get('notes'), created: timestamp(get('createdat')), changed: timestamp(get('updatedat')),
      folderPath: safePath(parseFolderPath(get('folderpath'))),
    };
    const fields: Field[] = [];
    addAliasFields(fields, get('aliasfirstname'), get('aliaslastname'), get('aliasgender'), timestamp(get('aliasbirthdate'))?.slice(0, 10) ?? get('aliasbirthdate'));
    if (get('aliasnickname')) fields.push({ label: i18n.t('shell:contacts.nickname'), value: get('aliasnickname'), hidden: false });
    const pin = get('cardpin');
    if (pin) fields.push({ label: 'PIN', value: pin, hidden: true });
    const card = { holder: get('cardholdername'), number: get('cardnumber'), expMonth: get('cardexpirymonth'), expYear: get('cardexpiryyear'), cvv: get('cardcvv') };
    const code = get('twofactorsecret');
    if (get('username') || get('aliasemail') || get('currentpassword') || get('serviceurl') || code) {
      // Older CSV has no item type. Keep mixed rows together without exposing card data.
      for (const [i, label] of header.entries()) {
        if (label.startsWith('card') && label !== 'cardpin' && row[i]) {
          fields.push({ label, value: row[i]!, hidden: true });
          warn(items, 'review');
        }
      }
      const otp = parseTotpScan(code, { allowBareSecret: true });
      if (code && !otp.ok) {
        fields.push({ label: '2FA', value: code, hidden: true });
        warn(items, 'codes');
      }
      const urls = get('serviceurl').split(/,\s*(?=https?:\/\/)/i).map(s => s.trim());
      addLogin(items, common, fields, {
        urls, username: get('username'), email: get('aliasemail'), password: get('currentpassword'), totp: otp.ok ? otp.value.uri : '',
      });
    } else if (pin || Object.values(card).some(Boolean)) {
      items.card({ ...common, ...card, fields });
    } else if (common.notes || fields.length) addNote(items, common, fields);
    else skipped++;
  }
  if (skipped) items.warnings.push(i18n.t('importLog:protonPass.skippedUnrecoverable', { count: skipped }));
  return finish(items);
}

function readPasskey(p: Row, file: FilePasskeys, username: string, created: unknown) {
  return file.add(() => {
    try {
      const key: unknown = JSON.parse(str(p.privateKey));
      if (!isRecord(key) || key.kty !== 'EC' || key.crv !== 'P-256') return null;
      const d = base64urlToBytesStrict(key.d, 43);
      const x = base64urlToBytesStrict(key.x, 43);
      const y = base64urlToBytesStrict(key.y, 43);
      if (!d || !x || !y) return null;
      const credentialId = p.credentialId == null ? bytesToBase64url(uuidToBytes(str(p.id).toLowerCase())) : asBase64url(p.credentialId);
      return { credentialId, rpId: p.rpId, userHandle: p.userHandle, userName: username, displayName: p.displayName,
        key: { d, x, y }, prfSecret: p.prfKey, created, counters: [p.counter, p.signCount] };
    } catch {
      return null;
    }
  });
}

function readItem(items: ManagerItems, item: Row, common: ItemCommon, definitions: Map<string, Row>, refs: ImportBudget, keys?: FilePasskeys): ImportedNote | null {
  const values = new Map<string, string[]>();
  const fields: Field[] = [];
  let section = '';
  if (!Array.isArray(item.fieldValues)) throw new Error(msg('invalid'));
  for (const f of records(item.fieldValues).sort((a, b) => (num(a.weight) ?? 0) - (num(b.weight) ?? 0))) {
    const def = definitions.get(str(f.fieldDefinitionId));
    if (def?.fieldType === 'Section') {
      section = str(def.label);
      continue;
    }
    if (f.value == null || f.value === '') continue;
    if (typeof f.value !== 'string') throw new Error(msg('invalid'));
    const key = str(f.fieldKey);
    if (key && !f.fieldDefinitionId) {
      const list = values.get(key) ?? [];
      list.push(f.value);
      values.set(key, list);
    } else {
      refs.spend(section.length + str(def?.label).length + str(def?.fieldType).length);
      const label = str(def?.label) || key || 'AliasVault';
      const type = str(def?.fieldType).toLowerCase();
      const hidden = def?.isHidden !== false || !['text', 'textarea', 'url', 'email', 'phone', 'date', 'checkbox'].includes(type);
      fields.push({ label: section ? `${section} - ${label}` : label, value: f.value, hidden, ...(!hidden && type === 'date' ? { type: 'date' as const } : {}) });
      if (!def) warn(items, 'review');
    }
  }
  const take = (key: string) => values.get(key)?.shift() ?? '';
  const extras = () => {
    for (const [label, rest] of values) for (const value of rest) {
      fields.push({ label, value, hidden: true });
      warn(items, 'review');
    }
    return fields;
  };
  const type = str(item.itemType).toLowerCase();
  const isLogin = type === 'login' || type === 'alias';
  common.notes = take('notes.content');
  if (records(item.fieldHistories).length) warn(items, 'history');
  let totp = '';
  for (const code of records(item.totpCodes)) {
    const secret = str(code.secretKey);
    const uri = tokenUri(secret, { ...code, tokenType: 'TOTP', account: code.name });
    if (isLogin && !totp && uri) totp = uri;
    else {
      if (secret) fields.push({ label: str(code.name) || '2FA', value: uri ?? secret, hidden: true });
      warn(items, 'codes');
    }
  }
  const offered = records(item.passkeys);
  if (isLogin) {
    const username = take('login.username');
    const email = take('login.email');
    const password = take('login.password');
    const urls = values.get('login.url') ?? [];
    values.delete('login.url');
    addAliasFields(fields, take('alias.first_name'), take('alias.last_name'), take('alias.gender'), take('alias.birthdate'));
    const passkeys = keys ? offered.map(p => readPasskey(p, keys, username || email, item.createdAt)).filter((p): p is SitePasskey => !!p) : [];
    extras();
    if (isEmptyPasskeyShell({ username: username || email, password, totp, notes: common.notes }, offered.length, passkeys.length, fields.length + records(item.attachments).length)) return null;
    return addLogin(items, common, fields, { urls, username, email, password, totp, passkeys, hidden: item.isHiddenFromAutofill === true });
  }
  items.lostPasskeys(offered.length);
  if (type === 'creditcard' || type === 'card') {
    const pin = take('card.pin');
    if (pin) fields.push({ label: 'PIN', value: pin, hidden: true });
    return items.card({ ...common, holder: take('card.cardholder_name'), number: take('card.number'),
      expMonth: take('card.expiry_month'), expYear: take('card.expiry_year'), cvv: take('card.cvv'), fields: extras() });
  }
  if (type === 'identity') {
    addAliasFields(fields, '', '', take('identity.gender'), '');
    return items.identity({ ...common, identity: {
      firstName: take('identity.first_name'), middleName: take('identity.middle_name'), lastName: take('identity.last_name'),
      birthDate: take('identity.birthdate'), company: take('identity.company'), email: take('identity.email'), phone: take('identity.phone'),
      address1: take('identity.address_line1'), address2: take('identity.address_line2'), postalCode: take('identity.postal_code'),
      city: take('identity.city'), state: take('identity.state'), country: take('identity.country'),
    }, extra: extras() });
  }
  if (type === 'wifi') {
    return items.wifi({ ...common, ssid: take('wifi.ssid'), password: take('wifi.password'), hidden: take('wifi.hidden') === 'true', fields: extras() });
  }
  return addNote(items, common, extras());
}

function byId(raw: unknown) {
  const index = new Map<string, Row>();
  for (const entry of records(raw)) {
    const id = str(entry.id);
    if (!id || index.has(id)) throw new Error(msg('invalid'));
    index.set(id, entry);
  }
  return index;
}

async function readAvux(file: File): Promise<ParsedImport> {
  let zip: JSZip;
  let data: unknown;
  try {
    const names = await zipCentralEntryNames(file);
    if (names.length !== new Set(names).size || !names.includes('manifest.json')
      || names.some(name => /(^|\/)\.{1,2}(\/|$)|\\|^\//.test(name))) throw new Error();
    zip = await openZip(file);
    const entry = zip.file('manifest.json');
    if (!entry) throw new Error();
    data = JSON.parse(stripBom(await zipEntryText(entry, MAX_TEXT, 'checksum')));
  } catch (e) {
    if (e instanceof ImportTooLargeError) throw e;
    throw new Error(msg('invalid'));
  }
  if (!isRecord(data) || data.version !== '1.0.0' || !Array.isArray(data.items) || !Array.isArray(data.folders)
    || !Array.isArray(data.fieldDefinitions)) throw new Error(msg('invalid'));
  if (data.items.length > MAX_ITEMS) throw new Error(msg('tooLarge'));
  const items = new ManagerItems();
  const entries = byId(data.items);
  const definitions = byId(data.fieldDefinitions);
  const tags = byId(data.tags);
  // One long folder, tag or custom label can be referenced thousands of times.
  const refs = new ImportBudget(MAX_TEXT);
  const itemTags = new Map<string, string[]>();
  for (const link of records(data.itemTags)) {
    const tag = str(tags.get(str(link.tagId))?.name);
    refs.spend(tag.length);
    const id = str(link.itemId);
    const list = itemTags.get(id) ?? [];
    if (tag) list.push(tag);
    itemTags.set(id, list);
  }
  const stats = { folderFallbacks: 0 };
  const resolve = buildVaultFolderResolver(data.folders, stats, 'id');
  const blobs = new Map<string, ImportBlob>();
  const fileKeys = new FileKeys('avfile');
  let missing = 0;
  let oversize = 0;
  let wifi = 0;
  let keys: FilePasskeys | undefined;
  for (const [id, item] of entries) {
    if (records(item.passkeys).length) keys ??= new FilePasskeys(await loadPasskeyKeys());
    const folderPath = resolve(str(item.folderId));
    for (const name of folderPath) refs.spend(name.length);
    const note = readItem(items, item, {
      title: str(item.name), created: timestamp(item.createdAt), changed: timestamp(item.updatedAt),
      archived: !!timestamp(item.archivedAt), tags: normalizeTagList(itemTags.get(id) ?? []),
      folderPath: safePath(folderPath),
    }, definitions, refs, keys);
    if (!note) continue;
    if (note.type === 'wifi') wifi++;
    const links: string[] = [];
    for (const attachment of records(item.attachments)) {
      const name = str(attachment.filename);
      const path = str(attachment.relativePath);
      const attachmentId = str(attachment.id);
      // Only the writer's own item/attachment pair can claim this file.
      const entry = isSafeExportFileName(name) && isSafeExportFileName(id) && isSafeExportFileName(attachmentId)
        && path === `attachments/${id}_${attachmentId}_${name}` && zip.file(path);
      const key = fileKeys.keyOf(path);
      if (!entry || blobs.has(key)) {
        missing++;
        continue;
      }
      const bytes = await zipEntryMedia(entry);
      if (!bytes) {
        oversize++;
        continue;
      }
      blobs.set(key, { data: bytes, name, mime: mimeFromExt(name), file: true });
      links.push(key);
    }
    withAttachedFiles(note, links);
  }
  if (keys) items.lostPasskeys(keys.skipped);
  if (keys?.duplicates) items.warnings.push(i18n.t('importLog:cxf.skippedDuplicatePasskeys', { count: keys.duplicates }));
  if (keys?.overLimit) items.warnings.push(i18n.t('importLog:shared.passkeysOverLimit', { count: keys.overLimit }));
  if (missing) items.warnings.push(i18n.t('importLog:protonPass.unresolvedFiles', { count: missing }));
  if (oversize) items.warnings.push(mediaTooLargeWarning(oversize));
  if (wifi) items.warnings.push(i18n.t('importLog:protonPass.wifiSecurityFallback', { count: wifi }));
  if (stats.folderFallbacks) items.warnings.push(i18n.t('importLog:protonPass.folderFallbacks', { count: stats.folderFallbacks }));
  if (blobs.size) items.transforms.push(i18n.t('importLog:shared.attachments', { count: blobs.size }));
  return finish(items, blobs);
}

async function parseAliasVault(file: File, onProgress?: (message: string) => void): Promise<ParsedImport> {
  onProgress?.(i18n.t('importExport:status.readingFile'));
  if (/\.avux$/i.test(file.name)) return readAvux(file);
  if (/\.csv$/i.test(file.name)) return readCsv(file);
  throw new Error(msg('invalid'));
}

export const aliasVaultImporter: Importer = {
  id: 'aliasvault',
  label: 'AliasVault',
  description: 'In AliasVault, open Import / Export and choose Export unencrypted vault (.avux) or Export to CSV.',
  accept: '.avux,.csv,text/csv',
  enabled: true,
  sourceTag: 'aliasvault',
  parse: withBareLinks(parseAliasVault),
};
