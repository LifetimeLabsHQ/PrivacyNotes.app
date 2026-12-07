import { useMemo } from 'react';
import { journalDaysIndex, noteLinkName, calendarIndex, toLocalIso } from '../notesViewUtils';
import { noteSpace, setFeedSpace, feedSpace, type SpaceView, type SpaceId } from '../spaces';
import { useCalendarPillar } from './useCalendarPillar';
import { liveOccurrence } from '../schedule';
import { sessionTokenOf } from '../sessionToken';
import { useCalendarFeeds } from './useCalendarFeeds';
import { type CalendarFeeds, setFeedPaused, feedPaused, setFeedsPaused, feedIdOf } from '../calendarFeeds';
import { setItemLook, feedLookKey, type LookAttr } from '../itemStyles';
import { proUnlocked } from '../demo';
import type { LocalNote } from '../db';
import type { View } from '../views';
import type { SupabaseClient } from '@notes/shared';
import type { UserSettings } from '../userSettings';
import type { TFunction } from 'i18next';
import type { Authed } from './shellTypes';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSpacesState } from './useSpacesState';

/**
 * What the Calendar shows: journal days, the calendar pillar, feeds and their control, the day index and the rail counts.
 */
export function useCalendarData(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  isNoteLocked: (n: LocalNote) => boolean;
  gatedIdsKey: string;
  handleSelectView: (next: View) => Promise<void>;
  selected: LocalNote | null;
  supabase: SupabaseClient;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  t: TFunction<"notes", undefined>;
  auth: Authed;
  viewCounts: Partial<Record<View, number>>;
}) {
  const {
    shell, settingsBag, spacesBag, isNoteLocked, gatedIdsKey, handleSelectView, selected, supabase, mutateSettings, t, auth,
    viewCounts,
  } = args;
  const { view, selectedId, setSelectedId } = shell;
  const { notes, userSettings, shutViews } = settingsBag;
  const { spacesOn, spaceOfFolder, activeSpace, liveSpaces, liveIds, filterSpace } = spacesBag;
  // Lightweight stats used in the footer's clickable stats chip. We only
  // need the total note count and word count here; the full heatmap +
  // streaks still live inside StatsModal (opened by clicking the chip).
  // Derived from `displayNotes` so the chip matches the current view.
  // Tasks/files views return an empty displayNotes - fall back to all
  // active notes so the chip isn't blank.
  // The calendar's day map; with Spaces on it also knows each entry's space,
  // by its folder.
  const journalEntries = useMemo(
    () => journalDaysIndex(notes, spacesOn ? {
      spaceOf: (n) => noteSpace(n, spaceOfFolder),
      open: activeSpace,
      titleOf: (n) => noteLinkName(n, isNoteLocked(n)),
      order: [activeSpace, ...liveSpaces.map((s) => s.id).filter((id) => id !== activeSpace)],
    } : undefined),
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, spacesOn, spaceOfFolder, activeSpace, liveSpaces, gatedIdsKey]
  );

  // The Calendar pillar's month, layout and open occurrence. A function
  // declaration is passed for the view switch: it is hoisted, and only runs
  // on a click. Spec: docs/internal/specs/calendar-pillar-spec.md (step 3)
  const calendar = useCalendarPillar({ view, selectedId, setSelectedId, selectView: (v) => handleSelectView(v) });
  // The remembered occurrence as one value for the editor header, the Schedule
  // view and both actions: none once the series no longer holds that day (a
  // skip, a shorter count, a move of the whole series).
  const openOccurrence = view === 'calendar' && selected
    ? liveOccurrence(selected.trackers as Record<string, unknown> | undefined, selected.type, calendar.occurrence)
    : null;
  // The events of the subscribed calendars, downloaded by this device and
  // held in memory only; they join the index read-only and are no items.
  // Spec: docs/internal/specs/calendar-pillar-spec.md (section 14)
  const feedToken = useMemo(() => sessionTokenOf(supabase), [supabase]);
  const calendarFeeds = useCalendarFeeds(userSettings.calendarFeeds, feedToken, userSettings.itemStyles);
  // A removed calendar drops its space (#772), icon and color (#811), and paused flag (#1106).
  const feedsControl = useMemo(
    () => ({
      list: userSettings.calendarFeeds,
      onChange: (update: (prev: CalendarFeeds) => CalendarFeeds) => mutateSettings((prev) => {
        const calendarFeeds = update(prev.calendarFeeds);
        let itemStyles = prev.itemStyles;
        for (const [id, reg] of Object.entries(calendarFeeds)) {
          if (reg.v === null && typeof prev.calendarFeeds[id]?.v === 'string') {
            itemStyles = setFeedPaused(
              setItemLook(setFeedSpace(itemStyles, id, 'all'), feedLookKey(id), { icon: null, color: null }),
              id,
              false,
            );
          }
        }
        return { ...prev, calendarFeeds, itemStyles };
      }),
      looks: {
        styles: userSettings.itemStyles,
        set: (id: string, patch: Partial<Record<LookAttr, string | null>>) =>
          mutateSettings((prev) => ({ ...prev, itemStyles: setItemLook(prev.itemStyles, feedLookKey(id), patch) })),
      },
      spaces: spacesOn ? {
        of: (id: string) => feedSpace(userSettings.itemStyles, id, liveIds),
        set: (id: string, space: SpaceView) => mutateSettings((prev) => ({ ...prev, itemStyles: setFeedSpace(prev.itemStyles, id, space) })),
      } : undefined,
      paused: {
        of: (id: string) => feedPaused(userSettings.itemStyles, id),
        set: (id: string, paused: boolean) =>
          mutateSettings((prev) => ({ ...prev, itemStyles: setFeedPaused(prev.itemStyles, id, paused) })),
        setAll: (ids: readonly string[], paused: boolean) =>
          mutateSettings((prev) => ({ ...prev, itemStyles: setFeedsPaused(prev.itemStyles, ids, paused) })),
      },
    }),
    [userSettings.calendarFeeds, userSettings.itemStyles, spacesOn, liveIds, mutateSettings],
  );
  // One index for every calendar: journal entries, notes and task lists on
  // their day, contacts on their birthday and other dates. Spec: docs/internal/specs/note-date.md (section 4)
  const calendarDays = useMemo(
    () => calendarIndex(calendarFeeds.items.length && !shutViews.has('calendar') ? [...notes, ...calendarFeeds.items] : notes, {
      feedOf: calendarFeeds.feedOf,
      titleOf: (n) => noteLinkName(n, isNoteLocked(n)),
      isGated: isNoteLocked,
      dateTitle: (name, label) => t('shell:calendar.contactDate', { name, label: t(`shell:contacts.labels.${label}`, { defaultValue: label }) }),
      birthdayTitle: (name, age) => t('shell:calendar.birthdayAge', { name, count: age }),
      vaultExpiryTitle: (name) => t('shell:calendar.vaultExpiry', { name }),
      vaultAlertDefault: proUnlocked(auth.isPro) ? userSettings.calendar.alertVaultExpiry : null,
      ...(spacesOn ? {
        // The calendar follows the open space, like the list.
        openOnly: !!filterSpace,
        // A subscribed calendar's event takes its calendar's space; All is null (#772).
        spaceOf: (n: LocalNote): SpaceId | null => {
          const feedId = feedIdOf(n.id);
          if (feedId) {
            const space = feedSpace(userSettings.itemStyles, feedId, liveIds);
            return space === 'all' ? null : space;
          }
          return noteSpace(n, spaceOfFolder);
        },
        open: activeSpace,
      } : {}),
    }),
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, calendarFeeds, spacesOn, filterSpace, spaceOfFolder, activeSpace, liveIds, gatedIdsKey, userSettings.itemStyles, userSettings.calendar.alertVaultExpiry, auth.isPro, t]
  );
  // The Calendar row counts the items today; zero draws nothing.
  const todayCount = calendarDays.entriesOf(toLocalIso(new Date())).length;
  const railCounts = useMemo(
    () => ({ ...viewCounts, calendar: todayCount || undefined }),
    [viewCounts, todayCount],
  );
  return { journalEntries, calendar, openOccurrence, calendarFeeds, feedsControl, calendarDays, todayCount, railCounts };
}
