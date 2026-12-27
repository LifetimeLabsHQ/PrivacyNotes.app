import { useMemo, useEffect } from 'react';
import { countTags, sectionNotes } from '../sidebarScope';
import { noteHasTag } from '../inlineTags';
import { UNFILED_ID } from '../folders';
import type { LocalNote } from '../db';
import type { TaskItem } from '../tasks';
import type { FileItem } from '../FilesList';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSpacesState } from './useSpacesState';
import type { useNoteLists } from './useNoteLists';

/**
 * The sidebar's tag list: counts, favorites, the unfiled count, and the bounces off a filter the rail no longer shows.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useTagRail(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  noteLists: ReturnType<typeof useNoteLists>;
  graphIsNoteLocked: (n: LocalNote) => boolean;
  gatedIdsKey: string;
  allTasks: TaskItem[];
  rawFileItems: FileItem[];
  notesReady: boolean;
}) {
  const { shell, settingsBag, spacesBag, noteLists, graphIsNoteLocked, gatedIdsKey, allTasks, rawFileItems, notesReady } = args;
  const { view, selectedTag, setSelectedTag, selectedFolder, setSelectedFolder } = shell;
  const { tagSortField, tagSortDir, listPrefs, userSettings, notes } = settingsBag;
  const { activeSpace, spaceFolderList } = spacesBag;
  const { allViewNotes, listedNotes } = noteLists;
  // Every tag in the account. Tag pickers read this one, so a note tag can
  // still go on a login; the sidebar reads railTagCounts below.
  const tagCounts = useMemo(
    () => countTags(allViewNotes, tagSortField, tagSortDir, graphIsNoteLocked),
    [allViewNotes, tagSortField, tagSortDir, graphIsNoteLocked, gatedIdsKey],
  );

  // The open section's own items, which the sidebar's tag list and folder
  // counts speak for. null in All, Pinned, Archive and Trash: those keep the
  // global rail.
  const railNotes = useMemo(() => sectionNotes(
    view,
    listedNotes,
    new Set(allTasks.map((t) => t.noteId)),
    new Set(rawFileItems.map((f) => f.noteId)),
    listPrefs.showNoteTasks,
  ), [view, listedNotes, allTasks, rawFileItems, listPrefs.showNoteTasks]);
  const railTagCounts = useMemo(
    () => (railNotes && railNotes.length !== allViewNotes.length
      ? countTags(railNotes, tagSortField, tagSortDir, graphIsNoteLocked)
      : tagCounts),
    [railNotes, allViewNotes.length, tagSortField, tagSortDir, tagCounts, graphIsNoteLocked, gatedIdsKey],
  );
  // The tags the rail lists, so the list's Untagged filter reads the same
  // set as the Untagged count (`isUntagged`).
  const railTagSet = useMemo(
    () => new Set(railTagCounts.tags.map(([t]) => t)),
    [railTagCounts.tags],
  );

  // Unfiled count - the folder sibling of tagCounts.untagged. Drives the
  // muted "Unfiled" row under the folder tree.
  // Unfiled tasks belong to their stored space without a placeholder folder.
  const unfiledCount = useMemo(
    () => (railNotes ?? allViewNotes).filter(n => !n.folderId && n.type !== 'taskGroup' &&
      (n.type === 'taskItem' ? !graphIsNoteLocked(n) : activeSpace === 'personal')).length,
    [railNotes, allViewNotes, activeSpace, graphIsNoteLocked]
  );

  // Split the sorted tag list into Favorites + Regular, based on the
  // synced user settings. Favorites appear in a dedicated group above
  // the Tags header. A favorite tag that no longer exists in the user's
  // vault (e.g. the user deleted all notes with it) is quietly dropped
  // from the Favorites list but kept in userSettings so that if the
  // tag gets recreated later the favorite flag comes back automatically.
  const favoriteTagsList = useMemo(() => {
    const tagCountMap = new Map(railTagCounts.tags);
    return userSettings.favoriteTags
      .filter((t) => tagCountMap.has(t))
      .map((t) => [t, tagCountMap.get(t) ?? 0] as [string, number]);
  }, [railTagCounts.tags, userSettings.favoriteTags]);
  const nonFavoriteTagsList = useMemo(() => {
    const favSet = new Set(userSettings.favoriteTags);
    return railTagCounts.tags.filter(([t]) => !favSet.has(t));
  }, [railTagCounts.tags, userSettings.favoriteTags]);

  // If the user is filtering by "Untagged" and that bucket drops to 0
  // (either because they tagged the last one, or restored the last one
  // from trash), the sidebar button disappears - so bounce the selection
  // back to "All notes" instead of leaving them staring at an empty
  // list that's filtered by a view that no longer exists in the UI.
  useEffect(() => {
    if (selectedTag === '__untagged__' && railTagCounts.untagged === 0) {
      setSelectedTag(null);
    }
  }, [selectedTag, railTagCounts.untagged]);

  // The same bounce for a real tag the open section does not use: the rail
  // no longer lists it, so a live filter on it would be one nobody can see
  // or click off. Folders need no twin: the tree always shows every folder.
  // An inline-only `#tag` clicked from a note body is never in the rail, and
  // stays active (with its list filter chip) while at least one item in the
  // open section - or any non-deleted item in a state view - carries it.
  useEffect(() => {
    if (!selectedTag || selectedTag === '__untagged__') return;
    if (railTagCounts.tags.some(([t]) => t === selectedTag)) return;
    const pool = railNotes ?? notes;
    if (pool.some((n) => n.deleted === 0 && noteHasTag(n, selectedTag, graphIsNoteLocked(n)))) return;
    setSelectedTag(null);
  }, [selectedTag, railTagCounts.tags, railNotes, notes, graphIsNoteLocked, gatedIdsKey]);

  // Same bounce for folders: if the active folder disappears (deleted
  // on another device, arriving via settings sync), fall back to All
  // items instead of a stranded empty filter. The Unfiled sentinel is
  // not a real folder, so it is exempt here and gets its own zero-count
  // bounce below (mirroring Untagged).
  useEffect(() => {
    // A folder of the other space is gone from this one's tree too.
    if (selectedFolder && selectedFolder !== UNFILED_ID && !spaceFolderList.some((f) => f.id === selectedFolder)) {
      setSelectedFolder(null);
    }
  }, [selectedFolder, spaceFolderList]);
  useEffect(() => {
    // A restored Unfiled filter has a provisional count of zero until the first read.
    if (notesReady && selectedFolder === UNFILED_ID && unfiledCount === 0) {
      setSelectedFolder(null);
    }
  }, [notesReady, selectedFolder, unfiledCount]);
  return { tagCounts, railNotes, railTagCounts, railTagSet, unfiledCount, favoriteTagsList, nonFavoriteTagsList };
}
