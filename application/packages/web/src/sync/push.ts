import {
  encryptNote,
  bytesToBase64,
} from '@notes/shared';
import { recordSyncFault } from '../syncFaults';
import { ownsLocalData } from '../authStorage';
import { db, type LocalNote } from '../db';
import { isMfaRefusal, MfaRequiredError } from '../mfaStep';
import { currentKeyEpoch, epochOf, keyEpochColumn, ringKeyCopies } from '../keyRing';
import { isPhraseReplacedRefusal, phraseReplacedStop } from '../phraseReplaced';
import { buildSyncBase, fieldsOfLocal, serverStamp } from '../noteMerge';
import { healthDeleteTokensOf, rememberDeletedHealthSyncIds } from '../notesRepo';
import { rememberUnsyncedDeletes } from '../unsyncedDeletes';
import { isUuid } from '../uuid';
import { sealTombstone } from '../tombstoneSeal';
// Static on purpose: a list in this device's own database, every use behind
// the literal `import.meta.env.DEV`, so a release build keeps none of it.
import { waitingCount, waitingList } from '../waitingVersions';
import { nextIsoAfter, recordVersionListNotes, versionListDb, type VersionListNoteEntry } from '../ownStorageVersionListState';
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
import { clientBindColumn, countHeldAt, heldForCount, isClientBindMissing, missedRows, rememberSent, sentBack, syncState, withBody, type PassCtx } from './state';
import { putFirst, sentRow, unname } from './ownStorage';
import { applyTombstones } from './tombstones';
import { resolvePushConflict } from './conflicts';
import { endPush, pushOwnershipLost } from './pushGuard';
import { healStragglers } from './stragglers';

/** The push phase of a pass: tombstones, first inserts in bulk, then each
 *  dirty note over the generation this device last synced. */
export async function pushPass(ctx: PassCtx): Promise<void> {
  const { supabase, pubkey, encryptionKey, deviceId, onPushError, flushOnly, generation, notesAt, objects, step3 } = ctx.inputs;
  await healStragglers(ctx);

  // anyOf, not equals(1): sealed unsynced rows carry dirty 2 so that
  // bundles without the seal reader cannot pick them up and push
  // gutted payloads. This bundle reads both and pushes both.
  const dirty = await db.notes.where('dirty').anyOf(1, 2).toArray();
  const toDelete = dirty.filter((n) => n.deleted === 1);
  // Step 3: notes in a storage this device cannot reach, or of a record it
  // could not read (or a stale 'server' cache whose re-check moved off server),
  // are saved nowhere this pass, never on our server instead (T4): they wait,
  // dirty, and the footer says why.
  const toUpsert =
    notesAt.where === 'unreachable' || (ctx.state.serverMismatch.current !== null && ctx.state.serverMismatch.current.where !== 'server')
      ? []
      : dirty.filter((n) => n.deleted !== 1);

  // 2a. Batch tombstone - set deleted_at on the server. Other devices
  // see the tombstone via the changed_at pull sweep and bulkDelete locally.
  // The server empties the row and keeps it as a marker for good (0098).
  // `.is('deleted_at', null)` makes the operation idempotent: rows
  // already tombstoned by another device are skipped without error.
  // Chunked in groups of 50 to keep the `.in()` URL under server limits.
  // On chunk failure, continue pushing remaining chunks so one bad note
  // doesn't block others. Failed chunks stay in Dexie for retry. (#91)
  // Each tombstone carries its seal (tombstoneSeal.ts), so the other
  // devices can tell this delete from one made with a session alone. A
  // server without migration 0130 answers PGRST202, and the rest of the
  // pass sends the plain update with no seal, as an older app does.
  // Spec: docs/contrib/sync-protocol.md (section 3, sealed deletes)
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
    const deleteIds = toDelete.map((n) => n.id);
    const TOMBSTONE_CHUNK = 50;
    for (let i = 0; i < deleteIds.length; i += TOMBSTONE_CHUNK) {
      if (ctx.state.pushEnded || (await pushOwnershipLost(ctx))) {
        endPush(ctx, 'tombstones', deleteIds.slice(i));
        break;
      }
      const chunk = deleteIds.slice(i, i + TOMBSTONE_CHUNK);
      // `.select('id')` is load-bearing: without it PostgREST answers 204
      // with no body and no row count, so an UPDATE that matched NOTHING
      // is indistinguishable from one that tombstoned every row. This
      // code then bulkDeleted the local tombstones either way, which
      // destroyed the only record that the delete was still pending -
      // the note stayed alive on the server, kept counting against the
      // quota, and came back on the next device to pull from epoch.
      const { data: tombstoned, error, status: tombstoneStatus } = await sendTombstones(chunk);
      if (!error) {
        const confirmed = new Set((tombstoned ?? []).map((r) => r.id as string));
        // Rows the UPDATE did not touch are not automatically failures.
        // The `.is('deleted_at', null)` guard makes this idempotent, so a
        // row another device already tombstoned is legitimately skipped,
        // and a row that never reached the server has nothing to
        // tombstone. Both are done. What must NOT be dropped is a row
        // that is still alive and simply out of reach - an RLS rejection
        // under a session whose pubkey link is broken looks exactly like
        // a successful no-op from here.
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
            recordSyncFault({ step: 'push', status: checkStatus, code: checkErr.code || undefined });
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
            if (stillAlive.size > 0) recordSyncFault({ step: 'push', code: 'delete-refused' });
            if (stillAlive.size > 0 && onPushError) {
              for (const id of stillAlive) {
                onPushError(id, 'delete not accepted by the server');
              }
            }
          }
        }
        if (confirmed.size > 0) {
          // Step 3: each deleted note's last version is no row's now (8.6).
          for (const n of toDelete) if (confirmed.has(n.id)) unname(ctx, n.id, n.syncedNonce);
          if (step3) {
            const byId = new Map(toDelete.map((n) => [n.id, n]));
            const tombUpdates: VersionListNoteEntry[] = [...confirmed].map((id) => ({
              id,
              changedAt: nextIsoAfter(byId.get(id)?.updatedAt),
              deleted: true,
            }));
            await recordVersionListNotes(tombUpdates, { provisional: true }).catch(() => {});
          }
          await db.transaction('rw', db.notes, db.kv, async () => {
            const confirmedIds = [...confirmed];
            const confirmedRows = await db.notes.bulkGet(confirmedIds);
            const healthTokens: string[] = [];
            for (const r of confirmedRows) {
              if (r) healthTokens.push(...healthDeleteTokensOf(r));
            }
            if (healthTokens.length > 0) await rememberDeletedHealthSyncIds(healthTokens);
            await rememberUnsyncedDeletes(noRow);
            await db.notes.bulkDelete(confirmedIds);
          });
          ctx.state.pushedCount += confirmed.size;
        }
      } else {
        recordSyncFault({ step: 'push', status: tombstoneStatus, code: error.code || undefined });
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
  }

  /** Encrypt a note into the row shape the server stores. The payload is
   *  `fieldsOfLocal(note)`, the same fields a base recorded for this push
   *  describes, plus the "last edited" stamp when the row has one. */
  const buildRow = (note: LocalNote) => {
    const { ciphertext, nonce } = encryptNote(rowPayloadOf(note), encryptionKey, rowBindOf(note));
    return {
      id: note.id,
      user_pubkey: pubkey,
      ciphertext: bytesToBase64(ciphertext),
      nonce: bytesToBase64(nonce),
      created_at: serverStamp(note.createdAt),
      updated_at: sentStampOf(note),
      ...keyEpochColumn(),
      ...clientBindColumn(),
    };
  };

  /** Record rows the server accepted: each takes the generation it was
   *  pushed as, its nonce and its base. That holds even for a row edited
   *  while the push was in flight, because the edit was made on the very
   *  copy that was pushed, so the next push goes out over this generation
   *  instead of meeting its own write as a conflict. Only a row with no
   *  such edit (unchangedSince) is marked clean. A text note whose body
   *  changed meanwhile keeps the pushed body as its base body, so a later
   *  edit on another device merges over it line by line. */
  const recordPushed = async (pushed: Array<{ note: LocalNote; nonce: string }>) => {
    const synced = pushed.map(({ note, nonce }) => ({
      note,
      patch: { syncedNonce: nonce, syncBase: buildSyncBase(fieldsOfLocal(note), nonce, sentStampOf(note)) },
    }));
    for (const { note } of pushed) {
      if (sentBack.delete(note.id)) recordSyncFault({ step: 'push', code: 'rollback', ref: note.id });
    }
    await db.transaction('rw', db.notes, async () => {
      for (const { note, patch } of synced) {
        const current = await db.notes.get(note.id);
        if (!current) continue;
        if (unchangedSince(current, note)) {
          await db.notes.update(note.id, { ...patch, dirty: 0 });
        } else {
          const syncBase = current.body !== note.body ? withBody(patch.syncBase, note) : patch.syncBase;
          await db.notes.update(note.id, { ...patch, syncBase });
        }
      }
    });
    ctx.state.pushedCount += pushed.length;
  };

  // 2b-i. Bulk-insert first-time pushes.
  //
  // The conflict-aware path below costs up to THREE sequential round
  // trips per note that does not exist server-side yet: a conditional
  // update that matches nothing, a select to find out why, then the
  // insert. On a 500-note import that is ~1500 requests in strict
  // series - about ten minutes, during which the app reports each pass
  // as a successful sync while other devices watch the notes trickle in
  // twenty at a time.
  //
  // One batched probe tells us which ids the server already has. The
  // ones it does not can be inserted in bulk, with no conflict to
  // detect: there is nothing on the server to conflict with. Everything
  // else falls through to the per-note path completely unchanged, so
  // conflict detection for real edits is untouched.
  let pending = toUpsert;
  // A quota refusal does not stop the other rows: the server refuses only a
  // write that grows the count or the bytes, so an account at its limit can
  // still save every note it holds, and a shorter edit or a move to the
  // Trash behind a refused one is what makes the room. The refusal is
  // remembered (a refused new note in bulk, or any refused row of the
  // per-note path), every worker goes on to the end of the queue, and the
  // pass reports it in its result instead of throwing (beta #204 items 1
  // and 2). The cost is one refused request per grown note on each pass.
  if (toUpsert.length > 1 && !ctx.state.pushEnded) {
    const PROBE_CHUNK = 200;
    const INSERT_CHUNK = 50;
    const known = new Set<string>();
    let probeOk = true;
    for (let i = 0; i < toUpsert.length && probeOk; i += PROBE_CHUNK) {
      const ids = toUpsert.slice(i, i + PROBE_CHUNK).map((n) => n.id);
      const { data, error, status: probeStatus } = await supabase
        .from('notes')
        .select('id')
        .in('id', ids);
      if (error) {
        recordSyncFault({ step: 'push', status: probeStatus, code: error.code || undefined });
        if (isMfaRefusal(error)) throw new MfaRequiredError();
        if (isAuthError(error)) throw new SessionExpiredError();
        // A malformed id 400s the whole chunk, and quietly treating a
        // failed probe as "none of these exist" would bulk-insert over
        // live rows. Fall back to the per-note path for everything.
        console.warn('[sync] existence probe failed, falling back to per-note push', error);
        probeOk = false;
        break;
      }
      for (const row of data ?? []) known.add(row.id as string);
    }

    if (probeOk) {
      const fresh = toUpsert.filter((n) => !known.has(n.id));
      const retry: LocalNote[] = [];
      for (let i = 0; i < fresh.length; i += INSERT_CHUNK) {
        if (ctx.state.pushEnded || (await pushOwnershipLost(ctx))) {
          endPush(ctx, 'bulk-insert', fresh.slice(i).map((n) => n.id));
          break;
        }
        const batch = fresh.slice(i, i + INSERT_CHUNK);
        // A row over the per-row ceiling fails the whole chunk and takes
        // its neighbours down to the slow path with it, every pass, for as
        // long as the note exists. Hold it back and report it here: that
        // report is what marks it "not backed up", and it is the only one
        // this pass makes, because the per-note path never sees it either.
        const rows: ReturnType<typeof buildRow>[] = [];
        const sendable: LocalNote[] = [];
        for (const note of batch) {
          const built = buildRow(note);
          if (built.ciphertext.length > NOTE_MAX_STORED_BYTES) {
            if (onPushError) onPushError(note.id, NOTE_TOO_LARGE_MSG);
            continue;
          }
          rows.push(built);
          sendable.push(note);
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
            took.push(...(await Promise.all(rows.slice(k, k + 8).map((r) => putFirst(ctx, r.id, r.nonce, r.ciphertext)))));
          }
          for (let k = rows.length - 1; k >= 0; k--) {
            if (took[k]) continue;
            rows.splice(k, 1);
            sendable.splice(k, 1);
          }
          if (rows.length === 0) continue;
        }
        // Remembered before the send, as the per-note path does: an insert
        // whose answer is lost has landed, and the per-note path that retries
        // it must read the row as this device's own (beta #197 item 9).
        sendable.forEach((note, k) => rememberSent(note.id, rows[k]!.nonce));
        const bulkReq = supabase.from('notes').insert(step3 ? rows.map((r) => sentRow(ctx, r)) : rows);
        const { data: insertedRows, error, status: insertStatus } = step3
          ? await bulkReq.select('id, changed_at')
          : await bulkReq;
        if (error) {
          // Refused for sure: no row names these versions (a lost answer may have landed them).
          if (step3?.refusedForSure(error)) for (const r of rows) unname(ctx, r.id, r.nonce);
          // A server without the flag's column: the per-note path below
          // sends these rows again without it.
          if (isClientBindMissing(error)) {
            retry.push(...sendable);
            continue;
          }
          recordSyncFault({ step: 'push', status: insertStatus, code: error.code || undefined });
          if (isMfaRefusal(error)) throw new MfaRequiredError();
          if (isPhraseReplacedRefusal(error)) throw phraseReplacedStop('write');
          if (isAuthError(error)) throw new SessionExpiredError();
          if (isQuotaError(error)) {
            ctx.state.quotaRefused = true;
            if (ctx.state.quotaRefusedReason !== 'storage') {
              ctx.state.quotaRefusedReason = isNoteCountQuotaError(error) ? 'noteCount' : 'storage';
            }
            if (step3) for (const r of rows) countHeldAt.set(r.id, Date.now());
            break;
          }
          if (isRlsError(error)) {
            endPush(ctx, 'rls-refused', [...sendable, ...fresh.slice(i + INSERT_CHUNK)].map((n) => n.id));
            break;
          }
          // One bad row (oversized note, malformed id) fails the whole
          // batch, so hand this chunk to the per-note path where each
          // note gets its own verdict and its own error message.
          console.warn('[sync] batch insert failed, retrying these per note', error);
          retry.push(...sendable);
          continue;
        }
        await recordPushed(sendable.map((note, i) => ({ note, nonce: rows[i]!.nonce })));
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
          if (vlUpdates.length > 0) await recordVersionListNotes(vlUpdates).catch(() => {});
        }
      }
      // After a quota refusal the new notes wait, the ones retried per note
      // included: each insert would only meet the same refusal.
      pending = toUpsert.filter((n) => known.has(n.id)).concat(ctx.state.quotaRefused ? [] : retry);
    }
  }

  // 2b-ii. Conflict-aware push - encrypt each dirty note and write it only
  // over the server generation this device last synced. A copy whose
  // generation is behind goes to the conflict path instead of overwriting.
  const pushOne = async (note: LocalNote) => {
    if (ctx.state.pushEnded || (await pushOwnershipLost(ctx))) {
      endPush(ctx, 'per-note', [note.id]);
      return;
    }
    if ((ctx.state.serverMismatch.current !== null) && ctx.state.serverMismatch.current.where !== 'server') return;
    const row = buildRow(note);

    // No retry can make this row fit, so it costs nothing but the report.
    // The note stays dirty and keeps its "not backed up" marking until an
    // edit brings it under the ceiling, when this check simply passes.
    if (row.ciphertext.length > NOTE_MAX_STORED_BYTES) {
      if (onPushError) onPushError(note.id, NOTE_TOO_LARGE_MSG);
      return;
    }
    // The epoch of the key that sealed the row, read now: in the storage an
    // await (the put) comes before the write, and a phrase change landing in
    // it must not label this version with the new epoch.
    const epochColumn = keyEpochColumn();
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
      if (!read.error && read.data && !read.data.deleted_at && read.data.nonce === note.syncedNonce) {
        missedRows.delete(note.id);
        read = null;
      }
    }
    if (!read) {
    if (step3) {
      if (!(await putFirst(ctx, note.id, row.nonce, row.ciphertext))) return;
      uploaded = true;
    }

    // The update lands only while the server row still carries the nonce
    // this device recorded as synced. A stamp cannot say that: a copy that
    // missed another device's edit takes a fresh stamp the moment anyone
    // stars, retags or files it, and a stamp guard would let its old body
    // replace the newer one. A row with no recorded generation guards on
    // UNRECORDED_GENERATION, so its update always misses and the conflict
    // read below decides.
    rememberSent(note.id, row.nonce);
    const { data: updated, error: updateErr, status: updateStatus } = await supabase
      .from('notes')
      .update({
        // In the storage the flag and no ciphertext: 0187 makes a write that sends one a row of today.
        ...(step3 ? { in_storage: true } : { ciphertext: row.ciphertext }),
        nonce: row.nonce,
        updated_at: row.updated_at,
        ...epochColumn,
        ...clientBindColumn(),
      })
      .eq('id', note.id)
      .eq('user_pubkey', pubkey)
      .eq('nonce', note.syncedNonce ?? UNRECORDED_GENERATION)
      .select(step3 ? 'id, changed_at' : 'id');

    if (updateErr) {
      if (step3?.refusedForSure(updateErr)) unname(ctx, note.id, row.nonce);
      // A server without the flag's column: the note stays dirty, and the
      // next pass sends it without the flag.
      if (isClientBindMissing(updateErr)) return;
      // The too-large refusal is the "Not backed up" list's to report.
      if (!isNoteTooLargeError(updateErr)) recordSyncFault({ step: 'push', status: updateStatus, code: updateErr.code || undefined, ref: note.id });
      if (isMfaRefusal(updateErr)) throw new MfaRequiredError();
      if (isPhraseReplacedRefusal(updateErr)) throw phraseReplacedStop('write');
      if (isAuthError(updateErr)) throw new SessionExpiredError();
      if (isQuotaError(updateErr)) {
        ctx.state.quotaRefused = true;
        if (ctx.state.quotaRefusedReason !== 'storage') {
          ctx.state.quotaRefusedReason = isNoteCountQuotaError(updateErr) ? 'noteCount' : 'storage';
        }
        return;
      }
      // One oversized note breaching the per-note 1 MB CHECK is not an
      // account-storage problem - surface the per-note retry banner, not
      // the global "Storage full" banner.
      if (isNoteTooLargeError(updateErr)) {
        if (onPushError) onPushError(note.id, NOTE_TOO_LARGE_MSG);
        return;
      }
      // Invalid UUID (e.g. old seed note with non-hex sentinel "we11") -
      // delete the local note so it stops retrying forever. Only when the id
      // really is not one: a server or proxy that sent this text for a valid
      // id deleted a note it never stored (report 9b).
      if (updateErr.message?.includes('invalid input syntax for type uuid') && !isUuid(note.id)) {
        console.warn('[sync] deleting note with invalid UUID:', note.id);
        await db.notes.delete(note.id);
        return;
      }
      console.error('[sync] push failed for', note.id, updateErr);
      if (onPushError) {
        onPushError(note.id, updateErr.message ?? 'unknown error');
      }
      return;
    }

    if (updated && updated.length > 0) {
      // Step 3: the version this write replaced is no row's now.
      unname(ctx, note.id, note.syncedNonce);
      missedRows.delete(note.id);
      await recordPushed([{ note, nonce: row.nonce }]);
      if (step3) {
        const changedAt = (updated[0] as { changed_at?: unknown }).changed_at;
        if (typeof changedAt === 'string' && changedAt.length > 0) {
          await recordVersionListNotes([{ id: note.id, nonce: row.nonce, keyEpoch: epochOf(epochColumn.key_epoch), changedAt }]).catch(() => {});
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
    }
    const { data: existing, error: fetchErr, status: fetchStatus } = read;

    if (fetchErr) {
      recordSyncFault({ step: 'push', status: fetchStatus, code: fetchErr.code || undefined, ref: note.id });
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
      await db.transaction('rw', db.notes, db.kv, () => applyTombstones([note.id]));
      if (step3 && existing.changed_at) {
        await recordVersionListNotes([{ id: note.id, changedAt: existing.changed_at, deleted: true }]).catch(() => {});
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
          rememberSent(note.id, row.nonce);
        }
        ctx.state.unnamed.delete(step3.versionName(pubkey, note.id, row.nonce) ?? '');
      }
      const insReq = supabase.from('notes').insert(step3 ? sentRow(ctx, row) : row);
      const { data: insRows, error: insertErr, status: insertStatus } = step3
        ? await insReq.select('id, changed_at')
        : await insReq;
      if (step3?.refusedForSure(insertErr)) unname(ctx, note.id, row.nonce);
      if (isClientBindMissing(insertErr)) return;
      if (insertErr) {
        if (!isNoteTooLargeError(insertErr)) recordSyncFault({ step: 'push', status: insertStatus, code: insertErr.code || undefined, ref: note.id });
        if (isMfaRefusal(insertErr)) throw new MfaRequiredError();
        if (isPhraseReplacedRefusal(insertErr)) throw phraseReplacedStop('write');
        if (isAuthError(insertErr)) throw new SessionExpiredError();
        if (isQuotaError(insertErr)) {
          ctx.state.quotaRefused = true;
          if (ctx.state.quotaRefusedReason !== 'storage') {
            ctx.state.quotaRefusedReason = isNoteCountQuotaError(insertErr) ? 'noteCount' : 'storage';
          }
          if (step3) countHeldAt.set(note.id, Date.now());
          return;
        }
        if (isNoteTooLargeError(insertErr)) {
          if (onPushError) onPushError(note.id, NOTE_TOO_LARGE_MSG);
          return;
        }
        if (insertErr.message?.includes('invalid input syntax for type uuid') && !isUuid(note.id)) {
          console.warn('[sync] deleting note with invalid UUID:', note.id);
          await db.notes.delete(note.id);
          return;
        }
        if (isRlsError(insertErr)) {
          endPush(ctx, 'rls-refused', [note.id]);
          return;
        }
        console.error('[sync] insert failed for', note.id, insertErr);
        if (onPushError) onPushError(note.id, insertErr.message ?? 'insert failed');
      } else {
        missedRows.delete(note.id);
        countHeldAt.delete(note.id);
        await recordPushed([{ note, nonce: row.nonce }]);
        if (step3) {
          const changedAt = Array.isArray(insRows) ? (insRows[0] as { changed_at?: unknown })?.changed_at : undefined;
          if (typeof changedAt === 'string' && changedAt.length > 0) {
            await recordVersionListNotes([{ id: note.id, nonce: row.nonce, keyEpoch: epochOf(epochColumn.key_epoch), changedAt }]).catch(() => {});
          }
        }
      }
      return;
    }

    await resolvePushConflict(ctx, note, existing);
  };

  // Run the per-note pushes with bounded concurrency rather than one at
  // a time.
  //
  // Serially, every note the server ALREADY HAS costs one strictly
  // serialized round trip, and the 2b-i bulk path above never helps
  // them - it only batches first-time inserts. So any bulk action over
  // existing notes (trash 500, restore 500, star 500, retag 500, move
  // 500 to a folder) paid 500 sequential round trips with the sync
  // mutex held: about 40 s at an 80 ms RTT and 100 s at 200 ms, during
  // which the app reports itself as merely "syncing".
  //
  // Every iteration of pushOne is independent and order-free: the
  // generation guard, the zero-rows conflict probe and the recordPushed
  // timestamp check are all keyed on one note.id, and no cross-note ordering
  // exists server-side either - each write gets its own trigger-stamped
  // changed_at (migration 0066) and the pull applies rows one by one.
  // Concurrency therefore changes throughput only, never the outcome of
  // any single note. Deliberately modest: concurrent writes contend on
  // the same pubkey_quotas row through the notes_enforce_quota trigger,
  // so a high number buys little and just moves the queue into the
  // database.
  // Spec: docs/internal/design-decisions.md (sync push concurrency)
  const PUSH_CONCURRENCY = 8;

  // The first SessionExpiredError (or another throw) wins and stops
  // the workers from picking up further notes, mirroring the sequential
  // loop's throw. Requests already in flight are allowed to settle
  // instead of being abandoned: each carries the same per-note guards
  // as any other pass, so letting them finish is safe, and it keeps
  // recordPushed from being skipped on a write the server did accept.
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
  if (step3 && ctx.state.unnamed.size > 0) await step3.queueNames(supabase, pubkey, [...ctx.state.unnamed]);
  if (step3 && objects && !ctx.state.storageDown && generation === syncState.syncGeneration && ownsLocalData(pubkey)) {
    await (await import('../ownStorageVersionList')).publishVersionListIfDue({
      supabase,
      pubkey,
      deviceId,
      encryptionKey,
      objects,
      force: Boolean(flushOnly),
      database: versionListDb,
      epoch: currentKeyEpoch(),
      ringCopies: ringKeyCopies,
    }).catch(() => {});
  }
  if (notesAt.where !== 'server') {
    const unsaved = notesAt.where === 'unreachable' ? dirty.filter((n) => n.deleted !== 1).length : ctx.state.notSaved;
    (await import('../ownStorageUse')).setNotesWaiting(pubkey, unsaved + (await waitingCount()));
  } else if (notesAt.where === 'server') {
    if (ctx.state.serverWaitingAdded && ctx.state.serverMismatch.current?.where === 'server' && (await waitingList()).some((r) => !ctx.state.waitingAtStart.has(r.id))) {
      (await import('../ownStorageUse')).retryLeftNotesBack(pubkey);
    }
    (await import('../ownStorageUse')).setNotesWaiting(pubkey, await waitingCount());
  }
  if (pushAbort !== null) throw pushAbort;
  // A stop also leaves every note no worker claimed: the whole per-note
  // queue when an earlier stage stopped, since no worker starts after it.
  if (ctx.state.pushEnded) {
    for (const note of pending.slice(pushCursor)) ctx.state.unreachedIds.add(note.id);
  }
}
