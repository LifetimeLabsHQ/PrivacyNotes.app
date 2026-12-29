import { diagnosticWriter } from '../syncDiagnostics';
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
import { currentKeyEpoch, epochOf, keyEpochColumn, KeyEpochUnknown, openWithRing } from '../keyRing';
import { signInStamp, signedOutSince } from '../liveSignIn';
import { isPhraseReplacedRefusal, PhraseReplacedError, phraseReplacedStop, reportPhraseReplaced } from '../phraseReplaced';
import {
  buildSyncBase,
  compareStamps,
  createdStampMoves,
  fieldsEqual,
  editStampMoves,
  fieldsOfLocal,
  fieldsOfPayload,
  fingerprint,
  laterStamp,
  localPatchOf,
  mergedCreatedAt,
  mergedEditedAt,
  mergeNoteFields,
  resolveConflictFields,
  serverCreatedAt,
  serverFieldsOf,
  type MergeSide,
  type NoteFields,
  type SyncBase,
} from '../noteMerge';
import { markCopiesPinProtected, nextStamp } from '../notesRepo';
import { pendingBase, discardAttempt, trackBody } from './pendingBody';
import { isTextMergeableType } from '../noteTypes';
import { normalizeSchedule } from '../schedule';
import { isStandaloneType } from '../tasks/standaloneType';
import { projectRecord, standaloneOf } from '../tasks/standaloneProjection';
import { canonical } from '../trackerTypes';
import { carryAlertId } from '../tasks/standaloneSchedule';
import { isServerWriteBlocked } from '../syncPause';
import { keepCurrentText } from '../replacedCopies';
import { recordUnopenedRows } from '../unopenedRows';
import type { NotesStore } from '../ownStorageUse';
import { addWaiting } from '../waitingVersions';
import { recordVersionListNotes } from '../ownStorageVersionListState';
import { canRecordPush, endPush, pushOwnershipLost } from './pushGuard';
import { isNoteTooLargeError } from './errors';
import { clientBindColumn, isClientBindMissing, missedRows, noteBaseOf, olderThanSynced, rememberSent, sentBack, sentNonces, syncState, withBody, type PassCtx } from './state';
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
  type RemoteRow,
} from './types';
import { fromStore, putFirst, resolveServerModeMismatch, unname } from './ownStorage';

// A local edit or pending delete can keep the same server nonce.
export function stillOpen(conflict: NoteConflict, row: LocalNote | undefined): row is LocalNote {
  const shown = conflict.localNote;
  return row !== undefined && row.deleted === 0 && shown.deleted === 0 && row.dirty !== 0
    && row.syncedNonce === shown.syncedNonce && unchangedSince(row, shown);
}

function answerFields(
  row: LocalNote,
  server: MergeSide,
  choice: 'local' | 'server' | 'both',
  serverCreatedAtValue?: string,
) {
  const local = localSide(row);
  let { fields, sameAsServer } = resolveConflictFields(noteBaseOf(row), local, server, choice);
  if (isStandaloneType(fields.type)) {
    fields = fieldsOfLocal(projectRecord({ ...row, ...localPatchOf(fields) }, true));
    sameAsServer = fieldsEqual(fields, server.fields);
  }
  const createdAt = mergedCreatedAt(noteBaseOf(row), row, { createdAt: serverCreatedAtValue, updatedAt: server.updatedAt });
  const rawEditedAt = mergedEditedAt(local, server, fields);
  const editedAt = compareStamps(createdAt, rawEditedAt) > 0 ? createdAt : rawEditedAt;
  return {
    fields,
    sameAsServer: sameAsServer && !editStampMoves(editedAt, server.editedAt) && !createdStampMoves(createdAt, serverCreatedAtValue),
    editedAt,
    createdAt,
  };
}

function conflictPatch(current: LocalNote, fields: NoteFields) {
  const patch = localPatchOf(fields);
  if (current.type !== 'taskItem' && fields.type !== 'taskItem') return patch;
  const next: LocalNote = { ...current, ...patch, taskAlertId: undefined };
  carryAlertId(next, current.taskAlertId ? current : undefined);
  // Dexie needs an explicit undefined to remove a canceled alert.
  return { ...patch, taskAlertId: next.taskAlertId };
}

function conflictLabels(note: LocalNote, server: NoteFields, fields: string[]) {
  if (!isStandaloneType(note.type) || !fields.includes('body')) return fields;
  const local = standaloneOf(note);
  const other = standaloneOf({ ...note, ...localPatchOf(server) });
  if ((local.kind !== 'task' && local.kind !== 'group') || other.kind !== local.kind) return fields;
  const a = local.value, b = other.value;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const changed = [...keys].filter(key => canonical(Reflect.get(a, key)) !== canonical(Reflect.get(b, key)));
  // The task state and space trackers repeat fields in the body.
  return changed.length ? [...fields.filter(key => key !== 'body' && key !== 'trackers'), ...changed] : fields;
}

type SealedAnswer = { ciphertext: string; nonce: string };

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
  seal: (payload: Omit<NoteFields, 'archived'> & { archived?: boolean; editedAt?: string }, bind: NoteBind) => SealedAnswer | Promise<SealedAnswer>,
  editorUnchanged: () => boolean = () => true,
): Promise<'stale' | 'pushed' | 'not-landed' | 'deferred'> {
  const passEpoch = currentKeyEpoch();
  const signedInAt = signInStamp();
  const generation = syncState.syncGeneration;
  const stillCurrent = () => !syncState.syncSuspended && !syncState.deletingAccount &&
    syncState.syncGeneration === generation && currentKeyEpoch() === passEpoch &&
    ownsLocalData(pubkey) && !signedOutSince(signedInAt);
  if (!stillCurrent()) return 'stale';
  const reportFault = diagnosticWriter(recordSyncFault, pubkey);
  const { noteId } = conflict;
  const serverNonce = conflict.serverRow.nonce;
  const fresh = await db.notes.get(noteId);
  if (!stillCurrent() || !stillOpen(conflict, fresh) || !editorUnchanged()) return 'stale';
  const server: MergeSide = {
    fields: serverFieldsOf(conflict),
    updatedAt: conflict.serverUpdatedAt,
    editedAt: conflict.serverEditedAt,
  };
  const { fields, editedAt, createdAt } = answerFields(fresh, server, 'local', conflict.serverCreatedAt);
  const stamp = nextStamp(laterStamp(fresh.updatedAt, conflict.serverUpdatedAt));
  // Step 3: where the notes are, read as the answer goes. A storage this
  // device cannot reach, or one that does not take the answer, keeps it
  // here as a block does, and the next pass puts it there.
  const { notesStore } = await import('../ownStorageUse');
  if (!stillCurrent()) return 'stale';
  const at = await notesStore(pubkey);
  if (!stillCurrent()) return 'stale';
  const step3 = at.where === 'storage' ? await import('../ownStorageNotes') : null;
  if (!stillCurrent()) return 'stale';
  // Both a deferred choice and a server acknowledgement belong to this
  // vault. Losing it mid-transaction must roll the whole local write back.
  const stale = new Error('Conflict answer expired');
  const saveLocal = async (sent?: string): Promise<'deferred' | 'stale' | 'pushed'> => {
    const kept = await db.transaction('rw', db.notes, db.replacedCopies, async () => {
      const cur = await db.notes.get(noteId);
      if (!stillCurrent()) return false;
      // A later edit stays dirty even when the server accepted the answer.
      if (!stillOpen(conflict, cur) || !editorUnchanged()) return !!sent;
      const now = sent ? { fields, createdAt, editedAt } : answerFields(cur, server, 'local', conflict.serverCreatedAt);
      await db.notes.update(noteId, {
        ...conflictPatch(cur, now.fields),
        createdAt: now.createdAt,
        editedAt: now.editedAt,
        dirty: sent ? 0 : 1,
        updatedAt: sent ? stamp : nextStamp(laterStamp(cur.updatedAt, conflict.serverUpdatedAt)),
        syncedNonce: sent ?? serverNonce,
        syncBase: sent ? buildSyncBase(fields, sent, stamp, createdAt)
          : buildSyncBase(server.fields, serverNonce, conflict.serverUpdatedAt, conflict.serverCreatedAt),
      });
      if (!stillCurrent()) throw stale;
      if (now.fields.pinProtected) await markCopiesPinProtected([noteId]);
      if (!stillCurrent()) throw stale;
      return true;
    }).catch((err: unknown) => {
      if (err === stale) return false;
      throw err;
    });
    if (!kept || !stillCurrent()) return 'stale';
    return sent ? 'pushed' : 'deferred';
  };
  if (isServerWriteBlocked() || at.where === 'unreachable') return saveLocal();
  const leaveOut = archiveUnknownOf(fresh) && conflict.serverArchiveAbsent === true && !fields.archived;
  const { ciphertext, nonce } = await seal({ ...fields, ...(leaveOut ? { archived: undefined } : {}), editedAt }, { id: noteId, kind: 'note', at: stamp });
  if (!stillCurrent() || !editorUnchanged()) return 'stale';
  if (isServerWriteBlocked()) return saveLocal();
  const epochColumn = keyEpochColumn(passEpoch);
  if (step3 && at.where === 'storage') {
    if (ciphertext.length > NOTE_MAX_STORED_BYTES) return 'not-landed';
    const object = step3.versionObject(noteId, nonce);
    const put = object ? await at.objects.put(object, base64ToBytes(ciphertext), () => {
      if (!stillCurrent() || isServerWriteBlocked()) throw stale;
    }).catch(() => null) : null;
    if (!stillCurrent()) return 'stale';
    if (put === 'exists') reportFault({ step: 'bucket', code: 'exists', ref: noteId });
    if (put !== 'created') return saveLocal();
  }
  const latest = await db.notes.get(noteId);
  if (!stillCurrent()) return 'stale';
  if (isServerWriteBlocked()) return saveLocal();
  if (!stillOpen(conflict, latest) || !editorUnchanged()) {
    const name = step3?.versionName(pubkey, noteId, nonce);
    if (step3 && name) await step3.queueNames(supabase, pubkey, [name], 'push', undefined, stillCurrent);
    return 'stale';
  }
  rememberSent(noteId, nonce, fresh);
  // `.select('id')` is how a write that did not land shows: supabase-js
  // reports network and HTTP failures through `error` without throwing, and
  // a write to a row tombstoned while the dialog was open is dropped by the
  // 0034 trigger with zero rows. Either one recorded as synced would strand
  // the kept version on this device under a green check.
  const send = () => {
    const write = supabase
      .from('notes')
      .update({
        ...(step3 ? { in_storage: true } : { ciphertext }),
        nonce,
        created_at: serverCreatedAt({ createdAt, updatedAt: stamp }),
        updated_at: stamp,
        ...epochColumn,
        ...clientBindColumn(),
      })
      .eq('id', noteId)
      .eq('user_pubkey', pubkey)
      .eq('nonce', serverNonce)
      .is('deleted_at', null);
    if (conflict.serverRow.changed_at) write.eq('changed_at', conflict.serverRow.changed_at);
    return write.select(step3 ? 'id, changed_at' : 'id');
  };
  let { data: forced, error: forceErr } = await send();
  if (!stillCurrent()) return 'stale';
  // A refusal over the bind flag's column (missing, or required after all)
  // sets the flag right, and the answer goes once more at once.
  if (isClientBindMissing(forceErr)) {
    if (isServerWriteBlocked()) return saveLocal();
    ({ data: forced, error: forceErr } = await send());
    if (!stillCurrent()) return 'stale';
  }
  if (isPhraseReplacedRefusal(forceErr)) reportPhraseReplaced('write');
  if (step3) {
    // Landed, the version the dialog showed is no row's; refused for sure or
    // matched by no row, the answer's own is not (8.6). A lost answer queues nothing.
    const landed = !forceErr && forced && forced.length > 0;
    const name = landed ? step3.versionName(pubkey, noteId, serverNonce) : !forceErr || step3.refusedForSure(forceErr) ? step3.versionName(pubkey, noteId, nonce) : null;
    if (name && !isServerWriteBlocked()) await step3.queueNames(supabase, pubkey, [name], 'push', undefined, stillCurrent);
    if (!stillCurrent()) return 'stale';
  }
  if (forceErr || !forced || forced.length === 0) {
    console.error('[conflict] keep-mine push did not land for', noteId, forceErr);
    return 'not-landed';
  }
  if (step3) {
    const changedAt = (forced[0] as { changed_at?: unknown }).changed_at;
    if (typeof changedAt === 'string' && changedAt.length > 0) {
      await recordVersionListNotes([{ id: noteId, nonce, keyEpoch: passEpoch, changedAt }], { stillCurrent }).catch(() => {});
      if (!stillCurrent()) return 'stale';
    }
  }
  return saveLocal(nonce);
}

// A pull can pass a newer version while a dirty note waits for an answer.
// Verify the displayed generation first, then commit both local writes together.
export async function writeConflictAnswer(
  supabase: SupabaseClient,
  pubkey: string,
  encryptionKey: Uint8Array,
  conflict: NoteConflict,
  choice: 'server' | 'both',
  keepCopy?: (cur: LocalNote) => Promise<void>,
  editorUnchanged: () => boolean = () => true,
): Promise<'stale' | 'written'> {
  const { noteId } = conflict;
  const server = {
    fields: serverFieldsOf(conflict),
    createdAt: conflict.serverCreatedAt,
    updatedAt: conflict.serverUpdatedAt,
    editedAt: conflict.serverEditedAt,
    nonce: conflict.serverRow.nonce,
  };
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
    if (error || !data || data.deleted_at) return 'stale';
    if (at.where === 'server' && !data.ciphertext) {
      (await import('../ownStorageUse')).resetOwnStorage(pubkey);
      return 'stale';
    }
    const row: ConflictReadRow = data;
    if (data.nonce !== server.nonce || data.updated_at !== server.updatedAt) return 'stale';
    if (conflict.serverRow.created_at !== undefined && data.created_at !== conflict.serverRow.created_at) return 'stale';
    let ct: Uint8Array | null = null;
    if (row.in_storage && at.where === 'storage') {
      const object = (await import('../ownStorageNotes')).versionObject(noteId, data.nonce);
      if (object) ct = await at.objects.get(object).catch(() => null);
    }
    if (!ct && !data.ciphertext) return 'stale';
    const payload = await openConflictNote(() => ownsLocalData(pubkey), noteId, row, encryptionKey, ct);
    if (!payload || checkNoteBind(payload.bind, { id: noteId, kind: 'note', updatedAt: data.updated_at }, data.changed_at) === 'moved'
        || !fieldsEqual(fieldsOfPayload(payload, server.fields.archived), server.fields)
        || data.changed_at !== conflict.serverRow.changed_at
        || epochOf(row.key_epoch) !== epochOf(conflict.serverRow.key_epoch)) return 'stale';
  } catch (err) {
    console.warn('[conflict] could not read the server version for', noteId, err);
    return 'stale';
  }
  const serverBase = buildSyncBase(server.fields, server.nonce, server.updatedAt, server.createdAt);
  const editorMoved = new Error('conflict editor changed');
  const written = await db.transaction('rw', db.notes, db.replacedCopies, async () => {
    const cur = await db.notes.get(noteId);
    if (!stillOpen(conflict, cur) || !editorUnchanged()) return false;
    const { fields, sameAsServer, editedAt, createdAt } = answerFields(cur, server, choice, server.createdAt);
    if (keepCopy) await keepCopy(cur);
    // "Use the other version" writes the server's text over a text this
    // device never sent, so no History version holds it: it goes to the
    // note's replaced copies for 30 days first (beta #197 item 3).
    if (choice === 'server') await keepCurrentText(cur);
    await db.notes.update(noteId, {
      ...conflictPatch(cur, fields),
      createdAt,
      editedAt,
      syncedNonce: server.nonce,
      syncBase: serverBase,
      ...(sameAsServer
        ? { dirty: 0, updatedAt: server.updatedAt }
        : { dirty: 1, updatedAt: nextStamp(laterStamp(cur.updatedAt, server.updatedAt)) }),
    });
    if (fields.pinProtected) await markCopiesPinProtected([noteId]);
    if (!editorUnchanged()) throw editorMoved;
    return true;
  }).catch((err: unknown) => {
    if (err === editorMoved) return false;
    throw err;
  });
  return written ? 'written' : 'stale';
}

/** The server's row as the push's conflict read returns it (CONFLICT_READ). */
type ConflictReadRow = Pick<RemoteRow, 'ciphertext' | 'nonce' | 'created_at' | 'updated_at' | 'deleted_at' | 'changed_at' | 'key_epoch' | 'in_storage'>;

async function openConflictNote(ownsNow: () => boolean, id: string, row: ConflictReadRow, key: Uint8Array, object: Uint8Array | null, kept?: LocalNote) {
  try {
    const ct = object ?? base64ToBytes(row.ciphertext ?? '');
    const nonce = base64ToBytes(row.nonce);
    return openWithRing('sync', key, (k) => decryptNote(ct, nonce, k), epochOf(row.key_epoch), Date.parse(row.changed_at));
  } catch (err) {
    if (err instanceof KeyEpochUnknown) return null;
    if (kept) await moveKeptCopy(ownsNow, kept);
    await recordUnopenedRows({ failed: [{ id, nonce: row.nonce }], settled: [] }, undefined, ownsNow);
    if (kept) return null;
    throw err;
  }
}

// A kept id occupied by an unreadable version cannot be used for the restore.
async function moveKeptCopy(ownsNow: () => boolean, note: LocalNote): Promise<void> {
  await db.transaction('rw', db.notes, async () => {
    const cur = await db.notes.get(note.id);
    if (!cur || cur.deleted || cur.syncedNonce !== KEPT_GENERATION || !unchangedSince(cur, note) || !ownsNow()) return;
    await db.notes.add(copyUnderNewId(cur));
    await db.notes.delete(note.id);
  });
}

/**
 * The push met a server row of a generation this device never synced: merge
 * it field by field, or hand the body to the conflict dialog (pushOne).
 */
export async function resolvePushConflict(ctx: PassCtx, note: LocalNote, existing: ConflictReadRow): Promise<void> {
  const { supabase, pubkey, encryptionKey, onPushError, onConflict, notesAt, objects, step3 } = ctx.inputs;
  const ownsNow = () => canRecordPush(ctx);
  // ── Conflict: the server holds a generation this device never synced ──
  console.warn('[sync] conflict detected for note', note.id);
  // A send-back that missed: the base it wrote knows its stamp, so a true
  // rollback met here is still recorded, by the rollback check below.
  sentBack.delete(note.id);
  try {
    if ((notesAt.where === 'server') && !existing.deleted_at && !existing.ciphertext) {
      const realMode = await resolveServerModeMismatch(ctx);
      if (realMode.where === 'server') {
        await addWaiting([{ id: note.id, nonce: existing.nonce }], ownsNow);
        ctx.state.serverWaitingAdded = true;
      }
      return;
    }
    let existingCt: Uint8Array | null = null;
    if (existing.in_storage) {
      // Step 3: the server's version is the object its nonce names. One the
      // storage does not hold yet, or a storage that did not answer, leaves
      // the note dirty for the next pass, with no merge fault.
      const object = step3?.versionObject(note.id, existing.nonce) ?? null;
      const fetched = object && objects ? await fromStore(ctx, () => objects.get(object)).catch(() => null) : null;
      if (!fetched && !existing.ciphertext) return;
      existingCt = fetched;
    }
    const kept = note.syncedNonce === KEPT_GENERATION ? note : undefined;
    const serverPayload = await openConflictNote(ownsNow, note.id, existing, encryptionKey, existingCt, kept);
    if (!serverPayload || !ownsNow()) return;
    // A payload written for another row is not this note's server version:
    // nothing merges with it, the note stays unsynced here, and the row
    // goes on the list of notes this device cannot open, whose answers
    // settle it ("send this device's copy again" lands over that row).
    if (checkNoteBind(serverPayload.bind, { id: note.id, kind: 'note', updatedAt: existing.updated_at }, existing.changed_at) === 'moved') {
      console.error('[sync] server payload bound to another row for', note.id);
      ctx.inputs.reportFault({ step: 'push', code: 'bind', ref: note.id });
      if (kept) await moveKeptCopy(ownsNow, note);
      await recordUnopenedRows({ failed: [{ id: note.id, nonce: existing.nonce }], settled: [] }, undefined, ownsNow);
      if (kept) return;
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
        if (!current || !unchangedSince(current, note) || !ownsNow()) return;
        await db.notes.add(copyUnderNewId(current));
        await db.notes.update(note.id, {
          ...conflictPatch(current, serverFields),
          createdAt: existing.created_at,
          editedAt: serverPayload.editedAt ?? existing.updated_at,
          dirty: 0,
          updatedAt: existing.updated_at,
          syncedNonce: existing.nonce,
          syncBase: buildSyncBase(serverFields, existing.nonce, existing.updated_at, existing.created_at),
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
    const rollback = !echo && olderThanSynced(noteBaseOf(note), existing.updated_at);
    // Field by field against the version this device last synced: a
    // field only one side changed takes that side, whichever stamp is
    // newer, and only a body both sides changed is left to the user.
    const pending = pendingBase(noteBaseOf(note), existing.nonce, note.body, serverFields.body);
    const effectiveBase = echo ? (echo.base ?? buildSyncBase(serverFields, existing.nonce, existing.updated_at, existing.created_at)) : pending.base;
    const fieldMerge = rollback
      ? { rest: local.fields, body: local.fields.body, fieldConflicts: undefined }
      : mergeNoteFields(effectiveBase, local, server);
    const { rest } = fieldMerge;
    const uncertain = !echo && !rollback && pending.uncertain;
    let body: string | null = uncertain ? null : fieldMerge.body;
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
      if (!ownsNow()) return;
      await db.notes.update(note.id, {
        syncBase: withBody(buildSyncBase(fieldsOfLocal(note), syncedNonce, noteBaseOf(note)?.a, note.createdAt), note),
      });
    };
    if (
      body === null && !fieldMerge.fieldConflicts && !uncertain &&
      !rollback &&
      effectiveBase?.b !== undefined &&
      fingerprint(effectiveBase.b) === effectiveBase.f.body &&
      local.fields.type === server.fields.type &&
      isTextMergeableType(local.fields.type) &&
      isTextMergeableType(rest.type)
    ) {
      const { mergeBodyThreeWay } = await import('../bodyMerge');
      let res;
      try {
        res = mergeBodyThreeWay(effectiveBase.b, local.fields.body, server.fields.body);
      } catch {
        // An unreadable structure stays a conflict. Neither draft can be discarded.
      }
      if (res?.ok) {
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
          ...(fieldMerge.fieldConflicts && { fieldConflicts: conflictLabels(note, serverFields, fieldMerge.fieldConflicts) }),
          serverStarred: serverFields.starred,
          serverTrashed: serverFields.trashed,
          serverLocked: serverFields.locked,
          serverPinProtected: serverFields.pinProtected,
          serverType: serverFields.type,
          serverFolderId: serverFields.folderId,
          serverArchived: serverFields.archived,
          ...(serverPayload.archived === undefined ? { serverArchiveAbsent: true } : {}),
          serverUpdatedAt: existing.updated_at,
          serverCreatedAt: existing.created_at,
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
    // the merge keeps what holds.
    const merged: NoteFields = { ...rest, body, trackers: normalizeSchedule(rest.trackers, rest.type) };
    const createdAt = rollback
      ? note.createdAt
      : mergedCreatedAt(effectiveBase, note, { createdAt: existing.created_at, updatedAt: existing.updated_at });
    const rawEditedAt = mergedEditedAt(local, server, merged);
    const editedAt = compareStamps(createdAt, rawEditedAt) > 0 ? createdAt : rawEditedAt;
    const recordMerge = (fields: NoteFields, base: SyncBase, updatedAt: string, createdAt: string) =>
      db.transaction('rw', db.notes, db.replacedCopies, async () => {
        const current = await db.notes.get(note.id);
        // The next pull skips our echo, so every merged field must land here.
        // A concurrent edit never saw the other side's changes and must merge again.
        if (!ownsNow()) return;
        if (current && unchangedSince(current, note) && (!bodyAutoMerged || mayMerge())) {
          // A line merge replaces this device's text. Keep it for 30 days first.
          if (bodyAutoMerged && current.body !== fields.body) await keepCurrentText(current);
          if (!ownsNow()) return;
          await db.notes.update(note.id, {
            ...conflictPatch(current, fields),
            createdAt,
            editedAt,
            dirty: 0,
            updatedAt,
            syncedNonce: base.n,
            syncBase: base,
          });
          if (fields.pinProtected) await markCopiesPinProtected([note.id]);
          return bodyAutoMerged;
        } else if (current && (bodyAutoMerged || current.body !== note.body) && current.deleted === 0 && note.syncedNonce && current.syncedNonce === note.syncedNonce && ownsNow()) {
          // Keep the original generation so the next push misses the merge
          // that landed and merges again instead of overwriting it.
          await keepAsMergeBase(note.syncedNonce, fields.body);
          if (fields.pinProtected) await markCopiesPinProtected([note.id]);
        }
      });

    // A server copy that lost the flag to an older writer is not "the
    // same" as an archived merge: it is written, so the flag is restated.
    const serverLostArchive = serverPayload.archived === undefined && merged.archived;
    if (
      fieldsEqual(merged, serverFields)
      && !serverLostArchive
      && !editStampMoves(editedAt, serverPayload.editedAt)
      && !createdStampMoves(createdAt, existing.created_at)
    ) {
      // Everything this device changed, its edit and creation dates included,
      // is already on the server, or yielded to a later change of the same
      // field: the server's generation is the result, so record it as synced
      // without a write.
      const base = buildSyncBase(serverFields, existing.nonce, existing.updated_at, existing.created_at);
      // Step 3: synced at the server's generation, its next write can land.
      missedRows.delete(note.id);
      const landed = await recordMerge(serverFields, base, existing.updated_at, existing.created_at);
      if (!ownsNow()) return;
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
    const mergedEpochColumn = keyEpochColumn(ctx.inputs.passEpoch);
    if (await pushOwnershipLost(ctx)) {
      endPush(ctx, 'merge', [note.id]);
      return;
    }
    // Step 3: the merge is a version like any other, held to the size rule
    // (our server's check never sees it) and put before its row names it.
    if (step3) {
      if (mergedB64.length > NOTE_MAX_STORED_BYTES) {
        if (onPushError) onPushError(note.id, NOTE_TOO_LARGE_MSG);
        return;
      }
      if (!(await putFirst(ctx, note.id, mergedNonce, mergedCt))) return;
      if (await pushOwnershipLost(ctx)) {
        unname(ctx, note.id, mergedNonce);
        endPush(ctx, 'merge', [note.id]);
        return;
      }
    }
    rememberSent(note.id, mergedNonce, note);
    // Conditional on the generation the merge was computed against, plus
    // `.select('id')` to learn whether the write landed: a newer push
    // from another device in the window since the conflict read must not
    // be overwritten, and a trigger-dropped write to a tombstoned row
    // looks exactly like success without it.
    if (!(await trackBody(ctx, note, mergedNonce, merged.body))) return;
    const { data: mergedRows, error: mergeErr, status: mergeStatus } = await supabase
      .from('notes')
      .update({
        ...(step3 ? { in_storage: true } : { ciphertext: mergedB64 }),
        nonce: mergedNonce,
        created_at: serverCreatedAt({ createdAt, updatedAt: mergedAt }),
        updated_at: mergedAt,
        ...mergedEpochColumn,
        ...clientBindColumn(),
      })
      .eq('id', note.id)
      .eq('user_pubkey', pubkey)
      .eq('nonce', existing.nonce)
      .select(step3 ? 'id, changed_at' : 'id');
    if (mergeErr ? mergeErr.code : mergedRows?.length === 0) await discardAttempt(ctx, note, mergedNonce);
    if (step3) {
      // Landed, the server's version is superseded; refused for sure or
      // matched by no row, the merge's own is no row's.
      if (!mergeErr && mergedRows && mergedRows.length > 0) unname(ctx, note.id, existing.nonce);
      else if (!mergeErr || step3.refusedForSure(mergeErr)) unname(ctx, note.id, mergedNonce);
    }
    if (!mergeErr && mergedRows && mergedRows.length > 0) {
      if (!ownsNow()) return;
      if (rollback) ctx.inputs.reportFault({ step: 'push', code: 'rollback', ref: note.id });
      missedRows.delete(note.id);
      const base = buildSyncBase(merged, mergedNonce, mergedAt, createdAt);
      const landed = await recordMerge(merged, base, mergedAt, createdAt);
      if (!ownsNow()) return;
      if (landed) ctx.inputs.onBodyMerged?.(note.id);
      ctx.state.pushedCount += 1;
      if (step3) {
        const changedAt = (mergedRows[0] as { changed_at?: unknown }).changed_at;
        if (typeof changedAt === 'string' && changedAt.length > 0) {
          await recordVersionListNotes([{ id: note.id, nonce: mergedNonce, keyEpoch: epochOf(mergedEpochColumn.key_epoch), changedAt }], { stillCurrent: ownsNow }).catch(() => {});
        }
      }
      console.log('[sync] merged note', note.id);
    } else if (isClientBindMissing(mergeErr)) {
      console.warn('[sync] merge sent again next pass without the bind flag for', note.id);
    } else if (mergeErr) {
      if (!isNoteTooLargeError(mergeErr)) ctx.inputs.reportFault({ step: 'push', status: mergeStatus, code: mergeErr.code || undefined, ref: note.id });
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
    ctx.inputs.reportFault({ step: 'push', code: 'merge', ref: note.id });
    if (onPushError) onPushError(note.id, 'conflict resolution failed');
  }
}
