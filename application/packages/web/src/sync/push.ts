import { encryptNote, bytesToBase64 } from '@notes/shared';
import { db, type LocalNote } from '../db';
import { isMfaRefusal, MfaRequiredError } from '../mfaStep';
import { epochOf, keyEpochColumn, ringKeyCopies } from '../keyRing';
import { isPhraseReplacedRefusal, phraseReplacedStop } from '../phraseReplaced';
import { buildSyncBase, fieldsOfLocal, serverCreatedAt } from '../noteMerge';
import { isUuid } from '../uuid';
import { discardAttempt, trackBody } from './pendingBody';
import { pendingTrashPurges } from '../trashPurge';
import { sealTombstone } from '../tombstoneSeal';
import { waitingList } from '../waitingVersions';
import { recordVersionListNotes, versionListDb } from '../ownStorageVersionListState';
import { SessionExpiredError, isAuthError, isNoteCountQuotaError, isNoteTooLargeError, isQuotaError, isRlsError } from './errors';
import {
  CONFLICT_READ,
  NOTE_MAX_STORED_BYTES,
  NOTE_TOO_LARGE_MSG,
  rowBindOf,
  rowPayloadOf,
  sentStampOf,
  UNRECORDED_GENERATION,
  unchangedSince,
} from './types';
import { clientBindColumn, countHeldAt, heldForCount, isClientBindMissing, isImportWriting, pushSnapshot, missedRows, recordTouched, rememberSent, sentBack, syncState, withBody, type PassCtx } from './state';
import { putFirst, sentRow, unname } from './ownStorage';
import { settlePushTombstone } from './tombstones';
import { resolvePushConflict } from './conflicts';
import { canRecordPush, endPush, pushOwnershipLost, pushStopped } from './pushGuard';
import { healStragglers } from './stragglers';
import { setSyncProgress } from '../syncingStore';
import { collectPurgedFiles, confirmTombstones, sendTrashPurge } from './pushTombstones';
import { nextTask } from '../nextTask';

/** The push phase of a pass: tombstones, first inserts in bulk, then each
 *  dirty note over the generation this device last synced. */
export async function pushPass(ctx: PassCtx): Promise<void> {
  if (isImportWriting()) { ctx.state.importDeferred = true; return; }
  const { supabase, pubkey, encryptionKey, deviceId, onPushError, flushOnly, notesAt, objects, step3 } = ctx.inputs;
  const ownsNow = () => canRecordPush(ctx);
  await healStragglers(ctx);

  // anyOf, not equals(1): sealed unsynced rows carry dirty 2 so that
  // bundles without the seal reader cannot pick them up and push
  // gutted payloads. This bundle reads both and pushes both.
  const snapshot = await pushSnapshot(async () => ({
    dirty: await db.notes.where('dirty').anyOf(1, 2).toArray(),
    trash: ctx.state.pullOk && !flushOnly ? await pendingTrashPurges() : null,
  }));
  if (!snapshot) { ctx.state.importDeferred = true; return; }
  const { dirty, trash } = snapshot;
  const manual = dirty.filter((n) => n.deleted === 1);
  const toDelete = [...manual, ...(trash?.notes ?? [])];
  // Step 3: notes in a storage this device cannot reach, or of a record it
  // could not read (or a stale 'server' cache whose re-check moved off server),
  // are saved nowhere this pass, never on our server instead (T4): they wait,
  // dirty, and the footer says why.
  const toUpsert =
    notesAt.where === 'unreachable' || (ctx.state.serverMismatch.current !== null && ctx.state.serverMismatch.current.where !== 'server')
      ? []
      : dirty.filter((n) => n.deleted !== 1);

  // 2a. Batch tombstone: set deleted_at on the server; `.is('deleted_at', null)`
  // makes it idempotent. Chunks of 50 keep the `.in()` URL short; a failed chunk
  // stays in Dexie for retry and does not block the rest. Each tombstone
  // carries its seal (tombstoneSeal.ts); on PGRST202 (no migration 0130) the
  // rest of the pass sends the plain update.
  let sealedDeletes = true;
  const sendTombstones = async (chunk: string[]) => {
    if (sealedDeletes) {
      const { data, error, status } = await supabase.rpc('tombstone_notes', {
        p_ids: chunk,
        p_seals: chunk.map((id) => sealTombstone(pubkey, id, encryptionKey)),
      });
      if (error?.code !== 'PGRST202') {
        return { data: Array.isArray(data) ? data.map((id) => ({ id: String(id) })) : null, error, status };
      }
      if (await pushOwnershipLost(ctx)) {
        endPush(ctx, 'tombstones', chunk);
        return null;
      }
      sealedDeletes = false;
    }
    const { data, error, status } = await supabase
      .from('notes')
      .update({ deleted_at: new Date().toISOString() })
      .in('id', chunk)
      .is('deleted_at', null)
      .select('id');
    return { data: data as { id: string }[] | null, error, status };
  };

  if (toDelete.length > 0) {
    const purged: LocalNote[] = [];
    const deleteIds = toDelete.map((n) => n.id);
    const byId = new Map(toDelete.map((n) => [n.id, n]));
    const TOMBSTONE_CHUNK = 50;
    for (let i = 0; i < deleteIds.length;) {
      if (ctx.state.pushEnded || (await pushOwnershipLost(ctx))) {
        endPush(ctx, 'tombstones', deleteIds.slice(i));
        break;
      }
      const automatic = i < manual.length ? undefined : toDelete[i]!;
      const chunk = deleteIds.slice(i, automatic ? i + 1 : Math.min(i + TOMBSTONE_CHUNK, manual.length));
      i += chunk.length;
      // `.select('id')` is load-bearing: without it PostgREST answers 204 with
      // no body or row count, so an UPDATE that matched nothing looks like one
      // that tombstoned every row. The local tombstones would be bulkDeleted,
      // losing the only record the delete is pending: the note stays alive on
      // the server, counts against the quota, and returns on a device that
      // pulls from epoch.
      const result = automatic ? await sendTrashPurge(ctx, automatic, trash!.days) : await sendTombstones(chunk);
      if (!result) continue;
      if (!ownsNow()) break;
      const { data: tombstoned, error, status: tombstoneStatus } = result;
      if (!error) {
        const confirmed = new Set((tombstoned ?? []).map((r) => r.id as string));
        // Untouched rows are not all failures: one another device already
        // tombstoned is skipped by the `.is` guard, and one that never reached
        // the server has nothing to tombstone. Both are done. A row still alive
        // but out of reach must not be dropped: an RLS rejection under a session
        // with a broken pubkey link looks like a successful no-op from here.
        const unaccounted = chunk.filter((id) => !confirmed.has(id));
        // The confirmed ids the server held no live row for: tombstoned by
        // another device, or never pushed. A never-pushed one leaves no record
        // of its delete but this list (unsyncedDeletes.ts, issue 769).
        const noRow: string[] = [];
        if (unaccounted.length > 0) {
          const { data: survivors, error: checkErr, status: checkStatus } = await supabase
            .from('notes')
            .select('id')
            .in('id', unaccounted)
            .is('deleted_at', null);
          if (checkErr) {
            // Cannot prove they are gone, so keep them dirty and retry
            // on the next pass rather than guess.
            ctx.inputs.reportFault({ step: 'push', status: checkStatus, code: checkErr.code || undefined });
            if (isMfaRefusal(checkErr)) throw new MfaRequiredError();
            if (isAuthError(checkErr)) throw new SessionExpiredError();
            console.error('[sync] tombstone confirmation failed', checkErr);
            if (onPushError) {
              for (const id of unaccounted) {
                onPushError(id, checkErr.message ?? 'tombstone confirmation failed');
              }
            }
          } else {
            const stillAlive = new Set((survivors ?? []).map((r) => r.id as string));
            for (const id of unaccounted) {
              if (!stillAlive.has(id)) {
                confirmed.add(id);
                noRow.push(id);
              }
            }
            if (stillAlive.size > 0) ctx.inputs.reportFault({ step: 'push', code: 'delete-refused' });
            if (stillAlive.size > 0 && onPushError) {
              for (const id of stillAlive) {
                onPushError(id, 'delete not accepted by the server');
              }
            }
          }
        }
        if (confirmed.size > 0 && ownsNow()) {
          await confirmTombstones(ctx, [...confirmed].map((id) => byId.get(id)!), noRow);
          if (automatic) purged.push(automatic);
        }
      } else {
        ctx.inputs.reportFault({ step: 'push', status: tombstoneStatus, code: error.code || undefined });
        if (isMfaRefusal(error)) throw new MfaRequiredError();
        if (isPhraseReplacedRefusal(error)) throw phraseReplacedStop('write');
        if (isAuthError(error)) throw new SessionExpiredError();
        console.error('[sync] batch tombstone failed', error);
        if (onPushError) {
          for (const id of chunk) {
            onPushError(id, error.message ?? 'tombstone failed');
          }
        }
        // continue - don't break; remaining chunks may succeed
      }
    }
    // The orphan reconcile covers an interrupted or failed enqueue.
    if (purged.length) await collectPurgedFiles(ctx, purged).catch(() => {});
  }

  const buildRow = (note: LocalNote) => {
    const { ciphertext, nonce } = encryptNote(rowPayloadOf(note), encryptionKey, rowBindOf(note));
    return {
      id: note.id,
      user_pubkey: pubkey,
      ciphertext: bytesToBase64(ciphertext),
      nonce: bytesToBase64(nonce),
      created_at: serverCreatedAt(note),
      updated_at: sentStampOf(note),
      ...keyEpochColumn(ctx.inputs.passEpoch),
      ...clientBindColumn(),
    };
  };

  // Even a row edited in flight needs the accepted nonce and base for its next merge.
  const recordPushed = async (pushed: Array<{ note: LocalNote; nonce: string }>) => {
    // The count describes server acceptances even if local ownership changed.
    ctx.state.pushedCount += pushed.length;
    if (!ownsNow()) return false;
    const synced = pushed.map(({ note, nonce }) => ({
      note,
      patch: { syncedNonce: nonce, syncBase: buildSyncBase(fieldsOfLocal(note), nonce, sentStampOf(note), note.createdAt) },
    }));
    for (const { note } of pushed) {
      if (sentBack.delete(note.id)) ctx.inputs.reportFault({ step: 'push', code: 'rollback', ref: note.id });
    }
    await db.transaction('rw', db.notes, async () => {
      const currents = await db.notes.bulkGet(synced.map((s) => s.note.id));
      if (!ownsNow()) return;
      const updates: LocalNote[] = [];
      for (let i = 0; i < synced.length; i++) {
        const current = currents[i];
        if (!current) continue;
        const { note, patch } = synced[i]!;
        if (unchangedSince(current, note)) {
          updates.push({ ...current, ...patch, dirty: 0 });
        } else {
          const syncBase = current.body !== note.body ? withBody(patch.syncBase, note) : patch.syncBase;
          updates.push({ ...current, ...patch, syncBase });
        }
      }
      if (updates.length > 0) await db.notes.bulkPut(updates);
    });
    if (!ownsNow()) return false;
    recordTouched(ctx, pushed.map((p) => p.note.id));
    return true;
  };

  // Edits can free quota, so probe and stop only never-synced rows at the limit.
  let pending = toUpsert;
  if (toUpsert.length > 1 && !ctx.state.pushEnded) {
    const existingCandidates: LocalNote[] = [];
    const newCandidates: LocalNote[] = [];
    for (let i = 0; i < toUpsert.length; i++) {
      const n = toUpsert[i]!;
      if (n.syncedNonce != null) existingCandidates.push(n);
      else newCandidates.push(n);
    }

    if (newCandidates.length > 0) {
      const PROBE_RPC_WINDOW = 2000;
      const PROBE_GET_CHUNK = 200;
      // Small queues use 50-row chunks; large bulk imports (>250 rows) step up to
      // 250 rows (capped at 512 KB) to cut HTTP round trips 5x on 200k vaults.
      const INSERT_MAX_ROWS = step3 ? 50 : newCandidates.length > 250 ? 250 : 50;
      const INSERT_MAX_BYTES = 512 * 1024;
      const failProbe = (err: { code?: string; message?: string }, status: number | undefined, label: string) => {
        ctx.inputs.reportFault({ step: 'push', status, code: err.code || undefined });
        if (isMfaRefusal(err)) throw new MfaRequiredError();
        if (isAuthError(err)) throw new SessionExpiredError();
        console.warn(`[sync] ${label} failed, falling back to per-note push`, err);
      };
      const probeIds = async (ids: string[]): Promise<{ knownIds: Set<string>; ok: boolean }> => {
        const knownIds = new Set<string>();
        if (!syncState.probeRpcMissing) {
          const { data, error, status } = await supabase.rpc('probe_my_note_ids', { p_ids: ids });
          if (!error) {
            if (Array.isArray(data)) {
              for (let k = 0; k < data.length; k++) {
                const v = data[k];
                const id = typeof v === 'string' ? v : (v as { id?: string } | null)?.id;
                if (typeof id === 'string') knownIds.add(id);
              }
            }
            return { knownIds, ok: true };
          }
          if (error.code === 'PGRST202') syncState.probeRpcMissing = true;
          else {
            failProbe(error, status, 'existence probe RPC');
            return { knownIds, ok: false };
          }
        }
        for (let j = 0; j < ids.length; j += PROBE_GET_CHUNK) {
          const { data, error, status } = await supabase.from('notes').select('id').in('id', ids.slice(j, j + PROBE_GET_CHUNK));
          if (error) {
            failProbe(error, status, 'existence probe');
            return { knownIds, ok: false };
          }
          for (const row of data ?? []) knownIds.add(row.id as string);
        }
        return { knownIds, ok: true };
      };

      const retry: LocalNote[] = [];
      const fallbackPending: LocalNote[] = [];
      const showProgress = newCandidates.length > 100;
      let bulkDone = 0;
      let cursor = 0;
      let quotaStopped = false;
      let probeFailed = false;

      while (cursor < newCandidates.length && !quotaStopped && !probeFailed && !ctx.state.pushEnded) {
        if (await pushOwnershipLost(ctx)) {
          endPush(ctx, 'bulk-insert', newCandidates.slice(cursor).map((n) => n.id));
          break;
        }
        // A small probe after refusal still notices newly freed space.
        const windowSize = syncState.lastPushQuotaRefused
          ? Math.min(50, newCandidates.length - cursor)
          : syncState.probeRpcMissing
            ? PROBE_GET_CHUNK
            : PROBE_RPC_WINDOW;
        const windowNotes = newCandidates.slice(cursor, cursor + windowSize);
        cursor += windowNotes.length;

        const { knownIds, ok } = await probeIds(windowNotes.map((n) => n.id));
        if (!ok) {
          probeFailed = true;
          fallbackPending.push(...windowNotes, ...newCandidates.slice(cursor));
          break;
        }

        const fresh: LocalNote[] = [];
        for (let k = 0; k < windowNotes.length; k++) {
          const n = windowNotes[k]!;
          if (knownIds.has(n.id)) existingCandidates.push(n);
          else fresh.push(n);
        }

        // Byte-budgeted bulk inserts: up to INSERT_MAX_ROWS or INSERT_MAX_BYTES per POST.
        let fIdx = 0;
        while (fIdx < fresh.length && !quotaStopped) {
          if (ctx.state.pushEnded || (await pushOwnershipLost(ctx))) {
            endPush(ctx, 'bulk-insert', [...fresh.slice(fIdx), ...newCandidates.slice(cursor)].map((n) => n.id));
            break;
          }
          const rows: ReturnType<typeof buildRow>[] = [];
          const sendable: LocalNote[] = [];
          let batchBytes = 0;
          while (fIdx < fresh.length && rows.length < INSERT_MAX_ROWS) {
            const note = fresh[fIdx]!;
            const built = buildRow(note);
            if (built.ciphertext.length > NOTE_MAX_STORED_BYTES) {
              if (onPushError) onPushError(note.id, NOTE_TOO_LARGE_MSG);
              fIdx++;
              continue;
            }
            const estRowBytes = built.ciphertext.length + 256;
            if (rows.length > 0 && batchBytes + estRowBytes > INSERT_MAX_BYTES) break;
            rows.push(built);
            sendable.push(note);
            batchBytes += estRowBytes;
            fIdx++;
          }
          if (rows.length === 0) continue;

          // Step 3: each version in the storage first; a note it did not take
          // waits for the next pass while the rest go on, and a note our server
          // refused on the note count waits a while (countHeldAt).
          if (step3) {
            for (let k = rows.length - 1; k >= 0; k--) {
              if (!heldForCount(rows[k]!.id)) continue;
              rows.splice(k, 1);
              sendable.splice(k, 1);
            }
            const took: boolean[] = [];
            for (let k = 0; k < rows.length; k += 8) {
              if (await pushOwnershipLost(ctx)) break;
              took.push(...(await Promise.all(rows.slice(k, k + 8).map((r) => putFirst(ctx, r.id, r.nonce, r.ciphertext)))));
            }
            if (took.length !== rows.length || await pushOwnershipLost(ctx)) {
              rows.forEach((r, k) => { if (took[k]) unname(ctx, r.id, r.nonce); });
              endPush(ctx, 'bulk-insert', [...sendable, ...fresh.slice(fIdx), ...newCandidates.slice(cursor)].map((n) => n.id));
              break;
            }
            for (let k = rows.length - 1; k >= 0; k--) {
              if (took[k]) continue;
              rows.splice(k, 1);
              sendable.splice(k, 1);
            }
            if (rows.length === 0) continue;
          }

          sendable.forEach((note, k) => rememberSent(note.id, rows[k]!.nonce));
          const bulkReq = supabase.from('notes').insert(step3 ? rows.map((r) => sentRow(ctx, r)) : rows);
          const { data: insertedRows, error, status: insertStatus } = step3
            ? await bulkReq.select('id, changed_at')
            : await bulkReq;
          if (error) {
            if (step3?.refusedForSure(error)) for (const r of rows) unname(ctx, r.id, r.nonce);
            if (isClientBindMissing(error)) {
              retry.push(...sendable);
              continue;
            }
            ctx.inputs.reportFault({ step: 'push', status: insertStatus, code: error.code || undefined });
            if (isMfaRefusal(error)) throw new MfaRequiredError();
            if (isPhraseReplacedRefusal(error)) throw phraseReplacedStop('write');
            if (isAuthError(error)) throw new SessionExpiredError();
            if (isQuotaError(error)) {
              ctx.state.quotaRefused = true;
              syncState.lastPushQuotaRefused = true;
              if (ctx.state.quotaRefusedReason !== 'storage') {
                ctx.state.quotaRefusedReason = isNoteCountQuotaError(error) ? 'noteCount' : 'storage';
              }
              if (step3) for (const r of rows) countHeldAt.set(r.id, Date.now());
              // Smaller writes can still fit when only the tail exceeds quota.
              if (sendable.length > 50) {
                const subBatch = sendable;
                for (let s = 0; s < subBatch.length; s += 50) {
                  const remaining = () => [...subBatch.slice(s), ...fresh.slice(fIdx), ...newCandidates.slice(cursor)].map((n) => n.id);
                  if (await pushOwnershipLost(ctx)) {
                    endPush(ctx, 'bulk-insert', remaining());
                    break;
                  }
                  const subNotes = subBatch.slice(s, s + 50);
                  const subRows = subNotes.map((n) => buildRow(n));
                  subNotes.forEach((note, k) => rememberSent(note.id, subRows[k]!.nonce));
                  const { error: subErr, status } = await supabase.from('notes').insert(subRows);
                  if (subErr) {
                    ctx.inputs.reportFault({ step: 'push', status, code: subErr.code || undefined });
                    if (isClientBindMissing(subErr)) break;
                    if (isMfaRefusal(subErr)) throw new MfaRequiredError();
                    if (isPhraseReplacedRefusal(subErr)) throw phraseReplacedStop('write');
                    if (isAuthError(subErr)) throw new SessionExpiredError();
                    if (isRlsError(subErr)) {
                      endPush(ctx, 'rls-refused', remaining());
                      break;
                    }
                    if (isQuotaError(subErr)) {
                      if (ctx.state.quotaRefusedReason !== 'storage') {
                        ctx.state.quotaRefusedReason = isNoteCountQuotaError(subErr) ? 'noteCount' : 'storage';
                      }
                      break;
                    }
                    retry.push(...subNotes);
                  } else {
                    if (!await recordPushed(subNotes.map((note, k) => ({ note, nonce: subRows[k]!.nonce })))) {
                      endPush(ctx, 'bulk-insert', remaining().slice(subNotes.length));
                      break;
                    }
                    bulkDone += subNotes.length;
                    if (showProgress && ownsNow()) setSyncProgress({ phase: 'push', done: bulkDone, total: newCandidates.length });
                  }
                }
              }
              quotaStopped = true;
              break;
            }
            if (isRlsError(error)) {
              endPush(ctx, 'rls-refused', [...sendable, ...fresh.slice(fIdx), ...newCandidates.slice(cursor)].map((n) => n.id));
              break;
            }
            console.warn('[sync] batch insert failed, retrying these per note', error);
            retry.push(...sendable);
            continue;
          }
          if (!await recordPushed(sendable.map((note, k) => ({ note, nonce: rows[k]!.nonce })))) {
            endPush(ctx, 'bulk-insert', [...fresh.slice(fIdx), ...newCandidates.slice(cursor)].map((n) => n.id));
            break;
          }
          syncState.lastPushQuotaRefused = false;
          bulkDone += sendable.length;
          if (showProgress && ownsNow()) {
            setSyncProgress({ phase: 'push', done: bulkDone, total: newCandidates.length });
            await nextTask();
          }
          if (step3) {
            const stampById = new Map<string, string>();
            if (Array.isArray(insertedRows)) {
              for (const ir of insertedRows as Array<{ id?: string; changed_at?: string }>) {
                if (typeof ir.id === 'string' && typeof ir.changed_at === 'string' && ir.changed_at.length > 0) {
                  stampById.set(ir.id, ir.changed_at);
                }
              }
            }
            const vlUpdates = rows
              .map((r) => {
                const changedAt = stampById.get(r.id);
                return changedAt ? { id: r.id, nonce: r.nonce, keyEpoch: epochOf(r.key_epoch), changedAt } : null;
              })
              .filter((u): u is { id: string; nonce: string; keyEpoch: number; changedAt: string } => u !== null);
            if (vlUpdates.length > 0) await recordVersionListNotes(vlUpdates, { stillCurrent: ownsNow }).catch(() => {});
          }
        }
      }
      if (showProgress) setSyncProgress(null);
      pending = probeFailed
        ? existingCandidates.concat(fallbackPending)
        : existingCandidates.concat(ctx.state.quotaRefused ? [] : retry);
    }
  }

  const pushOne = async (note: LocalNote) => {
    const stop = async () => {
      if (!(await pushOwnershipLost(ctx))) return false;
      endPush(ctx, 'per-note', [note.id]);
      return true;
    };
    if (await stop()) return;
    if (ctx.state.serverMismatch.current && ctx.state.serverMismatch.current.where !== 'server') return;
    const row = buildRow(note);

    if (row.ciphertext.length > NOTE_MAX_STORED_BYTES) {
      if (onPushError) onPushError(note.id, NOTE_TOO_LARGE_MSG);
      return;
    }
    const epochColumn = keyEpochColumn(ctx.inputs.passEpoch);
    const handleWriteError = async (err: { code?: string; message?: string }, status: number, op: 'update' | 'insert') => {
      const insert = op === 'insert';
      if (step3?.refusedForSure(err)) unname(ctx, note.id, row.nonce);
      // A server without the flag's column: the note stays dirty, and the
      // next pass sends it without the flag.
      if (isClientBindMissing(err)) return;
      // The too-large refusal is the "Not backed up" list's to report.
      if (!isNoteTooLargeError(err)) ctx.inputs.reportFault({ step: 'push', status, code: err.code || undefined, ref: note.id });
      if (isMfaRefusal(err)) throw new MfaRequiredError();
      if (isPhraseReplacedRefusal(err)) throw phraseReplacedStop('write');
      if (isAuthError(err)) throw new SessionExpiredError();
      if (isQuotaError(err)) {
        ctx.state.quotaRefused = true;
        if (ctx.state.quotaRefusedReason !== 'storage') {
          ctx.state.quotaRefusedReason = isNoteCountQuotaError(err) ? 'noteCount' : 'storage';
        }
        if (insert && step3) countHeldAt.set(note.id, Date.now());
        return;
      }
      // One oversized note breaching the per-note 1 MB CHECK is not an
      // account-storage problem - surface the per-note retry banner, not
      // the global "Storage full" banner.
      if (isNoteTooLargeError(err)) {
        if (onPushError) onPushError(note.id, NOTE_TOO_LARGE_MSG);
        return;
      }
      // A proxy can return the UUID error for a valid id. Deleting that
      // note would lose a local edit the server never stored.
      if (err.message?.includes('invalid input syntax for type uuid') && !isUuid(note.id)) {
        console.warn('[sync] deleting note with invalid UUID:', note.id);
        if (ownsNow()) await db.notes.delete(note.id);
        return;
      }
      if (insert && isRlsError(err)) {
        endPush(ctx, 'rls-refused', [note.id]);
        return;
      }
      console.error(insert ? '[sync] insert failed for' : '[sync] push failed for', note.id, err);
      onPushError?.(note.id, err.message ?? (insert ? 'insert failed' : 'unknown error'));
    };
    const serverRow = () => supabase
      .from('notes')
      .select(step3 ? (`${CONFLICT_READ}, in_storage` as typeof CONFLICT_READ) : CONFLICT_READ)
      .eq('id', note.id)
      .eq('user_pubkey', pubkey)
      .maybeSingle();
    // Step 3: a note whose last write here missed reads the row first, and
    // puts a version only when the write can land (missedRows).
    let read: Awaited<ReturnType<typeof serverRow>> | null = null;
    let uploaded = false;
    if (step3 && missedRows.has(note.id)) {
      read = await serverRow();
      if (await stop()) return;
      if (!read.error && read.data && !read.data.deleted_at && read.data.nonce === note.syncedNonce) {
        missedRows.delete(note.id);
        read = null;
      }
    }
    if (!read) {
    if (step3) {
      if (!(await putFirst(ctx, note.id, row.nonce, row.ciphertext))) return;
      if (await stop()) { unname(ctx, note.id, row.nonce); return; }
      uploaded = true;
    }

    // The update lands only while the server row still carries the nonce this
    // device recorded as synced. A stamp cannot say that: a copy that missed
    // another device's edit takes a fresh stamp when anyone stars or files it,
    // and a stamp guard would let its old body replace the newer one. No
    // recorded generation guards on UNRECORDED_GENERATION, so the update always
    // misses and the conflict read decides.
    if (!(await trackBody(ctx, note, row.nonce, note.body))) return;
    rememberSent(note.id, row.nonce);
    const { data: updated, error: updateErr, status: updateStatus } = await supabase
      .from('notes')
      .update({
        // In the storage the flag and no ciphertext: 0187 makes a write that sends one a row of today.
        ...(step3 ? { in_storage: true } : { ciphertext: row.ciphertext }),
        nonce: row.nonce,
        created_at: row.created_at,
        updated_at: row.updated_at,
        ...epochColumn,
        ...clientBindColumn(),
      })
      .eq('id', note.id)
      .eq('user_pubkey', pubkey)
      .eq('nonce', note.syncedNonce ?? UNRECORDED_GENERATION)
      .select(step3 ? 'id, changed_at' : 'id');
    if (updateErr ? updateErr.code : updated?.length === 0) await discardAttempt(ctx, note, row.nonce);

    if (updateErr) return handleWriteError(updateErr, updateStatus, 'update');

    if (updated && updated.length > 0) {
      // Step 3: the version this write replaced is no row's now.
      unname(ctx, note.id, note.syncedNonce);
      missedRows.delete(note.id);
      if (!await recordPushed([{ note, nonce: row.nonce }])) return;
      if (step3) {
        const changedAt = (updated[0] as { changed_at?: unknown }).changed_at;
        if (typeof changedAt === 'string' && changedAt.length > 0) {
          await recordVersionListNotes([{ id: note.id, nonce: row.nonce, keyEpoch: epochOf(epochColumn.key_epoch), changedAt }], { stillCurrent: ownsNow }).catch(() => {});
        }
      }
      return;
    }

    // 0 rows updated - either the server moved past this device's
    // generation, or the note does not exist there yet (first push).
    // Step 3: the version this pass put is no row's unless the insert below
    // lands it. In the storage the read says where the server's version is.
    if (step3) {
      unname(ctx, note.id, row.nonce);
      missedRows.add(note.id);
    }
    read = await serverRow();
    if (await stop()) return;
    }
    const { data: existing, error: fetchErr, status: fetchStatus } = read;

    if (fetchErr) {
      ctx.inputs.reportFault({ step: 'push', status: fetchStatus, code: fetchErr.code || undefined, ref: note.id });
      if (isMfaRefusal(fetchErr)) throw new MfaRequiredError();
      if (isAuthError(fetchErr)) throw new SessionExpiredError();
      console.error('[sync] conflict check failed for', note.id, fetchErr);
      if (onPushError) onPushError(note.id, fetchErr.message ?? 'conflict check failed');
      return;
    }

    // A tombstone that landed after this pass pulled: it wins over the row
    // exactly as it does in the pull, the edit kept as a new note, and its
    // row holds no content to merge against.
    if (existing?.deleted_at) {
      const applied = await settlePushTombstone(pubkey, note.id, existing, encryptionKey, ownsNow);
      if (applied && step3 && existing.changed_at) {
        await recordVersionListNotes([{ id: note.id, changedAt: existing.changed_at, deleted: true }], { stillCurrent: ownsNow }).catch(() => {});
      }
      return;
    }

    if (!existing) {
      // No row on server - first-time insert, which names the version put.
      // Step 3: one our server refused on the note count waits a while; one
      // read first (a missed write before) puts its version now.
      if (step3) {
        if (heldForCount(note.id)) return;
        if (!uploaded) {
          if (!(await putFirst(ctx, note.id, row.nonce, row.ciphertext))) return;
          if (await stop()) { unname(ctx, note.id, row.nonce); return; }
          rememberSent(note.id, row.nonce);
        }
        ctx.state.unnamed.delete(step3.versionName(pubkey, note.id, row.nonce) ?? '');
      }
      const insReq = supabase.from('notes').insert(step3 ? sentRow(ctx, row) : row);
      const { data: insRows, error: insertErr, status: insertStatus } = step3
        ? await insReq.select('id, changed_at')
        : await insReq;
      if (insertErr) {
        return handleWriteError(insertErr, insertStatus, 'insert');
      } else {
        missedRows.delete(note.id);
        countHeldAt.delete(note.id);
        if (!await recordPushed([{ note, nonce: row.nonce }])) return;
        if (step3) {
          const changedAt = Array.isArray(insRows) ? (insRows[0] as { changed_at?: unknown })?.changed_at : undefined;
          if (typeof changedAt === 'string' && changedAt.length > 0) {
            await recordVersionListNotes([{ id: note.id, nonce: row.nonce, keyEpoch: epochOf(epochColumn.key_epoch), changedAt }], { stillCurrent: ownsNow }).catch(() => {});
          }
        }
      }
      return;
    }

    await resolvePushConflict(ctx, note, existing);
  };

  // Bounded because the writes contend on the same quota row.
  const PUSH_CONCURRENCY = 8;

  // Stop taking work on the first error but record every acceptance already in flight.
  let pushAbort: unknown = null;
  let pushCursor = 0;
  const pushWorker = async () => {
    while (pushAbort === null && !ctx.state.pushEnded) {
      const index = pushCursor++;
      if (index >= pending.length) return;
      const note = pending[index];
      if (!note) return;
      try {
        await pushOne(note);
      } catch (err) {
        if (pushAbort === null) pushAbort = err;
        return;
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(PUSH_CONCURRENCY, pending.length) },
      pushWorker,
    ),
  );
  // Step 3: what this pass left for removal, in one write (8.6), and for
  // the footer how many notes wait on the storage: not saved there this
  // pass (all of them when it cannot be reached), or not fetched yet.
  const mayPublish = step3 && !(await pushOwnershipLost(ctx));
  const stillCurrent = () => !!mayPublish && !pushStopped(ctx);
  if (step3 && ctx.state.unnamed.size && stillCurrent()) await step3.queueNames(supabase, pubkey, [...ctx.state.unnamed], 'push', objects ?? undefined, stillCurrent);
  if (step3 && objects && !ctx.state.storageDown && stillCurrent()) {
    await (await import('../ownStorageVersionList')).publishVersionListIfDue({
      supabase,
      pubkey,
      deviceId,
      encryptionKey,
      objects,
      force: Boolean(flushOnly),
      database: versionListDb,
      epoch: ctx.inputs.passEpoch,
      ringCopies: ringKeyCopies,
      deletingAccount: () => syncState.deletingAccount,
      stillCurrent,
    }).catch(() => {});
  }
  if (ownsNow()) {
    const storage = await import('../ownStorageUse');
    const waiting = await waitingList();
    if (ownsNow()) {
      const unsaved = notesAt.where === 'unreachable' ? dirty.filter((n) => n.deleted !== 1).length : ctx.state.notSaved;
      if (notesAt.where === 'server' && ctx.state.serverWaitingAdded && ctx.state.serverMismatch.current?.where === 'server' &&
          waiting.some((r) => !ctx.state.waitingAtStart.has(r.id))) storage.retryLeftNotesBack(pubkey);
      storage.setNotesWaiting(pubkey, waiting.length + (notesAt.where === 'server' ? 0 : unsaved));
    }
  }
  if (pushAbort !== null) throw pushAbort;
  // A stop also leaves every note no worker claimed: the whole per-note
  // queue when an earlier stage stopped, since no worker starts after it.
  if (ctx.state.pushEnded) {
    for (const note of pending.slice(pushCursor)) ctx.state.unreachedIds.add(note.id);
  }
}
