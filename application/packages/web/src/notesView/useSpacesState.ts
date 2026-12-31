import { requestLeaveVaultEdit } from '../editorMergeGuard';
import { closesOnSpaceSwitch } from './closedPane';
import type { LocalNote } from '../db';
import { type SpaceView, readActiveSpace, saveActiveSpace, resolveSpaces, type SpaceId, type SpaceSection, liveSpaceIds, spaceDisplayName, resolveViewSpace, folderSpaces, storedFolderSpaces, storedRootCounts, storedFeedCounts, hiddenSpareSpaces, emptyOffSpare, foldersIn, createSpareSpace, writeSpaceName, writeSpaceIcon, writeSpaceTrackers, isSpaceTrackersOn, areTrackersVisibleInView, areTrackersRestricted, spaceHiddenSections, isSpaceSection, isSpaceSectionOn, effectiveHiddenViewsForSpace, writeSpaceSection, writeSpaceHiddenSections, type SpareSpaceId, validateSpaceName, writeSpaceOn, isSpareEmpty, canRemoveHiddenSpare, clearHiddenSpare, spacesInUse, taskSpaceIds } from '../spaces';
import { useState, useCallback, useMemo, useLayoutEffect, useRef } from 'react';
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
  notes: LocalNote[];
  allNotes?: LocalNote[];
  selectedId: string | null;
  userSettings: UserSettings;
  t: TFunction<"notes", undefined>;
}) {
  const { foldersUnlocked, userSettings, t, notes, allNotes, selectedId } = args;
  // Spaces: a view filter of the lists, never of sync or export.
  const spacesOn = foldersUnlocked && userSettings.spaces;
  const [storedSpace, setStoredSpace] = useState<SpaceView>(readActiveSpace);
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
  const isTrackersOn = useCallback(
    (id: SpaceId) => isSpaceTrackersOn(userSettings.spaceSlots, id),
    [userSettings.spaceSlots],
  );
  const getHiddenSections = useCallback(
    (id: SpaceId) => spaceHiddenSections(userSettings.spaceSlots, id, userSettings.hiddenViews),
    [userSettings.spaceSlots, userSettings.hiddenViews],
  );
  const isSectionOn = useCallback(
    (id: SpaceId, section: SpaceSection) => isSpaceSectionOn(userSettings.spaceSlots, id, section, userSettings.hiddenViews),
    [userSettings.spaceSlots, userSettings.hiddenViews],
  );
  const lockedRead = fromLockedRead(userSettings);
  const viewSpace: SpaceView = resolveViewSpace(storedSpace, spacesOn, liveIds, lockedRead);
  const effectiveHiddenViews = useMemo(
    () => effectiveHiddenViewsForSpace(userSettings.spaceSlots, viewSpace, spacesOn, userSettings.hiddenViews),
    [userSettings.spaceSlots, viewSpace, spacesOn, userSettings.hiddenViews],
  );
  const trackersVisible = useMemo(
    () => areTrackersVisibleInView(userSettings.spaceSlots, viewSpace, spacesOn),
    [userSettings.spaceSlots, viewSpace, spacesOn],
  );
  const trackersRestricted = useMemo(
    () => areTrackersRestricted(userSettings.spaceSlots, spacesOn),
    [userSettings.spaceSlots, spacesOn],
  );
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
  const setActiveSpace = useCallback((space: SpaceView, after?: () => void) => {
    const change = () => {
      setStoredSpace(space);
      saveActiveSpace(space);
      after?.();
    };
    if (space !== 'all' && spacesOn && space !== filterSpace) {
      const closes = (id: string) => closesOnSpaceSwitch(notes.find((n) => n.id === id), filterSpace, space, spaceOfFolder);
      // Losing the focused note empties the entire editor area, including its neighbor.
      if (requestLeaveVaultEdit(change, (id) => closes(id) || (!!selectedId && closes(selectedId)))) return;
    }
    change();
  }, [notes, selectedId, filterSpace, spacesOn, spaceOfFolder]);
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
  const storedFeeds = useMemo(
    () => storedFeedCounts(userSettings.itemStyles, liveFeedIds),
    [userSettings.itemStyles, liveFeedIds],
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
  const occupied = useMemo(() => taskSpaceIds(allNotes ?? notes), [allNotes, notes]);
  const inUse = spacesOn && (spacesInUse(liveCounts) || [...occupied].some(id => id !== 'personal' && liveIds.has(id)));
  const hiddenSpaces = useMemo(
    () => hiddenSpareSpaces(userSettings.spaceSlots, userSettings.folders, userSettings.itemStyles, t, liveFeedIds, occupied),
    [userSettings.spaceSlots, userSettings.folders, userSettings.itemStyles, t, liveFeedIds, occupied],
  );
  const emptyOffSlot = useMemo(
    () => emptyOffSpare(userSettings.spaceSlots, userSettings.folders, userSettings.itemStyles, liveFeedIds, occupied),
    [userSettings.spaceSlots, userSettings.folders, userSettings.itemStyles, liveFeedIds, occupied],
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
    spacesOn, setActiveSpace, liveSpaces, liveIds, spaceById, spaceName, isOn, isTrackersOn, trackersVisible, trackersRestricted,
    effectiveHiddenViews, getHiddenSections, isSectionOn,
    viewSpace, filterSpace, activeSpace, spaceOfFolder,
    storedSpaces, storedCounts, liveCounts, storedFeeds, inUse, occupied, hiddenSpaces, emptyOffSlot, spaceFolderList, importTarget,
  };
}

/**
 * The writes of Spaces (create, rename, icon, on and off, clear) and the value of SpacesContext.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useSpaceActions(args: {
  shell: ReturnType<typeof useShellState>;
  goToAll: () => void;
  spacesBag: ReturnType<typeof useSpacesState>;
  auth: Authed;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => false | void;
  userSettings: UserSettings;
  t: TFunction<"notes", undefined>;
  openSettingsDoor: (category: string, row?: { id: string; tab?: string; flash?: boolean; }) => void;
}) {
  const { shell, spacesBag, auth, mutateSettings, userSettings, t, openSettingsDoor, goToAll } = args;
  const { setShowUpgrade, flashToast, view } = shell;
  const {
    setActiveSpace, viewSpace, storedCounts, spacesOn, liveSpaces, liveIds, spaceById, spaceName, isOn, isTrackersOn,
    trackersVisible, trackersRestricted, effectiveHiddenViews, getHiddenSections, isSectionOn, hiddenSpaces,
    liveCounts, storedFeeds, occupied, emptyOffSlot,
  } = spacesBag;
  const goToAllRef = useRef(goToAll);
  goToAllRef.current = goToAll;
  const [createSpaceOpen, setCreateSpaceOpen] = useState<false | 'default' | 'private' | 'shared'>(false);
  const createSpace = useCallback((
    name: string,
    icon: string | null,
    opts?: { hiddenSections?: readonly SpaceSection[]; trackersVisible?: boolean },
  ): SpaceId | null => {
    if (!proUnlocked(auth.isPro)) {
      setShowUpgrade({ trigger: 'spaces' });
      return null;
    }
    let created = null as SpaceId | null;
    const saved = mutateSettings((prev) => {
      const prevFeedIds = new Set(liveCalendarFeeds(prev.calendarFeeds).map((f) => f.id));
      const slot = emptyOffSpare(prev.spaceSlots, prev.folders, prev.itemStyles, prevFeedIds, occupied);
      if (!slot) return prev;
      created = slot;
      return {
        ...prev,
        spaceSlots: createSpareSpace(prev.spaceSlots, slot, name, icon, opts),
      };
    });
    if (saved === false) return null;
    if (created) {
      const hidden = isSpaceSection(view) && opts?.hiddenSections?.includes(view);
      if (hidden) setActiveSpace(created, goToAllRef.current);
      else setActiveSpace(created);
    }
    return created;
  }, [auth.isPro, mutateSettings, setActiveSpace, occupied, view]);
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
  const setSpaceTrackers = useCallback((id: SpaceId, visible: boolean) => {
    mutateSettings((prev) => {
      const spaceSlots = writeSpaceTrackers(prev.spaceSlots, id, visible, liveSpaceIds(prev.spaceSlots));
      return spaceSlots === prev.spaceSlots ? prev : { ...prev, spaceSlots };
    });
  }, [mutateSettings]);
  const setSpaceSection = useCallback((id: SpaceView, section: SpaceSection, visible: boolean, explain = flashToast) => {
    let blocked: SpaceId | undefined;
    let leave = false;
    const saved = mutateSettings((prev) => {
      let spaceSlots = prev.spaceSlots;
      // The All spaces checkbox must never apply to just some spaces.
      for (const target of id === 'all' ? liveSpaceIds(spaceSlots) : [id]) {
        if (isSpaceSectionOn(spaceSlots, target, section, prev.hiddenViews) === visible) continue;
        const next = writeSpaceSection(spaceSlots, target, section, visible, prev.hiddenViews);
        if (next === spaceSlots) {
          blocked = target;
          return prev;
        }
        spaceSlots = next;
      }
      if (spaceSlots === prev.spaceSlots) return prev;
      leave = !visible && view === section && !effectiveHiddenViews.includes(section)
        && effectiveHiddenViewsForSpace(spaceSlots, viewSpace, spacesOn, prev.hiddenViews).includes(section);
      return { ...prev, spaceSlots };
    });
    if (blocked) explain(t('shell:spaces.lastSection', { space: spaceName(blocked) }));
    if (saved !== false && leave) goToAllRef.current();
  }, [mutateSettings, view, viewSpace, spacesOn, effectiveHiddenViews, flashToast, t, spaceName]);
  const setSpaceHiddenSections = useCallback((id: SpaceId, hidden: readonly SpaceSection[]) => {
    mutateSettings((prev) => {
      const spaceSlots = writeSpaceHiddenSections(prev.spaceSlots, id, hidden);
      return spaceSlots === prev.spaceSlots ? prev : { ...prev, spaceSlots };
    });
  }, [mutateSettings]);
  const setSpaceOn = useCallback((id: SpareSpaceId, on: boolean) => {
    let nextSlots = userSettings.spaceSlots;
    let clearTheme = false;
    const saved = mutateSettings((prev) => {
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
          && canRemoveHiddenSpare(nextSlots, id, prev.folders, prev.itemStyles, prevFeedIds, occupied)
        ) {
          nextSlots = clearHiddenSpare(nextSlots, id);
          clearTheme = true;
        }
      }
      return nextSlots === prev.spaceSlots ? prev : { ...prev, spaceSlots: nextSlots };
    });
    if (saved === false) return;
    if (!on && viewSpace === id) setActiveSpace('personal');
    if (clearTheme) clearSpaceTheme(id);
    if (on) {
      const count = storedCounts.get(id) ?? 0;
      if (count > 0) {
        flashToast(t('shell:spaces.spaceFoldersBack', { count, space: spaceDisplayName(nextSlots, id, t) }));
      }
    }
  }, [viewSpace, setActiveSpace, userSettings.spaceSlots, mutateSettings, storedCounts, t, occupied]);
  const removeSpace = useCallback((id: SpareSpaceId) => {
    let cleared = false;
    const saved = mutateSettings((prev) => {
      const prevFeedIds = new Set(liveCalendarFeeds(prev.calendarFeeds).map((f) => f.id));
      if (!isSpareEmpty(id, prev.folders, prev.itemStyles, prevFeedIds, occupied)) return prev;
      const spaceSlots = clearHiddenSpare(writeSpaceOn(prev.spaceSlots, id, false), id);
      if (spaceSlots === prev.spaceSlots) return prev;
      cleared = true;
      return { ...prev, spaceSlots };
    });
    if (saved === false || !cleared) return;
    if (viewSpace === id) setActiveSpace('personal');
    clearSpaceTheme(id);
  }, [viewSpace, setActiveSpace, mutateSettings, occupied]);
  const clearHiddenSpace = useCallback((id: SpareSpaceId) => {
    let cleared = false;
    const saved = mutateSettings((prev) => {
      const prevFeedIds = new Set(liveCalendarFeeds(prev.calendarFeeds).map((f) => f.id));
      if (!canRemoveHiddenSpare(prev.spaceSlots, id, prev.folders, prev.itemStyles, prevFeedIds, occupied)) return prev;
      const spaceSlots = clearHiddenSpare(prev.spaceSlots, id);
      if (spaceSlots === prev.spaceSlots) return prev;
      cleared = true;
      return { ...prev, spaceSlots };
    });
    if (saved !== false && cleared) clearSpaceTheme(id);
  }, [mutateSettings, occupied]);
  const openCreateSpace = useCallback((mode?: 'private' | 'shared') => {
    if (!proUnlocked(auth.isPro)) {
      setShowUpgrade({ trigger: 'spaces' });
      return;
    }
    setCreateSpaceOpen(mode ?? 'default');
  }, [auth.isPro]);
  const openManageSpaces = useCallback(() => {
    openSettingsDoor('spaces', { id: 'appearance.spaces', tab: 'private', flash: false });
  }, [openSettingsDoor]);
  const spacesContextValue = useMemo<SpacesContextValue>(() => ({
    spacesOn,
    spaceSlots: userSettings.spaceSlots,
    liveSpaces,
    liveIds,
    spaceById,
    spaceName,
    isOn,
    trackersVisible,
    trackersRestricted,
    isSpaceTrackersOn: isTrackersOn,
    setSpaceTrackers,
    effectiveHiddenViews,
    spaceHiddenSections: getHiddenSections,
    isSpaceSectionOn: isSectionOn,
    setSpaceSection,
    setSpaceHiddenSections,
    hiddenSpaces,
    occupied,
    storedRootCounts: storedCounts,
    liveRootCounts: liveCounts,
    storedFeedCounts: storedFeeds,
    emptyOffSlot,
    createSpace,
    renameSpace,
    setSpaceIcon,
    setSpaceOn,
    removeSpace,
    clearHiddenSpace,
    openCreateSpace,
    openManageSpaces,
  }), [spacesOn, userSettings.spaceSlots, liveSpaces, liveIds, spaceById, spaceName, isOn, trackersVisible, trackersRestricted, isTrackersOn, setSpaceTrackers, effectiveHiddenViews, getHiddenSections, isSectionOn, setSpaceSection, setSpaceHiddenSections, hiddenSpaces, storedCounts, liveCounts, storedFeeds, occupied, emptyOffSlot, createSpace, renameSpace, setSpaceIcon, setSpaceOn, removeSpace, clearHiddenSpace, openCreateSpace, openManageSpaces]);
  return { createSpaceOpen, setCreateSpaceOpen, spacesContextValue };
}
