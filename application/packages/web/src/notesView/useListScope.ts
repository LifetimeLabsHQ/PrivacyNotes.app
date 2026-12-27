import { useMemo, useCallback } from 'react';
import { VIEW_NOTE_TYPES } from '../views';
import { folderScope } from '../folders';
import type { LocalNote } from '../db';
import { noteHasTag } from '../inlineTags';
import { isUntagged } from '../sidebarScope';
import { isHealthOnlyJournal, isCheckIn, journalDateOf } from '../notesViewUtils';
import { type JournalTrackerData, hasLoggedTrackers } from '../trackerTypes';
import type { UserSettings } from '../userSettings';
import type { useShellState } from './useShellState';

/**
 * What a list may show: the types hidden in All, the folder and tag scope, the health-only and check-in ids, the journal moods.
 */
export function useListScope(args: {
  shell: ReturnType<typeof useShellState>;
  userSettings: UserSettings;
  graphIsNoteLocked: (n: LocalNote) => boolean;
  gatedIdsKey: string;
  listedNotes: LocalNote[];
  showTextless: boolean;
  isNoteLocked: (n: LocalNote) => boolean;
  /** The tags the sidebar rail lists (`useTagRail`), for the Untagged filter. */
  railTagSet: ReadonlySet<string>;
  trackersVisible: boolean;
}) {
  const { shell, userSettings, graphIsNoteLocked, gatedIdsKey, listedNotes, showTextless, isNoteLocked, railTagSet, trackersVisible } = args;
  const { selectedFolder, selectedTag, view, trackerFocus, deferredSearch } = shell;
  // Note types the user switched off in the All options menu (the funnel in
  // the sidebar's All row). Empty for everyone who never opened that menu, so
  // the filter below costs one `.size` check in the common case.
  // All row funnel: which note types the All list holds.
  const hiddenTypesInAll = useMemo(
    () => new Set(userSettings.hiddenInAll.flatMap((v) => VIEW_NOTE_TYPES[v] ?? [])),
    [userSettings.hiddenInAll],
  );

  /**
   * The tag + folder scope as one predicate, shared by the notes list and the
   * id set that scopes the Tasks and Files feeds, so they never disagree.
   * A folder holds its direct members, or its whole branch while the
   * Subfolders switch is on.
   */
  const inFolder = useMemo(
    () => (selectedFolder
      ? folderScope(userSettings.folders, selectedFolder, userSettings.includeSubfolders)
      : null),
    [selectedFolder, userSettings.folders, userSettings.includeSubfolders],
  );
  const inScope = useCallback((n: LocalNote) => {
    const locked = graphIsNoteLocked(n);
    if (selectedTag === '__untagged__') {
      // The same rule as the rail's Untagged count.
      if (!isUntagged(n, railTagSet, locked)) return false;
    } else if (selectedTag && !noteHasTag(n, selectedTag, locked)) {
      return false;
    }
    return inFolder ? inFolder(n.folderId) : true;
  }, [selectedTag, inFolder, graphIsNoteLocked, gatedIdsKey, railTagSet]);

  /**
   * Passive Health Sync shells (phone health values only, no text or manual
   * check-in) never clutter Journals, All, or general Search; they still feed
   * Statistics, Tracker Focus, the Check-in card, and Calendar's wellness mark.
   */
  const openJournals = useMemo(() => {
    const gated = new Set(gatedIdsKey.split(' '));
    return listedNotes.filter((n) => n.type === 'journal' && !gated.has(n.id));
  }, [listedNotes, gatedIdsKey]);
  const healthOnlyIds = useMemo(
    () => new Set(openJournals.filter(isHealthOnlyJournal).map((n) => n.id)),
    [openJournals],
  );
  /**
   * Manual check-ins of the open list: journal entries with manual tracker
   * values and no text. Journals and All hide them unless "Show check-ins" is
   * on; a search shows them. Passive Health Sync shells stay excluded above.
   */
  const checkInIds = useMemo(() => {
    if (trackersVisible && view !== 'journal' && view !== 'home') return new Set<string>();
    return new Set(openJournals.filter((n) => isCheckIn(n) && !healthOnlyIds.has(n.id)).map((n) => n.id));
  }, [trackersVisible, view, openJournals, healthOnlyIds]);
  // A tracker in focus shows its check-ins (including passive health days): a
  // day with only a value is the point of the filter.
  const focusShowsCheckIns = trackersVisible && view === 'journal' && trackerFocus !== null;
  const hideCheckIns = (!trackersVisible && checkInIds.size > 0)
    || (!focusShowsCheckIns && !showTextless && !deferredSearch.trim() && checkInIds.size > 0);
  /** The mood each journal day shows in the Journals calendar's mood look:
   *  the newest entry with a mood, "written" for a day with text and no mood,
   *  or "tracked" for a health/check-in day with neither. PIN-gated entries show nothing. */
  const journalMoods = useMemo(() => {
    const out = new Map<string, number | 'written' | 'tracked'>();
    if (!trackersVisible) return out;
    const from = new Map<string, string>();
    for (const n of listedNotes) {
      if (n.type !== 'journal' || isNoteLocked(n)) continue;
      const day = journalDateOf(n);
      if (!day) continue;
      const trackers = n.trackers as JournalTrackerData | undefined;
      const mood = trackers?.mood;
      if (typeof mood === 'number') {
        const at = from.get(day);
        if (at === undefined || n.createdAt > at) {
          out.set(day, mood);
          from.set(day, n.createdAt);
        }
      } else if ((n.body ?? '').trim() || (typeof trackers?.weekReflection === 'string' && trackers.weekReflection.trim())) {
        if (typeof out.get(day) !== 'number') out.set(day, 'written');
      } else if (!out.has(day) && hasLoggedTrackers(trackers as Record<string, unknown> | undefined, false)) {
        out.set(day, 'tracked');
      }
    }
    return out;
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackersVisible, listedNotes, gatedIdsKey]);
  return { hiddenTypesInAll, inScope, healthOnlyIds, checkInIds, focusShowsCheckIns, hideCheckIns, journalMoods };
}
