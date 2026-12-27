import { alertDefaults } from '../userSettings';
import { useCheckInReminder, useCheckInSkipped, checkInOwnGate, checkInLogged, checkInCardNotes, checkInEntry, CHECK_IN_REMINDER_ID } from '../checkIn';
import { useToday } from '../ListGroupHeader';
import { useMemo, useCallback, useEffect, type RefObject } from 'react';
import { useMedicationReminders, medicationReminderItems, MEDICATION_REMINDER_PREFIX } from '../medicationReminders';
import { shiftDay } from '../schedule';
import { historyDaysOf } from '../medicationDoses';
import { trackerHistoryOf } from '../trackerLastLogged';
import { useAutoBackupState } from '../autoBackup/store';
import { useTrayMode } from '../trayMode';
import { useReminders } from './useReminders';
import { noteLinkName, toLocalIso } from '../notesViewUtils';
import { proUnlocked } from '../demo';
import { isPhone as isPhoneApp } from '../autoBackup/destination';
import { backupReminderItem, BACKUP_REMINDER_ID } from '../autoBackup/reminder';
import { checkboxForReminder, noteIdFromTaskReminderId } from '../taskReminders';
import type { SourceTask } from '../tasks/extract';
import { rememberNoteAnchor } from './listPlace';
import { inSection, sectionOf } from '../sectionLock';
import { requestLeaveVaultEdit } from '../editorMergeGuard';
import { markSeen } from '../reminders';
import { noteSpace } from '../spaces';
import { switchToNoteSpace } from './useNoteNavigation';
import type { CalendarCardExtras } from '../JournalCalendar';
import { isItemDrag, liveItemIds, readItemDrag } from '../itemDrag';
import type { LocalNote } from '../db';
import type { View } from '../views';
import type { Authed } from './shellTypes';
import type { TFunction } from 'i18next';
import type { useCalendarPillar } from './useCalendarPillar';
import type { useCalendarActions } from './useCalendarActions';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSpacesState } from './useSpacesState';
import type { useNoteLists } from './useNoteLists';
import type { useCheckIn } from './useCheckIn';

/**
 * What this device reminds about (check-in, medications, backups, calendar alerts) and what a tapped reminder opens.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useReminderPlan(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  noteLists: ReturnType<typeof useNoteLists>;
  checkInBag: ReturnType<typeof useCheckIn>;
  isNoteLocked: (n: LocalNote) => boolean;
  gatedIdsKey: string;
  localReadDone: boolean;
  auth: Authed;
  lastOpenRef: RefObject<string | null>;
  handleSelectView: (next: View) => Promise<void>;
  revealNote: (match: LocalNote, opts?: { openBookmark?: boolean; }) => void;
  setPendingTask: (row: SourceTask) => void;
  t: TFunction<"notes", undefined>;
  calendar: ReturnType<typeof useCalendarPillar>;
  calendarActions: ReturnType<typeof useCalendarActions>;
  inSharedSpace: boolean;
}) {
  const {
    shell, settingsBag, spacesBag, noteLists, checkInBag, isNoteLocked, gatedIdsKey, localReadDone, auth, lastOpenRef,
    handleSelectView, revealNote, setPendingTask, t, calendar, calendarActions, inSharedSpace,
  } = args;
  const {
    setSettingsCategory, setSettingsRow, setShowSettings, setSettingsLanding, allNotes, loadError, setDrawerOpen, flashToast,
    selectedId,
  } = shell;
  const { userSettings, protectedViews, shutViews } = settingsBag;
  const { filterSpace, spaceOfFolder, setActiveSpace, spaceName, liveSpaces, isTrackersOn, trackersVisible, trackersRestricted } = spacesBag;
  const { listedNotes, allLiveNotes, liveNotes } = noteLists;
  const { checkInStore, openCheckInHome } = checkInBag;
  // The alert a new alert list starts with (Settings › Date & Time › Calendar).
  const calendarDefaults = alertDefaults(userSettings);
  // The daily check-in reminder of this device rings in the same plan while
  // today's check-in is not done.
  const checkInReminderTime = useCheckInReminder();
  const checkInToday = useToday();
  const checkInSkipped = useCheckInSkipped(checkInToday);
  // Read from the whole store: a shut Journals entry with a mood is logged.
  // Reminders must also read across ALL private spaces so switching to a space
  // without trackers never forgets or reschedules a dose logged in another space.
  const reminderJournalStore = useMemo(
    () => allNotes.filter((n) => n.deleted === 0 && n.trashed === 0 && n.archived !== 1 && n.type === 'journal'),
    [allNotes],
  );
  const checkInGate = checkInOwnGate(isNoteLocked);
  const checkInIsDone = checkInSkipped || checkInLogged(reminderJournalStore, checkInToday, checkInGate);
  const checkInCardList = useMemo(
    () => checkInCardNotes(listedNotes, checkInStore, checkInToday),
    [listedNotes, checkInStore, checkInToday],
  );
  // The card's entry of any day it shows comes from where saveCheckIn looks
  // it up, so a shut Journals entry of another day draws as its lock.
  const checkInEntryOn = useCallback((day: string) => checkInEntry(checkInStore, day), [checkInStore]);
  // The medication reminders of this device; a dose logged today takes today
  // out.
  const medicationRinging = useMedicationReminders();
  const checkInYesterday = shiftDay(checkInToday, -1);
  const medHistoryDays = useMemo(
    () => historyDaysOf(trackerHistoryOf(reminderJournalStore, checkInGate)),
    // checkInGate is recreated when gatedIdsKey changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reminderJournalStore, gatedIdsKey],
  );
  const todayMedLogs = medHistoryDays.find((d) => d.date === checkInToday)?.logs;
  const yesterdayMedLogs = medHistoryDays.find((d) => d.date === checkInYesterday)?.logs;
  const neutralTrackerReminders = !trackersVisible || trackersRestricted;
  const showMedicationNames = !neutralTrackerReminders && !inSharedSpace
    && userSettings.calendar.reminderTitles && userSettings.calendar.reminderTitleKinds.medications;
  const medicationReminders = useMemo(
    () => medicationReminderItems(userSettings.medications, medicationRinging, checkInToday, { [checkInYesterday]: yesterdayMedLogs, [checkInToday]: todayMedLogs }, medHistoryDays, showMedicationNames),
    [userSettings.medications, medicationRinging, checkInToday, checkInYesterday, todayMedLogs, yesterdayMedLogs, medHistoryDays, showMedicationNames],
  );
  // Reminders: this device plans and fires the alerts of the items it holds.
  const autoBackup = useAutoBackupState();
  const trayModeOn = useTrayMode();
  const openAutomaticBackups = useCallback(() => {
    setSettingsCategory('backup');
    setSettingsRow({ id: 'import.automatic', tab: 'automatic' });
    setShowSettings(true);
    setSettingsLanding((n) => n + 1);
  }, []);
  const reminders = useReminders({
    notes: allNotes,
    protectedViews,
    // A failed read leaves the list empty, which is no plan to act on.
    loaded: localReadDone && !loadError,
    titleOf: (n) => noteLinkName(n, isNoteLocked(n)),
    folderName: (id) => (id ? userSettings.folders.find((f) => f.id === id)?.name : undefined),
    alertsUnlocked: proUnlocked(auth.isPro),
    titles: userSettings.calendar.reminderTitles,
    titleKinds: userSettings.calendar.reminderTitleKinds,
    birthday: userSettings.calendar.alertBirthday,
    vaultExpiry: userSettings.calendar.alertVaultExpiry,
    checkIn: checkInReminderTime ? { time: checkInReminderTime, done: checkInIsDone } : null,
    medications: medicationReminders,
    neutralTrackerReminders,
    suppressPrivatePreview: inSharedSpace,
    // A phone says so when a backup is overdue, and a computer too while the
    // window sits in the tray; an open window shows the app's own message.
    backup: isPhoneApp() || trayModeOn ? backupReminderItem(autoBackup.config) : null,
    onOpen: function openReminder(id, occurrence): void {
      // A notification tap always wins over cold-start "reopen last note".
      lastOpenRef.current = null;
      setDrawerOpen(false);
      if (id === BACKUP_REMINDER_ID) { openAutomaticBackups(); return; }
      if (id === CHECK_IN_REMINDER_ID || id.startsWith(MEDICATION_REMINDER_PREFIX)) {
        if (!trackersVisible) {
          const target = liveSpaces.find((s) => isTrackersOn(s.id));
          if (target) {
            setActiveSpace(target.id, openCheckInHome);
            return;
          }
        }
        openCheckInHome();
        return;
      }
      setShowSettings(false);
      markSeen(id);
      const taskNoteId = noteIdFromTaskReminderId(id);
      const match = allLiveNotes.find((n) => n.id === (taskNoteId ?? id));
      if (!match) return;
      const shutSection = shutViews.size && inSection(match, shutViews) ? sectionOf(match) : undefined;
      if (shutSection) {
        void handleSelectView(shutSection);
        return;
      }
      if (taskNoteId) {
        const task = match.type !== 'taskItem' && !isNoteLocked(match) && checkboxForReminder(match, id);
        if (task) {
          rememberNoteAnchor(match.id, null);
          setPendingTask({ owner: match, task });
        }
        revealNote(match, { openBookmark: false });
        return;
      }
      if (requestLeaveVaultEdit(() => openReminder(id, occurrence))) return;
      if (filterSpace && match.trashed !== 1) {
        switchToNoteSpace(noteSpace(match, spaceOfFolder), { filterSpace, setActiveSpace, spaceName, flashToast, t });
      }
      if (shutViews.has('calendar') && match.type !== 'event') {
        revealNote(match, { openBookmark: false });
        return;
      }
      void calendar.openAt(occurrence || toLocalIso(new Date())).then(() => calendar.openItem(id, occurrence || undefined));
    },
  });
  // Opening an item clears its bell on the Calendar row.
  useEffect(() => {
    if (selectedId) markSeen(selectedId);
  }, [selectedId]);
  // The calendar cards' expand button opens the pillar at their month; a
  // list row dropped on a day takes that day.
  const calendarExtras: CalendarCardExtras = {
    onExpand: (month) => void calendar.openAt(month),
    weekNumbers: userSettings.calendar.weekNumbers,
    drop: {
      accepts: (e) => isItemDrag(e.dataTransfer),
      onDrop: (day, e) => void calendarActions.scheduleItems(liveItemIds(readItemDrag(e.dataTransfer), liveNotes), day),
    },
  };
  return { calendarDefaults, checkInCardList, checkInEntryOn, openAutomaticBackups, reminders, calendarExtras };
}
