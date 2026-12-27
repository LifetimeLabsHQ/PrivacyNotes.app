import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { liveQuery } from 'dexie';
import { attachmentCacheKeys, attachmentCacheUuid, db, type LocalNote } from './db';
import { Callout } from './ui';
import { countUnsyncedNotes } from './notesRepo';
import { countUnopenedCopiesHere } from './unopenedNotes';
import { deriveDisplayTitle } from './notesViewUtils';
import { attachmentLinks, unescapeMarkdownText } from './fileNames';
import { isDemoMode } from './demo';
import { getPushFailures } from './pushFailures';

/**
 * "Never backed up": a note the server has never confirmed.
 *
 * Every accepted push and every pulled row stamps `syncedNonce`, so a row
 * with an unsynced change and no nonce exists on this device only. That
 * is the one class of note a permanent delete or a chosen sign-out
 * destroys outright, and the confirms for both say so before the click.
 * A stale row with a nonce is deliberately NOT in this class: the server
 * holds an older copy, so deleting it loses an edit, never the note. The
 * one stale case that still gets a line is a note the last pass could
 * not push (pushFailures.ts): its latest changes exist here only, and a
 * note that grew past the size limit after one successful push is
 * exactly that.
 *
 * Demo never syncs, so every demo row would qualify; the queries return
 * nothing there rather than warn about a promise demo never made.
 */
export function isNeverBackedUp(n: Pick<LocalNote, 'dirty' | 'syncedNonce'>): boolean {
  return n.dirty !== 0 && n.syncedNonce == null;
}

/** `only`: ids that exist on this device only. `changes`: ids with a
 *  server copy whose latest changes the last pass could not push. */
async function countNotBackedUp(ids: readonly string[]): Promise<{ only: number; changes: number }> {
  if (ids.length === 0 || isDemoMode()) return { only: 0, changes: 0 };
  const rows = await db.notes.bulkGet([...ids]);
  const failing = getPushFailures();
  let only = 0;
  let changes = 0;
  for (const r of rows) {
    if (!r) continue;
    if (isNeverBackedUp(r)) only += 1;
    else if (r.dirty !== 0 && failing.has(r.id)) changes += 1;
  }
  return { only, changes };
}

/** Every live note whose latest version exists on this device only, for
 *  the sign-out confirm: never pushed, or refused on the last pass. */
export async function listNeverBackedUp(): Promise<Array<{ id: string; title: string }>> {
  if (isDemoMode()) return [];
  const rows = await db.notes.where('dirty').anyOf(1, 2).toArray();
  const failing = getPushFailures();
  return rows
    .filter((r) => r.deleted !== 1 && (r.syncedNonce == null || failing.has(r.id)))
    .map((r) => ({ id: r.id, title: deriveDisplayTitle(r) }));
}

/** The notes and blobs a full wipe of this device destroys outright. */
interface OnlyOnThisDevice {
  /** Notes with a change the server has not confirmed, pending tombstones
   *  included: the same rows the sign-out flush tries to push. */
  notes: number;
  /** Pictures and files the server does not hold. */
  files: number;
  /** Notes whose server row this device cannot open, held here and not
   *  already in `notes` (unopenedNotes.ts): the copy here may be the only
   *  good one. */
  unopened?: number;
}

const NOTHING: OnlyOnThisDevice = { notes: 0, files: 0, unopened: 0 };

/** The local-only sync panel and sign-out confirm count files, even when
 *  an offline restore cached each part separately. Read only keys here. */
export async function countLocalVaultItems(): Promise<OnlyOnThisDevice> {
  const [notes, imgIds, attIds, gcIds] = await Promise.all([
    db.notes.where('deleted').equals(0).count(),
    db.imageCache.toCollection().primaryKeys(),
    db.attachmentCache.toCollection().primaryKeys(),
    db.blobGC.toCollection().primaryKeys(),
  ]);
  const files = new Set(imgIds);
  for (const id of attIds) files.add(attachmentCacheUuid(id));
  for (const uuid of gcIds) files.delete(uuid);
  return { notes, files: files.size };
}

/** The line a local wipe shows before it runs: what exists only on this
 *  device and dies with it, or null when nothing does. Shared by the Danger
 *  zone and the dead man's switch dialog, so both name the loss the same way. */
export function describeOnlyHere(t: (...args: [key: string] | [key: string, opts: Record<string, unknown>]) => string, atStake: OnlyOnThisDevice): string | null {
  const noteCount = atStake.notes + (atStake.unopened ?? 0);
  const notes = t('settings:danger.unsyncedNotes', { count: noteCount });
  const files = t('settings:danger.unsyncedFiles', { count: atStake.files });
  const items =
    noteCount > 0 && atStake.files > 0
      ? t('settings:danger.unsyncedBoth', { notes, files })
      : noteCount > 0 ? notes : files;
  const total = noteCount + atStake.files;
  return total > 0 ? t('settings:danger.localUnsynced', { count: total, items }) : null;
}

/** A blob row waiting to upload (1) or refused for good (2): its cached
 *  bytes are the only copy. The dedup tables are never sealed, so a value
 *  filter reads them without the key. */
const blobOnlyHere = (r: { pendingUpload?: number }) => r.pendingUpload === 1 || r.pendingUpload === 2;

type UnsyncedFileStatus = 'refused' | 'quota' | 'uploading';

interface UnsyncedFileItem {
  uuid: string;
  kind: 'image' | 'attachment';
  status: UnsyncedFileStatus;
  /** Filename when available and safe to show (never read from a PIN-protected note). */
  filename: string | null;
  /** Live note that references this file, if any. */
  noteId: string | null;
  /** Display title of the owning note (stored title only when PIN-protected). */
  noteTitle: string | null;
  /** True when the owning note is a standalone Files entry (type === 'file'). */
  standalone: boolean;
}

const FILE_STATUS_RANK: Record<UnsyncedFileStatus, number> = {
  refused: 0,
  quota: 1,
  uploading: 2,
};

const NO_UNSYNCED_FILES: UnsyncedFileItem[] = [];

/**
 * Every picture and attachment that exists on this device only (waiting to
 * upload, blocked by storage quota, or permanently refused by the server),
 * with its filename and owning note resolved from local IndexedDB. Ordered
 * most-urgent first (refused, quota-blocked, uploading). Never reveals
 * filenames or body text from PIN-protected notes.
 */
export async function listUnsyncedFiles(): Promise<UnsyncedFileItem[]> {
  if (isDemoMode()) return [];
  const [imgRows, attRows] = await Promise.all([
    db.imageDedup.filter(blobOnlyHere).toArray(),
    db.attachmentDedup.filter(blobOnlyHere).toArray(),
  ]);
  if (imgRows.length === 0 && attRows.length === 0) return [];

  const byUuid = new Map<string, { uuid: string; kind: 'image' | 'attachment'; status: UnsyncedFileStatus }>();
  const addRow = (kind: 'image' | 'attachment', r: { uuid: string; pendingUpload?: number; quotaBlocked?: number }) => {
    const status: UnsyncedFileStatus =
      r.pendingUpload === 2 ? 'refused' : r.quotaBlocked === 1 ? 'quota' : 'uploading';
    const prev = byUuid.get(r.uuid);
    if (!prev || FILE_STATUS_RANK[status] < FILE_STATUS_RANK[prev.status]) {
      byUuid.set(r.uuid, { uuid: r.uuid, kind, status });
    }
  };
  for (const r of imgRows) addRow('image', r);
  for (const r of attRows) addRow('attachment', r);

  const entries = [...byUuid.values()];
  const attUuids = entries.filter((e) => e.kind === 'attachment').map((e) => e.uuid);
  const cachedNameByUuid = new Map<string, string>();
  if (attUuids.length) {
    await db.attachmentCache.where('id').anyOf(attUuids.flatMap(attachmentCacheKeys)).each(row => {
      const name = row.meta.name?.trim();
      if (name) cachedNameByUuid.set(attachmentCacheUuid(row.id), name);
    });
  }

  const wanted = new Set(byUuid.keys());
  const ownerByUuid = new Map<string, { note: LocalNote; linkName: string | null }>();
  await db.notes
    .where('deleted')
    .equals(0)
    .each((note) => {
      if (!note.body) return;
      let links: ReturnType<typeof attachmentLinks> | null = null;
      for (const uuid of wanted) {
        if (!note.body.includes(uuid)) continue;
        const existing = ownerByUuid.get(uuid);
        if (existing) {
          const existingGated = existing.note.pinProtected === 1;
          const nextGated = note.pinProtected === 1;
          // Prefer a non-PIN note over a PIN-protected one, and a standalone
          // Files entry over an embedded copy so Open lands on the file itself.
          if (!existingGated && (nextGated || existing.note.type === 'file')) continue;
        }
        let linkName: string | null = null;
        if (note.pinProtected !== 1) {
          if (links === null) links = attachmentLinks(note.body);
          const match = links.find((l) => l.uuid === uuid);
          const cleaned = match ? unescapeMarkdownText(match.name).trim() : '';
          if (cleaned) linkName = cleaned;
        }
        ownerByUuid.set(uuid, { note, linkName });
      }
    });

  return entries
    .map((e): UnsyncedFileItem => {
      const owner = ownerByUuid.get(e.uuid);
      if (owner) {
        const gated = owner.note.pinProtected === 1;
        const standalone = owner.note.type === 'file';
        return {
          uuid: e.uuid,
          kind: e.kind,
          status: e.status,
          filename: gated ? null : (owner.linkName ?? cachedNameByUuid.get(e.uuid) ?? null),
          noteId: owner.note.id,
          noteTitle: deriveDisplayTitle(owner.note, gated),
          standalone,
        };
      }
      return {
        uuid: e.uuid,
        kind: e.kind,
        status: e.status,
        filename: cachedNameByUuid.get(e.uuid) ?? null,
        noteId: null,
        noteTitle: null,
        standalone: false,
      };
    })
    .sort((a, b) => FILE_STATUS_RANK[a.status] - FILE_STATUS_RANK[b.status]);
}

/** Reactive list of files on this device only, while `active`. */
export function useUnsyncedFiles(active: boolean): UnsyncedFileItem[] {
  const [files, setFiles] = useState<UnsyncedFileItem[]>(NO_UNSYNCED_FILES);
  useEffect(() => {
    if (!active) {
      setFiles(NO_UNSYNCED_FILES);
      return;
    }
    const sub = liveQuery(listUnsyncedFiles).subscribe({
      next: setFiles,
      error: () => setFiles(NO_UNSYNCED_FILES),
    });
    return () => sub.unsubscribe();
  }, [active]);
  return files;
}

/** Human-readable label for an unsynced file in sign-out and ID & Sync. */
export function formatUnsyncedFileLabel(
  item: UnsyncedFileItem,
  t: (...args: [key: string] | [key: string, opts: Record<string, unknown>]) => string,
): string {
  const fallback = item.kind === 'image'
    ? t('media:attachment.imageAlt')
    : t('media:attachment.fallbackName');
  if (item.standalone) {
    return item.filename || item.noteTitle || fallback;
  }
  const base = item.filename || fallback;
  if (item.noteTitle) {
    return t('settings:syncPanel.fileInNote', { name: base, note: item.noteTitle });
  }
  return base;
}

/**
 * The notes and blobs a full wipe of this device destroys. The two wipes a
 * person starts on purpose, a chosen sign-out and "Delete local data" in the
 * Danger zone, name these counts before they run: the sign-out's final
 * flush pushes notes and never a blob, the Danger zone pushes nothing, and
 * both wipes take the blob caches with them. Neither sends a note whose
 * server row this device cannot open (`unopened`, beta #203): its copy here
 * goes too. A forced sign-out keeps all of
 * it (clearLocalDatabase with keepUnsyncedNotes). An unpushed settings
 * change is not counted here: a chosen sign-out waits for its upload and
 * asks when it cannot finish (signOutUpload.ts), and the Danger zone does
 * not push it.
 */
let extraUnsyncedCounter: (() => Promise<number>) | null = null;

/** Registers a phone-only unsynced item counter (e.g. pending VaultInbox rows)
 *  without pulling mobile IPC modules into desktop sub-windows. */
export function registerExtraUnsyncedCounter(counter: (() => Promise<number>) | null): void {
  extraUnsyncedCounter = counter;
}

export async function countOnlyOnThisDevice(): Promise<OnlyOnThisDevice> {
  if (isDemoMode()) return NOTHING;
  const notes = await countUnsyncedNotes();
  const images = await db.imageDedup.filter(blobOnlyHere).count();
  const attachments = await db.attachmentDedup.filter(blobOnlyHere).count();
  let extra = 0;
  if (extraUnsyncedCounter) {
    try {
      extra = await extraUnsyncedCounter();
    } catch { /* ignore */ }
  }
  return { notes: notes + extra, files: images + attachments, unopened: await countUnopenedCopiesHere() };
}

/**
 * Whether a chosen sign-out may skip its confirm. A custodial account keeps
 * its phrase on the server for a one-click return, and "Don't remind me
 * again" opts out of the phrase reminder. Each skips that reminder and
 * nothing else: neither is consent to losing data, so anything that exists
 * only on this device opens the confirm for every account. Same principle
 * as the forced sign-out's guard (#121).
 */
export function maySkipSignOutConfirm(
  atStake: OnlyOnThisDevice,
  who: { custodial: boolean; dontRemind: boolean; localOnly?: boolean },
): boolean {
  if (who.localOnly) return false;
  return atStake.notes === 0 && atStake.files === 0 && !atStake.unopened && (who.custodial || who.dontRemind);
}

/** The same counts, live while `active`: a pass that lands while the
 *  confirm is open changes what the wipe would cost, and the line follows. */
export function useOnlyOnThisDevice(active: boolean): OnlyOnThisDevice {
  const [counts, setCounts] = useState(NOTHING);
  useEffect(() => {
    if (!active) {
      setCounts(NOTHING);
      return;
    }
    const sub = liveQuery(countOnlyOnThisDevice).subscribe({
      next: setCounts,
      error: () => setCounts(NOTHING),
    });
    return () => sub.unsubscribe();
  }, [active]);
  return counts;
}

/** Reactive counts for a confirm dialog. Keyed on the id list's content,
 *  so a caller may pass a fresh array on every render. */
function useNotBackedUpCounts(ids: readonly string[] | null): { only: number; changes: number } {
  const [counts, setCounts] = useState({ only: 0, changes: 0 });
  const key = ids ? ids.join('|') : '';
  useEffect(() => {
    let cancelled = false;
    if (!key) {
      setCounts({ only: 0, changes: 0 });
      return;
    }
    void countNotBackedUp(key.split('|')).then((n) => {
      if (!cancelled) setCounts(n);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);
  return counts;
}

/**
 * The amber line inside a permanent-delete confirm. Renders nothing when
 * every target has a server copy, so the confirms stay as they were for
 * the common case.
 */
export function NeverBackedUpNotice({ ids }: { ids: readonly string[] | null }) {
  const { t } = useTranslation('common');
  const { only, changes } = useNotBackedUpCounts(ids);
  if (only === 0 && changes === 0) return null;
  const single = (ids?.length ?? 0) === 1;
  return (
    <Callout tone="warning" className="mt-3">
      <span className="block space-y-1">
        {only > 0 && <span className="block">{single ? t('neverBackedUp.one') : t('neverBackedUp.some', { count: only })}</span>}
        {changes > 0 && <span className="block">{single ? t('neverBackedUp.changesOne') : t('neverBackedUp.changesSome', { count: changes })}</span>}
      </span>
    </Callout>
  );
}
