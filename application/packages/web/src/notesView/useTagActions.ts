import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { LocalNote } from '../db';
import {
  createNote,
  deleteTagEverywhere,
  normalizeTag,
  renameTagEverywhere,
  tagRenameTarget,
  trashNotesWithTag,
} from '../notesRepo';
import { noteHasTag } from '../inlineTags';
import type { UserSettings } from '../userSettings';
import { tagAfterScopedChange } from '../spaces';
import type { View } from '../views';

export function useTagActions({
  changeSelection,
  activeNotes,
  inScope,
  isNoteLocked,
  onBodyBulkChange,
  onAmbiguousRename,
  folderForNewItem,
  selectedId,
  setSelectedId,
  selectedTag,
  setSelectedTag,
  setSelectedFolder,
  setView,
  setDrawerOpen,
  setCreatingTag,
  setNewTagDraft,
  pendingFocus,
  discardIfEmpty,
  mutateSettings,
  refresh,
  runSync,
}: {
  changeSelection?: import('./useStandalone').TaskPort['selection'];
  /** The items of the open space; every count and check reads these. */
  activeNotes: LocalNote[];
  /** The open space while Spaces is on: every tag write stays inside it. */
  inScope: ((note: LocalNote) => boolean) | undefined;
  /** Whether a note is behind a closed PIN gate; locked bodies are never read. */
  isNoteLocked: (note: LocalNote) => boolean;
  /** Called after a bulk rename/delete that may have rewritten inline `#tags`
   *  in the currently open note's body so the editor remounts with the update. */
  onBodyBulkChange?: () => void;
  onAmbiguousRename: () => void;
  /** The folder a new item files into, so a note made in Work stays in Work. */
  folderForNewItem: () => string | null | false;
  selectedId: string | null;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  selectedTag: string | null;
  setSelectedTag: Dispatch<SetStateAction<string | null>>;
  setSelectedFolder: Dispatch<SetStateAction<string | null>>;
  setView: (next: View) => void;
  setDrawerOpen: Dispatch<SetStateAction<boolean>>;
  setCreatingTag: Dispatch<SetStateAction<boolean>>;
  setNewTagDraft: Dispatch<SetStateAction<string>>;
  pendingFocus: MutableRefObject<'title' | 'body' | null>;
  discardIfEmpty: (id: string | null) => Promise<boolean>;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
}) {
  // Flip a single tag between favorited / not-favorited. Idempotent.
  const toggleFavoriteTag = useCallback(
    (tag: string) => {
      mutateSettings((prev) => {
        const set = new Set(prev.favoriteTags);
        if (set.has(tag)) set.delete(tag);
        else set.add(tag);
        return { ...prev, favoriteTags: [...set] };
      });
    },
    [mutateSettings]
  );

  // The fixed menu uses viewport coordinates so the scrolling tag rail can't clip it.
  const [openTagMenu, setOpenTagMenu] = useState<
    | {
        tag: string;
        x: number;
        y: number;
      }
    | null
  >(null);

  const openTagActionMenu = (tag: string, buttonEl: HTMLElement) => {
    const rect = buttonEl.getBoundingClientRect();
    // Right-align the menu under the ⋯ button so it mirrors the icon
    // (min-width 180). usePointMenuPosition measures the rendered menu and
    // clamps it on-screen - shifting it up when there's no room below - using
    // the real height, so no MENU_HEIGHT guess is needed.
    setOpenTagMenu({ tag, x: Math.max(8, rect.right - 180), y: rect.bottom + 4 });
  };
  // Inline rename: when non-null, the matching tag row renders an
  // input instead of the tag name. Enter commits, Escape or blur
  // (without committing) cancels.
  const [renamingTag, setRenamingTag] = useState<string | null>(null);
  const [renameBuffer, setRenameBuffer] = useState('');

  // Close the tag action menu on scroll / resize - fixed-positioned
  // popups can't follow their anchor, so the safest behavior is to
  // dismiss. Users can always reopen after scrolling.
  useEffect(() => {
    if (!openTagMenu) return;
    const close = () => setOpenTagMenu(null);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true); // capture: catch inner scrollers
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [openTagMenu]);

  const currentScope = useRef(inScope);
  currentScope.current = inScope;
  // A confirmation can outlive both the tag list and the open section.
  const confirmedScope = useCallback((items: LocalNote[]) => {
    const ids = new Set(items.map((n) => n.id));
    return (n: LocalNote) => ids.has(n.id) && (inScope?.(n) ?? true) && (currentScope.current?.(n) ?? true);
  }, [inScope]);

  const writeTagged = useCallback((rows: LocalNote[], action: import('../tasks/taskBatch').SelectionChange,
    write: (eligible: (n: LocalNote) => boolean) => Promise<number>) => {
    const eligible = confirmedScope(rows);
    if (!changeSelection) return write(eligible);
    const members = rows.filter(n => eligible(n) && (n.type !== 'taskItem' || (!n.locked && !n.archived && !isNoteLocked(n))));
    return changeSelection(members.map(n => n.id), action, () => write(n => n.type !== 'taskItem' && eligible(n)));
  }, [confirmedScope, changeSelection, isNoteLocked]);

  const currentTag = useRef(selectedTag);
  currentTag.current = selectedTag;
  const clearTagSelection = useCallback((tag: string) => {
    if (currentTag.current !== tag) return;
    setSelectedTag((current) => current === tag ? null : current);
    setView('all');
  }, [setSelectedTag, setView]);

  const updateTagSettings = useCallback(async (oldTag: string, newTag: string | null) => {
    // A confirmation can leave the tag on items outside the original count.
    const notes = await refresh();
    const stillUsed = notes.some((n) => n.type !== 'template' && n.deleted !== 1 && n.trashed !== 1
      && noteHasTag(n, oldTag, isNoteLocked(n)));
    mutateSettings((prev) => tagAfterScopedChange(prev, oldTag, newTag, stillUsed));
  }, [refresh, isNoteLocked, mutateSettings]);

  const commitRenameTag = useCallback(
    async (oldTag: string, rawNew: string) => {
      const normalized = normalizeTag(rawNew);
      if (!normalized || normalized === oldTag) {
        setRenamingTag(null);
        return;
      }

      const { target, matches } = tagRenameTarget(oldTag, normalized, activeNotes, isNoteLocked);
      if (matches.size > 1 && !matches.has(normalized)) {
        onAmbiguousRename();
        return;
      }
      setRenamingTag(null);
      const tagged = activeNotes.filter((n) => noteHasTag(n, oldTag, isNoteLocked(n)));
      const doRename = async () => {
        const written = await writeTagged(tagged, { kind: 'retag', from: oldTag, target },
          eligible => renameTagEverywhere(oldTag, { target }, eligible, isNoteLocked));
        if (!written) {
          await refresh();
          return;
        }
        await updateTagSettings(oldTag, target);
        onBodyBulkChange?.();
        setSelectedTag((current) => current === oldTag ? target : current);
        void runSync();
      };

      if (matches.size) {
        setTagConfirm({
          type: 'merge',
          tag: oldTag,
          targetTag: target,
          count: tagged.length,
          onConfirm: () => void doRename(),
        });
        return;
      }

      await doRename();
    },
    [activeNotes, writeTagged, isNoteLocked, onBodyBulkChange, onAmbiguousRename, updateTagSettings, refresh, setSelectedTag, runSync]
  );

  const handleDeleteTag = useCallback(
    (tag: string) => {
      const tagged = activeNotes.filter((n) => noteHasTag(n, tag, isNoteLocked(n)));
      setTagConfirm({
        type: 'delete',
        tag,
        count: tagged.length,
        onConfirm: () => {
          void (async () => {
            if (await writeTagged(tagged, { kind: 'retag', from: tag, target: null },
              eligible => deleteTagEverywhere(tag, eligible, isNoteLocked)) === undefined) return;
            await updateTagSettings(tag, null);
            clearTagSelection(tag);
            onBodyBulkChange?.();
            void runSync();
          })();
        },
      });
    },
    [activeNotes, writeTagged, isNoteLocked, onBodyBulkChange, updateTagSettings, clearTagSelection, runSync]
  );

  /** Trash every note that carries a given tag, plus drop the tag from
      favorites. Notes end up in Trash (not permanently deleted) so the
      action is recoverable via the Trash view. */
  const handleDeleteTagAndNotes = useCallback(
    (tag: string) => {
      // Read-only notes keep their tag and stay put, so they are counted
      // apart: the modal asks about the rest and names how many stayed.
      const tagged = activeNotes.filter((n) => noteHasTag(n, tag, isNoteLocked(n)));
      const movable = tagged.filter((n) => n.locked !== 1);
      setTagConfirm({
        type: 'delete-with-notes',
        tag,
        count: movable.length,
        skipped: tagged.length - movable.length,
        ids: movable.map((n) => n.id),
        onConfirm: () => {
          void (async () => {
            if (await writeTagged(movable, { kind: 'trash' },
              eligible => trashNotesWithTag(tag, eligible, isNoteLocked)) === undefined) return;
            await updateTagSettings(tag, null);
            clearTagSelection(tag);
            void runSync();
          })();
        },
      });
    },
    [activeNotes, writeTagged, isNoteLocked, updateTagSettings, clearTagSelection, runSync]
  );

  // Tags live on notes, so creating a tag needs a note to carry it.
  async function handleCreateTag(rawTag: string) {
    // Use the shared normalizer so the sidebar honors the same rules as
    // TagInput in the note editor: lowercase, strip leading #, drop
    // invalid chars, cap at TAG_MAX_LENGTH. Without this, the sidebar
    // input would happily create 200-char tag strings that blow out
    // the layout.
    const tag = normalizeTag(rawTag);
    const folderId = tag ? folderForNewItem() : null;
    if (folderId === false) return;
    setCreatingTag(false);
    setNewTagDraft('');
    if (!tag) return;
    const previousId = selectedId;
    const note = await createNote('', '', [tag], false, 'note', folderId);
    await discardIfEmpty(previousId);
    await refresh();
    setView('home');
    setSelectedTag(tag);
    setSelectedFolder(null);
    pendingFocus.current = 'body';
    setSelectedId(note.id);
    setDrawerOpen(false);
  }

  /** Tag action confirmation (merge / delete / delete-with-notes). */
  const [tagConfirm, setTagConfirm] = useState<{
    type: 'merge' | 'delete' | 'delete-with-notes';
    tag: string;
    targetTag?: string;
    count: number;
    /** Read-only notes held back from a delete-with-notes action. */
    skipped?: number;
    /** The notes a delete-with-notes action moves to Trash. */
    ids?: string[];
    onConfirm: () => void;
  } | null>(null);

  return {
    toggleFavoriteTag,
    openTagMenu,
    setOpenTagMenu,
    openTagActionMenu,
    renamingTag,
    setRenamingTag,
    renameBuffer,
    setRenameBuffer,
    commitRenameTag,
    handleDeleteTag,
    handleDeleteTagAndNotes,
    handleCreateTag,
    tagConfirm,
    setTagConfirm,
  };
}
