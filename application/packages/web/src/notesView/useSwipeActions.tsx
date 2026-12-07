import { useEffect, useMemo, useRef, useCallback, type Dispatch, type SetStateAction } from 'react';
import { closeOpenSwipeRow, type SwipeRowAction } from '../swipeRow';
import { isDemoMode } from '../demo';
import type { LocalNote } from '../db';
import { DotsThree, ArrowCounterClockwise, Trash, BoxArrowUp, BoxArrowDown } from '../icons';
import { deriveDisplayTitle } from '../notesViewUtils';
import type { Authed } from './shellTypes';
import type { TFunction } from 'i18next';
import type { ContextMenuItem, useContextMenu } from '../ContextMenu';
import type { useShellState } from './useShellState';

/**
 * The actions of a swiped list row, and the pull-to-sync target.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useSwipeActions(args: {
  shell: ReturnType<typeof useShellState>;
  selectionMode: boolean;
  auth: Authed;
  runSync: () => Promise<void>;
  refreshStorage: () => Promise<void>;
  t: TFunction<"notes", undefined>;
  buildNoteMenu: (n: LocalNote, opts?: { alone?: boolean; }) => ContextMenuItem[];
  ctxMenu: ReturnType<typeof useContextMenu>;
  handleToggleArchive: (id: string, archived: boolean) => Promise<void>;
  requestTrash: (ids: string[], ask?: boolean) => void;
  handleRestore: (id: string) => Promise<void>;
  setDeleteConfirm: Dispatch<SetStateAction<{ id: string; title: string; } | null>>;
  isNoteLocked: (n: LocalNote) => boolean;
}) {
  const {
    shell, selectionMode, auth, runSync, refreshStorage, t, buildNoteMenu, ctxMenu, handleToggleArchive, requestTrash,
    handleRestore, setDeleteConfirm, isNoteLocked,
  } = args;
  const { view, selectedId, syncPaused } = shell;
  // Close any open swiped row when switching views, opening an item, or entering selection mode.
  useEffect(() => {
    closeOpenSwipeRow();
  }, [selectionMode, view, selectedId]);

  const pullToSyncTarget = useMemo(() => ({
    available: auth.status === 'authenticated' && !isDemoMode() && !auth.localOnly && !syncPaused,
    run: async () => {
      await runSync();
      refreshStorage();
    },
  }), [auth.status, auth.localOnly, syncPaused, runSync, refreshStorage]);

  const swipeDepsRef = useRef({
    t,
    buildNoteMenu,
    openMenu: ctxMenu.open,
    handleToggleArchive,
    requestTrash,
    handleRestore,
    setDeleteConfirm,
    isNoteLocked,
  });
  swipeDepsRef.current = {
    t,
    buildNoteMenu,
    openMenu: ctxMenu.open,
    handleToggleArchive,
    requestTrash,
    handleRestore,
    setDeleteConfirm,
    isNoteLocked,
  };
  const swipeActionsForNote = useCallback((note: LocalNote): SwipeRowAction[] => {
    const d = swipeDepsRef.current;
    const openMore = (btn: HTMLElement) => {
      const rect = btn.getBoundingClientRect();
      const rtl = document.documentElement.dir === 'rtl';
      d.openMenu(
        {
          clientX: rtl ? rect.left : rect.right,
          clientY: rect.bottom + 4,
          preventDefault() {},
          stopPropagation() {},
        },
        d.buildNoteMenu(note, { alone: true }),
        false,
        undefined,
        true,
      );
    };
    const more: SwipeRowAction = {
      key: 'more',
      label: d.t('shell:selectionToolbar.more'),
      icon: <DotsThree />,
      tone: 'neutral',
      onTrigger: openMore,
    };
    if (note.trashed === 1) {
      return [
        more,
        {
          key: 'restore',
          label: d.t('shell:contextMenu.restore'),
          shortLabel: d.t('shell:contextMenu.restore'),
          icon: <ArrowCounterClockwise />,
          tone: 'accent',
          onTrigger: () => void d.handleRestore(note.id),
        },
        {
          key: 'delete-forever',
          label: d.t('shell:contextMenu.deleteForever'),
          shortLabel: d.t('common:actions.delete'),
          icon: <Trash />,
          tone: 'danger',
          onTrigger: () => d.setDeleteConfirm({ id: note.id, title: deriveDisplayTitle(note, d.isNoteLocked(note)) }),
        },
      ];
    }
    const archiveLabel = note.archived === 1
      ? d.t('shell:contextMenu.unarchive')
      : d.t('shell:contextMenu.archive');
    return [
      more,
      {
        key: 'archive',
        label: archiveLabel,
        shortLabel: archiveLabel,
        icon: note.archived === 1 ? <BoxArrowUp /> : <BoxArrowDown />,
        tone: 'accent',
        onTrigger: () => void d.handleToggleArchive(note.id, note.archived !== 1),
      },
      {
        key: 'delete',
        label: d.t('common:actions.delete'),
        shortLabel: d.t('common:actions.delete'),
        icon: <Trash />,
        tone: 'danger',
        onTrigger: () => d.requestTrash([note.id]),
      },
    ];
  }, []);
  return { pullToSyncTarget, swipeActionsForNote };
}
