import { useState, useEffect, useRef, type RefObject } from 'react';
import { searchSeedCandidates, searchBodyTerms } from '../search';
import { positiveSearchText, useLazySearchVersion } from '../search/lazySearch';
import { meaningSearch } from '../onDeviceAi';
import { attachmentSearch } from '../search/attachmentSearch';
import { jumpSource } from '../search/searchMode';
import { hasStructuredBody } from '../notesViewUtils';
import type { SourceTask } from '../tasks/extract';
import type { EditorHandle } from '../Editor';
import type { MarkdownSourceHandle } from '../MarkdownSourceEditor';
import type { TFunction } from 'i18next';
import type { LocalNote } from '../db';
import type { useShellState } from './useShellState';

/**
 * Jumps into the open note once its editor is mounted: to a file, to a heading, and to the hit of the list search.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useEditorJumps(args: {
  shell: ReturnType<typeof useShellState>;
  editorRef: RefObject<EditorHandle | null>;
  t: TFunction<"notes", undefined>;
  notes: LocalNote[];
  isNoteLockedRef: RefObject<(n: LocalNote) => boolean>;
  gatedIdsKey: string;
}) {
  const { shell, editorRef, t, notes, isNoteLockedRef, gatedIdsKey } = args;
  const { selectedId, flashToast, pinUnlockVersion, deferredSearch, selectedTag } = shell;
  const [pendingTask, setPendingTask] = useState<SourceTask | null>(null);
  useEffect(() => {
    if (!pendingTask) return;
    if (selectedId === pendingTask.owner.id) {
      if (isNoteLockedRef.current(pendingTask.owner)) return;
      const handle = editorRef.current ?? jumpSource.current;
      if (!handle) return;
      handle.scrollToTask(pendingTask);
    }
    setPendingTask(null);
  }, [pendingTask, selectedId, pinUnlockVersion, editorRef, isNoteLockedRef]);

  // Jump-to-file: set when a file row is clicked in the Files pillar; once
  // the target note's editor is mounted, scroll to the attachment/image and
  // flash it. State (not a ref) so the effect below re-runs when a new target
  // is set while the same note is already open. `rename` rides along so the
  // Rename row waits on the same gate: the chip inside the live editor opens
  // the field, so it cannot run until that editor is mounted and settled.
  const [pendingFileScroll, setPendingFileScroll] = useState<{ noteId: string; uuid: string; rename?: boolean } | null>(null);
  // Jump-to-heading, the same wait for a note-link to `[[Note#Heading]]`:
  // the note opens, then its heading scrolls to the top and flashes. A
  // closed lock keeps the target until the note is unlocked here.
  // A shortcut names its heading by a code instead of its words.
  const [pendingHeading, setPendingHeading] = useState<
    { noteId: string; heading: string; code?: undefined } | { noteId: string; code: string; heading?: undefined } | null
  >(null);
  useEffect(() => {
    if (!pendingHeading) return;
    if (selectedId !== pendingHeading.noteId) {
      setPendingHeading(null);
      return;
    }
    const handle = editorRef.current;
    if (!handle) return;
    if (pendingHeading.code !== undefined) handle.scrollToHeadingCode(pendingHeading.noteId, pendingHeading.code);
    else handle.scrollToHeading(pendingHeading.heading, () => flashToast(t('editor:noteLink.headingNotFound')));
    setPendingHeading(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingHeading, selectedId, pinUnlockVersion]);
  useEffect(() => {
    if (!pendingFileScroll) return;
    // User moved on to a different note - drop the stale target.
    if (selectedId !== pendingFileScroll.noteId) {
      setPendingFileScroll(null);
      return;
    }
    // Editor not mounted yet (PIN gate showing, or mid note-switch). Keep
    // the target; pinUnlockVersion bumps re-run this effect after unlock.
    const handle = editorRef.current;
    if (!handle) return;
    if (pendingFileScroll.rename) handle.startRenameFile(pendingFileScroll.uuid);
    else handle.scrollToFile(pendingFileScroll.uuid);
    setPendingFileScroll(null);
  }, [pendingFileScroll, selectedId, pinUnlockVersion]);
  // Jump-to-text, the twin of the file jump above: when the query settles or
  // the open note changes under an active query, the word the index matched in
  // the body goes to the editor, which opens the find bar on it. Several words
  // are the phrase itself; one word goes in the index's own spelling ("grow"
  // opens on "growth"). A title-only or tag-only hit seeds nothing. An emptied
  // query closes the bar the search opened and no other.
  const [searchJumpNudge, setSearchJumpNudge] = useState(0);
  const [pendingSearchTerm, setPendingSearchTerm] = useState<{ noteId: string; candidates: string[]; exactTag?: boolean; jump?: (to: EditorHandle | MarkdownSourceHandle) => void } | null>(null);
  const latestNotesForJumpRef = useRef(notes);
  latestNotesForJumpRef.current = notes;
  // A structured query seeds only its words to find ("tag:work encryption"
  // seeds "encryption"), never an operator or a negated word, and none until
  // its engine has loaded. A misspelled word holds nothing, so seeds nothing.
  const lazySearchVersion = useLazySearchVersion();
  // The Markdown source view has no rich editor, and a passage jump opens its bar too.
  const clearSearchHighlights = () => {
    editorRef.current?.clearSearchHighlight();
    jumpSource.current?.clearSearchHighlight();
  };
  useEffect(() => {
    if (deferredSearch.trim()) {
      const words = positiveSearchText(deferredSearch);
      if (!selectedId) return;
      const uuid = attachmentSearch()?.fileTarget(selectedId, deferredSearch);
      if (uuid) {
        clearSearchHighlights();
        setPendingFileScroll({ noteId: selectedId, uuid });
        return;
      }
      // No words to find in this note (an operator-only query, or none it
      // holds): an earlier query's highlight closes rather than lingers.
      const candidates = words.trim() ? searchSeedCandidates(words, searchBodyTerms(words, selectedId)) : [];
      // A note smart search found by meaning alone holds none of the words (a
      // word match never has a jump): it opens at the passage that matched
      // (search/meaningMerge.tsx).
      const jump = meaningSearch()?.jumpOf(selectedId);
      if (candidates.length > 0 || jump) setPendingSearchTerm({ noteId: selectedId, candidates, jump });
      else clearSearchHighlights();
      return;
    }
    if (selectedTag && selectedTag !== '__untagged__' && selectedId) {
      const note = latestNotesForJumpRef.current.find((n) => n.id === selectedId);
      if (note && !hasStructuredBody(note.type) && !isNoteLockedRef.current(note)) {
        // Hand directly to highlightSearch({ exactTag: true }), which inspects
        // the live ProseMirror doc (even before the 300ms save debounce flushes)
        // and closes any seeded bar cleanly if the note only carries a header tag.
        setPendingSearchTerm({ noteId: selectedId, candidates: [`#${selectedTag}`], exactTag: true });
        return;
      }
    }
    clearSearchHighlights();
  }, [deferredSearch, selectedTag, selectedId, searchJumpNudge, gatedIdsKey, lazySearchVersion]);
  // The hand-off waits for the editor the way the file jump does: state, not
  // a ref, so a PIN gate or a mid-switch re-runs it once the editor exists.
  // Both clears are guarded: when a query moves the selection, the effect
  // above queues the new note's seed in the same commit this one retires the
  // old note's, and a plain null here would retire both.
  useEffect(() => {
    if (!pendingSearchTerm) return;
    const retire = () => setPendingSearchTerm((cur) => (cur === pendingSearchTerm ? null : cur));
    if (selectedId !== pendingSearchTerm.noteId) {
      retire();
      return;
    }
    // A passage jump lands in the Markdown source view too, which has no rich editor.
    const { jump } = pendingSearchTerm;
    const handle = editorRef.current ?? (jump && jumpSource.current);
    if (!handle) return;
    if (jump) jump(handle);
    else handle.highlightSearch(pendingSearchTerm.candidates, pendingSearchTerm.exactTag ? { exactTag: true } : undefined);
    retire();
  }, [pendingSearchTerm, selectedId, pinUnlockVersion]);
  return { setPendingFileScroll, setPendingHeading, setPendingTask, setSearchJumpNudge };
}
