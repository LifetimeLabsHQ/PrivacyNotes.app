import Dexie from 'dexie';
import { cachedMediaCount, db, type LocalNote } from '../db';
import { carrySideField } from '../localSeal';
import { markCopiesPinProtected, nextStamp } from '../notesRepo';
import { keepReplacedCopies, type PullReplacement } from '../replacedCopies';
import { oneLineTitle } from '../oneLineTitle';
import { isLocalQuotaError } from '../attachmentLimits';
import { linkDedupeKey, parseLinkBody } from '../linkBody';
import { addToContactMatchIndex, contactMatches, emptyContactMatchIndex } from '../contactBody';
import { IMPORT_SOURCE_KEY } from '../schedule';
import { normalizeJournalTrackers } from '../trackerTypes';
import { compareStamps } from '../noteMerge';
import { inSection, sectionOf } from '../sectionLock';
import { loadLocalSettings } from '../userSettings';
import i18n from '../i18n';
import { PUBKEY_OWNER_KEY } from '../authStorage';
import { customExtrasOf } from '../loginExtras';
import { storedVaultExpiryDay } from '../vaultExpiry';
import { derivedUuid } from '../derivedUuid';
import { isUuid } from '../uuid';
import { encodeStandalone, readStandalone, type TaskBody } from '../tasks/standaloneFormat';
import { silencePast } from '../tasks/taskChanges';
import { isStandaloneType } from '../tasks/standaloneType';
import { nextTask } from '../nextTask';
import { beginImportWrite, endImportWrite } from '../sync/state';
import { importSession } from './importSession';
import {
  bringsPasskey, filterDuplicateEvents, filterDuplicateNotes, filterDuplicatePasskeys,
  icsUidOf, importedEventUid, importSourceKeyOf,
} from './dedupe';
import { namedBlobIds } from './blobImport';
import type { ApplyResult, ImportedNote, ParsedImport, StagedBlob } from './types';

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:apply.${key}`, options);

/**
 * The id a note of our own backup takes when the vault lacks it: derived from
 * the account and the backup's id, so the same backup restored on two devices
 * makes one row, not two, and another account's backup never collides with a
 * row this one cannot see. A version 4 shape, so it passes every uuid check.
 */
export async function restoredId(account: string, backupId: string): Promise<string> {
  return derivedUuid('pn-restore-id-v1:' + account + ':' + backupId);
}

/** The account this device's notes belong to, or null (the demo, or none yet). */
export function localAccount(): string | null {
  try {
    return localStorage.getItem(PUBKEY_OWNER_KEY);
  } catch {
    return null;
  }
}

/**
 * Write a ParsedImport into the local Dexie store with dirty=1, so the next
 * sync pass encrypts and uploads it. Three rules decide what a note in the
 * file does to the vault, and the import preview names the one that applies
 * (PreviewPhase in ImportModal.tsx):
 *
 *   1. OUR OWN backups carry each note's id (ImportedNote.id), matched first.
 *      The newer copy wins, a copy in the local trash comes back out, and a
 *      note the vault lacks is added under a fresh id, which a second restore
 *      of the same file finds again by its exact content, so a restore run
 *      twice changes nothing.
 *   2. BOOKMARKS ('link'), CONTACTS ('contact') and EVENTS ('event') without
 *      our id use dedicated skip-only lookalike matchers against active rows
 *      (exact URL, contactMatches, iCalendar UID). A LOGIN's passkeys match by
 *      credential id: held passkeys are stripped, and a login with nothing
 *      else left is skipped whole.
 *   3. Every other foreign-app item runs through `filterDuplicateNotes`
 *      (`dedupe.ts`): skip-only against active rows of the same type by stable
 *      source identity (`sourceKey` -> `trackers.importKey`), login normalized
 *      URL + username (when no new passkeys remain), or title + content hash.
 *      Trashed rows are excluded and existing items are never overwritten.
 *
 * Large imports yield between batches inside one transaction shared
 * with staged pictures and files.
 */
const APPLY_CHUNK_ROWS = 2_000;
const DEDUPE_PAGE_ROWS = 10_000;

const ownsId = (n: ImportedNote) => typeof n.id === 'string' && n.id.length > 0;

function sameRestoreTarget(a: { type?: LocalNote['type'] }, b: { type?: LocalNote['type'] }): boolean {
  if (isStandaloneType(a.type) || isStandaloneType(b.type)) return a.type === b.type;
  return sectionOf(a) === sectionOf(b);
}

function remapGroupId(groupId: string | null, map: ReadonlyMap<string, string>, ownerId: string): string | null {
  if (!groupId) return null;
  const mapped = map.get(groupId);
  return mapped && mapped !== ownerId ? mapped : groupId;
}

function remapTaskGroups(value: TaskBody, map: ReadonlyMap<string, string>, ownerId: string): TaskBody {
  if (map.size === 0) return value;
  const groupId = remapGroupId(value.groupId, map, ownerId);
  let historyChanged = false;
  const history = value.history?.map((entry) => {
    const nextGroupId = remapGroupId(entry.groupId, map, ownerId);
    if (nextGroupId !== entry.groupId) historyChanged = true;
    return nextGroupId === entry.groupId ? entry : { ...entry, groupId: nextGroupId };
  });
  if (groupId === value.groupId && !historyChanged) return value;
  return { ...value, groupId, ...(history ? { history } : {}) };
}

export async function newContacts(incoming: ImportedNote[]) {
  let skippedDuplicates = 0;
  if (incoming.some((n) => n.type === 'contact' && !ownsId(n))) {
    const existing = await db.notes
      .filter((n) => n.type === 'contact' && n.deleted !== 1 && n.trashed !== 1)
      .toArray();
    const index = emptyContactMatchIndex();
    for (const n of existing) addToContactMatchIndex(index, n.title, n.body);
    incoming = incoming.filter((n) => {
      if (n.type !== 'contact' || ownsId(n)) return true;
      if (contactMatches(index, n.title, n.body)) {
        skippedDuplicates++;
        return false;
      }
      // The first card wins inside one file too.
      addToContactMatchIndex(index, n.title, n.body);
      return true;
    });
  }
  return { notes: incoming, skippedDuplicates };
}

export async function applyImport(
  parsed: ParsedImport,
  sourceTag?: string,
  staged: readonly StagedBlob[] = [],
  onProgress?: (written: number, total: number) => void,
  session = importSession(),
  skippedContacts?: number,
): Promise<ApplyResult> {
  const errors: string[] = [];
  const now = new Date().toISOString();
  const nowMs = Date.parse(now);
  // A stamp later than this clock is a wrong clock on the exporting device
  // or a crafted file: it must not outrank the copy the vault holds, since a
  // far-future stamp wins every later merge on every device. A stamp that
  // does not parse is refused the same way. Both land as the arrival time.
  // A plausible recent time is trusted: a restore trusts its file.
  const stampFromPast = (iso: string | undefined): string | null => {
    if (!iso) return null;
    const at = Date.parse(iso);
    // Stored in the app's own form: an older client still compares the text,
    // where "3 Jan 2024" sorts after every 2026 stamp.
    return Number.isNaN(at) || at > nowMs ? null : new Date(at).toISOString();
  };

  let incoming = parsed.notes.map(importTitle);
  let skippedDuplicates = skippedContacts ?? 0;
  // A note that carries its own id is matched on that id below, and the
  // match outranks these two lookalike rules: a contact from our own backup
  // with a newer phone number must update the row it IS, not be counted as a
  // duplicate of it. The rules keep their job for every other source.
  if (incoming.some((n) => n.type === 'link' && !ownsId(n))) {
    const keys = new Set<string>();
    const existingCount = await db.notes.count();
    if (existingCount > 0) {
      // Page over :id so deduplicating against a large sealed vault does not spike RAM.
      let lastId: string | null = null;
      for (;;) {
        const page: LocalNote[] = await (lastId === null
          ? db.notes.orderBy(':id').limit(DEDUPE_PAGE_ROWS).toArray()
          : db.notes.where(':id').above(lastId).limit(DEDUPE_PAGE_ROWS).toArray());
        if (page.length === 0) break;
        lastId = page[page.length - 1]!.id;
        for (let i = 0; i < page.length; i++) {
          const n = page[i]!;
          if (n.type === 'link' && n.deleted !== 1 && n.trashed !== 1) {
            keys.add(linkDedupeKey(parseLinkBody(n.body).url));
          }
        }
        if (page.length < DEDUPE_PAGE_ROWS) break;
      }
    }
    incoming = incoming.filter((n) => {
      if (n.type !== 'link' || ownsId(n)) return true;
      const key = linkDedupeKey(parseLinkBody(n.body).url);
      if (keys.has(key)) {
        skippedDuplicates++;
        return false;
      }
      // First occurrence wins inside one import file too.
      keys.add(key);
      return true;
    });
  }

  // Another import can save a matching card while this one sizes photos.
  if (incoming.some((n) => n.type === 'contact')) {
    const contacts = await newContacts(incoming);
    incoming = contacts.notes;
    skippedDuplicates += contacts.skippedDuplicates;
  }

  if (incoming.some(importedEventUid)) {
    const held = new Set(
      (await db.notes.filter((n) => n.type === 'event' && n.deleted !== 1 && n.trashed !== 1).toArray())
        .map((n) => icsUidOf(n.trackers))
        .filter((u): u is string => !!u),
    );
    const kept = await filterDuplicateEvents(incoming, held);
    skippedDuplicates += incoming.length - kept.length;
    incoming = kept;
  }

  if (incoming.some(bringsPasskey)) {
    const kept = await filterDuplicatePasskeys(incoming);
    skippedDuplicates += incoming.length - kept.length;
    incoming = kept;
  }

  // Everything else (notes, journals, tasks, logins, cards, identities, SSH
  // keys, Wi-Fi, drawings, files): skip-only against active non-trashed rows
  // of the same type by sourceKey, login URL+username, or title+content hash.
  const deduped = await filterDuplicateNotes(incoming, parsed.source);
  incoming = deduped.notes;
  skippedDuplicates += deduped.skippedDuplicates;

  let updated = 0;
  let unchanged = 0;
  const rawTargets = (await restoreTargets(incoming)).map((target) => ({ ...target, id: target.id ?? crypto.randomUUID() }));
  // Process taskGroup targets before taskItem targets so every restored
  // group's final id is known before any task remaps its groupId.
  const targets = rawTargets.some((t) => t.n.type === 'taskGroup') && rawTargets.some((t) => t.n.type === 'taskItem')
    ? [...rawTargets.filter((t) => t.n.type === 'taskGroup'), ...rawTargets.filter((t) => t.n.type !== 'taskGroup')]
    : rawTargets;
  const restoredIds = new Map<string, string>();
  const groupIdMap = new Map<string, string>();
  const materialize = ({ n, id, matched }: typeof targets[number], current?: LocalNote): LocalNote[] => {
    // A deleted or reclassified row cannot be the target of a restore.
    const mine = n.id && current && current.deleted !== 1 && sameRestoreTarget(current, { type: n.type || 'note' })
      ? current : undefined;
    if (!mine && (matched || current)) id = crypto.randomUUID();
    // Unchanged rows have no write, but still need their backup references.
    if (n.id && n.id !== id && !restoredIds.has(n.id)) restoredIds.set(n.id, id);
    if (n.type === 'taskGroup' && n.id && !groupIdMap.has(n.id)) groupIdMap.set(n.id, id);
    const stamp = stampFromPast(n.updatedAt);
    const edited = stampFromPast(n.editedAt ?? n.updatedAt);
    // A creation time read in the wrong unit lands in a year the server
    // refuses, so every push of the note fails.
    const created = stampFromPast(n.createdAt) ?? now;
    // The note's own id is reused ONLY when a live local row carries it. A
    // tombstone fails silently: the server drops every write to a deleted
    // note, so the copy never reaches another device. A row this account
    // cannot see (a previous account's backup) collides on the primary key.
    // A fresh id, derived by restoredId so two devices agree, syncs in both;
    // a purged note comes back as a new note.
    if (mine) {
      // The vault already has this note. Keep whichever copy is newer, which
      // is the same rule sync applies between two devices. A restore is for
      // repairing what is missing, so it never overwrites something the user
      // has edited since the backup was taken.
      const incomingAt = n.trashed ? '' : (stamp ?? '');
      if (!(incomingAt && compareStamps(incomingAt, mine.updatedAt) > 0)) {
        // Moving a note to the trash stamps it, so a copy trashed after the
        // backup always reads as the newer one, and a restore is how a
        // person gets that note back. It leaves the trash with its own
        // content, which can hold edits the backup lacks, and goes to the
        // folder the backup gives it, as a newer backup copy would.
        if (mine.trashed === 1 && !n.trashed) {
          updated++;
          let body = mine.body;
          if (mine.type === 'taskItem') {
            const decoded = readStandalone(mine);
            if (decoded.kind === 'task') {
              const silenced = silencePast(remapTaskGroups(decoded.value, groupIdMap, mine.id), new Date(nowMs));
              body = encodeStandalone(mine, silenced);
            }
          }
          return [{
            ...mine,
            body,
            trashed: 0,
            folderId: mine.type === 'taskGroup' ? null : (n.folderId ?? null),
            updatedAt: nextStamp(mine.updatedAt),
            // Out of the trash with its own text, so its last edit stands.
            editedAt: mine.editedAt ?? mine.updatedAt,
            dirty: 1,
          }];
        }
        unchanged++;
        return [];
      }
      updated++;
    }
    const tags = sourceTag && !n.tags.includes(sourceTag)
      ? [...n.tags, sourceTag]
      : n.tags;
    const trashed = n.trashed ? 1 : 0;
    const type = n.type || 'note';
    let body = n.body;
    // A file's JSON goes up to the account as it lands here, and a device on
    // an older build reads it without the read-side check (db.ts).
    let trackers: Record<string, unknown> | undefined =
      n.trackers && Object.keys(n.trackers).length > 0
        ? (type === 'journal' ? normalizeJournalTrackers(n.trackers) : { ...n.trackers })
        : undefined;
    const sourceKey = !ownsId(n) ? importSourceKeyOf(parsed.source, n) : null;
    if (sourceKey) {
      trackers = { ...trackers, [IMPORT_SOURCE_KEY]: sourceKey };
    }
    if (isStandaloneType(type)) {
      const decodeId = n.id && isUuid(n.id) && n.id.toLowerCase() === n.id ? n.id : id;
      const decoded = readStandalone({
        id: decodeId,
        type,
        title: n.title,
        body: n.body,
        folderId: n.folderId ?? null,
        archived: n.archived ? 1 : 0,
      });
      if (decoded.kind === 'task') {
        const value = silencePast(remapTaskGroups(decoded.value, groupIdMap, id), new Date(nowMs));
        body = encodeStandalone({ id, type: 'taskItem', title: n.title }, value);
        trackers = { ...trackers, taskSpace: value.spaceId, taskState: value.checked ? 'completed' : 'open' };
      } else if (decoded.kind === 'group') {
        const { taskState: _drop, ...rest } = trackers ?? {};
        trackers = { ...rest, taskSpace: decoded.value.spaceId };
      }
    }
    return [{
      id,
      title: n.title,
      body,
      tags,
      createdAt: created,
      // A trashed note's updatedAt is "when it was trashed" (trashNote()),
      // and the auto-purge (trashPurge.ts) reads it to find what outlived the
      // retention window. The source app's stamp is usually already past it,
      // so honoring it would delete every imported trashed note on the next
      // mount. Stamp them now; createdAt keeps the origin date.
      updatedAt: trashed ? now : (stamp ?? now),
      // The file's own date of the note's last edit, the creation time when
      // it gives none. A trashed note keeps it while `updatedAt` above takes
      // the time it entered this trash. Written in the app's one ISO form,
      // so the lists compare it as a string.
      editedAt: edited ? new Date(edited).toISOString() : created,
      dirty: 1,
      deleted: 0,
      trashed,
      starred: n.starred ? 1 : 0,
      // A file never lowers either flag on a note it replaces: a crafted zip
      // that names a live note's id would take it out from behind the PIN.
      // The stricter of the two copies wins.
      locked: n.locked || mine?.locked === 1 ? 1 : 0,
      pinProtected: n.pinProtected || mine?.pinProtected === 1 ? 1 : 0,
      type,
      folderId: n.folderId ?? null,
      ...(n.archived ? { archived: 1 } : {}),
      // A row whose archive flag this device never learned keeps not knowing
      // it: the backup wrote "not archived" for it only because the export
      // has no third state (sync.ts archiveUnknownOf).
      ...(!n.archived && mine?.archivedUnknown === 1 ? { archivedUnknown: 1 as const } : {}),
      ...(trackers && Object.keys(trackers).length > 0 ? { trackers } : {}),
      // A copy that replaces the local row keeps that row's record of the
      // server version it last synced, and the base beside it: its push
      // then merges field by field against that version like any edit,
      // where a row with no record merges with no base, so its later stamp
      // decides every detail the server changed since the backup.
      ...(mine
        ? {
            ...(mine.syncedNonce != null ? { syncedNonce: mine.syncedNonce } : {}),
            ...carrySideField('notes', mine),
          }
        : {}),
    }];
  };

  let storedBlobs = false;
  const rows: LocalNote[] = [];
  const writeNotes = async (batch: typeof targets) => {
    const current = batch.some(({ n }) => n.id)
      ? await db.notes.bulkGet(batch.map(({ id }) => id))
      : [];
    const copies = current.length
      ? await protectedCopies(batch.map(({ n }) => n), (_, i) => current[i])
      : undefined;
    const concurrent: PullReplacement[] = [];
    const chunk = batch.flatMap((target, i) => {
      const before = current[i];
      const copy = copies?.get(target.n);
      if (copy) {
        if (copy.exists) {
          if (target.n.id && !restoredIds.has(target.n.id)) restoredIds.set(target.n.id, copy.id);
          if (target.n.type === 'taskGroup' && target.n.id && !groupIdMap.has(target.n.id)) groupIdMap.set(target.n.id, copy.id);
          unchanged++;
          return [];
        }
        const n = before?.pinProtected ? { ...target.n, pinProtected: true } : target.n;
        return materialize({ n, id: copy.id, matched: undefined });
      }
      const write = materialize(target, before);
      if (before && write[0]?.id === before.id) {
        if (target.matched?.body !== before.body || target.matched.title !== before.title) {
          concurrent.push({ old: before, next: write[0] });
        }
      }
      return write;
    });
    if (concurrent.length) await keepReplacedCopies(concurrent);
    session.check();
    await db.notes.bulkPut(chunk);
    // A restore that puts a live note behind the PIN marks the copies this
    // device kept of it (replacedCopies.ts), as every PIN writer does.
    await markCopiesPinProtected(chunk.filter((r) => r.pinProtected === 1).map((r) => r.id));
    rows.push(...chunk);
  };

  session.check();
  const importWrite = await beginImportWrite();
  try {
    session.check();
    await db.transaction('rw', [db.notes, db.replacedCopies, db.imageCache, db.imageDedup, db.attachmentCache, db.attachmentDedup], async (tx) => session.write(tx, async () => {
      // A cache clear since preview must refuse the restore before any notes land.
      for (const file of parsed.cachedMedia ?? []) {
        if (!await cachedMediaCount(file.id, file.image)) throw new Error(file.error);
      }
      // One commit hides partial chunks even from older tabs that ignore
      // the import lock. IndexedDB also rolls the files and history back.
      for (let i = 0; i < targets.length; i += APPLY_CHUNK_ROWS) {
        session.check();
        importWrite.renew();
        const chunk = targets.slice(i, i + APPLY_CHUNK_ROWS);
        await writeNotes(chunk);
        if (targets.length > APPLY_CHUNK_ROWS) onProgress?.(i + chunk.length, targets.length);
        session.check();
        if (i + chunk.length < targets.length) await Dexie.waitFor(nextTask());
      }
      // A duplicate or a newer local row can drop the last reference.
      const named = staged.length ? namedBlobIds(rows) : null;
      for (const blob of staged) {
        if (!named?.has(blob.uuid)) continue;
        storedBlobs = true;
        session.check();
        if (blob.image) {
          await db.imageCache.put({ id: blob.uuid, data: blob.data, cachedAt: now });
          await db.imageDedup.put({ hash: blob.hash, uuid: blob.uuid, encryptedSize: 0, pendingUpload: 1 });
        } else {
          await db.attachmentCache.put({ id: blob.uuid, meta: blob.meta, data: blob.data, cachedAt: now });
          await db.attachmentDedup.put({ hash: blob.hash, uuid: blob.uuid, encryptedSize: 0, pendingUpload: 1 });
        }
      }
    }));
  } catch (err) {
    if (isLocalQuotaError(err)) throw err;
    errors.push(
      err instanceof Error
        ? err.message
        : msg('unknownWriteError')
    );
    return { imported: 0, errors, noteIds: [] };
  } finally {
    endImportWrite(importWrite);
  }

  return {
    imported: rows.length - updated,
    errors,
    noteIds: rows.map((r) => r.id),
    ...(storedBlobs ? { storedBlobs } : {}),
    ...(restoredIds.size ? { restoredIds } : {}),
    ...(skippedDuplicates > 0 ? { skippedDuplicates } : {}),
    ...(updated > 0 ? { updated } : {}),
    ...(unchanged > 0 ? { unchanged } : {}),
  };
}

// The protected original stays put. Both quota preview and the write must
// recognize a retry, even if the separate copy has since been edited.
async function protectedCopies(notes: ImportedNote[], matches: (n: ImportedNote, index: number) => LocalNote | undefined) {
  const copies = new Map<ImportedNote, { id: string; exists: boolean }>();
  const views = loadLocalSettings().protectedViews;
  const account = localAccount() ?? '';
  const pending = notes.filter((n, i) => {
    const row = matches(n, i);
    if (!n.id || !row || row.deleted === 1) return false;
    if (row.pinProtected !== 1 && !inSection(row, views)) return false;
    if (!sameRestoreTarget(n, row)) return true;
    if (n.trashed) return false;
    const at = Date.parse(n.updatedAt);
    return row.trashed === 1 || (at <= Date.now() && compareStamps(new Date(at).toISOString(), row.updatedAt) > 0);
  });
  const taken = new Set<string>();
  while (pending.length) {
    const batch = pending.splice(-APPLY_CHUNK_ROWS);
    const ids = await Dexie.waitFor(Promise.all(batch.map((n) =>
      restoredId(account, 'protected:' + (copies.get(n)?.id ?? n.id + ':' + n.updatedAt)))));
    const rows = await db.notes.bulkGet(ids);
    batch.forEach((n, i) => {
      const id = ids[i]!;
      copies.set(n, { id, exists: !!rows[i] || taken.has(id) });
      // A purged copy must not reuse a tombstone. Derive the next id from it.
      if (rows[i]?.deleted === 1) pending.push(n);
      else taken.add(id);
    });
  }
  return copies;
}

function importTitle(n: ImportedNote): ImportedNote {
  // Every title is stored on one line (see oneLineTitle). A file can hold a
  // number, a list or an object where a name belongs, while every reader of
  // a stored title takes it for a string: a number keeps its digits,
  // anything else that is not text is no title.
  const titleText = (title: unknown): string =>
    typeof title === 'string' ? title : typeof title === 'number' && Number.isFinite(title) ? String(title) : '';
  return { ...n, title: oneLineTitle(titleText(n.title)) };
}

export async function restoreAdditions(notes: ImportedNote[]) {
  const incoming = notes.map(importTitle);
  const plan = await restoreTargets(incoming);
  const copies = await protectedCopies(incoming, (_, index) => plan[index]?.matched);
  return notes.filter((_, index) => {
    const { n, matched } = plan[index]!;
    const copy = copies.get(n);
    return copy ? !copy.exists : !matched || !sameRestoreTarget(n, matched);
  });
}

async function restoreTargets(incoming: ImportedNote[]) {
  // Our own backup formats carry each note's real id, and matching on it is
  // what makes a restore repair a vault instead of doubling it. Find
  // candidates here so hashing and the content scan can stay outside
  // the write transaction. Only the transaction decides which copy wins.
  const ownIds = incoming.map((n) => n.id).filter((id): id is string => !!id);
  const localById = new Map<string, LocalNote>();
  if (ownIds.length > 0) {
    const found = await db.notes.bulkGet(ownIds);
    // bulkGet answers positionally, one slot per key, so it is walked
    // alongside the ids rather than filtered first.
    ownIds.forEach((id, i) => {
      const row = found[i];
      if (row && row.deleted !== 1) localById.set(id, row);
    });
  }
  // A note the vault lacked comes in under a fresh id (see below), so a
  // second restore cannot find it by the backup's id. Its content still finds
  // it: same type, creation time, title and body. The creation time is
  // compared as an instant: a pulled row holds the server's spelling
  // (`...T09:00:00+00:00`) and the file the app's (`...T09:00:00.000Z`);
  // text that does not parse is compared as text.
  const taskContentBody = (
    row: { id?: string; type?: string; title: string; body: string; folderId?: string | null; archived?: number | boolean },
    groupIds?: ReadonlyMap<string, string>,
  ): string => {
    if (row.type !== 'taskItem') return row.body;
    const decodeId = row.id && isUuid(row.id) && row.id.toLowerCase() === row.id
      ? row.id
      : '00000000-0000-4000-8000-000000000000';
    const decoded = readStandalone({ ...row, id: decodeId });
    if (decoded.kind !== 'task') return row.body;
    let value: TaskBody = { ...decoded.value, suppression: undefined };
    if (groupIds && groupIds.size > 0) value = remapTaskGroups(value, groupIds, decodeId);
    try {
      return encodeStandalone({ id: decodeId, type: 'taskItem', title: row.title }, value);
    } catch {
      return row.body;
    }
  };
  const contentKey = (
    n: { id?: string; type?: string; createdAt: string; title: string; body: string; folderId?: string | null; archived?: number | boolean; trackers?: Record<string, unknown> },
    groupIds?: ReadonlyMap<string, string>,
  ) => {
    const at = Date.parse(n.createdAt);
    const extra = n.type === 'custom'
      ? JSON.stringify({
          f: customExtrasOf(n.trackers).fields.map((f) => [f.label, f.type, f.value, f.slot ?? '']),
          e: storedVaultExpiryDay(n.trackers) ?? '',
        })
      : '';
    return [n.type || 'note', Number.isFinite(at) ? String(at) : n.createdAt, n.title, taskContentBody(n, groupIds), extra].join('\u0000');
  };
  // The derived id of each note the vault lacks under its own id: a live row
  // under it is an earlier restore of the same note, on this device or pulled
  // from another; any row under it (a tombstone too) keeps it from being
  // reused, and a fresh random id is taken instead.
  const account = localAccount();
  const derivedIds = new Map<string, string>();
  if (account) {
    for (const id of ownIds) if (!localById.has(id)) derivedIds.set(id, await restoredId(account, id));
  }
  const derivedRows = new Map<string, LocalNote | undefined>();
  if (derivedIds.size > 0) {
    const ids = [...derivedIds.values()];
    const found = await db.notes.bulkGet(ids);
    ids.forEach((id, i) => derivedRows.set(id, found[i]));
  }
  const derivedTaken = new Set<string>();
  const derivedLive = (backupId: string): LocalNote | undefined => {
    const row = derivedRows.get(derivedIds.get(backupId) ?? '');
    return row && row.deleted !== 1 ? row : undefined;
  };
  const localByContent = new Map<string, LocalNote[]>();
  if (incoming.some((n) => {
    if (!n.id || localById.has(n.id)) return false;
    const copy = derivedLive(n.id);
    return !copy || !sameRestoreTarget(copy, { type: n.type || 'note' });
  })) {
    const named = new Set([...ownIds, ...derivedIds.values()]);
    for (const row of await db.notes.where('deleted').equals(0).toArray()) {
      if (named.has(row.id)) continue;
      const key = contentKey(row);
      localByContent.set(key, [...(localByContent.get(key) ?? []), row]);
    }
  }

  // Resolve taskGroup targets before taskItem targets so remapped groupIds
  // match cleanly on repeat restores in empty/demo vaults while keeping
  // original indices intact for restoreAdditions.
  const groupIds = new Map<string, string>();
  const plan = Array.from<{ n: ImportedNote; id: string | undefined; matched: LocalNote | undefined }>({ length: incoming.length });
  const resolveAt = (index: number) => {
    const n = incoming[index]!;
    // Retain a cross-section match for the protection check inside the write.
    const mine = n.id
      ? localById.get(n.id) ?? derivedLive(n.id) ?? localByContent.get(contentKey(n, groupIds))?.shift()
      : undefined;
    // A note the vault lacks takes its derived id (restoredId), unless a row
    // already holds that id, or another note of this file took it.
    const derivedId = n.id ? derivedIds.get(n.id) : undefined;
    const useDerived = !mine && derivedId !== undefined && !derivedRows.get(derivedId) && !derivedTaken.has(derivedId);
    if (useDerived) derivedTaken.add(derivedId);
    const id = mine?.id ?? (useDerived ? derivedId : undefined);
    if (n.type === 'taskGroup' && n.id && id && id !== n.id) groupIds.set(n.id, id);
    plan[index] = { n, id, matched: mine };
  };
  for (let i = 0; i < incoming.length; i++) if (incoming[i]!.type === 'taskGroup') resolveAt(i);
  for (let i = 0; i < incoming.length; i++) if (incoming[i]!.type !== 'taskGroup') resolveAt(i);
  return plan;
}
