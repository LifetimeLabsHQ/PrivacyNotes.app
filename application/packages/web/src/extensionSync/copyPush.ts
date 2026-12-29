import { base64ToBytes, bytesToBase64, decryptJsonAad, encryptJsonAad } from '@notes/shared';
import { browserHalfId, COPY_PERSONA_NAME_MAX, COPY_VERSION, CUSTOM_ITEM_FIELD_TYPES, deriveLoginsIdKey, INBOX_CARD_LIMITS, INBOX_CUSTOM_FIELD_LIMITS, INBOX_CUSTOM_LIMITS, isIsoExpiryDay, loginsCopyAad, loginsFingerprint, loginsRowId, newLoginsKey, ORGANIZER_ITEM_ID, ORGANIZER_LIMITS, padOrganizerEntry, parseCopyEntry, parseOrganizerEntry, serverHalf, type CopyEntry, type CopyPersonaLink, type CustomCopyEntry, type InboxCustomField, type InboxCustomItemField, type InboxCustomItemFieldType, type OrganizerCopyEntry, type OrganizerFolder } from '@notes/shared/extension';
import { db, notesWriteCount, type LocalNote } from '../db';
import { inSection } from '../sectionLock';
import { liveNotesOfType, normalizeTag } from '../notesRepo';
import { linkDedupeKey, parseLinkBody } from '../linkBody';
import { buildClipNoteMap } from '../clipLink';
import { loginPersonaId, parseLoginBody } from '../loginBody';
import { parsePersonaBody, personaFullName } from '../personaBody';
import { cardExtrasOf, customExtrasOf, identityExtrasOf, loginExtrasOf, sshExtrasOf, type LoginField } from '../loginExtras';
import { storedVaultExpiryDay } from '../vaultExpiry';
import { detectCardNetwork, parseCardBody } from '../cardBody';
import { parseCustomBody } from '../customBody';
import { parseIdentityBody } from '../identityBody';
import { parseSshKeyBody, sshKeyFingerprint, sshKeyType } from '../sshKeyBody';
import { withoutEntries, type ExtensionKeys } from '../extensionKeys';
import { browserHalves, loginsKeyFor, withBrowserHalf, withLoginsKey } from '../extensionKeyring';
import { ExtensionCallError, type ExtensionState } from '../extensionApi';
import { COPY_ROW_CAP, COPY_ROW_MAX_CHARS, type CopyWrite, type ExtensionSyncDeps, type FreshHalf } from './store';
import { isInboxFieldType } from './vaultEdits';

// ── The vault copy ─────────────────────────────────────────────────

const FP_KEY = 'privacynotes.extensionLoginsCopy';
/** A browser half younger than this may belong to a code nobody pasted yet. */
const PENDING_HALF_MS = 15 * 60 * 1000;

interface CopyMemo {
  pubkey: string;
  tag: string;
  /** Row id -> a keyed fingerprint of the plaintext last written. */
  fps: Record<string, string>;
}

function readMemo(pubkey: string, tag: string): CopyMemo {
  try {
    const raw = JSON.parse(localStorage.getItem(FP_KEY) ?? 'null') as CopyMemo | null;
    if (raw && raw.pubkey === pubkey && raw.tag === tag && raw.fps && typeof raw.fps === 'object') return raw;
  } catch {
    // A damaged memo rewrites the copy once.
  }
  return { pubkey, tag, fps: {} };
}

function writeMemo(memo: CopyMemo): void {
  try {
    localStorage.setItem(FP_KEY, JSON.stringify(memo));
  } catch {
    // Without the memo the next pass writes again; nothing is lost.
  }
}

/** The vault types the extension shows, and the bookmarks. A persona stays
 *  out: the extension does not know it;
 *  a login linked to one names it (`copyPersonaOf`). */
const COPY_TYPES: LocalNote['type'][] = ['login', 'card', 'identity', 'ssh-key', 'custom', 'link'];

/**
 * A login's persona as its copy names it, or null when the persona is missing,
 * in Trash or deleted (as the app's Persona row). A persona behind the PIN
 * gives its stored title only, with the lock: nothing read from its body, as
 * the app's row shows it. Otherwise its title, else its full name, else its
 * display name; '' for none (the extension says Untitled persona).
 */
export function copyPersonaOf(persona: LocalNote | undefined): CopyPersonaLink | null {
  if (!persona || persona.type !== 'persona' || persona.deleted === 1 || persona.trashed === 1) return null;
  const title = (persona.title ?? '').trim();
  if (persona.pinProtected === 1) return { item: persona.id, name: title.slice(0, COPY_PERSONA_NAME_MAX), locked: true };
  const p = parsePersonaBody(persona.body);
  const name = title || personaFullName(p) || p.displayName.trim();
  return { item: persona.id, name: name.slice(0, COPY_PERSONA_NAME_MAX) };
}

/** Bounded copy of notes and custom fields for a vault item copy row.
 *  Items with oversized notes, oversized fields, or unknown field types set
 *  `*Omitted` so the extension preserves app values instead of overwriting them.
 *  `fitCopyEntry` then checks the whole serialized UTF-8 byte budget so
 *  multi-byte text (CJK/emoji) or large keys/passkeys step down cleanly
 *  instead of overflowing COPY_ROW_MAX_CHARS (65,536 base64 chars = 49,152 raw bytes). */
const COPY_FIELDS_MAX_UTF8 = 24_000;
// Base64 of (49,000 + 16-byte AEAD tag) = 65,356 chars <= COPY_ROW_MAX_CHARS (65,536).
const COPY_ENTRY_MAX_UTF8 = 49_000;
const utf8Encoder = new TextEncoder();
const utf8ByteLength = (s: string): number => utf8Encoder.encode(s).length;

function fitCopyEntry(entry: CopyEntry): CopyEntry {
  if (entry.kind === 'bookmark' || entry.kind === 'custom') return entry;
  if (utf8ByteLength(JSON.stringify(entry)) <= COPY_ENTRY_MAX_UTF8) return entry;
  let cur: CopyEntry = entry;
  if ('fields' in cur && cur.fields) {
    const { fields: _f, ...rest } = cur;
    cur = { ...rest, fieldsOmitted: true } as CopyEntry;
    if (utf8ByteLength(JSON.stringify(cur)) <= COPY_ENTRY_MAX_UTF8) return cur;
  }
  if ('notes' in cur && cur.notes) {
    const { notes: _n, ...rest } = cur;
    cur = { ...rest, notesOmitted: true } as CopyEntry;
  }
  return cur;
}

function copyVaultExtras(
  notes: string,
  fields: readonly LoginField[],
): { extrasV: 1; notes?: string; notesOmitted?: true; fields?: InboxCustomField[]; fieldsOmitted?: true } {
  const out: { extrasV: 1; notes?: string; notesOmitted?: true; fields?: InboxCustomField[]; fieldsOmitted?: true } = { extrasV: 1 };
  if (notes.length > INBOX_CARD_LIMITS.notes || utf8ByteLength(notes) > COPY_FIELDS_MAX_UTF8) {
    out.notesOmitted = true;
  } else if (notes) {
    out.notes = notes;
  }
  if (fields.length > 0) {
    let fits = fields.length <= INBOX_CUSTOM_FIELD_LIMITS.count;
    const mapped: InboxCustomField[] = [];
    if (fits) {
      for (const f of fields) {
        if (
          !isInboxFieldType(f.type) ||
          f.label.length > INBOX_CUSTOM_FIELD_LIMITS.label ||
          f.value.length > INBOX_CUSTOM_FIELD_LIMITS.value ||
          (f.value && !f.label.trim())
        ) {
          fits = false;
          break;
        }
        mapped.push({ label: f.label, value: f.value, type: f.type });
      }
    }
    if (fits && utf8ByteLength(JSON.stringify(mapped)) <= COPY_FIELDS_MAX_UTF8) {
      out.fields = mapped;
    } else {
      out.fieldsOmitted = true;
    }
  }
  return out;
}

/**
 * The items the extension may show, as copy entries: not trashed, not
 * deleted, and not behind the app's PIN, which the extension's own PIN does
 * not replace. Each carries what the extension shows and edits (including a
 * card's billing ZIP, an SSH key's label, and each vault item's notes and
 * custom fields when they fit the copy bounds): never an SSH key's private
 * key or its passphrase. One value of an item behind the PIN does reach it:
 * the stored title of a persona a copied login links to, with the lock, as
 * the app's login view shows it (`copyPersonaOf`); nothing of its body.
 */
export async function vaultCopy(spaces?: ReadonlyMap<string, string>): Promise<CopyEntry[]> {
  const rows = (await liveNotesOfType(COPY_TYPES)).filter((n) => n.trashed !== 1 && n.pinProtected !== 1);
  // A bookmark names the note its page was clipped into; the notes are read
  // once a pass, and only while there is a bookmark to name one.
  const clipped = rows.some((n) => n.type === 'link')
    ? buildClipNoteMap((await db.notes.toArray()).filter((n) => n.deleted !== 1))
    : new Map<string, LocalNote>();
  // The personas logins link to, read once a pass and only while a login
  // links one.
  const personaIds = new Map(rows.filter((n) => n.type === 'login').map((n) => [n.id, loginPersonaId(n.body)] as const));
  const personas = [...personaIds.values()].some(Boolean)
    ? new Map((await liveNotesOfType(['persona'])).map((n) => [n.id, n] as const))
    : new Map<string, LocalNote>();
  const out: CopyEntry[] = [];
  for (const n of rows) {
    const base: Pick<CopyEntry, 'v' | 'item' | 'name' | 'pinned'> = { v: COPY_VERSION, item: n.id, name: n.title, pinned: n.starred === 1 };
    if (n.type === 'login') {
      const l = parseLoginBody(n.body);
      const extras = loginExtrasOf(n.trackers);
      const expires = storedVaultExpiryDay(n.trackers);
      const personaId = personaIds.get(n.id);
      const persona = personaId ? copyPersonaOf(personas.get(personaId)) : null;
      // A login's site passkeys go with it, for the extension to sign with.
      out.push({
        ...base, ...copyVaultExtras(l.notes, extras.fields),
        ...(l.notes || l.totp || l.passkeys.length || extras.fields.length || extras.extraUsernames?.length ||
          extras.signIn || personaId || expires || n.locked ? { moveRestricted: true } : {}),
        ...(spaces ? { spaceId: n.folderId && spaces.get(n.folderId) || 'personal' } : {}),
        ...(extras.signIn ? { signIn: extras.signIn } : {}),
        kind: 'login', username: l.username,
        ...(extras.extraUsernames?.length ? { extraUsernames: extras.extraUsernames } : {}),
        password: l.password, totp: l.totp, urls: [l.url, ...extras.extraUrls].filter(Boolean),
        ...(l.passkeys.length ? { passkeys: l.passkeys } : {}),
        ...(expires ? { expires } : {}),
        ...(persona ? { persona } : {}),
      });
    } else if (n.type === 'card') {
      const c = parseCardBody(n.body);
      out.push({
        ...base,
        ...copyVaultExtras(c.notes, cardExtrasOf(n.trackers).fields),
        kind: 'card',
        holder: c.cardholderName,
        number: c.cardNumber,
        expMonth: c.expMonth,
        expYear: c.expYear,
        cvv: c.cvv,
        network: detectCardNetwork(c.cardNumber),
        ...(c.billingZip ? { billingZip: c.billingZip } : {}),
      });
    } else if (n.type === 'ssh-key') {
      const { label, host, publicKey, notes } = parseSshKeyBody(n.body);
      const expires = storedVaultExpiryDay(n.trackers);
      out.push({
        ...base,
        ...copyVaultExtras(notes, sshExtrasOf(n.trackers).fields),
        kind: 'ssh',
        ...(label ? { label } : {}),
        ...(host ? { host } : {}),
        publicKey,
        fingerprint: await sshKeyFingerprint(publicKey),
        keyType: sshKeyType(publicKey),
        ...(expires ? { expires } : {}),
      });
    } else if (n.type === 'identity') {
      const id = parseIdentityBody(n.body);
      const expires = storedVaultExpiryDay(n.trackers);
      out.push({
        ...base,
        ...copyVaultExtras(id.notes, identityExtrasOf(n.trackers).fields),
        kind: 'identity',
        title: id.title,
        firstName: id.firstName,
        middleName: id.middleName,
        lastName: id.lastName,
        suffix: id.suffix,
        birthDate: id.birthDate,
        username: id.username,
        company: id.company,
        jobTitle: id.jobTitle,
        ssn: id.ssn,
        passportNumber: id.passportNumber,
        licenseNumber: id.licenseNumber,
        email: id.email,
        phone: id.phone,
        address1: id.address1,
        address2: id.address2,
        address3: id.address3,
        city: id.city,
        state: id.state,
        postalCode: id.postalCode,
        country: id.country,
        ...(expires ? { expires } : {}),
      });
    } else if (n.type === 'custom') {
      const c = parseCustomBody(n.body);
      const rawFields = customExtrasOf(n.trackers).fields;
      const expires = storedVaultExpiryDay(n.trackers);
      if (
        n.title.length > INBOX_CUSTOM_LIMITS.text ||
        c.preset.length > INBOX_CUSTOM_LIMITS.preset ||
        c.website.length > INBOX_CUSTOM_LIMITS.website ||
        c.notes.length > INBOX_CUSTOM_LIMITS.notes ||
        rawFields.length > INBOX_CUSTOM_LIMITS.fieldCount
      ) {
        continue;
      }
      let fits = true;
      const seenIds = new Set<string>();
      const fields: InboxCustomItemField[] = [];
      for (const f of rawFields) {
        if (!(CUSTOM_ITEM_FIELD_TYPES as readonly string[]).includes(f.type)) {
          // App-only field types stay in the app untouched by delta customedits.
          continue;
        }
        const type = f.type as InboxCustomItemFieldType;
        if (
          !f.id ||
          f.id.length > INBOX_CUSTOM_LIMITS.fieldId ||
          seenIds.has(f.id) ||
          f.label.length > INBOX_CUSTOM_LIMITS.fieldLabel ||
          f.value.length > INBOX_CUSTOM_LIMITS.fieldValue ||
          (f.value && !f.label.trim()) ||
          (type === 'date' && f.value !== '' && !isIsoExpiryDay(f.value))
        ) {
          fits = false;
          break;
        }
        seenIds.add(f.id);
        fields.push({
          id: f.id,
          label: f.label,
          value: f.value,
          type,
          ...(f.slot && f.slot.length <= INBOX_CUSTOM_LIMITS.fieldSlot ? { slot: f.slot } : {}),
        });
      }
      if (!fits) continue;
      const entry: CustomCopyEntry = {
        ...base,
        kind: 'custom',
        extrasV: 1,
        ...(c.preset ? { preset: c.preset } : {}),
        ...(c.website ? { website: c.website } : {}),
        ...(c.notes ? { notes: c.notes } : {}),
        ...(fields.length ? { fields } : {}),
        ...(expires ? { expires } : {}),
      };
      // Indivisible unit: drop oversize Custom rows rather than projecting a partial copy.
      if (utf8ByteLength(JSON.stringify(entry)) > COPY_ENTRY_MAX_UTF8) continue;
      out.push(entry);
    } else {
      const { url } = parseLinkBody(n.body);
      out.push({ ...base, kind: 'bookmark', url, note: (url && clipped.get(linkDedupeKey(url))?.id) || null, savedAt: n.createdAt });
    }
  }
  return out.map(fitCopyEntry);
}

/**
 * The single organizer copy row (folder names + tags from unlocked notes),
 * packed into one 4 KiB-padded row under key P. Folders are included only when
 * Pro folders are unlocked and the Notes section is not behind a PIN; tags
 * skip trashed, deleted, PIN-protected, and locked-section items.
 */
async function organizerCopy(deps: OrganizerSigDeps): Promise<OrganizerCopyEntry | null> {
  const lockedViews = deps.protectedViews?.() ?? [];
  const rawFolders = (deps.foldersUnlocked?.() ?? false) && !inSection({ type: 'note' }, lockedViews)
    ? (deps.folders?.() ?? [])
    : [];
  const folders: OrganizerFolder[] = rawFolders
    .map((f) => ({ id: f.id, name: f.name.slice(0, ORGANIZER_LIMITS.name), parentId: f.parentId, order: f.order }))
    .sort((a, b) => (a.parentId ? 1 : 0) - (b.parentId ? 1 : 0) || a.order - b.order || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .slice(0, ORGANIZER_LIMITS.folders);
  const tagCounts = new Map<string, number>();
  for (const n of await db.notes.toArray()) {
    if (n.deleted === 1 || n.trashed === 1 || n.pinProtected === 1 || inSection(n, lockedViews)) continue;
    for (const raw of n.tags ?? []) {
      const tag = normalizeTag(raw);
      if (tag && tag.length <= ORGANIZER_LIMITS.tag) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }
  const tags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, ORGANIZER_LIMITS.tags)
    .map(([tag]) => tag);
  const alias = deps.usernameAlias?.();
  const aliasEmail = alias?.email.trim().slice(0, 254) ?? '';
  const aliasDomain = alias?.domain.trim().slice(0, 254) ?? '';
  const spaces = deps.loginSpaces?.()?.spaces ?? [];
  if (!spaces.length && !folders.length && !tags.length && !aliasEmail && !aliasDomain) return null;
  return padOrganizerEntry({
    v: COPY_VERSION,
    kind: 'organizer',
    item: ORGANIZER_ITEM_ID,
    name: '',
    pinned: false,
    folders,
    tags,
    ...(spaces.length ? { spaces } : {}),
    ...(aliasEmail ? { aliasEmail } : {}),
    ...(aliasDomain ? { aliasDomain } : {}),
  });
}

/** Lightweight signature of settings that feed the organizer row, so a folder
 *  rename or Pro/lock change runs the copy pass without waiting 10 minutes. */
function organizerSettingsSig(deps: OrganizerSigDeps): string {
  const pro = deps.foldersUnlocked?.() ? '1' : '0';
  const locked = [...(deps.protectedViews?.() ?? [])].sort().join(',');
  const folders = pro === '1'
    ? (deps.folders?.() ?? []).map((f) => `${f.id}:${f.parentId ?? ''}:${f.order}:${f.name}`).join('|')
    : '';
  const alias = deps.usernameAlias?.();
  const login = deps.loginSpaces?.();
  const spaceSig = login ? JSON.stringify([login.spaces, [...login.folders]]) : '';
  return `${spaceSig};${pro};${locked};${folders};${alias?.email ?? ''};${alias?.domain ?? ''}`;
}

/**
 * The vault the last full copy read: while no note was written in this tab
 * and the server rows still match the memo, a new copy would write nothing,
 * so the vault is not read again. Reading every note each pass (every 30 s)
 * grew the desktop app's memory all day (issue #643). A full copy still runs
 * every ten minutes, for writes made in another tab.
 */
let lastCopy: {
  pubkey: string;
  tag: string;
  writes: number;
  orgSig: string;
  at: number;
  copyCount?: number;
  copyMaxAt?: string | null;
} | null = null;
const FULL_COPY_MS = 10 * 60_000;

export type ExtensionTickWatermark = {
  inboxCount: number;
  inboxMaxAt: string | null;
  extKeyTag: string | null;
  extSig: string;
  copyCount: number;
  copyMaxAt: string | null;
};

type OrganizerSigDeps = Pick<ExtensionSyncDeps, 'folders' | 'foldersUnlocked' | 'protectedViews' | 'usernameAlias' | 'loginSpaces'>;

let lastExtTick: {
  pubkey: string;
  inboxCount: number;
  inboxMaxAt: string | null;
  extKeyTag: string | null;
  extSig: string;
  copyCount: number;
  copyMaxAt: string | null;
  writes: number;
  orgSig: string;
  keysSig: string;
  fullCopyAt: number;
} | null = null;

function extensionKeysSig(keys: ExtensionKeys): string {
  return JSON.stringify(Object.keys(keys).sort().map((k) => [k, keys[k]]));
}

/** True when every server extension watermark from sync_tick AND every local
 *  vault/organizer/keys signature match the last clean extension pass within
 *  FULL_COPY_MS, so all four extension REST queries can be skipped. Never skips
 *  while unsettled inbox rows wait on the server (`tick.inboxCount > 0`). When
 *  `opts.allowPeriodicSkip` is set (hidden desktop tray pulse, where no other
 *  browser tab can mutate IndexedDB), the 10-minute periodic re-read is skipped
 *  as well while all watermarks stay unchanged. */
export function canSkipExtensionTick(
  pubkey: string,
  tick: ExtensionTickWatermark,
  orgDeps: OrganizerSigDeps,
  keys: ExtensionKeys,
  now = Date.now(),
  opts?: { allowPeriodicSkip?: boolean },
): boolean {
  if (tick.inboxCount > 0 || pendingRemoval(pubkey)) return false;
  if (!lastExtTick || lastExtTick.pubkey !== pubkey) return false;
  const live = new Set(tick.extSig.split(',').map((part) => part.split(':')[0]));
  for (const [key, entry] of Object.entries(keys)) {
    if (!entry.v) continue;
    if (key.startsWith('k:') && !live.has(key.slice(2))) return false;
    if (key.startsWith('p:') && key.slice(2) !== tick.extKeyTag) return false;
  }
  if (!opts?.allowPeriodicSkip && now - lastExtTick.fullCopyAt >= FULL_COPY_MS) return false;
  return (
    lastExtTick.inboxCount === tick.inboxCount &&
    lastExtTick.inboxMaxAt === tick.inboxMaxAt &&
    lastExtTick.extKeyTag === tick.extKeyTag &&
    lastExtTick.extSig === tick.extSig &&
    lastExtTick.copyCount === tick.copyCount &&
    lastExtTick.copyMaxAt === tick.copyMaxAt &&
    lastExtTick.writes === notesWriteCount() &&
    lastExtTick.orgSig === organizerSettingsSig(orgDeps) &&
    lastExtTick.keysSig === extensionKeysSig(keys)
  );
}

/** Record a clean zero-mutation extension pass against the tick watermark.
 *  Never caches a non-empty inbox (`tick.inboxCount > 0`), so waiting rows
 *  (e.g. pending a note push, picture, or expired claim) are retried on the
 *  next pass instead of being frozen out for FULL_COPY_MS. */
export function recordExtensionTick(
  pubkey: string,
  tick: ExtensionTickWatermark,
  orgDeps: OrganizerSigDeps,
  keys: ExtensionKeys,
  now = Date.now(),
): void {
  if (tick.inboxCount > 0) {
    lastExtTick = null;
    return;
  }
  lastExtTick = {
    pubkey,
    inboxCount: tick.inboxCount,
    inboxMaxAt: tick.inboxMaxAt,
    extKeyTag: tick.extKeyTag,
    extSig: tick.extSig,
    copyCount: tick.copyCount,
    copyMaxAt: tick.copyMaxAt,
    writes: notesWriteCount(),
    orgSig: organizerSettingsSig(orgDeps),
    keysSig: extensionKeysSig(keys),
    fullCopyAt: now,
  };
}

/** Clear the cached extension tick watermark after a server mutation. */
export function clearExtensionTick(): void {
  lastExtTick = null;
}

/** Whether the last full pass left new rows out because the copy is at its
 *  row cap: Settings > Extension then says so (beta #202 item 1). */
let copyFull: { pubkey: string; full: boolean } | null = null;

/** True when the extension's copy of this account is full, as the last full
 *  pass of this tab found it. */
export function loginsCopyFull(pubkey: string): boolean {
  return copyFull?.pubkey === pubkey && copyFull.full;
}

export function resetCopyState(): void {
  lastCopy = null;
  copyFull = null;
  lastExtTick = null;
}

export type RotationDeps = Pick<ExtensionSyncDeps, 'pubkey' | 'contentKey' | 'isCurrent' | 'pushKeys' | 'readKeys' | 'saveKeys' | 'now'> & {
  store: Pick<ExtensionSyncDeps['store'], 'state' | 'rekey'>;
};

// The copy memo can be replaced by another tab. Keep an unfinished removal
// separate until settings include the retired tag and browser half.
const REMOVAL_KEY = 'privacynotes.extensionRemoval';
interface Removal { pubkey: string; id: string; tag?: string | null; next?: string }

export function pendingRemoval(pubkey: string): Removal | null {
  try {
    const value = JSON.parse(localStorage.getItem(REMOVAL_KEY) ?? 'null') as Removal | null;
    return value?.pubkey === pubkey && typeof value.id === 'string' ? value : null;
  } catch {
    return null;
  }
}

export function rememberRemoval(deps: RotationDeps, id: string): void {
  const { pubkey } = deps;
  if (pendingRemoval(pubkey)?.id !== id) localStorage.setItem(REMOVAL_KEY, JSON.stringify({ pubkey, id }));
  deps.saveKeys((k) => withoutEntries(k, [`k:${id}`], true));
}

export async function prepareCopyKey(
  deps: RotationDeps,
  state: ExtensionState,
): Promise<{ copied: number; rekeyed: boolean } | { tag: string; p: Uint8Array; rekeyed: boolean }> {
  if (!deps.isCurrent()) return { copied: 0, rekeyed: false };
  let tag = state.keyTag;
  const now = deps.now?.() ?? Date.now();
  const live = new Set(state.extensions.filter((e) => e.logins).map((e) => e.id));
  const removal = pendingRemoval(deps.pubkey);
  if (removal && live.has(removal.id)) return { copied: 0, rekeyed: false };
  if (removal && removal.tag === undefined) {
    removal.tag = tag;
    localStorage.setItem(REMOVAL_KEY, JSON.stringify(removal));
  }
  const confirmed = !!removal && !!tag && removal.tag === tag;
  // The server may have completed the swap before the last settings push failed.
  const retire = async (names: string[]) => {
    if (removal) names.push(`k:${removal.id}`);
    deps.saveKeys((k) => withoutEntries(k, names, true));
    const pushed = await deps.pushKeys();
    if (removal && pushed && deps.isCurrent() && pendingRemoval(deps.pubkey)?.id === removal.id) {
      localStorage.removeItem(REMOVAL_KEY);
    }
    return pushed;
  };
  if (removal && !confirmed) {
    const pushed = await retire(removal.tag ? [`p:${removal.tag}`] : []);
    if (!pushed || !deps.isCurrent()) return { copied: 0, rekeyed: false };
  }
  // Pairing and rotation both publish settings before the server adopts a key.
  const stale = Object.entries(deps.readKeys()).filter(([name, entry]) => {
    if (!entry.v || now - Date.parse(entry.at) <= PENDING_HALF_MS) return false;
    if (name.startsWith('p:')) return name.slice(2) !== tag;
    return !tag && !live.size && name.startsWith('k:');
  }).map(([name]) => name);
  if (stale.length) {
    deps.saveKeys((k) => withoutEntries(k, stale));
    await deps.pushKeys();
    if (!deps.isCurrent()) return { copied: 0, rekeyed: false };
  }
  if (!tag) return { copied: 0, rekeyed: false };
  const held = loginsKeyFor(deps.readKeys(), deps.contentKey, tag);
  // A confirmed removal can rotate without waiting for the previous key.
  if (!held && !confirmed) return { copied: 0, rekeyed: false };
  let p = held;
  let rekeyed = false;
  const halves = browserHalves(deps.readKeys(), deps.contentKey);
  const removed = [...halves].filter(([id, h]) => !live.has(id) && now - h.at > PENDING_HALF_MS).map(([id]) => id);
  if (!deps.isCurrent()) return { copied: 0, rekeyed: false };

  if (removed.length || confirmed) {
    if (live.size === 0) {
      // The last extension that showed logins is gone: the copy and P go.
      await deps.store.rekey(tag, null, {});
      if (!deps.isCurrent()) return { copied: 0, rekeyed: true };
      await retire([`p:${tag}`, ...[...halves.keys()].map((id) => `k:${id}`)]);
      if (deps.isCurrent()) writeMemo({ pubkey: deps.pubkey, tag: '', fps: {} });
      return { copied: 0, rekeyed: true };
    }
    // No server half for any browser that stays: one under its kept half
    // would give P xor P' to whoever holds the removed browser's P and the
    // server's halves from before and after. Each browser sends a fresh half
    // at its next unlock instead (takeFreshHalves); one too old to send it
    // is connected again with a code (beta #205 item 1).
    const staged = confirmed && removal?.next && loginsKeyFor(deps.readKeys(), deps.contentKey, removal.next);
    const { p: nextP, tag: nextTag } = staged && removal?.next ? { p: staged, tag: removal.next } : newLoginsKey();
    if (confirmed && removal) {
      removal.next = nextTag;
      localStorage.setItem(REMOVAL_KEY, JSON.stringify(removal));
    }
    // The new P reaches the server's settings before the swap, so a pass that
    // stops after it, on any device, still finds P. A swap that fails leaves
    // everything as it was for the next try.
    if (!staged) deps.saveKeys((k) => withLoginsKey(k, deps.contentKey, nextTag, nextP));
    if (!(await deps.pushKeys()) || !deps.isCurrent()) return { copied: 0, rekeyed: false };
    try {
      await deps.store.rekey(tag, nextTag, {});
    } catch (err) {
      // Another app changed the key first; its settings bring the new one.
      if (err instanceof ExtensionCallError && err.code === 'key_conflict') return { copied: 0, rekeyed: false };
      throw err;
    }
    // Every half of an extension that is gone is dead: a removed one, or a
    // code nobody pasted, which the swap deleted.
    if (!deps.isCurrent()) return { copied: 0, rekeyed: true };
    const oldTag = tag;
    const dead = [...halves.keys()].filter((id) => !live.has(id));
    await retire([`p:${oldTag}`, ...dead.map((id) => `k:${id}`)]);
    tag = nextTag;
    p = nextP;
    rekeyed = true;
  }

  return p ? { tag, p, rekeyed } : { copied: 0, rekeyed };
}

export async function keepLoginsCopy(
  deps: ExtensionSyncDeps,
  state: ExtensionState,
): Promise<{ copied: number; rekeyed: boolean }> {
  const key = await prepareCopyKey(deps, state);
  if ('copied' in key) return key;
  const { tag, p, rekeyed } = key;
  if (!deps.isCurrent()) return { copied: 0, rekeyed };
  const now = deps.now?.() ?? Date.now();
  const writesNow = notesWriteCount();
  const orgSig = organizerSettingsSig(deps);
  const wm = deps.serverCopyWatermark;
  if (
    !rekeyed &&
    wm &&
    lastCopy &&
    lastCopy.pubkey === deps.pubkey &&
    lastCopy.tag === tag &&
    lastCopy.writes === writesNow &&
    lastCopy.orgSig === orgSig &&
    lastCopy.copyCount === wm.count &&
    lastCopy.copyMaxAt === wm.maxAt &&
    now - lastCopy.at < FULL_COPY_MS
  ) {
    return { copied: 0, rekeyed: false };
  }

  const idKey = deriveLoginsIdKey(deps.contentKey);
  const memo = readMemo(deps.pubkey, tag);
  const server = await deps.store.listCopy();
  if (!deps.isCurrent()) return { copied: 0, rekeyed };
  const serverCurrent = new Map(server.filter((r) => r.key_tag === tag).map((r) => [r.id, r]));
  const liveOnServer = [...serverCurrent.values()].filter((r) => !r.deleted);
  if (
    lastCopy && lastCopy.pubkey === deps.pubkey && lastCopy.tag === tag &&
    lastCopy.writes === writesNow && lastCopy.orgSig === orgSig && now - lastCopy.at < FULL_COPY_MS &&
    server.every((r) => r.key_tag === tag) &&
    liveOnServer.length === Object.keys(memo.fps).length && liveOnServer.every((r) => r.id in memo.fps)
  ) {
    if (!rekeyed && wm) {
      lastCopy = { ...lastCopy, copyCount: wm.count, copyMaxAt: wm.maxAt };
    }
    return { copied: 0, rekeyed };
  }
  const writes: CopyWrite[] = [];
  const nextFps: Record<string, string> = {};
  const seal = (id: string, entry: CopyEntry | OrganizerCopyEntry) => {
    const { ciphertext, nonce } = encryptJsonAad(entry, p, loginsCopyAad(deps.pubkey, id));
    writes.push({ id, key_tag: tag, ciphertext: bytesToBase64(ciphertext), nonce: bytesToBase64(nonce), deleted: false });
  };
  // Write the single organizer row first so a 5,000-row vault cap never starves it.
  const organizer = await organizerCopy(deps);
  if (!deps.isCurrent()) return { copied: 0, rekeyed };
  if (organizer) {
    const id = loginsRowId(idKey, organizer.item);
    const fp = loginsFingerprint(idKey, `${tag}:${JSON.stringify(organizer)}`);
    nextFps[id] = fp;
    const have = serverCurrent.get(id);
    if (!have || have.deleted || memo.fps[id] !== fp) seal(id, organizer);
  }
  // Rows the memo says are current but that hold a login's passkeys: an
  // older app writes the same row without them, and its write leaves this
  // memo as it was, so each is opened and compared once a full pass.
  const unsure = new Map<string, CopyEntry>();
  const entries = await vaultCopy(deps.loginSpaces?.()?.folders);
  if (!deps.isCurrent()) return { copied: 0, rekeyed };
  for (const entry of entries) {
    const id = loginsRowId(idKey, entry.item);
    const fp = loginsFingerprint(idKey, `${tag}:${JSON.stringify(entry)}`);
    nextFps[id] = fp;
    const have = serverCurrent.get(id);
    if (have && !have.deleted && memo.fps[id] === fp) {
      if (entry.kind === 'login' && entry.passkeys?.length) unsure.set(id, entry);
      continue;
    }
    seal(id, entry);
  }
  if (unsure.size && deps.store.copyCiphertexts) {
    const sealed = new Map((await deps.store.copyCiphertexts([...unsure.keys()])).map((r) => [r.id, r]));
    if (!deps.isCurrent()) return { copied: 0, rekeyed };
    for (const [id, entry] of unsure) {
      const row = sealed.get(id);
      let opened: CopyEntry | null = null;
      try {
        if (row && !row.deleted && row.key_tag === tag) opened = openCopyRow(p, deps.pubkey, row);
      } catch {
        // A row that does not open is written again.
      }
      if (!opened || JSON.stringify(opened) !== JSON.stringify(parseCopyEntry(entry))) seal(id, entry);
    }
  }
  for (const [id, row] of serverCurrent) {
    if (nextFps[id] || row.deleted) continue;
    writes.push({ id, key_tag: tag, ciphertext: '', nonce: '', deleted: true });
  }
  // Changed rows and deleted marks go first: they add no row, so they land at
  // the cap. New rows follow, only as many as the cap still has room for; one
  // that does not fit stays out of the memo and is tried again next pass
  // (beta #202 item 1). A row too long for the column never fits.
  const onServer = new Set(server.map((r) => r.id));
  // If an existing server row still overflows COPY_ROW_MAX_CHARS even after
  // `fitCopyEntry` stripped its optional extras, mark it deleted rather than
  // leaving a stale pre-edit copy live on the server.
  const normalizedWrites: CopyWrite[] = [];
  for (const w of writes) {
    if (w.ciphertext.length <= COPY_ROW_MAX_CHARS) {
      normalizedWrites.push(w);
    } else if (onServer.has(w.id) && !serverCurrent.get(w.id)?.deleted) {
      normalizedWrites.push({ id: w.id, key_tag: tag, ciphertext: '', nonce: '', deleted: true });
      delete nextFps[w.id];
    } else {
      delete nextFps[w.id];
    }
  }
  const fresh = normalizedWrites.filter((w) => !onServer.has(w.id));
  const room = Math.max(0, COPY_ROW_CAP - onServer.size);
  const sent = [...normalizedWrites.filter((w) => onServer.has(w.id)), ...fresh.slice(0, room)];
  const sentIds = new Set(sent.map((w) => w.id));
  for (const w of normalizedWrites) if (!sentIds.has(w.id)) delete nextFps[w.id];
  if (!deps.isCurrent()) return { copied: 0, rekeyed };
  await deps.store.writeCopy(sent, deps.isCurrent);
  if (!deps.isCurrent()) return { copied: 0, rekeyed };
  // Rows under an older key were rewritten above or are dead: they go, but
  // only while the key is still this one. Another app may have moved it on
  // meanwhile and written rows this pass must not touch.
  // A row's id does not change with the key, so a row rewritten above is not stale.
  const stale = server.filter((r) => r.key_tag !== tag && !sentIds.has(r.id)).map((r) => r.id);
  const droppedStale = stale.length > 0 && (await deps.store.state()).keyTag === tag;
  if (!deps.isCurrent()) return { copied: 0, rekeyed };
  if (droppedStale) await deps.store.dropCopy(stale, deps.isCurrent);
  if (!deps.isCurrent()) return { copied: 0, rekeyed };
  copyFull = { pubkey: deps.pubkey, full: fresh.length > room };
  writeMemo({ pubkey: deps.pubkey, tag, fps: nextFps });
  const mutatedCopy = sent.length > 0 || droppedStale || rekeyed;
  lastCopy = {
    pubkey: deps.pubkey,
    tag,
    writes: writesNow,
    orgSig,
    at: now,
    ...(!mutatedCopy && wm ? { copyCount: wm.count, copyMaxAt: wm.maxAt } : {}),
  };
  return { copied: sent.length, rekeyed: rekeyed || droppedStale };
}

// An inbox row cannot establish pairing or replace a current half. Only a
// recorded browser left on an old tag needs a new server half after rotation.
export async function takeFreshHalves(deps: ExtensionSyncDeps, state: ExtensionState, halves: FreshHalf[]): Promise<number> {
  if (!deps.store.rehalf) return 0;
  const recorded = browserHalves(deps.readKeys(), deps.contentKey);
  const done: string[] = [];
  for (const half of halves) {
    const ext = state.extensions.find((e) => e.id === half.tokenId && e.logins && e.client === 'browser');
    if (!ext?.key_tag || !state.keyTag || ext.key_tag === state.keyTag || !recorded.has(ext.id)) {
      done.push(half.row);
      continue;
    }
    const p = loginsKeyFor(deps.readKeys(), deps.contentKey, state.keyTag);
    if (!p || !deps.isCurrent()) continue;
    try {
      await deps.store.rehalf(ext.id, state.keyTag, bytesToBase64(serverHalf(p, half.kext)), browserHalfId(half.kext));
    } catch (err) {
      // Another app changed the key first: the next pass uses the new one.
      if (err instanceof ExtensionCallError && err.code === 'key_conflict') continue;
      if (err instanceof ExtensionCallError && err.code === 'not_found') {
        done.push(half.row);
        continue;
      }
      throw err;
    }
    if (!deps.isCurrent()) return 0;
    deps.saveKeys((k) => withBrowserHalf(k, deps.contentKey, ext.id, half.kext));
    ext.key_tag = state.keyTag;
    done.push(half.row);
  }
  if (done.length && deps.isCurrent()) await deps.store.deleteInbox(done);
  return done.length;
}

/** Open one copy row: what the extension does, here for the tests. Null when
 *  the plaintext is not a copy entry this version knows. */
export function openCopyRow(p: Uint8Array, pubkey: string, row: { id: string; ciphertext: string; nonce: string }): CopyEntry | null {
  return parseCopyEntry(decryptJsonAad<unknown>(base64ToBytes(row.ciphertext), base64ToBytes(row.nonce), p, loginsCopyAad(pubkey, row.id)));
}

/** Open the organizer copy row (folders + unlocked tags), or null for any other row. */
export function openOrganizerRow(p: Uint8Array, pubkey: string, row: { id: string; ciphertext: string; nonce: string }): OrganizerCopyEntry | null {
  return parseOrganizerEntry(decryptJsonAad<unknown>(base64ToBytes(row.ciphertext), base64ToBytes(row.nonce), p, loginsCopyAad(pubkey, row.id)));
}
