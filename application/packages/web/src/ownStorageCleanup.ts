/**
 * Step 3 7-day copy retire and clean-up (`pending_storage_gc` drain, T5 sweep of `n/`,
 * `h/`, `s/`, `i/`). Imported by `imageGC.ts` behind literal `import.meta.env.DEV` with no
 * top-level side effects or `./ownStorageUse` imports: release builds tree-shake every byte
 * (decision 8) and simulated devices keep per-device Dexie isolation.
 */
import { diagnosticWriter } from './syncDiagnostics';
import { base64ToBytes, type SupabaseClient } from '@notes/shared';
import { db } from './db';
import { currentKeyEpoch, epochOf } from './keyRing';
import { canInspectNoteRefs } from './unopenedRows';
import { openVerifiedNote, type NoteMoveRow } from './ownStorageNotesMoveRows';
import { readVersionListState } from './ownStorageVersionListState';
import { recalculateQuota } from './devices';
import { parseObjectName } from './ownStorageNames';
import type { StorageObject } from './ownStorageNative';
import { historyName, listName, listObject, runBounded, settingsName, versionName } from './ownStorageNotes';
import { moveNotesBackRun, moveNotesInRun } from './ownStorageNotesMove';
import type { ObjectEntry, ObjectStore } from './ownStorageObjects';
import { mergeSweepFirstSeen, weekFromNotes } from './ownStorageCleanupState';
import { compareIso, openVersionList } from './ownStorageVersionList';
import { clientBindColumn, isClientBindMissing } from './sync';
import { recordSyncFault } from './syncFaults';
import { localSettingsCleanupMeta, revOfRaw, hasSettingsObjectMark, openSettingsRowAt, parseSettingsObjectRef } from './userSettings';

const PAGE = 500;
const DELETE_BATCH = 50;
const SWEEP_CONCURRENCY = 4;
const LIVE_REF_CAP = 100_000;
const MAX_CONSECUTIVE_SHARD_FAILS = 3;

export type CleanupContext = {
  recordNonce?: string;
  supabase: SupabaseClient;
  pubkey: string;
  encryptionKey: Uint8Array;
  objects: ObjectStore;
  serverNow: number;
  graceMs: number;
  retireAfterMs: number;
  sameStore: () => Promise<boolean>;
  sessionMoved: () => boolean;
  canDelete: () => Promise<boolean>;
};

type SettingsRow = {
  user_pubkey: string;
  ciphertext: string;
  nonce: string;
  updated_at: string;
  key_epoch?: number;
};

/**
 * Collect every live storage object name referenced by `notes` (live),
 * `note_versions`, and `user_settings` (`#settingsObject`). Fails closed
 * (`null`) on any error, count mismatch, malformed settings pointer, decrypt
 * error, unknown settings epoch, or >100,000 rows (recording `gc-cap-exceeded`).
 */
export async function collectLiveStorageRefs(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  objects?: ObjectStore,
): Promise<Set<string> | null> {
  const reportFault = diagnosticWriter(recordSyncFault, pubkey);
  if (!(await canInspectNoteRefs(pubkey))) return null;
  const refs = new Set<string>();

  // 1. Live notes exact count + keyset scan.
  const { count: noteCount, error: noteCountErr } = await supabase
    .from('notes')
    .select('id', { count: 'exact', head: true })
    .eq('user_pubkey', pubkey)
    .is('deleted_at', null);
  if (noteCountErr || noteCount === null || noteCount === undefined) return null;
  if (noteCount > LIVE_REF_CAP) {
    reportFault({ step: 'bucket', code: 'gc-cap-exceeded' });
    return null;
  }
  let notesScanned = 0;
  for (let after = ''; ;) {
    let q = supabase
      .from('notes')
      .select('id, nonce')
      .eq('user_pubkey', pubkey)
      .is('deleted_at', null)
      .order('id', { ascending: true })
      .limit(PAGE);
    if (after) q = q.gt('id', after);
    const { data, error } = await q;
    if (error || !Array.isArray(data)) return null;
    const rows = data as Array<{ id: string; nonce: string }>;
    for (const r of rows) {
      const name = versionName(pubkey, r.id, r.nonce);
      if (!name) return null;
      refs.add(name);
    }
    notesScanned += rows.length;
    if (rows.length < PAGE) break;
    after = rows[rows.length - 1]!.id;
  }
  if (notesScanned !== noteCount) return null;

  // 2. note_versions exact count + keyset scan.
  const { count: verCount, error: verCountErr } = await supabase
    .from('note_versions')
    .select('id', { count: 'exact', head: true })
    .eq('user_pubkey', pubkey);
  if (verCountErr || verCount === null || verCount === undefined) return null;
  if (verCount > LIVE_REF_CAP) {
    reportFault({ step: 'bucket', code: 'gc-cap-exceeded' });
    return null;
  }
  let versScanned = 0;
  for (let after = ''; ;) {
    let q = supabase
      .from('note_versions')
      .select('id, nonce')
      .eq('user_pubkey', pubkey)
      .order('id', { ascending: true })
      .limit(PAGE);
    if (after) q = q.gt('id', after);
    const { data, error } = await q;
    if (error || !Array.isArray(data)) return null;
    const rows = data as Array<{ id: string; nonce: string }>;
    for (const r of rows) {
      const name = historyName(pubkey, r.id, r.nonce);
      if (!name) return null;
      refs.add(name);
    }
    versScanned += rows.length;
    if (rows.length < PAGE) break;
    after = rows[rows.length - 1]!.id;
  }
  if (versScanned !== verCount) return null;

  return addLocalAndSettingsRefs(supabase, pubkey, encryptionKey, refs, objects);
}

// Recheck the same evidence for each deletion batch, even one containing
// only history. A missing split row can invalidate the whole scan.
// Tests: ownStorageCleanup.test.ts.
async function addLocalAndSettingsRefs(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  refs: Set<string>,
  objects: ObjectStore | undefined,
  noteIds?: string[],
): Promise<Set<string> | null> {
  const { data, error } = await supabase.from('user_settings').select('*').eq('user_pubkey', pubkey).maybeSingle();
  if (error) return null;
  const list = await readVersionListState();
  const { settingsObjNonce, rowFloor } = localSettingsCleanupMeta();
  // A failed upload leaves lastNonce pointing at an older snapshot than
  // the pending entries. Keep both until publication succeeds.
  let publishedSettings: string | undefined;
  if (list.lastNonce !== undefined) {
    const name = listName(pubkey, list.lastNonce);
    const object = listObject(list.lastNonce);
    if (!name || !object || !objects) return null;
    refs.add(name);
    try {
      const bytes = await objects.get(object);
      if (!bytes) return null;
      const { payload } = openVersionList(bytes, object.nonce, pubkey, encryptionKey);
      publishedSettings = payload.settings?.nonce;
      for (const entry of payload.notes) {
        if ('deleted' in entry) continue;
        const version = versionName(pubkey, entry.id, entry.nonce);
        if (!version) return null;
        refs.add(version);
      }
    } catch {
      return null;
    }
  }
  const expectsSplit = !!settingsObjNonce || !!list.settings || !!publishedSettings;
  if (!data && (expectsSplit || rowFloor > 0)) return null;
  if (data) {
    let raw: unknown;
    try {
      raw = openSettingsRowAt(data as SettingsRow, encryptionKey).value;
    } catch {
      return null;
    }
    if (revOfRaw(raw) < rowFloor) return null;
    if (hasSettingsObjectMark(raw)) {
      const ptr = parseSettingsObjectRef(raw);
      const name = ptr && settingsName(pubkey, ptr.nonce);
      if (!name) return null;
      refs.add(name);
    } else if (expectsSplit) return null;
  }
  for (const nonce of [settingsObjNonce, list.settings?.nonce, publishedSettings]) {
    if (!nonce) continue;
    const name = settingsName(pubkey, nonce);
    if (!name) return null;
    refs.add(name);
  }
  for (const id of noteIds ?? Object.keys(list.entries)) {
    const entry = list.entries[id];
    if (!entry || entry.d === 1) continue;
    const name = versionName(pubkey, id, entry.n);
    if (!name) return null;
    refs.add(name);
  }
  const notes = noteIds ? db.notes.where('id').anyOf(noteIds) : db.notes.where('deleted').equals(0);
  let complete = true;
  await notes.each((note) => {
    if (note.deleted || !note.syncedNonce) return;
    const name = versionName(pubkey, note.id, note.syncedNonce);
    if (name) refs.add(name);
    else complete = false;
  });
  return complete && await canInspectNoteRefs(pubkey) ? refs : null;
}

/**
 * Re-read live references for a single deletion batch right before issuing
 * `objects.remove`, closing the TOCTOU window for delayed offline retries.
 * Returns `null` on any query/open error (aborting the batch).
 */
async function recheckBatchLive(
  { supabase, pubkey, encryptionKey, objects }: CleanupContext,
  batch: ReadonlyArray<{ name: string; object: StorageObject }>,
): Promise<Set<string> | null> {
  const noteIds = [...new Set(batch.filter((b) => b.object.kind === 'note').map((b) => (b.object as { id: string }).id))];
  const verIds = [...new Set(batch.filter((b) => b.object.kind === 'history').map((b) => (b.object as { id: string }).id))];
  const live = new Set<string>();

  if (noteIds.length > 0) {
    const { data, error } = await supabase
      .from('notes')
      .select('id, nonce')
      .eq('user_pubkey', pubkey)
      .is('deleted_at', null)
      .in('id', noteIds);
    if (error || !Array.isArray(data)) return null;
    for (const r of data as Array<{ id: string; nonce: string }>) {
      const name = versionName(pubkey, r.id, r.nonce);
      if (!name) return null;
      live.add(name);
    }
  }

  if (verIds.length > 0) {
    const { data, error } = await supabase
      .from('note_versions')
      .select('id, nonce')
      .eq('user_pubkey', pubkey)
      .in('id', verIds);
    if (error || !Array.isArray(data)) return null;
    for (const r of data as Array<{ id: string; nonce: string }>) {
      const name = historyName(pubkey, r.id, r.nonce);
      if (!name) return null;
      live.add(name);
    }
  }

  return addLocalAndSettingsRefs(supabase, pubkey, encryptionKey, live, objects, noteIds);
}

/**
 * The `i/` version lists to keep. Invoked ONLY when an `i/` candidate is aged
 * past `graceMs`. Keeps each device's newest valid list, every unreadable /
 * unknown-schema list, and every unaged list. Returns `null` (aborting all `i/`
 * deletions) on listing failure or any `objects.get` throw.
 */
async function keptVersionListNames(
  ctx: CleanupContext,
  prelistedI?: readonly ObjectEntry[],
): Promise<Set<string> | null> {
  const entries = prelistedI ?? (await ctx.objects.list({ kind: 'lists' }));
  if (!entries) return null;

  const cutoff = ctx.serverNow - ctx.graceMs;
  const keep = new Set<string>();
  const newestByDevice = new Map<string, { name: string; writtenAt: string; epoch: number }>();
  let fetchThrew = false;

  await runBounded(entries, SWEEP_CONCURRENCY, async (entry) => {
    if (fetchThrew || ctx.sessionMoved()) return;
    if (entry.object.kind !== 'list') return;
    const modMs = entry.modified ? Date.parse(entry.modified) : NaN;
    if (!Number.isFinite(modMs) || modMs >= cutoff) {
      keep.add(entry.name);
    }
    let bytes: Uint8Array | null;
    try {
      bytes = await ctx.objects.get(entry.object);
    } catch {
      fetchThrew = true;
      return;
    }
    if (!bytes) return;
    try {
      const { payload, epoch } = openVersionList(bytes, entry.object.nonce, ctx.pubkey, ctx.encryptionKey);
      // Keep the newest fallback for an offline device until it publishes under the current key.
      if (epoch > currentKeyEpoch() || !(Date.parse(payload.writtenAt) <= ctx.serverNow)) {
        keep.add(entry.name);
        return;
      }
      const prev = newestByDevice.get(payload.deviceId);
      if (
        !prev ||
        epoch > prev.epoch ||
        (epoch === prev.epoch && (compareIso(payload.writtenAt, prev.writtenAt) > 0 ||
        (compareIso(payload.writtenAt, prev.writtenAt) === 0 && entry.name > prev.name)))
      ) {
        newestByDevice.set(payload.deviceId, { epoch, name: entry.name, writtenAt: payload.writtenAt });
      }
    } catch {
      // Unreadable, unknown schema, or future unknown epoch: ALWAYS preserve.
      keep.add(entry.name);
    }
  });

  if (fetchThrew || ctx.sessionMoved()) return null;
  for (const best of newestByDevice.values()) keep.add(best.name);
  return keep;
}

async function deletePendingNames(supabase: SupabaseClient, pubkey: string, names: readonly string[]): Promise<void> {
  for (let i = 0; i < names.length; i += DELETE_BATCH) {
    const chunk = names.slice(i, i + DELETE_BATCH);
    await supabase.from('pending_storage_gc').delete().eq('user_pubkey', pubkey).in('name', chunk);
  }
}

export async function drainPendingStorageGC(
  ctx: CleanupContext,
  liveRefs: ReadonlySet<string>,
): Promise<{ removed: number; cancelled: number } | null> {
  if (ctx.sessionMoved() || !(await ctx.canDelete()) || !(await canInspectNoteRefs(ctx.pubkey))) return null;
  const now = Date.now();
  const cutoff = Math.min(ctx.serverNow, now) - ctx.graceMs;
  const cutoffIso = new Date(cutoff).toISOString();
  const dueNames: string[] = [];
  for (let after = ''; ;) {
    let q = ctx.supabase
      .from('pending_storage_gc')
      .select('name')
      .eq('user_pubkey', ctx.pubkey)
      .lt('queued_at', cutoffIso)
      .order('name', { ascending: true })
      .limit(PAGE);
    if (after) q = q.gt('name', after);
    const { data, error } = await q;
    if (error || !Array.isArray(data)) return null;
    const rows = data as Array<{ name: string }>;
    for (const r of rows) dueNames.push(r.name);
    if (rows.length < PAGE) break;
    after = rows[rows.length - 1]!.name;
  }
  if (dueNames.length === 0) return { removed: 0, cancelled: 0 };

  const parsed: Array<{ name: string; object: StorageObject }> = [];
  for (const name of dueNames) {
    const object = parseObjectName(name);
    if (object) parsed.push({ name, object });
  }

  const toCancel: string[] = [];
  const deadCandidates: Array<{ name: string; object: StorageObject }> = [];
  for (const item of parsed) {
    if (liveRefs.has(item.name)) {
      toCancel.push(item.name);
    } else {
      deadCandidates.push(item);
    }
  }

  if (!(await ctx.sameStore()) || ctx.sessionMoved()) return null;
  const seen = await mergeSweepFirstSeen(ctx.pubkey, [{ orphanNames: deadCandidates.map((item) => item.name) }], now, () => !ctx.sessionMoved(), ctx.recordNonce);
  let keepLists: Set<string> | null = null;
  const hasListCandidates = deadCandidates.some((c) => c.object.kind === 'list' && seen.get(c.name)! < cutoff);
  if (hasListCandidates) {
    keepLists = await keptVersionListNames(ctx);
  }

  const eligible = deadCandidates.filter((item) => {
    if (item.object.kind !== 'list') return true;
    if (keepLists === null) return false;
    return !keepLists.has(item.name);
  });

  let cancelled = 0;
  if (toCancel.length > 0) {
    await deletePendingNames(ctx.supabase, ctx.pubkey, toCancel);
    cancelled += toCancel.length;
  }

  let removed = 0;
  for (let i = 0; i < eligible.length; i += DELETE_BATCH) {
    if (ctx.sessionMoved() || !(await ctx.sameStore()) || !(await ctx.canDelete())) return null;
    const batch = eligible.slice(i, i + DELETE_BATCH);
    const aged = new Set<string>();
    const absent = new Set<string>();
    await runBounded(batch, SWEEP_CONCURRENCY, async (item) => {
      const first = seen.get(item.name);
      if (ctx.sessionMoved() || first === undefined || first >= cutoff) return;
      try {
        const head = await ctx.objects.head(item.object);
        if (!head) absent.add(item.name);
        else if (head.modified && Date.parse(head.modified) < cutoff) aged.add(item.name);
      } catch {
        // Missing age evidence leaves the queue entry for a later pass.
      }
    });
    if (ctx.sessionMoved() || !(await ctx.sameStore()) || !(await ctx.canDelete())) return null;
    const batchLive = await recheckBatchLive(ctx, batch);
    if (batchLive === null) return null;

    const cancel: string[] = [];
    const stillDead: Array<{ name: string; object: StorageObject }> = [];
    for (const item of batch) {
      if (batchLive.has(item.name) || absent.has(item.name)) cancel.push(item.name);
      else if (aged.has(item.name)) stillDead.push(item);
    }

    if (cancel.length > 0) {
      await deletePendingNames(ctx.supabase, ctx.pubkey, cancel);
      cancelled += cancel.length;
    }

    const removedNow: string[] = [];
    await runBounded(stillDead, SWEEP_CONCURRENCY, async (item) => {
      if (ctx.sessionMoved()) return;
      try {
        await ctx.objects.remove(item.object);
        removedNow.push(item.name);
      } catch {
        // Leave pending_storage_gc row for retry on a later pass.
      }
    });

    if (removedNow.length > 0) {
      await deletePendingNames(ctx.supabase, ctx.pubkey, removedNow);
      removed += removedNow.length;
    }
  }

  return { removed, cancelled };
}

export async function sweepStorageFolders(
  ctx: CleanupContext,
  liveRefs: ReadonlySet<string>,
): Promise<{ removed: number } | null> {
  if (ctx.sessionMoved() || !(await ctx.canDelete()) || !(await canInspectNoteRefs(ctx.pubkey))) return null;
  const succeededFolders: Array<{ prefix: string; orphanNames: string[] }> = [];
  const orphans: ObjectEntry[] = [];

  const unavailableNotes: string[] = [];
  const unavailableHistory: string[] = [];
  const [sEntries, iEntries, nShards, hShards] = await Promise.all([
    ctx.objects.list({ kind: 'settings' }),
    ctx.objects.list({ kind: 'lists' }),
    ctx.objects.listShards('notes', { unavailable: unavailableNotes }),
    ctx.objects.listShards('history', { unavailable: unavailableHistory }),
  ]);

  if (sEntries !== null) {
    const sOrphans = sEntries.filter((e) => !liveRefs.has(e.name));
    succeededFolders.push({ prefix: 's/', orphanNames: sOrphans.map((e) => e.name) });
    orphans.push(...sOrphans);
  }
  if (iEntries !== null) {
    const iOrphans = iEntries.filter((e) => !liveRefs.has(e.name));
    succeededFolders.push({ prefix: 'i/', orphanNames: iOrphans.map((e) => e.name) });
    orphans.push(...iOrphans);
  }
  for (const [kind, prefix, shards] of [['notes', 'n', nShards], ['history', 'h', hShards]] as const) {
    if (shards === null) continue;
    await runBounded(shards, SWEEP_CONCURRENCY, async (shard) => {
      if (ctx.sessionMoved()) return;
      const entries = await ctx.objects.list({ kind, shard });
      if (entries === null) return;
      const shardOrphans = entries.filter((e) => !liveRefs.has(e.name));
      succeededFolders.push({ prefix: `${prefix}/${shard}/`, orphanNames: shardOrphans.map((e) => e.name) });
      orphans.push(...shardOrphans);
    });
  }

  if ((succeededFolders.length === 0 && !nShards && !hShards) || ctx.sessionMoved()) return null;

  const now = Date.now();
  if (!(await ctx.sameStore()) || ctx.sessionMoved()) return null;
  const seen = await mergeSweepFirstSeen(ctx.pubkey, succeededFolders, now, () => !ctx.sessionMoved(), ctx.recordNonce, {
    n: nShards && nShards.concat(unavailableNotes),
    h: hShards && hShards.concat(unavailableHistory),
  });
  if (succeededFolders.length === 0) return null;
  const cutoff = Math.min(ctx.serverNow, now) - ctx.graceMs;
  const agedOrphans = orphans.filter((entry) => {
    const modMs = entry.modified ? Date.parse(entry.modified) : NaN;
    const first = seen.get(entry.name);
    return Number.isFinite(modMs) && modMs < cutoff && typeof first === 'number' && first < cutoff;
  });
  if (agedOrphans.length === 0) return { removed: 0 };

  let keepLists: Set<string> | null = null;
  if (agedOrphans.some((e) => e.object.kind === 'list')) {
    keepLists = await keptVersionListNames(ctx, iEntries ?? undefined);
  }

  const eligible = agedOrphans.filter((entry) => {
    if (entry.object.kind !== 'list') return true;
    if (keepLists === null) return false;
    return !keepLists.has(entry.name);
  });

  let removed = 0;
  for (let i = 0; i < eligible.length; i += DELETE_BATCH) {
    if (ctx.sessionMoved() || !(await ctx.sameStore()) || !(await ctx.canDelete())) return null;
    const batch = eligible.slice(i, i + DELETE_BATCH);
    const batchLive = await recheckBatchLive(ctx, batch);
    if (batchLive === null) return null;

    const stillDead = batch.filter((entry) => !batchLive.has(entry.name));
    const removedNow: string[] = [];
    await runBounded(stillDead, SWEEP_CONCURRENCY, async (entry) => {
      if (ctx.sessionMoved()) return;
      try {
        await ctx.objects.remove(entry.object);
        removedNow.push(entry.name);
      } catch {
        // Retry on a later pass.
      }
    });

    if (removedNow.length > 0) {
      await deletePendingNames(ctx.supabase, ctx.pubkey, removedNow).catch(() => {});
      removed += removedNow.length;
    }
  }

  return { removed };
}

/**
 * S8 our-copies 7-day retire: copies any stragglers via `moveNotesInRun`, and
 * once 7 days have elapsed verifies stored sizes via shard listings (stopping
 * after 3 consecutive listing failures; zero per-row HEAD calls) before
 * retiring `notes.ciphertext` and calling `note_version_retire`.
 */
export async function retireOurNotesCopies(
  ctx: CleanupContext,
  recordNonce: string,
  sameRecord: () => Promise<boolean>,
): Promise<{ retired: number } | null> {
  const epoch = currentKeyEpoch();
  if (ctx.sessionMoved() || !(await ctx.sameStore()) || !(await sameRecord()) || ctx.sessionMoved()) return null;
  const since = await weekFromNotes(ctx.pubkey, recordNonce, ctx.serverNow, ctx.sessionMoved);
  await moveNotesInRun({
    supabase: ctx.supabase,
    pubkey: ctx.pubkey,
    encryptionKey: ctx.encryptionKey,
    objects: ctx.objects,
    stopped: ctx.sessionMoved,
  }).catch(() => null);

  if (ctx.sessionMoved()) return null;
  if (ctx.serverNow - since < ctx.retireAfterMs) return { retired: 0 };

  const listedSizes = new Map<string, number>();
  let consecutiveFails = 0;
  let aborted = false;
  const listSizesFor = async (kind: 'notes' | 'history'): Promise<void> => {
    if (aborted || ctx.sessionMoved()) return;
    const shards = await ctx.objects.listShards(kind);
    if (!shards || shards.length === 0) return;
    await runBounded(shards, SWEEP_CONCURRENCY, async (shard) => {
      if (aborted || ctx.sessionMoved()) return;
      const entries = await ctx.objects.list({ kind, shard });
      if (entries === null) {
        consecutiveFails++;
        if (consecutiveFails >= MAX_CONSECUTIVE_SHARD_FAILS) aborted = true;
        return;
      }
      consecutiveFails = 0;
      for (const e of entries) listedSizes.set(e.name, e.size);
    });
  };
  await listSizesFor('notes');
  await listSizesFor('history');
  if (ctx.sessionMoved()) return null;

  let retired = 0;

  // 1. Copy-week live notes (in_storage = true, deleted_at IS NULL, ciphertext IS NOT NULL).
  const verifiedNotes: Array<{ id: string; nonce: string }> = [];
  for (let after = ''; ;) {
    let q = ctx.supabase
      .from('notes')
      .select('id, nonce, ciphertext, key_epoch, updated_at, changed_at')
      .eq('user_pubkey', ctx.pubkey)
      .eq('in_storage', true)
      .is('deleted_at', null)
      .not('ciphertext', 'is', null)
      .order('id', { ascending: true })
      .limit(PAGE);
    if (after) q = q.gt('id', after);
    const { data, error } = await q;
    if (error || !Array.isArray(data)) return null;
    const rows = data as NoteMoveRow[];
    for (const row of rows) {
      if (typeof row.ciphertext !== 'string' || epochOf(row.key_epoch) !== epoch) continue;
      const name = versionName(ctx.pubkey, row.id, row.nonce);
      if (!name) continue;
      let expectedSize: number;
      try {
        const bytes = base64ToBytes(row.ciphertext);
        if (openVerifiedNote(bytes, row, ctx.encryptionKey) !== 'current') continue;
        expectedSize = bytes.length;
      } catch {
        continue;
      }
      if (listedSizes.get(name) === expectedSize) {
        verifiedNotes.push({ id: row.id, nonce: row.nonce });
      }
    }
    if (rows.length < PAGE) break;
    after = rows[rows.length - 1]!.id;
  }

  for (let i = 0; i < verifiedNotes.length; i += DELETE_BATCH) {
    if (!(await sameRecord()) || !(await ctx.canDelete()) || ctx.sessionMoved()) return null;
    const batch = verifiedNotes.slice(i, i + DELETE_BATCH);
    for (const row of batch) {
      if (ctx.sessionMoved() || currentKeyEpoch() !== epoch) return null;
      const sendRetire = () =>
        ctx.supabase
          .from('notes')
          .update({ ciphertext: null, ...clientBindColumn() })
          .eq('id', row.id)
          .eq('user_pubkey', ctx.pubkey)
          .eq('nonce', row.nonce)
          .eq('key_epoch', epoch)
          .eq('in_storage', true)
          .is('deleted_at', null)
          .not('ciphertext', 'is', null)
          .select('id');
      let { data, error } = await sendRetire();
      if (!ctx.sessionMoved() && currentKeyEpoch() === epoch && isClientBindMissing(error)) ({ data, error } = await sendRetire());
      if (!error && Array.isArray(data) && data.length > 0) retired++;
    }
  }

  // 2. Copy-week note_versions (in_storage = true, ciphertext IS NOT NULL).
  const verifiedVers: Array<{ id: string; nonce: string }> = [];
  for (let after = ''; ;) {
    let q = ctx.supabase
      .from('note_versions')
      .select('id, nonce, ciphertext')
      .eq('user_pubkey', ctx.pubkey)
      .eq('in_storage', true)
      .not('ciphertext', 'is', null)
      .order('id', { ascending: true })
      .limit(PAGE);
    if (after) q = q.gt('id', after);
    const { data, error } = await q;
    if (error || !Array.isArray(data)) return null;
    const rows = data as Array<{ id: string; nonce: string; ciphertext: string | null }>;
    for (const row of rows) {
      if (typeof row.ciphertext !== 'string') continue;
      const name = historyName(ctx.pubkey, row.id, row.nonce);
      if (!name) continue;
      let expectedSize: number;
      try {
        expectedSize = base64ToBytes(row.ciphertext).length;
      } catch {
        continue;
      }
      if (listedSizes.get(name) === expectedSize) {
        verifiedVers.push({ id: row.id, nonce: row.nonce });
      }
    }
    if (rows.length < PAGE) break;
    after = rows[rows.length - 1]!.id;
  }

  for (let i = 0; i < verifiedVers.length; i += DELETE_BATCH) {
    if (!(await sameRecord()) || !(await ctx.canDelete()) || ctx.sessionMoved()) return null;
    const batch = verifiedVers.slice(i, i + DELETE_BATCH);
    for (const row of batch) {
      const { data, error } = await ctx.supabase.rpc('note_version_retire', {
        p_id: row.id,
        p_nonce: row.nonce,
      });
      if (!error && Number(data ?? 0) > 0) retired++;
    }
  }

  if (retired > 0) await recalculateQuota(ctx.supabase).catch(() => false);
  return { retired };
}

/**
 * Whether any live stored note, stored note_version, or split `#settingsObject`
 * row still points at the person's storage. Returns `null` on any query/open
 * failure (fail closed).
 */
export async function hasAnyStoredRows(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
): Promise<boolean | null> {
  const [remNotes, remVers, sRes] = await Promise.all([
    supabase
      .from('notes')
      .select('id', { count: 'exact', head: true })
      .eq('user_pubkey', pubkey)
      .is('deleted_at', null)
      .eq('in_storage', true),
    supabase
      .from('note_versions')
      .select('id', { count: 'exact', head: true })
      .eq('user_pubkey', pubkey)
      .eq('in_storage', true),
    supabase.from('user_settings').select('*').eq('user_pubkey', pubkey).maybeSingle(),
  ]);
  if (remNotes.error || remNotes.count === null || remNotes.count === undefined) return null;
  if (remVers.error || remVers.count === null || remVers.count === undefined) return null;
  if (sRes.error) return null;
  if (remNotes.count > 0 || remVers.count > 0) return true;
  if (sRes.data) {
    try {
      const raw = openSettingsRowAt(sRes.data as SettingsRow, encryptionKey).value;
      if (hasSettingsObjectMark(raw)) return true;
    } catch {
      return null;
    }
  }
  return false;
}

async function listAllStep3Folders(
  objects: ObjectStore,
  stopped: () => boolean,
): Promise<{
  allEntries: ObjectEntry[];
  succeededFolders: Array<{ prefix: string; orphanNames: string[] }>;
} | null> {
  // A partial inventory can neither replace all first sightings nor prove the store empty.
  const unavailable: string[] = [];
  const [sEntries, iEntries, nShards, hShards] = await Promise.all([
    objects.list({ kind: 'settings' }),
    objects.list({ kind: 'lists' }),
    objects.listShards('notes', { unavailable }),
    objects.listShards('history', { unavailable }),
  ]);
  if (unavailable.length || sEntries === null || iEntries === null || nShards === null || hShards === null) return null;

  const allEntries: ObjectEntry[] = [...sEntries, ...iEntries];
  let anyNull = false;
  for (const [kind, shards] of [['notes', nShards], ['history', hShards]] as const) {
    await runBounded(shards, SWEEP_CONCURRENCY, async (shard) => {
      if (anyNull || stopped()) return;
      const entries = await objects.list({ kind, shard });
      if (entries === null) {
        anyNull = true;
        return;
      }
      allEntries.push(...entries);
    });
    if (anyNull || stopped()) return null;
  }

  return { allEntries, succeededFolders: [{ prefix: '', orphanNames: allEntries.map((e) => e.name) }] };
}

/**
 * `left` storage-copies 7-day retire: copies back any stragglers, lists `n/`,
 * `h/`, `s/`, `i/`, and deletes ONLY objects aged past `graceMs` by BOTH clocks
 * (`T5`), re-checking `sameRecord` and `hasAnyStoredRows === false` before every
 * batch of 50, and re-lists + re-checks before returning `{ empty: true }`.
 */
export async function retireLeftNotesCopies(
  ctx: CleanupContext,
  sinceMs: number,
  sameRecord: () => Promise<boolean>,
): Promise<{ empty: boolean } | null> {
  if (ctx.sessionMoved()) return null;
  const moved = await moveNotesBackRun({
    supabase: ctx.supabase,
    pubkey: ctx.pubkey,
    encryptionKey: ctx.encryptionKey,
    objects: ctx.objects,
    stopped: ctx.sessionMoved,
  });
  if (!moved.done || ctx.sessionMoved()) return { empty: false };
  if (ctx.serverNow - sinceMs < ctx.retireAfterMs) return { empty: false };

  const listed = await listAllStep3Folders(ctx.objects, ctx.sessionMoved);
  if (!listed || !(await sameRecord()) || !(await ctx.sameStore()) || ctx.sessionMoved()) return null;

  const seen = await mergeSweepFirstSeen(ctx.pubkey, listed.succeededFolders, ctx.serverNow, () => !ctx.sessionMoved(), ctx.recordNonce);
  if ((await hasAnyStoredRows(ctx.supabase, ctx.pubkey, ctx.encryptionKey)) !== false) {
    return { empty: false };
  }

  const cutoff = ctx.serverNow - ctx.graceMs;
  const aged: ObjectEntry[] = [];
  let hasUnaged = false;
  for (const entry of listed.allEntries) {
    const modMs = entry.modified ? Date.parse(entry.modified) : NaN;
    const first = seen.get(entry.name);
    if (Number.isFinite(modMs) && modMs < cutoff && typeof first === 'number' && first < cutoff) {
      aged.push(entry);
    } else {
      hasUnaged = true;
    }
  }

  let anyRemoveFailed = false;
  for (let i = 0; i < aged.length; i += DELETE_BATCH) {
    if (
      ctx.sessionMoved() ||
      !(await sameRecord()) ||
      !(await ctx.canDelete()) ||
      (await hasAnyStoredRows(ctx.supabase, ctx.pubkey, ctx.encryptionKey)) !== false
    ) {
      return { empty: false };
    }
    const batch = aged.slice(i, i + DELETE_BATCH);
    await runBounded(batch, SWEEP_CONCURRENCY, async (entry) => {
      if (ctx.sessionMoved()) return;
      try {
        await ctx.objects.remove(entry.object);
      } catch {
        anyRemoveFailed = true;
      }
    });
  }

  if (hasUnaged || anyRemoveFailed) return { empty: false };

  const after = await listAllStep3Folders(ctx.objects, ctx.sessionMoved);
  if (!after || after.allEntries.length > 0) return { empty: false };
  if ((await hasAnyStoredRows(ctx.supabase, ctx.pubkey, ctx.encryptionKey)) !== false) {
    return { empty: false };
  }
  return { empty: true };
}
