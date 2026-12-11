import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { SupabaseClient } from '@notes/shared';
import { db, type LocalNote } from '../db';
import { createNote } from '../notesRepo';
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
  flags: { pinProtected: 0 | 1; locked: 0 | 1; editedAt?: string },
): Promise<LocalNote> {
  return db.transaction('rw', db.notes, async () => {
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
  try {
    if (resolution === 'local') {
      if (keySnapshot.every((b) => b === 0)) {
        // Sign-out already began: the note stays dirty for the next
        // authenticated pass to re-detect.
        console.warn('[conflict] sign-out in progress - keep-mine deferred for', noteId);
        return;
      }
      // The chosen body over the merged rest, pushed over the version
      // the dialog showed (sync.ts pushConflictAnswer), sealed here with
      // the snapshot. The shared crypto arrives through a dynamic import:
      // it is the app's only dynamic import of the shared package, and the
      // bundler's chunk graph forms around it. A build that imports it
      // statically here folds the auth chunk into the entry and grows the
      // entry and NotesView chunks past their budgets.
      const { encryptNote, bytesToBase64 } = await import('@notes/shared');
      await pushConflictAnswer(supabase, pubkey, conflict, (fields, bind) => {
        const { ciphertext, nonce } = encryptNote(fields, keySnapshot, bind);
        return { ciphertext: bytesToBase64(ciphertext), nonce: bytesToBase64(nonce) };
      });
    } else {
      // "Keep both" first captures the freshest local content (buffered
      // keystrokes, else the current row, else the conflict snapshot) so
      // the copy keeps anything typed after the conflict was detected.
      const buffered = editingBodyRef.current.get(noteId);
      const row = await db.notes.get(noteId);
      const freshBody = buffered ?? row?.body ?? localNote.body;
      const freshTitle = row?.title ?? localNote.title;
      // The "Keep both" copy is written in the transaction of the answer,
      // before the answer replaces this device's text (sync.ts
      // writeConflictAnswer): that text was never sent, so a copy written
      // later held it in memory only. The copy holds this device's body,
      // protected and read-only when either side was, and gated like a
      // duplicate of a note behind a closed gate. It is deliberately a
      // BODY fork with no tracker payload: the original already carries
      // both sides' trackers, and copying them would give a journal entry
      // a twin with the same `journalDate` - two entries for one calendar
      // day, which every statistic then has to collapse.
      const keepCopy = resolution === 'both'
        ? async (local: LocalNote) => {
          const suffix = ' (conflict)';
          const dupTitle = (freshTitle || 'Untitled') + suffix;
          const dup = await forkConflictCopy(conflict, local, dupTitle, freshBody);
          if (isNoteLocked({ ...local, pinProtected: dup.pinProtected })) gateCopy(dup.id);
        }
        : undefined;
      const outcome = await writeConflictAnswer(supabase, pubkey, keySnapshot, conflict, resolution, keepCopy);
      if (outcome === 'written') {
        // The editor may still be holding a stale in-flight body for this
        // note in editingBodyRef - if we leave it, the next flush writes
        // it back into React state with dirty=1 and re-pushes it, silently
        // undoing the choice. Clear the buffer and reload from Dexie (same
        // pattern as the history-restore path) so the open editor
        // re-renders the chosen content instead.
        if (selectedId === noteId) {
          editingBodyRef.current.delete(noteId);
        }
        // Order matters: reload state BEFORE bumping the editor key. The
        // bump remounts the editor with whatever body React state holds
        // at that render - bumping first remounted it with the stale
        // local body, and the fresh server body arriving one render
        // later was ignored (Editor treats `value` as initial content).
        await refresh();
        if (selectedId === noteId) {
          setEditorRevision((r) => r + 1);
        }
      }
    }
  } catch (err) {
    console.error('[conflict] resolution failed for', noteId, err);
    // A "Keep both" that could not write its copy wrote nothing: the
    // question stays, and this device's text with the note.
    if (resolution === 'both') keepQuestion = true;
  } finally {
    keySnapshot.fill(0);
    resolvingConflictsRef.current.delete(noteId);
  }
  // Remove from queue.
  if (!keepQuestion) setConflictQueue((q) => q.filter((c) => c.noteId !== noteId));
  await refresh();
}
