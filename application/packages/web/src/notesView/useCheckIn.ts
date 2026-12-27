import type { TrackerSetupTab } from '../TrackerConfig';
import { isWeekJournal, getMondayIso, toLocalIso } from '../notesViewUtils';
import { newJournalTitle } from '../newItem';
import type { JournalTrackerData } from '../trackerTypes';
import { createNote, updateNote } from '../notesRepo';
import { useMemo, useRef } from 'react';
import { checkInEntry, checkInOwnGate, type TrackerEdits } from '../checkIn';
import { db, type LocalNote } from '../db';
import type { HealthMetricId } from '../healthSyncTypes';
import type { View } from '../views';
import type { SpaceId } from '../spaces';
import type { useShellState, useSettingsState } from './useShellState';
import type { useNoteLists } from './useNoteLists';

/** The row each door to Settings › Wellness lands on. */
const TRACKER_SETUP_ROW: Record<TrackerSetupTab, string> = {
  trackers: 'trackers.setup',
  questions: 'trackers.habitQuestions',
  custom: 'trackers.custom',
  factors: 'trackers.factors',
  medications: 'trackers.medications',
  checkIn: 'calendar.checkInReminder',
  health: 'trackers.healthSync',
};

/**
 * The week reflection and the daily check-in: its store, the queue that saves an entry,
 * and the doors to a day, to Journals and to the tracker settings.
 */
export function useCheckIn(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  noteLists: ReturnType<typeof useNoteLists>;
  handleTrackersChange: (id: string, trackers: JournalTrackerData) => Promise<void>;
  spaceFolderForNew: () => string | null | false;
  refresh: () => Promise<LocalNote[]>;
  scheduleSync: () => void;
  isNoteLocked: (n: LocalNote) => boolean;
  activeSpace: SpaceId;
  handleTrackersPatch: (id: string | TrackerEdits, patch: JournalTrackerData, accepts: (current: LocalNote) => boolean) => Promise<boolean>;
  openJournalEntry: (id: string) => void;
  createJournalEntryFor: (day: string) => void;
  clearSelection: () => void;
  handleSelectView: (next: View) => Promise<void>;
}) {
  const {
    shell, settingsBag, noteLists, handleTrackersChange, spaceFolderForNew, refresh, scheduleSync, isNoteLocked, activeSpace,
    handleTrackersPatch, openJournalEntry, createJournalEntryFor, clearSelection, handleSelectView,
  } = args;
  const {
    allNotes, setSearch, setSelectedTag, setSelectedFolder, setSelectedId, setDrawerOpen, setShowSettings, setShowStats, view,
    setPreselectHealthMetric, setSettingsCategory, setSettingsRow, setSettingsSolo, setSettingsLanding,
  } = shell;
  const { userSettings, shutViews } = settingsBag;
  const { spaceScope, listedNotes } = noteLists;
  // The week's reflection belongs to Monday even if the first entry is later.
  async function saveWeekReflection(text: string) {
    const existing = allNotes.find(
      (n) => n.deleted === 0 && n.trashed === 0 && n.type === 'journal' && isWeekJournal(n)
    );
    if (existing) {
      const trackers = {
        ...(existing.trackers as Record<string, unknown> | undefined),
        weekReflection: text,
      };
      // handleTrackersChange, not updateNote: it patches React state and
      // schedules the sync, which is what makes the field typeable.
      await handleTrackersChange(existing.id, trackers as JournalTrackerData);
      return;
    }
    const monday = getMondayIso();
    const folderId = spaceFolderForNew();
    if (folderId === false) return;
    const note = await createNote(
      newJournalTitle(new Date(monday + 'T12:00:00'), userSettings),
      '',
      undefined,
      undefined,
      'journal',
      folderId,
    );
    await updateNote(note.id, { trackers: { journalDate: monday } }, note.updatedAt);
    await refresh();
    await handleTrackersChange(note.id, { journalDate: monday, weekReflection: text });
  }

  /**
   * The check-in card's write: merge `patch` into the day's entry, creating
   * the entry when the day has none, as the New button does. Writes run one
   * after another, so two quick taps never create two entries, and each
   * merges against the stored row (handleTrackersPatch).
   */
  // A shut Journals section is out of `listedNotes`, but a check-in still
  // writes today's entry: find it in the whole store, or a second one is made.
  // The cards and the reminder ask it too (checkInCardNotes, beta #139).
  const checkInStore = useMemo(
    () => shutViews.size
      ? allNotes.filter((n) => n.trashed === 0 && n.archived !== 1 && (!spaceScope || spaceScope(n)))
      : listedNotes,
    [shutViews, allNotes, listedNotes, spaceScope],
  );
  const checkInNotesRef = useRef(checkInStore);
  checkInNotesRef.current = checkInStore;
  const checkInQueue = useRef<Promise<unknown>>(Promise.resolve());
  const checkInCreated = useRef(new Map<string, Pick<LocalNote, 'id' | 'folderId'>>());
  function saveCheckIn(day: string, patch: JournalTrackerData, target?: TrackerEdits): Promise<void> {
    const run = async () => {
      const key = `${activeSpace}\u0000${day}`;
      const gated = checkInOwnGate(isNoteLocked);
      const existing = checkInEntry(checkInNotesRef.current, day);
      // The cache only bridges creation and the first list refresh. Once
      // visible in the store the entry may already have moved out of scope.
      let created = checkInCreated.current.get(key);
      if (created && allNotes.some((n) => n.id === created?.id)) {
        checkInCreated.current.delete(key);
        created = undefined;
      }
      // Two taps can share the render before spaceFolderForNew creates a
      // root. Only the same new row in that exact folder can bridge the gap.
      const matches = (n: LocalNote) => n.archived !== 1 && !!checkInEntry([n], day) &&
        (!spaceScope || spaceScope(n) || (created?.id === n.id && created.folderId === n.folderId &&
          !!n.folderId && !userSettings.folders.some((folder) => folder.id === n.folderId)));
      if (target) {
        await handleTrackersPatch(target, patch, (n) => matches(n) && !isNoteLocked(n));
        return;
      }
      const id = created?.id ?? existing?.id;
      if (id) {
        // A date or folder move can invalidate both the list and the queued
        // create. Check inside the merge, including moves during the write.
        const written = await handleTrackersPatch(id, patch, (n) => matches(n) && !gated(n));
        if (written) return;
        const live = await db.notes.get(id);
        if (live && matches(live)) return;
        if (created) checkInCreated.current.delete(key);
      }
      const date = new Date(day + 'T12:00:00');
      const trackers = { ...(day < toLocalIso(new Date()) ? { backfilled: true } : {}), ...patch, journalDate: day };
      const folderId = spaceFolderForNew();
      if (folderId === false) return;
      const note = await createNote(
        newJournalTitle(date, userSettings), '', undefined, undefined, 'journal', folderId, { trackers },
      );
      checkInCreated.current.set(key, { id: note.id, folderId: note.folderId });
      scheduleSync();
      await refresh();
    };
    const next = checkInQueue.current.then(run, run);
    checkInQueue.current = next.catch(() => {});
    return next;
  }

  /** Open the day's entry in the editor, creating it when there is none. */
  function openCheckInDay(day: string) {
    const existing = checkInEntry(checkInNotesRef.current, day);
    if (existing) openJournalEntry(existing.id);
    else createJournalEntryFor(day);
  }

  /** The reminder's tap: Journals with the card in view, nothing narrowing
   *  the list, so the card is the first thing seen (including on a phone where
   *  an open note would otherwise cover the list, #949). */
  function openCheckInHome() {
    setSearch('');
    setSelectedTag(null);
    setSelectedFolder(null);
    clearSelection();
    setSelectedId(null);
    setDrawerOpen(false);
    setShowSettings(false);
    setShowStats(false);
    if (view !== 'journal') void handleSelectView('journal');
  }

  /** Settings › Trackers at a tab, in the full window with its sidebar, not
   *  the single pane: the check-in card's menu and a journal's tracker rows. */
  function openTrackerSettings(tab: TrackerSetupTab, metric?: HealthMetricId) {
    setPreselectHealthMetric(metric);
    setSettingsCategory('trackers');
    setSettingsRow({ id: TRACKER_SETUP_ROW[tab], tab, flash: false });
    setSettingsSolo(false);
    setSettingsLanding((n) => n + 1);
    setShowSettings(true);
  }

  /** The card's "Check-in settings": the Check-in tab of Settings › Wellness. */
  function openCheckInSettings() {
    openTrackerSettings('checkIn');
  }
  return {
    saveWeekReflection, checkInStore, checkInNotesRef, checkInQueue, checkInCreated, saveCheckIn, openCheckInDay, openCheckInHome,
    openTrackerSettings, openCheckInSettings,
  };
}
