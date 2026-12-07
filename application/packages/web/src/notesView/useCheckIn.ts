import type { TrackerSetupTab } from '../TrackerConfig';
import { isWeekJournal, getMondayIso, journalTitle, toLocalIso } from '../notesViewUtils';
import type { JournalTrackerData } from '../trackerTypes';
import { createNote, updateNote } from '../notesRepo';
import { activeLocale } from '../languages';
import { useMemo, useRef } from 'react';
import { checkInEntry, checkInOwnGate } from '../checkIn';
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
  spaceFolderForNew: () => string | null;
  refresh: () => Promise<LocalNote[]>;
  isNoteLocked: (n: LocalNote) => boolean;
  activeSpace: SpaceId;
  handleTrackersPatch: (id: string, patch: JournalTrackerData) => Promise<boolean>;
  openJournalEntry: (id: string) => void;
  createJournalEntryFor: (day: string) => void;
  clearSelection: () => void;
  handleSelectView: (next: View) => Promise<void>;
}) {
  const {
    shell, settingsBag, noteLists, handleTrackersChange, spaceFolderForNew, refresh, isNoteLocked, activeSpace,
    handleTrackersPatch, openJournalEntry, createJournalEntryFor, clearSelection, handleSelectView,
  } = args;
  const {
    allNotes, setSearch, setSelectedTag, setSelectedFolder, setSelectedId, setDrawerOpen, setShowSettings, setShowStats, view,
    setPreselectHealthMetric, setSettingsCategory, setSettingsRow, setSettingsSolo, setSettingsLanding,
  } = shell;
  const { userSettings, shutViews } = settingsBag;
  const { spaceScope, listedNotes } = noteLists;
  /**
   * Create a new journal entry for a recent date. Always creates - no
   * dedup, because two entries for one day is a choice the user is
   * allowed to make (a morning page and an evening page).
   */
  /**
   * Persist the weekly reflection onto this week's Monday journal entry,
   * creating that entry when the user has not journalled on a Monday.
   *
   * Two bugs met here. The write went straight to Dexie with no React
   * state update, and the textarea is CONTROLLED by a value derived from
   * `notes` - so its value prop never moved and every keystroke was
   * discarded, making the field impossible to type in. And when no Monday
   * entry existed the write was skipped entirely by an `if (entry)` with
   * no else, so the text went nowhere and said nothing about it.
   */
  async function saveWeekReflection(text: string) {
    const existing = allNotes.find(
      (n) => n.deleted === 0 && n.trashed === 0 && n.type === 'journal' && isWeekJournal(n)
    );
    if (existing) {
      const trackers = {
        ...((existing.trackers as Record<string, unknown> | undefined) ?? {}),
        weekReflection: text,
      };
      // handleTrackersChange, not updateNote: it patches React state and
      // schedules the sync, which is what makes the field typeable.
      await handleTrackersChange(existing.id, trackers as JournalTrackerData);
      return;
    }
    const monday = getMondayIso();
    const note = await createNote(
      journalTitle(
        new Date(monday + 'T12:00:00'),
        userSettings.journalTitleFormat,
        userSettings.journalTitleSuffix,
        activeLocale(),
        userSettings.journalTitlePattern,
      ),
      '',
      undefined,
      undefined,
      'journal',
      spaceFolderForNew(),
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
   * Spec: docs/internal/issues/0439.md (Spec)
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
  const checkInCreated = useRef(new Map<string, string>());
  function saveCheckIn(day: string, patch: JournalTrackerData): Promise<void> {
    const run = async () => {
      const existing = checkInEntry(checkInNotesRef.current, day);
      // A shut Journals section takes the write (spec section 8): only the
      // entry's own read-only flag or PIN-protect refuses it (beta #139).
      if (existing && (existing.locked === 1 || checkInOwnGate(isNoteLocked)(existing))) return;
      // An entry this session created and the list has not caught up with,
      // in the open space: the list holds that space only.
      const key = `${activeSpace}\u0000${day}`;
      const created = checkInCreated.current.get(key);
      let id = existing?.id ?? created;
      if (id) {
        // O(1) guard against a row tombstoned or trashed since the last render
        // (e.g. Health Sync rollover cleanup) so the tap never drops silently.
        const live = await db.notes.get(id);
        if (!live || live.deleted === 1 || live.trashed === 1) {
          if (created === id) checkInCreated.current.delete(key);
          id = undefined;
        } else if (live.locked === 1 || checkInOwnGate(isNoteLocked)(live)) {
          return;
        }
      }
      if (!id) {
        const date = new Date(day + 'T12:00:00');
        const note = await createNote(
          journalTitle(date, userSettings.journalTitleFormat, userSettings.journalTitleSuffix, activeLocale(), userSettings.journalTitlePattern),
          '', undefined, undefined, 'journal', spaceFolderForNew(),
        );
        const stamp = { journalDate: day, ...(day < toLocalIso(new Date()) ? { backfilled: true } : {}) };
        // Birth timestamp, as handleBackfillDate: the stamp is ours.
        await updateNote(note.id, { trackers: stamp }, note.updatedAt);
        checkInCreated.current.set(key, note.id);
        await refresh();
        id = note.id;
      }
      const ok = await handleTrackersPatch(id, patch);
      // The entry this session made is gone (trashed elsewhere): start over.
      if (!ok && !existing && created) {
        checkInCreated.current.delete(key);
      }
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

  /** Every door to the tracker setup: Settings › Wellness, alone, on a tab
   *  or a part of one. There is no second setup dialog. */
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
