/**
 * Proton Pass ZIP and CSV importer (Custom items, fields, sections, folders, files, URL rules).
 */
import type JSZip from 'jszip';
import { cleanFileName } from '../fileNames';
import i18n from '../i18n';
import { mimeFromExt } from './blobImport';
import { FileKeys } from './fileRefs';
import { buildFolderTreeFromSegments } from './folderImport';
import { ManagerItems, tagsOf, type Field, type ItemCommon } from './managerItems';
import { FilePasskeys, isEmptyPasskeyShell, loadPasskeyKeys, otherSites } from './passkeyImport';
import { isoFromStamp, readCsvTable } from './passwordCsv';
import {
  buildVaultFolderResolver,
  emptyStats,
  isPlainObject,
  isRecognizedWifiSecurity,
  isSafeExportFileName,
  msg,
  ownStr,
  ownVal,
  protonCard,
  protonIdentity,
  protonIdentityExtras,
  protonUser,
  readProtonFields,
  readProtonSections,
  resolveLoginUrls,
  sshLegacyScalars,
  unknownContentScalars,
  withAttachedFiles,
  type PlainObject,
  type ProtonStats,
} from './protonPassFields';
import { protonPasskeysOf } from './protonPasskey';
import type { ImportBlob, ImportedNote, ParsedImport } from './types';
import { ImportTooLargeError, mediaTooLargeWarning, zipEntryMedia, zipEntryText } from './zipEntry';
import { openZip, zipCentralEntryNames } from './zipOpen';

const reading = () => i18n.t('importExport:status.readingFile');

const PGP_ARMOR_PREFIX = '-----BEGIN PGP MESSAGE-----';

/** Main entry point: detect PGP, CSV, or ZIP and parse safely. */
export async function parseProtonPass(
  file: File,
  onProgress?: (status: string) => void,
): Promise<ParsedImport> {
  onProgress?.(reading());
  if (/\.pgp$/i.test(file.name)) throw new Error(msg('encrypted'));

  const headBytes = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(headBytes).trimStart();
  if (headText.startsWith(PGP_ARMOR_PREFIX)) throw new Error(msg('encrypted'));

  const isZipBytes = headBytes.length >= 2 && headBytes[0] === 0x50 && headBytes[1] === 0x4b;
  if (!isZipBytes && (/\.csv$/i.test(file.name) || file.type === 'text/csv')) {
    return parseProtonCsv(file);
  }
  return parseProtonZip(file);
}

async function parseProtonZip(file: File): Promise<ParsedImport> {
  const fail = msg('notProton');
  let zip: JSZip;
  let rawNames: string[];
  try {
    rawNames = await zipCentralEntryNames(file);
    zip = await openZip(file);
  } catch (err) {
    if (err instanceof ImportTooLargeError) throw err;
    throw new Error(fail);
  }

  // Detect duplicate raw archive member names BEFORE JSZip collapses them.
  const nameCounts = new Map<string, number>();
  for (const name of rawNames) {
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }
  const duplicateRawNames = new Set<string>();
  for (const [name, count] of nameCounts) {
    if (count > 1) duplicateRawNames.add(name);
  }

  // Locate manifests at root or single wrapper directory, ignoring __MACOSX/.
  const isManifestCandidate = (name: string, target: 'data.json' | 'data.pgp'): boolean => {
    if (name.startsWith('__MACOSX/')) return false;
    if (name === target) return true;
    const parts = name.split('/');
    return parts.length === 2 && parts[0] !== '' && parts[0] !== '.' && parts[0] !== '..' && parts[1] === target;
  };
  const jsonManifests = rawNames.filter((n) => isManifestCandidate(n, 'data.json'));
  const pgpManifests = rawNames.filter((n) => isManifestCandidate(n, 'data.pgp'));

  // Refuse encrypted ZIPs before any file staging.
  if (pgpManifests.length > 0 && jsonManifests.length === 0) {
    if (pgpManifests.length > 1) throw new Error(msg('competingManifests'));
    throw new Error(msg('encrypted'));
  }
  // Refuse competing manifests (mixed JSON + PGP, or duplicate/multiple data.json).
  if (jsonManifests.length > 1 || (jsonManifests.length > 0 && pgpManifests.length > 0)) {
    throw new Error(msg('competingManifests'));
  }
  const manifestPath = jsonManifests[0];
  if (!manifestPath) throw new Error(fail);

  const manifestEntry = zip.file(manifestPath);
  if (!manifestEntry || manifestEntry.dir) throw new Error(fail);

  let rawManifestText: string;
  try {
    rawManifestText = await zipEntryText(manifestEntry);
  } catch (err) {
    if (err instanceof ImportTooLargeError) throw err;
    throw new Error(fail);
  }

  let envelope: unknown;
  try {
    envelope = JSON.parse(rawManifestText);
  } catch {
    throw new Error(fail);
  }
  if (!isPlainObject(envelope)) throw new Error(fail);
  const rawVaults = ownVal(envelope, 'vaults');
  if (!isPlainObject(rawVaults)) throw new Error(fail);

  const rootPrefix = manifestPath.includes('/') ? manifestPath.slice(0, manifestPath.indexOf('/') + 1) : '';
  const filesDirPrefix = `${rootPrefix}files/`;

  // Index direct child files under `<rootPrefix>files/` and detect NFC normalization collisions.
  const nfcBuckets = new Map<string, string[]>();
  const directFileEntries = new Map<string, JSZip.JSZipObject>();
  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir || !path.startsWith(filesDirPrefix)) continue;
    const rel = path.slice(filesDirPrefix.length);
    if (!rel || rel.includes('/')) continue;
    directFileEntries.set(path, entry);
    const nfc = rel.normalize('NFC');
    const bucket = nfcBuckets.get(nfc) ?? [];
    bucket.push(path);
    nfcBuckets.set(nfc, bucket);
  }
  const ambiguousFiles = new Set<string>();
  for (const paths of nfcBuckets.values()) {
    if (paths.length > 1) {
      for (const p of paths) ambiguousFiles.add(p);
    }
  }

  const items = new ManagerItems();
  const stats = emptyStats();
  const fileKeys = new FileKeys('protonfile');
  const blobs = new Map<string, ImportBlob>();
  const loadedEntries = new Map<string, { key: string } | 'oversize'>();
  let previewFileCount = 0;

  let filePasskeys: FilePasskeys | null = null;
  const vaultKeys = Object.keys(rawVaults);
  const vaults = vaultKeys
    .map((k) => rawVaults[k])
    .filter((v): v is PlainObject => isPlainObject(v));

  const folderPathEntries = new Map<string, string[]>();
  const pendingFolderNotes: { note: ImportedNote; key: string }[] = [];

  for (const vault of vaults) {
    const vaultName = ownStr(vault, 'name').trim();
    const vaultTags = vaults.length > 1 && vaultName ? [vaultName] : [];
    const resolveFolder = buildVaultFolderResolver(ownVal(vault, 'folders'), stats);
    const rawItems = ownVal(vault, 'items');
    if (!Array.isArray(rawItems)) continue;

    for (const rawItem of rawItems) {
      if (!isPlainObject(rawItem)) {
        stats.skippedUnrecoverable++;
        continue;
      }
      if (ownVal(rawItem, 'state') === 2) {
        stats.trashed++;
        continue;
      }
      const d = ownVal(rawItem, 'data');
      if (!isPlainObject(d)) {
        stats.skippedUnrecoverable++;
        continue;
      }
      const meta = isPlainObject(ownVal(d, 'metadata')) ? (d.metadata as PlainObject) : {};
      const c = isPlainObject(ownVal(d, 'content')) ? (d.content as PlainObject) : {};
      const str = (k: string) => ownStr(c, k);

      const rawFolderId = ownVal(rawItem, 'folderId');
      const folderId = typeof rawFolderId === 'string' && rawFolderId.trim() ? rawFolderId.trim() : null;
      const resolvedFolder = resolveFolder(folderId);
      const folderPath = resolvedFolder.length > 0
        ? (vaults.length > 1 && vaultName ? [vaultName, ...resolvedFolder] : resolvedFolder)
        : undefined;

      const common: ItemCommon = {
        title: ownStr(meta, 'name'),
        notes: ownStr(meta, 'note'),
        tags: tagsOf(vaultTags),
        created: isoFromStamp(String(ownVal(rawItem, 'createTime') ?? '')),
        changed: isoFromStamp(String(ownVal(rawItem, 'modifyTime') ?? '')),
        starred: ownVal(rawItem, 'pinned') === true,
        ...(folderPath ? { folderPath } : {}),
      };

      const extraFields = readProtonFields(ownVal(d, 'extraFields'), stats);
      const itemType = ownStr(d, 'type');
      let built: ImportedNote | null = null;

      if (itemType === 'login') {
        const legacyUrls = Array.isArray(ownVal(c, 'urls'))
          ? (c.urls as unknown[]).filter((u): u is string => typeof u === 'string' && u.trim() !== '').map((u) => u.trim())
          : [];
        const hasAutofill = Object.hasOwn(c, 'autofillUrls');
        const { url, extraUrls, urlFields } = resolveLoginUrls(
          ownVal(c, 'autofillUrls'),
          legacyUrls,
          stats,
          hasAutofill,
        );
        const { username, extra } = protonUser(
          str('itemUsername') || str('username'),
          str('itemEmail'),
        );
        const offered = Array.isArray(ownVal(c, 'passkeys')) ? (c.passkeys as unknown[]) : [];
        if (offered.length > 0) filePasskeys ??= new FilePasskeys(await loadPasskeyKeys());
        const fp = filePasskeys;
        const countedBefore = fp ? fp.duplicates + fp.overLimit : 0;
        const passkeys = fp ? protonPasskeysOf(offered, fp) : [];
        const countedApart = fp ? fp.duplicates + fp.overLimit - countedBefore : 0;
        items.lostPasskeys(offered.length - passkeys.length - countedApart);
        const login = { username, password: str('password'), totp: str('totpUri'), notes: common.notes ?? '' };
        const loginFields = [...extra, ...urlFields, ...extraFields];
        const attachedCount = Array.isArray(ownVal(rawItem, 'files')) ? (rawItem.files as unknown[]).length : 0;
        if (isEmptyPasskeyShell(login, offered.length, passkeys.length, loginFields.length + attachedCount)) continue;
        const matchUrls = url ? [url, ...extraUrls] : [];
        for (const site of otherSites(passkeys, matchUrls)) {
          items.warnings.push(i18n.t('importLog:bitwarden.passkeyOtherSite', { name: common.title || url, site }));
        }
        built = items.login({ ...common, ...login, url, extraUrls, fields: loginFields, passkeys });
      } else if (itemType === 'creditCard') {
        const sectionFields = readProtonSections(ownVal(c, 'sections'), stats);
        built = protonCard(items, common, c, [...extraFields, ...sectionFields]);
      } else if (itemType === 'identity') {
        built = items.identity({
          ...common,
          identity: protonIdentity(c),
          extra: [...extraFields, ...protonIdentityExtras(c, stats)],
        });
      } else if (itemType === 'sshKey') {
        const sectionFields = readProtonSections(ownVal(c, 'sections'), stats);
        const legacyScalars = sshLegacyScalars(c);
        built = items.sshKey({
          ...common,
          privateKey: str('privateKey'),
          publicKey: str('publicKey'),
          fields: [...extraFields, ...sectionFields, ...legacyScalars],
        });
      } else if (itemType === 'wifi') {
        const rawSecurity = ownVal(c, 'security');
        if (!isRecognizedWifiSecurity(rawSecurity)) stats.wifiSecurityFallback++;
        const sectionFields = readProtonSections(ownVal(c, 'sections'), stats);
        built = items.wifi({
          ...common,
          ssid: str('ssid'),
          password: str('password'),
          security: rawSecurity,
          fields: [...extraFields, ...sectionFields],
        });
      } else if (itemType === 'custom') {
        const sectionFields = readProtonSections(ownVal(c, 'sections'), stats);
        built = items.custom({
          ...common,
          fields: [...extraFields, ...sectionFields],
        });
      } else if (itemType === 'alias') {
        const aliasEmail = ownStr(rawItem, 'aliasEmail');
        const sectionFields = readProtonSections(ownVal(c, 'sections'), stats);
        const structured = [...extraFields, ...sectionFields];
        if (structured.length > 0) {
          stats.notesAsCustom++;
          const aliasField: Field[] = aliasEmail
            ? [{ label: msg('aliasAddress'), value: aliasEmail, hidden: false, type: 'text' }]
            : [];
          built = items.custom({ ...common, fields: [...aliasField, ...structured] });
        } else {
          stats.aliases++;
          built = items.note({
            ...common,
            extra: [{ label: msg('aliasAddress'), value: aliasEmail, hidden: false, type: 'text' }],
          });
        }
      } else if (itemType === 'note') {
        const sectionFields = readProtonSections(ownVal(c, 'sections'), stats);
        const extraScalars = unknownContentScalars(c);
        const structured = [...extraFields, ...sectionFields, ...extraScalars];
        if (structured.length > 0) {
          stats.notesAsCustom++;
          built = items.custom({ ...common, fields: structured });
        } else {
          built = items.note(common);
        }
      } else {
        // Unknown or future item type: keep recoverable fields/scalars as Custom with unknown scalars masked.
        const sectionFields = readProtonSections(ownVal(c, 'sections'), stats);
        const extraScalars = unknownContentScalars(c);
        const allFields = [...extraFields, ...sectionFields, ...extraScalars];
        if (allFields.length > 0 || common.title.trim() || (common.notes ?? '').trim()) {
          stats.unknownTypeFallback++;
          built = items.custom({ ...common, fields: allFields });
        } else {
          stats.skippedUnrecoverable++;
          continue;
        }
      }

      if (built && folderPath) {
        const fKey = folderPath.join('\u0000');
        folderPathEntries.set(fKey, folderPath);
        pendingFolderNotes.push({ note: built, key: fKey });
      }

      // Attach exact sibling `files/<name>` references from `item.files[]`.
      const rawFiles = ownVal(rawItem, 'files');
      if (built && Array.isArray(rawFiles) && rawFiles.length > 0) {
        const keysForItem: string[] = [];
        for (const ref of rawFiles) {
          if (!isSafeExportFileName(ref)) {
            stats.unresolvedFiles++;
            continue;
          }
          const exactPath = `${filesDirPrefix}${ref}`;
          if (duplicateRawNames.has(exactPath) || ambiguousFiles.has(exactPath)) {
            stats.unresolvedFiles++;
            continue;
          }
          const entry = directFileEntries.get(exactPath);
          if (!entry) {
            stats.unresolvedFiles++;
            continue;
          }
          let cached = loadedEntries.get(exactPath);
          if (!cached) {
            const bytes = await zipEntryMedia(entry);
            if (bytes === null) {
              loadedEntries.set(exactPath, 'oversize');
              stats.oversizeFiles++;
              continue;
            }
            const safeName = cleanFileName(ref, 'Attachment');
            const key = fileKeys.keyOf(exactPath);
            blobs.set(key, {
              data: bytes,
              name: safeName,
              mime: mimeFromExt(safeName),
              file: true,
            });
            cached = { key };
            loadedEntries.set(exactPath, cached);
          } else if (cached === 'oversize') {
            stats.oversizeFiles++;
            continue;
          }
          keysForItem.push(cached.key);
          previewFileCount++;
        }
        withAttachedFiles(built, keysForItem);
      }
    }
  }

  let folders: ParsedImport['folders'];
  if (folderPathEntries.size > 0) {
    const builtTree = buildFolderTreeFromSegments(
      [...folderPathEntries.entries()].map(([key, segments]) => ({ key, segments })),
    );
    folders = builtTree.folders;
    for (const { note, key } of pendingFolderNotes) {
      const fid = builtTree.keyToFolderId.get(key);
      if (fid) note.folderId = fid;
    }
    if (folders.length > 0) {
      items.transforms.push(msg('rebuiltFolders', { count: folders.length }));
    }
  }

  appendProtonDiagnostics(items, stats, filePasskeys);
  const emptyReason = emptyExportMessage(stats);
  return items.result('proton-pass', emptyReason, false, {
    ...(folders?.length ? { folders } : {}),
    ...(blobs.size > 0 ? { blobs } : {}),
    ...(previewFileCount > 0 ? { previewFileCount } : {}),
    formatLabel: 'ZIP',
  });
}

async function parseProtonCsv(file: File): Promise<ParsedImport> {
  const items = new ManagerItems();
  const stats = emptyStats();
  const { header, rows, col } = await readCsvTable(file);
  if (!['type', 'name', 'vault', 'createtime'].every((h) => header.includes(h))) {
    throw new Error(msg('notProton'));
  }
  const hasAutofillCol = header.includes('autofillurls');
  const cell = (r: string[], name: string) => r[col(name)] ?? '';
  const vaults = new Set(rows.map((row) => cell(row, 'vault').trim()).filter(Boolean));

  for (const r of rows) {
    const type = cell(r, 'type').trim();
    const rawNote = cell(r, 'note');
    const common: ItemCommon = {
      title: cell(r, 'name'),
      tags: vaults.size > 1 ? tagsOf([cell(r, 'vault')]) : [],
      created: isoFromStamp(cell(r, 'createtime').trim()),
      changed: isoFromStamp(cell(r, 'modifytime').trim()),
    };

    const parseJsonNote = (): PlainObject | null => {
      if (!rawNote.trim()) return null;
      try {
        const v: unknown = JSON.parse(rawNote);
        return isPlainObject(v) ? v : null;
      } catch {
        return null;
      }
    };

    if (type === 'login') {
      const legacyUrls = cell(r, 'url').split(',').map((u) => u.trim()).filter(Boolean);
      const rawAutofillCell = hasAutofillCol ? cell(r, 'autofillurls').trim() : '';
      let parsedAutofill: unknown;
      let autofillPresent = false;
      if (rawAutofillCell) {
        autofillPresent = true;
        try {
          parsedAutofill = JSON.parse(rawAutofillCell);
        } catch {
          // Malformed nonempty structured column never falls through to legacy urls.
          parsedAutofill = rawAutofillCell;
        }
      }
      const { url, extraUrls, urlFields } = resolveLoginUrls(
        parsedAutofill,
        legacyUrls,
        stats,
        autofillPresent,
      );
      const { username, extra } = protonUser(cell(r, 'username').trim(), cell(r, 'email').trim());
      items.login({
        ...common,
        notes: rawNote,
        url,
        extraUrls,
        username,
        password: cell(r, 'password'),
        totp: cell(r, 'totp'),
        fields: [...extra, ...urlFields],
      });
    } else if (type === 'creditCard') {
      const json = parseJsonNote();
      if (json) {
        protonCard(items, { ...common, notes: ownStr(json, 'note') }, json, []);
      } else {
        stats.csvMalformedJson++;
        items.custom({
          ...common,
          fields: rawNote ? [{ label: msg('rawRecord'), value: rawNote, hidden: true, type: 'hidden' }] : [],
        });
      }
    } else if (type === 'identity') {
      const json = parseJsonNote();
      if (json) {
        items.identity({
          ...common,
          notes: ownStr(json, 'note'),
          identity: protonIdentity(json),
          extra: protonIdentityExtras(json, stats),
        });
      } else {
        stats.csvMalformedJson++;
        items.custom({
          ...common,
          fields: rawNote ? [{ label: msg('rawRecord'), value: rawNote, hidden: true, type: 'hidden' }] : [],
        });
      }
    } else if (type === 'wifi') {
      items.wifi({
        ...common,
        ssid: common.title,
        password: cell(r, 'password'),
        notes: rawNote,
      });
      stats.wifiCsvLimited++;
    } else if (type === 'custom') {
      stats.csvCustomLimited++;
      items.custom({ ...common, notes: rawNote });
    } else if (type === 'sshKey') {
      stats.csvSshLimited++;
      items.custom({ ...common, notes: rawNote });
    } else if (type === 'alias') {
      items.note({
        ...common,
        notes: rawNote,
        extra: [{ label: msg('aliasAddress'), value: cell(r, 'email').trim(), hidden: false, type: 'text' }],
      });
    } else if (type === 'note' || !type) {
      if (common.title.trim() || rawNote.trim()) {
        items.note({ ...common, notes: rawNote });
      } else {
        stats.skippedUnrecoverable++;
      }
    } else {
      const fields: Field[] = [];
      const pw = cell(r, 'password');
      const totp = cell(r, 'totp');
      if (pw) fields.push({ label: msg('unnamedField'), value: pw, hidden: true, type: 'hidden' });
      if (totp) fields.push({ label: msg('unnamedField'), value: totp, hidden: true, type: 'hidden' });
      if (common.title.trim() || rawNote.trim() || fields.length > 0) {
        stats.unknownTypeFallback++;
        items.custom({ ...common, notes: rawNote, fields });
      } else {
        stats.skippedUnrecoverable++;
      }
    }
  }

  appendProtonDiagnostics(items, stats, null);
  const emptyReason = emptyExportMessage(stats);
  return items.result('proton-pass', emptyReason, false, { formatLabel: 'CSV' });
}

function emptyExportMessage(stats: ProtonStats): string {
  if (stats.trashed > 0) return msg('onlyTrash', { count: stats.trashed });
  if (stats.skippedUnrecoverable > 0) return msg('onlyUnreadable', { count: stats.skippedUnrecoverable });
  return msg('emptyExport');
}

function appendProtonDiagnostics(
  items: ManagerItems,
  stats: ProtonStats,
  filePasskeys: FilePasskeys | null,
): void {
  if (stats.trashed) items.transforms.push(msg('leftTrash', { count: stats.trashed }));
  if (stats.aliases) items.transforms.push(msg('keptAliases', { count: stats.aliases }));
  if (stats.flattenedSections) items.transforms.push(msg('flattenedSections', { count: stats.flattenedSections }));

  if (stats.csvCustomLimited) items.warnings.push(msg('csvCustomLimited', { count: stats.csvCustomLimited }));
  if (stats.csvSshLimited) items.warnings.push(msg('csvSshLimited', { count: stats.csvSshLimited }));
  if (stats.csvMalformedJson) items.warnings.push(msg('csvMalformedJson', { count: stats.csvMalformedJson }));
  if (stats.wifiCsvLimited) items.warnings.push(msg('wifiCsvLimited', { count: stats.wifiCsvLimited }));
  if (stats.wifiSecurityFallback) items.warnings.push(msg('wifiSecurityFallback', { count: stats.wifiSecurityFallback }));
  if (stats.extraTotp) items.warnings.push(msg('extraTotp', { count: stats.extraTotp }));
  if (stats.invalidDates) items.warnings.push(msg('invalidDates', { count: stats.invalidDates }));
  if (stats.unknownFields) items.warnings.push(msg('unknownFields', { count: stats.unknownFields }));
  if (stats.unsupportedFieldStructures) items.warnings.push(msg('unsupportedFieldStructures', { count: stats.unsupportedFieldStructures }));
  if (stats.emptySections) items.warnings.push(msg('emptySections', { count: stats.emptySections }));
  if (stats.restrictedUrlRules) items.warnings.push(msg('restrictedUrlRules', { count: stats.restrictedUrlRules }));
  if (stats.malformedAutofillRules) items.warnings.push(msg('malformedAutofillRules', { count: stats.malformedAutofillRules }));
  if (stats.notesAsCustom) items.warnings.push(msg('notesAsCustom', { count: stats.notesAsCustom }));
  if (stats.unknownTypeFallback) items.warnings.push(msg('unknownTypeFallback', { count: stats.unknownTypeFallback }));
  if (stats.skippedUnrecoverable) items.warnings.push(msg('skippedUnrecoverable', { count: stats.skippedUnrecoverable }));
  if (stats.folderFallbacks) items.warnings.push(msg('folderFallbacks', { count: stats.folderFallbacks }));
  if (stats.unresolvedFiles) items.warnings.push(msg('unresolvedFiles', { count: stats.unresolvedFiles }));
  if (stats.oversizeFiles) items.warnings.push(mediaTooLargeWarning(stats.oversizeFiles));
  if (filePasskeys?.duplicates) items.warnings.push(i18n.t('importLog:cxf.skippedDuplicatePasskeys', { count: filePasskeys.duplicates }));
  if (filePasskeys?.overLimit) items.warnings.push(i18n.t('importLog:shared.passkeysOverLimit', { count: filePasskeys.overLimit }));
}
