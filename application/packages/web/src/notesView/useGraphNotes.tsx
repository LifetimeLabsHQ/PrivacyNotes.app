import { useCallback, useMemo } from 'react';
import type { LocalNote } from '../db';
import { SuggestChips } from '../plugins/SuggestChips';
import { NO_NOTES } from '../notesViewUtils';
import { notesById } from '../notesById';
import type { useNoteEditing } from '../useNoteEditing';
import type { useFolderActions } from './useFolderActions';
import type { useLockGateCore } from './useLockGate';
import type { useNoteIndexes } from './useNoteIndexes';
import type { useShellState, useSettingsState } from './useShellState';

export function useGraphNotes(args: Pick<ReturnType<typeof useNoteEditing>, 'handleTagsChange' | 'editingBodyRef'>
  & Pick<ReturnType<typeof useLockGateCore>, 'graphIsNoteLocked' | 'gatedIdsKey'> & {
    settingsBag: ReturnType<typeof useSettingsState>;
    relatedIndexVersion: ReturnType<typeof useNoteIndexes>['relatedIndexVersion'];
    foldersUnlocked: boolean;
    handleMoveNotesToFolder: ReturnType<typeof useFolderActions>['handleMoveNotesToFolder'];
    showGraph: ReturnType<typeof useShellState>['showGraph'];
  }) {
  const {
    settingsBag, graphIsNoteLocked, gatedIdsKey, relatedIndexVersion, foldersUnlocked, handleTagsChange,
    handleMoveNotesToFolder, showGraph, editingBodyRef,
  } = args;
  const { notes, userSettings } = settingsBag;

  // Share one lookup across both panes, only if an eligible tag row asks for it.
  const getNotesById = useMemo(() => {
    let rows: ReadonlyMap<string, LocalNote> | undefined;
    return () => (rows ??= notesById(notes));
  }, [notes]);
  const suggestChipsFor = useCallback(
    (note: LocalNote) => (
      <SuggestChips
        note={note}
        getNotesById={getNotesById}
        isNoteLocked={graphIsNoteLocked}
        gatedIdsKey={gatedIdsKey}
        relatedIndexVersion={relatedIndexVersion}
        folders={userSettings.folders}
        foldersUnlocked={foldersUnlocked}
        onAddTag={(tag) => void handleTagsChange(note.id, [...note.tags, tag])}
        onMove={(folderId) => void handleMoveNotesToFolder([note.id], folderId)}
      />
    ),
    [getNotesById, graphIsNoteLocked, gatedIdsKey, relatedIndexVersion, userSettings.folders, foldersUnlocked, handleTagsChange, handleMoveNotesToFolder],
  );

  const graphNotes = useMemo(
    () => (showGraph
      ? notes
          .filter((n) => n.type !== 'template')
          .map((n) => {
            const live = editingBodyRef.current.get(n.id);
            return live !== undefined && live !== n.body ? { ...n, body: live } : n;
          })
      : NO_NOTES),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- editingBodyRef is a stable ref initialized above.
    [showGraph, notes],
  );

  return { suggestChipsFor, graphNotes };
}
