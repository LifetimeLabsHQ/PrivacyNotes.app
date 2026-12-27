/**
 * Y.Doc item, folder, tag, task, bookmark, file-upload, and calendar mutations
 * for `SharedSpaceWorkspace`, keeping the workspace orchestrator slim and under
 * the file-size ceiling.
 */

import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import type { NoteType } from '@notes/shared';
import type { BookmarkDraft } from '../BookmarksList';
import type { CalendarMove } from '../calendarDrag';
import type { CustomPresetId } from '../customPresets';
import type { LocalNote } from '../db';
import { runAfterDraftLeave } from '../editorMergeGuard';
import { buildLinkBody, parseLinkBody } from '../linkBody';
import type { ConvertTarget } from '../noteTypes';
import { noteLinkName } from '../notesViewUtils';
import { dayNumber, scheduleOf, shiftDay, withSchedule } from '../schedule';
import type { TaskItem } from '../tasks';
import type { ContactEdit } from '../useNoteEditing';
import type { VaultItemType } from '../vaultExpiry';
import type { View } from '../views';
import { putSharedBlob } from './collabStore';
import type { EncryptedYjsSession } from './encryptedYjsSession';
import { createCanonicalSharedItem, defaultSharedNoteTypeForView, noteTypeToSharedKind, viewForSharedNoteType } from './sharedSpaceAdapter';
import {
  countSharedBlobRefs,
  createSharedFolder,
  deleteSharedFolder,
  deleteSharedItem,
  deleteSharedTag,
  duplicateSharedItem,
  emptySharedTrash,
  readSharedFields,
  renameSharedFolder,
  renameSharedTag,
  restoreSharedItem,
  sealSharedFile,
  trashSharedItem,
  updateSharedItemMeta,
  writeSharedBody,
  writeSharedField,
} from './sharedSpaceModel';
import { appendSharedXmlTask, toggleSharedXmlTask } from './sharedTaskDoc';

export function useSharedItemActions({
  session,
  spaceName,
  liveMode,
  revokedRef,
  sharedView,
  allowedViews,
  defaultNewType,
  folderFilter,
  selectedId,
  activeNote,
  allNotes,
  notesById,
  t,
  setSharedView,
  setSelectedId,
  setFolderFilter,
  setTagFilter,
  setMobileOpen,
  setCalendarInspecting,
  flashToast,
  onUploadBlob,
  onDeleteBlob,
}: {
  session: EncryptedYjsSession;
  spaceName: string;
  liveMode: boolean;
  revokedRef: MutableRefObject<boolean>;
  sharedView: View;
  allowedViews: ReadonlySet<View>;
  defaultNewType: NoteType;
  folderFilter: string | null;
  selectedId: string | null;
  activeNote: LocalNote | null;
  allNotes: readonly LocalNote[];
  notesById: ReadonlyMap<string, LocalNote>;
  t: TFunction<['collab', 'common', 'editor', 'notes', 'settings', 'security', 'shell']>;
  setSharedView: Dispatch<SetStateAction<View>>;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setFolderFilter: Dispatch<SetStateAction<string | null>>;
  setTagFilter: Dispatch<SetStateAction<string | null>>;
  setMobileOpen: Dispatch<SetStateAction<boolean>>;
  setCalendarInspecting: Dispatch<SetStateAction<boolean>>;
  flashToast: (text: string, tone?: 'info' | 'danger') => void;
  onUploadBlob: (blobId: string, ciphertext: Uint8Array) => Promise<void>;
  onDeleteBlob: (blobId: string) => Promise<void>;
}) {
  const handleCreateFolder = useCallback((name: string, parentId: string | null = null) => {
    if (revokedRef.current) return null;
    const created = createSharedFolder(session.doc, name, parentId);
    setFolderFilter(created.id);
    setTagFilter(null);
    return created.id;
  }, [session, revokedRef, setFolderFilter, setTagFilter]);

  const handleRenameFolder = useCallback((id: string, name: string) => {
    if (!revokedRef.current) renameSharedFolder(session.doc, id, name);
  }, [session, revokedRef]);

  const handleDeleteFolder = useCallback((id: string) => {
    if (revokedRef.current) return;
    deleteSharedFolder(session.doc, id);
    setFolderFilter((cur) => (cur === id ? null : cur));
  }, [session, revokedRef, setFolderFilter]);

  const handleRenameTag = useCallback((oldTag: string, nextTag: string) => {
    if (revokedRef.current) return;
    renameSharedTag(session.doc, oldTag, nextTag);
    setTagFilter((cur) => (cur === oldTag ? nextTag : cur));
  }, [session, revokedRef, setTagFilter]);

  const handleDeleteTag = useCallback((tag: string) => {
    if (revokedRef.current) return;
    deleteSharedTag(session.doc, tag);
    setTagFilter((cur) => (cur === tag ? null : cur));
  }, [session, revokedRef, setTagFilter]);

  const addItem = useCallback((type: NoteType, customPreset?: CustomPresetId, initialDay?: string) => {
    if (revokedRef.current) return;
    runAfterDraftLeave(() => {
      if (revokedRef.current) return;
      const created = createCanonicalSharedItem(session.doc, type, folderFilter, customPreset);
      if (initialDay) {
        updateSharedItemMeta(session.doc, created.id, { trackers: { ...created.trackers, journalDate: initialDay } });
      }
      setSelectedId(created.id);
      if (sharedView === 'calendar') setCalendarInspecting(true);
      setMobileOpen(true);
      if (sharedView === 'trash' || sharedView === 'starred') {
        setSharedView(viewForSharedNoteType(type));
      } else if (sharedView !== 'home') {
        const targetView = viewForSharedNoteType(type);
        if (targetView !== sharedView) setSharedView(targetView);
      }
    });
  }, [session, revokedRef, folderFilter, sharedView, setSelectedId, setCalendarInspecting, setMobileOpen, setSharedView]);

  const handleTitleChange = useCallback((id: string, title: string) => {
    if (!revokedRef.current) updateSharedItemMeta(session.doc, id, { title });
  }, [session, revokedRef]);

  const handleTagsChange = useCallback((id: string, tags: string[]) => {
    if (!revokedRef.current) updateSharedItemMeta(session.doc, id, { tags });
  }, [session, revokedRef]);

  const handleTrackersPatch = useCallback((id: string, patch: Record<string, unknown>) => {
    if (revokedRef.current) return;
    const prev = notesById.get(id)?.trackers as Record<string, unknown> | undefined;
    const merged: Record<string, unknown> = { ...prev };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === null) delete merged[k];
      else merged[k] = v;
    }
    updateSharedItemMeta(session.doc, id, { trackers: merged });
  }, [session, revokedRef, notesById]);

  const handleMoveItemsToFolder = useCallback((ids: string[], folderId: string | null) => {
    if (revokedRef.current) return;
    session.doc.transact(() => {
      for (const id of ids) updateSharedItemMeta(session.doc, id, { folderId });
    });
  }, [session, revokedRef]);

  const handleToggleStarItems = useCallback((ids: string[], starred: boolean) => {
    if (revokedRef.current) return;
    session.doc.transact(() => {
      for (const id of ids) updateSharedItemMeta(session.doc, id, { starred });
    });
  }, [session, revokedRef]);

  const handleToggleLockedItems = useCallback((ids: string[], locked: boolean) => {
    if (revokedRef.current) return;
    session.doc.transact(() => {
      for (const id of ids) updateSharedItemMeta(session.doc, id, { locked });
    });
  }, [session, revokedRef]);

  const handleConvertType = useCallback((id: string, target: ConvertTarget) => {
    if (!revokedRef.current) updateSharedItemMeta(session.doc, id, { kind: noteTypeToSharedKind(target) });
  }, [session, revokedRef]);

  const handleDuplicateItems = useCallback((ids: string[]) => {
    if (revokedRef.current || ids.length === 0) return;
    let lastCreatedId: string | null = null;
    session.doc.transact(() => {
      for (const id of ids) {
        const dup = duplicateSharedItem(session.doc, id);
        if (dup) lastCreatedId = dup.id;
      }
    });
    if (lastCreatedId) {
      if (ids.length === 1) setSelectedId(lastCreatedId);
      flashToast(t('workspace.duplicated', { spaceName }));
    }
  }, [session, revokedRef, setSelectedId, flashToast, t, spaceName]);

  const handleTrashItems = useCallback((ids: string[]) => {
    if (revokedRef.current || ids.length === 0) return;
    session.doc.transact(() => {
      for (const id of ids) trashSharedItem(session.doc, id);
    });
    if (selectedId && ids.includes(selectedId)) {
      setMobileOpen(false);
      setCalendarInspecting(false);
    }
    flashToast(t('workspace.movedToTrash'));
  }, [session, revokedRef, selectedId, setMobileOpen, setCalendarInspecting, flashToast, t]);

  const handleRestoreItems = useCallback((ids: string[]) => {
    if (revokedRef.current || ids.length === 0) return;
    session.doc.transact(() => {
      for (const id of ids) restoreSharedItem(session.doc, id);
    });
    flashToast(t('workspace.restored'));
  }, [session, revokedRef, flashToast, t]);

  const executeDeleteForever = useCallback((ids: string[], emptyAll = false) => {
    if (revokedRef.current) return;
    if (emptyAll) {
      const { orphanedBlobIds } = emptySharedTrash(session.doc);
      for (const bid of orphanedBlobIds) void onDeleteBlob(bid).catch(() => {});
      setMobileOpen(false);
      flashToast(t('workspace.deletedForever'));
      return;
    }
    const candidateBlobs = new Set<string>();
    for (const id of ids) {
      const target = notesById.get(id);
      if (target?.type === 'file') {
        const bid = readSharedFields(session.doc, id).blobId;
        if (bid) candidateBlobs.add(bid);
      }
    }
    session.doc.transact(() => {
      for (const id of ids) deleteSharedItem(session.doc, id);
    });
    for (const bid of candidateBlobs) {
      if (countSharedBlobRefs(session.doc, bid) === 0) void onDeleteBlob(bid).catch(() => {});
    }
    if (selectedId && ids.includes(selectedId)) setMobileOpen(false);
    flashToast(t('workspace.deletedForever'));
  }, [session, revokedRef, notesById, onDeleteBlob, selectedId, setMobileOpen, flashToast, t]);

  const handleBodySave = useCallback((id: string, body: string) => {
    if (!revokedRef.current) writeSharedBody(session.doc, id, body);
  }, [session, revokedRef]);

  const handlePreviewChange = useCallback((id: string, markdown: string) => {
    if (!revokedRef.current) writeSharedBody(session.doc, id, markdown, false);
  }, [session, revokedRef]);

  const handleVaultSave = useCallback(async (id: string, body: string, trackers?: Record<string, unknown>) => {
    if (revokedRef.current) return false;
    session.doc.transact(() => {
      writeSharedBody(session.doc, id, body);
      if (trackers !== undefined) updateSharedItemMeta(session.doc, id, { trackers });
    });
    return true;
  }, [session, revokedRef]);

  const handleContactSave = useCallback(async (id: string, build: ContactEdit) => {
    if (revokedRef.current) return false;
    const current = notesById.get(id);
    if (!current) return false;
    const patch = build(current);
    if (!patch) return false;
    session.doc.transact(() => {
      writeSharedBody(session.doc, id, patch.body);
      if (patch.title !== undefined) updateSharedItemMeta(session.doc, id, { title: patch.title });
    });
    return true;
  }, [session, revokedRef, notesById]);

  const handleToggleTask = useCallback((task: TaskItem, checked: boolean) => {
    if (!revokedRef.current) {
      toggleSharedXmlTask(session.doc, task.noteId, { lineIdx: task.lineIdx, text: task.text, checked });
    }
  }, [session, revokedRef]);

  const handleAddQuickTask = useCallback((text: string) => {
    if (revokedRef.current || !text.trim()) return;
    let targetId = activeNote?.type === 'task' ? activeNote.id : allNotes.find((n) => n.type === 'task')?.id;
    if (!targetId) {
      const created = createCanonicalSharedItem(session.doc, 'task', folderFilter);
      updateSharedItemMeta(session.doc, created.id, { title: t('workspace.defaultTaskListTitle') });
      targetId = created.id;
    }
    appendSharedXmlTask(session.doc, targetId, text);
    setSelectedId(targetId);
  }, [revokedRef, activeNote, allNotes, session, folderFilter, t, setSelectedId]);

  const handleAddBookmarkUrl = useCallback((url: string) => {
    if (revokedRef.current) return;
    const created = createCanonicalSharedItem(session.doc, 'link', folderFilter);
    writeSharedBody(session.doc, created.id, buildLinkBody(url));
    setSelectedId(created.id);
    setMobileOpen(true);
  }, [revokedRef, session, folderFilter, setSelectedId, setMobileOpen]);

  const handleSaveDerivedBookmark = useCallback((draft: BookmarkDraft) => {
    if (revokedRef.current) return;
    const created = createCanonicalSharedItem(session.doc, 'link', draft.folderId ?? folderFilter);
    session.doc.transact(() => {
      writeSharedBody(session.doc, created.id, buildLinkBody(draft.url));
      updateSharedItemMeta(session.doc, created.id, {
        ...(draft.name ? { title: draft.name } : {}),
        ...(draft.tags.length > 0 ? { tags: draft.tags } : {}),
      });
    });
  }, [revokedRef, session, folderFilter]);

  const handleCopyBookmarkUrl = useCallback((note: LocalNote) => {
    const url = parseLinkBody(note.body).url;
    if (!url) return;
    void navigator.clipboard?.writeText(url).then(() => flashToast(t('workspace.copiedUrl'))).catch(() => {});
  }, [flashToast, t]);

  const handleCopyNoteLink = useCallback((note: LocalNote) => {
    const name = noteLinkName(note, false);
    if (!name) return;
    void navigator.clipboard?.writeText(`[[${name}]]`).then(() => flashToast(t('workspace.copiedNoteLink'))).catch(() => {});
  }, [flashToast, t]);

  const handleDirectFileUpload = useCallback(async (files: FileList) => {
    if (revokedRef.current || files.length === 0) return;
    let lastId: string | null = null;
    for (const file of Array.from(files)) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const { ciphertext, fileKeyB64 } = sealSharedFile(bytes);
        const blobId = crypto.randomUUID();
        await putSharedBlob(session.spaceId, blobId, ciphertext);
        if (liveMode) await onUploadBlob(blobId, ciphertext);
        const created = createCanonicalSharedItem(session.doc, 'file', folderFilter);
        session.doc.transact(() => {
          updateSharedItemMeta(session.doc, created.id, { title: file.name });
          writeSharedField(session.doc, created.id, 'blobId', blobId);
          writeSharedField(session.doc, created.id, 'fileKeyB64', fileKeyB64);
          writeSharedField(session.doc, created.id, 'fileName', file.name);
          writeSharedField(session.doc, created.id, 'mime', file.type || 'application/octet-stream');
          writeSharedField(session.doc, created.id, 'size', String(bytes.byteLength));
        });
        lastId = created.id;
      } catch (err) {
        flashToast(err instanceof Error ? err.message : t('errors.actionFailed'), 'danger');
      }
    }
    if (lastId) {
      setSelectedId(lastId);
      setMobileOpen(true);
    }
  }, [revokedRef, session, liveMode, onUploadBlob, folderFilter, flashToast, t, setSelectedId, setMobileOpen]);

  const handleCalendarMove = useCallback((move: CalendarMove) => {
    if (revokedRef.current) return;
    const target = notesById.get(move.id);
    if (!target) return;
    const sched = scheduleOf(target.trackers as Record<string, unknown> | undefined, target.type);
    const baseDay = sched?.day ?? move.occurrence;
    if (!baseDay) return;
    const nextDay = shiftDay(baseDay, move.days);
    const nextEnd = sched?.end ? shiftDay(sched.end, move.days) : undefined;
    updateSharedItemMeta(session.doc, target.id, {
      trackers: withSchedule(target.trackers as Record<string, unknown> | undefined, target.type, {
        day: nextDay,
        ...(nextEnd ? { end: nextEnd } : {}),
      }),
    });
  }, [revokedRef, notesById, session]);

  const handleCalendarResize = useCallback((id: string, _occ: string | undefined, end: string) => {
    if (revokedRef.current) return;
    const target = notesById.get(id);
    if (!target) return;
    const sched = scheduleOf(target.trackers as Record<string, unknown> | undefined, target.type);
    if (!sched || dayNumber(end) < dayNumber(sched.day)) return;
    updateSharedItemMeta(session.doc, target.id, {
      trackers: withSchedule(target.trackers as Record<string, unknown> | undefined, target.type, { end }),
    });
  }, [revokedRef, notesById, session]);

  const handleCalendarDrop = useCallback((ids: string[], day: string) => {
    if (revokedRef.current) return;
    session.doc.transact(() => {
      for (const id of ids) {
        const target = notesById.get(id);
        if (!target) continue;
        updateSharedItemMeta(session.doc, target.id, {
          trackers: withSchedule(target.trackers as Record<string, unknown> | undefined, target.type, { day }),
        });
      }
    });
  }, [revokedRef, notesById, session]);

  const handleNewFromList = useCallback(
    (vaultType?: VaultItemType, overrideView?: View, _template?: 'kanban' | 'matrix', customPreset?: CustomPresetId) => {
      if (vaultType) { addItem(vaultType, customPreset); return; }
      addItem(overrideView ? defaultSharedNoteTypeForView(overrideView, allowedViews) : defaultNewType);
    },
    [addItem, allowedViews, defaultNewType],
  );

  return {
    handleCreateFolder,
    handleRenameFolder,
    handleDeleteFolder,
    handleRenameTag,
    handleDeleteTag,
    addItem,
    handleTitleChange,
    handleTagsChange,
    handleTrackersPatch,
    handleMoveItemsToFolder,
    handleToggleStarItems,
    handleToggleLockedItems,
    handleConvertType,
    handleDuplicateItems,
    handleTrashItems,
    handleRestoreItems,
    executeDeleteForever,
    handleBodySave,
    handlePreviewChange,
    handleVaultSave,
    handleContactSave,
    handleToggleTask,
    handleAddQuickTask,
    handleAddBookmarkUrl,
    handleSaveDerivedBookmark,
    handleCopyBookmarkUrl,
    handleCopyNoteLink,
    handleDirectFileUpload,
    handleCalendarMove,
    handleCalendarResize,
    handleCalendarDrop,
    handleNewFromList,
  };
}
