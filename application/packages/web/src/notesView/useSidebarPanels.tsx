import { useTranslation } from 'react-i18next';
import { useReopenLastOpen } from './listPlace';
import type { View } from '../views';
import { resolveStartView } from '../viewRows';
import { SidebarFooterRow, type FooterStorage } from './AppFooter';
import { raiseDockedWindow, SETTINGS_DOCK_PREFIX } from '../ui/dockFront';
import type { SidebarBrowseData } from '../SidebarBrowse';
import { fromLockedRead } from '../settingsSeal';
import { TagsRail } from '../TagsRail';
import { MarkdownRail } from '../markdownFolder/MarkdownRail';
import { buildLogoMenuItems } from '../HelpMenu';
import { isTouchContextMenu, type ContextMenuItem } from '../ContextMenu';
import { useUpdateAvailable } from '../updateAvailable';
import { versionCopyText } from '../bugReportUrl';
import type { UserSettings } from '../userSettings';
import type { Dispatch, MouseEvent, SetStateAction } from 'react';
import type { useSpaceMoves } from './useSpaceMoves';
import type { Authed } from './shellTypes';
import type { FolderDef } from '../folders';
import type { LocalNote } from '../db';
import type { SpaceId } from '../spaces';
import type { useFolderActions } from './useFolderActions';
import type { OpenedMarkdownDir } from '../markdownFolder/types';
import type { TagIndex } from '../markdownFolder/useTagIndex';
import type { useCalendarData } from './useCalendarData';
import type { SectionLockControls } from '../sectionLock';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSettingsDoors } from './useSettingsDoors';
import type { useNoteLists } from './useNoteLists';
import type { useTagRail } from './useTagRail';

/**
 * What the sidebar shows: the logo target, the Help menu actions, the footer row, the browse data and the tags rail.
 */
export function useSidebarPanels(args: {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  settingsDoors: ReturnType<typeof useSettingsDoors>;
  noteLists: ReturnType<typeof useNoteLists>;
  tagRail: ReturnType<typeof useTagRail>;
  openHotkeys: () => void;
  openSettingsDoor: (category: string, row?: { id: string; tab?: string; flash?: boolean; }) => void;
  mobileTabIndex: -1 | undefined;
  localReadDone: boolean;
  footerStorage: FooterStorage | undefined;
  footerOwnStorage: { account: string; onOpen: () => void; };
  lockReady: boolean;
  handleLockClick: () => void;
  homeTargets: (kind: 'note' | 'tag' | 'folder') => Set<string>;
  toggleOnHome: (kind: 'note' | 'tag' | 'folder', target: string) => void;
  spacesRail: ReturnType<typeof useSpaceMoves>['spacesRail'];
  handleSelectTag: (tag: string | null) => Promise<void>;
  auth: Authed;
  spaceFolderList: FolderDef[];
  railFolderCounts: Map<string, number>;
  selected: LocalNote | null;
  handleSelectFolder: (id: string | null) => Promise<void>;
  handleCreateFolder: (name: string, parentId: string | null, space?: SpaceId) => string | null;
  handleRenameFolder: (id: string, name: string) => void;
  handleReorderFolders: (id: string, parentId: string | null, orderedIds: string[]) => void;
  foldersUnlocked: boolean;
  openFoldersUpsell: () => void;
  setFolderPicker: ReturnType<typeof useFolderActions>['setFolderPicker'];
  setFolderDeleteConfirm: Dispatch<SetStateAction<{ id: string; name: string; } | null>>;
  handleDropOnFolder: (ids: string[], folderId: string | null) => void;
  dropOnTag: (ids: string[], tag: string) => void;
  creatingTag: boolean;
  setCreatingTag: Dispatch<SetStateAction<boolean>>;
  newTagDraft: string;
  setNewTagDraft: Dispatch<SetStateAction<string>>;
  handleCreateTag: (rawTag: string) => Promise<void>;
  renamingTag: string | null;
  setRenamingTag: Dispatch<SetStateAction<string | null>>;
  renameBuffer: string;
  setRenameBuffer: Dispatch<SetStateAction<string>>;
  commitRenameTag: (oldTag: string, rawNew: string) => Promise<void>;
  openTagMenu: { tag: string; x: number; y: number; } | null;
  setOpenTagMenu: Dispatch<SetStateAction<{ tag: string; x: number; y: number; } | null>>;
  openTagActionMenu: (tag: string, buttonEl: HTMLElement) => void;
  toggleFavoriteTag: (tag: string) => void;
  handleDeleteTag: (tag: string) => void;
  handleDeleteTagAndNotes: (tag: string) => void;
  mutateSettings: (updater: (prev: UserSettings) => UserSettings) => void;
  runSync: () => Promise<void>;
  setQuickSwitcherQuery: Dispatch<SetStateAction<string | null>>;
  setSideNewSlot: Dispatch<SetStateAction<HTMLDivElement | null>>;
  markdownDir: OpenedMarkdownDir | null;
  markdownTags: TagIndex;
  markdownDirFilter: string | null;
  setMarkdownDirFilter: Dispatch<SetStateAction<string | null>>;
  markdownTagFilter: string | null;
  setMarkdownTagFilter: Dispatch<SetStateAction<string | null>>;
  setNotesListCollapsed: Dispatch<SetStateAction<boolean>>;
  handleSelectView: (next: View) => Promise<void>;
  viewsCollapsed: boolean;
  setViewsCollapsed: Dispatch<SetStateAction<boolean>>;
  railCounts: ReturnType<typeof useCalendarData>['railCounts'];
  effectiveBrowseMode: "folders" | "tags";
  handleBrowseChange: (mode: 'tags' | 'folders') => void;
  handleToggleHiddenView: (field: 'hiddenViews' | 'hiddenInAll', key: View) => void;
  sectionLockControls: SectionLockControls;
  openContextMenu: (e: MouseEvent, items: ContextMenuItem[]) => void;
}) {
  const {
    shell, settingsBag, settingsDoors, noteLists, tagRail, openHotkeys, openSettingsDoor, mobileTabIndex, localReadDone,
    footerStorage, footerOwnStorage, lockReady, handleLockClick, homeTargets, toggleOnHome, spacesRail, handleSelectTag, auth,
    spaceFolderList, railFolderCounts, selected, handleSelectFolder, handleCreateFolder, handleRenameFolder,
    handleReorderFolders, foldersUnlocked, openFoldersUpsell, setFolderPicker, setFolderDeleteConfirm, handleDropOnFolder,
    dropOnTag, creatingTag, setCreatingTag, newTagDraft, setNewTagDraft, handleCreateTag, renamingTag, setRenamingTag,
    renameBuffer, setRenameBuffer, commitRenameTag, openTagMenu, setOpenTagMenu, openTagActionMenu, toggleFavoriteTag,
    handleDeleteTag, handleDeleteTagAndNotes, mutateSettings, runSync, setQuickSwitcherQuery, setSideNewSlot, markdownDir,
    markdownTags, markdownDirFilter, setMarkdownDirFilter, markdownTagFilter, setMarkdownTagFilter, setNotesListCollapsed,
    handleSelectView, viewsCollapsed, setViewsCollapsed, railCounts, effectiveBrowseMode, handleBrowseChange,
    handleToggleHiddenView, sectionLockControls, openContextMenu,
  } = args;
  const {
    setDrawerOpen, setImportExportModal, setShowFeedback, setShowRate, setShowSettings, setShowAppearance, openSyncVerify,
    selectedTag, selectedFolder, setShowUpgrade, view, setShowAbout, flashToast,
  } = shell;
  const { userSettings, tagSortField, setTagSortField, tagSortDir, setTagSortDir } = settingsBag;
  const { setFolderSortField, folderSortField, folderSortDir, setFolderSortDir } = settingsDoors;
  const { liveNotes, trashedNotes } = noteLists;
  const { railTagCounts, favoriteTagsList, nonFavoriteTagsList, railNotes, unfiledCount } = tagRail;
  const { t } = useTranslation('shell');
  const updateVersion = useUpdateAvailable();
  // Tags rail - extracted to TagsRail.tsx. The variable is still used in
  // the JSX below (desktop sidebar + mobile drawer).
  // Clicking the sidebar logo opens the configured "Show when app opens" view,
  // or falls back to Home (dashboard) when "Reopen where I left off" is on.
  const [reopenLastOpen] = useReopenLastOpen();
  const logoTargetView: View = reopenLastOpen
    ? resolveStartView('dashboard', userSettings.hiddenViews)
    : resolveStartView(userSettings.startView, userSettings.hiddenViews);

  // One set of Help menu actions shared by SidebarFooterRow, FullFooter, and MiniFooter.
  const helpMenuActions = {
    onHotkeys: () => { setDrawerOpen(false); openHotkeys(); },
    onNinja: () => openSettingsDoor('hotkeys', { id: 'hotkeys.ninja', tab: 'ninja', flash: false }),
    onQuickTasks: () => openSettingsDoor('tasks', { id: 'tasks.ninja', tab: 'ninja', flash: false }),
    onQuickEvents: () => openSettingsDoor('date', { id: 'date.ninja', tab: 'ninja', flash: false }),
    onExtension: () => openSettingsDoor('downloads', { id: 'browser.install', tab: 'extension', flash: false }),
    onPlugins: () => openSettingsDoor('downloads', { id: 'plugins.smartConnections', tab: 'plugins', flash: false }),
    onDownloads: () => openSettingsDoor('downloads', { id: 'downloads.apps', tab: 'apps', flash: false }),
    onCommandLine: () => openSettingsDoor('commandLine'),
    onImport: () => { setDrawerOpen(false); setImportExportModal({ open: true, tab: 'import' }); },
    onFeedback: () => setShowFeedback(true),
    onRate: () => setShowRate(true),
  };

  // The sidebar's footer row, drawn by the desktop footer under the open
  // sidebar and by the phone drawer at its foot (44px targets there).
  const sidebarFooterRow = (touch: boolean) => (
    <SidebarFooterRow
      touch={touch}
      tabIndex={touch ? mobileTabIndex : undefined}
      // Already open as a docked panel behind Graph, Settings comes to the front.
      onOpenSettings={() => { setDrawerOpen(false); setShowSettings(true); raiseDockedWindow(SETTINGS_DOCK_PREFIX); }}
      // The drawer's copy: the bar under it starts with Menu and Ninja, so
      // Design sits here, one tap from the menu. The drawer closes first,
      // or the sheet would open under it.
      {...(touch ? { onOpenDesign: () => { setDrawerOpen(false); setShowAppearance(true); } } : {})}
      ready={localReadDone}
      onOpenSync={openSyncVerify}
      storage={footerStorage}
      ownStorage={footerOwnStorage}
      lockReady={lockReady}
      onLock={handleLockClick}
      help={helpMenuActions}
    />
  );

  const sidebarBrowse: SidebarBrowseData = {
    home: fromLockedRead(userSettings) ? undefined : { has: (kind, target) => homeTargets(kind).has(target), toggle: toggleOnHome },
    spaces: spacesRail,
    selectedTag,
    handleSelectTag,
    tagCounts: railTagCounts,
    favoriteTagsList,
    nonFavoriteTagsList,
    isPro: auth.isPro ?? false,
    folders: spaceFolderList,
    folderCounts: railFolderCounts,
    folderCountsScoped: railNotes !== null,
    unfiledCount,
    selectedFolder,
    openNoteFolder: selected ? selected.folderId : undefined,
    onSelectFolder: (id) => void handleSelectFolder(id),
    onCreateFolder: (name, parentId) => void handleCreateFolder(name, parentId),
    onRenameFolder: handleRenameFolder,
    onReorderFolders: (id, parentId, orderedIds) => {
      handleReorderFolders(id, parentId, orderedIds);
      // The drop only survives if this device stops overruling it.
      setFolderSortField('custom');
    },
    onRequestMoveFolder: (id) => {
      if (!foldersUnlocked) { openFoldersUpsell(); return; }
      setFolderPicker({ mode: 'folder', folderId: id });
    },
    onRequestDeleteFolder: (id) => {
      const f = userSettings.folders.find((x) => x.id === id);
      if (f) setFolderDeleteConfirm({ id, name: f.name });
    },
    foldersLocked: !foldersUnlocked,
    onFoldersLockedAction: openFoldersUpsell,
    onDropOnFolder: handleDropOnFolder,
    onDropOnTag: dropOnTag,
    folderSortField,
    setFolderSortField,
    folderSortDir,
    setFolderSortDir,
    tagSortField,
    setTagSortField,
    tagSortDir,
    setTagSortDir,
    creatingTag,
    setCreatingTag,
    newTagDraft,
    setNewTagDraft,
    handleCreateTag,
    renamingTag,
    setRenamingTag,
    renameBuffer,
    setRenameBuffer,
    commitRenameTag,
    openTagMenu,
    setOpenTagMenu,
    openTagActionMenu,
    toggleFavoriteTag,
    handleDeleteTag,
    handleDeleteTagAndNotes,
    userSettings,
    liveItems: liveNotes,
    mutateSettings,
    onLooksLocked: () => setShowUpgrade({ trigger: 'looks' }),
    onLooksSaved: () => void runSync(),
  };

  const onLogoContextMenu = (e: MouseEvent) => {
    if (isTouchContextMenu(e)) {
      e.preventDefault();
      return;
    }
    openContextMenu(e, buildLogoMenuItems(t, {
      onAbout: () => openSettingsDoor('about'),
      onCopyVersion: () => {
        const text = versionCopyText();
        void navigator.clipboard.writeText(text).then(() => {
          flashToast(t('logoMenu.versionCopied', { version: text }));
        }).catch(() => { /* denied write: no toast is the honest signal */ });
      },
      onDownloads: helpMenuActions.onDownloads,
      onFeedback: () => { setDrawerOpen(false); setShowFeedback(true); },
      onRate: () => { setDrawerOpen(false); setShowRate(true); },
    }, updateVersion));
  };

  const tagsRail = (
    <TagsRail
      logoTargetView={logoTargetView}
      onLogoContextMenu={onLogoContextMenu}
      onJump={() => setQuickSwitcherQuery('')}
      newSlotRef={setSideNewSlot}
      footer={sidebarFooterRow(true)}
      spaces={spacesRail}
      markdownRail={view === 'markdown' && markdownDir ? (
        <MarkdownRail
          entries={markdownDir.entries}
          tags={markdownTags.counts}
          selectedDir={markdownDirFilter}
          onSelectDir={(dir) => { setMarkdownDirFilter(dir); setNotesListCollapsed(false); }}
          selectedTag={markdownTagFilter}
          onSelectTag={(tag) => { setMarkdownTagFilter(tag); setNotesListCollapsed(false); }}
        />
      ) : undefined}
      view={view}
      handleSelectView={handleSelectView}
      setDrawerOpen={setDrawerOpen}
      setShowAbout={setShowAbout}
      viewsCollapsed={viewsCollapsed}
      setViewsCollapsed={setViewsCollapsed}
      viewCounts={railCounts}
      trashedCount={trashedNotes.length}
      browseMode={effectiveBrowseMode}
      onBrowseChange={handleBrowseChange}
      browse={sidebarBrowse}
      userSettings={userSettings}
      onToggleHidden={handleToggleHiddenView}
      sectionLock={sectionLockControls}
      mobileTabIndex={mobileTabIndex}
    />
  );
  return { logoTargetView, onLogoContextMenu, helpMenuActions, sidebarFooterRow, sidebarBrowse, tagsRail };
}
