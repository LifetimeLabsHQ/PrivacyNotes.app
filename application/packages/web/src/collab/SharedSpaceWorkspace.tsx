/**
 * Lazy-loaded Shared Space workspace driving PrivacyNotes' real sidebar,
 * pillar lists, Calendar, item editors, TagPicker, FolderPicker, and Shared
 * Trash against an isolated Space Y.Doc.
 */

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { CollabRole } from '@notes/shared/collab';
import { lazyPart } from '../chunkLoad';
import { ConfirmModal } from '../ConfirmModal';
import type { LocalNote } from '../db';
import { runAfterDraftLeave } from '../editorMergeGuard';
import { FolderPicker } from '../FolderPicker';
import { ArrowLeft, NEW_GLYPHS, UsersThree, WifiHigh } from '../icons';
import { buildLinkKeyMap } from '../linkBody';
import type { NewMenuOption } from '../NewButton';
import { useCalendarPillar } from '../notesView/useCalendarPillar';
import type { GeneratorTab } from '../passwordGen';
import { countSelectedTags, TagPicker } from '../TagPicker';
import { BackRow, Banner, Button, Callout, EmptyState, FeedbackButton, Snackbar } from '../ui';
import { viewRows } from '../viewRows';
import type { View } from '../views';
import { SharedBrowsePanel } from './SharedBrowsePanel';
import {
  buildSharedCalendarIndex,
  defaultSharedNoteTypeForView,
  filterSharedNotes,
  listSharedFolderDefs,
  listSharedLocalNotes,
  listSharedTrashedNotes,
  sharedAllowedViewsForHidden,
  sharedFolderCounts,
  sharedTagCounts,
  sharedViewCounts,
} from './sharedSpaceAdapter';
import { SharedSpaceEditorPane } from './SharedSpaceEditorPane';
import { SharedSpaceListPane, type SharedSpaceDockInput, type SharedSpaceSwitchInput } from './SharedSpaceListPane';
import {
  DeviceApprovalGate,
  SharedSpaceInviteModal,
  SharedSpacePeopleModal,
  type SharedSpaceModalTab,
} from './SharedSpaceModals';
import {
  exportSharedSpaceSnapshot,
  peerColorForDevice,
  readSharedDefaultView,
  readSharedHiddenSections,
  readSharedSpaceIcon,
  readSharedSpaceName,
  toggleSharedHiddenSection,
  updateSharedItemMeta,
  writeSharedDefaultView,
  writeSharedSpaceIcon,
  writeSharedSpaceName,
} from './sharedSpaceModel';
import { buildSharedCanvasNewOptions, buildSharedNewOptions, SharedSpaceProviders } from './SharedSpaceProviders';
import { useSharedSpacesContext } from './SharedSpacesContext';
import type { SharedSpaceSummary } from './sharedSpacesIndex';
import { useSharedExports } from './useSharedExports';
import { useSharedItemActions } from './useSharedItemActions';
import { useSharedSpaceMembers } from './useSharedSpaceMembers';
import { useSharedSpaceRuntime, type WorkspaceRuntime } from './useSharedSpaceRuntime';

const CalendarPaneLazy = lazyPart(() => import('../CalendarPane').then((m) => m.default));

function SharedSpaceWorkspaceBody({
  space,
  spaces,
  newButtonDock,
  isPro,
  onOpenDrawer,
  onOpenGenerator,
  runtime,
  skipPersistRef,
  onReloadRuntime,
  onExit,
  onSummaryChange,
  onDeleted,
}: {
  space: SharedSpaceSummary;
  spaces?: SharedSpaceSwitchInput;
  newButtonDock?: SharedSpaceDockInput;
  isPro?: boolean | null;
  onOpenDrawer: () => void;
  onOpenGenerator: (mode?: GeneratorTab) => void;
  runtime: WorkspaceRuntime;
  skipPersistRef: React.MutableRefObject<boolean>;
  onReloadRuntime: () => void;
  onExit: () => void;
  onSummaryChange: (patch: Partial<Pick<SharedSpaceSummary, 'name' | 'memberCount' | 'icon'>>) => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation(['collab', 'common', 'editor', 'notes', 'settings', 'security', 'shell']);
  const { t: tShell } = useTranslation('shell');
  const { setActiveNav } = useSharedSpacesContext();
  const { session, liveMode, selfPubkey, sasWords } = runtime;
  const status = useSyncExternalStore((cb) => session.subscribe(cb), () => session.getStatus());

  const [docTick, setDocTick] = useState(0);
  const [sharedView, setSharedView] = useState<View>(() =>
    readSharedDefaultView(session.doc, sharedAllowedViewsForHidden(readSharedHiddenSections(session.doc))),
  );
  const userPickedViewRef = useRef(false);
  const [search, setSearch] = useState('');
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [calendarInspecting, setCalendarInspecting] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [roomModalTab, setRoomModalTab] = useState<SharedSpaceModalTab | null>(null);
  const [tagPickerIds, setTagPickerIds] = useState<string[] | null>(null);
  const [folderPickerIds, setFolderPickerIds] = useState<string[] | null>(null);
  const [deleteForeverConfirm, setDeleteForeverConfirm] = useState<{ ids: string[]; emptyTrash?: boolean } | null>(null);
  const [toast, setToast] = useState<{ text: string; tone?: 'info' | 'danger' } | null>(null);
  const [activePeers, setActivePeers] = useState<Array<{ clientId: number; deviceId?: string; name: string; color: string }>>([]);
  const filePickerRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const revokedRef = useRef(status.revoked);
  revokedRef.current = status.revoked;

  const flashToast = useCallback((text: string, tone: 'info' | 'danger' = 'info') => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ text, tone });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);
  useEffect(() => () => { if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current); }, []);
  useEffect(() => { if (status.revoked) setInviteOpen(false); }, [status.revoked]);

  const selfMember = status.members.find((m) => m.deviceId === session.device.deviceId);
  const selfRole: CollabRole = selfMember?.role ?? space.role;
  const selfUser = useMemo(
    () => ({
      deviceId: session.device.deviceId,
      name: selfMember?.label || t('workspace.you'),
      color: peerColorForDevice(session.device.deviceId),
    }),
    [selfMember?.label, session.device.deviceId, t],
  );

  useEffect(() => { session.awareness.setLocalStateField('user', selfUser); }, [session, selfUser]);
  useEffect(() => {
    const bump = () => setDocTick((n) => n + 1);
    session.doc.on('update', bump);
    return () => { session.doc.off('update', bump); };
  }, [session]);
  useEffect(() => {
    const syncPeers = () => {
      const seen: Array<{ clientId: number; deviceId?: string; name: string; color: string }> = [];
      session.awareness.getStates().forEach((st, clientId) => {
        const u = (st as { user?: { deviceId?: string; name?: string; color?: string } }).user;
        if (u?.name) seen.push({ clientId, deviceId: u.deviceId, name: u.name, color: u.color || '#2563eb' });
      });
      setActivePeers(seen);
    };
    syncPeers();
    session.awareness.on('change', syncPeers);
    return () => { session.awareness.off('change', syncPeers); };
  }, [session]);

  const memberDeviceIds = useMemo(() => new Set(status.members.map((m) => m.deviceId)), [status.members]);
  const onlinePeers = useMemo(
    () => (
      status.revoked
        ? []
        : activePeers
            .filter((p) => p.deviceId !== session.device.deviceId && (!p.deviceId || memberDeviceIds.has(p.deviceId)))
            .map(({ clientId, name, color }) => ({ clientId, name, color }))
    ),
    [status.revoked, activePeers, memberDeviceIds, session.device.deviceId],
  );
  const canInvite = !status.revoked && (selfRole === 'owner' || selfRole === 'backup');
  const syncState = status.revoked ? 'revoked' : status.offline ? 'offline' : status.connected ? 'live' : 'reconnecting';
  const openPeople = useCallback(() => setRoomModalTab('members'), []);
  const openSettings = useCallback(() => setRoomModalTab('settings'), []);
  const openInvite = useCallback(() => setInviteOpen(true), []);

  useEffect(() => {
    if (space.icon && selfRole === 'owner' && !readSharedSpaceIcon(session.doc)) {
      writeSharedSpaceIcon(session.doc, space.icon);
    }
  }, [space.icon, selfRole, session]);

  const syncedIcon = useMemo(() => { void docTick; return readSharedSpaceIcon(session.doc); }, [session, docTick]);
  useEffect(() => {
    const syncedName = readSharedSpaceName(session.doc);
    const patch: Partial<Pick<SharedSpaceSummary, 'name' | 'memberCount' | 'icon'>> = {};
    if (syncedName && syncedName !== space.name) patch.name = syncedName;
    if (syncedIcon !== null && syncedIcon !== space.icon) patch.icon = syncedIcon;
    if (status.members.length > 0 && status.members.length !== space.memberCount) patch.memberCount = status.members.length;
    if (Object.keys(patch).length > 0) onSummaryChange(patch);
  }, [docTick, syncedIcon, status.members.length, space.name, space.icon, space.memberCount, session, onSummaryChange]);

  const membersApi = useSharedSpaceMembers({
    space,
    runtime,
    members: status.members,
    selfRole,
    pollActive: inviteOpen || roomModalTab !== null,
    skipPersistRef,
    onReloadRuntime,
    onDeleted,
    onCloseModals: () => setRoomModalTab(null),
  });

  const folders = useMemo(() => { void docTick; return listSharedFolderDefs(session.doc); }, [session, docTick]);
  const folderNameMap = useMemo(() => new Map(folders.map((f) => [f.id, f.name])), [folders]);
  const allNotes = useMemo(() => { void docTick; return listSharedLocalNotes(session.doc, status.revoked); }, [session, docTick, status.revoked]);
  const trashedNotes = useMemo(() => { void docTick; return listSharedTrashedNotes(session.doc, status.revoked); }, [session, docTick, status.revoked]);
  const hiddenSections = useMemo(() => { void docTick; return readSharedHiddenSections(session.doc); }, [session, docTick]);
  const allowedViews = useMemo(() => sharedAllowedViewsForHidden(hiddenSections), [hiddenSections]);
  const defaultView = useMemo(() => { void docTick; return readSharedDefaultView(session.doc, allowedViews); }, [session, docTick, allowedViews]);
  const fallbackView: View = allowedViews.has(defaultView) ? defaultView : (allowedViews.has('home') ? 'home' : ([...allowedViews][0] ?? 'home'));

  useEffect(() => {
    const validView = sharedView === 'trash' || sharedView === 'starred' || allowedViews.has(sharedView);
    if (!validView || (!userPickedViewRef.current && sharedView !== defaultView)) setSharedView(fallbackView);
  }, [allowedViews, sharedView, defaultView, fallbackView]);

  const exportsApi = useSharedExports(folders, useCallback((msg: string) => flashToast(msg, 'danger'), [flashToast]));
  const notesById = useMemo(() => {
    const map = new Map<string, LocalNote>();
    for (const n of allNotes) map.set(n.id, n);
    for (const n of trashedNotes) map.set(n.id, n);
    return map;
  }, [allNotes, trashedNotes]);
  const viewCounts = useMemo(() => sharedViewCounts(allNotes), [allNotes]);
  const tagCounts = useMemo(() => sharedTagCounts(allNotes), [allNotes]);
  const folderCounts = useMemo(() => sharedFolderCounts(allNotes), [allNotes]);
  const bookmarkKeys = useMemo(() => buildLinkKeyMap(allNotes.filter((n) => n.type === 'link')), [allNotes]);
  const calendarDays = useMemo(() => buildSharedCalendarIndex(allNotes), [allNotes]);

  const sourceList = sharedView === 'trash' ? trashedNotes : allNotes;
  const filteredNotes = useMemo(
    () => filterSharedNotes(sourceList, { view: sharedView, folderId: sharedView === 'trash' ? null : folderFilter, tag: sharedView === 'trash' ? null : tagFilter, search }),
    [sourceList, sharedView, folderFilter, tagFilter, search],
  );
  const activeNote = useMemo(() => {
    const bySel = filteredNotes.find((n) => n.id === selectedId);
    if (bySel) return bySel;
    if (sharedView === 'calendar' && !calendarInspecting) return null;
    return filteredNotes[0] ?? null;
  }, [filteredNotes, selectedId, sharedView, calendarInspecting]);

  const selectSharedView = useCallback((next: View) => {
    runAfterDraftLeave(() => {
      userPickedViewRef.current = true;
      const valid = next === 'trash' || next === 'starred' || allowedViews.has(next);
      setSharedView(valid ? next : fallbackView);
      setFolderFilter(null);
      setTagFilter(null);
      setCalendarInspecting(false);
      setMobileOpen(false);
    });
  }, [allowedViews, fallbackView]);

  const calendarPillar = useCalendarPillar({
    view: sharedView,
    selectedId: calendarInspecting ? selectedId : null,
    setSelectedId: (id) => { setSelectedId(id); setCalendarInspecting(id !== null); },
    selectView: selectSharedView,
  });

  const guardedSelectNote = useCallback((id: string) => {
    runAfterDraftLeave(() => {
      setSelectedId(id);
      if (sharedView === 'calendar') setCalendarInspecting(true);
      setMobileOpen(true);
    });
  }, [sharedView]);
  const closeItem = () => runAfterDraftLeave(() => { setMobileOpen(false); setCalendarInspecting(false); });
  const guardedExit = useCallback(() => { runAfterDraftLeave(() => { onExit(); }); }, [onExit]);

  const defaultNewType = defaultSharedNoteTypeForView(sharedView === 'trash' || sharedView === 'starred' ? 'home' : sharedView, allowedViews);
  const actions = useSharedItemActions({
    session,
    spaceName: space.name,
    liveMode,
    revokedRef,
    sharedView,
    allowedViews,
    defaultNewType,
    folderFilter,
    selectedId,
    activeNote,
    allNotes,
    notesById,
    t,
    setSharedView,
    setSelectedId,
    setFolderFilter,
    setTagFilter,
    setMobileOpen,
    setCalendarInspecting,
    flashToast,
    onUploadBlob: membersApi.handleUploadBlob,
    onDeleteBlob: membersApi.handleDeleteBlob,
  });

  const {
    handleCreateFolder,
    handleRenameFolder,
    handleDeleteFolder,
    handleRenameTag,
    handleDeleteTag,
  } = actions;

  useEffect(() => {
    if (runtime.needsDeviceApproval) { setActiveNav(null); return; }
    setActiveNav({
      view: sharedView,
      onSelectView: selectSharedView,
      viewCounts,
      trashedCount: trashedNotes.length,
      allowedViews,
      hasSelectedFolder: folderFilter !== null,
      hasSelectedTag: tagFilter !== null,
      spaceName: space.name,
      spaceIcon: syncedIcon ?? space.icon,
      memberCount: status.members.length,
      onlinePeers,
      syncState,
      keyVersion: status.keyVersion,
      canInvite,
      mobileEditorOpen: mobileOpen && Boolean(activeNote),
      onOpenPeople: openPeople,
      onOpenSettings: openSettings,
      onOpenInvite: openInvite,
      renderBrowse: (mode, onPick) => (
        <SharedBrowsePanel
          mode={mode}
          folders={folders}
          folderCounts={folderCounts.counts}
          unfiledCount={folderCounts.unfiled}
          selectedFolder={folderFilter}
          onSelectFolder={(id) => runAfterDraftLeave(() => {
            if (sharedView === 'trash') setSharedView(fallbackView);
            setFolderFilter(id);
            setTagFilter(null);
            setMobileOpen(false);
          })}
          onCreateFolder={(name, parentId) => { void handleCreateFolder(name, parentId ?? null); }}
          onRenameFolder={handleRenameFolder}
          onDeleteFolder={handleDeleteFolder}
          tagCounts={tagCounts}
          selectedTag={tagFilter}
          onSelectTag={(tg) => runAfterDraftLeave(() => {
            if (sharedView === 'trash') setSharedView(fallbackView);
            setTagFilter(tg);
            setFolderFilter(null);
            setMobileOpen(false);
          })}
          onRenameTag={handleRenameTag}
          onDeleteTag={handleDeleteTag}
          readOnly={status.revoked}
          onPick={onPick}
        />
      ),
    });
  }, [
    runtime.needsDeviceApproval, setActiveNav, sharedView, selectSharedView, allowedViews, fallbackView,
    viewCounts, trashedNotes.length, folders, folderCounts, folderFilter, tagCounts, tagFilter,
    status.revoked, status.members.length, status.keyVersion, space.name, space.icon, syncedIcon,
    onlinePeers, syncState, canInvite, mobileOpen, activeNote, openPeople, openSettings, openInvite,
    handleCreateFolder, handleRenameFolder, handleDeleteFolder, handleRenameTag, handleDeleteTag,
  ]);
  useEffect(() => () => setActiveNav(null), [setActiveNav]);

  const handleOpenNewLogin = useCallback((id: string) => {
    setSelectedId(id);
    setMobileOpen(true);
    if (sharedView !== 'home' && sharedView !== 'vault') setSharedView('vault');
  }, [sharedView]);

  const newOptions: NewMenuOption[] = useMemo(() => buildSharedNewOptions(t, actions.addItem, allowedViews), [t, actions.addItem, allowedViews]);
  const canvasNewOptions: NewMenuOption[] = useMemo(() => buildSharedCanvasNewOptions(t, actions.addItem, allowedViews), [t, actions.addItem, allowedViews]);

  const handleExportSpace = () => {
    const json = exportSharedSpaceSnapshot(session.doc, space.name);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${space.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-shared-export.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (runtime.needsDeviceApproval) {
    return (
      <DeviceApprovalGate
        spaceName={space.name}
        approvalError={membersApi.approvalError}
        approvalPending={Boolean(membersApi.approvalReq)}
        approvalWords={membersApi.approvalReq?.words ?? null}
        approvalConfirmed={membersApi.approvalConfirmed}
        onConfirmWords={membersApi.handleConfirmApprovalWords}
        onRequestApproval={membersApi.handleRequestDeviceApproval}
        onExit={onExit}
      />
    );
  }

  const pillarTitle = sharedView === 'home'
    ? tShell('tagsRail.allItems')
    : sharedView === 'trash'
      ? tShell('pillars.trash')
      : (viewRows(tShell).find((r) => r.key === sharedView)?.label ?? tShell('tagsRail.allItems'));

  const activeFolderLabel = folderFilter === '__unfiled__'
    ? t('shell:folders.unfiled')
    : folderFilter ? (folderNameMap.get(folderFilter) ?? null) : null;

  const hairlineTone = status.revoked ? 'bg-danger' : status.audiencePause || status.offline || !status.connected ? 'bg-warning' : 'bg-accent-fill';
  const tagPickerNotes = tagPickerIds ? tagPickerIds.map((id) => notesById.get(id)).filter((n): n is LocalNote => Boolean(n)) : [];
  const tagPickerCounts = tagPickerNotes.length > 0 ? countSelectedTags(tagPickerNotes, (n) => n.pinProtected === 1) : undefined;
  const folderPickerCurrent = folderPickerIds && folderPickerIds.length === 1 ? (notesById.get(folderPickerIds[0]!)?.folderId ?? null) : undefined;
  const showCalendarPane = sharedView === 'calendar' && !calendarInspecting;

  return (
    <SharedSpaceProviders
      session={session}
      allNotes={allNotes}
      notesById={notesById}
      folderNameMap={folderNameMap}
      folderFilter={folderFilter}
      revoked={status.revoked}
      onSelectNote={guardedSelectNote}
      onOpenNewLogin={handleOpenNewLogin}
    >
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-surface-0">
        <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-[3px] ${hairlineTone}`} />
        <input
          ref={filePickerRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) void actions.handleDirectFileUpload(e.target.files);
            e.target.value = '';
          }}
        />

        {status.revoked ? (
          <Banner tone="danger" action={<FeedbackButton action="back" onClick={guardedExit}>{t('workspace.mySpaces')}</FeedbackButton>}>
            {t('workspace.revokedBanner')}
          </Banner>
        ) : status.audiencePause ? (
          <Banner
            tone="warning"
            action={
              <>
                <FeedbackButton action="cancel" onClick={() => session.discardPausedOfflineUpdates()}>{t('editor:formatBar.discard')}</FeedbackButton>
                <FeedbackButton action="confirm" onClick={() => void session.confirmAudienceAndFlush(status.audiencePause!.newMembers.map(m => m.deviceId))}>
                  {t('workspace.shareWith', { names: status.audiencePause.newMembers.map((m) => m.label).join(', ') })}
                </FeedbackButton>
              </>
            }
          >
            <strong className="font-semibold">{t('workspace.audiencePauseTitle')}</strong>{' - '}{t('workspace.audiencePauseBody')}
          </Banner>
        ) : (status.offline || !status.connected) ? (
          <Banner
            tone="warning"
            action={status.offline ? <FeedbackButton icon={<WifiHigh aria-hidden="true" />} onClick={() => void session.setOffline(false)}>{t('workspace.reconnect')}</FeedbackButton> : undefined}
          >
            {status.offline ? t('settings:syncStatus.offline') : t('workspace.statusReconnecting')}
          </Banner>
        ) : null}

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <SharedSpaceListPane
            spaceId={space.spaceId}
            view={sharedView}
            allowedViews={allowedViews}
            pillarTitle={pillarTitle}
            notes={filteredNotes}
            allLiveNotes={allNotes}
            trashedCount={trashedNotes.length}
            folders={folders}
            viewCounts={viewCounts}
            calendarDays={calendarDays}
            bookmarkKeys={bookmarkKeys}
            selectedId={activeNote?.id ?? null}
            search={search}
            folderFilter={folderFilter}
            activeFolderLabel={activeFolderLabel}
            tagFilter={tagFilter}
            readOnly={status.revoked}
            syncState={syncState}
            memberCount={status.members.length}
            canInvite={canInvite}
            mobileOpen={mobileOpen}
            hasActiveNote={Boolean(activeNote) || showCalendarPane}
            onBack={(closeEditor) => {
              if (calendarInspecting || closeEditor) closeItem();
              else if (sharedView !== fallbackView) selectSharedView(fallbackView);
              else guardedExit();
            }}
            spaces={spaces}
            newButtonDock={newButtonDock}
            newOptions={newOptions}
            canvasNewOptions={canvasNewOptions}
            isPro={isPro}
            exportsApi={exportsApi}
            onSelectView={selectSharedView}
            onSelectNote={guardedSelectNote}
            onSearchChange={setSearch}
            onClearFolder={() => runAfterDraftLeave(() => setFolderFilter(null))}
            onClearTag={() => runAfterDraftLeave(() => setTagFilter(null))}
            onSelectFolder={(id) => runAfterDraftLeave(() => { setFolderFilter(id); setTagFilter(null); setMobileOpen(false); })}
            onSelectTag={(tg) => runAfterDraftLeave(() => { setTagFilter(tg); setFolderFilter(null); setMobileOpen(false); })}
            onOpenDrawer={onOpenDrawer}
            onOpenPeople={openPeople}
            onOpenSettings={openSettings}
            onOpenInvite={openInvite}
            onOpenGenerator={onOpenGenerator}
            onNew={actions.handleNewFromList}
            onCreateEvent={() => actions.addItem('event')}
            onAddQuickTask={actions.handleAddQuickTask}
            onToggleTask={actions.handleToggleTask}
            onAddBookmarkUrl={actions.handleAddBookmarkUrl}
            onSaveDerivedBookmark={actions.handleSaveDerivedBookmark}
            onCopyBookmarkUrl={actions.handleCopyBookmarkUrl}
            onToggleStar={actions.handleToggleStarItems}
            onToggleLocked={actions.handleToggleLockedItems}
            onDuplicateItems={actions.handleDuplicateItems}
            onOpenTagPicker={setTagPickerIds}
            onOpenFolderPicker={setFolderPickerIds}
            onMoveToFolder={actions.handleMoveItemsToFolder}
            onTrashItems={actions.handleTrashItems}
            onRestoreItems={actions.handleRestoreItems}
            onDeleteForeverItems={(ids) => setDeleteForeverConfirm({ ids })}
            onEmptyTrash={() => setDeleteForeverConfirm({ ids: trashedNotes.map((n) => n.id), emptyTrash: true })}
            onPickFiles={() => filePickerRef.current?.click()}
          />

          <main className={`${(mobileOpen && activeNote) || showCalendarPane ? 'flex' : 'hidden md:flex'} min-h-0 min-w-0 flex-1 flex-col bg-surface-2`}>
            {showCalendarPane ? (
              <Suspense fallback={<div className="flex-1" aria-busy />}>
                <CalendarPaneLazy
                  index={calendarDays}
                  pillar={calendarPillar}
                  onOpen={(id) => guardedSelectNote(id)}
                  onAdd={(day) => { if (!status.revoked) actions.addItem('event', undefined, day); }}
                  onMove={actions.handleCalendarMove}
                  onResize={actions.handleCalendarResize}
                  onDropItems={actions.handleCalendarDrop}
                  weekNumbers={false}
                  firstHour={8}
                  onMenu={onOpenDrawer}
                  trackers={null}
                  feeds={null}
                />
              </Suspense>
            ) : activeNote ? (
              <>
                {sharedView === 'calendar' && calendarInspecting && (
                  <BackRow title={tShell('tagsRail.calendar')} onBack={closeItem} />
                )}
                <SharedSpaceEditorPane
                  key={activeNote.id}
                  session={session}
                  note={activeNote}
                  allNotes={allNotes}
                  notesById={notesById}
                  folders={folders}
                  tagCounts={tagCounts}
                  bookmarkKeys={bookmarkKeys}
                  isTrash={sharedView === 'trash'}
                  readOnly={status.revoked}
                  user={selfUser}
                  onlinePeers={onlinePeers}
                  exportsApi={exportsApi}
                  onBack={closeItem}
                  onSelectNote={guardedSelectNote}
                  onTitleChange={actions.handleTitleChange}
                  onTagsChange={actions.handleTagsChange}
                  onTrackersPatch={actions.handleTrackersPatch}
                  onToggleStar={(id, starred) => actions.handleToggleStarItems([id], starred)}
                  onToggleLocked={(id, locked) => actions.handleToggleLockedItems([id], locked)}
                  onConvertType={actions.handleConvertType}
                  onDuplicate={(id) => actions.handleDuplicateItems([id])}
                  onCopyNoteLink={actions.handleCopyNoteLink}
                  onOpenFolderPicker={(id) => setFolderPickerIds([id])}
                  onBodySave={actions.handleBodySave}
                  onVaultSave={actions.handleVaultSave}
                  onContactSave={actions.handleContactSave}
                  onPreviewChange={actions.handlePreviewChange}
                  onSelectTag={(tg) => runAfterDraftLeave(() => { setTagFilter(tg); setFolderFilter(null); setMobileOpen(false); })}
                  onTrash={() => actions.handleTrashItems([activeNote.id])}
                  onRestore={() => actions.handleRestoreItems([activeNote.id])}
                  onDeleteForever={() => setDeleteForeverConfirm({ ids: [activeNote.id] })}
                  onUploadBlob={liveMode ? membersApi.handleUploadBlob : undefined}
                  onDownloadBlob={liveMode ? membersApi.handleDownloadBlob : undefined}
                  onDeleteBlob={membersApi.handleDeleteBlob}
                />
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-6">
                <EmptyState
                  icon={<UsersThree aria-hidden="true" />}
                  title={sharedView === 'trash' ? tShell('pillars.trash') : t('workspace.welcomeTitle', { spaceName: space.name })}
                  actions={!status.revoked && sharedView !== 'trash' ? (() => {
                    const primary = newOptions[0];
                    return (
                      <Button
                        variant="primary"
                        icon={primary?.icon ?? <NEW_GLYPHS.note size={16} aria-hidden="true" />}
                        onClick={() => (primary ? primary.onSelect() : actions.addItem(defaultNewType))}
                      >
                        {primary?.label ?? t('notes:newMenu.note')}
                      </Button>
                    );
                  })() : undefined}
                >
                  {sharedView === 'trash' ? t('notes:empty.trash', { defaultValue: 'Trash is empty.' }) : t('workspace.welcomeBody')}
                </EmptyState>
              </div>
            )}
          </main>
        </div>

        {toast && <Snackbar tone={toast.tone}>{toast.text}</Snackbar>}

        {tagPickerIds && (
          <TagPicker
            allTags={tagCounts.tags}
            selectedCount={tagPickerIds.length}
            selectedTagCounts={tagPickerCounts}
            onSelect={(tag) => {
              if (revokedRef.current) return;
              session.doc.transact(() => {
                for (const id of tagPickerIds) {
                  const cur = notesById.get(id);
                  if (!cur) continue;
                  if (!cur.tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) {
                    updateSharedItemMeta(session.doc, id, { tags: [...cur.tags, tag] });
                  }
                }
              });
              if (tagPickerIds.length === 1) setTagPickerIds(null);
            }}
            onRemove={(tag) => {
              if (revokedRef.current) return;
              const lower = tag.toLowerCase();
              session.doc.transact(() => {
                for (const id of tagPickerIds) {
                  const cur = notesById.get(id);
                  if (!cur) continue;
                  updateSharedItemMeta(session.doc, id, { tags: cur.tags.filter((existing) => existing.toLowerCase() !== lower) });
                }
              });
              if (tagPickerIds.length === 1) setTagPickerIds(null);
            }}
            onClose={() => setTagPickerIds(null)}
          />
        )}

        {folderPickerIds && (
          <FolderPicker
            folders={folders}
            mode="note"
            currentFolderId={folderPickerCurrent}
            counts={folderCounts.counts}
            sortField="name"
            sortDir="asc"
            onPick={(folderId) => {
              actions.handleMoveItemsToFolder(folderPickerIds, folderId);
              setFolderPickerIds(null);
            }}
            onReorderFolders={() => {}}
            onCreateFolder={(name, parentId) => actions.handleCreateFolder(name, parentId)}
            onRenameFolder={(id, name) => { actions.handleRenameFolder(id, name); }}
            onClose={() => setFolderPickerIds(null)}
          />
        )}

        {deleteForeverConfirm && (
          <ConfirmModal
            title={t('workspace.deleteForeverTitle')}
            confirmLabel={t('shell:contextMenu.deleteForever')}
            variant="danger"
            onConfirm={() => actions.executeDeleteForever(deleteForeverConfirm.ids, deleteForeverConfirm.emptyTrash)}
            onClose={() => setDeleteForeverConfirm(null)}
          >
            {deleteForeverConfirm.emptyTrash
              ? t('workspace.emptyTrashBody', { count: deleteForeverConfirm.ids.length })
              : deleteForeverConfirm.ids.length === 1
                ? t('workspace.deleteForeverBody_one', {
                    title: notesById.get(deleteForeverConfirm.ids[0]!)?.title || t('common:state.untitled'),
                  })
                : t('workspace.deleteForeverBody_other', { count: deleteForeverConfirm.ids.length })}
          </ConfirmModal>
        )}

        {inviteOpen && (
          <SharedSpaceInviteModal
            spaceName={space.name}
            spaceId={space.spaceId}
            selfDeviceId={session.device.deviceId}
            liveMode={liveMode}
            activeInvite={membersApi.activeInvite}
            pendingInvites={membersApi.pendingInvites}
            verifiedInvites={membersApi.verifiedInvites}
            availableSeatIds={membersApi.availableSeatIds}
            sasWords={sasWords}
            partnerAdmitted={membersApi.partnerAdmitted}
            onCreateInvite={membersApi.handleCreateInvite}
            onAdmitServerInvite={membersApi.handleAdmitServerInvite}
            onRevokeInvite={membersApi.handleRevokeInvite}
            onAdmitDemoPartner={membersApi.handleAdmitDemoPartner}
            onClose={() => setInviteOpen(false)}
          />
        )}

        {roomModalTab !== null && (
          <SharedSpacePeopleModal
            key={roomModalTab}
            initialTab={roomModalTab}
            spaceName={space.name}
            spaceIcon={syncedIcon ?? space.icon}
            selfDevice={session.device}
            selfPubkey={selfPubkey}
            selfRole={selfRole}
            keyVersion={status.keyVersion}
            members={status.members}
            deviceApprovals={membersApi.deviceApprovals}
            verifiedApprovals={membersApi.verifiedApprovals}
            departedMembers={membersApi.activeDeparted}
            hiddenSections={hiddenSections}
            defaultView={defaultView}
            onRenameSpace={selfRole === 'owner' && !status.revoked ? (name) => writeSharedSpaceName(session.doc, name) : undefined}
            onChangeSpaceIcon={selfRole === 'owner' && !status.revoked ? (icon) => {
              writeSharedSpaceIcon(session.doc, icon);
              onSummaryChange({ icon });
            } : undefined}
            onToggleSection={selfRole === 'owner' && !status.revoked ? (sec, vis) => { toggleSharedHiddenSection(session.doc, sec, vis); } : undefined}
            onChangeDefaultView={selfRole === 'owner' && !status.revoked ? (next) => { writeSharedDefaultView(session.doc, next); } : undefined}
            onSetRole={membersApi.handleSetRole}
            onRemoveMember={membersApi.handleRemoveMember}
            onChallengeDevice={membersApi.handleChallengeDeviceApproval}
            onApproveDevice={membersApi.handleApproveDevice}
            onDenyDevice={membersApi.handleDenyDevice}
            onInvite={canInvite ? () => { setRoomModalTab(null); setInviteOpen(true); } : undefined}
            onExport={handleExportSpace}
            onLeaveSpace={membersApi.handleLeaveSpace}
            onCloseSpace={membersApi.handleCloseSpace}
            onClose={() => setRoomModalTab(null)}
          />
        )}
      </div>
    </SharedSpaceProviders>
  );
}

export default function SharedSpaceWorkspace({
  space,
  spaces,
  newButtonDock,
  isPro,
  onOpenDrawer,
  onOpenGenerator,
  isPendingCreate = false,
  onSpaceCreated,
  onExit,
  onSummaryChange,
  onDeleted,
}: {
  space: SharedSpaceSummary;
  spaces?: SharedSpaceSwitchInput;
  newButtonDock?: SharedSpaceDockInput;
  isPro?: boolean | null;
  onOpenDrawer: () => void;
  onOpenGenerator: (mode?: GeneratorTab) => void;
  isPendingCreate?: boolean;
  onSpaceCreated?: () => void;
  onExit: () => void;
  onSummaryChange: (patch: Partial<Pick<SharedSpaceSummary, 'name' | 'memberCount' | 'icon'>>) => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation('collab');
  const { runtime, setupError, skipPersistRef, reloadRuntime } = useSharedSpaceRuntime({
    space,
    isPendingCreate,
    onSpaceCreated,
  });

  if (setupError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-surface-0 p-6">
        <div className="max-w-md space-y-4">
          <Callout tone="danger" title={t('workspace.couldNotOpenTitle')}>
            {setupError}
          </Callout>
          <Button variant="secondary" icon={<ArrowLeft aria-hidden="true" />} onClick={onExit}>
            {t('approval.backToMySpaces')}
          </Button>
        </div>
      </div>
    );
  }

  if (!runtime) {
    return (
      <div className="flex flex-1 items-center justify-center bg-surface-0 text-body text-pn-muted">
        {t('workspace.opening')}
      </div>
    );
  }

  return (
    <SharedSpaceWorkspaceBody
      space={space}
      spaces={spaces}
      newButtonDock={newButtonDock}
      isPro={isPro}
      onOpenDrawer={onOpenDrawer}
      onOpenGenerator={onOpenGenerator}
      runtime={runtime}
      skipPersistRef={skipPersistRef}
      onReloadRuntime={reloadRuntime}
      onExit={onExit}
      onSummaryChange={onSummaryChange}
      onDeleted={onDeleted}
    />
  );
}
