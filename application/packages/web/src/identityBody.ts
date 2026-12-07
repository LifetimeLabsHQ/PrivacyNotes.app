/**
 * The identity's stored body: the JSON blob an identity-type Vault note keeps,
 * its parser, its serializer, and shared formatting helpers. Split from
 * IdentityForm.tsx so the browser extension, importers, export, and search
 * all read and format identities from one single source of truth.
 */
import { storedVaultKeys } from './vaultBody';

/* ────────────────────────────────────────────────────────────────
 * IdentityData - the JSON blob stored in the note body for identity-type
 * Vault notes. Covers all 18 Bitwarden identity fields plus birthDate
 * (imported from 1Password, Proton Pass, Dashlane, and Enpass), suffix and
 * jobTitle (the fields a contact has and a web form asks for), and notes.
 * The note's `title` field serves as the display name (e.g. "Personal ID")
 * and is auto-derived from the full name, email, or company when empty.
 * ──────────────────────────────────────────────────────────────── */
export interface IdentityData {
  // Personal details
  title: string;
  firstName: string;
  middleName: string;
  lastName: string;
  suffix: string;
  birthDate: string;
  username: string;
  company: string;
  jobTitle: string;
  // Identification
  ssn: string;
  passportNumber: string;
  licenseNumber: string;
  // Contact
  email: string;
  phone: string;
  // Address
  address1: string;
  address2: string;
  address3: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  // Freeform notes
  notes: string;
}

/** Standard honorific titles offered in the Title select (matches Bitwarden). */
export const IDENTITY_TITLES = ['Mr', 'Mrs', 'Ms', 'Mx', 'Dr'] as const;

export function emptyIdentityData(): IdentityData {
  return {
    title: '',
    firstName: '',
    middleName: '',
    lastName: '',
    suffix: '',
    birthDate: '',
    username: '',
    company: '',
    jobTitle: '',
    ssn: '',
    passportNumber: '',
    licenseNumber: '',
    email: '',
    phone: '',
    address1: '',
    address2: '',
    address3: '',
    city: '',
    state: '',
    postalCode: '',
    country: '',
    notes: '',
  };
}

export function parseIdentityBody(body: string): IdentityData {
  const empty = emptyIdentityData();
  try {
    const p = JSON.parse(body);
    if (!p || typeof p !== 'object' || Array.isArray(p)) return empty;
    const str = (k: keyof IdentityData) => (typeof p[k] === 'string' ? (p[k] as string) : '');
    return {
      title: str('title'),
      firstName: str('firstName'),
      middleName: str('middleName'),
      lastName: str('lastName'),
      suffix: str('suffix'),
      birthDate: str('birthDate'),
      username: str('username'),
      company: str('company'),
      jobTitle: str('jobTitle'),
      ssn: str('ssn'),
      passportNumber: str('passportNumber'),
      licenseNumber: str('licenseNumber'),
      email: str('email'),
      phone: str('phone'),
      address1: str('address1'),
      address2: str('address2'),
      address3: str('address3'),
      city: str('city'),
      state: str('state'),
      postalCode: str('postalCode'),
      country: str('country'),
      notes: str('notes'),
    };
  } catch {
    return empty;
  }
}

/** `previous` is the stored body; keys a newer version wrote in it are kept. */
export function serializeIdentityBody(data: Partial<IdentityData>, previous = ''): string {
  return JSON.stringify({
    ...storedVaultKeys(previous),
    ...emptyIdentityData(),
    ...data,
  });
}

/** Full display name assembled from title + first + middle + last + suffix. */
export function identityFullName(data: Pick<IdentityData, 'title' | 'firstName' | 'middleName' | 'lastName'> & { suffix?: string }): string {
  return [data.title, data.firstName, data.middleName, data.lastName, data.suffix ?? '']
    .map((s) => s.trim())
    .filter(Boolean)
    .join(' ');
}

/** Formatted postal address lines, omitting empty parts. */
export function identityAddressLines(
  data: Pick<IdentityData, 'address1' | 'address2' | 'address3' | 'city' | 'state' | 'postalCode' | 'country'>,
): string[] {
  const lines: string[] = [];
  for (const line of [data.address1, data.address2, data.address3]) {
    const t = line.trim();
    if (t) lines.push(t);
  }
  const cityState = [data.city.trim(), data.state.trim()].filter(Boolean).join(', ');
  const locality = [cityState, data.postalCode.trim()].filter(Boolean).join(' ');
  if (locality) lines.push(locality);
  const country = data.country.trim();
  if (country) lines.push(country);
  return lines;
}

/** Multi-line postal address string ready for one-click copy. */
export function identityAddressText(
  data: Pick<IdentityData, 'address1' | 'address2' | 'address3' | 'city' | 'state' | 'postalCode' | 'country'>,
): string {
  return identityAddressLines(data).join('\n');
}

/** Auto-derive a display title when the user leaves the item name blank. */
export function deriveIdentityTitle(
  data: Pick<IdentityData, 'title' | 'firstName' | 'middleName' | 'lastName' | 'email' | 'company' | 'username'>,
): string {
  const name = [data.firstName, data.middleName, data.lastName].map((s) => s.trim()).filter(Boolean).join(' ');
  if (name) return name;
  if (data.email.trim()) return data.email.trim();
  if (data.company.trim()) return data.company.trim();
  if (data.username.trim()) return data.username.trim();
  return '';
}

/** Subtitle shown under the item name in Vault lists (app + extension). */
export function identitySubtitle(
  data: Pick<IdentityData, 'title' | 'firstName' | 'middleName' | 'lastName' | 'email' | 'phone' | 'company' | 'username'>,
  itemTitle = '',
): string {
  const cleanTitle = itemTitle.trim().toLowerCase();
  const candidates = [
    identityFullName(data),
    data.email.trim(),
    data.company.trim(),
    data.phone.trim(),
    data.username.trim(),
  ].filter(Boolean);
  return candidates.find((c) => c.toLowerCase() !== cleanTitle) ?? candidates[0] ?? '';
}

/** "Save as contact" is offered on a saved identity that holds something. */
export function canSaveIdentityAsContact(n: { type: string; body: string }): boolean {
  return n.type === 'identity' && identityHasContent(parseIdentityBody(n.body));
}

/** True when at least one identity field or note has non-whitespace text. */
export function identityHasContent(data: IdentityData): boolean {
  return Object.values(data).some((v) => typeof v === 'string' && v.trim().length > 0);
}

/** Non-secret searchable text for an identity (excludes SSN and passport number). */
export function identitySearchText(data: IdentityData): string {
  return [
    data.title,
    data.firstName,
    data.middleName,
    data.lastName,
    data.birthDate,
    data.suffix,
    data.username,
    data.company,
    data.jobTitle,
    data.licenseNumber,
    data.email,
    data.phone,
    data.address1,
    data.address2,
    data.address3,
    data.city,
    data.state,
    data.postalCode,
    data.country,
    data.notes,
  ].filter(Boolean).join('\n');
}
