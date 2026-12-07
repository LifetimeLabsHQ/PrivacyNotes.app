import { db, type LocalNote } from '../db';
import { carrySideField } from '../localSeal';
import { markCopiesPinProtected, nextStamp } from '../notesRepo';
import { oneLineTitle } from '../oneLineTitle';
import { linkDedupeKey, parseLinkBody } from '../linkBody';
import { addToContactMatchIndex, contactMatches, emptyContactMatchIndex } from '../contactBody';
import { SOURCE_IDENTITY_KEY } from '../schedule';
import { normalizeJournalTrackers } from '../trackerTypes';
import { compareStamps } from '../noteMerge';
import { sectionOf } from '../sectionLock';
import i18n from '../i18n';
import { PUBKEY_OWNER_KEY } from '../authStorage';
import { sha256Hex } from '../sha256Hex';
import type { ApplyResult, ImportedNote, ParsedImport, StagedBlob } from './types';

const msg = (key: string, options: Record<string, unknown> = {}): string => i18n.t(`importLog:apply.${key}`, options);

/**
 * The id a note of our own backup takes when the vault lacks it: derived from
 * the account and the backup's id, so the same backup restored on two devices
 * before either has uploaded makes one row, not two (beta #197 item 6). The
 * second insert then meets the first on the server and settles on the equal
 * row. Another account derives another id, so a backup from a previous
 * account never collides with a row this one cannot see. A version 4 shape,
 * so it passes every uuid check.
 */
export async function restoredId(account: string, backupId: string): Promise<string> {
  const hex = (await sha256Hex(new TextEncoder().encode(`pn-restore-id-v1:${account}:${backupId}`))).slice(0, 32).split('');
  hex[12] = '4';
  hex[16] = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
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
 *   1. OUR OWN backups carry each note's id (ImportedNote.id), and it is
 *      matched first. The newer copy wins, a copy in the local trash comes
 *      back out, and a note the vault lacks is added under a fresh id, which
 *      a second restore of the same file finds again by its content, so a
 *      restore run twice changes nothing. The content match is exact: a note
 *      the first restore added and the user then edited is added again.
 *   2. BOOKMARKS ('link' rows) and CONTACTS ('contact' rows) without our id
 *      are matched as lookalikes, because each carries an identity of its
 *      own: a bookmark by its exact URL against the ones not in the trash, a
 *      contact through the matcher in contactBody.ts (uid first, then name
 *      plus a shared number, then a shared email). A match is counted as
 *      skipped and left alone, never merged. Generalizing this to other
 *      sources is backlog #155.
 *   3. Every other note lands under a fresh UUID and is never matched. Ids
 *      from another app live in another namespace, where reusing them would
 *      risk a collision with a real PrivacyNotes id, so importing the same
 *      file again adds everything again, which the preview warns about
 *      before the user confirms. A backup written before ids were carried
 *      has none, so it falls here too.
 *
 * We write in one Dexie transaction so the import is atomic - either
 * every note lands, or (on error) the whole thing rolls back and the
 * local DB is unchanged. The pictures and files `importBlobs` staged for
 * these notes are written in the same transaction, so a failed write keeps
 * none of them either (backlog 217).
 */
export async function applyImport(
  parsed: ParsedImport,
  sourceTag?: string,
  staged: readonly StagedBlob[] = [],
): Promise<ApplyResult> {
  const errors: string[] = [];
  const now = new Date().toISOString();
  const nowMs = Date.parse(now);
  // A timestamp read from a file is a claim about the past, and the one thing
  // this device can check is that it IS the past. A stamp later than this
  // clock is a wrong clock on the exporting device or a crafted file, and
  // either way it must not outrank the copy the vault holds, nor enter the
  // vault, where a stamp from the far future wins every later merge on every
  // device. A stamp that does not parse is refused the same way. Both land as
  // the time the note actually arrived. What this does not decide is a file
  // that claims a plausible recent time: a restore trusts the file it is
  // handed, and that is the feature.
  const stampFromPast = (iso: string | undefined): string | null => {
    if (!iso) return null;
    const at = Date.parse(iso);
    // Stored in the app's own form: sync and the restore check below read
    // stamps as instants now, but an older client still compares the text,
    // where "3 Jan 2024" sorts after every 2026 stamp.
    return Number.isNaN(at) || at > nowMs ? null : new Date(at).toISOString();
  };

  // Every title is stored on one line, whichever importer read it and from
  // what: the matching below and the stored row both see it that way. See
  // oneLineTitle for why a line break cannot stay in a title.
  // A title is text. An importer hands on what the file holds, and a file
  // can hold a number, a list or an object where a name belongs, while every
  // reader of a stored title takes it for a string. A number keeps its
  // digits; anything else that is not text is no title.
  const titleText = (title: unknown): string =>
    typeof title === 'string' ? title : typeof title === 'number' && Number.isFinite(title) ? String(title) : '';
  let incoming = parsed.notes.map((n) => ({ ...n, title: oneLineTitle(titleText(n.title)) }));
  let skippedDuplicates = 0;
  // A note that carries its own id is matched on that id below, and the
  // match outranks these two lookalike rules: a contact from our own backup
  // with a newer phone number must update the row it IS, not be counted as a
  // duplicate of it. The rules keep their job for every other source.
  const ownsId = (n: ImportedNote) => typeof n.id === 'string' && n.id.length > 0;
  if (incoming.some((n) => n.type === 'link' && !ownsId(n))) {
    const existing = await db.notes
      .filter((n) => n.type === 'link' && n.deleted !== 1 && n.trashed !== 1)
      .toArray();
    const keys = new Set(existing.map((n) => linkDedupeKey(parseLinkBody(n.body).url)));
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

  // EVENTS from a calendar file carry the UID of the event they came from.
  // A series whose UID the vault holds is skipped whole, its changed
  // occurrences with it, so a second import never adds a moved occurrence
  // while the old day stays live in the series. An event the .ics writer
  // named after one of this vault's items (`<id>@privacynotes.app`) is that
  // item. Skipped, never merged, like the two rules above.
  // Spec: docs/internal/specs/google-calendar-import.md (section 4.10)
  if (incoming.some((n) => n.type === 'event' && !ownsId(n) && icsUidOf(n.trackers))) {
    const held = new Set(
      (await db.notes.filter((n) => n.type === 'event' && n.deleted !== 1 && n.trashed !== 1).toArray())
        .map((n) => icsUidOf(n.trackers))
        .filter((u): u is string => !!u),
    );
    const ownIdsNamed = [...new Set(incoming.map((n) => OWN_UID.exec(icsUidOf(n.trackers) ?? '')?.[1]).filter((id): id is string => !!id))];
    const liveOwn = new Set(
      (await db.notes.bulkGet(ownIdsNamed))
        .filter((r): r is LocalNote => !!r && r.deleted !== 1 && r.trashed !== 1)
        .map((r) => r.id),
    );
    incoming = incoming.filter((n) => {
      if (n.type !== 'event' || ownsId(n)) return true;
      const uid = icsUidOf(n.trackers);
      if (!uid) return true;
      const own = OWN_UID.exec(uid)?.[1];
      if (held.has(uid) || (own && liveOwn.has(own))) {
        skippedDuplicates++;
        return false;
      }
      return true;
    });
  }

  // Our own backup formats carry each note's real id, and matching on it is
  // what makes a restore repair a vault instead of doubling it. Read the
  // local side once, in order, so a note's decision is made against the copy
  // the vault actually holds.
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
  // second restore of the same file cannot find it by the backup's id and
  // would add it again. Its content still finds it: the same type, creation
  // time, title and body. A row the file names by its own id is left to
  // that match. The creation time is compared as an instant: a pulled row
  // holds the server's spelling (`...T09:00:00+00:00`) and the file the
  // app's (`...T09:00:00.000Z`) for the same moment; text that does not
  // parse is compared as text.
  const contentKey = (n: { type?: string; createdAt: string; title: string; body: string }) => {
    const at = Date.parse(n.createdAt);
    return [n.type || 'note', Number.isFinite(at) ? String(at) : n.createdAt, n.title, n.body].join('\u0000');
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
  if (incoming.some((n) => n.id && !localById.has(n.id))) {
    const named = new Set([...ownIds, ...derivedIds.values()]);
    for (const row of await db.notes.where('deleted').equals(0).toArray()) {
      if (named.has(row.id)) continue;
      const key = contentKey(row);
      localByContent.set(key, [...(localByContent.get(key) ?? []), row]);
    }
  }
  let updated = 0;
  let unchanged = 0;

  const rows: LocalNote[] = incoming.flatMap((n) => {
    // One copy in the vault answers for one note in the file. A file that
    // gives a live item a type of another section would move it out of a
    // shut section (a login out of the Vault), and its body would not fit
    // the live type either: that copy comes in beside it under a fresh id,
    // and the live row is left alone (beta #199 item 8).
    const byId = n.id ? localById.get(n.id) : undefined;
    const crosses = byId !== undefined && sectionOf({ type: n.type || 'note' }) !== sectionOf(byId);
    const derived = n.id && !byId ? derivedLive(n.id) : undefined;
    const mine = n.id && !crosses
      ? byId ?? (derived && sectionOf({ type: n.type || 'note' }) === sectionOf(derived) ? derived : undefined) ?? localByContent.get(contentKey(n))?.shift()
      : undefined;
    const stamp = stampFromPast(n.updatedAt);
    const edited = stampFromPast(n.editedAt ?? n.updatedAt);
    // The note's own id is reused ONLY when a live local row carries it. Two
    // states make reuse a silent, permanent failure: a tombstone, because the
    // server drops every write to a deleted note without an error, so a
    // restored copy under that id sits dirty for ever and never reaches
    // another device; and a row this account cannot see, which is what a
    // backup from a previous account looks like after a lost phrase, because
    // the id is the table's primary key and the insert collides. A fresh id
    // syncs in both cases. The cost is that a purged note comes back as a
    // new note rather than as itself. That fresh id is derived from the
    // account and the backup's id (restoredId), so two devices restoring the
    // same file make the same row.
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
          return [{
            ...mine,
            trashed: 0,
            folderId: n.folderId ?? null,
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
    // A note the vault lacks takes its derived id (restoredId), unless a row
    // already holds that id, or another note of this file took it.
    const derivedId = n.id ? derivedIds.get(n.id) : undefined;
    const useDerived = !mine && derivedId !== undefined && !crosses && !derivedRows.get(derivedId) && !derivedTaken.has(derivedId);
    if (useDerived) derivedTaken.add(derivedId);
    return {
      id: mine ? mine.id : useDerived ? derivedId : crypto.randomUUID(),
      title: n.title,
      body: n.body,
      tags,
      createdAt: n.createdAt || now,
      // A trashed note's updatedAt doubles as "when it was trashed" -
      // that is the invariant trashNote() establishes, and the auto-purge
      // (trashPurge.ts, run by useTrashAutoPurge.ts) reads updatedAt to
      // decide what has outlived the retention window. Imported notes
      // carry the source app's original
      // timestamp, which for anything the user deleted a while ago is
      // already past the window, so honoring it here permanently deletes
      // every imported trashed note seconds after the import lands (the
      // purge effect runs on the very next mount). Stamp them as trashed
      // now: the note entered THIS trash today, so the user gets the full
      // retention window to rescue anything. createdAt is untouched, so
      // the note's origin date survives.
      updatedAt: trashed ? now : (stamp ?? now),
      // The file's own date of the note's last edit, the creation time when
      // it gives none. A trashed note keeps it while `updatedAt` above takes
      // the time it entered this trash. Written in the app's one ISO form,
      // so the lists compare it as a string.
      editedAt: edited ? new Date(edited).toISOString() : (n.createdAt || now),
      dirty: 1,
      deleted: 0,
      trashed,
      starred: n.starred ? 1 : 0,
      // A file never lowers either flag on a note it replaces: a crafted zip
      // that names a live note's id would take it out from behind the PIN
      // (beta #154.1). The stricter of the two copies wins.
      locked: n.locked || mine?.locked === 1 ? 1 : 0,
      pinProtected: n.pinProtected || mine?.pinProtected === 1 ? 1 : 0,
      type: n.type || 'note',
      folderId: n.folderId ?? null,
      ...(n.archived ? { archived: 1 } : {}),
      // A row whose archive flag this device never learned keeps not knowing
      // it: the backup wrote "not archived" for it only because the export
      // has no third state (sync.ts archiveUnknownOf).
      ...(!n.archived && mine?.archivedUnknown === 1 ? { archivedUnknown: 1 as const } : {}),
      // A file's JSON goes up to the account as it lands here, and a device on
      // an older build reads it without the read-side check (db.ts).
      ...(n.trackers && Object.keys(n.trackers).length > 0
        ? { trackers: (n.type || 'note') === 'journal' ? normalizeJournalTrackers(n.trackers) : n.trackers }
        : {}),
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
    };
  });

  try {
    await db.transaction('rw', [db.notes, db.replacedCopies, db.imageCache, db.imageDedup, db.attachmentCache, db.attachmentDedup], async () => {
      for (const blob of staged) {
        if (blob.image) {
          await db.imageCache.put({ id: blob.uuid, data: blob.data, cachedAt: now });
          await db.imageDedup.put({ hash: blob.hash, uuid: blob.uuid, encryptedSize: 0, pendingUpload: 1 });
        } else {
          await db.attachmentCache.put({ id: blob.uuid, meta: blob.meta, data: blob.data, cachedAt: now });
          await db.attachmentDedup.put({ hash: blob.hash, uuid: blob.uuid, encryptedSize: 0, pendingUpload: 1 });
        }
      }
      await db.notes.bulkPut(rows);
      // A restore that puts a live note behind the PIN marks the copies this
      // device kept of it (replacedCopies.ts), as every PIN writer does.
      await markCopiesPinProtected(rows.filter((r) => r.pinProtected === 1).map((r) => r.id));
    });
  } catch (err) {
    errors.push(
      err instanceof Error
        ? err.message
        : msg('unknownWriteError')
    );
    return { imported: 0, errors, noteIds: [] };
  }

  return {
    imported: rows.length - updated,
    errors,
    noteIds: rows.map((r) => r.id),
    ...(skippedDuplicates > 0 ? { skippedDuplicates } : {}),
    ...(updated > 0 ? { updated } : {}),
    ...(unchanged > 0 ? { unchanged } : {}),
  };
}

/** The UID an imported event carries in its source identity, or null. */
function icsUidOf(trackers: Record<string, unknown> | undefined): string | null {
  const v = trackers?.[SOURCE_IDENTITY_KEY];
  if (!v || typeof v !== 'object') return null;
  const uid = (v as { uid?: unknown }).uid;
  return typeof uid === 'string' && uid ? uid : null;
}

/** The UID the .ics writer gives an item of this vault. */
const OWN_UID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})@privacynotes\.app$/i;
