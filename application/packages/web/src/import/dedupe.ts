/**
 * Skip-only duplicate filter for foreign-app imports (non-backup, non-link/contact/event).
 * Matches pre-existing active non-trashed rows of the same type so first-run output stays
 * byte-identical: `trackers.importKey`, login URL + username, full structured signature
 * for `custom` items, or type/day/title + SHA-256 body.
 */
import { formatFileSize } from '../attachmentValidation';
import { addToContactMatchIndex, contactMatches, emptyContactMatchIndex } from '../contactBody';
import { parseCustomBody } from '../customBody';
import { db, type LocalNote } from '../db';
import { cleanFileName, cleanMimeType } from '../fileNames';
import { linkDedupeKey, normalizeUrl, parseLinkBody } from '../linkBody';
import { loginHasPasskey, parseLoginBody, serializeLoginBody } from '../loginBody';
import { customExtrasOf, loginExtrasOf } from '../loginExtras';
import { oneLineTitle } from '../oneLineTitle';
import { IMPORT_SOURCE_KEY, SOURCE_IDENTITY_KEY } from '../schedule';
import { sha256Hex } from '../sha256Hex';
import { storedVaultKeys, vaultFiles } from '../vaultBody';
import { storedVaultExpiryDay } from '../vaultExpiry';
import { mimeFromExt, VAULT_FILE_ENTRY } from './blobImport';
import type { ImportBlob, ImportedNote, ImporterId, ParsedImport } from './types';

const DEDUPE_PAGE_ROWS = 10_000;
const SPECIAL_DEDUPE_TYPES = new Set(['link', 'contact', 'event']);
const OWN_EVENT_UID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})@privacynotes\.app$/i;

const ownsId = (n: ImportedNote) => typeof n.id === 'string' && n.id.length > 0;

/** Scoped import source identity written to `trackers.importKey`, or null. */
export function importSourceKeyOf(
  source: ImporterId | undefined,
  note: Pick<ImportedNote, 'sourceKey'>,
): string | null {
  const key = note.sourceKey?.trim();
  return source && key ? `${source}:${key}` : null;
}

function storedImportSourceKey(trackers: Record<string, unknown> | undefined): string | null {
  const v = trackers?.[IMPORT_SOURCE_KEY];
  return typeof v === 'string' && v ? v : null;
}

function normalizedLoginIdentity(body: string): string | null {
  const login = parseLoginBody(body);
  const rawUrl = login.url.trim();
  const user = login.username.trim().toLowerCase();
  if (!rawUrl || !user) return null;
  const normalized = normalizeUrl(rawUrl) ?? rawUrl.toLowerCase();
  return `${linkDedupeKey(normalized)}\u0000${user}`;
}

function journalDayOf(trackers: Record<string, unknown> | undefined): string {
  const day = trackers?.journalDate;
  return typeof day === 'string' ? day : '';
}

function titleSlotKey(
  type: string,
  trackers: Record<string, unknown> | undefined,
  title: string,
): string {
  return `${type}\u0000${type === 'journal' ? journalDayOf(trackers) : ''}\u0000${title}`;
}

/**
 * Full-content signature for `custom` Vault items: normalized title, preset,
 * website, notes, unknown body keys, resolved file references, ordered
 * `(label, type, value, slot)` tuples (excluding minted field IDs), and expiry.
 */
async function customContentSignature(
  row: { title: string; body: string; trackers?: Record<string, unknown> },
  blobs?: ReadonlyMap<string, ImportBlob>,
  blobHashCache?: WeakMap<Uint8Array, string>,
): Promise<string> {
  const body = parseCustomBody(row.body);
  const rawKeys = storedVaultKeys(row.body);
  const extraKeys: [string, unknown][] = [];
  for (const k of Object.keys(rawKeys).sort()) {
    if (k === 'preset' || k === 'website' || k === 'notes' || k === 'files') continue;
    extraKeys.push([k, rawKeys[k]]);
  }

  const fileTuples: string[][] = [];
  if (Array.isArray(rawKeys.files)) {
    const parsedFiles = vaultFiles(row.body);
    let parsedIdx = 0;
    for (const entry of rawKeys.files) {
      if (typeof entry !== 'string') continue;
      if (entry.includes('(pn:file/')) {
        const pf = parsedFiles[parsedIdx++];
        if (pf) {
          fileTuples.push(['f', pf.name, pf.size, pf.mime, pf.uuid]);
          continue;
        }
      }
      const key = VAULT_FILE_ENTRY.exec(entry)?.[1];
      const blob = key ? blobs?.get(key) : undefined;
      if (blob) {
        let hash = blobHashCache?.get(blob.data);
        if (!hash) {
          hash = await sha256Hex(blob.data);
          blobHashCache?.set(blob.data, hash);
        }
        const existing = await db.attachmentDedup.get(hash);
        const name = cleanFileName(blob.name, 'Attachment');
        const mime = cleanMimeType(blob.mime) || mimeFromExt(blob.name);
        fileTuples.push(['f', name, formatFileSize(blob.data.length), mime, existing?.uuid ?? `new:${hash}`]);
      } else {
        fileTuples.push(['raw', entry]);
      }
    }
  }

  const fields = customExtrasOf(row.trackers).fields.map((f) => [f.label, f.type, f.value, f.slot ?? '']);
  const expiry = storedVaultExpiryDay(row.trackers) ?? '';
  return sha256Hex(
    JSON.stringify({
      t: oneLineTitle(row.title),
      p: body.preset,
      w: body.website,
      n: body.notes,
      ...(extraKeys.length > 0 ? { x: extraKeys } : {}),
      f: fileTuples,
      c: fields,
      e: expiry,
    }),
  );
}

async function forEachActiveNote(visit: (note: LocalNote) => void | Promise<void>): Promise<void> {
  if (typeof db.notes.count !== 'function' || typeof db.notes.orderBy !== 'function') {
    const rows = await db.notes.where('deleted').equals(0).toArray();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      if (row.deleted === 1 || row.trashed === 1) continue;
      await visit(row);
    }
    return;
  }
  const existingCount = await db.notes.count();
  if (existingCount === 0) return;
  let lastId: string | null = null;
  for (;;) {
    const page: LocalNote[] = await (lastId === null
      ? db.notes.orderBy(':id').limit(DEDUPE_PAGE_ROWS).toArray()
      : db.notes.where(':id').above(lastId).limit(DEDUPE_PAGE_ROWS).toArray());
    if (page.length === 0) break;
    lastId = page[page.length - 1]!.id;
    for (let i = 0; i < page.length; i++) {
      const row = page[i]!;
      if (row.deleted === 1 || row.trashed === 1) continue;
      await visit(row);
    }
    if (page.length < DEDUPE_PAGE_ROWS) break;
  }
}

/**
 * Pre-blob filter for items whose `sourceKey` already exists in the vault, so
 * re-importing an archive with media skips decoding/processing photos for notes
 * that will be skipped anyway. Logins carrying passkeys wait for `apply.ts`,
 * and `custom` items always require full-content comparison instead of `sourceKey`.
 */
export async function filterKnownSourceKeyDuplicates(
  incoming: ImportedNote[],
  source: ImporterId | undefined,
): Promise<{ notes: ImportedNote[]; skippedDuplicates: number }> {
  if (!source) return { notes: incoming, skippedDuplicates: 0 };
  const candidateTypes = new Set<string>();
  for (const n of incoming) {
    const type = n.type || 'note';
    if (ownsId(n) || SPECIAL_DEDUPE_TYPES.has(type) || type === 'custom' || !n.sourceKey?.trim()) continue;
    if (type === 'login' && loginHasPasskey(n)) continue;
    candidateTypes.add(type);
  }
  if (candidateTypes.size === 0) return { notes: incoming, skippedDuplicates: 0 };

  const held = new Set<string>();
  await forEachActiveNote((row) => {
    const type = row.type || 'note';
    if (!candidateTypes.has(type)) return;
    const key = storedImportSourceKey(row.trackers);
    if (key) held.add(`${type}\u0000${key}`);
  });
  if (held.size === 0) return { notes: incoming, skippedDuplicates: 0 };

  let skippedDuplicates = 0;
  const notes = incoming.filter((n) => {
    const type = n.type || 'note';
    if (ownsId(n) || SPECIAL_DEDUPE_TYPES.has(type) || type === 'custom') return true;
    if (type === 'login' && loginHasPasskey(n)) return true;
    const key = importSourceKeyOf(source, n);
    if (key && held.has(`${type}\u0000${key}`)) {
      skippedDuplicates++;
      return false;
    }
    return true;
  });
  return { notes, skippedDuplicates };
}

/**
 * Pre-blob filter for `custom` items so exact repeat imports with attachments
 * avoid re-staging unchanged files. Never suppresses new Custom items with
 * non-custom rows or drops distinct rows within the same import file.
 */
export async function filterKnownCustomDuplicates(
  incoming: ImportedNote[],
  blobs?: ReadonlyMap<string, ImportBlob>,
): Promise<{ notes: ImportedNote[]; skippedDuplicates: number }> {
  const wantedTitles = new Set<string>();
  for (const n of incoming) {
    if (!ownsId(n) && n.type === 'custom') wantedTitles.add(oneLineTitle(n.title));
  }
  if (wantedTitles.size === 0) return { notes: incoming, skippedDuplicates: 0 };

  const held = new Set<string>();
  await forEachActiveNote(async (row) => {
    if (row.type !== 'custom') return;
    if (!wantedTitles.has(oneLineTitle(row.title))) return;
    held.add(await customContentSignature(row));
  });
  if (held.size === 0) return { notes: incoming, skippedDuplicates: 0 };

  const blobHashCache = new WeakMap<Uint8Array, string>();
  let skippedDuplicates = 0;
  const notes: ImportedNote[] = [];
  for (const n of incoming) {
    if (ownsId(n) || n.type !== 'custom') {
      notes.push(n);
      continue;
    }
    const sig = await customContentSignature(n, blobs, blobHashCache);
    if (held.has(sig)) {
      skippedDuplicates++;
      continue;
    }
    notes.push(n);
  }
  return { notes, skippedDuplicates };
}

/**
 * Full skip-only duplicate filter run inside `applyImport` after titles are
 * normalized, blobs are rewritten, and passkey dedupe has stripped held keys.
 */
export async function filterDuplicateNotes(
  incoming: ImportedNote[],
  source: ImporterId | undefined,
): Promise<{ notes: ImportedNote[]; skippedDuplicates: number }> {
  const wantedTypes = new Set<string>();
  const wantedSlots = new Set<string>();
  const wantedCustomTitles = new Set<string>();
  let needsSourceKeys = false;
  let needsLogins = false;

  for (const n of incoming) {
    const type = n.type || 'note';
    if (ownsId(n) || SPECIAL_DEDUPE_TYPES.has(type)) continue;
    if (type === 'login' && parseLoginBody(n.body).passkeys.length > 0) continue;
    wantedTypes.add(type);
    if (type === 'custom') {
      wantedCustomTitles.add(oneLineTitle(n.title));
      continue;
    }
    wantedSlots.add(titleSlotKey(type, n.trackers, n.title));
    if (importSourceKeyOf(source, n)) needsSourceKeys = true;
    if (type === 'login' && normalizedLoginIdentity(n.body)) needsLogins = true;
  }
  if (wantedTypes.size === 0) return { notes: incoming, skippedDuplicates: 0 };

  const heldSourceKeys = new Set<string>();
  const heldLogins = new Set<string>();
  const heldContent = new Set<string>();
  const heldCustom = new Set<string>();

  await forEachActiveNote(async (row) => {
    const type = row.type || 'note';
    if (!wantedTypes.has(type)) return;
    if (type === 'custom') {
      if (wantedCustomTitles.has(oneLineTitle(row.title))) {
        heldCustom.add(await customContentSignature(row));
      }
      return;
    }
    if (needsSourceKeys) {
      const key = storedImportSourceKey(row.trackers);
      if (key) heldSourceKeys.add(`${type}\u0000${key}`);
    }
    if (needsLogins && type === 'login') {
      const loginId = normalizedLoginIdentity(row.body);
      if (loginId) heldLogins.add(loginId);
    }
    const slot = titleSlotKey(type, row.trackers, row.title);
    if (wantedSlots.has(slot)) {
      heldContent.add(`${slot}\u0000${await sha256Hex(row.body)}`);
    }
  });

  if (heldSourceKeys.size === 0 && heldLogins.size === 0 && heldContent.size === 0 && heldCustom.size === 0) {
    return { notes: incoming, skippedDuplicates: 0 };
  }

  let skippedDuplicates = 0;
  const out: ImportedNote[] = [];
  for (const n of incoming) {
    const type = n.type || 'note';
    if (ownsId(n) || SPECIAL_DEDUPE_TYPES.has(type)) {
      out.push(n);
      continue;
    }
    if (type === 'login' && parseLoginBody(n.body).passkeys.length > 0) {
      out.push(n);
      continue;
    }
    if (type === 'custom') {
      if (heldCustom.size > 0 && heldCustom.has(await customContentSignature(n))) {
        skippedDuplicates++;
        continue;
      }
      out.push(n);
      continue;
    }
    const sk = importSourceKeyOf(source, n);
    if (sk && heldSourceKeys.has(`${type}\u0000${sk}`)) {
      skippedDuplicates++;
      continue;
    }
    if (type === 'login') {
      const loginId = normalizedLoginIdentity(n.body);
      if (loginId && heldLogins.has(loginId)) {
        skippedDuplicates++;
        continue;
      }
    }
    const slot = titleSlotKey(type, n.trackers, n.title);
    if (heldContent.size > 0 && heldContent.has(`${slot}\u0000${await sha256Hex(n.body)}`)) {
      skippedDuplicates++;
      continue;
    }
    out.push(n);
  }
  return { notes: out, skippedDuplicates };
}

export function icsUidOf(trackers: Record<string, unknown> | undefined): string | null {
  const v = trackers?.[SOURCE_IDENTITY_KEY];
  if (!v || typeof v !== 'object') return null;
  const uid = (v as { uid?: unknown }).uid;
  return typeof uid === 'string' && uid ? uid : null;
}

export const importedEventUid = (n: ImportedNote) => n.type === 'event' && !ownsId(n) ? icsUidOf(n.trackers) : null;

// EVENTS from a calendar file carry the UID of their source event. A
// series whose UID the vault holds is skipped whole, its changed
// occurrences too, so a second import never adds a moved occurrence while
// the old day stays live. An event named `<id>@privacynotes.app` by the
// .ics writer is that vault item. Skipped, never merged.
export async function filterDuplicateEvents(incoming: ImportedNote[], held: ReadonlySet<string>): Promise<ImportedNote[]> {
  const ownIdsNamed = [...new Set(incoming.map((n) => OWN_EVENT_UID.exec(icsUidOf(n.trackers) ?? '')?.[1]).filter((id): id is string => !!id))];
  const liveOwn = new Set(
    (await db.notes.bulkGet(ownIdsNamed))
      .filter((r): r is LocalNote => !!r && r.deleted !== 1 && r.trashed !== 1)
      .map((r) => r.id),
  );
  return incoming.filter((n) => {
    const uid = importedEventUid(n);
    if (!uid) return true;
    const own = OWN_EVENT_UID.exec(uid)?.[1];
    return !held.has(uid) && (!own || !liveOwn.has(own));
  });
}

export const bringsPasskey = (n: ImportedNote) => !ownsId(n) && loginHasPasskey(n);

// PASSKEYS: a credential id names one passkey on one site, so a login from
// a file never brings in a passkey a login already holds, in the Trash too:
// two holders of one id would have different PRF secrets. The login still
// comes in with what else it carries; one with only such passkeys is
// skipped. The first holder wins inside one file too.
export async function filterDuplicatePasskeys(incoming: ImportedNote[]): Promise<ImportedNote[]> {
  const held = new Set(
    (await db.notes.filter((n) => n.type === 'login' && n.deleted !== 1).toArray())
      .flatMap((n) => parseLoginBody(n.body).passkeys.map((p) => p.credentialId)),
  );
  return incoming.flatMap((n) => {
    if (!bringsPasskey(n)) return [n];
    const login = parseLoginBody(n.body);
    const passkeys = login.passkeys.filter((p) => !held.has(p.credentialId));
    for (const p of passkeys) held.add(p.credentialId);
    if (passkeys.length === login.passkeys.length) return [n];
    const files = storedVaultKeys(n.body).files;
    const nothingElse = !login.username && !login.password && !login.totp && !login.notes
      && loginExtrasOf(n.trackers).fields.length === 0 && !(Array.isArray(files) && files.length > 0);
    if (passkeys.length === 0 && nothingElse) return [];
    return [{ ...n, body: serializeLoginBody({ ...login, passkeys }, n.body) }];
  });
}

/**
 * Read-only preview duplicate check matching `applyImport`'s skip rules for
 * foreign imports, so the preview counts Already imported and sizes the
 * Import button to new records only before anything is written.
 */
export async function previewImportDuplicates(
  parsed: ParsedImport,
): Promise<{ newNotes: ImportedNote[]; alreadyImported: number }> {
  let incoming = parsed.notes.map((n) => ({
    ...n,
    title: oneLineTitle(typeof n.title === 'string' ? n.title : ''),
  }));
  if (incoming.every(ownsId)) {
    return { newNotes: incoming, alreadyImported: 0 };
  }
  let skipped = 0;

  if (incoming.some((n) => n.type === 'link' && !ownsId(n))) {
    const keys = new Set<string>();
    await forEachActiveNote((row) => {
      if (row.type === 'link') keys.add(linkDedupeKey(parseLinkBody(row.body).url));
    });
    incoming = incoming.filter((n) => {
      if (n.type !== 'link' || ownsId(n)) return true;
      const key = linkDedupeKey(parseLinkBody(n.body).url);
      if (keys.has(key)) { skipped++; return false; }
      keys.add(key);
      return true;
    });
  }

  if (incoming.some((n) => n.type === 'contact' && !ownsId(n))) {
    const index = emptyContactMatchIndex();
    await forEachActiveNote((row) => {
      if (row.type === 'contact') addToContactMatchIndex(index, row.title, row.body);
    });
    incoming = incoming.filter((n) => {
      if (n.type !== 'contact' || ownsId(n)) return true;
      if (contactMatches(index, n.title, n.body)) { skipped++; return false; }
      addToContactMatchIndex(index, n.title, n.body);
      return true;
    });
  }

  if (incoming.some(importedEventUid)) {
    const held = new Set<string>();
    await forEachActiveNote((row) => {
      if (row.type === 'event') {
        const uid = icsUidOf(row.trackers);
        if (uid) held.add(uid);
      }
    });
    const kept = await filterDuplicateEvents(incoming, held);
    skipped += incoming.length - kept.length;
    incoming = kept;
  }

  if (incoming.some(bringsPasskey)) {
    const kept = await filterDuplicatePasskeys(incoming);
    skipped += incoming.length - kept.length;
    incoming = kept;
  }

  if (incoming.some((n) => !ownsId(n) && n.type === 'custom')) {
    const customCheck = await filterKnownCustomDuplicates(incoming, parsed.blobs);
    incoming = customCheck.notes;
    skipped += customCheck.skippedDuplicates;
  }

  const rest = await filterDuplicateNotes(
    incoming.filter((n) => n.type !== 'custom'),
    parsed.source,
  );
  skipped += rest.skippedDuplicates;
  const keptNonCustom = new Set(rest.notes);
  const newNotes = incoming.filter((n) => n.type === 'custom' || keptNonCustom.has(n));
  return { newNotes, alreadyImported: skipped };
}
