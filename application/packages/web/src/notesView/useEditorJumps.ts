import { useState, useEffect, useRef, type RefObject } from 'react';
import { searchSeedCandidates, searchBodyTerms } from '../search';
import { hasStructuredBody } from '../notesViewUtils';
import type { EditorHandle } from '../Editor';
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
  // Jump-to-file: set when a file row is clicked in the Files pillar; once
  // the target note's editor is mounted, scroll to the attachment/image and
  // flash it (GitHub #167). State (not a ref) so the effect below re-runs
  // when a new target is set while the same note is already open.
  // `rename` rides along so the Files pillar's Rename row waits on the same
  // gate: the field is opened by the chip inside the live editor, so it
  // cannot run until that editor is mounted and settled.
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
  // Jump-to-text, the twin of the file jump above (GitHub #288): the open
  // note follows the list search. Whenever the query settles or the open
  // note changes under an active query, the word the index matched in that
  // note's body goes to the editor, which opens the find bar on it - no
  // click needed, so a note that was already open lights up as the query is
  // typed. Several words are the phrase itself; one word goes in the
  // index's own spelling, so "grow" opens on "growth" and a one-letter typo
  // on the word as written (searchSeedCandidates); a title-only or tag-only
  // hit has nothing the editor can show and seeds nothing. An emptied query
  // closes the bar the search opened and no other. The nudge is a row click
  // (handleSelectNote).
  const [searchJumpNudge, setSearchJumpNudge] = useState(0);
  const [pendingSearchTerm, setPendingSearchTerm] = useState<{ noteId: string; candidates: string[]; exactTag?: boolean } | null>(null);
  const latestNotesForJumpRef = useRef(notes);
  latestNotesForJumpRef.current = notes;
  useEffect(() => {
    if (deferredSearch.trim()) {
      if (!selectedId) return;
      const candidates = searchSeedCandidates(deferredSearch, searchBodyTerms(deferredSearch, selectedId));
      if (candidates.length > 0) setPendingSearchTerm({ noteId: selectedId, candidates });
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
    editorRef.current?.clearSearchHighlight();
  }, [deferredSearch, selectedTag, selectedId, searchJumpNudge, gatedIdsKey]);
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
    const handle = editorRef.current;
    if (!handle) return;
    handle.highlightSearch(pendingSearchTerm.candidates, pendingSearchTerm.exactTag ? { exactTag: true } : undefined);
    retire();
  }, [pendingSearchTerm, selectedId, pinUnlockVersion]);
  return { setPendingFileScroll, setPendingHeading, setSearchJumpNudge };
}
