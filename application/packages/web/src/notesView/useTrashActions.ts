import { trashRoute, inSection } from '../sectionLock';
import { trashNote, getNote, restoreNote, permanentlyDelete, emptyTrash } from '../notesRepo';
import { gcOnNoteDelete, gcOnNotesDelete } from '../imageGC';
import type { LocalNote } from '../db';
import type { PinGatePurpose } from '../ProtectedNoteGate';
import type { useTemplates } from '../templates/useTemplates';
import type { RefObject, Dispatch, SetStateAction } from 'react';
import type { ImageStore } from '../imageStore';
import type { AttachmentStore } from '../attachmentStore';
import type { View } from '../views';
import type { useShellState } from './useShellState';

/**
 * Move to Trash, restore, and delete for good.
 */
export function useTrashActions(args: {
  notes: LocalNote[];
  isNoteLocked: (n: LocalNote) => boolean;
  requestTrash: (ids: string[], ask?: boolean) => void;
  requestPinGate: (action: () => Promise<void>, purpose: PinGatePurpose) => void;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  allNotes: LocalNote[];
  templates: ReturnType<typeof useTemplates>;
  imageStoreRef: RefObject<ImageStore | null>;
  attachmentStoreRef: RefObject<AttachmentStore | null>;
  refreshStorage: () => Promise<void>;
  /** An item that must ask before it goes to the trash (a persona that logins use). */
  askFirst?: (id: string) => boolean;
}) {
  const {
    notes, isNoteLocked, requestTrash, requestPinGate, refresh, runSync, allNotes, templates, imageStoreRef, attachmentStoreRef,
    refreshStorage, askFirst,
  } = args;
  /** Move to trash (from the 'all' or 'starred' view). */
  async function handleTrash(id: string) {
    // An id the list does not hold is an item of a shut section (the command
    // list and Ctrl+Backspace pass the selected id): it is not trashed (beta #137).
    // Read-only guards deletion as well as editing. The paths that land
    // here trash without asking first, so a read-only item is routed into
    // the trash modal, which then explains instead of asking.
    const route = trashRoute(notes.find((n) => n.id === id), isNoteLocked);
    if (route === 'none') return;
    // A persona that logins use (or may: some are behind the PIN) always asks
    // first, so the question can say what happens to them; Move to Trash then
    // opens the PIN gate for a gated one. Spec: docs/contrib/personas.md (section 6.4)
    if (route !== 'explain' && askFirst?.(id)) {
      requestTrash([id], true);
      return;
    }
    if (route === 'explain') {
      requestTrash([id]);
      return;
    }
    if (route === 'pin') {
      requestPinGate(async () => {
        await trashNote(id);
        await refresh();
        void runSync();
      }, 'delete');
      return;
    }
    // The open note leaves with it and the pane stays empty: the
    // auto-select effect sees it trashed (#823).
    await trashNote(id);
    await refresh();
    void runSync();
  }

  /** Restore a note from trash. */
  async function handleRestore(id: string) {
    const target = allNotes.find((n) => n.id === id) ?? (await getNote(id));
    if (target?.type === 'template' && !templates.canAddTemplates(1)) return;
    await restoreNote(id);
    await refresh();
    void runSync();
  }

  /** Permanently delete a single note from the trash. Callers should
      gate this behind DeleteNoteModal - don't call directly from UI. */
  async function handlePermanentlyDelete(id: string) {
    const deleted = await permanentlyDelete(id);
    await refresh();
    // GC after the write and only for a row it tombstoned: a note a pull
    // restored while the dialog was open keeps its images and files. Awaited
    // before the sync, so the recount after it already leaves them out.
    if (deleted && imageStoreRef.current) {
      await gcOnNoteDelete(imageStoreRef.current, deleted.body, id, attachmentStoreRef.current);
    }
    // Sync deletes to server, recalculate stale counters, then refresh quota.
    runSync().then(refreshStorage);
  }
  return { handleTrash, handleRestore, handlePermanentlyDelete };
}

/**
 * Empty the Trash: the ask, the confirm, and the delete.
 */
export function useEmptyTrash(args: {
  shell: ReturnType<typeof useShellState>;
  trashedNotes: LocalNote[];
  setShowEmptyTrashModal: Dispatch<SetStateAction<boolean>>;
  shutViews: ReadonlySet<View>;
  requestPinGate: (action: () => Promise<void>, purpose: PinGatePurpose) => void;
  refresh: () => Promise<LocalNote[]>;
  imageStoreRef: RefObject<ImageStore | null>;
  attachmentStoreRef: RefObject<AttachmentStore | null>;
  runSync: () => Promise<void>;
  refreshStorage: () => Promise<void>;
}) {
  const {
    shell, trashedNotes, setShowEmptyTrashModal, shutViews, requestPinGate, refresh, imageStoreRef, attachmentStoreRef, runSync,
    refreshStorage,
  } = args;
  const { allNotes, setSelectedId } = shell;
  function handleEmptyTrash() {
    if (trashedNotes.length === 0) return;
    setShowEmptyTrashModal(true);
  }

  /** Empty Trash removes every trashed row, the ones a shut section keeps
   *  out of sight too, so it asks for the PIN first when such rows exist.
   *  Spec: docs/internal/specs/section-lock.md (section 8) */
  async function confirmEmptyTrash() {
    const hidden = shutViews.size > 0
      && allNotes.some((n) => n.trashed === 1 && n.deleted === 0 && inSection(n, shutViews));
    if (hidden) {
      requestPinGate(emptyTrashNow, 'delete');
      return;
    }
    await emptyTrashNow();
  }

  async function emptyTrashNow() {
    const emptied = await emptyTrash();
    setSelectedId(null);
    await refresh();
    // GC the blobs of the rows emptyTrash actually tombstoned, never the
    // rendered list, which can still show a note a pull has restored. One
    // batch call, so a blob shared by two of them cannot hide behind its
    // batch-mate in the reference check. Awaited before the sync, so the
    // recount after it already leaves them out.
    if (imageStoreRef.current && emptied.length > 0) {
      await gcOnNotesDelete(imageStoreRef.current, emptied, attachmentStoreRef.current);
    }
    // Sync deletes to server, recalculate stale counters, then refresh quota.
    runSync().then(refreshStorage);
  }
  return { handleEmptyTrash, confirmEmptyTrash };
}
