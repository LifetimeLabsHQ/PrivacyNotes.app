import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Folder, Plus } from '../icons';
import type { LocalNote } from '../db';
import { folderNamePath, type FolderDef } from '../folders';
import { meaningNeighbors, pluginsShown, useMeaningIndexReady, useMeaningState } from '../onDeviceAi';
import { isRelatedSource } from '../relatedLoader';
import { RowChip } from '../ui';
import { useSuggestionsOn } from './pluginState';
import { SUGGEST_NEIGHBORS, suggestFolder, suggestTags } from './smartSuggest';

/**
 * Tag and folder suggestions in a note's tag row: up to three "+ tag" chips and one
 * "Move to <folder>" chip, from the twenty nearest notes. Nothing changes until a tap.
 */
/** Whether suggestion chips can arrive in tag rows on this device (Smart connections on, index built, switch on): the editor keeps the tag row drawn while it holds, so late chips never push the text down. */
export function useSuggestChipsOn(): boolean {
  const on = useMeaningState().status === 'on';
  const ready = useMeaningIndexReady();
  const switchOn = useSuggestionsOn();
  return pluginsShown() && on && ready && switchOn;
}

export function SuggestChips({ note, getNotesById, isNoteLocked, gatedIdsKey, relatedIndexVersion, folders, foldersUnlocked, onAddTag, onMove }: {
  note: LocalNote;
  isNoteLocked: (note: LocalNote) => boolean;
  gatedIdsKey: string;
  relatedIndexVersion: number;
  getNotesById: () => ReadonlyMap<string, LocalNote>;
  folders: readonly FolderDef[];
  foldersUnlocked: boolean;
  onAddTag: (tag: string) => void;
  onMove: (folderId: string) => void;
}) {
  const { t } = useTranslation('notes');
  const shown = useSuggestChipsOn() && note.locked !== 1 && !isNoteLocked(note) && isRelatedSource(note);

  const { tags, folder } = useMemo(() => {
    if (!shown) return { tags: [] as string[], folder: null };
    const notesById = getNotesById();
    const live = (id: string) => {
      const n = notesById.get(id);
      return !!n && n.trashed === 0 && n.deleted === 0 && !isNoteLocked(n);
    };
    const neighbors = meaningNeighbors(note, (id) => !live(id), SUGGEST_NEIGHBORS);
    const nextTags = suggestTags(neighbors, (id) => notesById.get(id)?.tags ?? [], note.tags);
    const folderId = foldersUnlocked && !note.folderId ? suggestFolder(neighbors, (id) => notesById.get(id)?.folderId ?? null) : null;
    return { tags: nextTags, folder: folderId && folders.some((f) => f.id === folderId) ? folderId : null };
    // The note's text and tags, and the index, decide the vote.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, note.id, note.body, note.title, note.tags, note.folderId, getNotesById, isNoteLocked, gatedIdsKey, relatedIndexVersion, folders, foldersUnlocked]);

  if (!shown || (tags.length === 0 && !folder)) return null;
  return (
    <>
      {tags.map((tag) => (
        <RowChip key={tag} empty icon={<Plus className="shrink-0" aria-hidden="true" />} onClick={() => onAddTag(tag)}>
          {tag}
        </RowChip>
      ))}
      {folder && (
        <RowChip empty icon={<Folder className="shrink-0 text-label" aria-hidden="true" />} onClick={() => onMove(folder)}>
          {t('tags.suggestMove', { folder: folderNamePath([...folders], folder).join(' / ') })}
        </RowChip>
      )}
    </>
  );
}
