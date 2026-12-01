/**
 * "Check my storage" (docs/contrib/own-storage.md 3.4, 8.11, fig 11; PR 3 & PR 6):
 * - Files (`checkStorage` / `uploadAgain`): names the notes refer to against the
 *   person's storage's own listing, and sizes where known. Nothing is downloaded.
 * - Step 3 stored notes (`checkNotesStorage` / `reuploadMissingNotes`): streams
 *   live stored `notes` rows against `n/<ab>/` shard listings with ZERO
 *   `objects.get` downloads. Missing or wrong-size copies are restored from
 *   server copy-week ciphertext fetched on demand and verified via
 *   `openWithRing` + `decryptNote` + `checkNoteBind` before `putVerified`, or
 *   safely re-sealed from clean local `db.notes` under a fresh 24-byte nonce.
 *
 * Imported only by the setting's own chunk (OwnStorageTab.tsx), which a
 * release build drops (decision 8).
 */
import {
  base64ToBytes,
  bindStamp,
  bytesToBase64,
  checkNoteBind,
  decryptNote,
  encryptNote,
  type SupabaseClient,
} from '@notes/shared';
import type { BlobBackend } from './blobStore';
import { db } from './db';
import { uploadAgainWhatThePurgeTook } from './imageGC';
import { epochOf, keyEpochColumn, openWithRing } from './keyRing';
import { buildSyncBase, fieldsOfLocal, laterStamp, serverStamp } from './noteMerge';
import { nextStamp } from './notesRepo';
import { listAll } from './ownStorageMove';
import { queueNames, refusedForSure, runBounded, versionName, versionObject } from './ownStorageNotes';
import { putVerified } from './ownStorageNotesMove';
import type { ObjectStore } from './ownStorageObjects';
import { recordVersionListNotes } from './ownStorageVersionList';
import {
  NOTE_MAX_STORED_BYTES,
  clientBindColumn,
  isClientBindMissing,
  rowPayloadOf,
} from './sync';
import { collectAllBlobUuids } from './vaultStorage';

const PAGE = 200;
const GC_PAGE = 500;
const LIST_CONCURRENCY = 4;

export type StorageCheck = {
  /** Files the notes refer to (in the trash too), and how many the storage lists. */
  expected: number;
  found: number;
  /** Listed at a size other than the one this device sealed. */
  sizesWrong: number;
  /** Listed, but named by no note and not waiting to be deleted (History may still hold them). */
  leftOver: number;
  /** Missing from the storage and held on this device: they can go up again. */
  missingHere: string[];
  /** Missing, and not on this device. */
  missingElsewhere: number;
};

export type MissingNoteVersion = {
  id: string;
  nonce: string;
  updatedAt: string;
  /** True when our server still holds a copy-week ciphertext (fetched and verified on demand). */
  hasServerCopy?: boolean;
  /** True when the listed object exists with a wrong or zero byte size and needs repair. */
  wrongSize?: boolean;
};

export type NotesStorageCheck = {
  expected: number;
  found: number;
  sizesWrong: number;
  leftOver: number;
  missingHere: MissingNoteVersion[];
  sizesWrongHere: MissingNoteVersion[];
  missingElsewhere: number;
};

/** The check, or null when the storage did not list. */
export async function checkStorage(store: BlobBackend): Promise<StorageCheck | null> {
  const listing = await listAll(store);
  if (!listing) return null;
  const notes = await db.notes.where('deleted').equals(0).toArray();
  const { imageUuids, fileUuids } = collectAllBlobUuids(notes);
  const expected = new Set([...imageUuids, ...fileUuids]);
  const sizes = new Map(listing.map((e) => [e.uuid, e.size]));
  const present = [...expected].filter((u) => sizes.has(u));
  const missing = [...expected].filter((u) => !sizes.has(u));
  const known = new Map<string, number>();
  for (const r of [
    ...(await db.imageDedup.where('uuid').anyOf(present).toArray()),
    ...(await db.attachmentDedup.where('uuid').anyOf(present).toArray()),
  ]) {
    if (r.encryptedSize) known.set(r.uuid, r.encryptedSize);
  }
  const queued = new Set((await db.blobGC.toArray()).map((e) => e.uuid));
  const cached = new Set([
    ...(await db.imageCache.where('id').anyOf(missing).primaryKeys()),
    ...(await db.attachmentCache.where('id').anyOf(missing).primaryKeys()),
  ]);
  const missingHere = missing.filter((u) => cached.has(u));
  return {
    expected: expected.size,
    found: present.length,
    sizesWrong: present.filter((u) => known.has(u) && sizes.get(u) !== known.get(u)).length,
    leftOver: listing.filter((e) => !expected.has(e.uuid) && !queued.has(e.uuid)).length,
    missingHere,
    missingElsewhere: missing.length - missingHere.length,
  };
}

/** The missing files this device holds, queued to go up again with the retry sweep of the next sync. */
export async function uploadAgain(uuids: string[]): Promise<void> {
  await uploadAgainWhatThePurgeTook(uuids);
}

type StoredNoteRow = {
  id: string;
  nonce: string;
  ciphertext: string | null;
  updated_at: string;
};

type CopyWeekNoteRow = {
  id: string;
  nonce: string;
  ciphertext: string | null;
  key_epoch: number | null;
  updated_at: string;
  changed_at: string;
};

function decodedBase64Length(b64: string): number | null {
  try {
    return base64ToBytes(b64).length;
  } catch {
    return null;
  }
}

/**
 * Check all live stored note versions against `n/<ab>/` shard listings with
 * zero `objects.get` downloads (docs/contrib/own-storage.md 8.11).
 * Streams `notes` page-by-page (discarding ciphertexts after each page) and
 * returns `null` on any server query error, count mismatch, or listing failure.
 */
export async function checkNotesStorage(
  supabase: SupabaseClient,
  pubkey: string,
  objects: ObjectStore,
): Promise<NotesStorageCheck | null> {
  const { count, error: countErr } = await supabase
    .from('notes')
    .select('id', { count: 'exact', head: true })
    .eq('user_pubkey', pubkey)
    .is('deleted_at', null)
    .eq('in_storage', true);
  if (countErr || count === null || count === undefined) return null;

  const shards = await objects.listShards('notes');
  if (shards === null) return null;

  const listedSizes = new Map<string, number>();
  let shardFailed = false;
  await runBounded(shards, LIST_CONCURRENCY, async (shard) => {
    if (shardFailed) return;
    const entries = await objects.list({ kind: 'notes', shard });
    if (entries === null) {
      shardFailed = true;
      return;
    }
    for (const e of entries) listedSizes.set(e.name, e.size);
  });
  if (shardFailed) return null;

  const queuedNames = new Set<string>();
  for (let after = ''; ;) {
    let q = supabase
      .from('pending_storage_gc')
      .select('name')
      .eq('user_pubkey', pubkey)
      .order('name', { ascending: true })
      .limit(GC_PAGE);
    if (after) q = q.gt('name', after);
    const { data, error } = await q;
    if (error || !Array.isArray(data)) return null;
    const page = data as Array<{ name: string }>;
    for (const r of page) queuedNames.add(r.name);
    if (page.length < GC_PAGE) break;
    after = page[page.length - 1]!.name;
  }

  const expectedNames = new Set<string>();
  const missingHere: MissingNoteVersion[] = [];
  const sizesWrongHere: MissingNoteVersion[] = [];
  let seenRows = 0;
  let found = 0;
  let sizesWrong = 0;
  let missingElsewhere = 0;

  for (let after = ''; ;) {
    let q = supabase
      .from('notes')
      .select('id, nonce, ciphertext, updated_at')
      .eq('user_pubkey', pubkey)
      .is('deleted_at', null)
      .eq('in_storage', true)
      .order('id', { ascending: true })
      .limit(PAGE);
    if (after) q = q.gt('id', after);
    const { data, error } = await q;
    if (error || !Array.isArray(data)) return null;
    const page = data as StoredNoteRow[];
    seenRows += page.length;

    const localCheckMissing: Array<{ id: string; nonce: string; updatedAt: string }> = [];
    const localCheckWrong: Array<{ id: string; nonce: string; updatedAt: string }> = [];

    for (const row of page) {
      const name = versionName(pubkey, row.id, row.nonce);
      if (!name) return null;
      expectedNames.add(name);
      const hasServerCopy = typeof row.ciphertext === 'string';
      const expectedLen = hasServerCopy ? decodedBase64Length(row.ciphertext!) : null;
      const size = listedSizes.get(name);
      if (size === undefined) {
        if (hasServerCopy) {
          missingHere.push({ id: row.id, nonce: row.nonce, updatedAt: row.updated_at, hasServerCopy: true });
        } else {
          localCheckMissing.push({ id: row.id, nonce: row.nonce, updatedAt: row.updated_at });
        }
        continue;
      }
      found++;
      const isWrong = size <= 0 || (hasServerCopy && (expectedLen === null || size !== expectedLen));
      if (isWrong) {
        sizesWrong++;
        if (hasServerCopy) {
          sizesWrongHere.push({
            id: row.id,
            nonce: row.nonce,
            updatedAt: row.updated_at,
            hasServerCopy: true,
            wrongSize: true,
          });
        } else {
          localCheckWrong.push({ id: row.id, nonce: row.nonce, updatedAt: row.updated_at });
        }
      }
    }

    if (localCheckMissing.length > 0) {
      const locals = await db.notes.bulkGet(localCheckMissing.map((r) => r.id));
      for (let i = 0; i < localCheckMissing.length; i++) {
        const meta = localCheckMissing[i]!;
        const local = locals[i];
        if (local && local.deleted === 0 && local.dirty === 0 && local.syncedNonce === meta.nonce) {
          missingHere.push(meta);
        } else {
          missingElsewhere++;
        }
      }
    }

    if (localCheckWrong.length > 0) {
      const locals = await db.notes.bulkGet(localCheckWrong.map((r) => r.id));
      for (let i = 0; i < localCheckWrong.length; i++) {
        const meta = localCheckWrong[i]!;
        const local = locals[i];
        if (local && local.deleted === 0 && local.dirty === 0 && local.syncedNonce === meta.nonce) {
          sizesWrongHere.push({ ...meta, wrongSize: true });
        }
      }
    }

    if (page.length < PAGE) break;
    after = page[page.length - 1]!.id;
  }
  if (seenRows !== count) return null;

  let leftOver = 0;
  for (const name of listedSizes.keys()) {
    if (!expectedNames.has(name) && !queuedNames.has(name)) leftOver++;
  }

  missingHere.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  sizesWrongHere.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return {
    expected: seenRows,
    found,
    sizesWrong,
    leftOver,
    missingHere,
    sizesWrongHere,
    missingElsewhere,
  };
}

/**
 * Re-upload missing or wrong-size stored note versions safely (docs/contrib/own-storage.md 8.11):
 * - Copy-week fast path (`hasServerCopy` set): fetches the server row on demand,
 *   verifies ciphertext via `openWithRing` + `decryptNote` + `checkNoteBind !== 'moved'`
 *   BEFORE touching storage, then uploads exact server bytes via `putVerified`.
 * - Post-copy-week re-seal path: checks `objects.head(oldObj)` FIRST (skipping
 *   non-wrong-size items if present, failing without re-sealing if `head` throws),
 *   then seals this device's clean local copy under a FRESH 24-byte nonce (never
 *   reusing an AEAD nonce), CAS-updates `notes` with `clientBindColumn()`, updates
 *   `db.notes` in a transaction preserving `editedAt`, updates the version list
 *   when the server returns `changed_at`, and queues the superseded/unused object
 *   according to the outcome.
 */
export async function reuploadMissingNotes(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  objects: ObjectStore,
  missing: readonly MissingNoteVersion[],
): Promise<{ uploaded: number; skipped: number; failed: number }> {
  let uploaded = 0;
  let skipped = 0;
  let failed = 0;

  for (const item of missing) {
    // 1. Copy-week fast path: fetch and authenticate server ciphertext before touching storage.
    if (item.hasServerCopy === true) {
      const target = versionObject(item.id, item.nonce);
      if (!target) {
        failed++;
        continue;
      }
      const { data, error } = await supabase
        .from('notes')
        .select('id, nonce, ciphertext, key_epoch, updated_at, changed_at')
        .eq('id', item.id)
        .eq('user_pubkey', pubkey)
        .eq('nonce', item.nonce)
        .eq('in_storage', true)
        .is('deleted_at', null)
        .maybeSingle();
      if (error) {
        failed++;
        continue;
      }
      const row = data as CopyWeekNoteRow | null;
      if (!row) {
        skipped++;
        continue;
      }
      if (typeof row.ciphertext !== 'string') {
        failed++;
        continue;
      }
      let ctBytes: Uint8Array;
      try {
        ctBytes = base64ToBytes(row.ciphertext);
        const nonceBytes = base64ToBytes(row.nonce);
        const dec = openWithRing(
          'sync',
          encryptionKey,
          (k) => decryptNote(ctBytes, nonceBytes, k),
          epochOf(row.key_epoch),
          Date.parse(row.changed_at),
        );
        if (checkNoteBind(dec.bind, { id: row.id, kind: 'note', updatedAt: row.updated_at }, row.changed_at) === 'moved') {
          failed++;
          continue;
        }
      } catch {
        failed++;
        continue;
      }
      try {
        const res = await putVerified(objects, target, ctBytes);
        if (res === 'ok') uploaded++;
        else failed++;
      } catch {
        failed++;
      }
      continue;
    }

    // 2. Post-copy-week safe re-seal path: HEAD old object BEFORE ever re-sealing.
    const oldObj = versionObject(item.id, item.nonce);
    if (!oldObj) {
      failed++;
      continue;
    }
    let existing: { size: number } | null;
    try {
      existing = await objects.head(oldObj);
    } catch {
      failed++;
      continue;
    }
    if (!item.wrongSize && existing !== null && existing.size > 0) {
      skipped++;
      continue;
    }

    const local = await db.notes.get(item.id);
    if (!local || local.deleted !== 0 || local.dirty !== 0 || local.syncedNonce !== item.nonce) {
      skipped++;
      continue;
    }

    const epochCol = keyEpochColumn();
    const nextUpdatedAt = bindStamp(serverStamp(nextStamp(laterStamp(local.updatedAt, item.updatedAt))));
    const editedAt = local.editedAt ?? local.updatedAt;
    const payload = { ...rowPayloadOf(local), editedAt };
    const { ciphertext: ctBytes, nonce: nonceBytes } = encryptNote(payload, encryptionKey, {
      id: local.id,
      kind: 'note',
      at: nextUpdatedAt,
    });
    const newNonce = bytesToBase64(nonceBytes);
    if (bytesToBase64(ctBytes).length > NOTE_MAX_STORED_BYTES) {
      failed++;
      continue;
    }
    const newObj = versionObject(local.id, newNonce);
    if (!newObj) {
      failed++;
      continue;
    }

    try {
      const put = await objects.put(newObj, ctBytes);
      if (put !== 'created') {
        failed++;
        continue;
      }
    } catch {
      failed++;
      continue;
    }

    const sendCas = () =>
      supabase
        .from('notes')
        .update({
          in_storage: true,
          nonce: newNonce,
          updated_at: nextUpdatedAt,
          ...epochCol,
          ...clientBindColumn(),
        })
        .eq('id', local.id)
        .eq('user_pubkey', pubkey)
        .eq('nonce', item.nonce)
        .eq('in_storage', true)
        .is('deleted_at', null)
        .select('id, changed_at');
    let { data, error } = await sendCas();
    if (isClientBindMissing(error)) ({ data, error } = await sendCas());

    if (!error && Array.isArray(data) && data.length > 0) {
      const base = buildSyncBase(fieldsOfLocal(local), newNonce, nextUpdatedAt);
      await db.transaction('rw', db.notes, async () => {
        const cur = await db.notes.get(local.id);
        if (
          cur &&
          cur.deleted === 0 &&
          cur.dirty === 0 &&
          cur.syncedNonce === item.nonce &&
          cur.updatedAt === local.updatedAt
        ) {
          await db.notes.update(local.id, {
            editedAt,
            updatedAt: nextUpdatedAt,
            syncedNonce: newNonce,
            syncBase: base,
          });
        }
      });
      if (import.meta.env.DEV) {
        const changedAt = (data[0] as { changed_at?: unknown })?.changed_at;
        if (typeof changedAt === 'string' && changedAt.length > 0) {
          await recordVersionListNotes([
            { id: local.id, nonce: newNonce, keyEpoch: epochOf(epochCol.key_epoch), changedAt },
          ]).catch(() => {});
        }
      }
      const oldName = versionName(pubkey, local.id, item.nonce);
      if (oldName) await queueNames(supabase, pubkey, [oldName], 'push').catch(() => {});
      uploaded++;
    } else if (!error || refusedForSure(error)) {
      const newName = versionName(pubkey, local.id, newNonce);
      if (newName) await queueNames(supabase, pubkey, [newName], 'push').catch(() => {});
      if (!error) skipped++;
      else failed++;
    } else {
      // Lost reply / unknown outcome: queue nothing.
      failed++;
    }
  }

  return { uploaded, skipped, failed };
}
