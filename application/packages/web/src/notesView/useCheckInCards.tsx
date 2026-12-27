import { useCheckInCardShown, useMedicationCardShown } from '../checkInCardSwitch';
import { isShownInAll, type UserSettings, type BindSetting } from '../userSettings';
import { activeMedications, type JournalTrackerData, hasLoggedTrackers } from '../trackerTypes';
import { MedicationCard } from '../MedicationCard';
import { proUnlocked } from '../demo';
import { CheckInCard } from '../CheckInCard';
import { useEffect, useMemo, useState, useCallback } from 'react';
import { useToday } from '../ListGroupHeader';
import { setCalendarTrackers, setCalendarWellness } from '../calendarLegend';
import { checkInEntry, checkInSummary } from '../checkIn';
import type { LocalNote } from '../db';
import type { Authed } from './shellTypes';
import type { useContextMenu } from '../ContextMenu';
import type { useShellState } from './useShellState';
import type { useTrackerFocusList } from './useTrackerFocusList';
import type { useCheckIn } from './useCheckIn';

/**
 * The check-in and medication cards and where they sit, and what the Calendar and a journal day get from the trackers.
 */
export function useCheckInCards(args: {
  shell: ReturnType<typeof useShellState>;
  focusList: ReturnType<typeof useTrackerFocusList>;
  checkInBag: ReturnType<typeof useCheckIn>;
  userSettings: UserSettings;
  selectionMode: boolean;
  gridMode: boolean;
  checkInCardList: readonly LocalNote[];
  isNoteLocked: (n: LocalNote) => boolean;
  auth: Authed;
  ctxMenu: ReturnType<typeof useContextMenu>;
  checkInEntryOn: (day: string) => LocalNote | undefined;
  bind: BindSetting;
  openStatistics: (trackerId?: string) => void;
  openCalendarItem: (id: string, occurrence?: string) => void;
  gatedIdsKey: string;
  listedNotes: LocalNote[];
  checkInUnits: { weightUnit: "kg" | "lb"; waterUnit: "glasses" | "l" | "oz"; caffeineUnit: "cups" | "mg"; bloodGlucoseUnit: "mgdL" | "mmolL"; };
  trackersVisible: boolean;
}) {
  const {
    shell, focusList, checkInBag, userSettings, selectionMode, gridMode, checkInCardList, isNoteLocked, auth, ctxMenu,
    checkInEntryOn, bind, openStatistics, openCalendarItem, gatedIdsKey, listedNotes, checkInUnits, trackersVisible,
  } = args;
  const { view, search, selectedTag, selectedFolder, setShowUpgrade, calendarTrackers, calendarWellness } = shell;
  const { listFocus, focusEngine } = focusList;
  const { saveCheckIn, openCheckInDay, openTrackerSettings, openCheckInSettings } = checkInBag;
  // This device's card switch (checkInCardSwitch.ts).
  const checkInCardOn = useCheckInCardShown();
  const today = useToday();
  const [checkInDay, setCheckInDay] = useState(today);
  useEffect(() => { setCheckInDay(today); }, [today]);
  // The check-in card: Journals, and All while Journals is shown there (the
  // one switch is the card's; All follows its Journals row), never over a
  // search, a selection, a tag or folder filter, or Trash.
  const cardPlace = trackersVisible && (view === 'journal' || (view === 'home' && isShownInAll(userSettings, 'journal')));
  // A tracker in focus narrows Journals like a tag does, so the cards step aside.
  const listPlain = !search.trim() && !selectionMode && !selectedTag && !selectedFolder && !listFocus;
  const cardsFit = cardPlace && listPlain;
  // The medication card: under the check-in, on its own switch,
  // only while the medication tracker is on and a medication is set up. The
  // card itself stays away on a day that asks about none. A reminder, not an
  // entry: All shows it even while Journals is hidden from All.
  const medicationPlace = trackersVisible && (view === 'journal' || view === 'home');
  const medicationCardOn = useMedicationCardShown();
  const medicationSetUp = userSettings.trackerSettings.activeBuiltins.includes('medication')
    && activeMedications(userSettings.medications).length > 0;
  const medicationCard = medicationPlace && listPlain && medicationCardOn && medicationSetUp ? (
    <MedicationCard
      grid={gridMode}
      notes={checkInCardList}
      day={checkInDay}
      entryOn={checkInEntryOn}
      isGated={isNoteLocked}
      medications={userSettings.medications}
      supplyUnlocked={proUnlocked(auth.isPro)}
      onSave={saveCheckIn}
      onOpenDay={openCheckInDay}
      onOpenTrackers={openTrackerSettings}
      openMenu={ctxMenu.open}
    />
  ) : null;
  const checkInCard = checkInCardOn && cardsFit ? (
    <CheckInCard
      grid={gridMode}
      notes={checkInCardList}
      day={checkInDay}
      onDayChange={setCheckInDay}
      entryOn={checkInEntryOn}
      isGated={isNoteLocked}
      settings={userSettings.checkIn}
      onSettingsChange={bind('checkIn').onChange}
      trackerSettings={userSettings.trackerSettings}
      onTrackerSettingsChange={bind('trackerSettings').onChange}
      medications={userSettings.medications}
      medicationCard={!!medicationCard}
      factors={userSettings.factors}
      isPro={auth.isPro}
      onOpenUpgrade={() => setShowUpgrade({ trigger: null })}
      onSave={saveCheckIn}
      onOpenDay={openCheckInDay}
      onOpenSettings={openCheckInSettings}
      onOpenTrackers={openTrackerSettings}
      openMenu={ctxMenu.open}
    />
  ) : null;

  /** The trackers and single calm wellness mark Calendar shows on its days,
   *  plus inline day editing directly inside the day popover. */
  const calendarTrackersProp = useMemo(() => {
    if (!trackersVisible || !focusEngine || view !== 'calendar') return null;
    const shownIds = calendarTrackers.filter((id) => focusEngine.byId(id));
    return {
      choices: focusEngine.choices.map((c) => ({ id: c.d.id, d: c.d, name: focusEngine.name(c.d), stopped: c.stopped })),
      shown: shownIds,
      onChange: setCalendarTrackers,
      wellnessMark: calendarWellness,
      onWellnessMarkChange: setCalendarWellness,
      marks: (day: string) => focusEngine.marks(day, shownIds),
      dayWellness: (day: string) => focusEngine.dayWellness(day),
      onOpenStats: () => openStatistics(),
      onOpenEntry: (id: string) => openCalendarItem(id),
      onOpenDay: openCheckInDay,
      dayEdit: {
        dataOf: (day: string) => {
          const entry = checkInEntryOn(day);
          const locked = Boolean(entry && (entry.locked === 1 || isNoteLocked(entry)));
          const data = (entry && !locked ? (entry.trackers as JournalTrackerData | undefined) : undefined) ?? { journalDate: day };
          return { data, locked };
        },
        onSave: saveCheckIn,
        trackerSettings: userSettings.trackerSettings,
        onTrackerSettingsChange: bind('trackerSettings').onChange,
        medications: userSettings.medications,
        factors: userSettings.factors,
        isPro: auth.isPro,
        onOpenUpgrade: () => setShowUpgrade({ trigger: null }),
        onOpenSetup: openTrackerSettings,
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers read refs/latest state
  }, [trackersVisible, focusEngine, view, calendarTrackers, calendarWellness, checkInEntryOn, gatedIdsKey, userSettings.trackerSettings, userSettings.medications, userSettings.factors, auth.isPro]);

  /** One-line wellness summary for a tapped day in the Journals mini-calendar. */
  const journalDayWellness = useCallback((day: string) => {
    if (!trackersVisible) return null;
    const entry = checkInEntry(listedNotes, day);
    if (!entry || isNoteLocked(entry)) return null;
    const data = entry.trackers as JournalTrackerData | undefined;
    if (!hasLoggedTrackers(data as Record<string, unknown> | undefined, false)) return null;
    const summary = checkInSummary(data ?? {}, checkInUnits);
    return summary.text ? { ...summary, entryId: entry.id } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- gatedIdsKey tracks lock state
  }, [trackersVisible, listedNotes, gatedIdsKey, checkInUnits]);
  return {
    checkInCardOn, cardPlace, medicationPlace, medicationCardOn, medicationSetUp, medicationCard, checkInCard, calendarTrackersProp,
    journalDayWellness,
  };
}
