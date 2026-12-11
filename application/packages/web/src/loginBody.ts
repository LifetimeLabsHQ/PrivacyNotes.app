/**
 * The body of a login item: one JSON object in the note body.
 */
import { parseSitePasskey, type SitePasskey } from '@notes/shared';
import { storedVaultKeys } from './vaultBody';
import type { VaultFilter } from './views';
import { isReusedLogin, isWeakLogin, type LoginToRate } from './passwordStrength';
import { isLeakedLogin } from './passwordLeaks';
import { toLocalIso } from './localDate';
import { vaultExpiryDay, vaultExpiryStatus } from './vaultExpiry';

/* ────────────────────────────────────────────────────────────────
 * LoginData - the JSON blob in the body of login-type notes: url, username,
 * password, freeform notes, totp (the raw authenticator key/URI as pasted,
 * never canonicalized) and the site passkeys the extension saved. The note's
 * `title` is the display name, auto-derived from the URL domain when empty.
 * ──────────────────────────────────────────────────────────────── */
export interface LoginData {
  url: string;
  username: string;
  password: string;
  totp: string;
  notes: string;
  /** Site passkeys, each checked by `parseSitePasskey`; a malformed entry is
   *  left out. */
  passkeys: SitePasskey[];
}

/** What a writer hands `serializeLoginBody`. A writer that leaves `passkeys`
 *  out (an importer, the extension's v1 login) keeps the stored ones. */
export type LoginInput = Omit<LoginData, 'passkeys'> & { passkeys?: SitePasskey[] };

/** The passkeys of a parsed body: the valid ones, and the raw entries that
 *  are not (a newer version's shape), which a save carries back unchanged. */
function passkeyEntries(raw: unknown): { valid: SitePasskey[]; other: unknown[] } {
  const out = { valid: [] as SitePasskey[], other: [] as unknown[] };
  if (!Array.isArray(raw)) return out;
  for (const entry of raw) {
    const p = parseSitePasskey(entry);
    if (p) out.valid.push(p);
    else out.other.push(entry);
  }
  return out;
}

export function parseLoginBody(body: string): LoginData {
  try {
    const parsed = JSON.parse(body);
    return {
      url: typeof parsed.url === 'string' ? parsed.url : '',
      username: typeof parsed.username === 'string' ? parsed.username : '',
      password: typeof parsed.password === 'string' ? parsed.password : '',
      totp: typeof parsed.totp === 'string' ? parsed.totp : '',
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
      passkeys: passkeyEntries(parsed?.passkeys).valid,
    };
  } catch {
    return { url: '', username: '', password: '', totp: '', notes: '', passkeys: [] };
  }
}

/**
 * `previous` is the stored body; keys a newer version wrote in it are kept.
 * The `passkeys` key is written only when the login holds one, so a login
 * without passkeys keeps its exact body. An entry this version cannot read
 * stays as it is.
 */
export function serializeLoginBody(data: LoginInput, previous = ''): string {
  const { passkeys: stored, ...rest } = storedVaultKeys(previous);
  const kept = passkeyEntries(stored);
  const passkeys: unknown[] = [...(data.passkeys ?? kept.valid), ...kept.other];
  return JSON.stringify({
    ...rest,
    url: data.url,
    username: data.username,
    password: data.password,
    totp: data.totp,
    notes: data.notes,
    ...(passkeys.length ? { passkeys } : {}),
  });
}

/**
 * The persona a login links to: `personaId` in the body, or null. Every
 * serializer keeps body keys it does not name, so the link survives saves
 * by older versions.
 */
export function loginPersonaId(body: string): string | null {
  const id = storedVaultKeys(body).personaId;
  return typeof id === 'string' && id ? id : null;
}

/** The body with `personaId` set to `id`, or removed for null; nothing else changes. */
export function withLoginPersona(body: string, id: string | null): string {
  const data = storedVaultKeys(body);
  if (id) data.personaId = id;
  else delete data.personaId;
  return JSON.stringify(data);
}

/**
 * Whether a login holds a site passkey. The text check first, so the list
 * parses only the bodies that name the key.
 */
export function loginHasPasskey(note: { type?: string; body: string }): boolean {
  if (note.type !== 'login' || !note.body.includes('"passkeys"')) return false;
  return parseLoginBody(note.body).passkeys.length > 0;
}

/** What the Vault's filter reads of a note: `id` and `updatedAt` find its
 *  password rating, `trackers` a login's or key's expiration day. */
type VaultNote = { id?: string; updatedAt?: string; type?: string; body: string; trackers?: Record<string, unknown> };

/** A vault item whose expiration day has passed (not today's), as its row's
 *  Expired chip says. */
function isExpiredItem(note: VaultNote): boolean {
  const day = note.type ? vaultExpiryDay({ type: note.type, body: note.body, trackers: note.trackers }) : null;
  return !!day && vaultExpiryStatus(day, toLocalIso(new Date())).state === 'expired';
}

/** The note types the Vault lists. */
const VAULT_TYPES = new Set(['login', 'card', 'ssh-key', 'identity', 'wifi', 'persona']);

/**
 * Whether a vault item passes the kind filter. `passkey` is a login that
 * holds one, so every place that compares the filter with a note asks here
 * and the filter never resets to All for a login with a passkey.
 */
export function matchesVaultFilter(filter: VaultFilter, note: VaultNote, gated = false): boolean {
  if (!VAULT_TYPES.has(note.type ?? '')) return false;
  if (filter === 'all') return true;
  // A login behind the PIN keeps its body to itself, the passkey included.
  if (filter === 'passkey') return !gated && loginHasPasskey(note);
  // Rated ahead by `rateVaultLogins`; a gated login is never rated.
  if (filter === 'weak') return !gated && note.type === 'login' && isWeakLogin(note);
  if (filter === 'leaked') return !gated && note.type === 'login' && isLeakedLogin(note);
  if (filter === 'reused') return !gated && note.type === 'login' && isReusedLogin(note);
  // A row behind the PIN hides its Expired chip, so the filter leaves it out too.
  if (filter === 'expired') return !gated && isExpiredItem(note);
  return note.type === filter;
}

/** The count of each kind chip, from the list the Vault filters; `gated` names
 *  the items behind the PIN right now. */
export function vaultKindCounts<N extends VaultNote>(
  notes: readonly N[],
  gated: (n: N) => boolean = () => false,
): Record<VaultFilter, number> {
  const out: Record<VaultFilter, number> = { all: 0, login: 0, passkey: 0, card: 0, identity: 0, 'ssh-key': 0, wifi: 0, persona: 0, weak: 0, leaked: 0, reused: 0, expired: 0 };
  for (const n of notes) {
    if (!VAULT_TYPES.has(n.type ?? '')) continue;
    out.all += 1;
    out[n.type as 'login' | 'card' | 'identity' | 'ssh-key' | 'wifi' | 'persona'] += 1;
    if (matchesVaultFilter('passkey', n, gated(n))) out.passkey += 1;
    if (matchesVaultFilter('weak', n, gated(n))) out.weak += 1;
    if (matchesVaultFilter('leaked', n, gated(n))) out.leaked += 1;
    if (matchesVaultFilter('reused', n, gated(n))) out.reused += 1;
    if (matchesVaultFilter('expired', n, gated(n))) out.expired += 1;
  }
  return out;
}

/** The logins to rate for the Weak passwords filter and the Vault score:
 *  each login with a password, never one `gated` names (behind the PIN). */
export function loginsToRate(notes: readonly { id: string; updatedAt: string; type?: string; body: string }[], gated: (id: string) => boolean): LoginToRate[] {
  const out: LoginToRate[] = [];
  for (const n of notes) {
    if (n.type !== 'login' || gated(n.id)) continue;
    const d = parseLoginBody(n.body);
    if (d.password) out.push({ id: n.id, updatedAt: n.updatedAt, password: d.password, username: d.username, url: d.url });
  }
  return out;
}
