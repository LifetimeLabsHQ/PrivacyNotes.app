import { db, type LocalNote } from '../db';
import { nextIsoAfter, recordVersionListNotes } from '../ownStorageVersionListState';
import { sealTombstone } from '../tombstoneSeal';
import { forgetPurgedTrash } from '../trashPurge';
import { unopenedRowIds } from '../unopenedRows';
import { rememberUnsyncedDeletes } from '../unsyncedDeletes';
import { waitingCount } from '../waitingVersions';
import { unname } from './ownStorage';
import { canRecordPush, pushOwnershipLost } from './pushGuard';
import { LAST_SYNC_KEY, PULL_RETRY_KEY, RETRY_MAX, readRetryIds, recordTouched, type PassCtx } from './state';
import { applyTombstones } from './tombstones';
import { unchangedSince } from './types';

// A missed comparison needs a fresh pull, even if the cursor moved on.
async function retryTrashPull(id: string): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const retry = readRetryIds((await db.kv.get(PULL_RETRY_KEY))?.value);
    if (retry.length >= RETRY_MAX) localStorage.removeItem(LAST_SYNC_KEY);
    else await db.kv.put({ key: PULL_RETRY_KEY, value: JSON.stringify([...new Set([...retry, id])]) });
  });
}

export async function collectPurgedFiles(ctx: PassCtx, notes: LocalNote[]): Promise<void> {
  const { supabase, pubkey, encryptionKey } = ctx.inputs;
  const [{ gcOnNotesDelete }, { ImageStore }, { AttachmentStore }] = await Promise.all([
    import('../imageGC'), import('../imageStore'), import('../attachmentStore'),
  ]);
  if (await pushOwnershipLost(ctx)) return;
  await forgetPurgedTrash(notes).catch(() => {});
  if (!canRecordPush(ctx)) return;
  await db.editorDocCache.bulkDelete(notes.map((n) => n.id)).catch(() => {});
  if (await pushOwnershipLost(ctx)) return;
  await gcOnNotesDelete(new ImageStore(supabase, encryptionKey, pubkey), notes,
    new AttachmentStore(supabase, encryptionKey, pubkey));
}

// The batch RPC cannot compare the observed note nonce. A changed policy
// must wait for a settings pass, and a changed note for another pull.
export async function sendTrashPurge(ctx: PassCtx, note: LocalNote, days: number) {
  const { supabase, pubkey, encryptionKey } = ctx.inputs;
  const { trashPolicyNonce } = await import('../userSettings');
  if (!note.syncedNonce || trashPolicyNonce(days) === undefined ||
      (await unopenedRowIds()).length || await waitingCount()) return null;
  const { data, error } = await supabase.from('user_settings').select('nonce').eq('user_pubkey', pubkey).maybeSingle();
  if (error) return null;
  const current = await db.notes.get(note.id);
  if (!current || current.dirty || current.deleted || current.syncedNonce !== note.syncedNonce ||
      !unchangedSince(current, note) || await pushOwnershipLost(ctx) ||
      trashPolicyNonce(days) !== (data?.nonce ?? null)) return null;
  const result = await supabase.from('notes')
    .update({ deleted_at: new Date().toISOString(), delete_seal: sealTombstone(pubkey, note.id, encryptionKey) })
    .eq('user_pubkey', pubkey).eq('id', note.id).eq('nonce', note.syncedNonce)
    .is('deleted_at', null).select('id');
  if (await pushOwnershipLost(ctx)) return null;
  if (!result.error && !result.data?.some((row) => row.id === note.id)) {
    await retryTrashPull(note.id);
    return null;
  }
  return result;
}

export async function confirmTombstones(ctx: PassCtx, rows: LocalNote[], noRow: string[]): Promise<void> {
  const stillCurrent = () => canRecordPush(ctx);
  for (const n of rows) unname(ctx, n.id, n.syncedNonce);
  if (ctx.inputs.step3) {
    const updates = rows.map(({ id, updatedAt }) => ({ id, changedAt: nextIsoAfter(updatedAt), deleted: true as const }));
    await recordVersionListNotes(updates, { provisional: true, stillCurrent }).catch(() => {});
  }
  const ids = rows.map((n) => n.id);
  const canceled = new Error('Delete confirmation canceled');
  await db.transaction('rw', db.notes, db.kv, async () => {
    if (!stillCurrent()) return;
    await rememberUnsyncedDeletes(noRow);
    if (stillCurrent()) await applyTombstones(ids);
    if (!stillCurrent()) throw canceled;
  }).catch((error) => { if (error !== canceled) throw error; });
  if (!stillCurrent()) return;
  ctx.state.pushedCount += ids.length;
  recordTouched(ctx, ids);
}
