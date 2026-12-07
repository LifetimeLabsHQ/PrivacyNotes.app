import { type SpaceView, readActiveSpace, saveActiveSpace, resolveSpaces, type SpaceId, liveSpaceIds, spaceDisplayName, resolveViewSpace, folderSpaces, storedFolderSpaces, storedRootCounts, hiddenSpareSpaces, emptyOffSpare, foldersIn, createSpareSpace, writeSpaceName, writeSpaceIcon, type SpareSpaceId, validateSpaceName, writeSpaceOn, canRemoveHiddenSpare, clearHiddenSpare } from '../spaces';
import { useState, useCallback, useMemo, useLayoutEffect } from 'react';
import { fromLockedRead } from '../settingsSeal';
import { setThemeSpace, clearSpaceTheme } from '../theme';
import { liveCalendarFeeds } from '../calendarFeeds';
import type { ImportTarget } from '../import/destination';
import { proUnlocked } from '../demo';
import type { SpacesContextValue } from '../SpacesContext';
import type { UserSettings } from '../userSettings';
import type { TFunction } from 'i18next';
import type { Authed } from './shellTypes';
import type { useShellState } from './useShellState';

/**
 * Spaces as the lists read them: the open space, the live spaces, each folder's space and the counts.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useSpacesState(args: {
  foldersUnlocked: boolean;
  userSettings: UserSettings;
  t: TFunction<"notes", undefined>;
}) {
  const { foldersUnlocked, userSettings, t } = args;
  // Spaces: a view filter of the lists, never of sync or export.
  // Spec: docs/internal/specs/spaces.md
  const spacesOn = foldersUnlocked && userSettings.spaces;
  const [storedSpace, setStoredSpace] = useState<SpaceView>(readActiveSpace);
  const setActiveSpace = useCallback((space: SpaceView) => {
    setStoredSpace(space);
    saveActiveSpace(space);
  }, []);
  const liveSpaces = useMemo(
    () => resolveSpaces(userSettings.spaceSlots, t),
    [userSettings.spaceSlots, t],
  );
  const liveIds = useMemo<ReadonlySet<SpaceId>>(
    () => new Set<SpaceId>(liveSpaceIds(userSettings.spaceSlots)),
    [userSettings.spaceSlots],
  );
  const spaceById = useMemo(
    () => new Map(liveSpaces.map((s) => [s.id, s])),
    [liveSpaces],
  );
  const spaceName = useCallback(
    (v: SpaceView) => spaceDisplayName(userSettings.spaceSlots, v, t),
    [userSettings.spaceSlots, t],
  );
  const isOn = useCallback((id: SpaceId) => liveIds.has(id), [liveIds]);
  const lockedRead = fromLockedRead(userSettings);
  const viewSpace: SpaceView = resolveViewSpace(storedSpace, spacesOn, liveIds, lockedRead);
  // Keep the painted color theme aligned with the open space (or All while
  // Spaces is off). Skip while locked so theme-boot.js's initial paint stays intact.
  const themeSpace: SpaceView = viewSpace;
  useLayoutEffect(() => {
    if (lockedRead) return;
    setThemeSpace(themeSpace);
  }, [lockedRead, themeSpace]);
  // The space the lists show, or null while Spaces is off or All is open:
  // then every list reads every item. A new item made in All lands in
  // Personal, so `activeSpace` is where new items go.
  const filterSpace: SpaceId | null = spacesOn && viewSpace !== 'all' ? viewSpace : null;
  const activeSpace: SpaceId = filterSpace ?? 'personal';
  const spaceOfFolder = useMemo(
    () => folderSpaces(userSettings.folders, userSettings.itemStyles, liveIds),
    [userSettings.folders, userSettings.itemStyles, liveIds],
  );
  const storedSpaces = useMemo(
    () => storedFolderSpaces(userSettings.folders, userSettings.itemStyles),
    [userSettings.folders, userSettings.itemStyles],
  );
  const storedCounts = useMemo(
    () => storedRootCounts(userSettings.folders, userSettings.itemStyles),
    [userSettings.folders, userSettings.itemStyles],
  );
  const liveFeedIds = useMemo(
    () => new Set(liveCalendarFeeds(userSettings.calendarFeeds).map((f) => f.id)),
    [userSettings.calendarFeeds],
  );
  const liveCounts = useMemo(() => {
    const counts = new Map<SpaceId, number>();
    const ids = new Set(userSettings.folders.map((f) => f.id));
    for (const f of userSettings.folders) {
      if (f.parentId && ids.has(f.parentId)) continue;
      const sp = spaceOfFolder.get(f.id) ?? 'personal';
      counts.set(sp, (counts.get(sp) ?? 0) + 1);
    }
    return counts;
  }, [userSettings.folders, spaceOfFolder]);
  const hiddenSpaces = useMemo(
    () => hiddenSpareSpaces(userSettings.spaceSlots, userSettings.folders, userSettings.itemStyles, t, liveFeedIds),
    [userSettings.spaceSlots, userSettings.folders, userSettings.itemStyles, t, liveFeedIds],
  );
  const emptyOffSlot = useMemo(
    () => emptyOffSpare(userSettings.spaceSlots, userSettings.folders, userSettings.itemStyles, liveFeedIds),
    [userSettings.spaceSlots, userSettings.folders, userSettings.itemStyles, liveFeedIds],
  );
  const spaceFolderList = useMemo(
    () => (filterSpace ? foldersIn(userSettings.folders, spaceOfFolder, filterSpace) : userSettings.folders),
    [filterSpace, userSettings.folders, spaceOfFolder],
  );
  // The import window's "Add to" row: every folder, by space.
  const importTarget = useMemo<ImportTarget | undefined>(
    () => (foldersUnlocked
      ? {
          folders: userSettings.folders,
          spaceOf: spacesOn ? spaceOfFolder : null,
          openSpace: filterSpace,
          liveIds: liveSpaces.map((s) => s.id),
        }
      : undefined),
    [foldersUnlocked, userSettings.folders, spacesOn, spaceOfFolder, filterSpace, liveSpaces],
  );
  return {
    spacesOn, setActiveSpace, liveSpaces, liveIds, spaceById, spaceName, isOn, viewSpace, filterSpace, activeSpace, spaceOfFolder,
    storedSpaces, storedCounts, liveCounts, hiddenSpaces, emptyOffSlot, spaceFolderList, importTarget,
  };
}

/**
 * The writes of Spaces (create, rename, icon, on and off, clear) and the value of SpacesContext.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useSpaceActions(args: {
  shell: ReturnType<typeof useShellState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  auth: Authed;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  userSettings: UserSettings;
  t: TFunction<"notes", undefined>;
  openSettingsDoor: (category: string, row?: { id: string; tab?: string; flash?: boolean; }) => void;
}) {
  const { shell, spacesBag, auth, mutateSettings, userSettings, t, openSettingsDoor } = args;
  const { setShowUpgrade, flashToast } = shell;
  const {
    setActiveSpace, viewSpace, storedCounts, spacesOn, liveSpaces, liveIds, spaceById, spaceName, isOn, hiddenSpaces,
    liveCounts, emptyOffSlot,
  } = spacesBag;
  const [createSpaceOpen, setCreateSpaceOpen] = useState(false);
  const createSpace = useCallback((name: string, icon: string | null): SpaceId | null => {
    if (!proUnlocked(auth.isPro)) {
      setShowUpgrade({ trigger: 'spaces' });
      return null;
    }
    let created = null as SpaceId | null;
    mutateSettings((prev) => {
      const prevFeedIds = new Set(liveCalendarFeeds(prev.calendarFeeds).map((f) => f.id));
      const slot = emptyOffSpare(prev.spaceSlots, prev.folders, prev.itemStyles, prevFeedIds);
      if (!slot) return prev;
      created = slot;
      return {
        ...prev,
        spaceSlots: createSpareSpace(prev.spaceSlots, slot, name, icon),
      };
    });
    if (created) setActiveSpace(created);
    return created;
  }, [auth.isPro, mutateSettings, setActiveSpace]);
  const renameSpace = useCallback((id: SpaceId, name: string | null) => {
    mutateSettings((prev) => {
      const spaceSlots = writeSpaceName(prev.spaceSlots, id, name);
      return spaceSlots === prev.spaceSlots ? prev : { ...prev, spaceSlots };
    });
  }, [mutateSettings]);
  const setSpaceIcon = useCallback((id: SpaceId, icon: string | null) => {
    mutateSettings((prev) => {
      const spaceSlots = writeSpaceIcon(prev.spaceSlots, id, icon);
      return spaceSlots === prev.spaceSlots ? prev : { ...prev, spaceSlots };
    });
  }, [mutateSettings]);
  const setSpaceOn = useCallback((id: SpareSpaceId, on: boolean) => {
    if (!on && viewSpace === id) setActiveSpace('personal');
    let nextSlots = userSettings.spaceSlots;
    let clearTheme = false;
    mutateSettings((prev) => {
      let slots = prev.spaceSlots;
      if (on) {
        const storedCustom = slots[`${id}.name`]?.v ?? null;
        if (storedCustom !== null && !validateSpaceName(storedCustom, slots, id, t).ok) {
          slots = writeSpaceName(slots, id, null);
        }
      }
      nextSlots = writeSpaceOn(slots, id, on);
      if (!on) {
        const prevFeedIds = new Set(liveCalendarFeeds(prev.calendarFeeds).map((f) => f.id));
        if (
          (nextSlots[`${id}.name`]?.v ?? null) === null
          && (nextSlots[`${id}.icon`]?.v ?? null) === null
          && canRemoveHiddenSpare(nextSlots, id, prev.folders, prev.itemStyles, prevFeedIds)
        ) {
          clearTheme = true;
        }
      }
      return nextSlots === prev.spaceSlots ? prev : { ...prev, spaceSlots: nextSlots };
    });
    if (clearTheme) clearSpaceTheme(id);
    if (on) {
      const count = storedCounts.get(id) ?? 0;
      if (count > 0) {
        flashToast(t('shell:spaces.spaceFoldersBack', { count, space: spaceDisplayName(nextSlots, id, t) }));
      }
    }
  }, [viewSpace, setActiveSpace, userSettings.spaceSlots, mutateSettings, storedCounts, t]);
  const clearHiddenSpace = useCallback((id: SpareSpaceId) => {
    let cleared = false;
    mutateSettings((prev) => {
      const prevFeedIds = new Set(liveCalendarFeeds(prev.calendarFeeds).map((f) => f.id));
      if (!canRemoveHiddenSpare(prev.spaceSlots, id, prev.folders, prev.itemStyles, prevFeedIds)) return prev;
      const spaceSlots = clearHiddenSpare(prev.spaceSlots, id);
      if (spaceSlots === prev.spaceSlots) return prev;
      cleared = true;
      return { ...prev, spaceSlots };
    });
    if (cleared) clearSpaceTheme(id);
  }, [mutateSettings]);
  const openCreateSpace = useCallback(() => {
    if (!proUnlocked(auth.isPro)) {
      setShowUpgrade({ trigger: 'spaces' });
      return;
    }
    setCreateSpaceOpen(true);
  }, [auth.isPro]);
  const openManageSpaces = useCallback(() => {
    openSettingsDoor('lists', { id: 'appearance.spaces', tab: 'spaces', flash: false });
  }, [openSettingsDoor]);
  const spacesContextValue = useMemo<SpacesContextValue>(() => ({
    spacesOn,
    spaceSlots: userSettings.spaceSlots,
    liveSpaces,
    liveIds,
    spaceById,
    spaceName,
    isOn,
    hiddenSpaces,
    storedRootCounts: storedCounts,
    liveRootCounts: liveCounts,
    emptyOffSlot,
    createSpace,
    renameSpace,
    setSpaceIcon,
    setSpaceOn,
    clearHiddenSpace,
    openCreateSpace,
    openManageSpaces,
  }), [spacesOn, userSettings.spaceSlots, liveSpaces, liveIds, spaceById, spaceName, isOn, hiddenSpaces, storedCounts, liveCounts, emptyOffSlot, createSpace, renameSpace, setSpaceIcon, setSpaceOn, clearHiddenSpace, openCreateSpace, openManageSpaces]);
  return { createSpaceOpen, setCreateSpaceOpen, spacesContextValue };
}
