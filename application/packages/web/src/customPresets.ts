/**
 * Custom Vault item presets: one local descriptor table keyed by stable IDs.
 * Only populated slots need storage. Both clients render their own empty
 * prompts from this table, independent of the saved field order.
 */
import { type LoginField } from './loginExtras';

const CUSTOM_PRESET_IDS = [
  'software-license',
  'api-credential',
  'database',
  'server',
  'bank-account',
  'crypto-wallet',
  'driver-license',
  'medical-record',
  'membership',
  'passport',
  'rewards',
  'social-security',
] as const;

export type CustomPresetId = (typeof CUSTOM_PRESET_IDS)[number];

export type CustomPresetGroup = 'technology' | 'finance' | 'personal';

export type CustomPresetIcon =
  | 'PlusSquare'
  | 'SquaresFour'
  | 'Certificate'
  | 'Code'
  | 'Database'
  | 'HardDrives'
  | 'Bank'
  | 'Wallet'
  | 'IdentificationCard'
  | 'Heartbeat'
  | 'IdentificationBadge'
  | 'Gift'
  | 'Fingerprint';

export interface CustomSlotDef {
  /** Stable semantic role independent of field UUID, label, order, and language. */
  slot: string;
  /** Locale key for the default field label shown on new rows. */
  labelKey: string;
  summaryKey?: string;
  type: 'text' | 'hidden' | 'date';
  /** Multiline key/phrase input using the extended key length cap. */
  multiline?: boolean;
}

export interface CustomPresetDef {
  id: CustomPresetId;
  group: CustomPresetGroup;
  icon: CustomPresetIcon;
  nameKey: string;
  /** Optional title placeholder override (software licenses use "App or software name"). */
  titlePlaceholderKey?: string;
  /** Show the expiry control immediately with this label. */
  expiryLabelKey?: string;
  /** True when the Website field is visible immediately instead of behind a chip. */
  hasInitialWebsite?: boolean;
  /** Website label key override (software licenses use "Vendor website"). */
  websiteLabelKey?: string;
  /** Fields shown immediately after the title when creating this preset. */
  initialFields: readonly CustomSlotDef[];
  /** Less common fields grouped in the details disclosure. */
  details: readonly CustomSlotDef[];
  /** Case-insensitive search aliases (English terms; localized names and labels also match). */
  aliases: readonly string[];
}

const CUSTOM_PRESETS: readonly CustomPresetDef[] = [
  {
    id: 'software-license',
    group: 'technology',
    icon: 'Certificate',
    nameKey: 'common:customForm.presets.softwareLicense',
    titlePlaceholderKey: 'notes:editor.titlePlaceholderLicense',
    expiryLabelKey: 'shell:vaultItem.expiresOrRenews',
    hasInitialWebsite: true,
    websiteLabelKey: 'common:customForm.fields.vendorWebsite',
    initialFields: [
      { slot: 'licenseKey', labelKey: 'auth:loginForm.licenseKeyField', type: 'hidden', multiline: true },
      { slot: 'licensedTo', labelKey: 'common:customForm.fields.licensedTo', type: 'text' },
    ],
    details: [
      { slot: 'version', labelKey: 'common:customForm.fields.versionEdition', summaryKey: 'common:customForm.chips.version', type: 'text' },
      { slot: 'orderNumber', labelKey: 'common:customForm.fields.orderInvoice', summaryKey: 'common:customForm.chips.orderNumber', type: 'text' },
      { slot: 'purchased', labelKey: 'common:customForm.fields.purchased', type: 'date' },
      { slot: 'seats', labelKey: 'common:customForm.fields.seats', type: 'text' },
    ],
    aliases: ['app', 'serial', 'activation', 'product key', 'licence', 'license', 'serial number', 'software'],
  },
  {
    id: 'api-credential',
    group: 'technology',
    icon: 'Code',
    nameKey: 'common:customForm.presets.apiCredential',
    expiryLabelKey: 'shell:vaultItem.fieldExpires',
    initialFields: [
      { slot: 'apiKey', labelKey: 'common:customForm.fields.apiKey', type: 'hidden', multiline: true },
      { slot: 'secret', labelKey: 'common:customForm.fields.secret', type: 'hidden', multiline: true },
    ],
    details: [
      { slot: 'permissions', labelKey: 'common:customForm.fields.permissions', type: 'text' },
      { slot: 'endpoint', labelKey: 'common:customForm.fields.endpoint', type: 'text' },
    ],
    aliases: ['token', 'api'],
  },
  {
    id: 'database',
    group: 'technology',
    icon: 'Database',
    nameKey: 'common:customForm.presets.database',
    initialFields: [
      { slot: 'databaseName', labelKey: 'common:customForm.fields.databaseName', type: 'text' },
      { slot: 'host', labelKey: 'common:customForm.fields.host', type: 'text' },
      { slot: 'port', labelKey: 'common:customForm.fields.port', type: 'text' },
      { slot: 'username', labelKey: 'auth:loginForm.modeUsername', type: 'text' },
      { slot: 'password', labelKey: 'auth:loginForm.passwordLabel', type: 'hidden' },
    ],
    details: [
      { slot: 'databaseType', labelKey: 'common:customForm.fields.databaseType', type: 'text' },
    ],
    aliases: ['sql'],
  },
  {
    id: 'server',
    group: 'technology',
    icon: 'HardDrives',
    nameKey: 'common:customForm.presets.server',
    initialFields: [
      { slot: 'hostname', labelKey: 'common:customForm.fields.hostname', type: 'text' },
      { slot: 'ipAddress', labelKey: 'common:customForm.fields.ipAddress', type: 'text' },
      { slot: 'username', labelKey: 'auth:loginForm.modeUsername', type: 'text' },
      { slot: 'password', labelKey: 'auth:loginForm.passwordLabel', type: 'hidden' },
    ],
    details: [
      { slot: 'operatingSystem', labelKey: 'common:customForm.fields.operatingSystem', type: 'text' },
    ],
    aliases: ['host'],
  },
  {
    id: 'bank-account',
    group: 'finance',
    icon: 'Bank',
    nameKey: 'common:customForm.presets.bankAccount',
    initialFields: [
      { slot: 'bank', labelKey: 'common:customForm.fields.bank', type: 'text' },
      { slot: 'accountHolder', labelKey: 'common:customForm.fields.accountHolder', type: 'text' },
      { slot: 'accountNumber', labelKey: 'common:customForm.fields.accountNumber', type: 'hidden' },
    ],
    details: [
      { slot: 'routingNumber', labelKey: 'common:customForm.fields.routingNumber', type: 'hidden' },
      { slot: 'iban', labelKey: 'common:customForm.fields.iban', type: 'hidden' },
      { slot: 'swiftBic', labelKey: 'common:customForm.fields.swiftBic', type: 'text' },
      { slot: 'accountType', labelKey: 'common:customForm.fields.accountType', type: 'text' },
    ],
    aliases: ['iban', 'swift', 'checking'],
  },
  {
    id: 'crypto-wallet',
    group: 'finance',
    icon: 'Wallet',
    nameKey: 'common:customForm.presets.cryptoWallet',
    titlePlaceholderKey: 'common:customForm.walletName',
    initialFields: [
      { slot: 'network', labelKey: 'common:cardForm.network', type: 'text' },
      { slot: 'address', labelKey: 'shell:contacts.groupAddress', type: 'text' },
    ],
    details: [
      { slot: 'privateKey', labelKey: 'common:sshKeyForm.privateKey', type: 'hidden', multiline: true },
      { slot: 'recoveryPhrase', labelKey: 'security:lockScreen.recoveryPhrase', type: 'hidden', multiline: true },
    ],
    aliases: ['seed phrase'],
  },
  {
    id: 'driver-license',
    group: 'personal',
    icon: 'IdentificationCard',
    nameKey: 'common:customForm.presets.driverLicense',
    expiryLabelKey: 'shell:vaultItem.fieldExpires',
    initialFields: [
      { slot: 'fullName', labelKey: 'common:customForm.fields.fullName', type: 'text' },
      { slot: 'licenseNumber', labelKey: 'common:identityForm.licenseNumber', type: 'hidden' },
      { slot: 'issuer', labelKey: 'common:customForm.fields.issuer', type: 'text' },
    ],
    details: [
      { slot: 'dateOfBirth', labelKey: 'common:identityForm.birthDate', type: 'date' },
      { slot: 'licenseClass', labelKey: 'common:customForm.fields.class', type: 'text' },
    ],
    aliases: ['driving', 'permit'],
  },
  {
    id: 'medical-record',
    group: 'personal',
    icon: 'Heartbeat',
    nameKey: 'common:customForm.presets.medicalRecord',
    initialFields: [
      { slot: 'patient', labelKey: 'common:customForm.fields.patient', type: 'text' },
      { slot: 'recordNumber', labelKey: 'common:customForm.fields.recordNumber', type: 'hidden' },
    ],
    details: [
      { slot: 'conditions', labelKey: 'common:customForm.fields.conditions', type: 'hidden' },
      { slot: 'medications', labelKey: 'common:customForm.fields.medications', type: 'hidden' },
      { slot: 'doctor', labelKey: 'common:customForm.fields.doctor', type: 'text' },
      { slot: 'hospital', labelKey: 'common:customForm.fields.hospital', type: 'text' },
    ],
    aliases: ['health'],
  },
  {
    id: 'membership',
    group: 'personal',
    icon: 'IdentificationBadge',
    nameKey: 'common:customForm.presets.membership',
    expiryLabelKey: 'shell:vaultItem.fieldExpires',
    initialFields: [
      { slot: 'organization', labelKey: 'common:customForm.fields.organization', type: 'text' },
      { slot: 'memberId', labelKey: 'common:customForm.fields.memberId', type: 'hidden' },
      { slot: 'memberName', labelKey: 'common:customForm.fields.memberName', type: 'text' },
    ],
    details: [
      { slot: 'tier', labelKey: 'common:customForm.fields.tier', type: 'text' },
    ],
    aliases: ['club'],
  },
  {
    id: 'passport',
    group: 'personal',
    icon: 'IdentificationCard',
    nameKey: 'common:customForm.presets.passport',
    expiryLabelKey: 'shell:vaultItem.fieldExpires',
    initialFields: [
      { slot: 'fullName', labelKey: 'common:customForm.fields.fullName', type: 'text' },
      { slot: 'passportNumber', labelKey: 'common:identityForm.passportNumber', type: 'hidden' },
      { slot: 'country', labelKey: 'shell:contacts.country', type: 'text' },
    ],
    details: [
      { slot: 'dateOfBirth', labelKey: 'common:identityForm.birthDate', type: 'date' },
      { slot: 'issuingAuthority', labelKey: 'common:customForm.fields.issuingAuthority', type: 'text' },
    ],
    aliases: ['travel', 'id'],
  },
  {
    id: 'rewards',
    group: 'personal',
    icon: 'Gift',
    nameKey: 'common:customForm.presets.rewards',
    expiryLabelKey: 'shell:vaultItem.fieldExpires',
    initialFields: [
      { slot: 'program', labelKey: 'common:customForm.fields.program', type: 'text' },
      { slot: 'memberId', labelKey: 'common:customForm.fields.memberId', type: 'hidden' },
    ],
    details: [
      { slot: 'points', labelKey: 'common:customForm.fields.points', type: 'text' },
      { slot: 'tier', labelKey: 'common:customForm.fields.tier', type: 'text' },
    ],
    aliases: ['loyalty'],
  },
  {
    id: 'social-security',
    group: 'personal',
    icon: 'Fingerprint',
    nameKey: 'common:customForm.presets.socialSecurity',
    initialFields: [
      { slot: 'fullName', labelKey: 'common:customForm.fields.fullName', type: 'text' },
      { slot: 'number', labelKey: 'common:identityForm.ssn', type: 'hidden' },
      { slot: 'issuingCountry', labelKey: 'common:customForm.fields.issuingCountry', type: 'text' },
    ],
    details: [],
    aliases: ['ssn'],
  },
];

const PRESET_MAP: ReadonlyMap<string, CustomPresetDef> = new Map(CUSTOM_PRESETS.map((p) => [p.id, p]));

export const CUSTOM_PRESET_GROUPS: readonly CustomPresetGroup[] = ['technology', 'finance', 'personal'];

export const BLANK_CUSTOM_ALIASES: readonly string[] = ['other', 'blank', 'private', 'custom'];

export function isCustomPresetId(value: unknown): value is CustomPresetId {
  return typeof value === 'string' && PRESET_MAP.has(value);
}

export function customPresetById(id: string | undefined): CustomPresetDef | null {
  return id ? (PRESET_MAP.get(id) ?? null) : null;
}

// Only unambiguous slots belong in fixed inputs. Other clients may have
// renamed, retyped or duplicated rows. Keep their values and controls intact.
export function splitPresetFields<T extends LoginField>(presetId: string | undefined, fields: readonly T[]) {
  const preset = customPresetById(presetId);
  const fixed = new Set<T>();
  function rows(defs: readonly CustomSlotDef[] = []) {
    return defs.flatMap((def) => {
      const matches = fields.filter((field) => field.slot === def.slot);
      const field = matches[0];
      if (matches.length > 1 || (field && (field.type !== def.type || !field.label.trim()))) return [];
      if (field) fixed.add(field);
      return [{ def, field }];
    });
  }
  const primary = rows(preset?.initialFields);
  const details = rows(preset?.details);
  return { primary, details, extra: fields.filter((field) => !fixed.has(field)) };
}

// A cleared prompt is a draft, but a previously saved empty field still has an identity.
export function savedCustomFields(fields: LoginField[], original: readonly { id: string }[] = []) {
  const saved = new Set(original.map((field) => field.id));
  return fields.filter((f) => saved.has(f.id) || f.value || (!f.slot && f.label.trim()));
}

export function visibleCustomFields<T extends LoginField>(presetId: string | undefined, fields: readonly T[]) {
  const { primary, details, extra } = splitPresetFields(presetId, fields);
  const populated = ({ field }: typeof primary[number]) => field?.value ? [field] : [];
  return {
    primary: primary.flatMap(populated),
    details: details.flatMap(populated),
    extra: extra.filter((field) => field.value),
  };
}

export function customPresetIconName(presetId: string | undefined): CustomPresetIcon {
  return customPresetById(presetId)?.icon ?? 'SquaresFour';
}

export function customPresetBadgeKey(presetId: string | undefined): string {
  return customPresetById(presetId)?.nameKey ?? 'shell:vaultItem.badgeCustom';
}

/**
 * Resolve the single populated, still-hidden license key field on a Software
 * license item by its stable `licenseKey` slot. Returns null if missing,
 * renamed-out-of-hidden, empty, or ambiguous (duplicate `licenseKey` slots).
 */
export function singleLicenseKeyField(
  presetId: string | undefined,
  fields: readonly LoginField[],
): LoginField | null {
  if (presetId !== 'software-license') return null;
  const matching = fields.filter((f) => f.slot === 'licenseKey');
  if (matching.length !== 1) return null;
  const only = matching[0]!;
  if (only.type !== 'hidden' || !only.value) return null;
  return only;
}

/** Presets belonging to one picker group (excludes software-license which leads Start here). */
export function presetsInGroup(group: CustomPresetGroup): CustomPresetDef[] {
  return CUSTOM_PRESETS.filter((p) => p.group === group && p.id !== 'software-license');
}

/** Searchable text for one preset choice in the creation picker. */
export function presetPickerHaystack(preset: CustomPresetDef, t: (key: string) => string): string {
  const names = [
    t(preset.nameKey),
    ...preset.initialFields.map((s) => t(s.labelKey)),
    ...preset.details.map((s) => t(s.labelKey)),
    ...preset.aliases,
  ];
  if (preset.expiryLabelKey) names.push(t(preset.expiryLabelKey));
  if (preset.websiteLabelKey) names.push(t(preset.websiteLabelKey));
  return names.join(' ').toLowerCase();
}
