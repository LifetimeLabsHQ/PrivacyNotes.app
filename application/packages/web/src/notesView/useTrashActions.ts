import i18n from '../i18n';
import { trashRoute, inSection } from '../sectionLock';
import { trashNote, getNote, restoreNote, permanentlyDelete, trashSelection, emptyTrash } from '../notesRepo';
import { gcOnNotesDelete } from '../imageGC';
import type { LocalNote } from '../db';
import type { PinGatePurpose } from '../ProtectedNoteGate';
import type { useTemplates } from '../templates/useTemplates';
import { useState, type RefObject } from 'react';
import type { ImageStore } from '../imageStore';
import type { AttachmentStore } from '../attachmentStore';
import type { View } from '../views';
import type { useShellState } from './useShellState';

/**
 * Move to Trash, restore, and delete for good.
 */
export function useTrashActions(args: {
  taskPort?: import('./useStandalone').TaskPort;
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
    taskPort, notes, isNoteLocked, requestTrash, requestPinGate, refresh, runSync, allNotes, templates, imageStoreRef, attachmentStoreRef,
    refreshStorage, askFirst,
  } = args;
  /** Move to trash (from the 'all' or 'starred' view). */
  async function handleTrash(id: string) {
    // An id the list does not hold is an item of a shut section (the command
    // list and Ctrl+Backspace pass the selected id): it is not trashed.
    // Read-only guards deletion as well as editing. The paths that land
    // here trash without asking first, so a read-only item is routed into
    // the trash modal, which then explains instead of asking.
    const route = trashRoute(notes.find((n) => n.id === id), isNoteLocked);
    if (route === 'none') return;
    // A persona that logins use (or may: some are behind the PIN) always asks
    // first, so the question can say what happens to them; Move to Trash then
    // opens the PIN gate for a gated one.
    if (route !== 'explain' && askFirst?.(id)) {
      requestTrash([id], true);
      return;
    }
    if (route === 'explain') {
      requestTrash([id]);
      return;
    }
    const remove = async () => {
      if (taskPort) {
        if (await taskPort.selection([id], { kind: 'trash' }, async () => { await trashNote(id); return 1; }) === undefined) return;
      } else await trashNote(id);
      await refresh();
      void runSync();
    };
    if (route === 'pin') requestPinGate(remove, 'delete');
    else await remove();
  }

  /** Restore a note from trash. */
  async function handleRestore(id: string) {
    const target = allNotes.find((n) => n.id === id) ?? (await getNote(id));
    if (target?.type === 'template' && !templates.canAddTemplates(1)) return;
    if (taskPort) {
      if (await taskPort.selection([id], { kind: 'restore' }, async () => { await restoreNote(id); return 1; }) === undefined) return;
    } else await restoreNote(id);
    await refresh();
    void runSync();
  }

  /** Permanently delete a single note from the trash. Callers should
      gate this behind DeleteNoteModal - don't call directly from UI. */
  async function handlePermanentlyDelete(id: string) {
    const deleted = await permanentlyDelete(id);
    if (!deleted) taskPort?.toast(i18n.t('shell:standalone.changedSource'));
    await refresh();
    // GC after the write and only for a row it tombstoned: a note a pull
    // restored while the dialog was open keeps its images and files. Awaited
    // before the sync, so the recount after it already leaves them out.
    if (deleted && imageStoreRef.current) {
      await gcOnNotesDelete(imageStoreRef.current, [deleted], attachmentStoreRef.current);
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
  shutViews: ReadonlySet<View>;
  requestPinGate: (action: () => Promise<void>, purpose: PinGatePurpose) => void;
  refresh: () => Promise<LocalNote[]>;
  imageStoreRef: RefObject<ImageStore | null>;
  attachmentStoreRef: RefObject<AttachmentStore | null>;
  runSync: () => Promise<void>;
  refreshStorage: () => Promise<void>;
}) {
  const {
    shell, trashedNotes, shutViews, requestPinGate, refresh, imageStoreRef, attachmentStoreRef, runSync,
    refreshStorage,
  } = args;
  const { setSelectedId } = shell;
  const [selection, setSelection] = useState<{
    rows: Awaited<ReturnType<typeof trashSelection>>;
    approved: ReadonlySet<View>;
  } | null>(null);

  // The count and never-backed-up warning must cover hidden rows without
  // disclosing them before the PIN.
  async function handleEmptyTrash() {
    if (!trashedNotes.length) return;
    const rows = await trashSelection();
    if (!rows.length) return;
    if (shutViews.size && rows.some((n) => inSection(n, shutViews))) {
      requestPinGate(async () => {
        const current = await trashSelection();
        if (current.length) setSelection({ rows: current, approved: new Set(shutViews) });
      }, 'delete');
    } else setSelection({ rows, approved: new Set() });
  }

  async function confirmEmptyTrash() {
    if (!selection) return;
    const confirmed = new Map(selection.rows.map((n) => [n.id, n.updatedAt]));
    if (selection.rows.some((n) => inSection(n, shutViews) && !inSection(n, selection.approved))) {
      requestPinGate(() => emptyTrashNow(confirmed), 'delete');
      return;
    }
    await emptyTrashNow(confirmed);
  }

  async function emptyTrashNow(confirmed: ReadonlyMap<string, string>) {
    const emptied = await emptyTrash(confirmed);
    if (emptied.length !== confirmed.size) shell.flashToast(i18n.t('shell:standalone.changedSource'));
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
  const emptyTrashIds = selection?.rows.map((n) => n.id);
  const closeEmptyTrash = () => setSelection(null);
  return { handleEmptyTrash, confirmEmptyTrash, emptyTrashIds, closeEmptyTrash };
}
