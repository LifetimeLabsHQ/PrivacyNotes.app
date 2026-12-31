import { Suspense } from 'react';
import type { TFunction } from 'i18next';
import { lazyModal } from '../chunkLoad';
import { Snackbar } from '../ui';
import { FolderDeleteConfirm } from './FolderDeleteConfirm';
import type { useFolderActions } from './useFolderActions';
import type { useSettingsState } from './useShellState';
import type { useSpaceMoves } from './useSpaceMoves';
import type { useSpaceActions, useSpacesState } from './useSpacesState';

const CreateSpaceModalLazy = lazyModal(() => import('../i18n').then((i) => i.ensureCollabLoaded()).then(() => import('../CreateSpaceModal')).then((m) => m.CreateSpaceModal));
const SpacePickerModalLazy = lazyModal(() => import('../SpacePickerModal').then((m) => m.SpacePickerModal));

export function renderSpacePicker(args: Pick<ReturnType<typeof useSpaceMoves>, 'spacePicker' | 'setSpacePicker'>) {
  const { spacePicker, setSpacePicker } = args;
  return spacePicker && (
    <Suspense fallback={null}>
      <SpacePickerModalLazy
        excludeSpace={spacePicker.excludeSpace}
        onPick={spacePicker.onPick}
        onClose={() => setSpacePicker(null)}
      />
    </Suspense>
  );
}

export function renderCreateSpace(args: Pick<ReturnType<typeof useSpaceActions>, 'createSpaceOpen' | 'setCreateSpaceOpen'>) {
  const { createSpaceOpen, setCreateSpaceOpen } = args;
  return createSpaceOpen && (
    <Suspense fallback={null}>
      <CreateSpaceModalLazy
        initialMode={createSpaceOpen === 'default' ? undefined : createSpaceOpen}
        onClose={() => setCreateSpaceOpen(false)}
      />
    </Suspense>
  );
}

export function renderFolderDelete(args: Pick<ReturnType<typeof useFolderActions>,
  'folderDeleteConfirm' | 'setFolderDeleteConfirm' | 'handleDeleteFolder'
> & { userSettings: ReturnType<typeof useSettingsState>['userSettings'] }) {
  const { folderDeleteConfirm, userSettings, setFolderDeleteConfirm, handleDeleteFolder } = args;
  return folderDeleteConfirm && (
    <FolderDeleteConfirm
      folders={userSettings.folders}
      id={folderDeleteConfirm.id}
      name={folderDeleteConfirm.name}
      onDelete={(withSubfolders) => {
        const id = folderDeleteConfirm.id;
        setFolderDeleteConfirm(null);
        void handleDeleteFolder(id, withSubfolders);
      }}
      onClose={() => setFolderDeleteConfirm(null)}
    />
  );
}

export function renderSpaceToast(args: Pick<ReturnType<typeof useSpaceMoves>, 'spaceToast' | 'setSpaceToast' | 'spaceToastTimer'> & {
  t: TFunction<'notes'>;
  handleMoveFolderToSpace: ReturnType<typeof useFolderActions>['handleMoveFolderToSpace'];
  spaceName: ReturnType<typeof useSpacesState>['spaceName'];
}) {
  const { spaceToast, t, handleMoveFolderToSpace, spaceToastTimer, setSpaceToast, spaceName } = args;
  return spaceToast && (
    <Snackbar
      actionLabel={t('editor.undo')}
      onAction={() => {
        if (spaceToast.undo) void spaceToast.undo();
        else if (handleMoveFolderToSpace(spaceToast.id, spaceToast.from) === false) return;
        window.clearTimeout(spaceToastTimer.current);
        setSpaceToast(null);
      }}
    >
      {t('shell:spaces.movedToSpace', { folder: spaceToast.name, space: spaceName(spaceToast.to) })}
    </Snackbar>
  );
}
