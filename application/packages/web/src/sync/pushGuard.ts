import { logAuthEvent } from '../authDiag';
import { signedOutSince } from '../liveSignIn';
import { ownsLocalData } from '../authStorage';
import { currentKeyEpoch } from '../keyRing';
import { isServerWriteBlocked } from '../syncPause';
import { isImportWriting, syncState, type PassCtx } from './state';

// A pause stops new sends, but an accepted write still belongs to this
// vault until its owner, generation or key changes (scenarios-quota-pass).
export function canRecordPush(ctx: PassCtx): boolean {
  const { pubkey, generation, passEpoch, signedInAt, opts } = ctx.inputs;
  return !syncState.deletingAccount && generation === syncState.syncGeneration &&
    ownsLocalData(pubkey) && currentKeyEpoch() === passEpoch &&
    opts?.stillCurrent?.() !== false && !signedOutSince(signedInAt);
}

// A session refresh can outlive a pause or a change of owner. Check on
// both sides of the await (scenarios-pull-guards.test.ts).
export function pushStopped(ctx: PassCtx): boolean {
  if (isImportWriting()) ctx.state.importDeferred = true;
  if (isServerWriteBlocked()) ctx.state.blockedMidPass = true;
  return ctx.state.pushEnded || !!ctx.state.importDeferred || ctx.state.blockedMidPass || !canRecordPush(ctx);
}

export const pushOwnershipLost = async (ctx: PassCtx): Promise<boolean> => {
  if (pushStopped(ctx)) return true;
  const { supabase, pubkey } = ctx.inputs;
  const { data } = await supabase.auth.getSession();
  return pushStopped(ctx) || data.session?.user?.app_metadata?.pubkey !== pubkey;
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
