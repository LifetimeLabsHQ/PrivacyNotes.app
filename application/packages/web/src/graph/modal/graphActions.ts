import type { TFunction } from 'i18next';
import type { LocalNote } from '../../db';
import { canStoreNoteLinks } from '../../noteLinkEdit';
import { deriveDisplayTitle } from '../../notesViewUtils';
import { inSpace, type folderSpaces, type SpaceView } from '../../spaces';
import { isEligibleGraphItem } from '../graphModel';
import type { GraphModalProps, GraphToast } from './types';

type SpaceOfFolderMap = ReturnType<typeof folderSpaces>;

export function resolveSpaceForNote(
  noteId: string,
  currentSpace: SpaceView,
  notes: readonly LocalNote[],
  spaceOfFolder: SpaceOfFolderMap,
): SpaceView | null {
  if (currentSpace === 'all') return null;
  const target = notes.find((n) => n.id === noteId);
  if (target && !inSpace(target, currentSpace, spaceOfFolder)) {
    const filed = target.folderId ? spaceOfFolder.get(target.folderId) : undefined;
    return filed ?? 'personal';
  }
  return null;
}

export async function runUnlinkNotes(args: {
  sourceId: string;
  targetId: string;
  allowUndo: boolean;
  onUnlinkNotes?: GraphModalProps['onUnlinkNotes'];
  notesById: ReadonlyMap<string, LocalNote>;
  isNoteLocked: (note: LocalNote) => boolean;
  setToast: (toast: GraphToast | null) => void;
  t: TFunction;
}): Promise<boolean> {
  const { sourceId, targetId, allowUndo, onUnlinkNotes, notesById, isNoteLocked, setToast, t } = args;
  if (!onUnlinkNotes) return false;
  let undo: GraphToast['undo'];
  // A docked graph can stay open while the source moves between editors.
  const ok = await onUnlinkNotes(sourceId, targetId, allowUndo ? {
    offerUndo: restore => { undo = unlink => unlink?.(sourceId, targetId, { restore }); },
  } : undefined);
  const src = notesById.get(sourceId);
  const tgt = notesById.get(targetId);
  if (ok && src && tgt && isEligibleGraphItem(src, isNoteLocked) && isEligibleGraphItem(tgt, isNoteLocked)) {
    setToast({
      message: t('notes:graph.unlinkedToast', {
        source: deriveDisplayTitle(src, false),
        target: deriveDisplayTitle(tgt, false),
      }),
      undo,
    });
  }
  return ok;
}

export async function runLinkNotes(args: {
  sourceId: string;
  targetId: string;
  suggested: boolean;
  onLinkNotes: (sourceId: string, targetId: string, suggested?: boolean) => Promise<boolean>;
  onUnlinkNotes?: (sourceId: string, targetId: string) => Promise<boolean>;
  handleUnlinkNotes: (sourceId: string, targetId: string, allowUndo?: boolean) => Promise<boolean>;
  notesById: ReadonlyMap<string, LocalNote>;
  isNoteLocked: (note: LocalNote) => boolean;
  setToast: (toast: GraphToast | null) => void;
  t: TFunction;
}): Promise<boolean> {
  const {
    sourceId,
    targetId,
    suggested,
    onLinkNotes,
    onUnlinkNotes,
    handleUnlinkNotes,
    notesById,
    isNoteLocked,
    setToast,
    t,
  } = args;
  let fromId = sourceId;
  let toId = targetId;
  // If source cannot store note-links (e.g. a drawing, file, or read-only item) and target can,
  // flip the direction so Option/Alt+drag and suggested bridges still connect the two items.
  const s = notesById.get(sourceId);
  const tg = notesById.get(targetId);
  const sWritable = Boolean(s && s.locked !== 1 && canStoreNoteLinks(s.type));
  const tWritable = Boolean(tg && tg.locked !== 1 && canStoreNoteLinks(tg.type));
  if (!sWritable && tWritable) {
    fromId = targetId;
    toId = sourceId;
  }
  const ok = await onLinkNotes(fromId, toId, suggested);
  const src = notesById.get(fromId);
  const tgt = notesById.get(toId);
  if (ok && src && tgt && isEligibleGraphItem(src, isNoteLocked) && isEligibleGraphItem(tgt, isNoteLocked)) {
    setToast({
      message: t('notes:graph.linkedToast', {
        source: deriveDisplayTitle(src, false),
        target: deriveDisplayTitle(tgt, false),
      }),
      ...(onUnlinkNotes ? { undo: () => void handleUnlinkNotes(fromId, toId, false) } : {}),
    });
  } else if (!ok && src && isEligibleGraphItem(src, isNoteLocked)) {
    if (src.locked === 1) {
      setToast({
        message: t('notes:graph.linkReadOnlyToast', {
          title: deriveDisplayTitle(src, false),
        }),
      });
    } else if (!canStoreNoteLinks(src.type)) {
      setToast({
        message: t('notes:graph.linkUnsupportedToast'),
      });
    }
  }
  return ok;
}

export function runDismissSuggestion(args: {
  sourceId: string;
  targetId: string;
  onDismissSuggestion: (sourceId: string, targetId: string) => void;
  onUndismissSuggestion?: (sourceId: string, targetId: string) => void;
  notesById: ReadonlyMap<string, LocalNote>;
  isNoteLocked: (note: LocalNote) => boolean;
  setToast: (toast: GraphToast | null) => void;
  t: TFunction;
}): void {
  const { sourceId, targetId, onDismissSuggestion, onUndismissSuggestion, notesById, isNoteLocked, setToast, t } = args;
  onDismissSuggestion(sourceId, targetId);
  const src = notesById.get(sourceId);
  const tgt = notesById.get(targetId);
  if (src && tgt && isEligibleGraphItem(src, isNoteLocked) && isEligibleGraphItem(tgt, isNoteLocked)) {
    setToast({
      message: t('notes:graph.dismissedToast', {
        source: deriveDisplayTitle(src, false),
        target: deriveDisplayTitle(tgt, false),
      }),
      ...(onUndismissSuggestion ? { undo: () => onUndismissSuggestion(sourceId, targetId) } : {}),
    });
  }
}
