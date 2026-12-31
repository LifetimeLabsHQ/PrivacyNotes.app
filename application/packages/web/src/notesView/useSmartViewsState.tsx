import { useCallback, useMemo, useState } from 'react';
import { lazyModal } from '../chunkLoad';
import type { LocalNote } from '../db';
import { folderSearchPaths, type FolderDef } from '../folders';
import { useToday } from '../ListGroupHeader';
import { useLazySearchVersion } from '../search/lazySearch';
import { buildSmartViewsApi, type SmartViewEdit } from '../search/smartViewsContext';
import { fromLockedRead } from '../settingsSeal';
import type { SmartViewContext } from '../smartViewItems';
import type { SavedSmartView, SmartViews } from '../smartViews';
import type { UserSettings } from '../userSettingsShape';
import type { View } from '../views';
import type { useShellState, useSettingsState } from './useShellState';
import type { useNoteLists } from './useNoteLists';
import type { useListScope } from './useListScope';

const SmartViewModal = lazyModal(() => import('../search/SmartViewModal').then(m => m.default));

/**
 * Smart Views for the sidebar, the search strip, Home and the editor: one api
 * over the open space's items, and the editor window while it is open.
 */
export function useSmartViewsState(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  noteLists: ReturnType<typeof useNoteLists>;
  scopeBag: ReturnType<typeof useListScope>;
  gatedIdsKey: string;
  searchIndexVersion: number;
  indexedNotes: readonly LocalNote[];
  indexedGatedIdsKey: string;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  handleSelectView: (next: View, onSelect: () => void) => Promise<void>;
  /** The open space's folders, and whether folders are on (a Pro plan): what the filter builder offers. */
  spaceFolderList: readonly FolderDef[];
  foldersUnlocked: boolean;
}) {
  const { shell, settingsBag, noteLists, scopeBag, gatedIdsKey, searchIndexVersion, indexedNotes, indexedGatedIdsKey, mutateSettings, handleSelectView, spaceFolderList, foldersUnlocked } = args;
  const { view, search, setSearch, setSelectedTag, setSelectedFolder, setVaultFilter, setCanvasFilter } = shell;
  const { userSettings } = settingsBag;
  const { activeNotes, tagScope } = noteLists;
  const { hiddenTypesInAll } = scopeBag;
  const today = useToday();
  const lazySearchVersion = useLazySearchVersion();
  const [editing, setEditing] = useState<SmartViewEdit | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const open = useCallback((sv: SavedSmartView) => {
    void handleSelectView(sv.scopeView ?? 'home', () => {
      setSelectedTag(null);
      setSelectedFolder(null);
      setVaultFilter('all');
      setCanvasFilter('all');
      setSelected(sv.id);
      setSearch(sv.query);
    });
  }, [handleSelectView, setSelectedTag, setSelectedFolder, setVaultFilter, setCanvasFilter, setSearch]);

  // Paths read every folder (a `folder:` filter typed by hand); the builder offers the open space's.
  const allFolders = userSettings.folders;
  const folderPaths = useMemo(() => folderSearchPaths(allFolders), [allFolders]);
  const folders = useMemo(() => (foldersUnlocked ? spaceFolderList : []), [foldersUnlocked, spaceFolderList]);
  // A change of visibility must invalidate badges immediately, even while an edit is pending.
  const isGated = useMemo<SmartViewContext['isGated']>(() => {
    const shut = new Set(gatedIdsKey.split(' '));
    return (n) => shut.has(n.id);
  }, [gatedIdsKey]);
  const scopeRules = useMemo(() => {
    void lazySearchVersion;
    void today;
    return {
      listPrefs: userSettings.listPrefs.global,
      listPrefsStore: userSettings.listPrefs, hiddenTypesInAll, folderPaths,
    };
  }, [userSettings.listPrefs, hiddenTypesInAll, folderPaths, lazySearchVersion, today]);
  const scope = useMemo<SmartViewContext>(() => {
    void searchIndexVersion;
    return { ...scopeRules, notes: activeNotes, isGated };
  }, [scopeRules, activeNotes, isGated, searchIndexVersion]);
  // A pending rebuild can still hold a gated row that left the current list.
  const sidebarGatesKey = useMemo(
    () => [...new Set(`${indexedGatedIdsKey} ${gatedIdsKey}`.trim().split(' '))].sort().join(' '),
    [indexedGatedIdsKey, gatedIdsKey],
  );
  const sidebarScope = useMemo<SmartViewContext>(() => {
    const gated = new Set(sidebarGatesKey.split(' '));
    return { ...scopeRules, notes: indexedNotes, inSpace: tagScope, isGated: (n) => gated.has(n.id) };
  }, [scopeRules, indexedNotes, sidebarGatesKey, tagScope]);
  const smartViewsApi = useMemo(() => {
    const api = buildSmartViewsApi({
      smartViews: userSettings.smartViews,
      scope,
      sidebarScope,
      folders,
      view,
      query: search,
      setQuery: setSearch,
      open,
      edit: (draft) => {
        // Editing a typed match can move it behind a duplicate in name order.
        if (draft.id && draft.id === api.activeId) setSelected(draft.id);
        setEditing(draft);
      },
      locked: fromLockedRead(userSettings),
    }, selected);
    return api;
  }, [userSettings, scope, sidebarScope, folders, view, search, setSearch, open, selected]);

  // Once the list leaves this search, typing it again uses the usual first match.
  if (selected && smartViewsApi.activeId !== selected) setSelected(null);

  const commit = useCallback((updater: (prev: SmartViews) => SmartViews) => {
    mutateSettings((prev) => ({ ...prev, smartViews: updater(prev.smartViews) }));
  }, [mutateSettings]);
  const smartViewEditor = editing ? (
    <SmartViewModal draft={editing} onCommit={commit} onClose={() => setEditing(null)} />
  ) : null;

  return { smartViewsApi, smartViewEditor };
}
