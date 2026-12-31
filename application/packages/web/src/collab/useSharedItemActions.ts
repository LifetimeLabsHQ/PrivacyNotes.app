/**
 * Y.Doc item, folder, tag, task, bookmark, file-upload, and calendar mutations
 * for `SharedSpaceWorkspace`, keeping the workspace orchestrator slim and under
 * the file-size ceiling.
 */

import { useCallback, useLayoutEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import { bytesToBase64, type NoteType } from '@notes/shared';
import { generateSpaceKey } from '@notes/shared/collab';
import { CHUNKED_UPLOAD_THRESHOLD } from '../attachmentStore';
import { validateAttachment } from '../attachmentValidation';
import i18n from '../i18n';
import type { SharedBlobTransport } from './sharedChunkedBlob';
import type { BookmarkDraft } from '../BookmarksList';
import type { CalendarMove } from '../calendarDrag';
import type { CustomPresetId } from '../customPresets';
import type { LocalNote } from '../db';
import { runAfterDraftLeave } from '../editorMergeGuard';
import { buildLinkBody, parseLinkBody } from '../linkBody';
import type { ConvertTarget } from '../noteTypes';
import { entryDayOf, isLocalIsoDay, noteLinkName } from '../notesViewUtils';
import { dayAtNoon } from '../localDate';
import { newJournalTitle } from '../newItem';
import { loadLocalSettings } from '../userSettings';
import { isTemplateTargetType } from '../templates/templateMeta';
import type { useSharedTemplates } from './useSharedTemplates';
import { dayNumber, scheduleOf, shiftDay, withSchedule } from '../schedule';
import type { TaskItem } from '../tasks';
import type { ContactEdit } from '../useNoteEditing';
import type { VaultItemType } from '../vaultExpiry';
import type { View } from '../views';
import { deleteSharedBlob, putSharedBlob } from './collabStore';
import type { EncryptedYjsSession } from './encryptedYjsSession';
import { createCanonicalSharedItem, defaultSharedNoteTypeForView, noteTypeToSharedKind, sharedItemToLocalNote, viewForSharedNoteType } from './sharedSpaceAdapter';
import {
  countSharedBlobRefs,
  createSharedItem,
  createSharedFolder,
  deleteSharedFolder,
  deleteSharedItem,
  deleteSharedMediaEntry,
  preserveSharedFileKey,
  sharedItemBlobIds,
  deleteSharedTag,
  duplicateSharedItem,
  emptySharedTrash,
  listSharedItems,
  readSharedBody,
  readSharedFields,
  renameSharedFolder,
  renameSharedTag,
  restoreSharedItem,
  sealSharedFile,
  trashSharedItem,
  updateSharedItemMeta,
  writeSharedBody,
  writeSharedField,
  type SharedItemMeta,
} from './sharedSpaceModel';
import { appendSharedXmlTask, toggleSharedXmlTask } from './sharedTaskDoc';

export type UploadSharedBlob = (blobId: string, ciphertext: Uint8Array, current: () => boolean) => Promise<void>;
export type DeleteSharedBlob = (blobId: string, reason?: 'unpublished') => Promise<void>;

function retireSharedBlob(session: EncryptedYjsSession, blobId: string, remove: (id: string) => Promise<void>) {
  if (countSharedBlobRefs(session.doc, blobId)) return;
  session.afterDurableWrite(async () => {
    // A peer can restore or duplicate a file while this device awaits its receipt (sharedSpaceIntegrity.test.ts).
    if (!session.canRetireBlob() || countSharedBlobRefs(session.doc, blobId)) return;
    await remove(blobId);
    if (session.canEdit() && !countSharedBlobRefs(session.doc, blobId)) deleteSharedMediaEntry(session.doc, blobId);
  });
}

export async function prepareSharedUpload(
  file: File | Uint8Array, current: () => boolean, upload?: UploadSharedBlob, transport?: SharedBlobTransport,
) {
  const size = file instanceof Uint8Array ? file.byteLength : file.size;
  const validation = validateAttachment({ size }, true);
  if (!validation.ok) throw new Error(validation.error);
  if (!Number.isSafeInteger(size) || size < 1) throw new Error(i18n.t('collab:errors.actionFailed'));
  const blobId = crypto.randomUUID();
  if ((transport || upload) && size > CHUNKED_UPLOAD_THRESHOLD) {
    if (!transport) throw new Error(i18n.t('collab:workspace.errorUploadTicket'));
    const { uploadSharedFormat2 } = await import('./sharedChunkedBlob');
    const key = generateSpaceKey();
    try {
      const source = file instanceof Uint8Array ? new Blob([file as BlobPart]) : file;
      await uploadSharedFormat2(source, blobId, key, transport, { current });
      return { blobId, fileKeyB64: bytesToBase64(key), size, format: 2 as const, ciphertext: undefined };
    } finally {
      key.fill(0);
    }
  }
  const bytes = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer());
  if (!current()) return null;
  const sealed = sealSharedFile(bytes);
  await upload?.(blobId, sealed.ciphertext, current);
  return { ...sealed, blobId, size, format: 1 as const };
}

export function useSharedFileUpload(
  session: EncryptedYjsSession,
  onUploadBlob?: UploadSharedBlob,
  onDeleteBlob?: DeleteSharedBlob,
  itemId?: string,
  readOnly = false,
  blobTransport?: SharedBlobTransport,
) {
  const generation = useRef(0);
  useLayoutEffect(() => () => { generation.current++; }, [session, itemId, readOnly]);

  return useCallback(async (files: File[], folderId: string | null, onError: (err: unknown) => void) => {
    const start = generation.current;
    const { doc } = session;
    const active = () => generation.current === start && !readOnly && session.canEdit();
    const previous = itemId ? readSharedFields(doc, itemId).blobId : undefined;
    const current = () => {
      if (!active()) return false;
      if (!itemId) return !folderId || folderId === '__unfiled__' || doc.getMap('folders').has(folderId);
      const item = doc.getMap<SharedItemMeta>('items').get(itemId);
      return item?.kind === 'file' && !item.deleted && !item.trashed && !item.locked &&
        readSharedFields(doc, itemId).blobId === previous;
    };
    const remove = onDeleteBlob ?? deleteSharedBlob;
    let lastId: string | null = null;
    for (const file of files) {
      if (!current()) return null;
      try {
        const prepared = await prepareSharedUpload(file, current, onUploadBlob, blobTransport);
        if (!prepared) return null;
        const { blobId, fileKeyB64, ciphertext, size, format } = prepared;
        const fields = { blobId, fileKeyB64, fileName: file.name, mime: file.type || 'application/octet-stream', size: String(size), format: String(format) };
        let committed = false;
        try {
          if (!current()) return null;
          if (ciphertext) await putSharedBlob(session.spaceId, blobId, ciphertext);
          if (!current()) return null;
          if (itemId) {
            doc.transact(() => {
              if (previous) preserveSharedFileKey(doc, previous);
              updateSharedItemMeta(doc, itemId, { title: file.name });
              for (const [key, value] of Object.entries(fields)) writeSharedField(doc, itemId, key, value);
            });
            lastId = itemId;
            if (previous) retireSharedBlob(session, previous, remove);
          } else {
            lastId = createSharedItem(doc, { kind: 'file', folderId, title: file.name, fields }).id;
          }
          committed = true;
        } finally {
          // An abandoned upload has never been referenced by a published item.
          if (!committed && !countSharedBlobRefs(doc, blobId)) await remove(blobId, 'unpublished');
        }
      } catch (err) {
        if (current()) onError(err);
      }
    }
    return active() ? lastId : null;
  }, [session, itemId, readOnly, onUploadBlob, onDeleteBlob, blobTransport]);
}

export function useSharedItemActions({
  session,
  spaceName,
  liveMode,
  revokedRef,
  sharedView,
  allowedViews,
  userPickedViewRef,
  defaultNewType,
  applyDefaultTemplateFor,
  queuePendingInit,
  folderFilter,
  selectedId,
  activeNote,
  tagFilter,
  willEvictActive,
  setSearch,
  notesById,
  t,
  setSharedView,
  setSelectedId,
  setFolderFilter,
  setTagFilter,
  setMobileOpen,
  setCalendarInspecting,
  flashToast,
  blobTransport,
  onUploadBlob,
  onDeleteBlob,
}: {
  session: EncryptedYjsSession;
  spaceName: string;
  liveMode: boolean;
  revokedRef: MutableRefObject<boolean>;
  sharedView: View;
  allowedViews: ReadonlySet<View>;
  userPickedViewRef?: MutableRefObject<boolean>;
  defaultNewType: NoteType;
  applyDefaultTemplateFor?: ReturnType<typeof useSharedTemplates>['applyDefaultTemplateFor'];
  queuePendingInit?: ReturnType<typeof useSharedTemplates>['queuePendingInit'];
  folderFilter: string | null;
  selectedId: string | null;
  activeNote: LocalNote | null;
  tagFilter: string | null;
  willEvictActive?: (id: string, patch: Partial<LocalNote>) => boolean;
  setSearch: (value: string) => void;
  notesById: ReadonlyMap<string, LocalNote>;
  t: TFunction<['collab', 'common', 'editor', 'notes', 'settings', 'security', 'shell']>;
  setSharedView: Dispatch<SetStateAction<View>>;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setFolderFilter: Dispatch<SetStateAction<string | null>>;
  setTagFilter: Dispatch<SetStateAction<string | null>>;
  setMobileOpen: Dispatch<SetStateAction<boolean>>;
  setCalendarInspecting: Dispatch<SetStateAction<boolean>>;
  flashToast: (text: string, tone?: 'info' | 'danger', action?: { label: string; onClick: () => void }) => void;
  blobTransport?: SharedBlobTransport;
  onUploadBlob: UploadSharedBlob;
  onDeleteBlob: (blobId: string) => Promise<void>;
}) {
  const canWrite = useCallback(() => !revokedRef.current && session.canEdit(), [revokedRef, session]);

  const handleCreateFolder = useCallback((name: string, parentId: string | null = null, select = true) => {
    if (!canWrite()) return null;
    const created = createSharedFolder(session.doc, name, parentId);
    if (select) {
      setFolderFilter(created.id);
      setTagFilter(null);
    }
    return created.id;
  }, [session, canWrite, setFolderFilter, setTagFilter]);

  const handleRenameFolder = useCallback((id: string, name: string) => {
    if (canWrite()) renameSharedFolder(session.doc, id, name);
  }, [session, canWrite]);

  const handleDeleteFolder = useCallback((id: string, withSubfolders = false) => {
    if (!canWrite()) return;
    deleteSharedFolder(session.doc, id, withSubfolders);
    setFolderFilter((cur) => (cur && cur !== '__unfiled__' && !session.doc.getMap('folders').has(cur) ? null : cur));
  }, [session, canWrite, setFolderFilter]);

  const handleRenameTag = useCallback((oldTag: string, nextTag: string) => {
    if (!canWrite()) return;
    renameSharedTag(session.doc, oldTag, nextTag);
    setTagFilter((cur) => (cur === oldTag ? nextTag : cur));
  }, [session, canWrite, setTagFilter]);

  const handleDeleteTag = useCallback((tag: string) => {
    if (!canWrite()) return;
    deleteSharedTag(session.doc, tag);
    setTagFilter((cur) => (cur === tag ? null : cur));
  }, [session, canWrite, setTagFilter]);

  const addItem = useCallback((type: NoteType, customPreset?: CustomPresetId, initialDay?: string, backfill = false, boardTemplate?: 'kanban' | 'matrix' | 'spreadsheet') => {
    if (!canWrite()) return;
    const open = (id: string) => {
      setSearch('');
      const targetView = viewForSharedNoteType(type);
      let nextView = sharedView;
      if (sharedView === 'trash' || sharedView === 'starred' || (sharedView !== 'home' && targetView !== sharedView)) {
        if (allowedViews.has(targetView)) {
          nextView = targetView;
          if (userPickedViewRef) userPickedViewRef.current = true;
          setSharedView(nextView);
        }
      }
      setSelectedId(id);
      setCalendarInspecting(nextView === 'calendar');
      setMobileOpen(true);
    };
    // Another member may have filled the day while the prompt was open.
    const openExisting = () => {
      if (!backfill) return false;
      const entry = listSharedItems(session.doc).find(item => item.kind === 'journal'
        && entryDayOf(sharedItemToLocalNote(session.doc, item, false)) === initialDay);
      if (!entry) return false;
      setFolderFilter(null);
      setTagFilter(null);
      open(entry.id);
      return true;
    };
    const blank = () => {
      const created = createCanonicalSharedItem(session.doc, type, folderFilter, customPreset, initialDay, boardTemplate);
      if (boardTemplate) {
        const body = readSharedBody(session.doc, created.id);
        if (body) queuePendingInit?.(created.id, body);
      }
      if (tagFilter && tagFilter !== '__untagged__') updateSharedItemMeta(session.doc, created.id, { tags: [tagFilter] });
      open(created.id);
    };
    runAfterDraftLeave(() => {
      if (!canWrite() || openExisting()) return;
      if (!boardTemplate && isTemplateTargetType(type) && applyDefaultTemplateFor?.(type, {
        referenceDate: initialDay ? dayAtNoon(initialDay) : undefined, openExisting,
        onBlankFallback: () => { if (canWrite() && !openExisting()) blank(); },
      }).handled) return;
      blank();
    });
  }, [session, canWrite, folderFilter, tagFilter, sharedView, allowedViews, userPickedViewRef, setSearch, setSelectedId, setCalendarInspecting, setMobileOpen, setSharedView, setFolderFilter, setTagFilter, applyDefaultTemplateFor, queuePendingInit]);

  const handleBackfillDate = (day: string) => {
    if (allowedViews.has('journal') && isLocalIsoDay(day)) addItem('journal', undefined, day, true);
  };

  const handleSetJournalDate = (id: string, day: string) => {
    const item = session.doc.getMap<SharedItemMeta>('items').get(id);
    if (!canWrite() || item?.kind !== 'journal' || item.deleted || item.trashed || item.locked || !isLocalIsoDay(day)) return;
    const oldDay = entryDayOf(sharedItemToLocalNote(session.doc, item, false));
    if (day === oldDay) return;
    const settings = loadLocalSettings();
    const generated = item.title && item.title === newJournalTitle(dayAtNoon(oldDay), settings);
    updateSharedItemMeta(session.doc, id, {
      trackers: { ...item.trackers, journalDate: day },
      ...(generated && { title: newJournalTitle(dayAtNoon(day), settings) }),
    });
  };

  const handleTitleChange = useCallback((id: string, title: string) => {
    if (!canWrite()) return;
    const run = () => { if (canWrite()) updateSharedItemMeta(session.doc, id, { title }); };
    if (willEvictActive?.(id, { title })) runAfterDraftLeave(run);
    else run();
  }, [session, canWrite, willEvictActive]);

  const handleTagsChange = useCallback((id: string, tags: string[]) => {
    if (!canWrite()) return;
    const run = () => { if (canWrite()) updateSharedItemMeta(session.doc, id, { tags }); };
    if (willEvictActive?.(id, { tags })) runAfterDraftLeave(run);
    else run();
  }, [session, canWrite, willEvictActive]);

  const handleBulkTagChange = useCallback((ids: string[], tag: string, mode: 'add' | 'remove', onDone?: () => void) => {
    if (!canWrite() || ids.length === 0) return;
    const lower = tag.toLowerCase();
    const activeId = activeNote?.id ?? selectedId;
    const nextActiveTags = activeNote && ids.includes(activeNote.id)
      ? (mode === 'add'
        ? (activeNote.tags.some((e) => e.toLowerCase() === lower) ? activeNote.tags : [...activeNote.tags, tag])
        : activeNote.tags.filter((e) => e.toLowerCase() !== lower))
      : null;
    const mayEvict = Boolean(activeNote && nextActiveTags && willEvictActive?.(activeNote.id, { tags: nextActiveTags }));
    const apply = () => {
      if (!canWrite()) return;
      if (!mayEvict && activeId && selectedId !== activeId) setSelectedId(activeId);
      session.doc.transact(() => {
        for (const id of ids) {
          const cur = notesById.get(id);
          if (!cur) continue;
          if (mode === 'add') {
            if (!cur.tags.some((e) => e.toLowerCase() === lower)) updateSharedItemMeta(session.doc, id, { tags: [...cur.tags, tag] });
          } else {
            updateSharedItemMeta(session.doc, id, { tags: cur.tags.filter((e) => e.toLowerCase() !== lower) });
          }
        }
      });
      if (ids.length === 1) onDone?.();
    };
    if (mayEvict) { onDone?.(); runAfterDraftLeave(apply); }
    else apply();
  }, [canWrite, activeNote, selectedId, willEvictActive, setSelectedId, session, notesById]);

  const handleTrackersPatch = useCallback((id: string, patch: Record<string, unknown>) => {
    if (!canWrite()) return;
    const prev = notesById.get(id)?.trackers as Record<string, unknown> | undefined;
    const merged: Record<string, unknown> = { ...prev };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === null) delete merged[k];
      else merged[k] = v;
    }
    updateSharedItemMeta(session.doc, id, { trackers: merged });
  }, [session, canWrite, notesById]);

  const handleMoveItemsToFolder = useCallback((ids: string[], folderId: string | null) => {
    if (!canWrite() || ids.length === 0) return;
    const activeId = activeNote?.id ?? selectedId;
    const leavesFilter = Boolean(
      activeId && ids.includes(activeId)
      && (willEvictActive ? willEvictActive(activeId, { folderId })
        : (folderFilter !== null && (folderFilter === '__unfiled__' ? folderId !== null : folderId !== folderFilter))),
    );
    const run = () => {
      if (!canWrite()) return;
      if (!leavesFilter && activeId && selectedId !== activeId) setSelectedId(activeId);
      session.doc.transact(() => {
        for (const id of ids) updateSharedItemMeta(session.doc, id, { folderId });
      });
    };
    if (leavesFilter) runAfterDraftLeave(run);
    else run();
  }, [session, canWrite, activeNote, selectedId, folderFilter, willEvictActive, setSelectedId]);

  const handleToggleStarItems = useCallback((ids: string[], starred: boolean) => {
    if (!canWrite() || ids.length === 0) return;
    const activeId = activeNote?.id ?? selectedId;
    const leavesView = Boolean(
      activeId && ids.includes(activeId)
      && (willEvictActive ? willEvictActive(activeId, { starred: starred ? 1 : 0 }) : (sharedView === 'starred' && !starred)),
    );
    const run = () => {
      if (!canWrite()) return;
      if (!leavesView && activeId && selectedId !== activeId) setSelectedId(activeId);
      session.doc.transact(() => {
        for (const id of ids) updateSharedItemMeta(session.doc, id, { starred });
      });
    };
    if (leavesView) runAfterDraftLeave(run);
    else run();
  }, [session, canWrite, activeNote, selectedId, sharedView, willEvictActive, setSelectedId]);

  const handleToggleLockedItems = useCallback((ids: string[], locked: boolean) => {
    if (!canWrite() || ids.length === 0) return;
    const activeId = activeNote?.id ?? selectedId;
    const hitsActive = Boolean(activeId && ids.includes(activeId) && (locked || willEvictActive?.(activeId, { locked: 0 })));
    const run = () => {
      if (!canWrite()) return;
      if (!hitsActive && activeId && selectedId !== activeId) setSelectedId(activeId);
      session.doc.transact(() => {
        for (const id of ids) updateSharedItemMeta(session.doc, id, { locked });
      });
    };
    if (hitsActive) runAfterDraftLeave(run);
    else run();
  }, [session, canWrite, activeNote, selectedId, willEvictActive, setSelectedId]);

  const handleConvertType = useCallback((id: string, target: ConvertTarget) => {
    if (canWrite()) updateSharedItemMeta(session.doc, id, { kind: noteTypeToSharedKind(target) });
  }, [session, canWrite]);

  const handleDuplicateItems = useCallback((ids: string[]) => {
    if (!canWrite() || ids.length === 0) return;
    const run = () => {
      if (!canWrite()) return;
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
    };
    if (ids.length === 1) runAfterDraftLeave(run);
    else run();
  }, [session, canWrite, setSelectedId, flashToast, t, spaceName]);

  const handleRestoreItems = useCallback((ids: string[]) => {
    if (!canWrite() || ids.length === 0) return;
    session.doc.transact(() => {
      for (const id of ids) restoreSharedItem(session.doc, id);
    });
    flashToast(t('workspace.restored'));
  }, [session, canWrite, flashToast, t]);

  const handleTrashItems = useCallback((ids: string[]) => {
    if (!canWrite() || ids.length === 0) return;
    const activeId = activeNote?.id ?? selectedId;
    const hitsActive = Boolean(activeId && ids.includes(activeId));
    const run = () => {
      if (!canWrite()) return;
      if (!hitsActive && activeId && selectedId !== activeId) setSelectedId(activeId);
      session.doc.transact(() => {
        for (const id of ids) trashSharedItem(session.doc, id);
      });
      if (hitsActive) {
        setMobileOpen(false);
        setCalendarInspecting(false);
      }
      flashToast(t('workspace.movedToTrash'), 'info', {
        label: t('notes:undo'),
        onClick: () => handleRestoreItems(ids),
      });
    };
    if (hitsActive) runAfterDraftLeave(run);
    else run();
  }, [session, canWrite, activeNote, selectedId, setSelectedId, setMobileOpen, setCalendarInspecting, flashToast, handleRestoreItems, t]);

  const executeDeleteForever = useCallback((ids: string[], emptyAll = false) => {
    if (!canWrite()) return;
    if (emptyAll) {
      const { orphanedBlobIds } = emptySharedTrash(session.doc);
      for (const bid of orphanedBlobIds) retireSharedBlob(session, bid, onDeleteBlob);
      setMobileOpen(false);
      flashToast(t('workspace.deletedForever'));
      return;
    }
    const candidateBlobs = new Set<string>();
    for (const id of ids) {
      const item = session.doc.getMap<SharedItemMeta>('items').get(id);
      if (item && !item.deleted) for (const bid of sharedItemBlobIds(session.doc, item)) candidateBlobs.add(bid);
    }
    session.doc.transact(() => {
      for (const id of ids) deleteSharedItem(session.doc, id);
    });
    for (const bid of candidateBlobs) retireSharedBlob(session, bid, onDeleteBlob);
    if (selectedId && ids.includes(selectedId)) setMobileOpen(false);
    flashToast(t('workspace.deletedForever'));
  }, [session, canWrite, onDeleteBlob, selectedId, setMobileOpen, flashToast, t]);

  const handleBodySave = useCallback((id: string, body: string) => {
    if (canWrite()) writeSharedBody(session.doc, id, body);
  }, [session, canWrite]);

  const handlePreviewChange = useCallback((id: string, markdown: string) => {
    if (canWrite()) writeSharedBody(session.doc, id, markdown, false);
  }, [session, canWrite]);

  const handleVaultSave = useCallback(async (id: string, body: string, trackers?: Record<string, unknown>) => {
    if (!canWrite()) return false;
    session.doc.transact(() => {
      writeSharedBody(session.doc, id, body);
      if (trackers !== undefined) updateSharedItemMeta(session.doc, id, { trackers });
    });
    return true;
  }, [session, canWrite]);

  const handleContactSave = useCallback(async (id: string, build: ContactEdit) => {
    if (!canWrite()) return false;
    const current = notesById.get(id);
    if (!current) return false;
    const patch = build(current);
    if (!patch) return false;
    session.doc.transact(() => {
      writeSharedBody(session.doc, id, patch.body);
      if (patch.title !== undefined) updateSharedItemMeta(session.doc, id, { title: patch.title });
    });
    return true;
  }, [session, canWrite, notesById]);

  const handleToggleTask = useCallback((task: TaskItem, checked: boolean) => {
    if (canWrite()) {
      toggleSharedXmlTask(session.doc, task.noteId, { lineIdx: task.lineIdx, text: task.text, checked });
    }
  }, [session, canWrite]);

  const handleAddQuickTask = useCallback((text: string, visible: LocalNote[]) => {
    if (!canWrite() || !text.trim()) return;
    const editable = visible.filter((n) => n.type === 'task' && !n.locked);
    let targetId = editable.find((n) => n.id === activeNote?.id)?.id ?? editable[0]?.id;
    if (!targetId) {
      const tags = tagFilter && tagFilter !== '__untagged__' ? [tagFilter] : [];
      const created = createCanonicalSharedItem(session.doc, 'task', folderFilter);
      updateSharedItemMeta(session.doc, created.id, { title: t('workspace.defaultTaskListTitle'), tags });
      targetId = created.id;
      setSearch('');
    }
    appendSharedXmlTask(session.doc, targetId, text);
    setSelectedId(targetId);
  }, [canWrite, activeNote, session, folderFilter, tagFilter, t, setSelectedId, setSearch]);

  const handleAddBookmarkUrl = useCallback((url: string) => {
    if (!canWrite()) return;
    runAfterDraftLeave(() => {
      if (!canWrite()) return;
      const tags = tagFilter && tagFilter !== '__untagged__' ? [tagFilter] : [];
      let createdId = '';
      session.doc.transact(() => {
        const created = createCanonicalSharedItem(session.doc, 'link', folderFilter);
        createdId = created.id;
        writeSharedBody(session.doc, created.id, buildLinkBody(url));
        if (tags.length > 0) updateSharedItemMeta(session.doc, created.id, { tags });
      });
      setSearch('');
      if (sharedView !== 'home' && sharedView !== 'bookmarks' && allowedViews.has('bookmarks')) {
        if (userPickedViewRef) userPickedViewRef.current = true;
        setSharedView('bookmarks');
      }
      setSelectedId(createdId);
      setCalendarInspecting(false);
      setMobileOpen(true);
    });
  }, [canWrite, session, folderFilter, tagFilter, sharedView, allowedViews, userPickedViewRef, setSearch, setSelectedId, setCalendarInspecting, setMobileOpen, setSharedView]);

  const handleSaveDerivedBookmark = useCallback((draft: BookmarkDraft) => {
    if (!canWrite()) return;
    const created = createCanonicalSharedItem(session.doc, 'link', draft.folderId ?? folderFilter);
    session.doc.transact(() => {
      writeSharedBody(session.doc, created.id, buildLinkBody(draft.url));
      updateSharedItemMeta(session.doc, created.id, {
        ...(draft.name ? { title: draft.name } : {}),
        ...(draft.tags.length > 0 ? { tags: draft.tags } : {}),
      });
    });
  }, [canWrite, session, folderFilter]);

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

  const uploadFiles = useSharedFileUpload(session, liveMode ? onUploadBlob : undefined, onDeleteBlob, undefined, false, blobTransport);
  const handleDirectFileUpload = useCallback(async (files: FileList) => {
    if (!canWrite() || files.length === 0) return;
    const lastId = await uploadFiles(Array.from(files), folderFilter, (err) => {
      flashToast(err instanceof Error ? err.message : t('errors.actionFailed'), 'danger');
    });
    if (lastId && canWrite()) {
      runAfterDraftLeave(() => {
        if (!canWrite()) return;
        setSelectedId(lastId);
        setMobileOpen(true);
      });
    }
  }, [canWrite, uploadFiles, folderFilter, flashToast, t, setSelectedId, setMobileOpen]);

  const handleCalendarMove = useCallback((move: CalendarMove) => {
    if (!canWrite()) return;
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
  }, [canWrite, notesById, session]);

  const handleCalendarResize = useCallback((id: string, _occ: string | undefined, end: string) => {
    if (!canWrite()) return;
    const target = notesById.get(id);
    if (!target) return;
    const sched = scheduleOf(target.trackers as Record<string, unknown> | undefined, target.type);
    if (!sched || dayNumber(end) < dayNumber(sched.day)) return;
    updateSharedItemMeta(session.doc, target.id, {
      trackers: withSchedule(target.trackers as Record<string, unknown> | undefined, target.type, { end }),
    });
  }, [canWrite, notesById, session]);

  const handleCalendarDrop = useCallback((ids: string[], day: string) => {
    if (!canWrite()) return;
    session.doc.transact(() => {
      for (const id of ids) {
        const target = notesById.get(id);
        if (!target) continue;
        updateSharedItemMeta(session.doc, target.id, {
          trackers: withSchedule(target.trackers as Record<string, unknown> | undefined, target.type, { day }),
        });
      }
    });
  }, [canWrite, notesById, session]);

  const handleNewFromList = useCallback(
    (vaultType?: VaultItemType, overrideView?: View, template?: 'kanban' | 'matrix' | 'spreadsheet', customPreset?: CustomPresetId) => {
      if (vaultType) { addItem(vaultType, customPreset); return; }
      addItem(overrideView ? defaultSharedNoteTypeForView(overrideView, allowedViews) : defaultNewType, undefined, undefined, false, template);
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
    handleBackfillDate,
    handleSetJournalDate,
    handleTitleChange,
    handleTagsChange,
    handleBulkTagChange,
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
