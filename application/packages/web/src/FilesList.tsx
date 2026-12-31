/**
 * Files view - aggregated view of all images and file attachments
 * across all notes.
 * Clicking a file opens the parent note in the editor.
 * "Upload files" creates a new note with the uploaded file attached.
 */

import { useState, useMemo, useRef, useEffect, useCallback, useContext, useImperativeHandle, type DragEvent } from 'react';
import { MAC_DRAG_PROPS } from './macTitlebar';
import { useTranslation } from 'react-i18next';
import type { ContextMenuItem } from './ContextMenu';
import { resolveGroupBy } from './listPrefs';
import {
  FILE_TYPE_ORDER,
  fileTypeGroupKey,
  folderGroupKey,
  groupBasisFor,
  groupOptionsForView,
  orderItemsForGroup,
} from './listGroups';
import { FolderGroupLabelsContext, FolderGroupTreeContext, FolderNamesContext } from './folderNames';
import { parseDay } from './localDate';
import { formatBytes } from './formatBytes';
import { StorageBar, StorageFold } from './StorageBar';
import { formatFileLimit, formatFileSize, perFileLimit } from './attachmentValidation';
import { FREE_BASE_STORAGE_BYTES, PRO_BASE_STORAGE_BYTES } from './pricing';
import { mimeToLabel } from './notesViewUtils';
import { formatInstant, useDateFormatKey } from './intlFormat';
import { CardGlyph, TagChips, fileGlyph } from './NoteRow';
import { ItemFlags, ItemRow, ItemTile, shownFlags, type ItemFlag, type ItemRootProps, type ItemState, type ListItem } from './listItem';
import { itemLookDraw, useNoteLook } from './looks/LookGlyph';
import { itemGridClass, routeItemClick, useContextTarget, useItemList, useShortList, type PillarListProps } from './itemList';
import { iconPin, iconTrash, iconEditPencil, Check, Folder, LinkSimple, SlidersHorizontal, Upload, FunnelSimple, PILLAR_GLYPHS, Image, MusicNotes, File, FileDashed, HardDrives } from './icons';
import { Button, EmptyState, IconUpgrade, KindPicker, SelectionCountStrip, type KindChip } from './ui';
import { NewButton } from './NewButton';
import { HoverLabel } from './HoverLabel';
import { SelectionToolbar, type SelectionToolbarAction } from './SelectionToolbar';
import { openPdfEditor } from './pdf/pdfEditorBridge';
import { loadAttachmentData } from './EncryptedAttachment';
import { loadStoredImageBytes } from './EncryptedImage';
import { IMAGE_FORMAT_MIME, sniffImageFormat } from './imageMetadata';
import { suppressShiftTextSelection, type FileSelection } from './useMultiSelect';
import { ListSearchInput } from './ListSearchInput';
import { ActiveFilterEntry, ActiveSearchEntry, FilteredEmpty, ListFilterChips, SearchCountStrip } from './ListFilterChips';
import { ListNav } from './notesView/ListNav';
import { PullToSyncBar, usePullToSync } from './pullToSync';
import { ListPrefsPopover } from './ListPrefsPopover';
import { ListRowDepth, useItemGroups, useSectionFold, useToday } from './ListGroupHeader';
import { proUnlocked } from './demo';
import { LazyPdfCover, LazyPicture } from './LazyPicture';
import { isPdf, openMediaViewer } from './mediaRefs';
import { useQuotaBlockedUuids } from './usePendingUploads';
import type { FileUse } from './connectionsIndex';
import { ResultText } from './search/Highlights';
import { queryMatchesFields } from './textMatch';
import { setItemDragImage, writeItemDrag } from './itemDrag';
import { isUuid } from './uuid';
import {
  fileCategory,
  fileDragIds,
  fileItemKey,
  fileItemMediaRef,
  getFileTypeLabel,
  hasCoverFileItem,
  isFilePinned,
  isPdfFileItem,
  isViewableFileItem,
  visibleFileItems,
  type FileItem,
  type FileType,
} from './filesListModel';

export {
  extractFileItems,
  fileDragIds,
  fileItemMediaRef,
  isFilePinned,
  isPictureFileItem,
  type FileItem,
  type FileType,
} from './filesListModel';

// ── Component ──────────────────────────────────────────────────────────

interface FilesListProps extends PillarListProps {
  fileSelectionRef?: React.RefObject<FileSelection | null>;
  fileItems: FileItem[];
  /** Unscoped account files used to keep folder-hidden selections alive while
   *  still dropping files removed by an edit. Defaults to `fileItems`. */
  allFileItems?: FileItem[];
  filesCount: number;
  /** Active tag filter - the chip beside the folder one. */
  activeTag: string | null;
  /** Currently open note - file rows whose parent matches highlight as active. */
  currentNoteId: string | null;
  /** Type filter - lifted to parent so it survives unmount/remount. */
  filter: FileType;
  onFilterChange: (f: FileType) => void;
  /** Which notes use each file item (connectionsIndex.ts `buildFileUses`), keyed by the file item's id. */
  fileUses: ReadonlyMap<string, FileUse>;
  onOpenNote: (noteId: string, fileUuid?: string) => void;
  /** Rename a stored file: opens its note and puts the chip into rename
   *  mode. The name is only ever written by the chip in the live editor,
   *  so a pending edit there cannot overwrite it. */
  onRenameFile: (noteId: string, fileUuid: string) => void;
  /** Copy the shortcut to a standalone file item. */
  onCopyShortcut: (noteId: string) => void;
  onUploadFiles: () => void;
  /** Called when the user drops OS files directly onto the Files pane. */
  onDropFiles?: (files: File[]) => void;
  quotaUsedBytes: number;
  quotaMaxBytes: number;
  onRefreshStorage: () => Promise<void> | void;
  /** Pro status - drives size limit shown in empty state. */
  isPro: boolean;
  /** Opens the upgrade modal (for file-size upsell). */
  onOpenUpgrade: () => void;
  /** True when the user holds an active storage subscription (cap above the Pro base). */
  hasStorageSub: boolean;
  /** Opens the storage management modal (SyncOptions storage tab). */
  onManageStorage: () => void;
  /**
   * The account's files are in its own storage
   * : the bar of our plan gives way to the size there, when counted,
   * and the line opens Settings > Storage > Your own storage.
   */
  ownStorage?: { bytes: number | null; onOpen: () => void };
  onDeselectAll: () => void;
  /** Right-click on a file row - opens the per-file context menu. */
  onContextMenu: (e: React.MouseEvent, items: ContextMenuItem[]) => void;
  /** Per-file actions for the context menu. */
  onToggleStar: (noteId: string, starred: boolean) => void;
  onTrash: (noteId: string) => void;
  /** Look up parent note starred status. */
  isNoteStarred: (noteId: string) => boolean;
  /** Notes the PIN still guards. Their files open the note's gate, never the
   *  viewer, never join the viewer's list, draw no picture on a grid tile,
   *  and list as one row named by the note's title (listedWhileGated) - the
   *  rule the note list applies to a guarded note's preview. */
  gatedNoteIds: () => Set<string>;
}

// Free-vs-Pro comparison shown to free users in the Files view, under the
// storage gauge. The Pro value is in the accent color,
// so no heading row is needed.
function ProUpsell({ onUpgrade, perFileOnly = false, className = '' }: { onUpgrade: () => void; perFileOnly?: boolean; className?: string }) {
  const { t } = useTranslation('shell');
  // Files in the person's own storage use none of our room: only the per-file cap applies (fig 8, O2).
  const rows = [
    { label: t('filesList.perFile'), free: perFileLimit(false), pro: perFileLimit(true) },
    ...(perFileOnly ? [] : [{ label: t('settings:tabs.storage'), free: FREE_BASE_STORAGE_BYTES, pro: PRO_BASE_STORAGE_BYTES }]),
  ];
  return (
    <div className={`w-full ${className}`}>
      {rows.map((r) => (
        <div key={r.label} className="flex items-baseline justify-between gap-2 text-meta py-0.5">
          <span className="text-pn-muted truncate">{r.label}</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums text-pn-muted">
            {formatFileLimit(r.free)} <span aria-hidden="true" className="inline-block rtl:-scale-x-100">{'→'}</span> <span className="text-accent font-medium">{formatFileLimit(r.pro)}</span>
          </span>
        </div>
      ))}
      <Button variant="upgrade" icon={<IconUpgrade size={15} />} onClick={onUpgrade} className="mt-2 w-full">
        {t('settings:plan.upgradeToPro')}
      </Button>
    </div>
  );
}

export function FilesList({
  place = null,
  fileItems,
  allFileItems,
  fileSelectionRef,
  activeFolderName,
  onSelectView,
  hiddenViews,
  onOpenDrawer,
  onClearFolder,
  onClearTag,
  activeTag,
  currentNoteId,
  filter,
  onFilterChange: setFilter,
  fileUses,
  onOpenNote,
  onRenameFile,
  onCopyShortcut,
  onUploadFiles,
  onDropFiles,
  mobileTabIndex,
  quotaUsedBytes,
  quotaMaxBytes,
  onRefreshStorage,
  search,
  setSearch,
  searchInputRef,
  isPro,
  onOpenUpgrade,
  hasStorageSub,
  onManageStorage,
  ownStorage,
  selectionMode,
  selectedIds,
  selectionAllStarred,
  selectionAllArchived,
  onToggleSelected,
  onClearSelection,
  onBulkFavorite,
  onBulkArchive,
  onBulkExport,
  onBulkMoveToFolder,
  foldersUnlocked,
  onBulkTrash,
  onContextMenu,
  onToggleStar,
  onTrash,
  isNoteStarred,
  onBulkTag,
  listPrefs,
  viewMode,
  listPrefsStore,
  onListPrefsChange,
  gatedNoteIds,
}: FilesListProps) {
  const { t } = useTranslation(['shell', 'notes', 'media']);
  // The rows format their dates inline: a new date setting renders them again.
  useDateFormatKey();
  /** Blobs kept local because they do not fit the storage quota - the
   *  rows wear the same amber chip as the attachment card. */
  const quotaBlockedUuids = useQuotaBlockedUuids();
  const [sortOpen, setSortOpen] = useState(false);
  const [dragOverFiles, setDragOverFiles] = useState(false);

  function isOsFileDrag(e: DragEvent): boolean {
    return !!onDropFiles && (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('application/x-moz-file'));
  }

  function handlePaneDragEnterOrOver(e: DragEvent) {
    if (!isOsFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dragOverFiles) setDragOverFiles(true);
  }

  function handlePaneDragLeave(e: DragEvent) {
    const r = e.currentTarget.getBoundingClientRect();
    const { clientX: x, clientY: y } = e;
    if (x <= r.left || x >= r.right || y <= r.top || y >= r.bottom) {
      setDragOverFiles(false);
    }
  }

  function handlePaneDrop(e: DragEvent) {
    if (!onDropFiles) return;
    const dropped = Array.from(e.dataTransfer.files);
    if (!isOsFileDrag(e) && dropped.length === 0) return;
    e.preventDefault();
    setDragOverFiles(false);
    if (dropped.length > 0) onDropFiles(dropped);
  }

  // Read sort from shared prefs. Map 'modified' → editedAt, 'title' → name.
  const sortField = listPrefs.sortField;
  const sortDir = listPrefs.sortDir;
  /** Composite key of the file row that was right-clicked - highlighted
   *  while the context menu is open. */
  const [contextTargetId, setContextTargetId] = useContextTarget();
  /** Composite key of the last-clicked file - only this file highlights,
   *  not all siblings from the same parent note or same-content
   *  files across notes. */
  const [activeFileId, setActiveFileId] = useState<string | null>(null);

  // ── File-level selection (by composite key, not bare uuid) ──────
  // The parent's useMultiSelect tracks note IDs. Files view needs
  // per-file granularity so selecting one image from a two-image note
  // doesn't highlight both. The parent's selectedIds (noteIds), which the
  // bulk actions read, is re-derived from the local set on every change - see
  // applyFileSelection.
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set());
  /** Anchor for shift-click range select - the last file toggled on its
   *  own. Mirrors `lastSelectedId` in useMultiSelect, in file-key space. */
  const [lastFileKey, setLastFileKey] = useState<string | null>(null);

  // Clear active file highlight when the editor navigates away from the
  // active file's parent note (e.g. user opened a different note).
  useEffect(() => {
    if (!activeFileId) return;
    const item = fileItems.find((f) => fileItemKey(f) === activeFileId);
    if (!item || item.noteId !== currentNoteId) {
      setActiveFileId(null);
    }
  }, [activeFileId, currentNoteId, fileItems]);

  /** Commit a file-key selection and mirror it onto the parent's note-ID
   *  selection. A note is selected iff at least one of its files is, so the
   *  parent set is re-derived from `next` and diffed both ways.
   *  Both halves run OUTSIDE any setState updater: a parent setState there
   *  runs during this component's render, and StrictMode invokes updaters
   *  twice, which toggles every note ID on and straight back off. */
  function applyFileSelection(next: Set<string>, anchor: string | null) {
    setSelectedFileIds(next);
    setLastFileKey(next.size > 0 ? anchor : null);
    const wanted = new Set(
      fileItems.filter((f) => next.has(fileItemKey(f))).map((f) => f.noteId)
    );
    for (const nid of wanted) if (!selectedIds.has(nid)) onToggleSelected(nid);
    for (const nid of selectedIds) if (!wanted.has(nid)) onToggleSelected(nid);
  }

  function toggleFileSelected(item: FileItem) {
    const key = fileItemKey(item);
    const next = new Set(selectedFileIds);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    applyFileSelection(next, key);
  }

  /** Shift-click: add every row from the anchor to `item`, inclusive,
   *  additive. Same contract as rangeSelect in useMultiSelect, walked over
   *  the file list's own visible order instead of the note list's. Falls
   *  back to a plain toggle when there is no usable anchor. */
  function rangeSelectFiles(item: FileItem) {
    const key = fileItemKey(item);
    const anchor = lastFileKey ?? (selectedFileIds.size === 0 ? activeFileId : null);
    if (!anchor || anchor === key) {
      toggleFileSelected(item);
      return;
    }
    const keys = filtered.map(fileItemKey);
    const a = keys.indexOf(anchor);
    const b = keys.indexOf(key);
    if (a < 0 || b < 0) {
      toggleFileSelected(item);
      return;
    }
    const [from, to] = a < b ? [a, b] : [b, a];
    const next = new Set(selectedFileIds);
    for (let i = from; i <= to; i++) {
      const k = keys[i];
      if (k) next.add(k);
    }
    applyFileSelection(next, key);
  }

  function selectAllFiles() {
    if (!filtered.length) return;
    const keys = filtered.map(fileItemKey);
    applyFileSelection(new Set(keys), keys[keys.length - 1] ?? null);
  }

  function clearFileSelection() {
    setSelectedFileIds(new Set());
    setLastFileKey(null);
    onClearSelection();
  }

  // Long-press for file-level selection (mobile).
  const fileLongPressTimer = useRef<number | null>(null);
  function beginFileLongPress(item: FileItem) {
    cancelFileLongPress();
    fileLongPressTimer.current = window.setTimeout(() => {
      toggleFileSelected(item);
      fileLongPressTimer.current = null;
    }, 500);
  }
  function cancelFileLongPress() {
    if (fileLongPressTimer.current !== null) {
      window.clearTimeout(fileLongPressTimer.current);
      fileLongPressTimer.current = null;
    }
  }
  const sortBtnRef = useRef<HTMLButtonElement | null>(null);

  /** Small checkmark icon for active menu items. */
  const checkIcon = (
    <Check />
  );
  /** Empty spacer matching the checkmark width - keeps labels aligned. */
  const emptyIcon = <span style={{ width: 14 }} />;

  /** Build the per-file context menu with sort/filter/actions. */
  const buildFileMenu = useCallback((item: FileItem): ContextMenuItem[] => {
    const starred = isNoteStarred(item.noteId);
    const isSelected = selectedFileIds.has(fileItemKey(item));
    return [
      // ── Select / Deselect ────────────────────────────────────────
      {
        label: isSelected ? t('shell:contextMenu.deselect') : t('shell:contextMenu.select'),
        icon: isSelected ? checkIcon : emptyIcon,
        onSelect: () => toggleFileSelected(item),
      },
      { type: 'separator' },
      // ── Filter ───────────────────────────────────────────────────
      { type: 'header', label: t('filesList.menuShow') },
      {
        label: t('filesList.menuAllFiles'),
        icon: filter === 'all' ? checkIcon : emptyIcon,
        onSelect: () => setFilter('all'),
      },
      {
        label: t('notes:settings.imagesLabel'),
        icon: filter === 'image' ? checkIcon : emptyIcon,
        onSelect: () => setFilter('image'),
      },
      {
        label: t('shell:filesList.filterAudio'),
        icon: filter === 'audio' ? checkIcon : emptyIcon,
        onSelect: () => setFilter('audio'),
      },
      {
        label: t('filesList.menuDocuments'),
        icon: filter === 'document' ? checkIcon : emptyIcon,
        onSelect: () => setFilter('document'),
      },
      {
        label: t('filesList.filterUnused'),
        icon: filter === 'unused' ? checkIcon : emptyIcon,
        onSelect: () => setFilter('unused'),
      },
      { type: 'separator' },
      // ── Per-file actions ─────────────────────────────────────────
      // Only a standalone file pins here: pinning an embedded file would pin
      // its whole host note, which is a note action, not a file action.
      ...(item.standalone
        ? [{
            label: starred ? t('shell:contextMenu.unpin') : t('shell:contextMenu.pin'),
            icon: iconPin(starred),
            onSelect: () => onToggleStar(item.noteId, !starred),
          }]
        : []),
      // Images carry no name a reader ever sees here, so there is nothing
      // to rename on one yet.
      ...(item.kind === 'attachment' && !item.locked
        ? [{
            label: t('common:actions.rename'),
            icon: iconEditPencil(),
            onSelect: () => onRenameFile(item.noteId, item.uuid),
          }]
        : []),
      ...(item.kind === 'attachment' && isPdf(item.mime, item.name) && !gatedNoteIds().has(item.noteId)
        ? [{
            label: t('media:pdfEdit.title'),
            icon: <SlidersHorizontal size={14} aria-hidden="true" />,
            pro: !isPro,
            onSelect: () => openPdfEditor({
              kind: 'edit',
              uuid: item.uuid,
              filename: item.name || 'document.pdf',
              editable: false,
              load: async () => (await loadAttachmentData(item.uuid))?.data ?? null,
            }),
          }]
        : []),
      // A file inside a note is part of that note, which has its own row.
      ...(item.standalone && isUuid(item.noteId)
        ? [{
            label: t('shell:shortcut.copyItem'),
            icon: <LinkSimple aria-hidden="true" />,
            onSelect: () => onCopyShortcut(item.noteId),
          }]
        : []),
      {
        label: item.standalone ? t('common:actions.delete') : t('filesList.deleteEntire', { count: 1 }),
        icon: iconTrash(),
        destructive: true,
        onSelect: () => onTrash(item.noteId),
      },
    ];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, selectedFileIds, fileItems, selectedIds, isNoteStarred, onToggleStar, onTrash, onRenameFile, onCopyShortcut]);

  /** Notes the PIN guards right now, and a key that changes when they do. */
  const gated = gatedNoteIds();
  const gatedKey = [...gated].sort().join(' ');
  /** Base items after the gate and the locked and protected switches. Both hold
   *  on every tab: the type tabs pick which files are listed, not which
   *  settings apply. */
  const { visibleItems, gatedNow } = useMemo(
    () => ({ visibleItems: visibleFileItems(fileItems, gated, listPrefs), gatedNow: gated }),
    // gatedKey stands in for gated, which is a fresh Set on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fileItems, gatedKey, listPrefs.showLocked, listPrefs.showProtected],
  );

  // Search, type, and folder filters hide selections. Editing a note can
  // remove an attachment outright while its parent and siblings stay in the list.
  const reconciliationItems = allFileItems ?? fileItems;
  useEffect(() => {
    if (!selectedFileIds.size) return;
    if (!selectionMode) {
      setSelectedFileIds(new Set());
      setLastFileKey(null);
      return;
    }
    const available = visibleFileItems(reconciliationItems, gatedNow, { showLocked: true, showProtected: true });
    const live = new Set(available.map(fileItemKey));
    const next = new Set([...selectedFileIds].filter((key) => live.has(key)));
    const anchor = lastFileKey && live.has(lastFileKey) ? lastFileKey : null;
    if (next.size !== selectedFileIds.size) applyFileSelection(next, anchor);
    else if (anchor !== lastFileKey) setLastFileKey(null);
    // Reconcile only when the parent clears or the account's actual files change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionMode, reconciliationItems, gatedKey]);

  /** A file item no note uses. A file inside a note is in use by that note. */
  const isUnused = useCallback((f: FileItem) => {
    const use = f.standalone ? fileUses.get(f.noteId) : undefined;
    return !!use && use.ids.length === 0 && use.hidden === 0 && (use.templateIds?.length ?? 0) === 0;
  }, [fileUses]);
  /** The chips, each with the glyph its rows wear and its count before the type filter. */
  const kindChips = useMemo((): KindChip<FileType>[] => {
    const count = (key: FileType) => (key === 'all' ? visibleItems.length
      : key === 'unused' ? visibleItems.filter(isUnused).length
      : visibleItems.filter((f) => fileCategory(f) === key).length);
    return ([
      { key: 'all', label: t('filesList.filterAll'), Icon: null },
      { key: 'image', label: t('notes:settings.imagesLabel'), Icon: Image },
      { key: 'audio', label: t('filesList.filterAudio'), Icon: MusicNotes },
      { key: 'document', label: t('filesList.filterFiles'), Icon: File },
      { key: 'unused', label: t('filesList.filterUnused'), Icon: FileDashed },
    ] as const).map((k) => ({ ...k, count: count(k.key) }));
  }, [visibleItems, isUnused, t]);
  const folderGroupLabels = useContext(FolderGroupLabelsContext);
  const folderGroupTree = useContext(FolderGroupTreeContext);
  const fallbackFolderNames = useContext(FolderNamesContext);
  const folderNames = folderGroupLabels.size > 0 ? folderGroupLabels : fallbackFolderNames;
  const today = useToday();
  const searching = search.trim().length > 0;
  // Split standalone file items and files embedded in other items into two
  // sections, each sorted and grouped in its own band so "Files in other items"
  // folds like the Tasks list sections instead of hiding behind a filter chip.
  const { standaloneFiles, otherFiles, filtered } = useMemo(() => {
    let items = visibleItems;
    if (filter === 'unused') {
      items = items.filter(isUnused);
    } else if (filter !== 'all') {
      items = items.filter((f) => fileCategory(f) === filter);
    }
    // Apply search - match on file name or parent note title.
    const q = search.trim();
    if (q) {
      const match = queryMatchesFields(q);
      items = items.filter((f) => match([f.label, f.name, f.noteTitle]));
    }
    const dir = sortDir === 'asc' ? 1 : -1;
    const compare = (a: FileItem, b: FileItem, allowPin: boolean) => {
      if (allowPin) {
        const aPinned = isFilePinned(a);
        const bPinned = isFilePinned(b);
        if (aPinned !== bPinned) return aPinned ? -1 : 1;
      }
      if (sortField === 'title') return dir * a.label.localeCompare(b.label);
      if (sortField === 'size') return dir * (a.size - b.size);
      if (sortField === 'created') return dir * (a.createdAt > b.createdAt ? 1 : a.createdAt < b.createdAt ? -1 : 0);
      // modified - by the parent note's last edit
      return dir * (a.editedAt > b.editedAt ? 1 : a.editedAt < b.editedAt ? -1 : 0);
    };
    const groupOrder = (list: FileItem[], isPinned: (f: FileItem) => boolean) => {
      if (q) return list;
      return orderItemsForGroup(list, {
        basis: groupBasisFor(resolveGroupBy(listPrefs), 'files'),
        sortField,
        sortDir,
        now: parseDay(today),
        isPinned,
        dateOf: (f) => new Date(sortField === 'created' ? f.createdAt : f.editedAt),
        titleOf: (f) => f.label,
        hidesTitle: () => false,
        typeOf: (f) => fileTypeGroupKey(fileCategory(f)),
        typeOrder: FILE_TYPE_ORDER,
        folderOf: (f) => folderGroupKey(f.folderId, folderNames),
        folderNames,
        folderTree: folderGroupTree,
      });
    };
    const standalone = groupOrder(
      items.filter((f) => f.standalone).sort((a, b) => compare(a, b, true)),
      isFilePinned,
    );
    const other = groupOrder(
      items.filter((f) => !f.standalone).sort((a, b) => compare(a, b, false)),
      () => false,
    );
    return {
      standaloneFiles: standalone,
      otherFiles: other,
      filtered: [...standalone, ...other],
    };
  }, [visibleItems, filter, isUnused, search, sortField, sortDir, listPrefs, folderNames, folderGroupTree, today]);
  // Group headers (decoupled Group by dropdown + foldable Pinned band whenever
  // pinned standalone files sit above unpinned ones).
  const standaloneGrouping = useItemGroups<FileItem>({
    items: standaloneFiles,
    idOf: fileItemKey,
    dateOf: (f) => new Date(sortField === 'created' ? f.createdAt : f.editedAt),
    titleOf: (f) => f.label,
    typeOf: (f) => fileTypeGroupKey(fileCategory(f)),
    folderOf: (f) => folderGroupKey(f.folderId, folderNames),
    isPinned: isFilePinned,
    hidesTitle: () => false,
    listPrefs,
    search,
    scope: 'files',
    view: 'files',
    selectionMode: selectedFileIds.size > 0,
    selectedId: activeFileId,
    onContextMenu,
    as: 'div',
  });
  const otherGrouping = useItemGroups<FileItem>({
    items: otherFiles,
    idOf: fileItemKey,
    dateOf: (f) => new Date(sortField === 'created' ? f.createdAt : f.editedAt),
    titleOf: (f) => f.label,
    typeOf: (f) => fileTypeGroupKey(fileCategory(f)),
    folderOf: (f) => folderGroupKey(f.folderId, folderNames),
    isPinned: () => false,
    hidesTitle: () => false,
    listPrefs,
    search,
    scope: 'files:other',
    view: 'files',
    selectionMode: selectedFileIds.size > 0,
    selectedId: activeFileId,
    onContextMenu,
    as: 'div',
  });
  // Foldable top-level sections ("Files" and "Files in other items"), stored in
  // the group fold store under their own scope, matching Tasks list sections.
  const sections = useSectionFold('files:sections', selectedFileIds.size > 0 || searching);
  const showSections = otherFiles.length > 0;
  const filesFolded = showSections && standaloneFiles.length > 0 && sections.isFolded('files');
  const otherFolded = showSections && sections.isFolded('other');
  const standaloneRevealCount = filesFolded
    ? 0
    : standaloneGrouping.entries ? standaloneGrouping.entries.length : standaloneFiles.length;
  const otherRevealCount = otherFolded
    ? 0
    : otherGrouping.entries ? otherGrouping.entries.length : otherFiles.length;
  const revealTotal = standaloneRevealCount + otherRevealCount;
  // The browser skips layout for offscreen rows. Give those rows and the
  // unrevealed tail the same estimate, including the lines hidden by settings.
  const hasChips = useCallback((item: FileItem) => listPrefs.showTags &&
    (item.tags.length > 0 || (!!item.folderId && fallbackFolderNames.has(item.folderId))), [listPrefs.showTags, fallbackFolderNames]);
  const rowHeight = useCallback((item: FileItem) => {
    const preview = listPrefs.showPreview && !gatedNow.has(item.noteId) && (item.standalone || item.noteTitle.trim());
    // 17px padding and divider, then the date or one 14.5px title at 1.45 line height.
    return 17 + (listPrefs.showDate || listPrefs.showTime ? 24 : 14.5 * 1.45) + (preview ? 22.25 : 0) + (hasChips(item) ? 26 : 0);
  }, [listPrefs.showPreview, listPrefs.showDate, listPrefs.showTime, gatedNow, hasChips]);
  const tailHeights = useMemo(() => {
    if (viewMode === 'grid') return;
    const heights = new Float64Array(revealTotal);
    let height = 0;
    for (let i = revealTotal - 1; i >= 0; i--) {
      const first = i < standaloneRevealCount;
      const at = first ? i : i - standaloneRevealCount;
      const entry = (first ? standaloneGrouping.entries : otherGrouping.entries)?.[at];
      height += entry?.kind === 'header' ? (at ? 46 : 31)
        : rowHeight(entry?.item ?? (first ? standaloneFiles : otherFiles)[at]!);
      heights[i] = height;
    }
    return heights;
  }, [viewMode, revealTotal, standaloneRevealCount, standaloneGrouping.entries, otherGrouping.entries, standaloneFiles, otherFiles, rowHeight]);
  const list = useItemList([filter, search, activeFolderName, activeTag], revealTotal, place, tailHeights);
  const pull = usePullToSync(list.ref, true);

  /**
   * A standalone file drags its note onto a sidebar folder or tag. A picture
   * or attachment inside a note does not drag, since the drop would move or
   * tag the whole host note. Ids only, so a drop into an editor makes nothing.
   */
  const fileDragProps = (item: FileItem) => {
    const ids = () => fileDragIds(item, filtered, (f) => selectedFileIds.has(fileItemKey(f)), selectedFileIds.size > 0);
    if (ids().length === 0) return {};
    return {
      draggable: true,
      'data-file-drag': '',
      onDragStart: (e: React.DragEvent<HTMLElement>) => {
        const carried = ids();
        writeItemDrag(e.dataTransfer, carried, '');
        setItemDragImage(e.dataTransfer, e.currentTarget, carried.length);
      },
    };
  };

  /* The two standing "here is why you see less" entries, shared with the
     other scoped pillars (ListFilterChips.tsx owns both). "Clear search"
     appears ONLY when the search found nothing: a search explains itself,
     because the text sits in the box the person just typed into, while an
     empty pane has nothing in it to explain the silence. The filter entry
     rides along there, so both possible causes are named, and otherwise
     stands beside results. Both step aside while files are selected, for the
     reason the import offer does elsewhere: neither is a selectable item. */
  const showSearchEntry = search.trim().length > 0 && filtered.length === 0;
  // Held back until the revealed slice covers the whole list, so a long
  // filtered list never draws it mid-scroll and then pushes it down again.
  const showFilterEntry =
    (activeFolderName !== null || activeTag !== null) && selectedFileIds.size === 0 && list.reveal.visible >= revealTotal;

  /**
   * A click on a picture or a PDF opens its note and the viewer, which moves
   * through this list as it stands. A file in a note the PIN still guards
   * opens the gate instead, and never joins the list.
   */
  function openViewerAt(item: FileItem) {
    if (!isViewableFileItem(item)) return;
    const gated = gatedNoteIds();
    if (gated.has(item.noteId)) return;
    const visible = [...(filesFolded ? [] : standaloneFiles), ...(otherFolded ? [] : otherFiles)];
    const shown = visible.filter((f) => isViewableFileItem(f) && !gated.has(f.noteId));
    const index = shown.indexOf(item);
    if (index < 0) return;
    const startKey = fileItemKey(item);
    openMediaViewer({
      items: shown.map(fileItemMediaRef),
      index,
      onClose: (last) => {
        const landed = shown[last];
        if (!landed || fileItemKey(landed) === startKey) return;
        setActiveFileId(fileItemKey(landed));
        onOpenNote(landed.noteId, landed.uuid);
      },
    });
  }

  const visibleSelected = useMemo(
    () => selectedFileIds.size ? filtered.filter((f) => selectedFileIds.has(fileItemKey(f))) : [],
    [filtered, selectedFileIds],
  );
  useImperativeHandle(fileSelectionRef, () => ({
    selectAll: selectAllFiles,
    visibleNoteIds: () => visibleSelected.map((f) => f.noteId),
  }));

  // Contextual PDF multi-select actions: Merge PDF when 2+ PDFs are selected,
  // Make PDF when 2+ images are selected. Invisible otherwise.
  const pdfSelectionActions = useMemo((): SelectionToolbarAction[] => {
    if (selectedFileIds.size < 2) return [];
    const gated = gatedNoteIds();
    const chosen = visibleSelected.filter((f) => !gated.has(f.noteId));
    if (chosen.length < 2) return [];
    if (chosen.every((f) => f.kind === 'attachment' && isPdf(f.mime, f.name))) {
      return [{
        key: 'mergePdf',
        label: t('media:pdfEdit.mergeMenu'),
        icon: <File />,
        pro: !isPro,
        onClick: () => {
          openPdfEditor({
            kind: 'merge',
            items: chosen.map((f) => ({
              uuid: f.uuid,
              filename: f.name || 'document.pdf',
              load: async () => (await loadAttachmentData(f.uuid))?.data ?? null,
            })),
          });
          clearFileSelection();
        },
      }];
    }
    if (chosen.every((f) => fileCategory(f) === 'image')) {
      return [{
        key: 'makePdf',
        label: t('media:pdfEdit.makeTitle'),
        icon: <File />,
        pro: !isPro,
        onClick: () => {
          openPdfEditor({
            kind: 'imagesToPdf',
            items: chosen.map((f) => ({
              name: f.label || f.name,
              load: async () => {
                if (f.kind === 'image') {
                  const bytes = await loadStoredImageBytes(f.uuid);
                  if (!bytes) return null;
                  const mime = IMAGE_FORMAT_MIME[sniffImageFormat(bytes)] ?? 'image/png';
                  return { bytes, mime };
                }
                const att = await loadAttachmentData(f.uuid);
                if (!att) return null;
                const mime = att.meta.mime || IMAGE_FORMAT_MIME[sniffImageFormat(att.data)] || 'image/png';
                return { bytes: att.data, mime };
              },
            })),
          });
          clearFileSelection();
        },
      }];
    }
    return [];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFileIds, visibleSelected, isPro, t]);

  const short = useShortList();
  const selectionAndFilters = (
    <>
      {/* Folder filter chip - same shared chip the notes list renders. */}
      <ListFilterChips
        folderName={activeFolderName}
        tag={activeTag}
        onClearFolder={onClearFolder}
        onClearTag={onClearTag}
      />

      {/* ── Selection count strip ──────────────────────────────── */}
      {selectedFileIds.size > 0 && (
        <SelectionCountStrip
          selectedCount={selectedFileIds.size}
          visibleSelectedCount={visibleSelected.length}
          totalCount={filtered.length}
          label={t('filesList.selectedOf', { selected: selectedFileIds.size, total: filtered.length })}
          onSelectAll={selectAllFiles}
          onDeselectAll={clearFileSelection}
        />
      )}
    </>
  );
  const fileTools = (
    <>
      <SearchCountStrip search={search} count={filtered.length} />
      {/* ── Type filter picker: below the search row, matching Vault & Canvas ── */}
      <KindPicker label={t('filesList.filterLabel')} kinds={kindChips} value={filter} onChange={setFilter} tabIndex={mobileTabIndex} />

      {/* ── Storage, folded behind one row like the Today row of the note
          lists: the gauge that opens Settings > Storage, and under it the
          Free-vs-Pro comparison for a free account. The add-ons live in
          Settings only, where somebody goes to look. */}
      {ownStorage ? (
        <>
          <div className="shrink-0 px-4 pt-2 pb-1">
            <Button icon={<HardDrives aria-hidden="true" />} onClick={ownStorage.onOpen}>
              {ownStorage.bytes !== null
                ? t('ownStorage:app.filesSize', { size: formatFileSize(ownStorage.bytes) })
                : t('ownStorage:app.filesHere')}
            </Button>
          </div>
          {!isPro && (
            <div className="shrink-0 px-4 pb-2">
              <ProUpsell onUpgrade={onOpenUpgrade} perFileOnly />
            </div>
          )}
        </>
      ) : (quotaMaxBytes > 0 || !isPro) && (
        <StorageFold label={t('settings:tabs.storage')} usedBytes={quotaUsedBytes} maxBytes={quotaMaxBytes}>
          {quotaMaxBytes > 0 && (
            <StorageBar
              label={t('settings:tabs.storage')}
              usedBytes={quotaUsedBytes}
              maxBytes={quotaMaxBytes}
              onRefresh={onRefreshStorage}
              onOpen={onManageStorage}
            />
          )}
          {!isPro && (
            <div className="shrink-0 px-4 pb-2">
              <ProUpsell onUpgrade={onOpenUpgrade} />
            </div>
          )}
        </StorageFold>
      )}
    </>
  );

  return (
    <div
      className="relative flex flex-col h-full"
      onDragEnter={handlePaneDragEnterOrOver}
      onDragOver={handlePaneDragEnterOrOver}
      onDragLeave={handlePaneDragLeave}
      onDrop={handlePaneDrop}
    >
      {dragOverFiles && (
        <div className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-accent bg-surface-2/90 backdrop-blur-[1px]">
          <Upload size={28} className="text-accent" aria-hidden="true" />
          <p className="text-body font-medium text-pn">{t('filesList.dropToUpload')}</p>
        </div>
      )}
      {/* ── Header bar - matches NotesList h-14 pattern ──────────── */}
      {selectedFileIds.size > 0 ? (
        <SelectionToolbar
          mode="normal"
          allStarred={selectionAllStarred}
          allArchived={selectionAllArchived}
          onClear={clearFileSelection}
          onFavorite={onBulkFavorite}
          onArchive={onBulkArchive}
          onTag={onBulkTag}
          onMoveToFolder={onBulkMoveToFolder}
          foldersUnlocked={foldersUnlocked}
          onExport={onBulkExport}
          onDelete={onBulkTrash}
          deleteLabel={t('filesList.deleteEntire', { count: selectedIds.size })}
          onRestore={() => {}}
          onDeleteForever={() => {}}
          extraActions={pdfSelectionActions}
        />
      ) : (
      <div {...MAC_DRAG_PROPS} className="pn-mac-edge-head shrink-0 h-11 md:h-14 px-4 border-b border-divider flex items-center justify-between gap-3">

        <ListNav
          hiddenViews={hiddenViews}
          view="files"
          onSelectView={onSelectView}
          onOpenDrawer={onOpenDrawer}
          title={t('shell:tagsRail.files')}
          icon={<PILLAR_GLYPHS.files size={26} className="text-accent shrink-0" aria-hidden="true" />}
        />
        <NewButton
          onClick={() => onUploadFiles()}
          tabIndex={mobileTabIndex}
          label={t('filesList.upload')}
        />
      </div>
      )}

      {!short && selectionAndFilters}

      {/* ── Search row + sort button - matches NotesList layout ───── */}
      <div className="shrink-0 px-3 py-2 md:p-3 border-b border-divider relative">
        <div className="flex items-stretch gap-2">
          <ListSearchInput
            inputRef={searchInputRef}
            tabIndex={mobileTabIndex}
            value={search}
            onChange={setSearch}
            placeholder={t('filesList.searchPlaceholder')}
          />
          <HoverLabel label={t('notes:search.sortOptions')} position="above-end">
          <button
            ref={sortBtnRef}
            type="button"
            onClick={() => setSortOpen((v) => !v)}
            tabIndex={mobileTabIndex}
            aria-label={t('notes:search.sortOptions')}
            aria-expanded={sortOpen}
            className={`shrink-0 inline-flex items-center justify-center w-10 h-10 [@media(hover:none)]:w-11 [@media(hover:none)]:h-11 rounded-md border transition ${
              sortOpen
                ? 'bg-accent/10 border-accent text-accent-strong'
                : 'bg-surface-2 border-divider text-pn-soft hover:border-accent hover:text-accent'
            }`}
          >
            <FunnelSimple />
          </button>
          </HoverLabel>
        </div>
        {sortOpen && (
          <ListPrefsPopover
            store={listPrefsStore}
            onChange={onListPrefsChange}
            onClose={() => setSortOpen(false)}
            anchorRef={sortBtnRef}
            titleLabel={t('filesList.sortName')}
            pillar="files"
            showSizeToggle
            groupOptions={groupOptionsForView('files')}
          />
        )}
      </div>
      {!short && fileTools}

      {/* ── File list ─────────────────────────────────────────────── */}
      <PullToSyncBar {...pull} />
      <div
        ref={list.ref as React.RefObject<HTMLDivElement>}
        onScroll={(e) => list.onScroll(e.currentTarget)}
        className="flex-1 overflow-y-auto overscroll-y-contain [overflow-anchor:none]"
        onMouseDown={suppressShiftTextSelection}
      >
        {short && selectionAndFilters}
        {short && fileTools}
        {filtered.length === 0 && !search.trim() && (activeFolderName !== null || activeTag !== null) ? (
          /* Filtered down to nothing. The empty state below invites the user
             to upload their first file, which is wrong and alarming for
             someone who has files that a filter is hiding. */
          <FilteredEmpty
            folderName={activeFolderName}
            tag={activeTag}
            onClearFolder={onClearFolder}
            onClearTag={onClearTag}
          />
        ) : filtered.length === 0 ? (
          <div>
            <EmptyState
              icon={<Folder weight="duotone" aria-hidden="true" />}
              title={
                search.trim()
                  ? t('notes:empty.noMatches')
                  : filter === 'all'
                    ? t('filesList.noFilesYet')
                    : filter === 'document'
                      ? t('filesList.noDocuments')
                      : filter === 'image'
                        ? t('filesList.noImages')
                        : filter === 'unused'
                          ? t('filesList.noUnusedFiles')
                          : t('filesList.noAudioFiles')
              }
              actions={
                !search.trim() && filter !== 'unused' ? (
                  <Button variant="primary" icon={<Upload aria-hidden="true" />} className="whitespace-nowrap" onClick={() => onUploadFiles()}>
                    {t('filesList.uploadFiles')}
                  </Button>
                ) : undefined
              }
            >
              {/* The picker follows the current vault, including demo and local-only limits. */}
              {!search.trim() && filter !== 'unused'
                ? t('filesList.emptyTypesHint', { max: formatFileLimit(perFileLimit(proUnlocked(isPro), hasStorageSub)) })
                : undefined}
            </EmptyState>
            {/* Tile shape in both layouts: an empty pane draws no list and no
                grid, so the entry has to be a card that stands on its own. */}
            {showSearchEntry && (
              <div className="mt-4 flex flex-wrap items-stretch justify-center gap-2">
                <ActiveSearchEntry
                  search={search}
                  onClearSearch={() => setSearch('')}
                  variant="tile"
                  as="div"
                />
                <ActiveFilterEntry
                  folderName={activeFolderName}
                  tag={activeTag}
                  onClearFolder={onClearFolder}
                  onClearTag={onClearTag}
                  variant="tile"
                  as="div"
                />
              </div>
            )}
          </div>
        ) : (
          <div className={itemGridClass(viewMode === 'grid')}>
            {(() => {
              const isGrid = viewMode === 'grid';
              const renderFileItem = (item: FileItem, underPinnedGroup: boolean) => {
              const fk = fileItemKey(item);
              const isSelected = selectedFileIds.has(fk);
              const isOpen = activeFileId === fk;
              // Picture thumbnails only in grid mode; list view keeps the
              // compact icon row (previews were too heavy/odd inline). An
              // uploaded picture is an attachment, and it gets one too, and a
              // PDF tile shows its first page the same way. A note the PIN
              // still guards shows neither, the way the note list hides its
              // preview: its tiles keep the file icon, like any other file.
              const isImageBg = isGrid && !gatedNow.has(item.noteId) && hasCoverFileItem(item);
              // Same amber chip as the attachment card's meta line: the
              // blob is kept local because it does not fit the quota.
              const localOnly = quotaBlockedUuids.has(item.uuid);
              const flags: ItemFlag[] = [];
              if (isFilePinned(item) && selectedFileIds.size === 0 && !underPinnedGroup) flags.push('pinned');
              if (item.pinProtected) flags.push('pinProtected');
              if (item.locked) flags.push('readOnly');
              if (localOnly) flags.push('localOnly');
              const rootProps: ItemRootProps = {
                type: 'button',
                onClick: (e) =>
                  routeItemClick(e, selectedFileIds.size > 0, {
                    range: () => rangeSelectFiles(item),
                    toggle: () => toggleFileSelected(item),
                    open: () => {
                      setActiveFileId(fk);
                      onOpenNote(item.noteId, item.uuid);
                      openViewerAt(item);
                    },
                  }),
                onContextMenu: (e) => {
                  setContextTargetId(fk);
                  onContextMenu(e, buildFileMenu(item));
                },
                onTouchStart: () => beginFileLongPress(item),
                onTouchEnd: cancelFileLongPress,
                onTouchMove: cancelFileLongPress,
                onTouchCancel: cancelFileLongPress,
                ...fileDragProps(item),
                tabIndex: mobileTabIndex,
              };
              if (!isImageBg) {
                const gated = gatedNow.has(item.noteId);
                const listItem: Omit<ListItem, 'look'> = {
                  id: item.noteId,
                  // The kind of file, which a note behind the PIN does not give away.
                  glyph: listPrefs.showIcon ? <CardGlyph type="file" override={gated ? undefined : fileGlyph(item.mime)} /> : null,
                  title: item.label,
                  // The type word only for a standalone file; a file inside a
                  // note names that note. A note the PIN still guards shows
                  // neither, the way the note list hides its preview.
                  preview: listPrefs.showPreview && !gated
                    ? { text: item.standalone ? mimeToLabel(item.mime) : item.noteTitle, long: false, dir: 'auto' }
                    : null,
                  date: listPrefs.showDate || listPrefs.showTime
                    ? { label: t('noteRow.modified', { ns: 'notes' }), row: formatInstant(item.editedAt, 'row'), tile: formatInstant(item.editedAt, listPrefs.showDate && listPrefs.showTime ? 'tileTime' : listPrefs.showDate ? 'tile' : 'time'), long: listPrefs.showDate && listPrefs.showTime }
                    : null,
                  // One switch governs the size on every row and tile.
                  size: listPrefs.showSize && item.size > 0 ? formatBytes(item.size) : null,
                  flags: shownFlags(flags, listPrefs.showStatus),
                  // Null when the row draws no chip, so the row knows its last line.
                  chips: hasChips(item) ? <TagChips tags={item.tags} folderId={item.folderId} /> : null,
                };
                return (
                  <FileEntry
                    key={fk}
                    item={listItem}
                    file={item}
                    height={rowHeight(item)}
                    grid={viewMode === 'grid'}
                    state={{ selectionMode: selectedFileIds.size > 0, selected: isSelected, open: isOpen, contextTarget: contextTargetId === fk }}
                    rootProps={rootProps}
                    onToggleSelect={(e) => {
                      if (e.shiftKey) rangeSelectFiles(item);
                      else toggleFileSelected(item);
                    }}
                  />
                );
              }
              // A picture or a PDF in the grid: the first page or the picture
              // fills the tile, and the name, the flags and the size sit on it.
              return (
                <button
                  key={fk}
                  {...rootProps}
                  data-item-id={item.noteId}
                  type="button"
                  className={`pn-lazy-card relative overflow-hidden text-start border transition group rounded-xl min-h-[132px] ${
                    isSelected
                      ? 'border-accent ring-2 ring-accent z-[1]'
                      : isOpen
                        ? 'border-accent ring-2 ring-accent/50 z-[1]'
                        : contextTargetId === fk
                          ? 'border-accent/70'
                          : 'border-divider hover:border-accent/60'
                  }`}
                >
                  {isPdfFileItem(item)
                    ? <LazyPdfCover uuid={item.uuid} />
                    : <LazyPicture src={fileItemMediaRef(item).src} />}
                  <div className="absolute inset-0 pointer-events-none bg-gradient-to-t from-black/85 via-black/30 to-black/10" />
                  <div className="absolute inset-x-0 bottom-0 p-2.5">
                    <div className="text-compact font-semibold text-white truncate flex items-center gap-1.5">
                      <ItemFlags flags={shownFlags(flags, listPrefs.showStatus)} size={11} onImage />
                      <span data-slot="title" className="truncate" dir="auto"><ResultText text={item.label} /></span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <span className="text-meta text-white/85 truncate">{item.standalone ? getFileTypeLabel(item) : <ResultText text={item.noteTitle} />}</span>
                      {listPrefs.showSize && item.size > 0 && <span className="text-meta text-white/85 shrink-0">{formatBytes(item.size)}</span>}
                    </div>
                  </div>
                  {selectedFileIds.size > 0 && (
                    <span
                      role="checkbox"
                      aria-checked={isSelected}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (e.shiftKey) rangeSelectFiles(item);
                        else toggleFileSelected(item);
                      }}
                      className={`absolute start-2 top-2 z-10 w-5 h-5 rounded border-2 flex items-center justify-center cursor-pointer transition ${
                        isSelected ? 'bg-accent-fill border-accent-fill text-white' : 'border-white/80 bg-black/30'
                      }`}
                    >
                      {isSelected && <Check size={12} />}
                    </span>
                  )}
                </button>
              );
              };
              const renderBand = (
                items: FileItem[],
                bandGrouping: typeof standaloneGrouping,
                limit: number,
              ) => {
                if (limit <= 0) return null;
                return bandGrouping.entries
                  ? bandGrouping.entries.slice(0, limit).map((e) =>
                      e.kind === 'header'
                        ? bandGrouping.header(e, isGrid)
                        : (
                          <ListRowDepth key={fileItemKey(e.item)} depth={isGrid ? 0 : e.depth}>
                            {renderFileItem(e.item, bandGrouping.pinnedGroup)}
                          </ListRowDepth>
                        ),
                    )
                  : items.slice(0, limit).map((item) => renderFileItem(item, bandGrouping.pinnedGroup));
              };
              if (!showSections) {
                return renderBand(standaloneFiles, standaloneGrouping, list.reveal.visible);
              }
              const standaloneBudget = Math.min(list.reveal.visible, standaloneRevealCount);
              const otherBudget = Math.max(0, list.reveal.visible - standaloneRevealCount);
              const filesContent = !filesFolded && renderBand(standaloneFiles, standaloneGrouping, standaloneBudget);
              const otherContent = !otherFolded && renderBand(otherFiles, otherGrouping, otherBudget);
              if (isGrid) {
                return (
                  <>
                    {standaloneFiles.length > 0 && sections.header('files', t('shell:tagsRail.files'), standaloneFiles.length, true, true)}
                    {filesContent}
                    {sections.header('other', t('filesList.inOtherItems'), otherFiles.length, standaloneFiles.length === 0, true)}
                    {otherContent}
                  </>
                );
              }
              return (
                <>
                  {standaloneFiles.length > 0 && (
                    <div>
                      {sections.header('files', t('shell:tagsRail.files'), standaloneFiles.length, true, false)}
                      {filesContent}
                    </div>
                  )}
                  <div>
                    {sections.header('other', t('filesList.inOtherItems'), otherFiles.length, standaloneFiles.length === 0, false)}
                    {otherContent}
                  </div>
                </>
              );
            })()}
            {list.reveal.reserved > 0 && <div aria-hidden="true" style={{ height: list.reveal.reserved }} />}
            {/* The standing "a filter is on" entry, shared with the other
                scoped pillars (ListFilterChips.tsx owns it). `FilteredEmpty`
                above answers the empty case; this one answers the quiet one,
                where the pane still has rows and a short list reads as every
                file there is. A `div` rather than the `li` the other pillars
                pass: this pane's rows are buttons in a plain container.
                Left out while files are selected, for the reason the import
                offer is elsewhere: it is not a selectable item. */}
            {showFilterEntry && (
              <ActiveFilterEntry
                folderName={activeFolderName}
                tag={activeTag}
                onClearFolder={onClearFolder}
                onClearTag={onClearTag}
                variant={viewMode === 'grid' ? 'tile' : 'row'}
                as="div"
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A file as a list row or a grid tile: the item the Files pane builds, with
 * the color of the parent note's tags or folder, which a file shares with it.
 */
function FileEntry({ item, file, height, grid, state, rootProps, onToggleSelect }: {
  item: Omit<ListItem, 'look'>;
  file: FileItem;
  height: number;
  grid: boolean;
  state: ItemState;
  rootProps: ItemRootProps;
  onToggleSelect: (e: React.MouseEvent) => void;
}) {
  const look = useNoteLook(file.noteId, file.tags, file.folderId);
  const Layout = grid ? ItemTile : ItemRow;
  const style = look ? itemLookDraw(look).row : undefined;
  return (
    <Layout
      as="button"
      item={{ ...item, look: look ? { color: look.color, style: look.style, css: style } : null }}
      state={state}
      // Intrinsic sizes exclude the 16px of padding and the separator.
      rootProps={grid ? rootProps : { ...rootProps, style: { ...style, containIntrinsicBlockSize: `auto ${height - 17}px` } }}
      onToggleSelect={onToggleSelect}
    />
  );
}
