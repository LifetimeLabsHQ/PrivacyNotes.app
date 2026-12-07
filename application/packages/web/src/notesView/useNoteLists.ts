import { useMemo, useCallback, type RefObject } from 'react';
import type { LocalNote } from '../db';
import { inSpace } from '../spaces';
import { inSection } from '../sectionLock';
import type { PinnedTabsSetting } from '../pinnedTabs';
import { isDemoMode } from '../demo';
import { useOpenTabs } from './useOpenTabs';
import { isOnCalendar } from '../notesViewUtils';
import { buildLinkKeyMap } from '../linkBody';
import { useTrashAutoPurge } from '../useTrashAutoPurge';
import type { UserSettings } from '../userSettings';
import type { ImageStore } from '../imageStore';
import type { AttachmentStore } from '../attachmentStore';
import type { useSettingsState } from './useShellState';
import type { useSpacesState } from './useSpacesState';
import type { useStorageQuota } from './useStorageUsage';

/**
 * The lists every view starts from (live, active, listed, archived, trashed, templates), the open tabs of the
 * space, the bookmark keys, and the trash auto-purge.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useNoteLists(args: {
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  storageQuota: ReturnType<typeof useStorageQuota>;
  allNotes: LocalNote[];
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  trashPurgeReady: boolean;
  isNoteLocked: (n: LocalNote) => boolean;
  gatedIdsKey: string;
  imageStoreRef: RefObject<ImageStore | null>;
  attachmentStoreRef: RefObject<AttachmentStore | null>;
  refresh: () => Promise<LocalNote[]>;
  runSync: () => Promise<void>;
}) {
  const {
    settingsBag, spacesBag, storageQuota, allNotes, mutateSettings, trashPurgeReady, isNoteLocked, gatedIdsKey, imageStoreRef,
    attachmentStoreRef, refresh, runSync,
  } = args;
  const { notes, shutViews, userSettings } = settingsBag;
  const { filterSpace, spaceOfFolder } = spacesBag;
  const { localTruth, refreshStorage } = storageQuota;
  // Live reusable templates (never trashed), kept separate from regular pillars.
  const templateNotes = useMemo(
    () => allNotes.filter((n) => n.trashed === 0 && n.type === 'template'),
    [allNotes],
  );

  // Every live item, archived ones included and whatever the space: what must
  // still FIND an item reads this - note-link resolution and the duplicate
  // guards, so a link into the other space still resolves.
  const liveNotes = useMemo(
    () => notes.filter((n) => n.trashed === 0 && n.type !== 'template'),
    [notes]
  );
  // The open space as a test, for writes that must stay inside it; undefined
  // while Spaces is off or All is open, so they read every item.
  const spaceScope = useMemo(
    () => (filterSpace ? (n: LocalNote) => inSpace(n, filterSpace, spaceOfFolder) : undefined),
    [filterSpace, spaceOfFolder]
  );
  // Tag writes leave the items of a shut section alone, and those items count
  // as "used elsewhere", so the tag's settings stay (beta #138).
  const tagScope = useMemo(
    () => (shutViews.size ? (n: LocalNote) => !inSection(n, shutViews) && (!spaceScope || spaceScope(n)) : spaceScope),
    [shutViews, spaceScope]
  );
  const allLiveNotes = useMemo(
    () => (shutViews.size ? allNotes.filter((n) => n.trashed === 0 && n.type !== 'template') : liveNotes),
    [allNotes, shutViews, liveNotes]
  );
  const activeNotes = useMemo(
    () => (spaceScope ? liveNotes.filter(spaceScope) : liveNotes),
    [liveNotes, spaceScope]
  );
  // Ninja lists, opens and adds to the open space's items, as its tags and
  // folders follow the space; the Trash too, so ">>" can name a trashed list.
  const switcherNotes = useMemo(
    () => {
      const nonTemplates = notes.filter((n) => n.type !== 'template');
      return spaceScope ? nonTemplates.filter(spaceScope) : nonTemplates;
    },
    [notes, spaceScope]
  );
  const updatePinnedTabs = useCallback(
    (updater: (prev: PinnedTabsSetting) => PinnedTabsSetting) => {
      mutateSettings((prev) => {
        const next = updater(prev.pinnedTabs);
        return next === prev.pinnedTabs ? prev : { ...prev, pinnedTabs: next };
      });
    },
    [mutateSettings],
  );
  const syncedPinnedTabs = useMemo(
    () => ({
      setting: userSettings.pinnedTabs,
      onChange: updatePinnedTabs,
      canPruneMissing: trashPurgeReady || localTruth || isDemoMode(),
    }),
    [userSettings.pinnedTabs, updatePinnedTabs, trashPurgeReady, localTruth],
  );
  // Tabs draw from the list, but prune against the store: a shut section
  // hides its items' tabs and keeps them, pinned ones too (beta #139).
  // Pinned tabs sync via userSettings.pinnedTabs; regular open tabs stay per device.
  const openTabs = useOpenTabs(notes, allNotes, syncedPinnedTabs);
  // The strip shows the tabs of the open space only. The stored list keeps
  // every tab, so the other space's tabs come back with it, and a tab
  // follows its item when the item moves space. GitHub #539.
  const spaceTabList = useMemo(
    () => (spaceScope ? openTabs.tabs.filter((n) => n.type === 'template' || spaceScope(n)) : openTabs.tabs),
    [openTabs.tabs, spaceScope]
  );
  const spaceTabIds = useMemo(
    () => (spaceScope ? new Set(spaceTabList.map((n) => n.id)) : openTabs.tabIds),
    [spaceScope, spaceTabList, openTabs.tabIds]
  );
  const spaceTabs = { ...openTabs, tabs: spaceTabList, tabIds: spaceTabIds };
  // What the lists and the counts show: live and not archived. An archived
  // item appears in the Archive view, and in a search of All, and nowhere
  // else. Spec: docs/internal/issues/archive/0388.md (section 3, the three groups)
  const listedNotes = useMemo(
    () => activeNotes.filter((n) => n.archived !== 1),
    [activeNotes]
  );
  // Which lists draw the calendar card besides Journals: Notes and Tasks once
  // one of their items in the open space has a day, All once anything does.
  const datedLists = useMemo(() => {
    const kinds = new Set<string>();
    for (const n of listedNotes) if (isOnCalendar(n, isNoteLocked)) kinds.add(n.type);
    return { notes: kinds.has('note'), tasks: kinds.has('task'), all: kinds.size > 0 };
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listedNotes, gatedIdsKey]);
  const archivedNotes = useMemo(
    () => activeNotes.filter((n) => n.archived === 1),
    [activeNotes]
  );
  // What All and the tag and folder views built on it hold, so their counts
  // match their lists: archived items join when the All switch lets them in.
  const allViewNotes = userSettings.archivedInAll ? activeNotes : listedNotes;
  const trashedNotes = useMemo(
    () => notes.filter((n) => n.trashed === 1),
    [notes]
  );

  /* Every bookmark URL the account holds, built ONCE here and handed to both
     surfaces that can write one - the quick-add bar and the editor's URL
     field. Neither may derive its own: a guard built from a rendered list
     misses the copy the current filter hides. */
  const bookmarkKeys = useMemo(() => buildLinkKeyMap(liveNotes), [liveNotes]);

  // The purge reads the store, so a shut section's trashed items count too:
  // a Trash that holds only those still expires them (section-lock.md, section 8).
  const allTrashedCount = useMemo(() => (shutViews.size ? allNotes.filter((n) => n.trashed === 1).length : trashedNotes.length), [allNotes, shutViews, trashedNotes]);
  // Auto-purge expired trash once per app open. The gate opens only after a
  // sync pass in this session read the notes and the settings from the
  // server (trashPurgeReady); local-only and never-synced vaults purge locally
  // without waiting for a server sync. useTrashAutoPurge.ts has the rest.
  useTrashAutoPurge({ ready: trashPurgeReady || localTruth, demo: isDemoMode() || localTruth, trashedCount: allTrashedCount, dayCount: userSettings.autoDeleteTrashDays, imageStoreRef, attachmentStoreRef, refresh, runSync, refreshStorage });
  return {
    templateNotes, liveNotes, spaceScope, tagScope, allLiveNotes, activeNotes, switcherNotes, openTabs, spaceTabIds, spaceTabs,
    listedNotes, datedLists, archivedNotes, allViewNotes, trashedNotes, bookmarkKeys,
  };
}
