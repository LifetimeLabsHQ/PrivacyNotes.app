import { useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { Stack } from '../icons';
import { SpaceGlyph, SpaceMoveLabel, spaceMoveText } from '../SpaceSwitch';
import type { LocalNote } from '../db';
import type { FolderDef } from '../folders';
import type { ItemStyles } from '../itemStyles';
import { foldersIn, noteSpace, storedRootSpace, type ResolvedSpace, type SpaceId, type SpaceView } from '../spaces';
import type { UpgradeTrigger } from '../UpgradeModal';
import type { useFolderActions } from './useFolderActions';

type FolderActions = ReturnType<typeof useFolderActions>;

/**
 * Moving folders and items between active spaces, and the space menu state
 * the sidebar draws. Spaces filter the lists only; nothing here touches sync
 * or export.
 */
export function useSpaceMoves({
  t,
  notes,
  folders,
  itemStyles,
  spacesOn,
  foldersUnlocked,
  proMark,
  view,
  filterSpace,
  liveSpaces,
  spaceName,
  setActiveSpace,
  spaceOfFolder,
  handleMoveFolderToSpace,
  handleCreateFolder,
  handleMoveNotesToFolder,
  setFolderPicker,
  flashToast,
  setDrawerOpen,
  setShowUpgrade,
}: {
  t: TFunction;
  notes: LocalNote[];
  folders: FolderDef[];
  itemStyles: ItemStyles;
  spacesOn: boolean;
  foldersUnlocked: boolean;
  /** Not Pro: non-active options carry the rocket, also in the demo where they work. */
  proMark: boolean;
  /** The open view of the switch. */
  view: SpaceView;
  /** The space the lists show, or null while All is open. */
  filterSpace: SpaceId | null;
  liveSpaces: ResolvedSpace[];
  spaceName: (view: SpaceView) => string;
  setActiveSpace: (view: SpaceView) => void;
  spaceOfFolder: Parameters<typeof foldersIn>[1];
  handleMoveFolderToSpace: FolderActions['handleMoveFolderToSpace'];
  handleCreateFolder: FolderActions['handleCreateFolder'];
  handleMoveNotesToFolder: FolderActions['handleMoveNotesToFolder'];
  setFolderPicker: FolderActions['setFolderPicker'];
  flashToast: (message: string) => void;
  setDrawerOpen: (open: boolean) => void;
  setShowUpgrade: (next: { trigger: UpgradeTrigger }) => void;
}) {
  // A root folder moved to another space leaves the tree on screen, so the
  // toast names where it went and offers Undo back to its stored slot.
  const [spaceToast, setSpaceToast] = useState<{ id: string; name: string; from: SpaceId; to: SpaceId } | null>(null);
  const spaceToastTimer = useRef<number | undefined>(undefined);
  const [spacePicker, setSpacePicker] = useState<{ excludeSpace?: SpaceId; onPick: (space: SpaceId) => void } | null>(null);

  const moveFolderToSpace = (id: string, to: SpaceId) => {
    const from = storedRootSpace(itemStyles, id);
    handleMoveFolderToSpace(id, to);
    const name = folders.find((f) => f.id === id)?.name ?? '';
    setSpaceToast({ id, name, from, to });
    window.clearTimeout(spaceToastTimer.current);
    spaceToastTimer.current = window.setTimeout(() => setSpaceToast(null), 5000);
  };

  /** Move one or more items into another space via its FolderPicker. A
   *  non-Personal space has no Unfiled row, so with one folder there is no
   *  choice to ask for: the items go straight in. With none, a folder named
   *  after the space is created atomically first. */
  const spaceMoveLabel = (to: SpaceId) => spaceMoveText(t, spaceName(to));
  const moveItemsToSpace = (ids: string[], to: SpaceId) => {
    const inSpace = to === 'personal' ? null : foldersIn(folders, spaceOfFolder, to);
    if (inSpace && inSpace.length <= 1) {
      const id = inSpace[0]?.id ?? handleCreateFolder(spaceName(to), null, to);
      if (!id) return;
      void handleMoveNotesToFolder(ids, id);
      flashToast(t('shell:spaces.itemMovedToSpace', { space: spaceName(to) }));
      return;
    }
    const folderIds = new Set(ids.map((id) => notes.find((n) => n.id === id)?.folderId ?? null));
    setFolderPicker({
      mode: 'note',
      noteIds: ids,
      currentFolderId: folderIds.size === 1 ? [...folderIds][0] ?? null : undefined,
      space: to,
    });
  };

  const folderMove = (id: string) => {
    const cur = spaceOfFolder.get(id) ?? 'personal';
    if (liveSpaces.length <= 2) {
      const to = liveSpaces.find((s) => s.id !== cur)?.id;
      if (!to) return undefined;
      return {
        label: <SpaceMoveLabel to={to} />,
        icon: <SpaceGlyph space={to} />,
        run: () => moveFolderToSpace(id, to),
      };
    }
    return {
      label: t('shell:spaces.moveToSpacePicker'),
      icon: <Stack aria-hidden="true" />,
      run: () => setSpacePicker({
        excludeSpace: cur,
        onPick: (to) => moveFolderToSpace(id, to),
      }),
    };
  };

  const spaceMove = spacesOn
    ? (ids: string[]) => {
        const distinct = filterSpace
          ? new Set<SpaceId>([filterSpace])
          : new Set(ids.map((id) => {
              const n = notes.find((x) => x.id === id);
              return n ? noteSpace(n, spaceOfFolder) : 'personal';
            }));
        const shared = distinct.size === 1 ? [...distinct][0]! : null;
        if (liveSpaces.length <= 2) {
          if (!shared) return undefined;
          const to = liveSpaces.find((s) => s.id !== shared)?.id;
          if (!to) return undefined;
          return {
            label: <SpaceMoveLabel to={to} />,
            icon: <SpaceGlyph space={to} />,
            run: (picked: string[]) => moveItemsToSpace(picked, to),
          };
        }
        return {
          label: t('shell:spaces.moveToSpacePicker'),
          icon: <Stack aria-hidden="true" />,
          run: (picked: string[]) => setSpacePicker({
            excludeSpace: shared ?? undefined,
            onPick: (to) => moveItemsToSpace(picked, to),
          }),
        };
      }
    : undefined;

  // A free account sees the switch too, on All: picking another space closes
  // the drawer, which would cover the window, and opens the upgrade window.
  // A Pro account that switched Spaces off sees no switch.
  const spacesRail = spacesOn
    ? {
        active: view,
        onChange: setActiveSpace,
        folderMove,
        locked: proMark,
      }
    : !foldersUnlocked
      ? {
          active: 'all' as const,
          locked: true,
          // All is the only view a free account has, so it is no choice.
          noAll: true,
          onChange: (to: SpaceView) => {
            if (to === 'all') return;
            setDrawerOpen(false);
            setShowUpgrade({ trigger: 'spaces' });
          },
        }
      : undefined;

  return {
    spaceToast,
    setSpaceToast,
    spaceToastTimer,
    spacePicker,
    setSpacePicker,
    moveFolderToSpace,
    spaceMoveLabel,
    spaceMove,
    spacesRail,
  };
}
