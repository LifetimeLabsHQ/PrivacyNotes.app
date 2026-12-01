/**
 * Stateless, resumable Move In and Move Back for Step 3 notes, note history,
 * and split user settings (docs/contrib/own-storage.md, 4.5, 8.7, 8.8, S1, S8).
 *
 * Strict ownership rule: `moveNotesInRun` and `moveNotesBackRun` NEVER read or
 * write `own_storage_records` and NEVER call `resetOwnStorage`. Record state
 * transitions belong strictly to the caller (`MovePanel`, PR 7 S1 upgrade UI).
 *
 * Imported by lazy/DEV-gated cleanup and loaded dynamically from sync/settings;
 * never in the release bundle (decision 8).
 *
 * A row this device cannot open stops the move in (PR 7a, D8): the move back
 * refuses such a row, so taking it in would leave an account that can move in
 * and never come back. `unopenableForMoveIn` counts them before the first
 * put, and the copy checks each row again, for one written meanwhile.
 */
import {
  base64ToBytes,
  bindStamp,
  bytesToBase64,
  checkNoteBind,
  decryptNote,
  encryptJson,
  encryptNote,
  type SupabaseClient,
} from '@notes/shared';
import { db } from './db';
import { recalculateQuota } from './devices';
import { currentKeyEpoch, epochOf, keyEpochColumn, openWithRing } from './keyRing';
import { buildSyncBase, fieldsOfLocal, laterStamp, serverStamp } from './noteMerge';
import { nextStamp } from './notesRepo';
import type { MoveStop } from './ownStorageMove';
import { shardOf } from './ownStorageNames';
import type { StorageObject } from './ownStorageNative';
import {
  historyName,
  historyObject,
  queueNames,
  refusedForSure,
  runBounded,
  sameBytes,
  settingsName,
  settingsObject,
  versionName,
  versionObject,
} from './ownStorageNotes';
import { weekFromNotes } from './ownStorageCleanupState';
import type { ObjectStore } from './ownStorageObjects';
import { recordVersionListNotes, recordVersionListSettings } from './ownStorageVersionList';
import { clientBindColumn, isClientBindMissing, rowPayloadOf, storedNoteBytes } from './sync';
import { recordStorageFault } from './syncFaults';
import {
  buildSplitRowPlain,
  combineSplitRaw,
  hasSettingsObjectMark,
  isPinGroupField,
  openSettingsObjectAt,
  openSettingsRowAt,
  parseSettingsObjectRef,
  revOfRaw,
} from './userSettings';

const PAGE = 200;
const AT_ONCE = 4;

export type NotesMoveCounts = {
  total: number;
  totalBytes: number;
  copied: number;
  copiedBytes: number;
  copying: number;
};

export type NotesMoveEnd =
  | {
      done: true;
      counts: NotesMoveCounts;
      movedNotes: Array<{ id: string; nonce: string; keyEpoch: number; changedAt: string }>;
      settingsRef: { nonce: string; epoch: number } | null;
    }
  | { done: false; why: MoveStop; counts: NotesMoveCounts }
  /** D8: rows this device cannot open, counted before any put. Nothing was moved. */
  | { done: false; why: 'unopenable'; count: number; settings?: boolean; counts: NotesMoveCounts };

export type NotesMoveDeps = {
  supabase: SupabaseClient;
  pubkey: string;
  encryptionKey: Uint8Array;
  objects: ObjectStore;
  onCounts?: (c: NotesMoveCounts) => void;
  stopped?: () => boolean;
};

export type StoredBackSizing = {
  notes: number;
  notesBytes: number;
  historyBytes: number;
  missingNotes: number;
  missingHistory: number;
};

type NoteMoveRow = {
  id: string;
  ciphertext: string | null;
  nonce: string;
  key_epoch?: number;
  updated_at: string;
  changed_at: string;
  in_storage?: boolean;
};

type VerMoveRow = {
  id: string;
  note_id: string;
  ciphertext: string | null;
  nonce: string;
  key_epoch?: number;
  created_at?: string;
  in_storage?: boolean;
};

type SettingsMoveRow = {
  user_pubkey: string;
  ciphertext: string;
  nonce: string;
  updated_at: string;
  key_epoch?: number;
};

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

function b64BytesOf(rawLen: number): number {
  return 4 * Math.ceil(rawLen / 3);
}

/** Open a note payload and reject any payload bound to another row (`moved`). */
function openVerifiedNote(
  ctBytes: Uint8Array,
  row: Pick<NoteMoveRow, 'id' | 'nonce' | 'key_epoch' | 'updated_at' | 'changed_at'>,
  encryptionKey: Uint8Array,
): boolean {
  try {
    const nonce = base64ToBytes(row.nonce);
    const dec = openWithRing('sync', encryptionKey, (k) => decryptNote(ctBytes, nonce, k), epochOf(row.key_epoch), Date.parse(row.changed_at));
    return checkNoteBind(dec.bind, { id: row.id, kind: 'note', updatedAt: row.updated_at }, row.changed_at) !== 'moved';
  } catch {
    return false;
  }
}

/** Open a note_versions payload and reject any payload bound to another note (`moved`). */
function openVerifiedVersion(
  ctBytes: Uint8Array,
  row: Pick<VerMoveRow, 'note_id' | 'nonce' | 'key_epoch'>,
  encryptionKey: Uint8Array,
): boolean {
  try {
    const nonce = base64ToBytes(row.nonce);
    const dec = openWithRing('sync', encryptionKey, (k) => decryptNote(ctBytes, nonce, k), epochOf(row.key_epoch));
    return checkNoteBind(dec.bind, { id: row.note_id, kind: 'version' }, undefined, null) !== 'moved';
  } catch {
    return false;
  }
}

/** Whether a row the move in would take opens on this device: its ciphertext, its name and its binding. */
function noteRowOpens(row: NoteMoveRow, encryptionKey: Uint8Array): Uint8Array | null {
  if (!row.ciphertext || !versionObject(row.id, row.nonce)) return null;
  try {
    const ctBytes = base64ToBytes(row.ciphertext);
    return openVerifiedNote(ctBytes, row, encryptionKey) ? ctBytes : null;
  } catch {
    return null;
  }
}

function versionRowOpens(row: VerMoveRow, encryptionKey: Uint8Array): Uint8Array | null {
  if (!row.ciphertext || !historyObject(row.id, row.nonce)) return null;
  try {
    const ctBytes = base64ToBytes(row.ciphertext);
    return openVerifiedVersion(ctBytes, row, encryptionKey) ? ctBytes : null;
  } catch {
    return null;
  }
}

/** D8's count: how many notes and history versions this device cannot open, and whether the settings row is one more. */
export type Unopenable = { count: number; settings: boolean };

/**
 * D8 (PR 7a): what a move in would take that this device cannot open: live
 * notes and history versions still on our server (`count`), and the settings
 * row (`settings`, said apart so the screen names it as the settings). Reads
 * only, in pages of 200; a fault names each row. Null when our server did not
 * answer or the count was stopped: no count, so no move.
 */
export async function unopenableForMoveIn(deps: Pick<NotesMoveDeps, 'supabase' | 'pubkey' | 'encryptionKey' | 'stopped'>): Promise<Unopenable | null> {
  const { supabase, pubkey, encryptionKey, stopped = () => false } = deps;
  let count = 0;
  let settings = false;
  const miss = (id: string) => {
    recordStorageFault('bucket', { code: 'move-in-unopenable' }, id);
    count++;
  };
  for (let after: string | null = null; ; ) {
    if (stopped()) return null;
    let q = supabase
      .from('notes')
      .select('id, ciphertext, nonce, key_epoch, updated_at, changed_at')
      .eq('user_pubkey', pubkey)
      .is('deleted_at', null)
      .eq('in_storage', false)
      .order('id', { ascending: true })
      .limit(PAGE);
    if (after !== null) q = q.gt('id', after);
    const { data, error } = await q;
    if (error || !data) return null;
    const page = data as NoteMoveRow[];
    for (const row of page) if (!noteRowOpens(row, encryptionKey)) miss(row.id);
    if (page.length < PAGE) break;
    after = page[page.length - 1]!.id;
  }
  for (let after: string | null = null; ; ) {
    if (stopped()) return null;
    let q = supabase
      .from('note_versions')
      .select('id, note_id, ciphertext, nonce, key_epoch')
      .eq('user_pubkey', pubkey)
      .eq('in_storage', false)
      .order('id', { ascending: true })
      .limit(PAGE);
    if (after !== null) q = q.gt('id', after);
    const { data, error } = await q;
    if (error || !data) return null;
    const page = data as VerMoveRow[];
    for (const row of page) if (!versionRowOpens(row, encryptionKey)) miss(row.id);
    if (page.length < PAGE) break;
    after = page[page.length - 1]!.id;
  }
  // The settings row: the split could never land over one that does not open, and the notes would already be in.
  const { data: sRow, error: sErr } = await supabase.from('user_settings').select('*').eq('user_pubkey', pubkey).maybeSingle();
  if (sErr) return null;
  if (sRow) {
    try {
      openSettingsRowAt(sRow as SettingsMoveRow, encryptionKey);
    } catch {
      recordStorageFault('bucket', { code: 'move-in-unopenable' }, 'settings');
      settings = true;
    }
  }
  return { count, settings };
}

/**
 * D2 (PR 7a): the week our copies stay (S8) starts at the switch. Called
 * right after the save that adds `notes: 'storage'`, with that save's nonce:
 * this device's reconcile then counts from here, in our server's time, and
 * not from its own first sight of the record. With no time from our server
 * nothing is written, and the reconcile starts the week at its first sight,
 * which is later, never earlier.
 */
export async function startNotesCopyWeek(supabase: SupabaseClient, pubkey: string, recordNonce: string): Promise<void> {
  try {
    if (!(await recalculateQuota(supabase))) return;
    const stamped = await supabase.from('pubkey_quotas').select('updated_at').maybeSingle();
    const serverNow = Date.parse((stamped.data as { updated_at?: string } | null)?.updated_at ?? '');
    if (stamped.error || !Number.isFinite(serverNow)) return;
    await weekFromNotes(pubkey, recordNonce, serverNow);
  } catch {
    // Best effort: the reconcile starts the week itself.
  }
}

/**
 * Create-only upload with read-back byte verification and one short-copy
 * replacement on interrupted `exists` (e.g. WebDAV write-in-place partial copy).
 * When `verifyBeforeReplace` is provided, replacement of a mismatched `exists`
 * object runs only if the source bytes verify cleanly first.
 */
export async function putVerified(
  objects: ObjectStore,
  object: StorageObject,
  ctBytes: Uint8Array,
  verifyBeforeReplace?: () => boolean,
): Promise<'ok' | 'mismatch' | 'unverified'> {
  const put = await objects.put(object, ctBytes);
  const back = await objects.get(object);
  if (back !== null && sameBytes(back, ctBytes)) return 'ok';
  if (put === 'exists') {
    if (verifyBeforeReplace && !verifyBeforeReplace()) return 'unverified';
    await objects.remove(object);
    await objects.put(object, ctBytes);
    const back2 = await objects.get(object);
    if (back2 !== null && sameBytes(back2, ctBytes)) return 'ok';
  }
  return 'mismatch';
}

/**
 * Compute base64 byte sizes of live stored notes (`ciphertext IS NULL`) and all
 * note history (accounting for 0187's copy-week peak check) from shard listings
 * with zero `objects.get` downloads, streaming pages of 200 and discarding
 * ciphertext strings per page. Returns null on query or listing failure.
 */
export async function storedBackSizing(
  supabase: SupabaseClient,
  pubkey: string,
  objects: ObjectStore,
): Promise<StoredBackSizing | null> {
  // 1. Live stored notes (deleted_at IS NULL, in_storage = true)
  const { count: noteCount, error: noteCountErr } = await supabase
    .from('notes')
    .select('id', { count: 'exact', head: true })
    .eq('user_pubkey', pubkey)
    .is('deleted_at', null)
    .eq('in_storage', true);
  if (noteCountErr || noteCount === null) return null;

  let seenNotes = 0;
  const retiredNotes: Array<{ id: string; nonce: string }> = [];
  for (let after: string | null = null; ; ) {
    let q = supabase
      .from('notes')
      .select('id, nonce, ciphertext')
      .eq('user_pubkey', pubkey)
      .is('deleted_at', null)
      .eq('in_storage', true)
      .order('id', { ascending: true })
      .limit(PAGE);
    if (after !== null) q = q.gt('id', after);
    const { data, error } = await q;
    if (error || !data) return null;
    const rows = data as Array<{ id: string; nonce: string; ciphertext: string | null }>;
    seenNotes += rows.length;
    for (const r of rows) {
      if (r.ciphertext === null) retiredNotes.push({ id: r.id, nonce: r.nonce });
    }
    if (rows.length < PAGE) break;
    after = rows[rows.length - 1]!.id;
  }
  if (seenNotes !== noteCount) return null;

  const noteSizes = new Map<string, number>();
  if (retiredNotes.length > 0) {
    const shards = [...new Set(retiredNotes.map((r) => shardOf(r.id)))];
    let listFailed = false;
    await runBounded(shards, AT_ONCE, async (shard) => {
      if (listFailed) return;
      const entries = await objects.list({ kind: 'notes', shard });
      if (!entries) {
        listFailed = true;
        return;
      }
      for (const e of entries) noteSizes.set(e.name, e.size);
    });
    if (listFailed) return null;
  }

  let notesBytes = 0;
  const missingNoteRows: Array<{ id: string; nonce: string }> = [];
  for (const r of retiredNotes) {
    const name = versionName(pubkey, r.id, r.nonce);
    const sz = name ? noteSizes.get(name) : undefined;
    if (sz !== undefined && sz > 0) {
      notesBytes += b64BytesOf(sz);
    } else {
      missingNoteRows.push({ id: r.id, nonce: r.nonce });
    }
  }
  let missingNotes = 0;
  if (missingNoteRows.length > 0) {
    const locals = await db.notes.bulkGet(missingNoteRows.map((r) => r.id));
    missingNoteRows.forEach((r, i) => {
      const local = locals[i];
      if (local && local.deleted === 0 && local.dirty === 0 && local.syncedNonce === r.nonce) {
        notesBytes += storedNoteBytes(local);
      } else {
        missingNotes += 1;
      }
    });
  }

  // 2. All note_versions for pubkey (exact count check), streaming pages of 200.
  const { count: verCount, error: verCountErr } = await supabase
    .from('note_versions')
    .select('id', { count: 'exact', head: true })
    .eq('user_pubkey', pubkey);
  if (verCountErr || verCount === null) return null;

  let seenVers = 0;
  let heldFalseBytes = 0;
  let copyWeekBytes = 0;
  let maxCopyWeekRowBytes = 0;
  const retiredVers: Array<{ id: string; nonce: string }> = [];
  for (let after: string | null = null; ; ) {
    let q = supabase
      .from('note_versions')
      .select('id, nonce, ciphertext, in_storage')
      .eq('user_pubkey', pubkey)
      .order('id', { ascending: true })
      .limit(PAGE);
    if (after !== null) q = q.gt('id', after);
    const { data, error } = await q;
    if (error || !data) return null;
    const rows = data as Array<{ id: string; nonce: string; ciphertext: string | null; in_storage: boolean }>;
    seenVers += rows.length;
    for (const r of rows) {
      if (!r.in_storage) {
        heldFalseBytes += (r.ciphertext ?? '').length;
      } else if (r.ciphertext !== null) {
        copyWeekBytes += r.ciphertext.length;
        if (r.ciphertext.length > maxCopyWeekRowBytes) maxCopyWeekRowBytes = r.ciphertext.length;
      } else {
        retiredVers.push({ id: r.id, nonce: r.nonce });
      }
    }
    if (rows.length < PAGE) break;
    after = rows[rows.length - 1]!.id;
  }
  if (seenVers !== verCount) return null;

  const histSizes = new Map<string, number>();
  if (retiredVers.length > 0) {
    const shards = [...new Set(retiredVers.map((r) => shardOf(r.id)))];
    let listFailed = false;
    await runBounded(shards, AT_ONCE, async (shard) => {
      if (listFailed) return;
      const entries = await objects.list({ kind: 'history', shard });
      if (!entries) {
        listFailed = true;
        return;
      }
      for (const e of entries) histSizes.set(e.name, e.size);
    });
    if (listFailed) return null;
  }

  let retiredStoredBytes = 0;
  let missingHistory = 0;
  for (const r of retiredVers) {
    const name = historyName(pubkey, r.id, r.nonce);
    const sz = name ? histSizes.get(name) : undefined;
    if (sz !== undefined && sz > 0) {
      retiredStoredBytes += b64BytesOf(sz);
    } else {
      missingHistory += 1;
    }
  }

  const historyBytes = Math.max(
    heldFalseBytes + copyWeekBytes + retiredStoredBytes,
    heldFalseBytes + copyWeekBytes + maxCopyWeekRowBytes,
  );
  return {
    notes: seenNotes,
    notesBytes,
    historyBytes,
    missingNotes,
    missingHistory,
  };
}

/**
 * Stateless, resumable Move In of unmoved notes, history versions, and unsplit
 * user_settings, streaming PAGE=200 with read-back sameBytes verification and
 * verified short-copy replacement on `exists` conflicts (8.7).
 * Never mutates own_storage_records or calls resetOwnStorage: switching is the caller's.
 */
export async function moveNotesInRun(deps: NotesMoveDeps): Promise<NotesMoveEnd> {
  const { supabase, pubkey, encryptionKey, objects, onCounts = () => {}, stopped = () => false } = deps;
  const counts: NotesMoveCounts = { total: 0, totalBytes: 0, copied: 0, copiedBytes: 0, copying: 0 };
  const endFail = (why: MoveStop): NotesMoveEnd => ({
    done: false,
    why: offline() ? 'offline' : why,
    counts: { ...counts, copying: 0 },
  });
  const movedNotesMap = new Map<string, { id: string; nonce: string; keyEpoch: number; changedAt: string }>();
  let settingsRef: { nonce: string; epoch: number } | null = null;
  let damagedRows = false;

  // D8: before the first put. A row this device cannot open would never come back, so nothing starts.
  const unopenable = await unopenableForMoveIn({ supabase, pubkey, encryptionKey, stopped });
  if (unopenable === null) return endFail(stopped() ? 'stopped' : 'from');
  if (unopenable.count > 0 || unopenable.settings) return { done: false, why: 'unopenable', count: unopenable.count, settings: unopenable.settings, counts: { ...counts } };

  const [initNotesCount, initVersCount] = await Promise.all([
    supabase
      .from('notes')
      .select('id', { count: 'exact', head: true })
      .eq('user_pubkey', pubkey)
      .is('deleted_at', null)
      .eq('in_storage', false),
    supabase
      .from('note_versions')
      .select('id', { count: 'exact', head: true })
      .eq('user_pubkey', pubkey)
      .eq('in_storage', false),
  ]);
  if (initNotesCount.error || initVersCount.error) return endFail('from');
  counts.total = (initNotesCount.count ?? 0) + (initVersCount.count ?? 0);
  onCounts({ ...counts });

  for (let sweep = 0; sweep < 2; sweep++) {
    let needsAnotherPass = false;
    let failWhy: MoveStop | null = null;

    // 1. Live unmoved notes (deleted_at IS NULL, in_storage = false), streamed PAGE=200.
    for (let after: string | null = null; ; ) {
      if (stopped()) return endFail('stopped');
      let q = supabase
        .from('notes')
        .select('id, ciphertext, nonce, key_epoch, updated_at, changed_at')
        .eq('user_pubkey', pubkey)
        .is('deleted_at', null)
        .eq('in_storage', false)
        .order('id', { ascending: true })
        .limit(PAGE);
      if (after !== null) q = q.gt('id', after);
      const { data, error } = await q;
      if (error || !data) return endFail('from');
      const page = data as NoteMoveRow[];
      if (page.length === 0) break;
      if (sweep === 0) {
        counts.totalBytes += page.reduce((n, r) => n + (r.ciphertext ? Math.floor((r.ciphertext.length * 3) / 4) : 0), 0);
        onCounts({ ...counts });
      }
      await runBounded(page, AT_ONCE, async (row) => {
        if (failWhy) return;
        if (stopped()) {
          failWhy = 'stopped';
          return;
        }
        if (!row.ciphertext) {
          recordStorageFault('bucket', { code: 'move-in-damaged' }, row.id);
          damagedRows = true;
          return;
        }
        const obj = versionObject(row.id, row.nonce);
        if (!obj) {
          recordStorageFault('bucket', { code: 'move-in-damaged' }, row.id);
          damagedRows = true;
          return;
        }
        // D8 again, for a row written since the count: one that does not open here is never put.
        const ctBytes = noteRowOpens(row, encryptionKey);
        if (!ctBytes) {
          recordStorageFault('bucket', { code: 'move-in-damaged' }, row.id);
          damagedRows = true;
          return;
        }
        counts.copying++;
        onCounts({ ...counts });
        try {
          const res = await putVerified(objects, obj, ctBytes, () => openVerifiedNote(ctBytes, row, encryptionKey));
          if (res === 'unverified') {
            recordStorageFault('bucket', { code: 'move-in-damaged' }, row.id);
            damagedRows = true;
            return;
          }
          if (res !== 'ok') {
            failWhy ??= 'to';
            return;
          }
        } catch {
          failWhy ??= 'to';
          return;
        } finally {
          counts.copying--;
          onCounts({ ...counts });
        }
        const { data: flipped, error: flipErr } = await supabase
          .from('notes')
          .update({ in_storage: true })
          .eq('id', row.id)
          .eq('user_pubkey', pubkey)
          .eq('nonce', row.nonce)
          .eq('in_storage', false)
          .is('deleted_at', null)
          .select('id, changed_at');
        if (flipErr) {
          failWhy ??= 'from';
          return;
        }
        if (!flipped || flipped.length === 0) {
          // Concurrent edit or concurrent Move In: NEVER queue (id, nonce) on pending_storage_gc.
          needsAnotherPass = true;
          return;
        }
        const changedAt = (flipped[0] as { changed_at?: string }).changed_at ?? row.changed_at;
        movedNotesMap.set(row.id, { id: row.id, nonce: row.nonce, keyEpoch: epochOf(row.key_epoch), changedAt });
        counts.copied++;
        counts.copiedBytes += ctBytes.length;
        onCounts({ ...counts });
      });
      if (failWhy) return endFail(failWhy);
      if (page.length < PAGE) break;
      after = page[page.length - 1]!.id;
    }

    // 2. Unmoved note_versions (in_storage = false), streamed PAGE=200.
    for (let after: string | null = null; ; ) {
      if (stopped()) return endFail('stopped');
      let q = supabase
        .from('note_versions')
        .select('id, note_id, ciphertext, nonce, key_epoch')
        .eq('user_pubkey', pubkey)
        .eq('in_storage', false)
        .order('id', { ascending: true })
        .limit(PAGE);
      if (after !== null) q = q.gt('id', after);
      const { data, error } = await q;
      if (error || !data) return endFail('from');
      const page = data as VerMoveRow[];
      if (page.length === 0) break;
      if (sweep === 0) {
        counts.totalBytes += page.reduce((n, r) => n + (r.ciphertext ? Math.floor((r.ciphertext.length * 3) / 4) : 0), 0);
        onCounts({ ...counts });
      }
      await runBounded(page, AT_ONCE, async (row) => {
        if (failWhy) return;
        if (stopped()) {
          failWhy = 'stopped';
          return;
        }
        if (!row.ciphertext) {
          recordStorageFault('bucket', { code: 'move-in-damaged' }, row.id);
          damagedRows = true;
          return;
        }
        const obj = historyObject(row.id, row.nonce);
        if (!obj) {
          recordStorageFault('bucket', { code: 'move-in-damaged' }, row.id);
          damagedRows = true;
          return;
        }
        const ctBytes = versionRowOpens(row, encryptionKey);
        if (!ctBytes) {
          recordStorageFault('bucket', { code: 'move-in-damaged' }, row.id);
          damagedRows = true;
          return;
        }
        counts.copying++;
        onCounts({ ...counts });
        try {
          const res = await putVerified(objects, obj, ctBytes, () => openVerifiedVersion(ctBytes, row, encryptionKey));
          if (res === 'unverified') {
            recordStorageFault('bucket', { code: 'move-in-damaged' }, row.id);
            damagedRows = true;
            return;
          }
          if (res !== 'ok') {
            failWhy ??= 'to';
            return;
          }
        } catch {
          failWhy ??= 'to';
          return;
        } finally {
          counts.copying--;
          onCounts({ ...counts });
        }
        const { data: flippedN, error: rpcErr } = await supabase.rpc('note_version_to_storage', {
          p_id: row.id,
          p_nonce: row.nonce,
        });
        if (rpcErr) {
          failWhy ??= 'from';
          return;
        }
        if (Number(flippedN ?? 0) === 0) {
          needsAnotherPass = true;
          return;
        }
        counts.copied++;
        counts.copiedBytes += ctBytes.length;
        onCounts({ ...counts });
      });
      if (failWhy) return endFail(failWhy);
      if (page.length < PAGE) break;
      after = page[page.length - 1]!.id;
    }

    // 3. user_settings: verify already-split or split unsplit row
    if (stopped()) return endFail('stopped');
    const { data: sRowData, error: sErr } = await supabase
      .from('user_settings')
      .select('*')
      .eq('user_pubkey', pubkey)
      .maybeSingle();
    if (sErr) return endFail('from');
    const sRow = sRowData as SettingsMoveRow | null;
    if (sRow) {
      let raw: unknown;
      try {
        raw = openSettingsRowAt(sRow, encryptionKey).value;
      } catch {
        return endFail('from');
      }
      if (hasSettingsObjectMark(raw)) {
        const ptr = parseSettingsObjectRef(raw);
        if (!ptr) return endFail('from');
        const target = settingsObject(ptr.nonce);
        if (!target) return endFail('from');
        try {
          const head = await objects.head(target);
          if (!head || head.size <= 0) return endFail('to');
        } catch {
          return endFail('to');
        }
        settingsRef = ptr;
      } else {
        const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
        const nextRev = revOfRaw(src) + 1;
        const objPlain: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(src)) {
          if (isPinGroupField(k) || k === '#settingsObject') continue;
          objPlain[k] = v;
        }
        objPlain.extensionKeys = {};
        objPlain.settingsRev = nextRev;
        const objEnc = encryptJson(objPlain, encryptionKey);
        const objNonce = bytesToBase64(objEnc.nonce);
        const objTarget = settingsObject(objNonce);
        if (!objTarget) return endFail('to');
        try {
          const res = await putVerified(objects, objTarget, objEnc.ciphertext);
          if (res !== 'ok') return endFail('to');
        } catch {
          return endFail('to');
        }
        const passEpoch = currentKeyEpoch();
        const ref = { nonce: objNonce, epoch: passEpoch };
        const rowPlain = buildSplitRowPlain(src, ref, nextRev);
        const rowEnc = encryptJson(rowPlain, encryptionKey);
        const prevUpdatedMs = Date.parse(sRow.updated_at);
        const nextUpdatedAt = new Date(
          Math.max(Date.now(), Number.isFinite(prevUpdatedMs) ? prevUpdatedMs + 1 : 0),
        ).toISOString();
        let upd = supabase
          .from('user_settings')
          .update({
            ciphertext: bytesToBase64(rowEnc.ciphertext),
            nonce: bytesToBase64(rowEnc.nonce),
            updated_at: nextUpdatedAt,
            ...keyEpochColumn(),
          })
          .eq('user_pubkey', pubkey)
          .eq('nonce', sRow.nonce);
        if (typeof sRow.key_epoch === 'number') upd = upd.eq('key_epoch', sRow.key_epoch);
        const { data: updated, error: updErr } = await upd.select('user_pubkey');
        if (updErr) {
          if (refusedForSure(updErr)) {
            const name = settingsName(pubkey, objNonce);
            if (name) await queueNames(supabase, pubkey, [name], 'settings').catch(() => {});
          }
          return endFail('from');
        }
        if (!updated || updated.length === 0) {
          const name = settingsName(pubkey, objNonce);
          if (name) await queueNames(supabase, pubkey, [name], 'settings').catch(() => {});
          needsAnotherPass = true;
        } else {
          settingsRef = ref;
        }
      }
    }

    if (!needsAnotherPass) break;
  }

  // Final verification: 0 unmoved live notes, 0 unmoved note_versions, user_settings absent or split.
  if (damagedRows) return endFail('from');
  const [remNotes, remVers, finalSettings] = await Promise.all([
    supabase.from('notes').select('id', { count: 'exact', head: true }).eq('user_pubkey', pubkey).is('deleted_at', null).eq('in_storage', false),
    supabase.from('note_versions').select('id', { count: 'exact', head: true }).eq('user_pubkey', pubkey).eq('in_storage', false),
    supabase.from('user_settings').select('*').eq('user_pubkey', pubkey).maybeSingle(),
  ]);
  if (remNotes.error || (remNotes.count ?? 1) > 0) return endFail('from');
  if (remVers.error || (remVers.count ?? 1) > 0) return endFail('from');
  if (finalSettings.error) return endFail('from');
  if (finalSettings.data) {
    try {
      const raw = openSettingsRowAt(finalSettings.data as SettingsMoveRow, encryptionKey).value;
      const ptr = parseSettingsObjectRef(raw);
      if (!ptr) return endFail('from');
      settingsRef = ptr;
    } catch {
      return endFail('from');
    }
  }

  const movedNotes = [...movedNotesMap.values()];
  if (import.meta.env.DEV) {
    if (movedNotes.length > 0) await recordVersionListNotes(movedNotes).catch(() => {});
    if (settingsRef) await recordVersionListSettings(settingsRef).catch(() => {});
  }

  return {
    done: true,
    counts: { ...counts, copying: 0 },
    movedNotes,
    settingsRef,
  };
}

/**
 * Stateless, resumable Move Back of stored notes, history versions (copy-week first,
 * never deleting rows on version_back_no_room), and split user_settings (8.7).
 * Never mutates own_storage_records or calls resetOwnStorage: switching is the caller's.
 */
export async function moveNotesBackRun(deps: NotesMoveDeps): Promise<NotesMoveEnd> {
  const { supabase, pubkey, encryptionKey, objects, onCounts = () => {}, stopped = () => false } = deps;
  const counts: NotesMoveCounts = { total: 0, totalBytes: 0, copied: 0, copiedBytes: 0, copying: 0 };
  const endFail = (why: MoveStop): NotesMoveEnd => ({
    done: false,
    why: offline() ? 'offline' : why,
    counts: { ...counts, copying: 0 },
  });

  for (let sweep = 0; sweep < 2; sweep++) {
    let needsAnotherPass = false;

    // 1. Live stored notes (in_storage = true, deleted_at IS NULL)
    let failWhy: MoveStop | null = null;
    for (let after: string | null = null; ; ) {
      let q = supabase
        .from('notes')
        .select('id, ciphertext, nonce, key_epoch, updated_at, changed_at, in_storage')
        .eq('user_pubkey', pubkey)
        .is('deleted_at', null)
        .eq('in_storage', true)
        .order('id', { ascending: true })
        .limit(PAGE);
      if (after !== null) q = q.gt('id', after);
      const { data, error } = await q;
      if (error || !data) return endFail('to');
      const page = data as NoteMoveRow[];
      if (page.length === 0) break;
      if (sweep === 0) {
        counts.total += page.length;
        onCounts({ ...counts });
      }
      await runBounded(page, AT_ONCE, async (row) => {
        if (failWhy) return;
        if (stopped()) {
          failWhy = 'stopped';
          return;
        }
        counts.copying++;
        onCounts({ ...counts });
        let storageBytes: Uint8Array | null = null;
        let fetchFailed = false;
        try {
          const obj = versionObject(row.id, row.nonce);
          if (obj) {
            try {
              storageBytes = await objects.get(obj);
            } catch {
              fetchFailed = true;
            }
          }
          let bytes: Uint8Array | null =
            storageBytes !== null && openVerifiedNote(storageBytes, row, encryptionKey) ? storageBytes : null;
          // Minor 3: fall back to copy-week row.ciphertext when storage returned null, threw, or failed open/bind.
          if (!bytes && row.ciphertext) {
            try {
              const copyBytes = base64ToBytes(row.ciphertext);
              if (openVerifiedNote(copyBytes, row, encryptionKey)) {
                bytes = copyBytes;
                fetchFailed = false;
              }
            } catch {
              bytes = null;
            }
          }
          if (!bytes) {
            if (fetchFailed || storageBytes !== null || row.ciphertext !== null) {
              failWhy ??= 'from';
              return;
            }
            // Rescue from clean local db.notes at exact syncedNonce under a fresh 24-byte nonce.
            const local = await db.notes.get(row.id);
            if (!local || local.deleted !== 0 || local.dirty !== 0 || local.syncedNonce !== row.nonce) {
              failWhy ??= 'from';
              return;
            }
            const nextUpdatedAt = bindStamp(serverStamp(nextStamp(laterStamp(local.updatedAt, row.updated_at))));
            const editedAt = local.editedAt ?? local.updatedAt;
            const payload = { ...rowPayloadOf(local), editedAt };
            const sealed = encryptNote(payload, encryptionKey, { id: local.id, kind: 'note', at: nextUpdatedAt });
            const newNonce = bytesToBase64(sealed.nonce);
            const ctB64 = bytesToBase64(sealed.ciphertext);
            const sendLocal = () => supabase
              .from('notes')
              .update({
                ciphertext: ctB64,
                nonce: newNonce,
                updated_at: nextUpdatedAt,
                in_storage: false,
                ...keyEpochColumn(),
                ...clientBindColumn(),
              })
              .eq('id', row.id)
              .eq('user_pubkey', pubkey)
              .eq('nonce', row.nonce)
              .eq('in_storage', true)
              .is('deleted_at', null)
              .select('id');
            let { data: updated, error: updErr } = await sendLocal();
            if (isClientBindMissing(updErr)) ({ data: updated, error: updErr } = await sendLocal());
            if (updErr) {
              failWhy ??= 'to';
              return;
            }
            if (!updated || updated.length === 0) {
              needsAnotherPass = true;
              return;
            }
            const base = buildSyncBase(fieldsOfLocal(local), newNonce, nextUpdatedAt);
            await db.transaction('rw', db.notes, async () => {
              const cur = await db.notes.get(local.id);
              if (cur && cur.dirty === 0 && cur.deleted === 0 && cur.syncedNonce === row.nonce) {
                await db.notes.update(local.id, {
                  editedAt,
                  updatedAt: nextUpdatedAt,
                  syncedNonce: newNonce,
                  syncBase: base,
                });
              }
            });
            counts.copied++;
            counts.copiedBytes += sealed.ciphertext.length;
            return;
          }
          const ctB64 = bytesToBase64(bytes);
          const sendBack = () => supabase
            .from('notes')
            .update({
              ciphertext: ctB64,
              in_storage: false,
              ...clientBindColumn(),
            })
            .eq('id', row.id)
            .eq('user_pubkey', pubkey)
            .eq('nonce', row.nonce)
            .eq('in_storage', true)
            .is('deleted_at', null)
            .select('id');
          let { data: updated, error: updErr } = await sendBack();
          if (isClientBindMissing(updErr)) ({ data: updated, error: updErr } = await sendBack());
          if (updErr) {
            failWhy ??= 'to';
            return;
          }
          if (!updated || updated.length === 0) {
            needsAnotherPass = true;
            return;
          }
          counts.copied++;
          counts.copiedBytes += bytes.length;
        } finally {
          counts.copying--;
          onCounts({ ...counts });
        }
      });
      if (failWhy) return endFail(failWhy);
      if (page.length < PAGE) break;
      after = page[page.length - 1]!.id;
    }

    // 2. Stored note_versions: Pass A (copy-week ciphertext IS NOT NULL) FIRST, then Pass B (ciphertext IS NULL).
    // NEVER delete note_versions rows on version_back_no_room (23514) or any RPC error!
    const histShardCache = new Map<string, Set<string> | null>();
    for (const copyWeekOnly of [true, false]) {
      let prevFirstId: string | null = null;
      for (;;) {
        if (stopped()) return endFail('stopped');
        let q = supabase
          .from('note_versions')
          .select('id, note_id, ciphertext, nonce, key_epoch, created_at')
          .eq('user_pubkey', pubkey)
          .eq('in_storage', true);
        q = copyWeekOnly ? q.not('ciphertext', 'is', null) : q.is('ciphertext', null);
        const { data, error } = await q
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(PAGE);
        if (error || !data) return endFail('to');
        const page = data as VerMoveRow[];
        if (page.length === 0) break;
        if (page[0]!.id === prevFirstId) {
          needsAnotherPass = true;
          break;
        }
        prevFirstId = page[0]!.id;
        if (sweep === 0) {
          counts.total += page.length;
          onCounts({ ...counts });
        }
        // Fetch up to 4 objects in parallel, then write back in newest-first order.
        for (let k = 0; k < page.length; k += AT_ONCE) {
          if (stopped()) return endFail('stopped');
          const chunk = page.slice(k, k + AT_ONCE);
          counts.copying += chunk.length;
          onCounts({ ...counts });
          let fetched: Array<{ row: VerMoveRow; storageBytes: Uint8Array | null; getThrew: boolean }>;
          try {
            fetched = await Promise.all(
              chunk.map(async (row) => {
                const obj = historyObject(row.id, row.nonce);
                let storageBytes: Uint8Array | null = null;
                let getThrew = false;
                if (obj) {
                  try {
                    storageBytes = await objects.get(obj);
                  } catch {
                    getThrew = true;
                  }
                }
                return { row, storageBytes, getThrew };
              }),
            );
          } finally {
            counts.copying = Math.max(0, counts.copying - chunk.length);
            onCounts({ ...counts });
          }
          for (const { row, storageBytes, getThrew } of fetched) {
            if (stopped()) return endFail('stopped');
            let bytes: Uint8Array | null =
              storageBytes !== null && openVerifiedVersion(storageBytes, row, encryptionKey) ? storageBytes : null;
            // Minor 3: fall back to copy-week row.ciphertext when storage returned null, threw, or failed open/bind.
            if (!bytes && row.ciphertext) {
              try {
                const copyBytes = base64ToBytes(row.ciphertext);
                if (openVerifiedVersion(copyBytes, row, encryptionKey)) bytes = copyBytes;
              } catch {
                bytes = null;
              }
            }
            if (!bytes) {
              // I6: a retired h/ object missing on 404 (not transport error) and confirmed absent from
              // a non-null shard listing must not trap Move Back on broken storage (4.5).
              if (row.ciphertext === null && storageBytes === null && !getThrew) {
                const shard = shardOf(row.id);
                let listed = histShardCache.get(shard);
                if (listed === undefined) {
                  const entries = await objects.list({ kind: 'history', shard }).catch(() => null);
                  listed = entries === null ? null : new Set(entries.map((e) => e.name));
                  histShardCache.set(shard, listed);
                }
                const objName = historyName(pubkey, row.id, row.nonce);
                if (listed === null || !objName || listed.has(objName)) {
                  return endFail('from');
                }
                const { error: delErr } = await supabase
                  .from('note_versions')
                  .delete()
                  .eq('id', row.id)
                  .eq('user_pubkey', pubkey)
                  .eq('nonce', row.nonce)
                  .eq('in_storage', true)
                  .is('ciphertext', null);
                if (delErr) return endFail('to');
                recordStorageFault('bucket', { code: 'missing-retired-history' }, row.id);
                continue;
              }
              return endFail('from');
            }
            const { data: backN, error: rpcErr } = await supabase.rpc('note_version_back', {
              p_id: row.id,
              p_nonce: row.nonce,
              p_ciphertext: bytesToBase64(bytes),
            });
            if (rpcErr) {
              // NEVER delete note_versions rows on version_back_no_room (23514) or any RPC failure!
              return endFail('to');
            }
            if (Number(backN ?? 0) === 0) {
              needsAnotherPass = true;
              continue;
            }
            counts.copied++;
            counts.copiedBytes += bytes.length;
            onCounts({ ...counts });
          }
        }
        if (page.length < PAGE) break;
      }
    }

    // 3. user_settings: combine split row + s/<ptr.nonce> into unsplit row, keeping s/<ptr.nonce> for left week.
    if (stopped()) return endFail('stopped');
    const { data: sRowData, error: sErr } = await supabase
      .from('user_settings')
      .select('*')
      .eq('user_pubkey', pubkey)
      .maybeSingle();
    if (sErr) return endFail('to');
    const sRow = sRowData as SettingsMoveRow | null;
    if (sRow) {
      let raw: unknown;
      try {
        raw = openSettingsRowAt(sRow, encryptionKey).value;
      } catch {
        return endFail('from');
      }
      if (hasSettingsObjectMark(raw)) {
        const ptr = parseSettingsObjectRef(raw);
        if (!ptr) return endFail('from');
        const target = settingsObject(ptr.nonce);
        if (!target) return endFail('from');
        let objBytes: Uint8Array | null;
        try {
          objBytes = await objects.get(target);
        } catch {
          return endFail('from');
        }
        if (!objBytes) return endFail('from');
        let openedObj: ReturnType<typeof openSettingsObjectAt>;
        try {
          openedObj = openSettingsObjectAt(objBytes, ptr, encryptionKey);
        } catch {
          return endFail('from');
        }
        const combined = combineSplitRaw(raw as Record<string, unknown>, openedObj.value);
        combined.settingsRev = Math.max(revOfRaw(raw), revOfRaw(openedObj.value)) + 1;
        const enc = encryptJson(combined, encryptionKey);
        const prevUpdatedMs = Date.parse(sRow.updated_at);
        const nextUpdatedAt = new Date(
          Math.max(Date.now(), Number.isFinite(prevUpdatedMs) ? prevUpdatedMs + 1 : 0),
        ).toISOString();
        let upd = supabase
          .from('user_settings')
          .update({
            ciphertext: bytesToBase64(enc.ciphertext),
            nonce: bytesToBase64(enc.nonce),
            updated_at: nextUpdatedAt,
            ...keyEpochColumn(),
          })
          .eq('user_pubkey', pubkey)
          .eq('nonce', sRow.nonce);
        if (typeof sRow.key_epoch === 'number') upd = upd.eq('key_epoch', sRow.key_epoch);
        const { data: updated, error: updErr } = await upd.select('user_pubkey');
        if (updErr) return endFail('to');
        if (!updated || updated.length === 0) {
          needsAnotherPass = true;
        }
      }
    }

    if (!needsAnotherPass) break;
  }

  // Final verification: 0 live stored notes, 0 stored note_versions, user_settings absent or unsplit.
  const [remNotes, remVers, finalSettings] = await Promise.all([
    supabase.from('notes').select('id', { count: 'exact', head: true }).eq('user_pubkey', pubkey).is('deleted_at', null).eq('in_storage', true),
    supabase.from('note_versions').select('id', { count: 'exact', head: true }).eq('user_pubkey', pubkey).eq('in_storage', true),
    supabase.from('user_settings').select('*').eq('user_pubkey', pubkey).maybeSingle(),
  ]);
  if (remNotes.error || (remNotes.count ?? 1) > 0) return endFail('to');
  if (remVers.error || (remVers.count ?? 1) > 0) return endFail('to');
  if (finalSettings.error) return endFail('to');
  if (finalSettings.data) {
    try {
      const raw = openSettingsRowAt(finalSettings.data as SettingsMoveRow, encryptionKey).value;
      if (hasSettingsObjectMark(raw)) return endFail('to');
    } catch {
      return endFail('from');
    }
  }

  return {
    done: true,
    counts: { ...counts, copying: 0 },
    movedNotes: [],
    settingsRef: null,
  };
}
