import { generalItem } from '../tasks/standaloneProjection';
import { isStandaloneType } from '../tasks/standaloneType';
import { useMemo, useCallback, type RefObject } from 'react';
import type { LocalNote } from '../db';
import { inSpace } from '../spaces';
import { inSection } from '../sectionLock';
import type { PinnedTabsSetting } from '../pinnedTabs';
import { isDemoMode } from '../demo';
import { isViewTabId, viewTabVisible } from './tabTargets';
import { useOpenTabs } from './useOpenTabs';
import { deriveDisplayTitle, hasStructuredBody, isOnCalendar } from '../notesViewUtils';
import { boardKind } from '../tasks/kanbanSync';
import type { BoardType } from '../calloutKeywords';
import { buildLinkKeyMap } from '../linkBody';
import { useTrashAutoPurge } from '../useTrashAutoPurge';
import type { UserSettings } from '../userSettings';
import type { ImageStore } from '../imageStore';
import type { AttachmentStore } from '../attachmentStore';
import type { useSettingsState } from './useShellState';
import type { useSpacesState } from './useSpacesState';
import type { useStorageQuota } from './useStorageUsage';

const NO_NOTES: LocalNote[] = [];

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
  const { filterSpace, spaceOfFolder, effectiveHiddenViews } = spacesBag;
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
    () => notes.filter(n => !n.trashed && n.type !== 'template' && generalItem(n) &&
      (n.type !== 'taskItem' || n.trackers?.taskState !== 'completed')),
    [notes]
  );
  // The open space as a test, for writes that must stay inside it; undefined
  // while Spaces is off or All is open, so they read every item.
  const spaceScope = useMemo(
    () => (filterSpace ? (n: LocalNote) => inSpace(n, filterSpace, spaceOfFolder) : undefined),
    [filterSpace, spaceOfFolder]
  );
  // Tag writes leave the items of a shut section alone, and those items count
  // as "used elsewhere", so the tag's settings stay.
  const tagScope = useMemo(
    () => (shutViews.size ? (n: LocalNote) => !inSection(n, shutViews) && (!spaceScope || spaceScope(n)) : spaceScope),
    [shutViews, spaceScope]
  );
  const allLiveNotes = useMemo(
    () => (shutViews.size ? allNotes.filter((n) => n.trashed === 0 && n.type !== 'template') : liveNotes),
    [allNotes, shutViews, liveNotes]
  );
  const taskOwners = useMemo(() => shutViews.has('tasks') ? NO_NOTES : notes.filter(n =>
    !n.deleted && !n.trashed && !n.archived && n.type !== 'template' && (!spaceScope || spaceScope(n))),
  [notes, spaceScope, shutViews]);
  const activeNotes = useMemo(
    () => (spaceScope ? liveNotes.filter(spaceScope) : liveNotes),
    [liveNotes, spaceScope]
  );
  // Ninja lists, opens and adds to the open space's items, as its tags and
  // folders follow the space; the Trash too, so ">>" can name a trashed list.
  const switcherNotes = useMemo(
    () => {
      const nonTemplates = notes.filter(n => n.type !== 'template' && (!isStandaloneType(n.type) ||
        (!n.trashed && !n.archived && generalItem(n))));
      return spaceScope ? nonTemplates.filter(spaceScope) : nonTemplates;
    },
    [notes, spaceScope]
  );
  // What Ninja can still name from the other spaces; none in All or with Spaces off.
  const otherSpaceNotes = useMemo(
    () => (spaceScope ? liveNotes.filter((n) => !spaceScope(n)) : NO_NOTES),
    [liveNotes, spaceScope]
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
  // hides its items' tabs and keeps them, pinned ones too.
  // Pinned tabs sync via userSettings.pinnedTabs; regular open tabs stay per device.
  const tabItems = useMemo(() => notes.filter(n => n.type !== 'taskGroup' && generalItem(n)), [notes]);
  const openTabs = useOpenTabs(tabItems, allNotes, syncedPinnedTabs);
  // The strip shows the tabs of the open space only. The stored list keeps
  // every tab, so the other space's tabs come back with it, and a tab
  // follows its item when the item moves space.
  const spaceTabList = useMemo(
    () => (spaceScope ? openTabs.tabs.filter((n) => n.type === 'template' || spaceScope(n)) : openTabs.tabs),
    [openTabs.tabs, spaceScope]
  );
  const taskGroupsById = useMemo(() => new Map(notes
    .filter(n => n.type === 'taskGroup' && !n.deleted && !n.trashed)
    .map(n => [n.id, n])), [notes]);
  const spaceOrderedIds = useMemo(() => {
    const items = new Set(spaceTabList.map(n => n.id));
    const scope = { shutViews, hiddenViews: effectiveHiddenViews, groupsById: taskGroupsById, spaceScope };
    return openTabs.orderedIds.filter(id => isViewTabId(id) ? viewTabVisible(id, scope) : items.has(id));
  }, [spaceTabList, openTabs.orderedIds, shutViews, effectiveHiddenViews, taskGroupsById, spaceScope]);
  const spaceTabIds = useMemo(() => new Set(spaceOrderedIds), [spaceOrderedIds]);
  // What the lists and the counts show: live and not archived. An archived
  // item appears in the Archive view, and in a search of All, and nowhere
  // else.
  const listedNotes = useMemo(
    () => activeNotes.filter((n) => n.archived !== 1),
    [activeNotes]
  );
  const taskBoards = useMemo(() => {
    const gated = gatedIdsKey ? new Set(gatedIdsKey.split(' ')) : null;
    const out: Array<{ note: LocalNote; kind: BoardType }> = [];
    for (const n of listedNotes) {
      if (n.type === 'template' || hasStructuredBody(n.type) || gated?.has(n.id)) continue;
      const kind = boardKind(n.body);
      if (kind) out.push({ note: n, kind });
    }
    out.sort((a, b) => deriveDisplayTitle(a.note).localeCompare(deriveDisplayTitle(b.note)));
    return out;
  }, [listedNotes, gatedIdsKey]);
  const spaceTabs = { ...openTabs, tabs: spaceTabList, orderedIds: spaceOrderedIds, tabIds: spaceTabIds, taskGroupsById, taskBoards };
  // Which lists draw the calendar card besides Journals: Notes and Tasks once
  // one of their items in the open space has a day, All once anything does.
  const datedLists = useMemo(() => {
    const kinds = new Set<string>();
    for (const n of listedNotes) if (isOnCalendar(n, isNoteLocked)) kinds.add(n.type);
    return { notes: kinds.has('note'), tasks: kinds.has('task') || kinds.has('taskItem'), all: kinds.size > 0 };
    // gatedIdsKey: the lock predicate is a fresh function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listedNotes, gatedIdsKey]);
  const archivedNotes = useMemo(
    () => notes.filter(n => !n.trashed && n.archived === 1 && n.type !== 'template' && generalItem(n) && (!spaceScope || spaceScope(n))),
    [notes, spaceScope]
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
  const spaceBookmarkKeys = useMemo(
    () => activeNotes === liveNotes ? undefined : buildLinkKeyMap(activeNotes),
    [activeNotes, liveNotes],
  );

  // The purge reads the store, so a shut section's trashed items count too:
  // a Trash that holds only those still expires them (section-lock.md, section 8).
  const allTrashedCount = useMemo(() => (shutViews.size ? allNotes.filter((n) => n.trashed === 1).length : trashedNotes.length), [allNotes, shutViews, trashedNotes]);
  // Auto-purge expired trash once per app open. The gate opens only after a
  // sync pass in this session read the notes and the settings from the
  // server (trashPurgeReady); local-only and never-synced vaults purge locally
  // without waiting for a server sync. useTrashAutoPurge.ts has the rest.
  useTrashAutoPurge({ ready: trashPurgeReady || localTruth, demo: isDemoMode() || localTruth, trashedCount: allTrashedCount, dayCount: userSettings.autoDeleteTrashDays, imageStoreRef, attachmentStoreRef, refresh, runSync, refreshStorage });
  return {
    templateNotes, liveNotes, spaceScope, tagScope, allLiveNotes, activeNotes, switcherNotes, otherSpaceNotes, openTabs, spaceTabIds, spaceTabs,
    listedNotes, taskOwners, datedLists, archivedNotes, allViewNotes, trashedNotes, bookmarkKeys, spaceBookmarkKeys,
  };
}
