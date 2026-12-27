import type { Dispatch, SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import { Trans } from 'react-i18next';
import { ConfirmModal } from '../ConfirmModal';
import { DeleteNoteModal } from '../DeleteNoteModal';
import { EmptyTrashModal } from '../EmptyTrashModal';
import { NeverBackedUpNotice } from '../neverBackedUp';
import type { useMultiSelect } from '../useMultiSelect';
import type { useEmptyTrash, useTrashActions } from './useTrashActions';

type DeleteTarget = { id: string; title: string } | null;

export function renderEmptyTrash(args: Pick<ReturnType<typeof useEmptyTrash>, 'emptyTrashIds' | 'confirmEmptyTrash' | 'closeEmptyTrash'>) {
  const { emptyTrashIds, confirmEmptyTrash, closeEmptyTrash } = args;
  return emptyTrashIds && (
    <EmptyTrashModal
      noteCount={emptyTrashIds.length}
      noteIds={emptyTrashIds}
      onConfirm={() => void confirmEmptyTrash()}
      onClose={closeEmptyTrash}
    />
  );
}

export function renderDeleteNote(args: {
  deleteConfirm: DeleteTarget;
  setDeleteConfirm: Dispatch<SetStateAction<DeleteTarget>>;
  handlePermanentlyDelete: ReturnType<typeof useTrashActions>['handlePermanentlyDelete'];
}) {
  const { deleteConfirm, handlePermanentlyDelete, setDeleteConfirm } = args;
  return deleteConfirm && (
    <DeleteNoteModal
      noteTitle={deleteConfirm.title}
      noteId={deleteConfirm.id}
      onConfirm={() => void handlePermanentlyDelete(deleteConfirm.id)}
      onClose={() => setDeleteConfirm(null)}
    />
  );
}

export function renderBulkDelete(args: Pick<ReturnType<typeof useMultiSelect>,
  'bulkDeletePending' | 'executeBulkDelete' | 'dismissBulkDelete'
> & { t: TFunction<'notes'> }) {
  const { bulkDeletePending, t, executeBulkDelete, dismissBulkDelete } = args;
  return bulkDeletePending && (
    <ConfirmModal
      title={t('shell:contextMenu.deleteForever')}
      confirmLabel={t('shell:contextMenu.deleteForever')}
      variant="danger"
      onConfirm={() => void executeBulkDelete()}
      onClose={dismissBulkDelete}
    >
      <Trans
        i18nKey="common:emptyTrash.body"
        count={bulkDeletePending.length}
        values={{ count: bulkDeletePending.length }}
        components={{ highlight: <span className="font-medium text-pn" /> }}
      />
      <NeverBackedUpNotice ids={bulkDeletePending} />
    </ConfirmModal>
  );
}
