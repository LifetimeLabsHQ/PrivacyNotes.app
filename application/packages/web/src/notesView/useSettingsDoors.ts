import type { SignInStamp } from '../liveSignIn';
import { useCallback, useMemo, useEffect, useState, type RefObject } from 'react';
import { type UserSettings, updateLocalSettings, settingsBinder } from '../userSettings';
import { resetPasswordLeaks } from '../passwordLeaks';
import i18n from '../i18n';
import { useThemeBuilder } from './useThemeBuilder';
import { proUnlocked } from '../demo';
import type { GraphLens } from '../graph/GraphModal';
import { TRAY_SETTINGS_EVENT } from '../trayMode';
import { GRAPH_DOCK_PREFIX, isDockedBehind, raiseDockedWindow } from '../ui/dockFront';
import { useFormatBar } from './useFormatBar';
import { takeLegacyImportDismissal } from '../ImportPrompt';
import type { FolderSortField, FolderSortDir } from '../folders';
import { setTrackerFocus } from '../trackerFocusStore';
import { setCalendarTrackers } from '../calendarLegend';
import type { Authed } from './shellTypes';
import type { EditorHandle } from '../Editor';
import type { View } from '../views';
import type { useShellState, useSettingsState } from './useShellState';

/**
 * The one writer of the settings blob (`mutateSettings`), `bind` for a switch, the theme builder,
 * and the doors that open Settings on the Format bar, on Hotkeys and on any row.
 */
export function useSettingsWrites(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  settingsGenRef: RefObject<number>;
  auth: Authed;
}) {
  const { shell, settingsBag, settingsGenRef, auth } = args;
  const {
    flashToast, setShowSettings, setShowAppearance, setShowUpgrade, setSettingsCategory, setSettingsRow, setSettingsSolo, setDrawerOpen,
  } = shell;
  const { setUserSettings, userSettings } = settingsBag;
  // Mutate + persist user settings locally; the next runSync pass pushes the dirty flag.
  // The updater runs against the CACHE, synchronously, and React state follows: state can
  // be older than the cache (the defaults on a fresh device until the first pull), and a
  // change built from that copy would carry an empty folder tree to the server. The
  // generation only moves for a real change, so a no-op never stops an in-flight pass.
  const mutateSettings = useCallback(
    (updater: (prev: UserSettings) => UserSettings, since?: SignInStamp): false | void => {
      let before: UserSettings | undefined;
      let changed = false;
      const next = updateLocalSettings((prev) => {
        before = prev;
        const out = updater(prev);
        if (prev.leakChecks && !out.leakChecks) resetPasswordLeaks();
        changed = out !== prev;
        return out;
      }, since);
      if (!changed) return;
      if (next === before) {
        flashToast(i18n.t('shell:markdown.saveFailed'));
        return false;
      }
      settingsGenRef.current += 1;
      setUserSettings(next);
    },
    [flashToast, setUserSettings, settingsGenRef]
  );
  // One setting's value and setter for a pane: `bind('typedSymbols')`. The
  // fields with writers of their own do not build here (UNBOUND_SETTINGS).
  const bind = useMemo(() => settingsBinder(userSettings, mutateSettings), [userSettings, mutateSettings]);

  // The theme builder floats over the app; it replaces Settings and the
  // Appearance popover while it is open.
  const closeThemeHosts = useCallback(() => {
    setShowSettings(false);
    setShowAppearance(false);
  }, []);
  const { openThemeBuilder, resumeThemeBuilder, themeBuilder } = useThemeBuilder({
    customThemes: userSettings.customThemes,
    themeIcons: userSettings.themeIcons,
    mutateSettings,
    canSave: proUnlocked(auth.isPro),
    onOpen: closeThemeHosts,
    onOpenUpgrade: () => setShowUpgrade({ trigger: 'theme' }),
  });
  // The toolbar's gear opens Settings > Format bar.
  const openFormatBarSettings = useCallback(() => {
    setShowAppearance(false);
    setSettingsCategory('formatBar');
    setSettingsRow(undefined);
    setSettingsSolo(true);
    setShowSettings(true);
  }, []);
  // ?, the help command and the footer open Settings > Hotkeys on Typing.
  const openHotkeys = useCallback(() => {
    setShowAppearance(false);
    setSettingsCategory('hotkeys');
    setSettingsRow({ id: 'hotkeys.typing', tab: 'typing', flash: false });
    setSettingsSolo(true);
    setShowSettings(true);
  }, []);
  // Settings doors from the Help menu: land on the exact section/tab in full Settings.
  const openSettingsDoor = useCallback((category: string, row?: { id: string; tab?: string; flash?: boolean }) => {
    setDrawerOpen(false);
    setShowAppearance(false);
    setSettingsCategory(category);
    setSettingsRow(row);
    setSettingsSolo(false);
    setShowSettings(true);
  }, []);
  return {
    mutateSettings, bind, openThemeBuilder, resumeThemeBuilder, themeBuilder, openFormatBarSettings, openHotkeys, openSettingsDoor,
  };
}

/**
 * Doors into Settings (Images, Calendar, note color, Devices, on-device AI), the graph workspace opener,
 * the tray's Settings event, the note icon picker, the format bar, the import offer and the folder sort.
 */
export function useSettingsDoors(args: {
  shell: ReturnType<typeof useShellState>;
  auth: Authed;
  editorRef: RefObject<EditorHandle | null>;
  sideEditorRef: RefObject<EditorHandle | null>;
  drawingFlushRef: RefObject<(() => void) | null>;
  sideDrawingFlushRef: RefObject<(() => void) | null>;
  flushEditingBodyRef: RefObject<() => void>;
  userSettings: UserSettings;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  openFormatBarSettings: () => void;
}) {
  const {
    shell, auth, editorRef, sideEditorRef, drawingFlushRef, sideDrawingFlushRef, flushEditingBodyRef, userSettings,
    mutateSettings, openFormatBarSettings,
  } = args;
  const {
    setSettingsCategory, setSettingsRow, setShowSettings, setShowAppearance, setSettingsSolo, setSettingsLanding,
    setShowUpgrade, setShowGraph,
  } = shell;
  // Settings > Storage > Images, from the storage dialog and the clipper.
  const openImageSettings = useCallback(() => {
    setSettingsCategory('storage');
    setSettingsRow({ id: 'storage.images', tab: 'images', flash: false });
    setShowSettings(true);
  }, []);
  // Settings > Date & Time > Calendar, from the calendar's gear.
  const openCalendarSettings = useCallback(() => {
    setSettingsCategory('date');
    setSettingsRow({ id: 'calendar.feeds', tab: 'calendar', flash: false });
    setShowSettings(true);
  }, []);
  // Devices on the phrase release notice: Settings > Account > Overview at
  // the device list.
  const openDevices = useCallback(() => {
    setShowAppearance(false);
    setSettingsCategory('plan');
    setSettingsRow({ id: 'plan.devices', tab: 'overview' });
    setSettingsSolo(false);
    setSettingsLanding((n) => n + 1);
    setShowSettings(true);
  }, []);
  // The "Also find notes by meaning" line in the Connections panel: the
  // Smart connections card in Settings > Downloads > Plugins, flashed.
  const openOnDeviceAiSettings = useCallback(() => {
    setShowAppearance(false);
    setSettingsCategory('downloads');
    setSettingsRow({ id: 'plugins.smartConnections', tab: 'plugins' });
    setShowSettings(true);
  }, []);
  const openGraphWorkspace = useCallback(
    (opts?: { lens?: GraphLens; focusId?: string | null }) => {
      if (opts?.lens === 'places' && !proUnlocked(auth.isPro)) {
        setShowUpgrade({ trigger: 'graph' });
        return;
      }
      editorRef.current?.flushPendingSave();
      sideEditorRef.current?.flushPendingSave();
      drawingFlushRef.current?.();
      sideDrawingFlushRef.current?.();
      flushEditingBodyRef.current();
      // Docked behind another docked panel, the Graph button brings Graph to
      // the front instead of closing it.
      if (!opts && isDockedBehind(GRAPH_DOCK_PREFIX)) {
        raiseDockedWindow(GRAPH_DOCK_PREFIX);
        return;
      }
      setShowGraph((prev) => {
        if (!opts && prev) return null;
        return { lens: 'graph', ...opts, tick: (prev?.tick ?? 0) + 1 };
      });
    },
    [auth.isPro],
  );
  // Settings in the desktop tray menu (trayMode.ts).
  useEffect(() => {
    const open = () => setShowSettings(true);
    window.addEventListener(TRAY_SETTINGS_EVENT, open);
    return () => window.removeEventListener(TRAY_SETTINGS_EVENT, open);
  }, []);
  // The note whose icon picker is open. Icons are Pro; a note's color is free.
  const [noteIconId, setNoteIconId] = useState<string | null>(null);
  const pickNoteIcon = useCallback((id: string) => setNoteIconId(id), []);
  const onNoteIconLocked = proUnlocked(auth.isPro) ? undefined : () => setShowUpgrade({ trigger: 'noteIcon' });
  const openFormatBarUpgrade = useCallback(() => {
    setShowSettings(false);
    setShowUpgrade({ trigger: 'formatBar' });
  }, []);
  const { formatBarContext, formatBarBoard } = useFormatBar({
    formatBar: userSettings.formatBar,
    mutateSettings,
    onOpenSettings: openFormatBarSettings,
    locked: !proUnlocked(auth.isPro),
    onOpenUpgrade: openFormatBarUpgrade,
  });

  // One "x" on any pillar's import offer hides it everywhere, on every device.
  const dismissImportPrompt = useCallback(
    () =>
      mutateSettings((prev) =>
        prev.importPromptDismissed ? prev : { ...prev, importPromptDismissed: true },
      ),
    [mutateSettings],
  );
  const importOffer = useMemo(
    () => ({ dismissed: userSettings.importPromptDismissed, onDismiss: dismissImportPrompt }),
    [userSettings.importPromptDismissed, dismissImportPrompt],
  );
  useEffect(() => {
    if (takeLegacyImportDismissal()) dismissImportPrompt();
  }, [dismissImportPrompt]);

  // Folder sort control - SYNCED, unlike the tag sort above it. 'entries' =
  // direct note count, 'custom' = the order the user dragged the folders
  // into (FolderDef.order, which syncs too, so the choice has to follow it
  // or a second device shows an alphabetical list instead of the
  // arrangement its owner built).
  const folderSortField = userSettings.folderSort.field;
  const folderSortDir = userSettings.folderSort.dir;
  const setFolderSortField = useCallback(
    (field: FolderSortField) =>
      mutateSettings((prev) => ({ ...prev, folderSort: { ...prev.folderSort, field } })),
    [mutateSettings],
  );
  const setFolderSortDir = useCallback(
    (update: (prev: FolderSortDir) => FolderSortDir) =>
      mutateSettings((prev) => ({
        ...prev,
        folderSort: { ...prev.folderSort, dir: update(prev.folderSort.dir) },
      })),
    [mutateSettings],
  );

  // One-shot migration off the per-device keys this setting used to live in,
  // so a user who had already chosen "Entries" on this device keeps it
  // instead of being reset to Name the day the choice started syncing. The
  // keys are removed after, so a later device change cannot re-apply an old
  // local value over a newer synced one.
  useEffect(() => {
    const field = window.localStorage.getItem('privacynotes.folderSort.field');
    const dir = window.localStorage.getItem('privacynotes.folderSort.dir');
    if (!field && !dir) return;
    window.localStorage.removeItem('privacynotes.folderSort.field');
    window.localStorage.removeItem('privacynotes.folderSort.dir');
    mutateSettings((prev) => ({
      ...prev,
      folderSort: {
        field: field === 'entries' || field === 'custom' || field === 'name' ? field : prev.folderSort.field,
        dir: dir === 'desc' || dir === 'asc' ? dir : prev.folderSort.dir,
      },
    }));
  }, [mutateSettings]);
  return {
    openImageSettings, openCalendarSettings, openDevices, openOnDeviceAiSettings, openGraphWorkspace,
    noteIconId, setNoteIconId, pickNoteIcon, onNoteIconLocked, formatBarContext, formatBarBoard, importOffer, folderSortField, folderSortDir,
    setFolderSortField, setFolderSortDir,
  };
}

/**
 * The doors to Storage usage and to Statistics, and the three tracker doors.
 */
export function useStatisticsDoors(args: {
  shell: ReturnType<typeof useShellState>;
  handleSelectView: (next: View) => Promise<void>;
  trackersVisible: boolean;
}) {
  const { shell, handleSelectView, trackersVisible } = args;
  const {
    setSettingsCategory, setSettingsRow, setSettingsLanding, setShowSettings, setStatsTracker, setSettingsSolo, setShowStats,
    view, calendarTrackers, selectedId, setSelectedId,
  } = shell;
  /** Opens Settings > Storage straight on the Usage breakdown tab (door from
   *  the Files and Trash storage bars). */
  const openStorageUsage = useCallback(() => {
    setSettingsCategory('storage');
    setSettingsRow({ id: 'storage.usage', tab: 'usage', flash: false });
    setSettingsLanding((n) => n + 1);
    setShowSettings(true);
  }, []);

  /**
   * Opens Statistics in Settings, on the Trackers tab, and on one tracker's
   * page when given: the doors from Journals and the Calendar.
   */
  function openStatistics(trackerId?: string) {
    openStatsTab(trackersVisible ? 'wellness' : 'overview', trackersVisible ? trackerId : undefined);
  }

  function openStatsOverview() {
    openStatsTab('overview');
  }

  function openStatsTab(tab: 'overview' | 'wellness', trackerId?: string) {
    setStatsTracker(trackerId ?? null);
    setSettingsCategory('stats');
    setSettingsRow(tab === 'wellness' ? { id: 'stats.wellness', tab, flash: false } : undefined);
    setSettingsSolo(false);
    setSettingsLanding(n => n + 1);
    setShowSettings(true);
  }

  /** From a tracker page in Statistics: its days in Journals, or on the Calendar. */
  function showTrackerEntries(id: string) {
    setShowSettings(false);
    setShowStats(false);
    setTrackerFocus({ id });
    if (view !== 'journal') void handleSelectView('journal');
  }
  function showTrackerInCalendar(id: string) {
    setShowSettings(false);
    setShowStats(false);
    if (!calendarTrackers.includes(id)) setCalendarTrackers([...calendarTrackers, id]);
    void handleSelectView('calendar');
  }

  /** "Show every day with this" in an open tracker panel: the tracker comes
   *  into focus in Journals, and an entry open there stays open. */
  async function focusFromPanel(id: string) {
    const open = selectedId;
    setTrackerFocus({ id });
    if (view === 'journal') return;
    await handleSelectView('journal');
    if (open) setSelectedId(open);
  }
  return { openStorageUsage, openStatistics, openStatsOverview, showTrackerEntries, showTrackerInCalendar, focusFromPanel };
}
