/**
 * A login's custom fields and extra websites live in the note's encrypted
 * `trackers` map under `login`, not the body: every installed client rewrites
 * a login body from five named keys, dropping any other, but carries `trackers`.
 */

import { isSignInProvider, type SignInProvider } from '@notes/shared';
import { COLON_SCHEME_RE } from './favicon';
import { isRecord } from './isRecord';

export { SIGN_IN_GROUPS, type SignInProvider } from '@notes/shared';

export interface LoginField {
  id: string;
  label: string;
  value: string;
  type: string;
  /** Optional stable preset role on Custom items, independent of id, label and order. */
  slot?: string;
}

export const SIGN_IN_NAMES: Record<SignInProvider, string> = {
  google: 'Google', apple: 'Apple', microsoft: 'Microsoft', github: 'GitHub', facebook: 'Facebook', x: 'X', linkedin: 'LinkedIn', amazon: 'Amazon', yahoo: 'Yahoo',
  gitlab: 'GitLab', slack: 'Slack', discord: 'Discord', okta: 'Okta',
  wechat: 'WeChat', qq: 'QQ', weibo: 'Weibo', alipay: 'Alipay',
  yandex: 'Yandex', vk: 'VK', mailru: 'Mail.ru',
  kakao: 'Kakao', naver: 'Naver', line: 'LINE',
  telegram: 'Telegram', twitch: 'Twitch', steam: 'Steam', paypal: 'PayPal', spotify: 'Spotify',
};

export interface LoginExtras {
  /** Usernames or emails after the first, which stays `body.username` for every client. */
  extraUsernames?: string[];
  /** Websites after the first, which stays `body.url` for every client. */
  extraUrls: string[];
  fields: LoginField[];
  /** "Signed in with". Absent: a writer that does not set it keeps the
   *  stored one; null clears it. */
  signIn?: SignInProvider | null;
}

/** Custom fields stored on a card (`trackers.card`), SSH key (`trackers.ssh`), identity (`trackers.identity`), Wi-Fi (`trackers.wifi`), persona (`trackers.persona`), or custom item (`trackers.custom`). */
export interface VaultFieldExtras {
  fields: LoginField[];
}

const EMPTY_LOGIN_EXTRAS: LoginExtras = { extraUsernames: [], extraUrls: [], fields: [] };
const EMPTY_FIELD_EXTRAS: VaultFieldExtras = { fields: [] };

/** Read the extras from a stored `trackers.login` value. Anything malformed
 *  reads as absent rather than throwing. */
function parseLoginExtras(raw: unknown): LoginExtras {
  if (!isRecord(raw)) return EMPTY_LOGIN_EXTRAS;
  const extraUsernames = Array.isArray(raw.extraUsernames)
    ? raw.extraUsernames.filter((u): u is string => typeof u === 'string')
    : [];
  const extraUrls = Array.isArray(raw.extraUrls)
    ? raw.extraUrls.filter((u): u is string => typeof u === 'string')
    : [];
  const signIn = loginProviderOf(raw);
  return { extraUsernames, extraUrls, fields: parseFieldList(raw.fields), ...(signIn ? { signIn } : {}) };
}

function parseVaultFieldExtras(raw: unknown): VaultFieldExtras {
  if (!isRecord(raw)) return EMPTY_FIELD_EXTRAS;
  return { fields: parseFieldList(raw.fields) };
}

/** The well-formed fields of a stored list; a malformed entry is dropped. */
export function parseFieldList(raw: unknown): LoginField[] {
  if (!Array.isArray(raw)) return [];
  const out: LoginField[] = [];
  for (const f of raw) {
    if (
      !isRecord(f) ||
      typeof f.id !== 'string' ||
      typeof f.label !== 'string' ||
      typeof f.value !== 'string' ||
      typeof f.type !== 'string'
    ) continue;
    if (f.slot === undefined || (typeof f.slot === 'string' && f.slot.length > 0 && f.slot.length <= 64)) {
      out.push(f as unknown as LoginField);
    } else {
      const { slot: _badSlot, ...rest } = f;
      out.push(rest as unknown as LoginField);
    }
  }
  return out;
}

export function loginExtrasOf(trackers: Record<string, unknown> | undefined): LoginExtras {
  return parseLoginExtras(trackers?.login);
}

export function vaultExtrasOf(type: string, trackers: Record<string, unknown> | undefined): LoginExtras {
  if (type === 'login') return loginExtrasOf(trackers);
  if (type === 'card') return { extraUsernames: [], extraUrls: [], fields: cardExtrasOf(trackers).fields };
  if (type === 'ssh-key') return { extraUsernames: [], extraUrls: [], fields: sshExtrasOf(trackers).fields };
  if (type === 'identity') return { extraUsernames: [], extraUrls: [], fields: identityExtrasOf(trackers).fields };
  if (type === 'wifi') return { extraUsernames: [], extraUrls: [], fields: wifiExtrasOf(trackers).fields };
  if (type === 'persona') return { extraUsernames: [], extraUrls: [], fields: personaExtrasOf(trackers).fields };
  if (type === 'custom') return { extraUsernames: [], extraUrls: [], fields: customExtrasOf(trackers).fields };
  return { extraUsernames: [], extraUrls: [], fields: [] };
}

export function hasLoginExtras(e: LoginExtras): boolean {
  return (e.extraUsernames?.length ?? 0) > 0 || e.extraUrls.length > 0 || e.fields.length > 0 || Boolean(e.signIn);
}

export function loginProviderOf(login: unknown): SignInProvider | null {
  return isRecord(login) && isSignInProvider(login.signIn) ? login.signIn : null;
}

/** The field types a value is shown unmasked and indexed for. Every other type,
 *  including one a newer client may add, is hidden. Vault forms write `text`,
 *  `date`, `hidden`, and (on logins) `question`; contacts (`contactBody.ts`)
 *  also write `number` and `yesno`. */
const PUBLIC_FIELD_TYPES = new Set(['text', 'number', 'yesno', 'date']);

/** Whether a field's value may be shown unmasked and indexed. */
export function isPublicField(f: LoginField): boolean {
  return PUBLIC_FIELD_TYPES.has(f.type);
}

export function newLoginField(type: string, label = '', value = '', slot?: string): LoginField {
  return slot ? { id: crypto.randomUUID(), label, value, type, slot } : { id: crypto.randomUUID(), label, value, type };
}

/** Move a custom field from one index to another; no-op returns the same array. */
export function moveField<T>(fields: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= fields.length || to < 0 || to >= fields.length) {
    return fields as T[];
  }
  const next = fields.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** Reorder a custom field before or after `overId`; a no-op returns the same array. */
export function reorderField<T extends { id: string }>(
  fields: readonly T[],
  id: string,
  overId: string,
  place: 'before' | 'after',
): T[] {
  const from = fields.findIndex((f) => f.id === id);
  if (from === -1) return fields as T[];
  const rest = fields.filter((f) => f.id !== id);
  const overIndex = rest.findIndex((f) => f.id === overId);
  if (overIndex === -1) return fields as T[];
  const to = overIndex + (place === 'after' ? 1 : 0);
  return moveField(fields, from, to);
}

/**
 * The tracker map with `login` set to these extras, keeping every other key
 * and any property of the stored login object this build does not model
 * (and the stored `signIn` when the extras leave it out). Empty extras
 * remove the key.
 */
export function withLoginExtras(
  trackers: Record<string, unknown> | undefined,
  extras: LoginExtras,
): Record<string, unknown> {
  const { login: prev, ...rest } = trackers ?? {};
  const signIn = 'signIn' in extras ? extras.signIn : loginProviderOf(prev);
  const extraUsernames = 'extraUsernames' in extras
    ? (extras.extraUsernames ?? [])
    : parseLoginExtras(prev).extraUsernames ?? [];
  if (!extraUsernames.length && !extras.extraUrls.length && !extras.fields.length && !signIn) return rest;
  const { signIn: _stored, extraUsernames: _storedUsers, ...carried } = isRecord(prev) ? prev : {};
  return {
    ...rest,
    login: {
      ...carried,
      ...(extraUsernames.length ? { extraUsernames } : {}),
      extraUrls: extras.extraUrls,
      fields: extras.fields,
      ...(signIn ? { signIn } : {}),
    },
  };
}

/**
 * Merge concurrent edits: fields union by id (local wins conflicts); usernames
 * and websites union as sets so a credential is never silently dropped.
 */
export function mergeLoginExtras(local: unknown, remote: unknown): unknown {
  if (!isRecord(local)) return remote;
  if (!isRecord(remote)) return local;
  const l = parseLoginExtras(local);
  const r = parseLoginExtras(remote);
  const byId = new Map<string, LoginField>();
  for (const f of [...r.fields, ...l.fields]) byId.set(f.id, f);
  const extraUsernames = [...new Set([...(r.extraUsernames ?? []), ...(l.extraUsernames ?? [])])];
  return {
    ...remote,
    ...local,
    ...(extraUsernames.length ? { extraUsernames } : {}),
    extraUrls: [...new Set([...r.extraUrls, ...l.extraUrls])],
    fields: [...byId.values()],
  };
}

function fieldExtrasFor(key: 'card' | 'ssh' | 'identity' | 'wifi' | 'persona' | 'custom') {
  function read(trackers: Record<string, unknown> | undefined): VaultFieldExtras {
    return parseVaultFieldExtras(trackers?.[key]);
  }

  function withVaultFieldExtras(trackers: Record<string, unknown> | undefined, extras: VaultFieldExtras): Record<string, unknown> {
    const next = { ...trackers };
    const prev = next[key];
    if (extras.fields.length === 0) {
      delete next[key];
      return next;
    }
    const carried = isRecord(prev) ? prev : {};
    next[key] = { ...carried, fields: extras.fields };
    return next;
  }

  return { read, write: withVaultFieldExtras };
}

function hasVaultFieldExtras(e: VaultFieldExtras): boolean {
  return e.fields.length > 0;
}

function mergeVaultFieldExtras(local: unknown, remote: unknown): unknown {
  if (!isRecord(local)) return remote;
  if (!isRecord(remote)) return local;
  const l = parseVaultFieldExtras(local);
  const r = parseVaultFieldExtras(remote);
  const byId = new Map<string, LoginField>();
  for (const f of [...r.fields, ...l.fields]) byId.set(f.id, f);
  return {
    ...remote,
    ...local,
    fields: [...byId.values()],
  };
}

export const { read: cardExtrasOf, write: withCardExtras } = fieldExtrasFor('card');
export const { read: sshExtrasOf, write: withSshExtras } = fieldExtrasFor('ssh');
export const { read: identityExtrasOf, write: withIdentityExtras } = fieldExtrasFor('identity');
export const { read: wifiExtrasOf, write: withWifiExtras } = fieldExtrasFor('wifi');

/** A persona's custom fields, its security questions among them. */
export const { read: personaExtrasOf, write: withPersonaExtras } = fieldExtrasFor('persona');

/** A custom Vault item's ordered fields (`trackers.custom.fields`). */
export const { read: customExtrasOf, write: withCustomExtras } = fieldExtrasFor('custom');

export {
  hasVaultFieldExtras as hasCardExtras,
  hasVaultFieldExtras as hasSshExtras,
  hasVaultFieldExtras as hasIdentityExtras,
  mergeVaultFieldExtras as mergeCardExtras,
  mergeVaultFieldExtras as mergeSshExtras,
  mergeVaultFieldExtras as mergeIdentityExtras,
  mergeVaultFieldExtras as mergeWifiExtras,
  mergeVaultFieldExtras as mergePersonaExtras,
  mergeVaultFieldExtras as mergeCustomExtras,
};

/** The address to open for a stored website, or null when it is not a web
 *  address (an app scheme such as `androidapp://`, userinfo, or anything malformed). */
export function webHref(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  if (COLON_SCHEME_RE.test(s)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s);
  if (hasScheme && !/^https?:\/\//i.test(s)) return null;
  const href = hasScheme ? s : `https://${s}`;
  try {
    const u = new URL(href);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    // Explicit http(s):// allows LAN hostnames (https://nas:8443) and IPv6 literals (http://[::1]:5173).
    if (hasScheme) return u.hostname ? href : null;
    return u.hostname.includes('.') || u.hostname === 'localhost' ? href : null;
  } catch {
    return null;
  }
}

/** `https:`, or this computer itself. */
export function secure(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  } catch {
    return false;
  }
}

/** True when `url` is plaintext HTTP outside localhost/loopback. */
export function isInsecureHttp(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && !secure(url);
  } catch {
    return false;
  }
}

/** Checks on what is saved locally. A provider or an app-only login does
 *  not tell us anything about a website's second factor. */
export function loginHealth(login: {
  urls: readonly string[];
  password: string;
  totp: string;
  signIn?: SignInProvider | null;
  passkeys?: readonly unknown[];
}) {
  return {
    http: login.urls.some(isInsecureHttp),
    noCode: !!login.password && !login.signIn && !login.totp?.trim() && !login.passkeys?.length && login.urls.some(webHref),
  };
}
