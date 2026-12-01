/**
 * A login's custom fields and additional websites.
 *
 * They live in the note's encrypted `trackers` map under `login`, not in the
 * body: every installed client rewrites a login body from five named keys and
 * would drop any other key on its next save, while it carries the `trackers`
 * map through unchanged. The first website stays `body.url`, which every
 * client already reads.
 *
 * Only a field whose type is in `PUBLIC_FIELD_TYPES` is public (searchable,
 * shown unmasked). Every other type, including one a newer client may add, is
 * treated as hidden. Contacts keep the same field shape in their sections
 * (`contactBody.ts`), with two more public types.
 *
 * Spec: docs/internal/issues/archive/0289.md
 */

import { isRecord } from './isRecord';

export interface LoginField {
  id: string;
  label: string;
  value: string;
  type: string;
}

export interface LoginExtras {
  extraUrls: string[];
  fields: LoginField[];
}

/** Custom fields stored on a card (`trackers.card`) or SSH key (`trackers.ssh`). */
export interface VaultFieldExtras {
  fields: LoginField[];
}

const EMPTY_LOGIN_EXTRAS: LoginExtras = { extraUrls: [], fields: [] };
const EMPTY_FIELD_EXTRAS: VaultFieldExtras = { fields: [] };

/** Read the extras from a stored `trackers.login` value. Anything malformed
 *  reads as absent rather than throwing. */
function parseLoginExtras(raw: unknown): LoginExtras {
  if (!isRecord(raw)) return EMPTY_LOGIN_EXTRAS;
  const extraUrls = Array.isArray(raw.extraUrls)
    ? raw.extraUrls.filter((u): u is string => typeof u === 'string')
    : [];
  return { extraUrls, fields: parseFieldList(raw.fields) };
}

function parseVaultFieldExtras(raw: unknown): VaultFieldExtras {
  if (!isRecord(raw)) return EMPTY_FIELD_EXTRAS;
  return { fields: parseFieldList(raw.fields) };
}

/** The well-formed fields of a stored list; a malformed entry is dropped. */
export function parseFieldList(raw: unknown): LoginField[] {
  return Array.isArray(raw)
    ? raw.filter(
        (f): f is LoginField =>
          isRecord(f) &&
          typeof f.id === 'string' &&
          typeof f.label === 'string' &&
          typeof f.value === 'string' &&
          typeof f.type === 'string',
      )
    : [];
}

export function loginExtrasOf(trackers: Record<string, unknown> | undefined): LoginExtras {
  return parseLoginExtras(trackers?.login);
}

export function hasLoginExtras(e: LoginExtras): boolean {
  return e.extraUrls.length > 0 || e.fields.length > 0;
}

/** The field types a value is shown unmasked and indexed for. A login only
 *  ever writes `text` and `hidden`; a contact also writes `number` and `yesno`. */
const PUBLIC_FIELD_TYPES = new Set(['text', 'number', 'yesno']);

/** Whether a field's value may be shown unmasked and indexed. */
export function isPublicField(f: LoginField): boolean {
  return PUBLIC_FIELD_TYPES.has(f.type);
}

export function newLoginField(type: string, label = '', value = ''): LoginField {
  return { id: crypto.randomUUID(), label, value, type };
}

/**
 * The tracker map with `login` set to these extras, keeping every other key
 * and any property of the stored login object this build does not model.
 * Empty extras remove the key.
 */
export function withLoginExtras(
  trackers: Record<string, unknown> | undefined,
  extras: LoginExtras,
): Record<string, unknown> {
  const { login: prev, ...rest } = trackers ?? {};
  if (!hasLoginExtras(extras)) return rest;
  const carried = isRecord(prev) ? prev : {};
  return { ...rest, login: { ...carried, extraUrls: extras.extraUrls, fields: extras.fields } };
}

/**
 * Two devices each changed the extras since they last agreed. Fields union
 * by id, and the same field edited on both sides takes this device's copy;
 * websites union as a set. A field or website deleted on one side can come
 * back: that is one tap to undo, where a lost credential is not noticed.
 */
export function mergeLoginExtras(local: unknown, remote: unknown): unknown {
  if (!isRecord(local)) return remote;
  if (!isRecord(remote)) return local;
  const l = parseLoginExtras(local);
  const r = parseLoginExtras(remote);
  const byId = new Map<string, LoginField>();
  for (const f of [...r.fields, ...l.fields]) byId.set(f.id, f);
  return {
    ...remote,
    ...local,
    extraUrls: [...new Set([...r.extraUrls, ...l.extraUrls])],
    fields: [...byId.values()],
  };
}

function withVaultFieldExtras(
  trackers: Record<string, unknown> | undefined,
  key: 'card' | 'ssh',
  extras: VaultFieldExtras,
): Record<string, unknown> {
  const next = { ...(trackers ?? {}) };
  const prev = next[key];
  if (extras.fields.length === 0) {
    delete next[key];
    return next;
  }
  const carried = isRecord(prev) ? prev : {};
  next[key] = { ...carried, fields: extras.fields };
  return next;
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

export function cardExtrasOf(trackers: Record<string, unknown> | undefined): VaultFieldExtras {
  return parseVaultFieldExtras(trackers?.card);
}

export function hasCardExtras(e: VaultFieldExtras): boolean {
  return e.fields.length > 0;
}

export function withCardExtras(
  trackers: Record<string, unknown> | undefined,
  extras: VaultFieldExtras,
): Record<string, unknown> {
  return withVaultFieldExtras(trackers, 'card', extras);
}

export function mergeCardExtras(local: unknown, remote: unknown): unknown {
  return mergeVaultFieldExtras(local, remote);
}

export function sshExtrasOf(trackers: Record<string, unknown> | undefined): VaultFieldExtras {
  return parseVaultFieldExtras(trackers?.ssh);
}

export function hasSshExtras(e: VaultFieldExtras): boolean {
  return e.fields.length > 0;
}

export function withSshExtras(
  trackers: Record<string, unknown> | undefined,
  extras: VaultFieldExtras,
): Record<string, unknown> {
  return withVaultFieldExtras(trackers, 'ssh', extras);
}

export function mergeSshExtras(local: unknown, remote: unknown): unknown {
  return mergeVaultFieldExtras(local, remote);
}

/** The address to open for a stored website, or null when it is not a web
 *  address (an app scheme such as `androidapp://`, or anything malformed). */
export function webHref(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^https?:\/\//i.test(s)) return null;
  const href = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const host = new URL(href).hostname;
    return host.includes('.') || host === 'localhost' ? href : null;
  } catch {
    return null;
  }
}
