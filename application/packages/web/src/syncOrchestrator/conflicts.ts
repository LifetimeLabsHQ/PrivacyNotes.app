import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { SupabaseClient } from '@notes/shared';
import { db, type LocalNote } from '../db';
import { hasPendingEditorSave } from '../editorMergeGuard';
import { isRingKey } from '../keyRing';
import { createNote } from '../notesRepo';
import { newRow } from '../notesRepo/writeCore';
import { writeRecord } from '../tasks/recordCommand';
import { CONFLICT_SUFFIX, projectRecord, taskCopyTitle } from '../tasks/standaloneProjection';
import { isStandaloneType } from '../tasks/standaloneType';
import { TaskError } from '../tasks/taskError';
import { pushConflictAnswer, writeConflictAnswer, type NoteConflict } from '../sync';

/**
 * The "Keep both" copy of a conflicted note: the local title and body as a
 * new note, carrying the protection and the read-only flag of either side.
 * The flags are written in the same transaction as the row, so no sync pass
 * can push the copy unprotected, and its list row never shows the body a
 * protected note keeps behind the PIN. The copy holds the local version's
 * text, so it keeps that version's "last edited" date. Tested in
 */
export async function forkConflictCopy(
  conflict: NoteConflict,
  local: LocalNote,
  title: string,
  body: string,
): Promise<LocalNote> {
  return forkCopy(conflict.localNote, title, body, {
    pinProtected: local.pinProtected === 1 || conflict.serverPinProtected ? 1 : 0,
    locked: local.locked === 1 || conflict.serverLocked ? 1 : 0,
    editedAt: local.editedAt ?? local.updatedAt,
    ...(conflict.fieldConflicts && { trackers: local.trackers }),
  });
}

/**
 * The copy that keeps the text of an editor whose row was rewritten under it
 * (#497): a "Keep both" copy of that row, holding the editor's text, written
 * now, so it carries this moment as its "last edited" date. It keeps the
 * row's protection but is never read-only, because the stale editor's later
 * saves go into it until its remount lands.
 */
export async function forkStaleEditorCopy(row: LocalNote, title: string, body: string): Promise<LocalNote> {
  return forkCopy(row, title, body, { pinProtected: row.pinProtected === 1 ? 1 : 0, locked: 0 });
}

async function forkCopy(
  source: LocalNote,
  title: string,
  body: string,
  flags: { pinProtected: 0 | 1; locked: 0 | 1; editedAt?: string; trackers?: LocalNote['trackers'] },
): Promise<LocalNote> {
  return db.transaction('rw', db.notes, async () => {
    if (isStandaloneType(source.type)) {
      const original = projectRecord(source, true);
      const row = newRow(taskCopyTitle(original.title, title), body, source.tags, !!source.starred, source.type, source.folderId);
      return writeRecord({ ...row, ...flags, archived: source.archived, trashed: source.trashed }, true);
    }
    // In the source's folder: with none, a copy of a Work note showed only
    // under Personal.
    const copy = await createNote(title, body, source.tags, source.starred === 1, source.type ?? 'note', source.folderId ?? null, { counted: false });
    await db.notes.update(copy.id, flags);
    return { ...copy, ...flags };
  });
}

export async function resolveQueuedConflict(
  {
    supabase,
    pubkey,
    encryptionKey,
    resolvingConflictsRef,
    editingBodyRef,
    selectedId,
    isNoteLocked,
    gateCopy,
    refresh,
    setEditorRevision,
    setConflictQueue,
    retryConflict,
  }: {
    supabase: SupabaseClient;
    pubkey: string;
    encryptionKey: Uint8Array;
    resolvingConflictsRef: MutableRefObject<Set<string>>;
    editingBodyRef: { readonly current: Map<string, string> };
    selectedId: string | null;
    isNoteLocked: (n: LocalNote) => boolean;
    gateCopy: (id: string) => void;
    refresh: () => Promise<LocalNote[]>;
    setEditorRevision: Dispatch<SetStateAction<number>>;
    retryConflict?: () => void;
    setConflictQueue: Dispatch<SetStateAction<NoteConflict[]>>;
  },
  conflict: NoteConflict,
  resolution: 'local' | 'server' | 'both',
): Promise<void> {
  const { noteId, localNote } = conflict;
  // One decision per conflict: a double click, or a second button pressed
  // while the first answer is still in flight, must not run a second,
  // contradictory resolution over the first. The guard clears when the
  // first decision finishes, by which point the conflict has left the
  // queue and the modal is gone.
  if (resolvingConflictsRef.current.has(noteId)) return;
  resolvingConflictsRef.current.add(noteId);
  // Snapshot the key synchronously, before any await: signOut zeroes
  // auth.encryptionKey in place, and encrypting with a zeroed key pushes
  // undecryptable ciphertext the server accepts as valid. (Sync passes
  // carry their own key copy for the same reason - see sync.ts.)
  const keySnapshot = new Uint8Array(encryptionKey);
  let keepQuestion = false;
  let retry = false;
  const editorUnchanged = () =>
    !hasPendingEditorSave(noteId) && (editingBodyRef.current.get(noteId) ?? localNote.body) === localNote.body;
  try {
    if (!editorUnchanged()) {
      retry = true;
    } else if (resolution === 'local') {
      if (keySnapshot.every((b) => b === 0) || isRingKey('sync', keySnapshot)) return;
      // Enter the push synchronously so its epoch and session belong to this
      // snapshot. Keep the shared import lazy to preserve the auth chunk split.
      const result = await pushConflictAnswer(supabase, pubkey, conflict, async (fields, bind) => {
        const { encryptNote, bytesToBase64 } = await import('@notes/shared');
        const { ciphertext, nonce } = encryptNote(fields, keySnapshot, bind);
        return { ciphertext: bytesToBase64(ciphertext), nonce: bytesToBase64(nonce) };
      }, editorUnchanged);
      retry = result === 'stale' || result === 'not-landed';
    } else {
      // A competing Vault field needs its own copy. Ordinary body conflicts leave
      // trackers on the original so journal statistics count each day once.
      const keepCopy = resolution === 'both'
        ? async (local: LocalNote) => {
          const dupTitle = (local.title || 'Untitled') + CONFLICT_SUFFIX;
          const dup = await forkConflictCopy(conflict, local, dupTitle, local.body);
          if (isNoteLocked({ ...local, pinProtected: dup.pinProtected })) gateCopy(dup.id);
        }
        : undefined;
      const outcome = await writeConflictAnswer(supabase, pubkey, keySnapshot, conflict, resolution, keepCopy, editorUnchanged);
      retry = outcome === 'stale';
      if (outcome === 'written' && editorUnchanged()) {
        if (selectedId === noteId) editingBodyRef.current.delete(noteId);
        // Order matters: reload state BEFORE bumping the editor key. The
        // bump remounts the editor with whatever body React state holds
        // at that render - bumping first remounted it with the stale
        // local body, and the fresh server body arriving one render
        // later was ignored (Editor treats `value` as initial content).
        await refresh();
        if (selectedId === noteId && editorUnchanged()) {
          setEditorRevision((r) => r + 1);
        }
      }
    }
  } catch (err) {
    console.error('[conflict] resolution failed for', noteId, err);
    // A failed copy or an invalid task version leaves both sides intact.
    // Keep the other choices available.
    if (resolution === 'both' || err instanceof TaskError) keepQuestion = true;
  } finally {
    keySnapshot.fill(0);
    resolvingConflictsRef.current.delete(noteId);
  }
  if (!keepQuestion) setConflictQueue((q) => q.filter((c) => c !== conflict));
  if (retry) retryConflict?.();
  await refresh();
}
