import type { Dispatch, SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import {
  ArrowSquareOut,
  ArrowsOutSimple,
  Browsers,
  Columns,
  Copy,
  Crosshair,
  LinkSimple,
  MapPin,
  NotePencil,
  PushPin,
  PushPinSlash,
  Tag,
  Trash,
} from '../../icons';
import type { ContextMenuItem } from '../../ContextMenu';
import type { LocalNote } from '../../db';
import type { LinkIndex } from '../../connectionsIndex';
import type { FolderDef } from '../../folders';
import { noteLinkTarget } from '../../noteLinks';
import { canStoreNoteLinks } from '../../noteLinkEdit';
import { readLocation } from '../../noteLocation';
import { deriveDisplayTitle } from '../../notesViewUtils';
import { isEligibleGraphItem, parseGraphSelectionId, resolveMissingTarget, type PlacedItem, type SavedGraphLayout } from '../graphModel';
import type { GraphToast, OpenNoteFn } from './types';

export interface BuildNodeContextMenuArgs {
  nodeId: string;
  docked: boolean;
  scopedNotes: readonly LocalNote[];
  notesById: ReadonlyMap<string, LocalNote>;
  foldersById: ReadonlyMap<string, FolderDef>;
  linkIndex: LinkIndex;
  isNoteLocked: (note: LocalNote) => boolean;
  focusNodeId: string | null;
  savedPositions: SavedGraphLayout;
  placedById: ReadonlyMap<string, PlacedItem>;
  isPro: boolean;
  canNewTab: boolean;
  canSideBySide?: (noteId: string) => boolean;
  onAddTag?: (noteId: string) => void;
  onUnlinkNotes?: (sourceId: string, targetId: string) => Promise<boolean>;
  onCreateMissingNote: (title: string, opts?: { keepOpen?: boolean }) => Promise<void>;
  openNote: OpenNoteFn;
  setExpandedFolderIds: Dispatch<SetStateAction<Set<string>>>;
  setFocusNodeId: Dispatch<SetStateAction<string | null>>;
  setFocusDepth: Dispatch<SetStateAction<1 | 2>>;
  setLinkPickerQuery: Dispatch<SetStateAction<string>>;
  setLinkPickerSourceId: Dispatch<SetStateAction<string | null>>;
  handleTogglePinNode: (id: string, pinned: boolean) => void;
  handleUnlinkNotes: (sourceId: string, targetId: string, allowUndo?: boolean) => Promise<boolean>;
  jumpToPlace: (id: string) => void;
  setToast: Dispatch<SetStateAction<GraphToast | null>>;
  t: TFunction;
}

export function buildNodeContextMenuItems(args: BuildNodeContextMenuArgs): ContextMenuItem[] | null {
  const {
    nodeId,
    docked,
    scopedNotes,
    notesById,
    foldersById,
    linkIndex,
    isNoteLocked,
    focusNodeId,
    savedPositions,
    placedById,
    isPro,
    canNewTab,
    canSideBySide,
    onAddTag,
    onUnlinkNotes,
    onCreateMissingNote,
    openNote,
    setExpandedFolderIds,
    setFocusNodeId,
    setFocusDepth,
    setLinkPickerQuery,
    setLinkPickerSourceId,
    handleTogglePinNode,
    handleUnlinkNotes,
    jumpToPlace,
    setToast,
    t,
  } = args;

  const parsed = parseGraphSelectionId(nodeId);
  if (parsed.kind === 'missing') {
    const missing = resolveMissingTarget(parsed.key, scopedNotes, linkIndex, isNoteLocked);
    const name = missing?.name ?? parsed.key;
    return [
      { type: 'header', label: name, keepCase: true },
      {
        label: t('notes:createNote.confirm'),
        icon: <NotePencil size={16} aria-hidden="true" />,
        onSelect: () => void (docked ? onCreateMissingNote(name, { keepOpen: true }) : onCreateMissingNote(name)),
      },
      {
        label: t('shell:shortcut.copyNoteLink'),
        icon: <Copy size={16} aria-hidden="true" />,
        onSelect: () => {
          void navigator.clipboard?.writeText(`[[${noteLinkTarget(name)}]]`);
          setToast({ message: t('shell:shortcut.copiedNoteLink') });
        },
      },
    ];
  }
  if (parsed.kind === 'folder') {
    const fid = parsed.folderId;
    const folder = foldersById.get(fid);
    return [
      { type: 'header', label: folder?.name ?? fid, keepCase: true },
      {
        label: t('notes:graph.expandFolder'),
        icon: <ArrowsOutSimple size={16} aria-hidden="true" />,
        onSelect: () => setExpandedFolderIds((prev) => new Set(prev).add(fid)),
      },
    ];
  }

  const note = notesById.get(nodeId);
  if (!note || !isEligibleGraphItem(note, isNoteLocked)) return null;
  const title = deriveDisplayTitle(note, false);
  const isFocused = focusNodeId === note.id;
  const isPinned = Boolean(savedPositions[note.id]?.pinned);
  const editable = note.locked !== 1 && canStoreNoteLinks(note.type);
  const hasPlace = Boolean(readLocation(note.trackers) ?? placedById.get(note.id));

  const items: ContextMenuItem[] = [
    { type: 'header', label: title, keepCase: true },
    {
      label: t('shell:contacts.open'),
      icon: <ArrowSquareOut size={16} aria-hidden="true" />,
      onSelect: () => openNote(note.id),
    },
  ];
  if (canNewTab) {
    items.push({
      label: t('shell:contextMenu.openInTab'),
      icon: <Browsers size={16} aria-hidden="true" />,
      onSelect: () => openNote(note.id, { newTab: true }),
    });
  }
  if (canSideBySide?.(note.id)) {
    items.push({
      label: t('shell:contextMenu.openSideBySide'),
      icon: <Columns size={16} aria-hidden="true" />,
      onSelect: () => openNote(note.id, { sideBySide: true }),
    });
  }
  items.push({ type: 'separator' });
  items.push({
    label: isFocused ? t('notes:graph.clearFocus') : t('notes:graph.focus2Hop'),
    icon: <Crosshair size={16} aria-hidden="true" />,
    onSelect: () => {
      if (isFocused) setFocusNodeId(null);
      else {
        setFocusNodeId(note.id);
        setFocusDepth(2);
      }
    },
  });
  if (editable) {
    items.push({
      label: t('notes:graph.linkTo'),
      icon: <LinkSimple size={16} aria-hidden="true" />,
      onSelect: () => {
        setLinkPickerQuery('');
        setLinkPickerSourceId(note.id);
      },
    });
  }
  if (onAddTag) {
    items.push({
      label: t('shell:selectionToolbar.tag'),
      icon: <Tag size={16} aria-hidden="true" />,
      onSelect: () => onAddTag(note.id),
    });
  }
  items.push({
    label: isPinned ? t('notes:graph.unpinPosition') : t('notes:graph.pinPosition'),
    icon: isPinned ? <PushPinSlash size={16} aria-hidden="true" /> : <PushPin size={16} aria-hidden="true" />,
    onSelect: () => handleTogglePinNode(note.id, !isPinned),
  });
  items.push({
    label: t('shell:shortcut.copyNoteLink'),
    icon: <Copy size={16} aria-hidden="true" />,
    onSelect: () => {
      void navigator.clipboard?.writeText(`[[${noteLinkTarget(title)}]]`);
      setToast({ message: t('shell:shortcut.copiedNoteLink') });
    },
  });
  if (hasPlace) {
    items.push({
      label: t('notes:location.showOnMap'),
      icon: <MapPin size={16} aria-hidden="true" />,
      pro: !isPro,
      onSelect: () => jumpToPlace(note.id),
    });
  }

  if (editable && onUnlinkNotes) {
    const outgoing = (linkIndex.outgoing.get(note.id)?.ids ?? [])
      .map((id) => notesById.get(id))
      .filter(
        (n): n is LocalNote =>
          Boolean(n && isEligibleGraphItem(n, isNoteLocked)),
      )
      .slice(0, 4);
    if (outgoing.length > 0) {
      items.push({ type: 'separator' });
      for (const tgt of outgoing) {
        const tgtTitle = deriveDisplayTitle(tgt, false);
        items.push({
          label: t('notes:graph.removeLinkTo', { title: tgtTitle }),
          icon: <Trash size={16} aria-hidden="true" />,
          destructive: true,
          onSelect: () => void handleUnlinkNotes(note.id, tgt.id),
        });
      }
    }
  }

  return items;
}
