/**
 * Maps pure custom preset icon names (`customPresets.ts`) onto Phosphor
 * components from `icons.tsx`. Kept separate from `customPresets.ts` so the
 * preset table stays pure and shareable with the browser extension.
 */
import {
  Calendar, Globe, Hash, Key, Lock, MapPin, Shield, Tag, User, UsersThree, TextAa,
  Bank,
  Certificate,
  Code,
  Database,
  Fingerprint,
  Gift,
  HardDrives,
  Heartbeat,
  IdentificationBadge,
  IdentificationCard,
  PlusSquare,
  SquaresFour,
  Wallet,
  type Icon,
} from './icons';
import { customPresetIconName, type CustomPresetIcon } from './customPresets';

const CUSTOM_PRESET_ICONS: Record<CustomPresetIcon, Icon> = {
  PlusSquare,
  SquaresFour,
  Certificate,
  Code,
  Database,
  HardDrives,
  Bank,
  Wallet,
  IdentificationCard,
  Heartbeat,
  IdentificationBadge,
  Gift,
  Fingerprint,
};

export function customPresetGlyph(presetId: string | undefined): Icon {
  return CUSTOM_PRESET_ICONS[customPresetIconName(presetId)];
}

const SLOT_ICONS: Record<string, Icon> = {
  licenseKey: Key, licensedTo: User, orderNumber: Hash, purchased: Calendar, seats: UsersThree,
  apiKey: Key, secret: Lock, permissions: Shield, endpoint: Globe, host: Globe, port: Hash,
  username: User, password: Lock, databaseName: Database, databaseType: Database,
  hostname: HardDrives, ipAddress: Globe, operatingSystem: HardDrives, bank: Bank,
  accountHolder: User, accountNumber: Hash, routingNumber: Bank, iban: Bank, swiftBic: Bank,
  network: Globe, address: Wallet, privateKey: Key, recoveryPhrase: Lock, fullName: User,
  licenseNumber: IdentificationCard, issuer: MapPin, dateOfBirth: Calendar, patient: User,
  recordNumber: Hash, conditions: Heartbeat, medications: Heartbeat, doctor: User, hospital: Heartbeat,
  organization: IdentificationBadge, memberId: IdentificationBadge, memberName: User,
  passportNumber: IdentificationCard, country: Globe, issuingAuthority: IdentificationCard,
  program: Gift, points: Gift, number: Fingerprint, issuingCountry: Globe,
};

export function customFieldGlyph(slot: string | undefined, type: string): Icon {
  if (slot && Object.hasOwn(SLOT_ICONS, slot)) return SLOT_ICONS[slot]!;
  if (type === 'hidden') return Lock;
  if (type === 'date') return Calendar;
  return slot ? Tag : TextAa;
}
