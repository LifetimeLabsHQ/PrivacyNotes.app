import { encryptNote, bytesToBase64, bindStamp } from '@notes/shared';
import { db } from '../db';
import { MfaRequiredError, isMfaRefusal } from '../mfaStep';
import { keyEpochColumn } from '../keyRing';
import { isPhraseReplacedRefusal, phraseReplacedStop } from '../phraseReplaced';
import { buildSyncBase, fieldsOfLocal, laterStamp, serverStamp } from '../noteMerge';
import { nextStamp } from '../notesRepo';
import { addWaiting, dropWaiting, waitingCount, waitingList } from '../waitingVersions';
import { clearLastNotesSyncMode, clearVersionListState, versionListDb } from '../ownStorageVersionListState';
import { SessionExpiredError, isAuthError } from './errors';
import { clientBindColumn, isClientBindMissing, rememberSent, type PassCtx } from './state';
import { archiveUnknownOf, NOTE_MAX_STORED_BYTES, unchangedSince } from './types';
import { canRecordPush, pushOwnershipLost } from './pushGuard';

/** Step 3 (m4): the straggler heal at the start of the push, and the end of
 *  the left-storage scan once every straggler it met is accounted for. */
export async function healStragglers(ctx: PassCtx): Promise<void> {
  const { supabase, pubkey, encryptionKey } = ctx.inputs;
  const ownsNow = () => canRecordPush(ctx);
  // Step 3 (m4): in confirmed 'server' mode (left or post-record-removal),
  // self-heal missing-ciphertext straggler rows whose exact clean version this
  // device holds locally under a fresh 24-byte nonce.
  if ((ctx.state.serverMismatch.current?.where === 'server') && ctx.state.stragglerHeals.size > 0) {
    for (const h of ctx.state.stragglerHeals.values()) {
      if (await pushOwnershipLost(ctx)) break;
      const local = await db.notes.get(h.id);
      if (!local || local.dirty !== 0 || local.deleted !== 0 || local.syncedNonce !== h.nonce) continue;
      if (await pushOwnershipLost(ctx)) return;
      const nextUpdatedAt = bindStamp(serverStamp(nextStamp(laterStamp(local.updatedAt, h.updatedAt))));
      const editedAt = local.editedAt ?? local.updatedAt;
      const payload = { ...fieldsOfLocal(local), ...(archiveUnknownOf(local) ? { archived: undefined } : {}), editedAt };
      const { ciphertext: healCt, nonce: healNonceBytes } = encryptNote(payload, encryptionKey, { id: local.id, kind: 'note', at: nextUpdatedAt });
      const newNonce = bytesToBase64(healNonceBytes);
      const healB64 = bytesToBase64(healCt);
      if (healB64.length > NOTE_MAX_STORED_BYTES) {
        await addWaiting([{ id: h.id, nonce: h.nonce }], ownsNow);
        ctx.state.serverWaitingAdded = true;
        ctx.state.pullOk = false;
        continue;
      }
      rememberSent(local.id, newNonce, local);
      const sendHeal = () => supabase
        .from('notes')
        .update({
          ciphertext: healB64,
          nonce: newNonce,
          updated_at: nextUpdatedAt,
          in_storage: false,
          ...keyEpochColumn(ctx.inputs.passEpoch),
          ...clientBindColumn(),
        })
        .eq('id', local.id)
        .eq('user_pubkey', pubkey)
        .eq('nonce', h.nonce)
        .eq('in_storage', true)
        .is('deleted_at', null)
        .select('id');
      let { data: healed, error: healErr } = await sendHeal();
      if (isClientBindMissing(healErr)) {
        if (await pushOwnershipLost(ctx)) return;
        ({ data: healed, error: healErr } = await sendHeal());
      }
      if (isMfaRefusal(healErr)) throw new MfaRequiredError();
      if (isPhraseReplacedRefusal(healErr)) throw phraseReplacedStop('write');
      if (isAuthError(healErr)) throw new SessionExpiredError();
      if (!ownsNow()) return;
      if (!healErr && healed && healed.length > 0) {
        const base = buildSyncBase(fieldsOfLocal(local), newNonce, nextUpdatedAt, local.createdAt);
        await db.transaction('rw', db.notes, async () => {
          const cur = await db.notes.get(local.id);
          if (ownsNow() && cur && unchangedSince(cur, local)) {
            await db.notes.update(local.id, {
              editedAt,
              updatedAt: nextUpdatedAt,
              syncedNonce: newNonce,
              syncBase: base,
            });
          }
        });
        await dropWaiting([local.id], ownsNow);
        if (!ownsNow()) return;
        ctx.state.healedStragglerIds.add(local.id);
        ctx.state.pushedCount += 1;
      } else {
        await addWaiting([{ id: h.id, nonce: h.nonce }], ownsNow);
        ctx.state.healMissedIds.add(h.id);
        ctx.state.serverWaitingAdded = true;
        ctx.state.pullOk = false;
      }
    }
    if (ctx.state.pullSweepClean && ctx.state.healedStragglerIds.size > 0 && (await waitingCount()) === 0) {
      ctx.state.pullOk = true;
    }
  }
  if (ctx.state.leftStorageScanDone && !ctx.state.leftStorageScanFailed && ctx.state.serverMismatch.current?.where === 'server' && ownsNow()) {
    // Every straggler the scan met is healed here, or waits (refetched by id at every pass) because this
    // device holds no clean copy of it: that one is another device's to send again, and must not keep the
    // scan running for good. A heal this device tried and missed keeps it running.
    const waitingNow = new Set((await waitingList()).map((r) => r.id));
    let allAccounted = true;
    for (const id of ctx.state.scannedNullStoredIds) {
      if (ctx.state.healMissedIds.has(id) || (!ctx.state.healedStragglerIds.has(id) && !waitingNow.has(id))) {
        allAccounted = false;
        break;
      }
    }
    if (allAccounted && ownsNow()) {
      await clearLastNotesSyncMode().catch(() => {});
      if (ownsNow()) await clearVersionListState(versionListDb).catch(() => {});
    }
  }
}
