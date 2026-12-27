/**
 * The persona's stored body: the JSON a persona-type Vault note keeps, its
 * parser, its serializer, and the helpers that format it. A persona is a
 * made-up person to sign up with; every value here is made up.
 */
import { storedVaultKeys } from './vaultBody';
import { addressLines, familyNameFirst } from './persona/addressFormat';

/** The avatar's drawing styles. A new look is a new style, never a change to
 *  an old one (spec section 7.2). */
export const AVATAR_COLLECTIONS = {
  studio: ['arcade', 'wildlife', 'carnival', 'droid', 'vista', 'cosmos', 'icons', 'facet', 'monogram'],
  classic: ['pixel', 'critter', 'mask', 'bot', 'landscape', 'orbit', 'icons', 'prism', 'initials'],
} as const;
export type AvatarStyle = (typeof AVATAR_COLLECTIONS)[keyof typeof AVATAR_COLLECTIONS][number];
/** Both collections offer the same theme icons. Count them only once when rolling. */
export const AVATAR_STYLES: readonly AvatarStyle[] = [...new Set([...AVATAR_COLLECTIONS.classic, ...AVATAR_COLLECTIONS.studio])];

/** The largest drawing number an avatar stores. */
export const AVATAR_N_MAX = 2147483647;

export interface PersonaData {
  // Basics
  firstName: string;
  lastName: string;
  displayName: string;
  gender: string;
  /** YYYY-MM-DD, as an identity stores it. */
  birthDate: string;
  // Account
  username: string;
  /** The part before @ (or before + for plus addressing). */
  emailHandle: string;
  /** The full address as rolled; the person may type over it. */
  email: string;
  pin: string;
  phone: string;
  // Address
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  // Profile
  occupation: string;
  company: string;
  language: string;
  favoriteColor: string;
  hobby: string;
  bio: string;
  // Picture: drawn from these on the device (`icon` pins `icons` style across theme additions)
  avatar: { style: AvatarStyle; n: number; icon?: string };
  notes: string;
}

const STRING_KEYS = [
  'firstName', 'lastName', 'displayName', 'gender', 'birthDate',
  'username', 'emailHandle', 'email', 'pin', 'phone',
  'street', 'city', 'state', 'postalCode', 'country',
  'occupation', 'company', 'language', 'favoriteColor', 'hobby', 'bio',
  'notes',
] as const satisfies readonly (keyof PersonaData)[];

const DEFAULT_AVATAR = { style: 'initials', n: 0 } as const;

export function emptyPersonaData(): PersonaData {
  return {
    firstName: '', lastName: '', displayName: '', gender: '', birthDate: '',
    username: '', emailHandle: '', email: '', pin: '', phone: '',
    street: '', city: '', state: '', postalCode: '', country: 'US',
    occupation: '', company: '', language: '', favoriteColor: '', hobby: '', bio: '',
    avatar: { ...DEFAULT_AVATAR },
    notes: '',
  };
}

/** A stored avatar, or the default when its style is unknown or its number
 *  is not a whole number from 0 to AVATAR_N_MAX. */
function readAvatar(raw: unknown): PersonaData['avatar'] {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_AVATAR };
  const { style, n, icon } = raw as { style?: unknown; n?: unknown; icon?: unknown };
  if (typeof style !== 'string' || !(AVATAR_STYLES as readonly string[]).includes(style)) return { ...DEFAULT_AVATAR };
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > AVATAR_N_MAX) return { ...DEFAULT_AVATAR };
  const pinnedIcon = style === 'icons' && typeof icon === 'string' && /^[a-z0-9]{12}$/.test(icon) ? icon : undefined;
  return pinnedIcon ? { style: style as AvatarStyle, n, icon: pinnedIcon } : { style: style as AvatarStyle, n };
}

export function parsePersonaBody(body: string): PersonaData {
  const empty = emptyPersonaData();
  try {
    const p: unknown = JSON.parse(body);
    if (!p || typeof p !== 'object' || Array.isArray(p)) return empty;
    const rec = p as Record<string, unknown>;
    const out = { ...empty, avatar: readAvatar(rec.avatar) };
    for (const k of STRING_KEYS) {
      const v = rec[k];
      if (typeof v === 'string') out[k] = v;
      else if (k !== 'country') out[k] = '';
    }
    return out;
  } catch {
    return empty;
  }
}

/**
 * `previous` is the stored body. Only the fields in `data` change; every
 * other stored key stays, a newer version's among them. A value this build
 * reads as a fallback (an unknown avatar style) is never written back over
 * the stored one. Callers pass only the fields they change.
 */
export function serializePersonaBody(data: Partial<PersonaData>, previous = ''): string {
  return JSON.stringify({
    ...emptyPersonaData(),
    ...storedVaultKeys(previous),
    ...data,
  });
}

export function personaFullName(d: Pick<PersonaData, 'firstName' | 'lastName'> & { country?: string }): string {
  const parts = [d.firstName, d.lastName].map((s) => s.trim()).filter(Boolean);
  // Hungary writes the family name first (section 16.3).
  return (d.country && familyNameFirst(d.country) ? parts.reverse() : parts).join(' ');
}

type AddressPart = Pick<PersonaData, 'street' | 'city' | 'state' | 'postalCode' | 'country'>;

/** The postal address as lines in the country's order, empty parts left out,
 *  the country by name in the given language (section 16.5). */
export function personaAddressLines(d: AddressPart, locale?: string): string[] {
  // A country alone is no address: the view leaves the group out, as it leaves an empty one.
  if (![d.street, d.city, d.state, d.postalCode].some((x) => x.trim())) return [];
  return addressLines(d, locale);
}

/** The address as one multi-line string, for one copy. */
export function personaAddressText(d: AddressPart, locale?: string): string {
  return personaAddressLines(d, locale).join('\n');
}

/** The title a persona takes while the person has not typed one. */
export function derivePersonaTitle(d: Pick<PersonaData, 'firstName' | 'lastName' | 'displayName' | 'username' | 'email'>): string {
  return personaFullName(d) || d.displayName.trim() || d.username.trim() || d.email.trim() || '';
}

/** The line under the title in Vault lists. */
export function personaSubtitle(d: PersonaData, itemTitle = ''): string {
  const clean = itemTitle.trim().toLowerCase();
  const place = [d.city.trim(), d.state.trim()].filter(Boolean).join(', ');
  const candidates = [d.email.trim(), d.username.trim(), place].filter(Boolean);
  return candidates.find((c) => c.toLowerCase() !== clean) ?? candidates[0] ?? '';
}

/** True when any field holds text. The country is set on every new body, so
 *  it alone is no content. */
export function personaHasContent(d: PersonaData): boolean {
  return STRING_KEYS.some((k) => k !== 'country' && d[k].trim().length > 0);
}

/** The text search may hold. Never the PIN or country (spec section 4.3). */
export function personaSearchText(d: PersonaData): string {
  return [
    d.firstName,
    d.lastName,
    d.displayName,
    d.username,
    d.email,
    d.phone,
    d.street,
    d.city,
    d.state,
    d.postalCode,
    d.occupation,
    d.company,
    d.hobby,
    d.bio,
    d.notes,
  ].filter(Boolean).join('\n');
}
