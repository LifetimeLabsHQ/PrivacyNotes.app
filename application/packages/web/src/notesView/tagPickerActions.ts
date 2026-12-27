import type { Dispatch, SetStateAction } from 'react';
import type { TFunction } from 'i18next';
import { liveItemIds } from '../itemDrag';
import type { useMultiSelect } from '../useMultiSelect';
import type { useNoteLists } from './useNoteLists';
import type { useShellState } from './useShellState';

type TagPickerInputs = Pick<ReturnType<typeof useMultiSelect>, 'handleAddTagTo' | 'handleRemoveTagFrom' | 'selectedIds'> & {
  setImportToast: ReturnType<typeof useShellState>['setImportToast'];
  setTagPickerFor: Dispatch<SetStateAction<string[] | null>>;
  activeNotes: ReturnType<typeof useNoteLists>['activeNotes'];
  t: TFunction<'notes'>;
};

export function createTagPickerActions(args: TagPickerInputs) {
  const {
    handleAddTagTo, handleRemoveTagFrom, selectedIds, setImportToast, setTagPickerFor, activeNotes, t,
  } = args;

  /** Add one tag to the named items, then say how many got it (when toasting). */
  function applyTagTo(ids: string[], tag: string, showToast = true) {
    void handleAddTagTo(ids, tag).then((count) => {
      if (!showToast || count <= 0) return;
      setImportToast(t('toast.addedTag', { tag, count }));
      window.setTimeout(() => setImportToast(null), 3000);
    });
  }
  function removeTagFrom(ids: string[], tag: string, showToast = true) {
    void handleRemoveTagFrom(ids, tag).then(({ count }) => {
      if (!showToast || count <= 0) return;
      setImportToast(t('shell:selectionToolbar.removedTag', { tag, count }));
      window.setTimeout(() => setImportToast(null), 3000);
    });
  }
  const openBulkTagPicker = () => {
    const ids = Array.from(selectedIds);
    if (ids.length > 0) setTagPickerFor(ids);
  };
  /** A list item dropped on a sidebar tag row: the tag picker's add and
   *  message, for the live items among the ids the drag carried. */
  function dropOnTag(ids: string[], tag: string) {
    const live = liveItemIds(ids, activeNotes);
    if (live.length > 0) applyTagTo(live, tag);
  }

  return { applyTagTo, removeTagFrom, openBulkTagPicker, dropOnTag };
}
