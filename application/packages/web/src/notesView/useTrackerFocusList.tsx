import { useState, useEffect, useMemo } from 'react';
import type { FocusEngine } from '../trackerFocus';
import { type TrackerFocus, setTrackerFocus } from '../trackerFocusStore';
import type { ListTrackerFocus } from '../NotesList';
import { TrackerIcon } from '../trackers/TrackerIcon';
import { setCalendarTrackers } from '../calendarLegend';
import type { View } from '../views';
import type { LocalNote } from '../db';
import type { TFunction } from 'i18next';
import type { useShellState, useSettingsState } from './useShellState';
import type { useListScope } from './useListScope';

/**
 * The tracker focus of the list: its engine (loaded on demand), the focus itself and the count of check-ins it hides.
 */
export function useTrackerFocusList(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  scopeBag: ReturnType<typeof useListScope>;
  isNoteLocked: (n: LocalNote) => boolean;
  t: TFunction<"notes", undefined>;
  gatedIdsKey: string;
  listedNotes: LocalNote[];
  handleSelectView: (next: View) => Promise<void>;
  trackersVisible: boolean;
}) {
  const { shell, settingsBag, scopeBag, isNoteLocked, t, gatedIdsKey, listedNotes, handleSelectView, trackersVisible } = args;
  const { view, trackerFocus, calendarTrackers } = shell;
  const { notes, userSettings } = settingsBag;
  const { inScope, hideCheckIns, checkInIds } = scopeBag;
  const calendarNotes = view === 'calendar' ? listedNotes : notes;
  /**
   * The focus engine (`trackerFocus.ts`), loaded on demand like Statistics: the tracker in
   * focus in Journals, and Calendar's trackers. Calendar follows the same Space
   * and archive filter as its inline editor.
   */
  const focusWanted = trackersVisible && ((view === 'journal' && trackerFocus !== null) || view === 'calendar');
  const [focusModule, setFocusModule] = useState<typeof import('../trackerFocus') | null>(null);
  useEffect(() => {
    if (!focusWanted || focusModule) return;
    let live = true;
    void import('../trackerFocus').then((m) => { if (live) setFocusModule(m); });
    return () => { live = false; };
  }, [focusWanted, focusModule]);
  const focusEngine: FocusEngine | null = useMemo(() => {
    if (!focusModule || !focusWanted) return null;
    return focusModule.buildFocusEngine({
      notes, calendarNotes,
      isGated: isNoteLocked,
      trackerSettings: userSettings.trackerSettings,
      medications: userSettings.medications,
      factors: userSettings.factors,
      rangeId: focusModule.readRange(),
      t,
    });
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusModule, focusWanted, notes, calendarNotes, gatedIdsKey, userSettings.trackerSettings, userSettings.medications, userSettings.factors, t]);
  /** The focus the Journals list applies: only once the engine knows the tracker. */
  const listFocus: TrackerFocus | null = view === 'journal' && trackerFocus && focusEngine?.byId(trackerFocus.id) ? trackerFocus : null;
  /** The focus as the Journals list draws it. */
  const listTrackerFocus = useMemo((): ListTrackerFocus | null => {
    if (!listFocus || !focusEngine || !focusModule) return null;
    const d = focusEngine.byId(listFocus.id);
    if (!d) return null;
    const days = focusEngine.days(listFocus);
    const answerable = d.kind === 'yesno' || (d.kind === 'set' && !!listFocus.tag);
    let locked = 0;
    for (const n of listedNotes) if (n.type === 'journal' && inScope(n) && isNoteLocked(n)) locked += 1;
    return {
      chip: {
        name: focusEngine.name(d),
        icon: <TrackerIcon d={d} />,
        ...(answerable ? { answer: { value: listFocus.answer ?? 'yes', onChange: (answer) => setTrackerFocus({ ...listFocus, answer }) } } : {}),
        ...(d.kind === 'set' && d.levels?.length ? {
          tags: {
            value: listFocus.tag ?? '',
            options: d.levels.map((level) => ({ value: level, label: focusEngine.tagName(d, level) })),
            onChange: (tag: string) => setTrackerFocus(tag ? { ...listFocus, tag } : { id: listFocus.id }),
          },
        } : {}),
        onClear: () => setTrackerFocus(null),
      },
      badgeOf: (n) => focusEngine.badge(n, listFocus),
      days,
      every: focusModule.usualGap(days.map((x) => x.date)),
      locked,
      onCalendar: () => {
        setCalendarTrackers([...calendarTrackers, d.id]);
        void handleSelectView('calendar');
      },
    };
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listFocus, focusEngine, focusModule, listedNotes, inScope, gatedIdsKey, calendarTrackers]);
  const hiddenCheckInCount = useMemo(() => {
    if (!trackersVisible || !hideCheckIns) return 0;
    let count = 0;
    for (const n of listedNotes) if (checkInIds.has(n.id) && inScope(n)) count += 1;
    return count;
  }, [trackersVisible, hideCheckIns, listedNotes, checkInIds, inScope]);
  return { focusEngine, listFocus, listTrackerFocus, hiddenCheckInCount };
}
