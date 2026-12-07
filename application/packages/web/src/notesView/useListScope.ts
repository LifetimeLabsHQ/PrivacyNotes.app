import { useMemo, useCallback } from 'react';
import { VIEW_NOTE_TYPES } from '../views';
import { folderScope } from '../folders';
import type { LocalNote } from '../db';
import { noteHasTag } from '../inlineTags';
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
}) {
  const { shell, userSettings, graphIsNoteLocked, gatedIdsKey, listedNotes, showTextless, isNoteLocked } = args;
  const { selectedFolder, selectedTag, view, trackerFocus, deferredSearch } = shell;
  // Note types the user switched off in the All options menu (the funnel in
  // the sidebar's All row). Empty for everyone who never opened that menu, so
  // the filter below costs one `.size` check in the common case.
  // Spec: docs/internal/specs/sidebar-views.md (All row funnel: which note types the All list holds)
  const hiddenTypesInAll = useMemo(
    () => new Set(userSettings.hiddenInAll.flatMap((v) => VIEW_NOTE_TYPES[v] ?? [])),
    [userSettings.hiddenInAll],
  );

  /**
   * The tag + folder scope as one predicate.
   *
   * Shared by the notes list and by the id set that scopes the Tasks and
   * Files feeds, so the two can never disagree about what a filter means.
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
      if (n.tags.length > 0) return false;
    } else if (selectedTag && !noteHasTag(n, selectedTag, locked)) {
      return false;
    }
    return inFolder ? inFolder(n.folderId) : true;
  }, [selectedTag, inFolder, graphIsNoteLocked, gatedIdsKey]);

  /**
   * Passive Health Sync shells (phone health values only, no text or manual
   * check-in) never clutter Journals, All, or general Search; they still feed
   * Statistics, Tracker Focus, the Check-in card, and Calendar's wellness mark.
   */
  const healthOnlyIds = useMemo(
    () => new Set(listedNotes.filter(isHealthOnlyJournal).map((n) => n.id)),
    [listedNotes],
  );
  /**
   * Manual check-ins of the open list: journal entries with manual tracker
   * values and no text. Journals and All hide them unless "Show check-ins" is
   * on; a search shows them. Passive Health Sync shells stay excluded above.
   * Spec: docs/internal/issues/0439.md (Spec)
   */
  const checkInIds = useMemo(() => {
    if (view !== 'journal' && view !== 'home') return new Set<string>();
    return new Set(listedNotes.filter((n) => isCheckIn(n) && !healthOnlyIds.has(n.id)).map((n) => n.id));
  }, [view, listedNotes, healthOnlyIds]);
  // A tracker in focus shows its check-ins (including passive health days): a
  // day with only a value is the point of the filter. Spec: docs/internal/specs/tracker-focus-771.md (D4)
  const focusShowsCheckIns = view === 'journal' && trackerFocus !== null;
  const hideCheckIns = !focusShowsCheckIns && !showTextless && !deferredSearch.trim() && checkInIds.size > 0;
  /** The mood each journal day shows in the Journals calendar's mood look:
   *  the newest entry with a mood, "written" for a day with text and no mood,
   *  or "tracked" for a health/check-in day with neither. PIN-gated entries show nothing. */
  const journalMoods = useMemo(() => {
    const out = new Map<string, number | 'written' | 'tracked'>();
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
  }, [listedNotes, gatedIdsKey]);
  return { hiddenTypesInAll, inScope, healthOnlyIds, checkInIds, focusShowsCheckIns, hideCheckIns, journalMoods };
}
