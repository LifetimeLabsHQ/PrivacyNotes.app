/**
 * Pure field, section, URL rule, folder, and legacy scalar helpers for Proton Pass imports.
 */
import i18n from '../i18n';
import { isValidExpiryDay } from '../vaultExpiry';
import type { BwIdentity } from './bitwarden';
import { isUnsafeUrl } from './importHelpers';
import { ManagerItems, type Field, type ItemCommon } from './managerItems';
import type { ImportedNote } from './types';

export const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:protonPass.${key}`, options);

const MAX_FOLDER_DEPTH = 64;

/** Known public scalar keys on Proton Identity outside native Identity slots. */
const IDENTITY_PUBLIC_SCALARS = new Set([
  'xHandle', 'linkedin', 'facebook', 'instagram', 'reddit', 'yahoo',
  'website', 'gender', 'county', 'floor', 'workPhoneNumber', 'workEmail',
  'secondPhoneNumber',
]);

/** Proton Identity keys mapped directly into native Identity fields. */
const IDENTITY_NATIVE_KEYS = new Set([
  'firstName', 'fullName', 'middleName', 'lastName', 'birthdate', 'email',
  'phoneNumber', 'streetAddress', 'city', 'stateOrProvince', 'zipOrPostalCode',
  'countryOrRegion', 'company', 'organization', 'jobTitle',
  'socialSecurityNumber', 'passportNumber', 'licenseNumber', 'note',
  'extraPersonalDetails', 'extraAddressDetails', 'extraContactDetails',
  'extraWorkDetails', 'extraSections',
]);

/** Known public scalar keys on Proton SSH key content outside native slots. */
const SSH_PUBLIC_SCALARS = new Set(['host', 'hostname', 'username', 'user', 'comment', 'fingerprint', 'label']);

/** Proton Login autofillUrl match modes (item-v1.static.ts). */
const AUTOFILL_MODE_LABELS: Record<number, string> = {
  0: 'Default',
  1: 'Exact',
  2: 'Never',
  3: 'Prefix',
  4: 'Pattern',
  5: 'Regular expression',
  6: 'Exact path',
};

export type PlainObject = Record<string, unknown>;

export interface ProtonStats {
  trashed: number;
  aliases: number;
  invalidDates: number;
  extraTotp: number;
  unknownFields: number;
  unsupportedFieldStructures: number;
  flattenedSections: number;
  emptySections: number;
  wifiSecurityFallback: number;
  restrictedUrlRules: number;
  malformedAutofillRules: number;
  notesAsCustom: number;
  unknownTypeFallback: number;
  skippedUnrecoverable: number;
  folderFallbacks: number;
  unresolvedFiles: number;
  oversizeFiles: number;
  csvCustomLimited: number;
  csvSshLimited: number;
  csvMalformedJson: number;
  wifiCsvLimited: number;
}

export function emptyStats(): ProtonStats {
  return {
    trashed: 0,
    aliases: 0,
    invalidDates: 0,
    extraTotp: 0,
    unknownFields: 0,
    unsupportedFieldStructures: 0,
    flattenedSections: 0,
    emptySections: 0,
    wifiSecurityFallback: 0,
    restrictedUrlRules: 0,
    malformedAutofillRules: 0,
    notesAsCustom: 0,
    unknownTypeFallback: 0,
    skippedUnrecoverable: 0,
    folderFallbacks: 0,
    unresolvedFiles: 0,
    oversizeFiles: 0,
    csvCustomLimited: 0,
    csvSshLimited: 0,
    csvMalformedJson: 0,
    wifiCsvLimited: 0,
  };
}

export function isPlainObject(v: unknown): v is PlainObject {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export function ownStr(obj: PlainObject, key: string): string {
  if (!Object.hasOwn(obj, key)) return '';
  const v = obj[key];
  return typeof v === 'string' ? v : '';
}

export function ownVal(obj: PlainObject, key: string): unknown {
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

export function isRecognizedWifiSecurity(raw: unknown): boolean {
  if (typeof raw === 'number') return raw === 1 || raw === 2 || raw === 3 || raw === 4;
  if (typeof raw !== 'string') return false;
  const s = raw.trim().toLowerCase();
  if (!s) return false;
  return (
    s === 'none' || s === 'open' || s === 'nopass' || s === 'unencrypted' || s === 'no password' ||
    s.includes('wpa3') || s.includes('wpa2') || s.includes('wep') || s.includes('wpa')
  );
}

/** Read an ordered list of Proton `ExtraField` objects into Vault fields. */
export function readProtonFields(raw: unknown, stats: ProtonStats, labelPrefix = ''): Field[] {
  if (!Array.isArray(raw)) return [];
  const out: Field[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) {
      stats.unsupportedFieldStructures++;
      continue;
    }
    const rawName = ownStr(entry, 'fieldName');
    const baseLabel = rawName.trim() ? rawName : msg('unnamedField');
    const label = labelPrefix ? `${labelPrefix} - ${baseLabel}` : baseLabel;
    const type = ownStr(entry, 'type');
    const data = ownVal(entry, 'data');

    if (type === 'text' || type === 'hidden') {
      const hidden = type === 'hidden';
      if (isPlainObject(data) && typeof ownVal(data, 'content') === 'string') {
        out.push({ label, value: data.content as string, hidden, type });
      } else if (data === undefined || (isPlainObject(data) && ownVal(data, 'content') === undefined)) {
        out.push({ label, value: '', hidden, type });
      } else {
        recoverUnknownField(label, data, stats, out);
      }
      continue;
    }

    if (type === 'timestamp') {
      const ts = isPlainObject(data) ? ownVal(data, 'timestamp') : undefined;
      if (ts === '' || ts === undefined || ts === null) {
        out.push({ label, value: '', hidden: false, type: 'date' });
      } else if (typeof ts === 'string' && isValidExpiryDay(ts)) {
        out.push({ label, value: ts, hidden: false, type: 'date' });
      } else if (typeof ts === 'string' || (typeof ts === 'number' && Number.isFinite(ts))) {
        stats.invalidDates++;
        out.push({ label, value: String(ts), hidden: true, type: 'hidden' });
      } else {
        stats.unsupportedFieldStructures++;
      }
      continue;
    }

    if (type === 'totp') {
      const uri = isPlainObject(data)
        ? (typeof ownVal(data, 'totpUri') === 'string'
            ? (data.totpUri as string)
            : typeof ownVal(data, 'content') === 'string'
              ? (data.content as string)
              : undefined)
        : undefined;
      if (uri !== undefined) {
        if (uri !== '') stats.extraTotp++;
        out.push({ label, value: uri, hidden: true, type: 'hidden' });
      } else {
        recoverUnknownField(label, data, stats, out);
      }
      continue;
    }

    recoverUnknownField(label, data, stats, out);
  }
  return out;
}

function recoverUnknownField(label: string, data: unknown, stats: ProtonStats, out: Field[]): void {
  let recovered: string | null = null;
  if (typeof data === 'string') {
    recovered = data;
  } else if (isPlainObject(data)) {
    const keys = Object.keys(data);
    for (const candidate of ['content', 'value', 'totpUri', 'timestamp']) {
      if (Object.hasOwn(data, candidate) && typeof data[candidate] === 'string') {
        recovered = data[candidate] as string;
        break;
      }
    }
    if (recovered === null && keys.length === 1 && typeof data[keys[0]!] === 'string') {
      recovered = data[keys[0]!] as string;
    }
  }
  if (recovered !== null) {
    stats.unknownFields++;
    out.push({ label, value: recovered, hidden: true, type: 'hidden' });
  } else {
    stats.unsupportedFieldStructures++;
  }
}

/** Read Proton `sections` / `extraSections` arrays, prefixing labels and numbering repeated names. */
export function readProtonSections(raw: unknown, stats: ProtonStats): Field[] {
  if (!Array.isArray(raw)) return [];
  const out: Field[] = [];
  const seenNames = new Map<string, number>();

  for (const sec of raw) {
    if (!isPlainObject(sec)) {
      stats.unsupportedFieldStructures++;
      continue;
    }
    const rawSecName = ownStr(sec, 'sectionName');
    const baseName = rawSecName.trim() ? rawSecName.trim() : msg('unnamedSection');
    const secFieldsRaw = ownVal(sec, 'sectionFields');
    if (!Array.isArray(secFieldsRaw) || secFieldsRaw.length === 0) {
      stats.emptySections++;
      continue;
    }
    const count = (seenNames.get(baseName) ?? 0) + 1;
    seenNames.set(baseName, count);
    const prefix = count === 1 ? baseName : `${baseName} (${count})`;
    const parsed = readProtonFields(secFieldsRaw, stats, prefix);
    if (parsed.length === 0) {
      stats.emptySections++;
      continue;
    }
    stats.flattenedSections++;
    out.push(...parsed);
  }
  return out;
}

/**
 * Evaluate Proton login `autofillUrls` vs legacy `urls`.
 * Only valid default-mode (`mode === 0`) entries become login match URLs.
 * If restricted or malformed entries appear, keep every address on that login
 * inert in Hidden fields rather than broadening login matching.
 */
export function resolveLoginUrls(
  rawAutofill: unknown,
  legacyUrls: string[],
  stats: ProtonStats,
  autofillPresent: boolean,
): { url: string; extraUrls: string[]; urlFields: Field[] } {
  const safeLegacyUrls = legacyUrls
    .map((u) => u.trim())
    .filter((u) => Boolean(u) && !isUnsafeUrl(u));
  if (!autofillPresent || rawAutofill === undefined || rawAutofill === null) {
    return { url: safeLegacyUrls[0] ?? '', extraUrls: safeLegacyUrls.slice(1), urlFields: [] };
  }
  if (Array.isArray(rawAutofill) && rawAutofill.length === 0) {
    return { url: safeLegacyUrls[0] ?? '', extraUrls: safeLegacyUrls.slice(1), urlFields: [] };
  }

  if (!Array.isArray(rawAutofill)) {
    stats.malformedAutofillRules++;
    const fallback: Field[] = typeof rawAutofill === 'string' && rawAutofill.trim()
      ? [{ label: msg('websiteRule'), value: rawAutofill, hidden: true, type: 'hidden' }]
      : [];
    return { url: '', extraUrls: [], urlFields: fallback };
  }

  const defaults: string[] = [];
  const inertFields: Field[] = [];
  let hasRestricted = false;
  let hasMalformed = false;

  for (const item of rawAutofill) {
    if (!isPlainObject(item)) {
      hasMalformed = true;
      if (typeof item === 'string' && item.trim()) {
        inertFields.push({ label: msg('websiteRule'), value: item, hidden: true, type: 'hidden' });
      }
      continue;
    }
    const url = ownVal(item, 'url');
    const mode = ownVal(item, 'mode');
    if (typeof url !== 'string' || !url.trim()) {
      hasMalformed = true;
      continue;
    }
    const trimmedUrl = url.trim();
    const isDefault = mode === 0 || mode === 'DEFAULT';
    if (isDefault) {
      if (isUnsafeUrl(trimmedUrl)) continue;
      defaults.push(trimmedUrl);
      inertFields.push({ label: msg('websiteRule'), value: `Default: ${trimmedUrl}`, hidden: true, type: 'hidden' });
    } else if (typeof mode === 'number' && Number.isInteger(mode) && mode >= 1) {
      hasRestricted = true;
      const modeName = Object.hasOwn(AUTOFILL_MODE_LABELS, mode) ? AUTOFILL_MODE_LABELS[mode]! : `Mode ${mode}`;
      inertFields.push({ label: msg('websiteRule'), value: `${modeName}: ${trimmedUrl}`, hidden: true, type: 'hidden' });
    } else if (typeof mode === 'string' && mode.trim()) {
      hasRestricted = true;
      inertFields.push({ label: msg('websiteRule'), value: `${mode.trim()}: ${trimmedUrl}`, hidden: true, type: 'hidden' });
    } else {
      hasMalformed = true;
      inertFields.push({ label: msg('websiteRule'), value: trimmedUrl, hidden: true, type: 'hidden' });
    }
  }

  if (hasMalformed) {
    stats.malformedAutofillRules++;
    return { url: '', extraUrls: [], urlFields: inertFields };
  }
  if (hasRestricted) {
    stats.restrictedUrlRules++;
    return { url: '', extraUrls: [], urlFields: inertFields };
  }
  return { url: defaults[0] ?? '', extraUrls: defaults.slice(1), urlFields: [] };
}

/** Build per-vault folder resolver with cycle, duplicate ID, and missing-parent guards. */
export function buildVaultFolderResolver(rawFolders: unknown, stats: Pick<ProtonStats, 'folderFallbacks'>, idKey = 'folderId') {
  const byId = new Map<string, { name: string; parentId: string | null }>();
  const duplicateIds = new Set<string>();

  if (Array.isArray(rawFolders)) {
    for (const f of rawFolders) {
      if (!isPlainObject(f)) continue;
      const id = ownStr(f, idKey).trim();
      const name = ownStr(f, 'name').trim();
      if (!id) continue;
      if (byId.has(id) || duplicateIds.has(id)) {
        duplicateIds.add(id);
        byId.delete(id);
        continue;
      }
      const rawParent = ownVal(f, 'parentFolderId');
      const parentId = typeof rawParent === 'string' && rawParent.trim() ? rawParent.trim() : null;
      byId.set(id, { name, parentId });
    }
  }

  const countedBad = new Set<string>();
  const recordDroppedFolder = (key: string) => {
    if (!countedBad.has(key)) {
      countedBad.add(key);
      stats.folderFallbacks++;
    }
  };

  return (folderId: string | null): string[] => {
    if (!folderId) return [];
    if (duplicateIds.has(folderId)) {
      recordDroppedFolder(`dup:${folderId}`);
      return [];
    }
    if (!byId.has(folderId)) {
      recordDroppedFolder(`missing:${folderId}`);
      return [];
    }

    const segments: string[] = [];
    const visited = new Set<string>();
    let cur: string | null = folderId;

    while (cur) {
      if (visited.has(cur)) {
        recordDroppedFolder(`cycle:${folderId}`);
        return [];
      }
      if (segments.length >= MAX_FOLDER_DEPTH) {
        recordDroppedFolder(`depth:${folderId}`);
        break;
      }
      visited.add(cur);
      if (duplicateIds.has(cur)) {
        recordDroppedFolder(`dup-parent:${cur}`);
        break;
      }
      const node = byId.get(cur);
      if (!node) {
        recordDroppedFolder(`missing-parent:${cur}`);
        break;
      }
      if (node.name) segments.unshift(node.name);
      cur = node.parentId;
    }

    return segments;
  };
}

/** Validate a Proton `item.files[]` filename before resolving under `<rootPrefix>files/`. */
export function isSafeExportFileName(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  if (!raw || raw.length > 512) return false;
  if (raw === '.' || raw === '..') return false;
  if (raw.includes('/') || raw.includes('\\') || raw.includes(':')) return false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return false;
  }
  return true;
}

export function withAttachedFiles(note: ImportedNote, keys: string[]): void {
  if (keys.length === 0) return;
  const links = keys.map((key) => `[file](${key})`);
  if (note.type === 'note') {
    note.body = [note.body, ...links].filter(Boolean).join('\n\n');
    return;
  }
  const parsed = JSON.parse(note.body) as Record<string, unknown>;
  note.body = JSON.stringify({ ...parsed, files: links });
}

export function protonUser(username: string, email: string): { username: string; extra: Field[] } {
  if (!username) return { username: email, extra: [] };
  return {
    username,
    extra: email && email !== username ? [{ label: 'Email', value: email, hidden: false, type: 'text' }] : [],
  };
}

export function protonCard(items: ManagerItems, common: ItemCommon, c: PlainObject, fields: Field[]): ImportedNote {
  const [year = '', month = ''] = ownStr(c, 'expirationDate').split('-');
  const pin = ownStr(c, 'pin');
  return items.card({
    ...common,
    holder: ownStr(c, 'cardholderName'),
    number: ownStr(c, 'number'),
    cvv: ownStr(c, 'verificationNumber'),
    expMonth: month,
    expYear: year,
    fields: [...(pin ? [{ label: 'PIN', value: pin, hidden: true, type: 'hidden' as const }] : []), ...fields],
    notes: common.notes ?? '',
  });
}

export function protonIdentity(c: PlainObject): BwIdentity {
  return {
    firstName: ownStr(c, 'firstName') || ownStr(c, 'fullName'),
    middleName: ownStr(c, 'middleName'),
    lastName: ownStr(c, 'lastName'),
    birthDate: ownStr(c, 'birthdate'),
    email: ownStr(c, 'email'),
    phone: ownStr(c, 'phoneNumber'),
    address1: ownStr(c, 'streetAddress'),
    city: ownStr(c, 'city'),
    state: ownStr(c, 'stateOrProvince'),
    postalCode: ownStr(c, 'zipOrPostalCode'),
    country: ownStr(c, 'countryOrRegion'),
    company: ownStr(c, 'company') || ownStr(c, 'organization'),
    jobTitle: ownStr(c, 'jobTitle'),
    ssn: ownStr(c, 'socialSecurityNumber'),
    passportNumber: ownStr(c, 'passportNumber'),
    licenseNumber: ownStr(c, 'licenseNumber'),
  };
}

export function protonIdentityExtras(c: PlainObject, stats: ProtonStats): Field[] {
  const out: Field[] = [];
  const firstName = ownStr(c, 'firstName');
  const fullName = ownStr(c, 'fullName');
  if (firstName && fullName) {
    const joined = [firstName, ownStr(c, 'middleName'), ownStr(c, 'lastName')].filter(Boolean).join(' ').trim();
    if (fullName.trim() !== firstName.trim() && fullName.trim() !== joined) {
      out.push({ label: 'fullName', value: fullName, hidden: false, type: 'text' });
    }
  }
  const company = ownStr(c, 'company');
  const organization = ownStr(c, 'organization');
  if (company && organization && organization.trim() !== company.trim()) {
    out.push({ label: 'organization', value: organization, hidden: false, type: 'text' });
  }
  for (const key of Object.keys(c)) {
    if (IDENTITY_NATIVE_KEYS.has(key)) continue;
    const val = c[key];
    if (typeof val !== 'string' || !val) continue;
    const isPublic = IDENTITY_PUBLIC_SCALARS.has(key);
    out.push({ label: key, value: val, hidden: !isPublic, type: isPublic ? 'text' : 'hidden' });
  }
  out.push(...readProtonFields(ownVal(c, 'extraPersonalDetails'), stats));
  out.push(...readProtonFields(ownVal(c, 'extraAddressDetails'), stats));
  out.push(...readProtonFields(ownVal(c, 'extraContactDetails'), stats));
  out.push(...readProtonFields(ownVal(c, 'extraWorkDetails'), stats));
  out.push(...readProtonSections(ownVal(c, 'extraSections'), stats));
  return out;
}

export function sshLegacyScalars(c: PlainObject): Field[] {
  const out: Field[] = [];
  for (const key of Object.keys(c)) {
    if (key === 'privateKey' || key === 'publicKey' || key === 'sections') continue;
    const val = c[key];
    if (typeof val !== 'string' || !val) continue;
    const isPublic = SSH_PUBLIC_SCALARS.has(key);
    out.push({ label: key, value: val, hidden: !isPublic, type: isPublic ? 'text' : 'hidden' });
  }
  return out;
}

export function unknownContentScalars(c: PlainObject): Field[] {
  const out: Field[] = [];
  for (const key of Object.keys(c)) {
    if (key === 'sections') continue;
    const val = c[key];
    if (typeof val === 'string' && val) {
      out.push({ label: key, value: val, hidden: true, type: 'hidden' });
    }
  }
  return out;
}
