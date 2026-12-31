import { useState, useRef, useCallback, useEffect } from 'react';
import type { LocalNote } from './db';
import i18n from './i18n';
import type { View } from './views';
import type { ImageStore } from './imageStore';
import type { AttachmentStore } from './attachmentStore';
import {
  bulkTrash,
  bulkRestore,
  bulkPermanentlyDelete,
  bulkSetStarred,
  bulkSetArchived,
  bulkSetLocked,
  bulkSetPinProtected,
  bulkDuplicate,
  bulkAddTag,
  bulkRemoveTag,
  duplicateNote,
} from './notesRepo';
import { gcOnNotesDelete } from './imageGC';
import { routeItemClick, suppressShiftTextSelection } from './itemList';
export { suppressShiftTextSelection };
import { gateExportAll } from './notesViewUtils';
import type { PinGatePurpose } from './ProtectedNoteGate';

/** File name start of a selection export. */
const SELECTION_FILE_STEM = 'privacynotes-selection';

interface UseMultiSelectArgs {
  taskPort?: import('./notesView/useStandalone').TaskPort;
  flushBeforeLock: (ids: string[]) => Promise<boolean>;
  notes: LocalNote[];
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  view: View;
  selectedTag: string | null;
  /** The open space (Personal or Work); a switch ends the selection. */
  activeSpace: string;
  imageStoreRef: React.RefObject<ImageStore | null>;
  attachmentStoreRef: React.RefObject<AttachmentStore | null>;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
  /** Re-read the storage counters after a bulk destroy. Same chain the
   *  single-note and empty-trash paths run; without it the Trash bar keeps
   *  rendering the pre-delete total until the view is left and re-entered. */
  refreshStorage: () => void;
  handleSelectNote: (id: string) => Promise<void>;
  exportAllMarkdownZip: (notes: LocalNote[], fileStem?: string) => Promise<void>;
  exportAllHtmlZip: (notes: LocalNote[], fileStem?: string) => Promise<void>;
  exportAllDocxZip: (notes: LocalNote[], fileStem?: string) => Promise<void>;
  /** Returns true if the note is currently PIN-locked. */
  isNoteLocked: (n: LocalNote) => boolean;
  /** Whether the note is PIN-protected or in a protected section, open or
   *  not: a readable export of it asks fresh, as the Settings exports do. */
  isItemProtected: (n: LocalNote) => boolean;
  /** Show the PIN modal, worded for `purpose`; runs `action` once the PIN
   *  is verified. */
  requestPinGate: (action: () => Promise<void>, purpose: PinGatePurpose) => void;
  /** Keep a new copy gated until the next unlock (a copy of a gated note). */
  gateCopy: (id: string) => void;
  /** False when the person ticked "Don't ask again": trash without the confirm. */
  confirmTrash: boolean;
  /** Whether a trash request must ask whatever the setting says (a persona
   *  that logins use). */
  mustAskTrash?: (ids: string[]) => boolean;
  /** Gate restoring `count` trashed templates against FREE_TEMPLATE_LIMIT.
   *  Returns false (and opens UpgradeModal) if restoring would exceed the free cap. */
  canAddTemplates?: (count: number) => boolean;
  /** Called when a bulk tag removal rewrote inline `#tags` in a note body so
   *  an open editor remounts with the updated text. */
  onBodyBulkChange?: () => void;
}

/** What the trash modal is asking about: the ids that can move to trash,
 *  and how many of the requested items are read-only and stay where they
 *  are. Empty ids with a non-zero skipped count is the refusal case, where
 *  the modal explains rather than asks. */
type TrashRequest = { ids: string[]; skipped: number; hidden?: number; checked?: boolean };

/** Files tracks individual attachments, so the note order alone cannot select its rows. */
export interface FileSelection {
  selectAll: () => void;
  visibleNoteIds: () => string[];
}

interface UseMultiSelectReturn {
  fileSelectionRef: React.RefObject<FileSelection | null>;
  selectionMode: boolean;
  selectedIds: Set<string>;
  selectionAllStarred: boolean;
  selectionAllArchived: boolean;
  /** True when every item in the selection already carries the flag. The
   *  menus read these to decide which way their toggles go. */
  selectionAllLocked: boolean;
  selectionAllProtected: boolean;
  displayNotesRef: React.MutableRefObject<LocalNote[]>;
  clearSelection: () => void;
  deselectAll: () => void;
  toggleSelected: (id: string) => void;
  rangeSelect: (id: string, order?: readonly string[]) => void;
  selectAllVisible: () => void;
  setTaskOrder: (ids: string[] | null) => void;
  handleRowClick: (e: React.MouseEvent, id: string) => void;
  beginLongPress: (id: string) => void;
  cancelLongPress: () => void;
  bulkTrashPending: TrashRequest | null;
  requestBulkTrash: (checked?: boolean) => void;
  requestTrash: (ids: string[], ask?: boolean) => void;
  executeBulkTrash: () => Promise<void>;
  executeBulkDeleteForever: () => Promise<void>;
  dismissBulkTrash: () => void;
  handleBulkRestore: () => Promise<void>;
  bulkDeletePending: string[] | null;
  requestBulkDelete: () => void;
  executeBulkDelete: () => Promise<void>;
  dismissBulkDelete: () => void;
  handleBulkFavorite: () => Promise<void>;
  handleBulkArchive: () => Promise<void>;
  handleBulkExport: () => Promise<void>;
  handleBulkAddTag: (tag: string) => Promise<number>;
  handleAddTagTo: (ids: string[], tag: string) => Promise<number>;
  handleRemoveTagFrom: (ids: string[], tag: string) => Promise<{ count: number; bodyChanged: boolean }>;
  handleBulkSetLocked: (locked: boolean) => Promise<void>;
  handleBulkSetPinProtected: (pinProtected: boolean) => Promise<void>;
  requestBulkUnprotect: () => void;
  handleBulkDuplicate: (ids?: string[]) => Promise<void>;
  handleBulkExportHtml: () => Promise<void>;
  handleBulkExportDocx: () => Promise<void>;
}

export function useMultiSelect({
  taskPort,
  flushBeforeLock,
  notes,
  selectedId,
  setSelectedId,
  view,
  selectedTag,
  activeSpace,
  imageStoreRef,
  attachmentStoreRef,
  refresh,
  runSync,
  refreshStorage,
  handleSelectNote,
  exportAllMarkdownZip,
  exportAllHtmlZip,
  exportAllDocxZip,
  isNoteLocked,
  isItemProtected,
  requestPinGate,
  gateCopy,
  confirmTrash,
  mustAskTrash,
  canAddTemplates,
  onBodyBulkChange,
}: UseMultiSelectArgs): UseMultiSelectReturn {
  const change: import('./notesView/useStandalone').TaskPort['selection'] = taskPort?.selection ?? ((ids, _action, documents) => documents(ids));
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);

  /** Drop every selected note + turn selection mode off. */
  const clearSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
    setLastSelectedId(null);
  }, []);

  /** Clear all selected IDs but stay in selection mode. */
  const deselectAll = useCallback(() => {
    setSelectedIds(new Set());
    setLastSelectedId(null);
  }, []);

  /** Toggle one id. Turns selection mode on implicitly when the set
   *  becomes non-empty, off when it drains back to zero. */
  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setSelectionMode(next.size > 0);
      return next;
    });
    setLastSelectedId(id);
  }, []);

  // `displayNotes` is defined below (depends on state declared later).
  // We read it via a ref so the memoized callbacks below always see the
  // current filtered list without refiring their effect deps.
  const displayNotesRef = useRef<LocalNote[]>([]);
  const fileSelectionRef = useRef<FileSelection | null>(null);
  const taskOrder = useRef<string[] | null>(null);
  const setTaskOrder = useCallback((ids: string[] | null) => { taskOrder.current = ids; }, []);

  // Keep a stable ref to handleSelectNote so handleRowClick's useCallback
  // doesn't go stale when selectedId changes. Without this, clicking
  // the previously-selected note after Cancel/deselect would hit the
  // early `id === selectedId` return in the stale closure and silently
  // do nothing.
  const handleSelectNoteRef = useRef(handleSelectNote);
  handleSelectNoteRef.current = handleSelectNote;

  /** Shift-click: select every row from the last-toggled id (or the open item
   *  when not yet selecting) up to `id`, inclusive, additive. Falls back to
   *  toggle when there is no usable anchor in the current order. `order` is the
   *  row order of a pane that draws the items in an order of its own (the
   *  Calendar's agenda, by day); the list's order otherwise. */
  const rangeSelect = useCallback(
    (id: string, order?: readonly string[]) => {
      const anchor = lastSelectedId ?? (!selectionMode ? selectedId : null);
      if (!anchor || anchor === id) {
        toggleSelected(id);
        return;
      }
      const ids = order ?? taskOrder.current ?? displayNotesRef.current.map((n) => n.id);
      const a = ids.indexOf(anchor);
      const b = ids.indexOf(id);
      if (a < 0 || b < 0) {
        toggleSelected(id);
        return;
      }
      const [from, to] = a < b ? [a, b] : [b, a];
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (let i = from; i <= to; i++) {
          const nid = ids[i];
          if (nid) next.add(nid);
        }
        setSelectionMode(next.size > 0);
        return next;
      });
      setLastSelectedId(id);
    },
    [lastSelectedId, selectionMode, selectedId, toggleSelected]
  );

  const selectAllVisible = useCallback(() => {
    if (fileSelectionRef.current) return fileSelectionRef.current.selectAll();
    const ids = taskOrder.current ?? displayNotesRef.current.map((n) => n.id);
    if (ids.length === 0) {
      if (taskOrder.current) deselectAll();
      return;
    }
    setSelectedIds(new Set(ids));
    setSelectionMode(true);
    setLastSelectedId(ids[ids.length - 1] ?? null);
  }, [deselectAll]);

  /** Touch long-press - enters selection mode on mobile. 500ms is the
   *  iOS standard; shorter feels twitchy, longer feels broken. After a hold
   *  fires, ignore the synthetic click that follows finger lift so selection
   *  stays active instead of immediately toggling the item back off. */
  const longPressTimer = useRef<number | null>(null);
  const longPressFiredAt = useRef(0);
  const cancelLongPress = useCallback(() => {
    if (longPressTimer.current != null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);
  const beginLongPress = useCallback(
    (id: string) => {
      cancelLongPress();
      longPressTimer.current = window.setTimeout(() => {
        longPressFiredAt.current = Date.now();
        toggleSelected(id);
        longPressTimer.current = null;
      }, 500);
    },
    [cancelLongPress, toggleSelected]
  );

  /** The one place row clicks route through. Decides whether the click
   *  is a navigation (open the note) or a selection gesture based on
   *  modifiers + current selectionMode. */
  const handleRowClick = useCallback(
    (e: React.MouseEvent, id: string) => {
      if (Date.now() - longPressFiredAt.current < 500) {
        e.preventDefault();
        return;
      }
      routeItemClick(e, selectionMode, {
        range: () => rangeSelect(id),
        toggle: () => toggleSelected(id),
        open: () => void handleSelectNoteRef.current(id),
      });
    },
    [selectionMode, rangeSelect, toggleSelected]
  );

  // ── Bulk actions wired to the SelectionToolbar ───────────────────

  // Bulk trash uses the same two-step pattern as bulk delete:
  // requestBulkTrash stores pending IDs, the caller renders a
  // ConfirmModal, and executeBulkTrash runs the actual trash on confirm.
  const [bulkTrashPending, setBulkTrashPending] = useState<TrashRequest | null>(null);

  /** Read-only items never reach the trash, so they are held back here and
   *  counted, which is what lets the modal name how many stayed behind. An id
   *  the list does not hold (an item of a shut section, still selected) is
   *  dropped: its read-only and PIN checks cannot run on it. */
  function splitTrashable(ids: string[]): TrashRequest {
    const listed = ids.filter((id) => notes.some((n) => n.id === id));
    const movable = listed.filter((id) => notes.find((n) => n.id === id)?.locked !== 1);
    return { ids: movable, skipped: listed.length - movable.length };
  }

  /** Ask first, or trash at once when the person turned the question off.
   *  A request where every item is read-only still shows its notice. `ask`
   *  opens the window whatever the setting says, the one way to reach
   *  Delete forever with the question turned off. */
  function askOrTrash(ids: string[], ask = false) {
    const request = splitTrashable(ids);
    if (request.ids.length === 0 && request.skipped === 0) return;
    if (!ask && !confirmTrash && request.ids.length > 0 && !mustAskTrash?.(request.ids)) void trashNow(request.ids);
    else setBulkTrashPending(request);
  }

  function requestBulkTrash(checked = false) {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const filter = new Set(fileSelectionRef.current?.visibleNoteIds() ?? taskOrder.current ?? displayNotesRef.current.map((n) => n.id));
    const request = splitTrashable(ids);
    if (!request.ids.length && !request.skipped) return;
    const hidden = request.ids.filter((id) => !filter.has(id)).length;
    // Files acts on whole items, so ask even when all selected files are visible.
    if (checked === true || hidden || view === 'files') {
      setBulkTrashPending({ ...request, checked: true, hidden });
      return;
    }
    askOrTrash(ids);
  }

  /**
   * Ask about named notes rather than the current selection, so a single
   * note trashed from a menu gets the same question, the same wording and
   * the same PIN gate as a whole selection. One item reads "1 item"
   * through the plural form the modal already carries.
   */
  function requestTrash(ids: string[], ask = false) {
    if (ids.length === 0) return;
    askOrTrash(ids, ask);
  }

  async function executeBulkTrash() {
    const ids = bulkTrashPending?.ids;
    setBulkTrashPending(null);
    if (!ids || ids.length === 0) return;
    await trashNow(ids);
  }

  async function trashNow(ids: string[]) {
    // If any selected notes are protected and currently locked, require PIN first.
    const hasLockedProtected = notes.some((n) => ids.includes(n.id) && n.pinProtected === 1 && isNoteLocked(n));
    const run = async () => {
      if (await change(ids, { kind: 'trash' }, bulkTrash) === undefined) return;
      if (selectedId && ids.includes(selectedId)) setSelectedId(null);
      clearSelection();
      await refresh();
      void runSync();
    };
    if (hasLockedProtected) requestPinGate(run, 'delete');
    else await run();
  }

  /** The Delete window's "Delete forever": the items skip the Trash. They
   *  pass through it inside the same call, because a permanent delete takes
   *  only trashed rows (bulkPermanentlyDelete). */
  async function executeBulkDeleteForever() {
    const ids = bulkTrashPending?.ids;
    setBulkTrashPending(null);
    if (!ids || ids.length === 0) return;
    const run = async () => {
      if (await change(ids, { kind: 'trash' }, bulkTrash) === undefined) return;
      await deleteNow(ids);
    };
    const hasLockedProtected = notes.some((n) => ids.includes(n.id) && n.pinProtected === 1 && isNoteLocked(n));
    if (hasLockedProtected) requestPinGate(run, 'delete');
    else await run();
  }

  function dismissBulkTrash() {
    setBulkTrashPending(null);
  }

  async function handleBulkRestore() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (canAddTemplates) {
      const idSet = new Set(ids);
      const templateCount = notes.filter((n) => idSet.has(n.id) && n.type === 'template').length;
      if (templateCount > 0 && !canAddTemplates(templateCount)) return;
    }
    if (await change(ids, { kind: 'restore' }, bulkRestore) === undefined) return;
    clearSelection();
    await refresh();
    void runSync();
  }

  // Bulk delete uses a two-step pattern: requestBulkDelete stores
  // the pending IDs, the caller renders a ConfirmModal, and
  // executeBulkDelete runs the actual destruction on confirm.
  const [bulkDeletePending, setBulkDeletePending] = useState<string[] | null>(null);

  function requestBulkDelete() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkDeletePending(ids);
  }

  async function executeBulkDelete() {
    const ids = bulkDeletePending;
    setBulkDeletePending(null);
    if (!ids || ids.length === 0) return;
    await deleteNow(ids);
  }

  async function deleteNow(ids: string[]) {
    const deleted = await bulkPermanentlyDelete(ids);
    if (deleted.length < ids.length) taskPort?.toast(i18n.t('shell:standalone.changedSource'));
    if (selectedId && deleted.some(n => n.id === selectedId)) setSelectedId(null);
    clearSelection();
    await refresh();
    // GC after the write and only over the rows it tombstoned: a selected
    // note a pull restored keeps its images and files. One batch call, so a
    // blob shared by two of them cannot hide behind its batch-mate in the
    // reference check. Awaited before the sync, so the recount after it
    // already leaves them out.
    if (imageStoreRef.current && deleted.length > 0) {
      await gcOnNotesDelete(imageStoreRef.current, deleted, attachmentStoreRef.current);
    }
    // Storage counters only settle once the tombstones have reached the
    // server, so this chains off the sync rather than racing it - same
    // ordering as handlePermanentlyDelete and confirmEmptyTrash.
    void runSync().then(refreshStorage);
  }

  async function handleBulkFavorite() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    // If every selected note is already starred → unstar all. Otherwise
    // star all. Mixed sets become "star all" so one click always gives
    // a consistent outcome.
    const picked = notes.filter((n) => selectedIds.has(n.id));
    const allStarred = picked.length > 0 && picked.every((n) => n.starred === 1);
    await change(ids, { kind: 'star', on: !allStarred }, rest => bulkSetStarred(rest, !allStarred));
    await refresh();
    void runSync();
  }

  /** Same rule as the pin: all archived unarchives, anything else archives
   *  all. The items leave the list they sit in, so the selection ends. */
  async function handleBulkArchive() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const picked = notes.filter((n) => selectedIds.has(n.id));
    const allArchived = picked.length > 0 && picked.every((n) => n.archived === 1);
    if (await change(ids, { kind: allArchived ? 'unarchive' : 'archive' }, rest => bulkSetArchived(rest, !allArchived)) === undefined) return;
    clearSelection();
    await refresh();
    void runSync();
  }

  /** A selection holding a protected item leaves the device readable only
   *  after a fresh PIN, even while the PIN window is open: the same rule as
   *  the Settings exports (`gateExportAll`). Tested in */
  // The file of a picked set is named for what it is: the full-backup name
  // made a few notes look like a backup of everything.
  async function exportPicked(picked: LocalNote[], exportZip: (notes: LocalNote[]) => Promise<void>) {
    if (picked.length === 0) return;
    await gateExportAll(exportZip, (n) => isItemProtected(n) || isNoteLocked(n), requestPinGate)(picked);
  }

  async function handleBulkExport() {
    await exportPicked(notes.filter((n) => selectedIds.has(n.id)), (ns) => exportAllMarkdownZip(ns, SELECTION_FILE_STEM));
  }

  async function handleBulkExportHtml() {
    await exportPicked(notes.filter((n) => selectedIds.has(n.id)), (ns) => exportAllHtmlZip(ns, SELECTION_FILE_STEM));
  }

  async function handleBulkExportDocx() {
    await exportPicked(notes.filter((n) => selectedIds.has(n.id)), (ns) => exportAllDocxZip(ns, SELECTION_FILE_STEM));
  }

  async function handleAddTagTo(ids: string[], tag: string): Promise<number> {
    if (ids.length === 0) return 0;
    const count = await change(ids, { kind: 'tag', tag, add: true }, rest => bulkAddTag(rest, tag)) ?? 0;
    await refresh();
    void runSync();
    return count;
  }

  async function handleRemoveTagFrom(
    ids: string[],
    tag: string,
  ): Promise<{ count: number; bodyChanged: boolean }> {
    if (ids.length === 0) return { count: 0, bodyChanged: false };
    let bodyChanged = false;
    const count = await change(ids, { kind: 'tag', tag, add: false }, async rest => {
      const result = await bulkRemoveTag(rest, tag, isNoteLocked);
      bodyChanged = result.bodyChanged;
      return result.count;
    });
    const res = { bodyChanged, count: count ?? 0 };
    await refresh();
    if (res.bodyChanged) onBodyBulkChange?.();
    void runSync();
    return res;
  }

  function handleBulkAddTag(tag: string): Promise<number> {
    return handleAddTagTo(Array.from(selectedIds), tag);
  }

  async function handleBulkSetLocked(locked: boolean) {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (locked && !(await flushBeforeLock(ids))) return;
    await change(ids, { kind: 'lock', on: locked }, rest => bulkSetLocked(rest, locked));
    await refresh();
    void runSync();
  }

  async function handleBulkSetPinProtected(pinProtected: boolean) {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    // A fresh protect gates at once, as the single-note switch does.
    if (pinProtected) for (const id of ids) gateCopy(id);
    await change(ids, { kind: 'protect', on: pinProtected }, rest => bulkSetPinProtected(rest, pinProtected));
    await refresh();
    void runSync();
  }

  /** Taking protection off a whole selection asks for the PIN once, which
   *  is the same bar a single note's remove screen sets. */
  function requestBulkUnprotect() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    requestPinGate(async () => {
      await change(ids, { kind: 'protect', on: false }, rest => bulkSetPinProtected(rest, false));
      await refresh();
      void runSync();
    }, 'unlock');
  }

  /** A copy of a note the PIN guards right now is made one at a time, so it
   *  can be gated the way the single-note Duplicate gates its copy. */
  async function handleBulkDuplicate(ids = Array.from(selectedIds)) {
    if (ids.length === 0 || !(await flushBeforeLock(ids))) return;
    const requested = new Set(ids);
    const gated = new Set(notes.filter((n) => requested.has(n.id) && isNoteLocked(n)).map((n) => n.id));
    async function copyDocuments(rest: string[]) {
      await bulkDuplicate(rest.filter((id) => !gated.has(id)));
      for (const id of rest) {
        if (!gated.has(id)) continue;
        const copy = await duplicateNote(id);
        if (copy) gateCopy(copy.id);
      }
    }
    if (taskPort) {
      if (await taskPort.duplicate(ids, copyDocuments) === null) return;
    } else await copyDocuments(ids);
    clearSelection();
    await refresh();
    void runSync();
  }

  // When the active view changes (trash↔all↔starred↔tag, or the space)
  // drop the selection - acting on notes you can no longer see would be
  // confusing. Runs imperatively (not state-derived) so the reset only
  // fires on actual filter changes, not every render.
  useEffect(() => {
    if (selectionMode) clearSelection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, selectedTag, activeSpace]);

  // Drop selected IDs whose note left the current list (trashed, restored out of the
  // trash, deleted, or removed by a sync). The per-note context menu leaves the
  // selection untouched, so without this the set keeps dead IDs and the "N of M
  // selected" strip over-counts.
  // Keyed on existence + trashed state only, NOT on the filters: a hidden note is
  // not a removed one, so a filter change must not drop the selection.
  useEffect(() => {
    if (selectedIds.size === 0) return;
    const wantTrashed = view === 'trash' ? 1 : 0;
    const alive = new Set(
      notes.filter((n) => n.trashed === wantTrashed).map((n) => n.id)
    );
    const kept = Array.from(selectedIds).filter((id) => alive.has(id));
    if (kept.length === selectedIds.size) return;
    setSelectedIds(new Set(kept));
    setSelectionMode(kept.length > 0);
    setLastSelectedId((prev) => (prev && alive.has(prev) ? prev : null));
  }, [notes, view, selectedIds]);

  // Favorite-button state for the selection toolbar: "all starred"
  // iff every note in the selection has starred === 1. Drives the
  // toggle label ("Favorite" vs "Unfavorite") and icon fill.
  const selectionAllStarred =
    selectionMode &&
    selectedIds.size > 0 &&
    notes
      .filter((n) => selectedIds.has(n.id))
      .every((n) => n.starred === 1);

  const selectionAllArchived =
    selectedIds.size > 0 &&
    notes.filter((n) => selectedIds.has(n.id)).every((n) => n.archived === 1);

  // Same rule for the two per-note switches the selection menu carries:
  // the toggle turns a flag off only when every item already has it on.
  const selectionAllLocked =
    selectedIds.size > 0 &&
    notes.filter((n) => selectedIds.has(n.id)).every((n) => n.locked === 1);
  const selectionAllProtected =
    selectedIds.size > 0 &&
    notes.filter((n) => selectedIds.has(n.id)).every((n) => n.pinProtected === 1);

  return {
    selectionMode,
    selectedIds,
    selectionAllStarred,
    selectionAllArchived,
    selectionAllLocked,
    selectionAllProtected,
    displayNotesRef,
    clearSelection,
    deselectAll,
    toggleSelected,
    rangeSelect,
    selectAllVisible, setTaskOrder, fileSelectionRef,
    handleRowClick,
    beginLongPress,
    cancelLongPress,
    bulkTrashPending,
    requestBulkTrash,
    requestTrash,
    executeBulkTrash,
    executeBulkDeleteForever,
    dismissBulkTrash,
    handleBulkRestore,
    bulkDeletePending,
    requestBulkDelete,
    executeBulkDelete,
    dismissBulkDelete: () => setBulkDeletePending(null),
    handleBulkFavorite,
    handleBulkArchive,
    handleBulkExport,
    handleBulkAddTag,
    handleAddTagTo,
    handleRemoveTagFrom,
    handleBulkSetLocked,
    handleBulkSetPinProtected,
    requestBulkUnprotect,
    handleBulkDuplicate,
    handleBulkExportHtml,
    handleBulkExportDocx,
  };
}
