import { logAuthEvent } from '../authDiag';
import { ownsLocalData } from '../authStorage';
import { currentKeyEpoch } from '../keyRing';
import { isServerWriteBlocked } from '../syncPause';
import { syncState, type PassCtx } from './state';

// ── 2. PUSH (batched) ───────────────────────────────────────────
// The claim gate above ran ONCE, when this pass started. An account
// switch can land mid-pass: a same-tab authenticate over a different
// phrase swaps the supabase session and bumps the generation, and
// another tab's authenticate flips the owner marker in the shared
// localStorage. A push loop that keeps going after that writes one
// account's rows against another account's token - server RLS refuses
// each row, and that refusal is the ONLY backstop. So every write
// boundary below re-checks all three ownership signals and ends the
// push phase quietly: no error, rows stay dirty, and the storage's
// rightful owner decides what happens to them (the switch wipe).
// The release floor and the user's pause are checked at every boundary
// too, not only when the pass started: a floor can arrive while the pull
// is in flight, and every write after that moment must wait for the
// update like the rest of this client's writes.
export const pushOwnershipLost = async (ctx: PassCtx): Promise<boolean> => {
  const { supabase, pubkey, generation, passEpoch } = ctx.inputs;
  if (isServerWriteBlocked()) {
    ctx.state.blockedMidPass = true;
    return true;
  }
  if (generation !== syncState.syncGeneration) return true;
  if (!ownsLocalData(pubkey)) return true;
  const { data: liveSession } = await supabase.auth.getSession();
  const liveClaim = liveSession.session?.user?.app_metadata?.pubkey as
    | string
    | undefined;
  // A phrase change landed mid-pass: this pass's key is the earlier
  // epoch's, and buildRow would label its rows with the new one. Read
  // after the await, so nothing moves between this and the write.
  return liveClaim !== pubkey || currentKeyEpoch() !== passEpoch;
};

/** End the push phase: the first stop names the reason, every stop adds the
 *  rows it leaves unsent (SyncResult.halted). */
export const endPush = (ctx: PassCtx, stage: string, left: Iterable<string>): void => {
  const { pubkey } = ctx.inputs;
  for (const id of left) ctx.state.unreachedIds.add(id);
  if (ctx.state.pushEnded) return;
  ctx.state.pushEnded = true;
  ctx.state.haltReason = stage === 'rls-refused' ? 'refused' : ctx.state.blockedMidPass ? 'blocked' : 'aborted';
  if (ctx.state.haltReason === 'blocked') return;
  logAuthEvent('sync:push-aborted-ownership', {
    stage,
    expectedPk: pubkey.slice(0, 8),
  });
};
