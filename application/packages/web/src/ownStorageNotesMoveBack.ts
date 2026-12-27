/**
 * Move Back of ownStorageNotesMove.ts: the size check before it
 * (`storedBackSizing`) and the run (`moveNotesBackRun`).
 */
import { diagnosticWriter } from './syncDiagnostics';
import { base64ToBytes, bindStamp, bytesToBase64, encryptJson, encryptNote, type SupabaseClient } from '@notes/shared';
import { db } from './db';
import { epochOf, keyEpochColumn } from './keyRing';
import { buildSyncBase, fieldsOfLocal, laterStamp, serverStamp } from './noteMerge';
import { nextStamp } from './notesRepo';
import { moveFailureFor, type MoveStop } from './ownStorageMove';
import { refreshMoveNote } from './ownStorageMoveRefresh';
import { type MovePass, runNoteMove, settingsCurrent, withMoveSession } from './ownStorageMoveSession';
import { shardOf } from './ownStorageNames';
import { historyName, historyObject, runBounded, settingsObject, versionName, versionObject } from './ownStorageNotes';
import type { NotesMoveCounts, NotesMoveDeps, NotesMoveEnd, StoredBackSizing } from './ownStorageNotesMove';
import {
  AT_ONCE,
  PAGE,
  b64BytesOf,
  openVerifiedNote,
  openVerifiedVersion,
  type NoteMoveRow,
  type SettingsMoveRow,
  type VerMoveRow,
} from './ownStorageNotesMoveRows';
import type { ObjectStore } from './ownStorageObjects';
import { clientBindColumn, isClientBindMissing, rowPayloadOf, storedNoteBytes } from './sync';
import { recordStorageFault } from './syncFaults';
import {
  combineSplitRaw,
  hasSettingsObjectMark,
  openSettingsObjectAt,
  openSettingsRowAt,
  parseSettingsObjectRef,
  revOfRaw,
} from './userSettings';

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
  return withMoveSession({ supabase, pubkey }, (stopped) => sizeStoredRows(supabase, pubkey, objects, stopped), () => null);
}

async function sizeStoredRows(supabase: SupabaseClient, pubkey: string, objects: ObjectStore, stopped: () => boolean): Promise<StoredBackSizing | null> {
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
    if (stopped() || error || !data) return null;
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
      if (listFailed || stopped()) return;
      const entries = await objects.list({ kind: 'notes', shard });
      if (!entries) {
        listFailed = true;
        return;
      }
      for (const e of entries) noteSizes.set(e.name, e.size);
    });
    if (listFailed || stopped()) return null;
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
    if (stopped() || error || !data) return null;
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
      if (listFailed || stopped()) return;
      const entries = await objects.list({ kind: 'history', shard });
      if (!entries) {
        listFailed = true;
        return;
      }
      for (const e of entries) histSizes.set(e.name, e.size);
    });
    if (listFailed || stopped()) return null;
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
 * Stateless, resumable Move Back of stored notes, history versions (copy-week first,
 * never deleting rows on version_back_no_room), and split user_settings (8.7).
 * Never mutates own_storage_records or calls resetOwnStorage: switching is the caller's.
 */
export async function moveNotesBackRun(deps: NotesMoveDeps): Promise<NotesMoveEnd> {
  return runNoteMove(deps, 'to', moveBack);
}

export function updateMoveSettings(deps: MovePass, sRow: SettingsMoveRow, plain: Record<string, unknown>) {
  const { supabase, pubkey, encryptionKey } = deps;
  const enc = encryptJson(plain, encryptionKey);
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
      ...keyEpochColumn(deps.passEpoch),
    })
    .eq('user_pubkey', pubkey)
    .eq('nonce', sRow.nonce);
  if (typeof sRow.key_epoch === 'number') upd = upd.eq('key_epoch', sRow.key_epoch);
  return upd.select('user_pubkey');
}

async function moveBack(deps: MovePass): Promise<NotesMoveEnd> {
  const reportFault = diagnosticWriter(recordStorageFault, deps.pubkey);
  const { supabase, pubkey, encryptionKey, objects, onCounts = () => {}, stopped } = deps;
  const counts: NotesMoveCounts = { total: 0, totalBytes: 0, copied: 0, copiedBytes: 0, copying: 0 };
  const endFail = moveFailureFor(counts);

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
          if (stopped()) { failWhy = 'stopped'; return; }
          let opened = storageBytes !== null && openVerifiedNote(storageBytes, row, encryptionKey);
          let bytes = opened ? storageBytes : null;
          // Minor 3: fall back to copy-week row.ciphertext when storage returned null, threw, or failed open/bind.
          if (!bytes && row.ciphertext) {
            try {
              const copyBytes = base64ToBytes(row.ciphertext);
              opened = openVerifiedNote(copyBytes, row, encryptionKey);
              if (opened) {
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
            if (stopped()) { failWhy = 'stopped'; return; }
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
                ...keyEpochColumn(deps.passEpoch),
                ...clientBindColumn(),
              })
              .eq('id', row.id)
              .eq('user_pubkey', pubkey)
              .eq('nonce', row.nonce)
              .eq('in_storage', true)
              .is('deleted_at', null)
              .select('id');
            let { data: updated, error: updErr } = await sendLocal();
            if (!stopped() && isClientBindMissing(updErr)) ({ data: updated, error: updErr } = await sendLocal());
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
              if (!stopped() && cur && cur.dirty === 0 && cur.deleted === 0 && cur.syncedNonce === row.nonce) {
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
          if (opened === 'refresh') {
            const next = await refreshMoveNote(deps, row, bytes, true);
            if (next === 'failed') { failWhy = 'to'; return; }
            if (next === 'changed') { needsAnotherPass = true; return; }
            counts.copied++;
            counts.copiedBytes += bytes.length;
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
            .eq('updated_at', row.updated_at)
            .eq('key_epoch', epochOf(row.key_epoch))
            .eq('in_storage', true)
            .is('deleted_at', null)
            .select('id');
          let { data: updated, error: updErr } = await sendBack();
          if (!stopped() && isClientBindMissing(updErr)) ({ data: updated, error: updErr } = await sendBack());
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
    let historyCutoff: number | undefined;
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
              // A late writer or transient miss can still have a recoverable version.
              // Require age and fresh evidence before dropping the index (ownStorageNotesMove.test.ts).
              if (row.ciphertext === null && storageBytes === null && !getThrew) {
                if (historyCutoff === undefined) {
                  const { readServerNow, BLOB_GC_GRACE_MS } = await import('./imageGC');
                  const now = await readServerNow(supabase).catch(() => null);
                  if (now === null || stopped()) return endFail('from');
                  historyCutoff = now - BLOB_GC_GRACE_MS;
                }
                if (!row.created_at || !(Date.parse(row.created_at) < historyCutoff)) return endFail('from');
                const shard = shardOf(row.id);
                const entries = await objects.list({ kind: 'history', shard }, { requireFolder: true }).catch(() => null);
                const objName = historyName(pubkey, row.id, row.nonce);
                if (!entries || !objName || entries.some((entry) => entry.name === objName)) {
                  return endFail('from');
                }
                if (stopped()) return endFail('stopped');
                const { error: delErr } = await supabase
                  .from('note_versions')
                  .delete()
                  .eq('id', row.id)
                  .eq('user_pubkey', pubkey)
                  .eq('nonce', row.nonce)
                  .eq('in_storage', true)
                  .eq('created_at', row.created_at)
                  .is('ciphertext', null);
                if (delErr) return endFail('to');
                reportFault('bucket', { code: 'missing-retired-history' }, row.id);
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
    if (stopped()) return endFail('stopped');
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
        if (stopped()) return endFail('stopped');
        if (!objBytes) return endFail('from');
        let openedObj: ReturnType<typeof openSettingsObjectAt>;
        try {
          openedObj = openSettingsObjectAt(objBytes, ptr, encryptionKey);
          if (openedObj.ring) return endFail('from');
        } catch {
          return endFail('from');
        }
        if (!settingsCurrent(raw, openedObj.value)) return endFail('from');
        const combined = combineSplitRaw(raw as Record<string, unknown>, openedObj.value);
        combined.settingsRev = Math.max(revOfRaw(raw), revOfRaw(openedObj.value)) + 1;
        const { data: updated, error: updErr } = await updateMoveSettings(deps, sRow, combined);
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
