/**
 * Custom Vault item body: optional `preset`, `website`, `notes` (and `files`
 * managed through `vaultBody.ts`). Empty properties are omitted so a blank
 * item stores `{}`. Unknown safe properties are preserved across edits.
 */
import { webHref } from './loginExtras';
import { parseVaultObject, storedVaultKeys } from './vaultBody';
import { customPresetById } from './customPresets';

export interface CustomData {
  /** Stable preset ID (e.g. `software-license`), or an unknown opaque ID kept verbatim, or ''. */
  preset: string;
  /** Optional vendor/item website stored literally; validated before Open or indexing. */
  website: string;
  /** Optional freeform notes. */
  notes: string;
}

export function emptyCustomData(): CustomData {
  return { preset: '', website: '', notes: '' };
}

export function parseCustomBody(body: string): CustomData {
  const parsed = parseVaultObject(body);
  if (!parsed) return emptyCustomData();
  return {
    preset: typeof parsed.preset === 'string' ? parsed.preset : '',
    website: typeof parsed.website === 'string' ? parsed.website : '',
    notes: typeof parsed.notes === 'string' ? parsed.notes : '',
  };
}

/**
 * Serialize CustomData, omitting empty properties and carrying any unknown
 * safe properties (including `files`) from `previous`.
 */
export function serializeCustomBody(data: Partial<CustomData>, previous = ''): string {
  const { preset: _p, website: _w, notes: _n, ...rest } = storedVaultKeys(previous);
  const preset = data.preset ?? '';
  const website = data.website ?? '';
  const notes = data.notes ?? '';
  return JSON.stringify({
    ...rest,
    ...(preset ? { preset } : {}),
    ...(website ? { website } : {}),
    ...(notes ? { notes } : {}),
  });
}

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) return true;
  }
  return false;
}

/**
 * Validated HTTP(S) URL for a Custom item's website. Reuses `webHref` and
 * additionally rejects control characters and authority credentials (`user:pass@`
 * or bare `@` in the authority). Invalid values stay stored literally with
 * Copy only, never Open or indexed.
 */
export function vendorWebHref(raw: string): string | null {
  if (!raw || hasControlChars(raw)) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Reject any `@` inside the authority section (including empty `:@host` which WHATWG drops).
  const withoutScheme = trimmed.replace(/^https?:\/\//i, '');
  const authorityEnd = withoutScheme.search(/[/?#]/);
  const authority = authorityEnd === -1 ? withoutScheme : withoutScheme.slice(0, authorityEnd);
  if (authority.includes('@')) return null;
  const href = webHref(trimmed);
  if (!href) return null;
  try {
    const u = new URL(href);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    if (!u.hostname || hasControlChars(u.hostname)) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Validated hostname for display/search, without scheme, credentials, path, query or fragment. */
export function vendorHost(raw: string): string {
  const href = vendorWebHref(raw);
  if (!href) return '';
  try {
    return new URL(href).hostname;
  } catch {
    return '';
  }
}

/** True only for a readable `custom` record whose stored preset is `software-license`. */
export function isSoftwareLicenseNote(note: { type?: string; body: string }): boolean {
  if (note.type !== 'custom' || !note.body.includes('"software-license"')) return false;
  return parseCustomBody(note.body).preset === 'software-license';
}

/**
 * Searchable text for a Custom item's body: validated vendor hostname, notes,
 * and optional localized preset name. Malformed JSON returns '' so raw JSON
 * never leaks into the search index.
 */
export function customSearchText(body: string, translate?: (key: string) => string): string {
  const parsed = parseVaultObject(body);
  if (!parsed) return '';
  const preset = typeof parsed.preset === 'string' ? customPresetById(parsed.preset) : null;
  const website = typeof parsed.website === 'string' ? vendorHost(parsed.website) : '';
  const notes = typeof parsed.notes === 'string' ? parsed.notes : '';
  const presetLabel = preset && translate ? translate(preset.nameKey) : '';
  return [presetLabel, website, notes].filter(Boolean).join('\n');
}
