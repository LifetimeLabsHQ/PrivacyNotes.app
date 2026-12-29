import { isSignInProvider, type SignInProvider } from '../signInProviders.js';
import { parseSitePasskey } from '../sitePasskey.js';
import type { SitePasskey } from '../sitePasskey.js';
import { INBOX_PAD } from './inboxCrypto.js';

const utf8 = new TextEncoder();

const ANDROID_CERT_APP_RE = /^androidapp:\/\/[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+#sha256:[0-9a-f]{64}$/;
const ANDROID_APK_KEY_HASH_RE = /^android:apk-key-hash:[A-Za-z0-9_-]{43}$/;

/** True for a cert-bound Android app URI accepted in `extraUrls` / `addExtraUrls` (D10). */
export function isAndroidAppUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 4096 && (
    ANDROID_CERT_APP_RE.test(value) || ANDROID_APK_KEY_HASH_RE.test(value)
  );
}

/**
 * True for a login only a cert-bound Android app vouches for (no web address).
 * Nothing checks that app's claim to the RP ID (no Digital Asset Links fetch),
 * so its passkey goes to that app alone, never to a web page or an iOS app.
 */
export function isAppBoundLogin(urls: readonly string[]): boolean {
  let app = false;
  for (const raw of urls) {
    const url = raw.trim();
    if (!url) continue;
    if (isAndroidAppUrl(url)) app = true;
    else if (!/^android(?:app)?:/i.test(url)) return false;
  }
  return app;
}

// ------------------------------------------------------------------
// The inbox payloads, as the extension writes them and the apps read them.
// The apps treat every field as hostile until their own shape check passed.
// ------------------------------------------------------------------

/** Request to create (or reuse by name) a folder on app sync (Pro). */
export interface InboxNewFolder {
  name: string;
  /** Optional existing parent folder id; absent or null means root. */
  parentId?: string | null;
}

/** A clip row: a note (or a selection) from the clip engine, or a bookmark. */
export interface InboxClip {
  v: 1;
  /** The row id, also bound by the seal; a reader refuses a mismatch. */
  id: string;
  mode: 'note' | 'selection' | 'bookmark';
  url: string;
  title: string;
  /** The clip engine's output for a note or a selection; absent for a bookmark. */
  clip?: {
    title: string;
    byline: string;
    siteName: string;
    published: string;
    description: string;
    markdown: string;
    images: { src: string; alt: string }[];
  };
  /** One entry per picture of `clip.images`: the id of the picture row that
   *  carries it, or null when it was not downloaded. */
  pictures?: (string | null)[];
  /** Optional tags chosen in the extension; older apps ignore this field. */
  tags?: string[];
  /** Optional folder id chosen in the extension (Pro); older apps ignore this field. */
  folder?: string;
  /** Optional new folder to create on app sync (Pro); older apps ignore this field. */
  newFolder?: InboxNewFolder;
  clippedAt: string;
}

/** One open browser tab inside a `tabs` batch row. */
export interface InboxTabItem {
  url: string;
  title: string;
  /** Optional browser tab group title when filing tab groups as subfolders (Pro). */
  group?: string;
}

/** A batch of open browser tabs saved in one sealed row (kind `tabs`). */
export interface InboxTabs {
  v: 1;
  id: string;
  tabs: InboxTabItem[];
  tags?: string[];
  /** Existing folder id chosen in the extension (Pro). */
  folder?: string;
  /** Optional new folder to create on app sync (Pro). */
  newFolder?: InboxNewFolder;
  /** When true (Pro), file each grouped tab into a subfolder named for its browser tab group. */
  groupFolders?: boolean;
  clippedAt: string;
}

export const INBOX_TABS_LIMITS = {
  tabs: 200,
  title: 1000,
  url: 4096,
  folderName: 200,
  groupName: 200,
  tags: 20,
} as const;

/** One custom field carried in an inbox payload (login, card, or SSH key). */
export interface InboxCustomField {
  label: string;
  value: string;
  type: 'text' | 'hidden' | 'question';
}

export const INBOX_CUSTOM_FIELD_LIMITS = { count: 50, label: 200, value: 4000 } as const;

/** Validate an optional inbox custom fields list; absent means empty, malformed returns null. */
export function parseInboxCustomFields(value: unknown): InboxCustomField[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > INBOX_CUSTOM_FIELD_LIMITS.count) return null;
  const out: InboxCustomField[] = [];
  for (const raw of value) {
    const f = raw as Record<string, unknown> | null;
    if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
    if (typeof f.label !== 'string' || f.label.length > INBOX_CUSTOM_FIELD_LIMITS.label) return null;
    if (typeof f.value !== 'string' || f.value.length > INBOX_CUSTOM_FIELD_LIMITS.value) return null;
    if (f.type !== 'text' && f.type !== 'hidden' && f.type !== 'question') return null;
    if (f.value && !f.label.trim()) return null;
    out.push({ label: f.label, value: f.value, type: f.type });
  }
  return out;
}

/** Validate a calendar ISO day (`YYYY-MM-DD`), rejecting impossible dates like Feb 30. */
export function isIsoExpiryDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const y = Number(v.slice(0, 4));
  const m = Number(v.slice(5, 7));
  const d = Number(v.slice(8, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** A login made in the extension; the app adopts it into the vault. */
export interface AutofillSpace {
  id: string;
  name: string;
  shared: boolean;
}

export function privateSpaceId(value: unknown): value is string {
  return typeof value === 'string' && /^(?:personal|work|s[1-4])$/.test(value);
}

export interface InboxLogin {
  spaceId?: string;
  signIn?: SignInProvider;
  v: 1;
  id: string;
  name: string;
  url: string;
  username: string;
  password: string;
  /** The authenticator key, as the Vault's 2FA field takes it. Optional: an
   *  older extension sends none. */
  totp?: string;
  notes?: string;
  /** Optional custom fields chosen in the extension; older apps ignore this field. */
  fields?: InboxCustomField[];
  /** Optional expiration date (`YYYY-MM-DD`); older apps ignore this field. */
  expires?: string;
  /** Optional pinned (starred) flag; older apps ignore this field. */
  pinned?: boolean;
  /** Optional Require PIN to view flag (applied only if the account has a PIN). */
  pinProtected?: boolean;
  /** Optional tags chosen in the extension; older apps ignore this field. */
  tags?: string[];
  /** Optional folder id chosen in the extension (Pro); older apps ignore this field. */
  folder?: string;
  /** Optional new folder to create on app sync (Pro); older apps ignore this field. */
  newFolder?: InboxNewFolder;
  /** Additional websites or cert-bound Android app URIs (max 20); older apps ignore this field. */
  extraUrls?: string[];
  /** Additional usernames or emails after the primary `username` (max 20); older apps ignore this field. */
  extraUsernames?: string[];
}

/** The fields an edit from the extension may set: what the copy shows
 *  (including notes when carried in the copy). */
export const LOGIN_EDIT_FIELDS = ['name', 'url', 'username', 'password', 'totp', 'notes'] as const;
export type LoginEditField = (typeof LOGIN_EDIT_FIELDS)[number];

/** The limits of a `loginedit` row, the ones the app holds a `login` row to
 *  (its `parseLogin`: 1000 characters a text field, 4096 a URL), and at most
 *  this many passkeys in one edit. */
export const INBOX_LOGINEDIT_LIMITS = { text: 1000, url: INBOX_TABS_LIMITS.url, notes: 10_000, passkeys: 10, extraUrls: 20, extraUsernames: 20 } as const;

/**
 * Kind `loginedit`: with `item`, the app changes that login (each set field,
 * passkeys added by credential id); without it, or when the item is gone, it
 * makes a new login from `base`, `set` and `addPasskeys`.
 */
export interface InboxLoginEdit {
  spaceId?: string;
  /** Omission preserves the provider. Only an explicit null clears it. */
  setSignIn?: SignInProvider | null;
  v: 1;
  /** The row id, also bound by the seal; a reader refuses a mismatch. */
  id: string;
  /** The vault item's id; absent for a new login. */
  item?: string;
  set: Partial<Record<LoginEditField, string>>;
  addPasskeys: SitePasskey[];
  /** The copy entry as the extension saw it (`urls[0]` as `url`): only to
   *  build a new login when the item is gone. Required with `item`. */
  base?: { name: string; username: string; url: string };
  /** With `item`: `loginEditProof` under the logins key of `tag`. Without a
   *  valid one the app makes a new login, never a change to `item`. */
  proof?: { tag: string; mac: string };
  /** When the extension queued the row (ms, its own clock), sealed with it so
   *  a copy of the queue cannot change it. The app refuses a row whose
   *  `queuedAt` is more than 90 days before its server `created_at`: a row
   *  posted again after the server forgot its settled id (0132). */
  queuedAt?: number;
  /** Additive cert-bound phone app URIs (`androidapp://<pkg>#sha256:<hex>` or
   *  `android:apk-key-hash:<b64url>`) merged into `trackers.login.extraUrls`.
   *  Older apps ignore this top-level field. */
  addExtraUrls?: string[];
  /** Replaces the login's web `extraUrls` list (from browser extension Edit Login)
   *  while preserving any non-web `androidapp://` / `android:apk-key-hash:` entries.
   *  Older apps ignore this top-level field. */
  setExtraUrls?: string[];
  /** Replaces the login's `extraUsernames` list (from browser extension Edit Login).
   *  Older apps ignore this top-level field. */
  setExtraUsernames?: string[];
  /** Local phone outbox `F`-keyed proof binding the full edit payload.
   *  Required on local `loginedit` rows before mutating an existing login. */
  phoneProof?: string;
  /** Optional top-level pin toggle; older apps ignore unknown top-level fields. */
  pinned?: boolean;
  /** One-way PIN protection enablement; `false` is refused so an extension
   *  can never un-gate a PIN-protected item. */
  pinProtected?: true;
  /** Additive custom fields appended to `trackers.login.fields` (used when
   *  existing fields were omitted from the copy). */
  addFields?: InboxCustomField[];
  /** Full replacement of `text`/`hidden` custom fields on `trackers.login.fields`
   *  (including `[]` when all fields are removed). Mutually exclusive with `addFields`. */
  setFields?: InboxCustomField[];
  /** Optional expiration date update (`YYYY-MM-DD` to set, `null` to clear). */
  setExpires?: string | null;
}

export const ITEM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const editText = (v: unknown): v is string => typeof v === 'string' && v.length <= INBOX_LOGINEDIT_LIMITS.text;

export function parseEditProof(raw: unknown): { tag: string; mac: string } | null {
  const pr = raw as Record<string, unknown> | null;
  if (!pr || typeof pr !== 'object') return null;
  if (typeof pr.tag !== 'string' || !/^[0-9a-f]{1,64}$/.test(pr.tag)) return null;
  if (typeof pr.mac !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(pr.mac)) return null;
  return { tag: pr.tag, mac: pr.mac };
}

function parseExtraUsernames(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > INBOX_LOGINEDIT_LIMITS.extraUsernames) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of value) {
    if (!editText(raw)) return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

/** An empty string, or an http(s) URL as `URL` writes it; null otherwise. */
function editUrl(v: unknown): string | null {
  return v === '' ? '' : validWebUrl(v);
}

/**
 * The shape check of a `login` / `loginplus` inbox row, shared by the
 * extension (before sealing) and the app (after opening). Matches every bound
 * enforced when adopting a login so a bad website or overlong field is refused
 * in the popup instead of silently dropped on sync.
 */
export function parseInboxLogin(value: unknown, rowId: string): InboxLogin | null {
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.v !== 1 || r.id !== rowId) return null;
  if (r.spaceId !== undefined && !privateSpaceId(r.spaceId)) return null;
  if (!editText(r.name) || !editText(r.username) || !editText(r.password)) return null;
  const totp = r.totp === undefined ? '' : r.totp;
  const notes = r.notes === undefined ? '' : r.notes;
  if (!editText(totp) || !isBoundedString(notes, INBOX_LOGINEDIT_LIMITS.notes)) return null;
  const fields = parseInboxCustomFields(r.fields);
  if (!fields) return null;
  let expires: string | undefined;
  if (r.expires !== undefined && r.expires !== '') {
    if (!isIsoExpiryDay(r.expires)) return null;
    expires = r.expires;
  }
  if (r.pinned !== undefined && typeof r.pinned !== 'boolean') return null;
  if (r.pinProtected !== undefined && typeof r.pinProtected !== 'boolean') return null;
  const tags = parseInboxTags(r.tags) ?? [];
  const folder = parseInboxFolder(r.folder) ?? undefined;
  const newFolder = parseInboxNewFolder(r.newFolder) ?? undefined;
  const url = editUrl(r.url);
  if (url === null) return null;
  const extraUrls: string[] = [];
  if (r.extraUrls !== undefined) {
    if (!Array.isArray(r.extraUrls) || r.extraUrls.length > INBOX_LOGINEDIT_LIMITS.extraUrls) return null;
    const seen = new Set<string>();
    for (const raw of r.extraUrls) {
      const trimmed = typeof raw === 'string' ? raw.trim() : raw;
      const normalized = isAndroidAppUrl(raw) ? raw : (trimmed === '' ? null : editUrl(trimmed));
      if (!normalized) return null;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        extraUrls.push(normalized);
      }
    }
  }
  if (r.signIn !== undefined && !isSignInProvider(r.signIn)) return null;
  const extraUsernames = parseExtraUsernames(r.extraUsernames);
  if (extraUsernames === null) return null;
  if (!r.username && !extraUsernames.length && !r.password && !r.signIn) return null;
  return {
    v: 1,
    id: rowId,
    name: r.name,
    ...(r.spaceId ? { spaceId: r.spaceId } : {}),
    url,
    ...(extraUrls.length ? { extraUrls } : {}),
    ...(extraUsernames.length ? { extraUsernames } : {}),
    ...(r.signIn ? { signIn: r.signIn } : {}),
    username: r.username,
    password: r.password,
    ...(totp ? { totp } : {}),
    ...(notes ? { notes } : {}),
    ...(fields.length ? { fields } : {}),
    ...(expires ? { expires } : {}),
    ...(r.pinned === true ? { pinned: true } : {}),
    ...(r.pinProtected === true ? { pinProtected: true } : {}),
    ...(tags.length ? { tags } : {}),
    ...(folder ? { folder } : {}),
    ...(newFolder ? { newFolder } : {}),
  };
}

/** The shape check of a `loginedit` row, shared by the extension and the app;
 *  returns a fresh object of the known fields. Strict: an unknown `set` key, a
 *  bad passkey, a repeated credential id or a no-op edit refuses the whole row.
 *  An app deletes a row it refuses, so a payload an older app cannot parse needs
 *  a new inbox kind (an older app leaves it waiting); a new top-level field is ignored. */
export function parseInboxLoginEdit(value: unknown, rowId: string, moving = false): InboxLoginEdit | null {
  const r = value as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.v !== 1 || r.id !== rowId) return null;
  const edit: InboxLoginEdit = { v: 1, id: rowId, set: {}, addPasskeys: [] };
  if (r.spaceId !== undefined) {
    if (!privateSpaceId(r.spaceId) || !r.item) return null;
    edit.spaceId = r.spaceId;
  }
  if (r.item !== undefined) {
    if (typeof r.item !== 'string' || !ITEM_ID.test(r.item)) return null;
    edit.item = r.item;
  }
  const set = r.set === undefined ? {} : r.set;
  if (!set || typeof set !== 'object' || Array.isArray(set)) return null;
  for (const [key, v] of Object.entries(set)) {
    if (!(LOGIN_EDIT_FIELDS as readonly string[]).includes(key)) return null;
    if (key === 'url') {
      const url = editUrl(v);
      if (url === null) return null;
      edit.set.url = url;
    } else if (key === 'notes') {
      if (!isBoundedString(v, INBOX_LOGINEDIT_LIMITS.notes)) return null;
      edit.set.notes = v;
    } else {
      if (!editText(v)) return null;
      edit.set[key as Exclude<LoginEditField, 'url' | 'notes'>] = v;
    }
  }
  const add = r.addPasskeys === undefined ? [] : r.addPasskeys;
  if (!Array.isArray(add) || add.length > INBOX_LOGINEDIT_LIMITS.passkeys) return null;
  for (const item of add) {
    const passkey = parseSitePasskey(item);
    if (!passkey || edit.addPasskeys.some((p) => p.credentialId === passkey.credentialId)) return null;
    edit.addPasskeys.push(passkey);
  }
  if (r.base !== undefined) {
    const b = r.base as Record<string, unknown> | null;
    if (!b || typeof b !== 'object' || Array.isArray(b) || !editText(b.name) || !editText(b.username)) return null;
    const url = editUrl(b.url);
    if (url === null) return null;
    edit.base = { name: b.name, username: b.username, url };
  }
  if (r.proof !== undefined) {
    const proof = parseEditProof(r.proof);
    if (!proof) return null;
    edit.proof = proof;
  }
  if (r.queuedAt !== undefined) {
    if (typeof r.queuedAt !== 'number' || !Number.isSafeInteger(r.queuedAt) || r.queuedAt < 0) return null;
    edit.queuedAt = r.queuedAt;
  }
  if (r.addExtraUrls !== undefined) {
    if (!Array.isArray(r.addExtraUrls) || r.addExtraUrls.length > INBOX_LOGINEDIT_LIMITS.extraUrls) return null;
    const seen = new Set<string>();
    const urls: string[] = [];
    for (const raw of r.addExtraUrls) {
      if (!isAndroidAppUrl(raw)) return null;
      if (!seen.has(raw)) {
        seen.add(raw);
        urls.push(raw);
      }
    }
    if (urls.length) edit.addExtraUrls = urls;
  }
  if (r.setExtraUrls !== undefined) {
    if (!Array.isArray(r.setExtraUrls) || r.setExtraUrls.length > INBOX_LOGINEDIT_LIMITS.extraUrls) return null;
    const seen = new Set<string>();
    const urls: string[] = [];
    for (const raw of r.setExtraUrls) {
      const normalized = typeof raw === 'string' ? editUrl(raw.trim()) : null;
      if (!normalized) return null;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        urls.push(normalized);
      }
    }
    edit.setExtraUrls = urls;
  }
  if (r.setExtraUsernames !== undefined) {
    const usernames = parseExtraUsernames(r.setExtraUsernames);
    if (usernames === null) return null;
    edit.setExtraUsernames = usernames;
  }
  if (r.phoneProof !== undefined) {
    if (typeof r.phoneProof !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(r.phoneProof)) return null;
    edit.phoneProof = r.phoneProof;
  }
  if (r.pinned !== undefined) {
    if (typeof r.pinned !== 'boolean') return null;
    edit.pinned = r.pinned;
  }
  if (r.pinProtected !== undefined) {
    if (r.pinProtected !== true) return null;
    edit.pinProtected = true;
  }
  if (r.addFields !== undefined && r.setFields !== undefined) return null;
  if (r.addFields !== undefined) {
    const fields = parseInboxCustomFields(r.addFields);
    if (!fields) return null;
    if (fields.length) edit.addFields = fields;
  }
  if (r.setFields !== undefined) {
    const fields = parseInboxCustomFields(r.setFields);
    if (!fields) return null;
    edit.setFields = fields;
  }
  if (r.setExpires !== undefined) {
    if (r.setExpires !== null && !isIsoExpiryDay(r.setExpires)) return null;
    edit.setExpires = r.setExpires;
  }
  if (r.setSignIn !== undefined) {
    if (r.setSignIn !== null && !isSignInProvider(r.setSignIn)) return null;
    edit.setSignIn = r.setSignIn;
  }
  if (edit.item && !edit.base) return null;
  if (
    !moving && !edit.spaceId &&
    !Object.keys(edit.set).length &&
    !edit.addPasskeys.length &&
    !edit.addExtraUrls?.length &&
    edit.setSignIn === undefined &&
    edit.setExtraUrls === undefined &&
    edit.setExtraUsernames === undefined &&
    edit.pinned === undefined &&
    edit.pinProtected !== true &&
    !edit.addFields?.length &&
    edit.setFields === undefined &&
    edit.setExpires === undefined
  ) {
    return null;
  }
  return edit;
}

export const isBoundedString = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

/** A note from the command line `privacynotes`; the app adopts it into the Agent folder. */
export interface InboxNote {
  v: 1;
  id: string;
  title: string;
  markdown: string;
  tags: string[];
  savedAt: string;
  /** Where it was written: absent for `privacynotes` (the Agent folder), else
   *  the extension's New note or the Ninja box. Either lands at the root. */
  from?: InboxNoteFrom;
  /** The folder id chosen in the Ninja box or the browser extension (`from: 'quick' | 'browser'`). */
  folder?: string;
  /** Optional new folder to create on app sync (Pro, `from: 'browser'`). */
  newFolder?: InboxNewFolder;
}

export type InboxNoteFrom = 'browser' | 'quick';

/** The limits both `privacynotes` and the app hold a note row to. The body cap is the
 *  clipper's `CLIP_MAX_BODY_BYTES`. */
export const INBOX_NOTE_LIMITS = { bodyBytes: 700 * 1024, title: 200, tags: 20 } as const;

/** Split free-text tag input ("#work, ideas #todo") into clean unique tag names. */
export function splitTagText(text: string): string[] {
  return [...new Set(text.split(/[\s,،、，]+/).map((s) => s.replace(/^#+/, '').trim()).filter(Boolean))];
}

/** Validate an optional inbox `tags` field: absent means empty; invalid returns null. */
export function parseInboxTags(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > INBOX_NOTE_LIMITS.tags) return null;
  if (!value.every((t) => typeof t === 'string' && t.length <= 200)) return null;
  return value as string[];
}

/** Validate an optional inbox `folder` id: absent means undefined; invalid returns null. */
export function parseInboxFolder(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length === 0 || value.length > 200) return null;
  return value;
}

/** Validate an optional inbox `newFolder` create request: absent means undefined; invalid returns null. */
export function parseInboxNewFolder(value: unknown): InboxNewFolder | undefined | null {
  if (value === undefined) return undefined;
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (typeof v.name !== 'string') return null;
  // eslint-disable-next-line no-control-regex -- strip ASCII control characters from folder name
  const name = v.name.replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!name || name.length > INBOX_TABS_LIMITS.folderName) return null;
  let parentId: string | null | undefined;
  if (v.parentId !== undefined && v.parentId !== null) {
    if (typeof v.parentId !== 'string' || v.parentId.length === 0 || v.parentId.length > 200) return null;
    parentId = v.parentId;
  }
  return parentId ? { name, parentId } : { name };
}

export function validWebUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > INBOX_TABS_LIMITS.url) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

const MAX_CLIP_PICTURES = 20;

export type ParsedInboxClip = Pick<InboxClip, 'mode' | 'url' | 'title' | 'folder' | 'newFolder'> & {
  clip: NonNullable<InboxClip['clip']> | null;
  pictures: (string | null)[];
  tags: string[];
};

export function parseClipImage(value: unknown): { src: string; alt: string } | null {
  const image = value as { src?: unknown; alt?: unknown } | null;
  const src = validWebUrl(image?.src);
  return src && isBoundedString(image?.alt, INBOX_TABS_LIMITS.title) ? { src, alt: image.alt } : null;
}

/** The shape check of a clip payload. Null refuses it. A note or selection
 *  whose page part fails the check keeps its address: it becomes a bookmark,
 *  so a save the popup confirmed is never lost without a trace. */
export function parseInboxClip(value: unknown, rowId: string): ParsedInboxClip | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== 'object' || v.v !== 1 || v.id !== rowId) return null;
  if (v.mode !== 'note' && v.mode !== 'selection' && v.mode !== 'bookmark') return null;
  const url = validWebUrl(v.url);
  if (!url || !isBoundedString(v.title, INBOX_TABS_LIMITS.title)) return null;
  const tags = parseInboxTags(v.tags) ?? [];
  const folder = parseInboxFolder(v.folder) ?? undefined;
  const newFolder = parseInboxNewFolder(v.newFolder) ?? undefined;
  const page = v.mode === 'bookmark' ? null : parseClipPage(v);
  if (v.mode === 'bookmark' || !page) return { mode: 'bookmark', url, title: v.title, clip: null, pictures: [], tags, ...(folder ? { folder } : {}), ...(newFolder ? { newFolder } : {}) };
  return { mode: v.mode, url, title: v.title, ...page, tags, ...(folder ? { folder } : {}), ...(newFolder ? { newFolder } : {}) };
}

function parseClipPage(v: Record<string, unknown>): Pick<ParsedInboxClip, 'clip' | 'pictures'> | null {
  const c = v.clip as Record<string, unknown> | null;
  if (!c || typeof c !== 'object') return null;
  for (const k of ['title', 'byline', 'siteName', 'published', 'description']) if (!isBoundedString(c[k], INBOX_TABS_LIMITS.title)) return null;
  if (!isBoundedString(c.markdown, INBOX_NOTE_LIMITS.bodyBytes) || !c.markdown.trim()) return null;
  // Only picture tokens may name a picture: a stored one is the app's to place.
  if (c.markdown.includes('pn:img/')) return null;
  // No count limit: the row size (1.5 MiB) bounds the list, and every picture
  // past the first 20 becomes a text link, as in the app.
  if (!Array.isArray(c.images)) return null;
  // A legacy clip may have an oversized image address. Keep its slot so later
  // Markdown tokens still point to the right picture, but never use its row.
  const images = c.images.map((im: unknown) => parseClipImage(im) ?? { src: '', alt: '' });
  const pictures = Array.isArray(v.pictures) ? (v.pictures as unknown[]) : [];
  if (pictures.length > images.length) return null;
  if (pictures.filter((p) => p !== null).length > MAX_CLIP_PICTURES) return null;
  if (pictures.some((p) => p !== null && !(typeof p === 'string' && ITEM_ID.test(p)))) return null;
  return {
    clip: {
      title: c.title as string, byline: c.byline as string, siteName: c.siteName as string,
      published: c.published as string, description: c.description as string, markdown: c.markdown, images,
    },
    pictures: images.map((image, i) => image.src ? (pictures[i] as string | null | undefined) ?? null : null),
  };
}

/** Shared shape check for a `tabs` inbox row. */
export function parseInboxTabs(value: unknown, rowId: string): InboxTabs | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== 'object' || Array.isArray(v) || v.v !== 1 || v.id !== rowId) return null;
  if (!Array.isArray(v.tabs) || v.tabs.length === 0 || v.tabs.length > INBOX_TABS_LIMITS.tabs) return null;
  const tabs: InboxTabItem[] = [];
  for (const raw of v.tabs) {
    const t = raw as Record<string, unknown> | null;
    if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
    const url = validWebUrl(t.url);
    if (!url || typeof t.title !== 'string' || t.title.length > INBOX_TABS_LIMITS.title) return null;
    let group: string | undefined;
    if (t.group !== undefined) {
      if (typeof t.group !== 'string' || t.group.length > INBOX_TABS_LIMITS.groupName) return null;
      // eslint-disable-next-line no-control-regex -- strip ASCII control characters from tab group name
      const clean = t.group.replace(/[\x00-\x1f\x7f]/g, '').trim();
      if (clean) group = clean;
    }
    tabs.push(group ? { url, title: t.title, group } : { url, title: t.title });
  }
  const tags = parseInboxTags(v.tags);
  if (tags === null) return null;
  const folder = parseInboxFolder(v.folder);
  if (folder === null) return null;
  const newFolder = parseInboxNewFolder(v.newFolder);
  if (newFolder === null) return null;
  if (v.groupFolders !== undefined && typeof v.groupFolders !== 'boolean') return null;
  if (typeof v.clippedAt !== 'string' || Number.isNaN(Date.parse(v.clippedAt))) return null;
  return {
    v: 1,
    id: rowId,
    tabs,
    ...(tags.length ? { tags } : {}),
    ...(folder ? { folder } : {}),
    ...(newFolder ? { newFolder } : {}),
    ...(v.groupFolders === true ? { groupFolders: true } : {}),
    clippedAt: v.clippedAt,
  };
}

/** A note's title when none is given: the first `# ` heading, else the first
 *  line with text, cut to the limit. `privacynotes save` and the extension's
 *  New note use it. */
export function inboxNoteTitle(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const heading = lines.find((l) => /^#\s+\S/.test(l));
  const first = heading ? heading.replace(/^#\s+/, '') : (lines.find((l) => l.trim()) ?? '');
  return [...first.trim()].slice(0, INBOX_NOTE_LIMITS.title).join('');
}

/** The shape check of a `note` row, shared by `privacynotes` (before it sends) and the
 *  app (after it opens): the fields and their limits, nothing about the
 *  Markdown itself. Tags are left as sent; the app normalizes them. */
export function parseInboxNote(value: unknown, rowId: string): InboxNote | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.v !== 1 || v.id !== rowId) return null;
  if (typeof v.title !== 'string' || [...v.title].length > INBOX_NOTE_LIMITS.title) return null;
  if (typeof v.markdown !== 'string' || !v.markdown.trim()) return null;
  if (utf8.encode(v.markdown).length > INBOX_NOTE_LIMITS.bodyBytes) return null;
  if (!Array.isArray(v.tags) || v.tags.length > INBOX_NOTE_LIMITS.tags) return null;
  if (!v.tags.every((t) => typeof t === 'string' && t.length <= 200)) return null;
  if (typeof v.savedAt !== 'string' || Number.isNaN(Date.parse(v.savedAt))) return null;
  const note: InboxNote = { v: 1, id: rowId, title: v.title, markdown: v.markdown, tags: v.tags as string[], savedAt: v.savedAt };
  // An older app drops both fields and puts the note in the Agent folder:
  // a value this one does not know is dropped the same way.
  if (v.from === 'browser' || v.from === 'quick') note.from = v.from;
  if ((note.from === 'quick' || note.from === 'browser') && typeof v.folder === 'string' && v.folder.length > 0 && v.folder.length <= 200) note.folder = v.folder;
  if (note.from === 'browser' && v.newFolder !== undefined) {
    const nf = parseInboxNewFolder(v.newFolder);
    if (nf) note.newFolder = nf;
  }
  return note;
}

export interface InboxPictureHeader {
  v: 1;
  id: string;
  /** The clip row this picture belongs to. */
  clip: string;
  type: string;
  size: number;
}

/** A picture row's plaintext: a 4-byte header length, the JSON header, the
 *  picture's bytes, then padding to 4 KiB. Bytes, not base64, so a picture
 *  costs its own size in the row. */
export function packInboxPicture(header: InboxPictureHeader, bytes: Uint8Array): Uint8Array {
  const head = utf8.encode(JSON.stringify(header));
  const used = 4 + head.length + bytes.length;
  const out = new Uint8Array(Math.ceil((used + 1) / INBOX_PAD) * INBOX_PAD);
  new DataView(out.buffer).setUint32(0, head.length);
  out.set(head, 4);
  out.set(bytes, 4 + head.length);
  return out;
}

/** Inverse of packInboxPicture, with no trust in the header: null when the
 *  lengths do not add up. */
export function unpackInboxPicture(plain: Uint8Array): { header: unknown; bytes: Uint8Array } | null {
  if (plain.length < 4) return null;
  const headLen = new DataView(plain.buffer, plain.byteOffset, plain.byteLength).getUint32(0);
  if (headLen < 2 || headLen > 1024 || 4 + headLen > plain.length) return null;
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder().decode(plain.subarray(4, 4 + headLen)));
  } catch {
    return null;
  }
  const size = (header as { size?: unknown } | null)?.size;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1 || 4 + headLen + size > plain.length) return null;
  return { header, bytes: plain.slice(4 + headLen, 4 + headLen + size) };
}
