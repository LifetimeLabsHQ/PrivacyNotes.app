import { db } from './db';
import { epochOf } from './keyRing';
import type { MovePass } from './ownStorageMoveSession';
import type { NoteMoveRow } from './ownStorageNotesMoveRows';
import { rewrite } from './reencryptRow';
import { clientBindColumn, isClientBindMissing } from './sync';

// Under 0066 a move advances changed_at, closing the old key ring. Refresh a
// verified note first, keeping the server copy through the copy week on Move In.
export async function refreshMoveNote(
  { supabase, pubkey, encryptionKey, stopped, passEpoch }: MovePass,
  row: NoteMoveRow,
  bytes: Uint8Array,
  stored: boolean,
): Promise<(NoteMoveRow & { ciphertext: string }) | 'failed' | 'changed'> {
  if (stopped()) return 'failed';
  const next = rewrite(row, encryptionKey, 'notes', bytes);
  if (typeof next === 'string') return 'failed';
  const send = () => supabase.from('notes')
    .update({ ...next, key_epoch: passEpoch, in_storage: false, ...clientBindColumn() })
    .eq('id', row.id)
    .eq('user_pubkey', pubkey)
    .eq('nonce', row.nonce)
    .eq('key_epoch', epochOf(row.key_epoch))
    .eq('updated_at', row.updated_at)
    .eq('in_storage', stored)
    .is('deleted_at', null)
    .select('id, changed_at');
  let { data, error } = await send();
  if (!stopped() && isClientBindMissing(error)) ({ data, error } = await send());
  if (error || stopped()) return 'failed';
  if (!data?.length) return 'changed';
  await db.transaction('rw', db.notes, async () => {
    const local = await db.notes.get(row.id);
    if (stopped() || !local || local.dirty || local.deleted || local.syncedNonce !== row.nonce) return;
    await db.notes.update(row.id, {
      syncedNonce: next.nonce,
      ...(local.syncBase?.n === row.nonce ? { syncBase: { ...local.syncBase, n: next.nonce } } : {}),
    });
  });
  return { ...row, ...next, key_epoch: passEpoch, changed_at: data[0]!.changed_at, in_storage: false };
}
