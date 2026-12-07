import {
  encryptNote,
  decryptNote,
  bytesToBase64,
  base64ToBytes,
  checkNoteBind,
  type NoteBind,
  type SupabaseClient,
} from '@notes/shared';
import { recordSyncFault } from '../syncFaults';
import { ownsLocalData } from '../authStorage';
import { db, type LocalNote } from '../db';
import { isMfaRefusal, MfaRequiredError } from '../mfaStep';
import { epochOf, keyEpochColumn, KeyEpochUnknown, openWithRing } from '../keyRing';
import { isPhraseReplacedRefusal, PhraseReplacedError, phraseReplacedStop, reportPhraseReplaced } from '../phraseReplaced';
import {
  buildSyncBase,
  compareStamps,
  fieldsEqual,
  editStampMoves,
  fieldsOfLocal,
  fieldsOfPayload,
  fingerprint,
  laterStamp,
  localPatchOf,
  mergedEditedAt,
  mergeNoteFields,
  resolveConflictFields,
  serverFieldsOf,
  type MergeSide,
  type NoteFields,
} from '../noteMerge';
import { markCopiesPinProtected, nextStamp } from '../notesRepo';
import { isTextMergeableType } from '../noteTypes';
import { normalizeSchedule } from '../schedule';
import { isServerWriteBlocked } from '../syncPause';
import { keepCurrentText } from '../replacedCopies';
import { recordUnopenedRows } from '../unopenedRows';
import type { NotesStore } from '../ownStorageUse';
// Static on purpose: a list in this device's own database, every use behind
// the literal `import.meta.env.DEV`, so a release build keeps none of it.
import { addWaiting } from '../waitingVersions';
import { recordVersionListNotes } from '../ownStorageVersionListState';
import { isNoteTooLargeError } from './errors';
import { clientBindColumn, isClientBindMissing, missedRows, noteBaseOf, olderThanSynced, rememberSent, sentBack, sentNonces, withBody, type PassCtx } from './state';
import {
  archiveUnknownOf,
  copyUnderNewId,
  CONFLICT_READ,
  KEPT_GENERATION,
  localSide,
  NOTE_MAX_STORED_BYTES,
  NOTE_TOO_LARGE_MSG,
  unchangedSince,
  type NoteConflict,
} from './types';
import { fromStore, putFirst, resolveServerModeMismatch, unname } from './ownStorage';

/**
 * A queued conflict describes its row while the row keeps the generation it
 * was detected on. A row that moved on since (a later pass merged it, or it
 * is gone) is not the row the dialog asked about, and an answer writes
 * nothing to it.
 */
export function stillOpen(conflict: NoteConflict, row: LocalNote | undefined): row is LocalNote {
  return row !== undefined && row.syncedNonce === conflict.localNote.syncedNonce;
}

/**
 * Every answer applies the chosen body over the rest of the note merged field
 * by field, exactly as a push merges it, over the row as it stands NOW: a
 * star or a folder set here while the dialog waited is merged, not
 * overwritten. The "last edited" date follows the body the answer keeps.
 */
function answerFields(
  row: LocalNote,
  server: MergeSide,
  choice: 'local' | 'server' | 'both',
) {
  const local = localSide(row);
  const answer = resolveConflictFields(noteBaseOf(row), local, server, choice);
  const editedAt = mergedEditedAt(local, server, answer.fields);
  return { ...answer, sameAsServer: answer.sameAsServer && !editStampMoves(editedAt, server.editedAt), editedAt };
}

/**
 * "Use mine": push this device's body over the merged rest, only over the
 * version the dialog showed, so a third version pushed while the dialog was
 * open is never replaced unseen. `seal` encrypts the payload with the
 * dialog's own key snapshot. A push that does not land leaves the row dirty
 * for the next pass.
 *
 * Below the release floor or under the user's pause, nothing goes to the
 * server. The answer is kept on this device instead: the row takes the
 * merged fields, dirty, over the generation the dialog showed, so the first
 * pass after the block lifts pushes it there, or merges it if the server
 * moved again. The question is not asked twice.
 */
export async function pushConflictAnswer(
  supabase: SupabaseClient,
  pubkey: string,
  conflict: NoteConflict,
  seal: (payload: Omit<NoteFields, 'archived'> & { archived?: boolean; editedAt?: string }, bind: NoteBind) => { ciphertext: string; nonce: string },
): Promise<'stale' | 'pushed' | 'not-landed' | 'deferred'> {
  const { noteId } = conflict;
  const serverNonce = conflict.serverRow.nonce;
  const fresh = await db.notes.get(noteId);
  if (!stillOpen(conflict, fresh)) return 'stale';
  const server: MergeSide = {
    fields: serverFieldsOf(conflict),
    updatedAt: conflict.serverUpdatedAt,
    editedAt: conflict.serverEditedAt,
  };
  const { fields, editedAt } = answerFields(fresh, server, 'local');
  const stamp = nextStamp(laterStamp(fresh.updatedAt, conflict.serverUpdatedAt));
  // Step 3: where the notes are, read as the answer goes. A storage this
  // device cannot reach, or one that does not take the answer, keeps it
  // here as a block does, and the next pass puts it there.
  const at: NotesStore = await (await import('../ownStorageUse')).notesStore(pubkey);
  const step3 = at.where === 'storage' ? await import('../ownStorageNotes') : null;
  const keep = async (): Promise<'deferred' | 'stale'> => {
    const kept = await db.transaction('rw', db.notes, db.replacedCopies, async () => {
      const cur = await db.notes.get(noteId);
      if (!stillOpen(conflict, cur)) return false;
      // Merged over the row as it stands now, so an edit made while the
      // dialog waited is part of the kept answer.
      const now = answerFields(cur, server, 'local');
      await db.notes.update(noteId, {
        ...localPatchOf(now.fields),
        editedAt: now.editedAt,
        dirty: 1,
        updatedAt: nextStamp(laterStamp(cur.updatedAt, conflict.serverUpdatedAt)),
        syncedNonce: serverNonce,
        syncBase: buildSyncBase(server.fields, serverNonce, conflict.serverUpdatedAt),
      });
      if (now.fields.pinProtected) await markCopiesPinProtected([noteId]);
      return true;
    });
    return kept ? 'deferred' : 'stale';
  };
  if (isServerWriteBlocked() || ((at.where === 'unreachable'))) return keep();
  const leaveOut = archiveUnknownOf(fresh) && conflict.serverArchiveAbsent === true && !fields.archived;
  const { ciphertext, nonce } = seal({ ...fields, ...(leaveOut ? { archived: undefined } : {}), editedAt }, { id: noteId, kind: 'note', at: stamp });
  // Read before the put: the epoch of the key that sealed the answer.
  const epochColumn = keyEpochColumn();
  if (step3 && at.where === 'storage') {
    if (ciphertext.length > NOTE_MAX_STORED_BYTES) return 'not-landed';
    const object = step3.versionObject(noteId, nonce);
    const put = object ? await at.objects.put(object, base64ToBytes(ciphertext)).catch(() => null) : null;
    if (put === 'exists') recordSyncFault({ step: 'bucket', code: 'exists', ref: noteId });
    if (put !== 'created') return keep();
  }
  rememberSent(noteId, nonce, fresh);
  // `.select('id')` is how a write that did not land shows: supabase-js
  // reports network and HTTP failures through `error` without throwing, and
  // a write to a row tombstoned while the dialog was open is dropped by the
  // 0034 trigger with zero rows. Either one recorded as synced would strand
  // the kept version on this device under a green check.
  const send = () => supabase
    .from('notes')
    .update({ ...(step3 ? { in_storage: true } : { ciphertext }), nonce, updated_at: stamp, ...epochColumn, ...clientBindColumn() })
    .eq('id', noteId)
    .eq('user_pubkey', pubkey)
    .eq('nonce', serverNonce)
    .select(step3 ? 'id, changed_at' : 'id');
  let { data: forced, error: forceErr } = await send();
  // A refusal over the bind flag's column (missing, or required after all)
  // sets the flag right, and the answer goes once more at once.
  if (isClientBindMissing(forceErr)) ({ data: forced, error: forceErr } = await send());
  if (isPhraseReplacedRefusal(forceErr)) reportPhraseReplaced('write');
  if (step3) {
    // Landed, the version the dialog showed is no row's; refused for sure or
    // matched by no row, the answer's own is not (8.6). A lost answer queues nothing.
    const landed = !forceErr && forced && forced.length > 0;
    const name = landed ? step3.versionName(pubkey, noteId, serverNonce) : !forceErr || step3.refusedForSure(forceErr) ? step3.versionName(pubkey, noteId, nonce) : null;
    if (name) await step3.queueNames(supabase, pubkey, [name]);
  }
  if (forceErr || !forced || forced.length === 0) {
    console.error('[conflict] keep-mine push did not land for', noteId, forceErr);
    return 'not-landed';
  }
  if (step3) {
    const changedAt = (forced[0] as { changed_at?: unknown }).changed_at;
    if (typeof changedAt === 'string' && changedAt.length > 0) {
      await recordVersionListNotes([{ id: noteId, nonce, keyEpoch: epochOf(epochColumn.key_epoch), changedAt }]).catch(() => {});
    }
  }
  await db.transaction('rw', db.notes, db.replacedCopies, async () => {
    const cur = await db.notes.get(noteId);
    // An edit that landed during the push stays unsynced, and the next pass
    // merges it against this generation.
    if (cur && unchangedSince(cur, fresh)) {
      await db.notes.update(noteId, {
        ...localPatchOf(fields),
        editedAt,
        dirty: 0,
        updatedAt: stamp,
        syncedNonce: nonce,
        syncBase: buildSyncBase(fields, nonce, stamp),
      });
      if (fields.pinProtected) await markCopiesPinProtected([noteId]);
    }
  });
  return 'pushed';
}

/**
 * "Use the other version", and the original note of "Keep both": the other
 * device's body over the merged rest, written locally. The server may have
 * moved while the dialog was open, and a pull skips an unsynced row, so its
 * cursor has already passed the newer version: the answer therefore applies
 * to the version the server holds when the person answers, read here, and
 * merges the rest against that. A result equal to the server's version is
 * that generation, recorded clean. Anything else is a change the server has
 * not seen, left dirty over that generation with the server version as its
 * base, so the next push goes out on it (or merges, if the server moved
 * again). When the server cannot be read, the version the dialog showed
 * stands in, never recorded clean, so the next push settles it.
 *
 * `keepCopy` writes the "Keep both" copy of this device's text in the same
 * transaction, before the answer replaces it: this device's text was never
 * sent, so a copy written after the answer left it in memory only, and a
 * closed tab or a failed write lost it. A copy that throws writes nothing,
 * the answer included, and the error reaches the caller.
 */
export async function writeConflictAnswer(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  conflict: NoteConflict,
  choice: 'server' | 'both',
  keepCopy?: (cur: LocalNote) => Promise<void>,
): Promise<'stale' | 'written'> {
  const { noteId } = conflict;
  const shown = {
    fields: serverFieldsOf(conflict),
    updatedAt: conflict.serverUpdatedAt,
    editedAt: conflict.serverEditedAt,
    nonce: conflict.serverRow.nonce,
  };
  let current: typeof shown | null = null;
  // Step 3: the server's version of a note in the person's storage is read
  // from there; one this device cannot fetch is a version it cannot read.
  const at: NotesStore = await (await import('../ownStorageUse')).notesStore(pubkey, { supabase, key: () => encryptionKey });
  try {
    const { data, error } = await supabase
      .from('notes')
      .select(at.where === 'storage' ? (`${CONFLICT_READ}, in_storage` as typeof CONFLICT_READ) : CONFLICT_READ)
      .eq('id', noteId)
      .eq('user_pubkey', pubkey)
      .maybeSingle();
    // A tombstone holds no content: the shown version stands in, as for an
    // unreadable row, and the next push drops the note and keeps any copy
    // "Keep both" made.
    if (!error && data && !data.deleted_at) {
      if ((at.where === 'server') && !data.ciphertext) {
        (await import('../ownStorageUse')).resetOwnStorage(pubkey);
        return 'stale';
      }
      if (data.nonce === shown.nonce) {
        current = shown;
      } else {
        let ct: Uint8Array;
        if ((data as { in_storage?: boolean }).in_storage === true) {
          const object = at.where === 'storage' ? (await import('../ownStorageNotes')).versionObject(noteId, data.nonce) : null;
          const fetched = object && at.where === 'storage' ? await at.objects.get(object).catch(() => null) : null;
          const bytes = fetched ?? (data.ciphertext ? base64ToBytes(data.ciphertext) : null);
          if (!bytes) throw new Error('not in the storage yet');
          ct = bytes;
        } else {
          ct = base64ToBytes(data.ciphertext ?? '');
        }
        const nonce = base64ToBytes(data.nonce);
        const payload = openWithRing('sync', encryptionKey, (key) => decryptNote(ct, nonce, key));
        // A payload written for another row, or a row older than the one
        // this device synced (a rollback), is not the server's version:
        // the shown one stands in, as for an unreadable row.
        // Spec: docs/internal/plans/payload-row-binding.md (section 4.2)
        const verdict = checkNoteBind(payload.bind, { id: noteId, kind: 'note', updatedAt: data.updated_at }, data.changed_at);
        const live = await db.notes.get(noteId);
        const olderThanShown = compareStamps(shown.updatedAt, data.updated_at) > 0;
        if (verdict === 'moved' || olderThanShown || (live && olderThanSynced(noteBaseOf(live), data.updated_at))) throw new Error('not the server version');
        current = {
          fields: fieldsOfPayload(payload, shown.fields.archived),
          updatedAt: data.updated_at,
          editedAt: payload.editedAt,
          nonce: data.nonce,
        };
      }
    }
  } catch (err) {
    console.warn('[conflict] could not read the server version for', noteId, err);
  }
  const server = current ?? shown;
  const serverBase = buildSyncBase(server.fields, server.nonce, server.updatedAt);
  const written = await db.transaction('rw', db.notes, db.replacedCopies, async () => {
    const cur = await db.notes.get(noteId);
    if (!stillOpen(conflict, cur)) return false;
    if (keepCopy) await keepCopy(cur);
    // "Use the other version" writes the server's text over a text this
    // device never sent, so no History version holds it: it goes to the
    // note's replaced copies for 30 days first (beta #197 item 3).
    if (choice === 'server') await keepCurrentText(cur);
    const { fields, sameAsServer, editedAt } = answerFields(cur, server, choice);
    await db.notes.update(noteId, {
      ...localPatchOf(fields),
      editedAt,
      syncedNonce: server.nonce,
      syncBase: serverBase,
      ...(sameAsServer && current
        ? { dirty: 0, updatedAt: server.updatedAt }
        : { dirty: 1, updatedAt: nextStamp(laterStamp(cur.updatedAt, server.updatedAt)) }),
    });
    if (fields.pinProtected) await markCopiesPinProtected([noteId]);
    return true;
  });
  return written ? 'written' : 'stale';
}

/** The server's row as the push's conflict read returns it (CONFLICT_READ). */
type ConflictReadRow = { ciphertext: string; nonce: string; updated_at: string; deleted_at: string | null; changed_at: string };

/**
 * The push met a server row of a generation this device never synced: merge
 * it field by field, or hand the body to the conflict dialog (pushOne).
 */
export async function resolvePushConflict(ctx: PassCtx, note: LocalNote, existing: ConflictReadRow): Promise<void> {
  const { supabase, pubkey, encryptionKey, onPushError, onConflict, notesAt, objects, step3 } = ctx.inputs;
  // ── Conflict: the server holds a generation this device never synced ──
  console.warn('[sync] conflict detected for note', note.id);
  // A send-back that missed: the base it wrote knows its stamp, so a true
  // rollback met here is still recorded, by the rollback check below.
  sentBack.delete(note.id);
  try {
    if ((notesAt.where === 'server') && !existing.deleted_at && !existing.ciphertext) {
      const realMode = await resolveServerModeMismatch(ctx);
      if (realMode.where === 'server') {
        await addWaiting([{ id: note.id, nonce: existing.nonce }]);
        ctx.state.serverWaitingAdded = true;
      }
      return;
    }
    let existingCt: Uint8Array;
    if ((existing as { in_storage?: boolean }).in_storage === true) {
      // Step 3: the server's version is the object its nonce names. One the
      // storage does not hold yet, or a storage that did not answer, leaves
      // the note dirty for the next pass, with no merge fault.
      const object = step3?.versionObject(note.id, existing.nonce) ?? null;
      const fetched = object && objects ? await fromStore(ctx, () => objects.get(object)).catch(() => null) : null;
      // In our copy's week, our ciphertext of the same version stands in.
      const bytes = fetched ?? (existing.ciphertext ? base64ToBytes(existing.ciphertext) : null);
      if (!bytes) return;
      existingCt = bytes;
    } else {
      existingCt = base64ToBytes(existing.ciphertext);
    }
    const existingNonce = base64ToBytes(existing.nonce);
    let serverPayload: ReturnType<typeof decryptNote>;
    try {
      serverPayload = openWithRing('sync', encryptionKey, (key) => decryptNote(existingCt, existingNonce, key));
    } catch (err) {
      // A row that does not open over an unsynced note joins the list of
      // notes this device cannot open, as a clean one does at the pull.
      // Spec: docs/internal/plans/payload-row-binding.md (section 4.2)
      if (!(err instanceof KeyEpochUnknown)) await recordUnopenedRows({ failed: [{ id: note.id, nonce: existing.nonce }], settled: [] });
      throw err;
    }
    // A payload written for another row is not this note's server version:
    // nothing merges with it, the note stays unsynced here, and the row
    // goes on the list of notes this device cannot open, whose answers
    // settle it ("send this device's copy again" lands over that row).
    // Spec: docs/internal/plans/payload-row-binding.md (section 4.2)
    if (checkNoteBind(serverPayload.bind, { id: note.id, kind: 'note', updatedAt: existing.updated_at }, existing.changed_at) === 'moved') {
      console.error('[sync] server payload bound to another row for', note.id);
      recordSyncFault({ step: 'push', code: 'bind', ref: note.id });
      await recordUnopenedRows({ failed: [{ id: note.id, nonce: existing.nonce }], settled: [] });
      if (onPushError) onPushError(note.id, 'conflict resolution failed');
      return;
    }
    const serverFields = fieldsOfPayload(serverPayload, note.archived === 1);
    // A note the mass delete guard restored (keepHeldNotes) that meets
    // another device's restore of the same note. Either can be the newer
    // version, so neither overwrites the other: this device's, an edit
    // made since the answer included, is kept beside it as its own note,
    // and this id takes the server's, in one transaction, and only over
    // the row this pass read (a wipe or an edit since leaves it for the
    // next pass). Nothing is written to the server here.
    if (note.syncedNonce === KEPT_GENERATION && !fieldsEqual(fieldsOfLocal(note), serverFields)) {
      await db.transaction('rw', db.notes, db.replacedCopies, async () => {
        const current = await db.notes.get(note.id);
        if (!current || !unchangedSince(current, note) || !ownsLocalData(pubkey)) return;
        await db.notes.add(copyUnderNewId(current));
        await db.notes.update(note.id, {
          ...localPatchOf(serverFields),
          editedAt: serverPayload.editedAt ?? existing.updated_at,
          dirty: 0,
          updatedAt: existing.updated_at,
          syncedNonce: existing.nonce,
          syncBase: buildSyncBase(serverFields, existing.nonce, existing.updated_at),
        });
        if (serverFields.pinProtected) await markCopiesPinProtected([note.id]);
      });
      return;
    }
    const local = localSide(note);
    const server: MergeSide = { fields: serverFields, updatedAt: existing.updated_at, editedAt: serverPayload.editedAt };
    // Our own earlier write, landed with its reply lost or with an edit
    // made while it was in flight: what it grew from is the base, so only
    // what was typed since counts as this device's.
    const echo = sentNonces.get(note.id)?.find((e) => e.nonce === existing.nonce);
    // Step 3: our own write landed with its answer lost, so the version it
    // replaced is no row's now, and nobody else knows to queue it.
    if (echo && existing.nonce !== note.syncedNonce) unname(ctx, note.id, note.syncedNonce);
    // A server row older than the generation this device last synced is a
    // rollback: this device's note goes up over it, and no field of the old
    // generation is merged into it.
    // Spec: docs/internal/plans/payload-row-binding.md (section 4.2)
    const rollback = !echo && olderThanSynced(noteBaseOf(note), existing.updated_at);
    // Field by field against the version this device last synced: a
    // field only one side changed takes that side, whichever stamp is
    // newer, and only a body both sides changed is left to the user.
    const effectiveBase = echo ? (echo.base ?? buildSyncBase(serverFields, existing.nonce)) : noteBaseOf(note);
    const fieldMerge = rollback
      ? { rest: local.fields, body: local.fields.body }
      : mergeNoteFields(effectiveBase, local, server);
    const { rest } = fieldMerge;
    let body: string | null = fieldMerge.body;
    // A body both sides changed merges line by line when the edits are apart
    // (bodyMerge.ts), against the synced body the base keeps (`SyncBase.b`),
    // checked against the base's own fingerprint. Never on a rollback, a
    // type change, or a form or file note; anything the merge is not sure of
    // goes to the dialog as before. A merge that would land while the note's
    // open editor may still hold unsaved typing waits instead: the note stays
    // unsynced, no dialog takes the focus from the typing, and the next pass
    // merges it. Loaded only here, so the boot path does not grow.
    const mayMerge = (): boolean => ctx.inputs.mayMergeBody?.(note.id) ?? true;
    let bodyAutoMerged = false;
    // A line merge that cannot land on the row because the row moved on
    // (typing since the read, or typing about to be saved): the row keeps its
    // text, dirty flag, stamp and synced generation, so its next push misses
    // and comes back here. Only its base moves, to the text this merge read,
    // with that text as the body base, so the next merge counts only what
    // was typed since as this device's. The text the merge read is kept as a
    // replaced copy when it differs from the version that won.
    const keepAsMergeBase = async (syncedNonce: string, wonBody: string): Promise<void> => {
      if (note.body !== wonBody) await keepCurrentText(note);
      await db.notes.update(note.id, {
        syncBase: withBody(buildSyncBase(fieldsOfLocal(note), syncedNonce, noteBaseOf(note)?.a), note),
      });
    };
    if (
      body === null &&
      !rollback &&
      effectiveBase?.b !== undefined &&
      fingerprint(effectiveBase.b) === effectiveBase.f.body &&
      local.fields.type === server.fields.type &&
      isTextMergeableType(local.fields.type) &&
      isTextMergeableType(rest.type)
    ) {
      const { mergeBodyThreeWay } = await import('../bodyMerge');
      const res = mergeBodyThreeWay(effectiveBase.b, local.fields.body, server.fields.body);
      if (res.ok) {
        if (!mayMerge()) {
          console.log('[sync] line merge waits for the open editor', note.id);
          return;
        }
        body = res.body;
        bodyAutoMerged = true;
      }
    }

    const reportConflict = (): void => {
      if (onConflict) {
        onConflict({
          noteId: note.id,
          localNote: note,
          serverTitle: serverFields.title,
          serverBody: serverFields.body,
          serverTags: serverFields.tags,
          serverTrackers: serverFields.trackers,
          serverStarred: serverFields.starred,
          serverTrashed: serverFields.trashed,
          serverLocked: serverFields.locked,
          serverPinProtected: serverFields.pinProtected,
          serverType: serverFields.type,
          serverFolderId: serverFields.folderId,
          serverArchived: serverFields.archived,
          ...(serverPayload.archived === undefined ? { serverArchiveAbsent: true } : {}),
          serverUpdatedAt: existing.updated_at,
          ...(serverPayload.editedAt ? { serverEditedAt: serverPayload.editedAt } : {}),
          serverRow: existing,
        });
      } else {
        // No conflict handler - the sign-out rescue flush. Do NOT fall
        // back to the server's body: overwriting the local one and
        // clearing dirty moments before the wipe destroyed the unsynced
        // edit on both sides (keepUnsyncedNotes can only rescue rows
        // still flagged dirty). Leave the row dirty; the next
        // authenticated pass re-detects the conflict with the modal wired.
        console.warn('[sync] conflict for', note.id, 'left dirty (no handler)');
      }
    };
    if (body === null) {
      reportConflict();
      return;
    }

    // Two sides can each leave a schedule that holds while their merge does
    // not (an end day kept from one side before a day moved on the other);
    // the merge keeps what holds. Spec: docs/internal/specs/calendar-pillar-spec.md (section 4.2)
    const merged: NoteFields = { ...rest, body, trackers: normalizeSchedule(rest.trackers, rest.type) };
    const editedAt = mergedEditedAt(local, server, merged);
    // A server copy that lost the flag to an older writer is not "the
    // same" as an archived merge: it is written, so the flag is restated.
    const serverLostArchive = serverPayload.archived === undefined && merged.archived;
    if (fieldsEqual(merged, serverFields) && !serverLostArchive && !editStampMoves(editedAt, serverPayload.editedAt)) {
      // Everything this device changed, its edit date included, is already
      // on the server, or yielded to a later change of the same field: the
      // server's generation is the result, so record it as synced without
      // a write.
      const base = buildSyncBase(serverFields, existing.nonce, existing.updated_at);
      // Step 3: synced at the server's generation, its next write can land.
      missedRows.delete(note.id);
      let landed = false;
      await db.transaction('rw', db.notes, db.replacedCopies, async () => {
        const current = await db.notes.get(note.id);
        if (current && unchangedSince(current, note) && (!bodyAutoMerged || (mayMerge() && ownsLocalData(pubkey)))) {
          // A line merge replaces this device's text: it stays 30 days in
          // the note's replaced copies first.
          if (bodyAutoMerged && current.body !== serverFields.body) await keepCurrentText(current);
          landed = bodyAutoMerged;
          await db.notes.update(note.id, {
            ...localPatchOf(serverFields),
            editedAt,
            dirty: 0,
            updatedAt: existing.updated_at,
            syncedNonce: existing.nonce,
            syncBase: base,
          });
          if (serverFields.pinProtected) await markCopiesPinProtected([note.id]);
        } else if (bodyAutoMerged && current && current.deleted === 0 && note.syncedNonce && current.syncedNonce === note.syncedNonce && ownsLocalData(pubkey)) {
          await keepAsMergeBase(note.syncedNonce, serverFields.body);
          if (serverFields.pinProtected) await markCopiesPinProtected([note.id]);
        }
      });
      if (landed) ctx.inputs.onBodyMerged?.(note.id);
      return;
    }

    // Stamped past both sides it merges: a peer pull skips a row older
    // than the copy it holds, so a merge stamped by a clock running
    // behind would never reach the devices holding the version it
    // replaces.
    const mergedAt = nextStamp(laterStamp(note.updatedAt, existing.updated_at));
    const keepUnknown = archiveUnknownOf(note) && serverPayload.archived === undefined && !merged.archived;
    const { ciphertext: mergedCt, nonce: mergedNonceBytes } = encryptNote(
      { ...merged, ...(keepUnknown ? { archived: undefined } : {}), editedAt },
      encryptionKey,
      { id: note.id, kind: 'note', at: mergedAt },
    );
    const mergedNonce = bytesToBase64(mergedNonceBytes);
    const mergedB64 = bytesToBase64(mergedCt);
    // A line merge too large to store is no merge: the dialog decides, as it
    // did before the merge, in either mode.
    if (bodyAutoMerged && mergedB64.length > NOTE_MAX_STORED_BYTES) {
      reportConflict();
      return;
    }
    // Read before the put, as the per-note write does.
    const mergedEpochColumn = keyEpochColumn();
    // Step 3: the merge is a version like any other, held to the size rule
    // (our server's check never sees it) and put before its row names it.
    if (step3) {
      if (mergedB64.length > NOTE_MAX_STORED_BYTES) {
        if (onPushError) onPushError(note.id, NOTE_TOO_LARGE_MSG);
        return;
      }
      if (!(await putFirst(ctx, note.id, mergedNonce, mergedCt))) return;
    }
    rememberSent(note.id, mergedNonce, note);
    // Conditional on the generation the merge was computed against, plus
    // `.select('id')` to learn whether the write landed: a newer push
    // from another device in the window since the conflict read must not
    // be overwritten, and a trigger-dropped write to a tombstoned row
    // looks exactly like success without it.
    const { data: mergedRows, error: mergeErr, status: mergeStatus } = await supabase
      .from('notes')
      .update({
        ...(step3 ? { in_storage: true } : { ciphertext: mergedB64 }),
        nonce: mergedNonce,
        updated_at: mergedAt,
        ...mergedEpochColumn,
        ...clientBindColumn(),
      })
      .eq('id', note.id)
      .eq('user_pubkey', pubkey)
      .eq('nonce', existing.nonce)
      .select(step3 ? 'id, changed_at' : 'id');
    if (step3) {
      // Landed, the server's version is superseded; refused for sure or
      // matched by no row, the merge's own is no row's.
      if (!mergeErr && mergedRows && mergedRows.length > 0) unname(ctx, note.id, existing.nonce);
      else if (!mergeErr || step3.refusedForSure(mergeErr)) unname(ctx, note.id, mergedNonce);
    }
    if (!mergeErr && mergedRows && mergedRows.length > 0) {
      if (rollback) recordSyncFault({ step: 'push', code: 'rollback', ref: note.id });
      missedRows.delete(note.id);
      const base = buildSyncBase(merged, mergedNonce, mergedAt);
      let landed = false;
      await db.transaction('rw', db.notes, db.replacedCopies, async () => {
        const current = await db.notes.get(note.id);
        // Every merged field lands locally: the row is about to match the
        // server's stamp and nonce, so the next pull skips it as its own
        // echo, and a field left stale here would stay stale for good. An
        // edit made while the merge was in flight sits on a copy that
        // never held the other side's changes, so that row is left as it
        // is, and the next pass merges it against this generation.
        if (current && unchangedSince(current, note) && (!bodyAutoMerged || (mayMerge() && ownsLocalData(pubkey)))) {
          if (bodyAutoMerged && current.body !== merged.body) await keepCurrentText(current);
          landed = bodyAutoMerged;
          await db.notes.update(note.id, {
            ...localPatchOf(merged),
            editedAt,
            dirty: 0,
            updatedAt: mergedAt,
            syncedNonce: mergedNonce,
            syncBase: base,
          });
          if (merged.pinProtected) await markCopiesPinProtected([note.id]);
        } else if (bodyAutoMerged && current && current.deleted === 0 && note.syncedNonce && current.syncedNonce === note.syncedNonce && ownsLocalData(pubkey)) {
          // The row keeps the generation it pushed over: its next push misses
          // the merge that landed and merges again, never overwrites it.
          await keepAsMergeBase(note.syncedNonce, merged.body);
          if (merged.pinProtected) await markCopiesPinProtected([note.id]);
        }
      });
      if (landed) ctx.inputs.onBodyMerged?.(note.id);
      ctx.state.pushedCount += 1;
      if (step3) {
        const changedAt = (mergedRows[0] as { changed_at?: unknown }).changed_at;
        if (typeof changedAt === 'string' && changedAt.length > 0) {
          await recordVersionListNotes([{ id: note.id, nonce: mergedNonce, keyEpoch: epochOf(mergedEpochColumn.key_epoch), changedAt }]).catch(() => {});
        }
      }
      console.log('[sync] merged note', note.id);
    } else if (isClientBindMissing(mergeErr)) {
      console.warn('[sync] merge sent again next pass without the bind flag for', note.id);
    } else if (mergeErr) {
      if (!isNoteTooLargeError(mergeErr)) recordSyncFault({ step: 'push', status: mergeStatus, code: mergeErr.code || undefined, ref: note.id });
      if (isMfaRefusal(mergeErr)) throw new MfaRequiredError();
      if (isPhraseReplacedRefusal(mergeErr)) throw phraseReplacedStop('write');
      console.error('[sync] auto-merge push failed for', note.id, mergeErr);
      if (onPushError) onPushError(note.id, mergeErr.message ?? 'auto-merge failed');
    } else {
      // 0 rows: the server moved again (or the row was tombstoned)
      // since the conflict read. Stay dirty; the next pass re-runs
      // conflict detection against the newer row.
      console.warn('[sync] auto-merge lost a second race for', note.id);
    }
  } catch (err) {
    if (err instanceof MfaRequiredError || err instanceof PhraseReplacedError) throw err;
    console.error('[sync] conflict resolution failed for', note.id, err);
    recordSyncFault({ step: 'push', code: 'merge', ref: note.id });
    if (onPushError) onPushError(note.id, 'conflict resolution failed');
  }
}
