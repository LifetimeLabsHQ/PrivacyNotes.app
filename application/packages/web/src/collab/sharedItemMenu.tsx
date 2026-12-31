/**
 * Right-click item menu and selection-toolbar More menu builders for Shared
 * Spaces, matching PrivacyNotes' canonical context menu structure strictly
 * inside the isolated Space boundary.
 */

import type { TFunction } from 'i18next';
import type { LocalNote } from '../db';
import type { FolderDef } from '../folders';
import type { ContextMenuItem } from '../ContextMenu';
import { hasMarkdownTable } from '../spreadsheet/spreadsheetLayout';
import {
  EXPORT_GLYPHS,
  Export,
  iconCheckbox,
  iconCopy,
  iconEditPencil,
  iconExternal,
  iconFolder,
  iconPin,
  iconReadOnly,
  iconRestore,
  iconTag,
  iconTrash,
} from '../icons';
import type { View } from '../views';
import type { useSharedExports } from './useSharedExports';

const NOOP = () => {};

export interface SharedItemMenuDeps {
  t: TFunction<['collab', 'common', 'notes', 'shell']>;
  view: View;
  readOnly: boolean;
  folders: readonly FolderDef[];
  liveSelectedIds: ReadonlySet<string>;
  selectedNotes: readonly LocalNote[];
  selectionAllStarred: boolean;
  selectionAllLocked: boolean;
  exportsApi: ReturnType<typeof useSharedExports>;
  clearSelection: () => void;
  toggleSelected: (id: string) => void;
  onOpenBookmark: (note: LocalNote) => void;
  onCopyBookmarkUrl: (note: LocalNote) => void;
  onSelectNote: (id: string) => void;
  onToggleStar: (ids: string[], starred: boolean) => void;
  onToggleLocked: (ids: string[], locked: boolean) => void;
  onDuplicateItems: (ids: string[]) => void;
  onOpenTagPicker: (ids: string[]) => void;
  onOpenFolderPicker: (ids: string[]) => void;
  onMoveToFolder: (ids: string[], folderId: string | null) => void;
  onTrashItems: (ids: string[]) => void;
  onRestoreItems: (ids: string[]) => void;
  onDeleteForeverItems: (ids: string[]) => void;
}

export function buildSharedItemMenu(deps: SharedItemMenuDeps, note: LocalNote, opts?: { alone?: boolean }): ContextMenuItem[] {
  const {
    t, view, readOnly, folders, liveSelectedIds, selectedNotes, selectionAllStarred, selectionAllLocked,
    exportsApi, clearSelection, toggleSelected, onOpenBookmark, onCopyBookmarkUrl, onSelectNote,
    onToggleStar, onToggleLocked, onDuplicateItems, onOpenTagPicker, onOpenFolderPicker, onMoveToFolder,
    onTrashItems, onRestoreItems, onDeleteForeverItems,
  } = deps;
  const alone = Boolean(opts?.alone);
  const isMulti = !alone && liveSelectedIds.size > 1 && liveSelectedIds.has(note.id);
  const targetIds = isMulti ? [...liveSelectedIds] : [note.id];
  const targetNotes = isMulti ? selectedNotes : [note];
  const isSelected = !alone && liveSelectedIds.has(note.id);
  const isCanvasType = note.type === 'drawing' || note.type === 'canvas' || note.type === 'doodle';

  if (view === 'trash') {
    if (readOnly) return [];
    return [
      ...(alone ? [] : [
        {
          label: isMulti
            ? t('notes:selection.deselectAll')
            : isSelected ? t('shell:contextMenu.deselect') : t('shell:contextMenu.select'),
          icon: iconCheckbox(),
          onSelect: () => (isMulti ? clearSelection() : toggleSelected(note.id)),
        },
        { type: 'separator' as const },
      ]),
      {
        label: t('shell:contextMenu.restore'),
        icon: iconRestore(),
        success: true,
        onSelect: () => {
          onRestoreItems(targetIds);
          if (isMulti) clearSelection();
        },
      },
      {
        label: t('shell:contextMenu.deleteForever'),
        icon: iconTrash(),
        destructive: true,
        onSelect: () => {
          onDeleteForeverItems(targetIds);
          if (isMulti) clearSelection();
        },
      },
    ];
  }

  const items: ContextMenuItem[] = [];

  if (!isMulti && note.type === 'link') {
    items.push(
      { label: t('shell:contacts.open'), icon: iconExternal(), onSelect: () => onOpenBookmark(note) },
      { label: t('shell:contextMenu.copyBookmarkUrl'), icon: iconCopy(), onSelect: () => onCopyBookmarkUrl(note) },
    );
    if (!readOnly) {
      items.push({ label: t('shell:contextMenu.editBookmark'), icon: iconEditPencil(), onSelect: () => onSelectNote(note.id) });
    }
    items.push({ type: 'separator' });
  }

  if (!readOnly) {
    if (!alone) {
      items.push(
        {
          label: isMulti
            ? t('notes:selection.deselectAll')
            : isSelected ? t('shell:contextMenu.deselect') : t('shell:contextMenu.select'),
          icon: iconCheckbox(),
          onSelect: () => (isMulti ? clearSelection() : toggleSelected(note.id)),
        },
        { type: 'separator' },
      );
    }

    const allPinned = isMulti ? selectionAllStarred : note.starred === 1;
    const allLocked = isMulti ? selectionAllLocked : note.locked === 1;
    items.push(
      {
        label: allPinned ? t('shell:contextMenu.unpin') : t('shell:contextMenu.pin'),
        icon: iconPin(allPinned),
        onSelect: () => onToggleStar(targetIds, !allPinned),
      },
      {
        label: t('shell:selectionToolbar.tag'),
        icon: iconTag(),
        onSelect: () => onOpenTagPicker(targetIds),
      },
      {
        label: isMulti
          ? (allLocked ? t('shell:contextMenu.makeEditable') : t('shell:contextMenu.makeReadOnly'))
          : t('notes:noteRow.readOnly'),
        icon: iconReadOnly(),
        checked: !isMulti && note.locked === 1,
        onSelect: () => onToggleLocked(targetIds, !allLocked),
      },
      { type: 'separator' },
      {
        label: t('shell:contextMenu.duplicate'),
        icon: iconCopy(),
        onSelect: () => {
          onDuplicateItems(targetIds);
          if (isMulti) clearSelection();
        },
      },
      {
        label: t('shell:contextMenu.moveToFolder'),
        icon: iconFolder(),
        onSelect: () => onOpenFolderPicker(targetIds),
        submenu: [
          {
            label: t('shell:folders.unfiled'),
            checked: !isMulti && !note.folderId,
            onSelect: () => onMoveToFolder(targetIds, null),
          },
          ...folders.map((f) => ({
            label: f.name,
            checked: !isMulti && note.folderId === f.id,
            onSelect: () => onMoveToFolder(targetIds, f.id),
          })),
        ],
      },
    );
  }

  if (isMulti || (!isCanvasType && note.type !== 'file')) {
    if (items.length > 0) items.push({ type: 'separator' });
    items.push({
      label: t('shell:selectionToolbar.export'),
      icon: <Export aria-hidden="true" />,
      onSelect: NOOP,
      submenu: isMulti
        ? [
            { label: t('shell:tagsRail.markdown'), icon: <EXPORT_GLYPHS.markdown aria-hidden="true" />, shortcut: '.zip', onSelect: () => void exportsApi.exportBulkMarkdown(targetNotes) },
            { label: t('notes:share.formatWebPage'), icon: <EXPORT_GLYPHS.html aria-hidden="true" />, shortcut: '.zip', onSelect: () => void exportsApi.exportBulkHtml(targetNotes) },
            { label: t('notes:share.formatWord'), icon: <EXPORT_GLYPHS.docx aria-hidden="true" />, shortcut: '.zip', onSelect: () => void exportsApi.exportBulkDocx(targetNotes) },
          ]
        : [
            { label: t('shell:tagsRail.markdown'), icon: <EXPORT_GLYPHS.markdown aria-hidden="true" />, shortcut: '.md', onSelect: () => void exportsApi.exportSingleMarkdown(note) },
            { label: t('notes:share.formatWebPage'), icon: <EXPORT_GLYPHS.html aria-hidden="true" />, shortcut: '.html', onSelect: () => void exportsApi.exportSingleHtml(note) },
            { label: t('notes:share.formatPicture'), icon: <EXPORT_GLYPHS.notePng aria-hidden="true" />, shortcut: '.png', onSelect: () => void exportsApi.exportSingleImage(note, 'png') },
            { label: t('notes:share.formatPicture'), icon: <EXPORT_GLYPHS.noteJpg aria-hidden="true" />, shortcut: '.jpg', onSelect: () => void exportsApi.exportSingleImage(note, 'jpg') },
            { label: t('notes:share.formatWord'), icon: <EXPORT_GLYPHS.docx aria-hidden="true" />, shortcut: '.docx', onSelect: () => void exportsApi.exportSingleDocx(note) },
            ...(hasMarkdownTable(note.body ?? '')
              ? [
                  { label: t('shell:fileTypes.spreadsheet'), icon: <EXPORT_GLYPHS.xlsx aria-hidden="true" />, shortcut: '.xlsx', onSelect: () => void exportsApi.exportSingleXlsx(note) },
                  { label: t('notes:share.formatCsv'), icon: <EXPORT_GLYPHS.csv aria-hidden="true" />, shortcut: '.csv', onSelect: () => void exportsApi.exportSingleCsv(note) },
                ]
              : []),
            { type: 'separator' },
            { label: t('notes:share.printTitle'), icon: <EXPORT_GLYPHS.print aria-hidden="true" />, onSelect: () => void exportsApi.printNote(note) },
          ],
    });
  }

  if (!readOnly) {
    items.push(
      { type: 'separator' },
      {
        label: t('common:actions.delete'),
        icon: iconTrash(),
        destructive: true,
        onSelect: () => {
          onTrashItems(targetIds);
          if (isMulti) clearSelection();
        },
      },
    );
  }

  return items;
}

export function buildSharedSelectionMore(deps: Pick<
  SharedItemMenuDeps,
  't' | 'readOnly' | 'liveSelectedIds' | 'selectionAllLocked' | 'onToggleLocked' | 'onDuplicateItems' | 'clearSelection'
>): ContextMenuItem[] {
  const { t, readOnly, liveSelectedIds, selectionAllLocked, onToggleLocked, onDuplicateItems, clearSelection } = deps;
  if (readOnly || liveSelectedIds.size === 0) return [];
  const ids = [...liveSelectedIds];
  return [
    {
      label: selectionAllLocked ? t('shell:contextMenu.makeEditable') : t('shell:contextMenu.makeReadOnly'),
      icon: iconReadOnly(),
      onSelect: () => onToggleLocked(ids, !selectionAllLocked),
    },
    {
      label: t('shell:contextMenu.duplicate'),
      icon: iconCopy(),
      onSelect: () => {
        onDuplicateItems(ids);
        clearSelection();
      },
    },
  ];
}
