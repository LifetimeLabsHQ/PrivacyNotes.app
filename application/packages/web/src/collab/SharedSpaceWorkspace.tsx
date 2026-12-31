/**
 * Lazy-loaded Shared Space workspace driving PrivacyNotes' real sidebar,
 * pillar lists, Calendar, item editors, TagPicker, FolderPicker, and Shared
 * Trash against an isolated Space Y.Doc.
 */

import { Suspense, type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { CollabRole } from '@notes/shared/collab';
import { lazyPart } from '../chunkLoad';
import { ConfirmModal } from '../ConfirmModal';
import type { LocalNote } from '../db';
import { requestLeaveVaultEdit, runAfterDraftLeave } from '../editorMergeGuard';
import { FolderPicker } from '../FolderPicker';
import { ArrowLeft, NEW_GLYPHS, UserPlus, UsersThree, WifiHigh } from '../icons';
import { loadLocalSettings } from '../userSettings';
import { buildLinkKeyMap } from '../linkBody';
import type { NewMenuOption } from '../NewButton';
import { journalDaysIndex } from '../notesViewUtils';
import { isTemplateTargetType } from '../templates/templateMeta';
import { useItemHistory } from '../itemHistory';
import { FolderDeleteConfirm } from '../notesView/FolderDeleteConfirm';
import { useCalendarPillar } from '../notesView/useCalendarPillar';
import type { GeneratorTab } from '../passwordGen';
import { countSelectedTags, TagPicker } from '../TagPicker';
import { BackRow, Banner, Button, Callout, EmptyState, FeedbackButton, Snackbar } from '../ui';
import { extractAllTasks } from '../tasks';
import { useLazySearchVersion } from '../search/lazySearch';
import { viewRows } from '../viewRows';
import type { View } from '../views';
import { useAuth } from '../auth';
import { isPhoneAutofillPlatform } from '../phoneAutofillRelease';
import { attachAutofillSpace } from './autofill';
import { useBrowserAutofill } from './useBrowserAutofill';
import { RELAY_LIMIT_ERROR } from './encryptedYjsSession';
import { SharedBrowsePanel } from './SharedBrowsePanel';
import {
  buildSharedCalendarIndex,
  defaultSharedNoteTypeForView,
  filterSharedNotes,
  filterSharedTasks,
  listSharedFolderDefs,
  listSharedLocalNotes,
  listSharedTrashedNotes,
  sharedAllowedViewsForHidden,
  sharedFolderCounts,
  sharedTagCounts,
  sharedViewCounts,
  viewForSharedNoteType,
  willSharedNoteLeaveScope,
} from './sharedSpaceAdapter';
import { SharedSpaceEditorPane } from './SharedSpaceEditorPane';
import { SharedSpaceListPane, type SharedSpaceDockInput, type SharedSpaceSwitchInput } from './SharedSpaceListPane';
import {
  OriginalDeviceUpgradeGate,
  SharedSpaceInviteModal,
  SharedSpacePeopleModal,
  type SharedSpaceModalTab,
} from './SharedSpaceModals';
import { SharedSpaceNinja, useSharedNinjaController, type SharedSpaceShellCommands } from './SharedSpaceNinja';
import {
  exportSharedSpaceSnapshot,
  peerColorForDevice,
  readSharedDefaultView,
  readSharedHiddenSections,
  readSharedMemberNames,
  readSharedSpaceIcon,
  readSharedSpaceName,
  resolveSharedMemberName,
  toggleSharedHiddenSection,
  writeSharedDefaultView,
  writeSharedSpaceIcon,
  writeSharedSpaceName,
} from './sharedSpaceModel';
import { buildSharedCanvasNewOptions, buildSharedNewOptions, SharedSpaceProviders } from './SharedSpaceProviders';
import { useSharedSpacesContext } from './SharedSpacesContext';
import type { SharedSpaceSummary } from './sharedSpacesIndex';
import { useSharedExports } from './useSharedExports';
import { useSharedMedia } from './useSharedMedia';
import { useSharedItemActions } from './useSharedItemActions';
import { useSharedTemplates } from './useSharedTemplates';
import { useSharedSpaceMembers } from './useSharedSpaceMembers';
import { useSharedSpaceRuntime, type WorkspaceRuntime } from './useSharedSpaceRuntime';

const CalendarPaneLazy = lazyPart(() => import('../CalendarPane').then((m) => m.default));
const TemplatesModal = lazyPart(() => import('../templates/TemplatesModal').then(m => m.TemplatesModal));
const TemplateFillModal = lazyPart(() => import('../templates/TemplateFillModal').then(m => m.TemplateFillModal));

type SharedWorkspaceProps = {
  space: SharedSpaceSummary;
  spaces?: SharedSpaceSwitchInput;
  newButtonDock?: SharedSpaceDockInput;
  isPro?: boolean | null;
  zenMode?: boolean;
  onExitZen?: () => void;
  shellCommands?: SharedSpaceShellCommands;
  onOpenDrawer: () => void;
  onOpenGenerator: (mode?: GeneratorTab) => void;
  onExit: () => void;
  onSummaryChange: (patch: Partial<Pick<SharedSpaceSummary, 'name' | 'memberCount' | 'icon' | 'autofillDevice' | 'browserGrants'>>) => void;
  onDeleted: () => void;
};

function SharedSpaceWorkspaceBody({
  space, spaces, newButtonDock, isPro, zenMode = false, onExitZen, shellCommands, onOpenDrawer, onOpenGenerator,
  runtime, saveFailed, skipPersistRef, onReloadRuntime, onExit, onSummaryChange, onDeleted,
}: SharedWorkspaceProps & {
  runtime: WorkspaceRuntime;
  saveFailed: boolean;
  skipPersistRef: React.MutableRefObject<boolean>;
  onReloadRuntime: () => void;
}) {
  const { t } = useTranslation(['collab', 'common', 'editor', 'notes', 'settings', 'security', 'shell']);
  const { t: tShell } = useTranslation('shell');
  const { setActiveNav } = useSharedSpacesContext();
  const { session, liveMode, sasWords } = runtime;
  const status = useSyncExternalStore((cb) => session.subscribe(cb), () => session.getStatus());

  const { auth } = useAuth();
  const optedIn = space.autofillDevice === session.device.deviceId;
  const phone = isPhoneAutofillPlatform();
  const autofill = !!(liveMode && isPro && !status.revoked);

  const [docTick, setDocTick] = useState(0);
  const [sharedView, setSharedView] = useState<View>(() =>
    readSharedDefaultView(session.doc, sharedAllowedViewsForHidden(readSharedHiddenSections(session.doc))),
  );
  const userPickedViewRef = useRef(false);
  const [search, setSearch] = useState('');
  const [searchReset, setSearchReset] = useState(0);
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ id: string | null; seq: number }>({ id: null, seq: 0 });
  const selectedId = selection.id;
  const setSelectedId = useCallback<Dispatch<SetStateAction<string | null>>>((next) => {
    setSelection((prev) => ({ id: typeof next === 'function' ? next(prev.id) : next, seq: prev.seq + 1 }));
  }, []);
  const [calendarInspecting, setCalendarInspecting] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [roomModalTab, setRoomModalTab] = useState<SharedSpaceModalTab | null>(null);
  const [tagPickerIds, setTagPickerIds] = useState<string[] | null>(null);
  const [folderPickerIds, setFolderPickerIds] = useState<string[] | null>(null);
  const [deleteForeverConfirm, setDeleteForeverConfirm] = useState<{ ids: string[]; emptyTrash?: boolean } | null>(null);
  const [trashConfirmIds, setTrashConfirmIds] = useState<string[] | null>(null);
  const [folderDeleteConfirm, setFolderDeleteConfirm] = useState<{ id: string; name: string } | null>(null);
  const [toast, setToast] = useState<{ text: string; tone?: 'info' | 'danger'; actionLabel?: string; onAction?: () => void } | null>(null);
  const [activePeers, setActivePeers] = useState<Array<{ clientId: number; deviceId?: string; name: string; color: string }>>([]);
  const filePickerRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const revokedRef = useRef(status.revoked);
  revokedRef.current = status.revoked;

  const flashToast = useCallback((text: string, tone: 'info' | 'danger' = 'info', action?: { label: string; onClick: () => void }) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ text, tone, actionLabel: action?.label, onAction: action ? () => { setToast(null); action.onClick(); } : undefined });
    toastTimerRef.current = window.setTimeout(() => setToast(null), action ? 4500 : 2600);
  }, []);
  useEffect(() => () => { if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current); }, []);
  useEffect(() => { if (status.revoked) setInviteOpen(false); }, [status.revoked]);

  const memberNames = useMemo(() => { void docTick; return readSharedMemberNames(session.doc); }, [session, docTick]);
  const selfMember = status.members.find((m) => m.deviceId === session.device.deviceId);
  const selfRole: CollabRole = selfMember?.role ?? space.role;
  const selfUser = useMemo(
    () => ({
      deviceId: session.device.deviceId,
      name: resolveSharedMemberName(memberNames, [session.device.deviceId], selfMember?.label, t('workspace.you')),
      color: peerColorForDevice(session.device.deviceId),
    }),
    [memberNames, selfMember?.label, session.device.deviceId, t],
  );

  const caughtUp = status.connected && !status.pendingOfflineUpdates && !status.audiencePause && !status.lastError && !saveFailed;
  const { connect, refresh: refreshBrowsers, settings: browserAutofill } =
    useBrowserAutofill(session, space, autofill && !phone, caughtUp, !!roomModalTab, onSummaryChange);
  useEffect(() => { session.awareness.setLocalStateField('user', selfUser); }, [session, selfUser]);
  useEffect(() => {
    const bump = () => setDocTick((n) => n + 1);
    session.doc.on('update', bump);
    const enabled = phone && autofill && optedIn && status.connected;
    const detach = enabled && auth.status === 'authenticated' ? attachAutofillSpace(session) : connect();
    return () => { session.doc.off('update', bump); detach?.(); };
  }, [autofill, optedIn, session, auth.status, phone, status.connected, connect]);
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
  const canInvite = !status.revoked && selfRole === 'owner';
  const syncState = status.revoked ? 'revoked' : status.offline ? 'offline' : caughtUp ? 'live' : 'reconnecting';
  const openPeople = useCallback(() => setRoomModalTab('members'), []);
  const openSettings = useCallback(() => setRoomModalTab('settings'), []);
  const openInvite = useCallback(() => setInviteOpen(true), []);

  const membersApi = useSharedSpaceMembers({
    space,
    runtime,
    members: status.members,
    pollActive: inviteOpen || roomModalTab !== null,
    skipPersistRef,
    onReloadRuntime,
    onDeleted,
    onCloseModals: () => setRoomModalTab(null),
  });
  const groupedMemberCount = membersApi.memberDeviceGroups.length > 0
    ? membersApi.memberDeviceGroups.length
    : Math.max(1, status.members.length);
  const waitingJoinCount = canInvite
    ? membersApi.pendingInvites.filter((i) => i.status === 'accepted' && i.invitee_device_id && i.invitee_box_hex).length
    : 0;

  useEffect(() => {
    if (space.icon && selfRole === 'owner' && !readSharedSpaceIcon(session.doc)) {
      writeSharedSpaceIcon(session.doc, space.icon);
    }
  }, [space.icon, selfRole, session]);

  const syncedIcon = useMemo(() => { void docTick; return readSharedSpaceIcon(session.doc); }, [session, docTick]);
  useEffect(() => {
    const syncedName = readSharedSpaceName(session.doc);
    const patch: Partial<Pick<SharedSpaceSummary, 'name' | 'memberCount' | 'icon' | 'autofillDevice' | 'browserGrants'>> = {};
    if (status.revoked && optedIn) patch.autofillDevice = undefined;
    if (status.revoked && space.browserGrants) patch.browserGrants = undefined;
    if (syncedName && syncedName !== space.name) patch.name = syncedName;
    if (syncedIcon !== null && syncedIcon !== space.icon) patch.icon = syncedIcon;
    if (groupedMemberCount > 0 && groupedMemberCount !== space.memberCount) patch.memberCount = groupedMemberCount;
    if (Object.keys(patch).length > 0) onSummaryChange(patch);
    return refreshBrowsers();
  }, [docTick, refreshBrowsers, syncedIcon, status.revoked, optedIn, space.browserGrants, groupedMemberCount, space.name, space.icon, space.memberCount, session, onSummaryChange]);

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
  const templates = useSharedTemplates({
    session, docTick, readOnly: status.revoked, folderFilter, tagFilter, flashToast,
    openItem: (id, type) => runAfterDraftLeave(() => {
      userPickedViewRef.current = true;
      const view = type === 'template' ? (sharedView === 'trash' ? fallbackView : sharedView)
        : sharedView === 'home' ? 'home' : viewForSharedNoteType(type);
      setSharedView(view);
      setSearch('');
      if (tagFilter === '__untagged__') setTagFilter(null);
      setSelectedId(id);
      setCalendarInspecting(view === 'calendar');
      setMobileOpen(true);
    }),
  });
  const { templates: templateNotes, templatesModal, fillModal } = templates;
  const notesById = useMemo(() => {
    const map = new Map<string, LocalNote>();
    for (const n of allNotes) map.set(n.id, n);
    for (const n of templateNotes) map.set(n.id, n);
    for (const n of trashedNotes) map.set(n.id, n);
    return map;
  }, [allNotes, templateNotes, trashedNotes]);
  const viewCounts = useMemo(() => sharedViewCounts(allNotes), [allNotes]);
  const tagCounts = useMemo(() => sharedTagCounts(allNotes), [allNotes]);
  const folderCounts = useMemo(() => sharedFolderCounts(allNotes), [allNotes]);
  const bookmarkKeys = useMemo(() => buildLinkKeyMap(allNotes.filter((n) => n.type === 'link')), [allNotes]);
  const calendarDays = useMemo(() => buildSharedCalendarIndex(allNotes), [allNotes]);
  const journalDays = useMemo(() => journalDaysIndex(allNotes), [allNotes]);

  const lazySearchVersion = useLazySearchVersion();
  const activeLazySearchVersion = search.trim() ? lazySearchVersion : 0;
  const sourceList = sharedView === 'trash' ? trashedNotes : allNotes;
  const notesForSearch = useCallback((query: string) => {
    void activeLazySearchVersion;
    return filterSharedNotes(sourceList, {
      view: sharedView === 'tasks' ? 'home' : sharedView,
      folderId: sharedView === 'trash' ? null : folderFilter,
      tag: sharedView === 'trash' ? null : tagFilter,
      search: sharedView === 'tasks' ? '' : query,
      folders,
    });
  }, [sourceList, sharedView, folderFilter, tagFilter, folders, activeLazySearchVersion]);
  const scopedNotes = useMemo(() => notesForSearch(search), [notesForSearch, search]);
  const rawSharedTasks = useMemo(() => sharedView === 'tasks' ? extractAllTasks(scopedNotes) : [], [sharedView, scopedNotes]);
  const sharedTasks = useMemo(() => {
    if (sharedView !== 'tasks') return [];
    void activeLazySearchVersion;
    return filterSharedTasks(rawSharedTasks, notesById, search, folders);
  }, [sharedView, rawSharedTasks, notesById, search, folders, activeLazySearchVersion]);
  const filteredNotes = useMemo(() => {
    if (sharedView !== 'tasks') return scopedNotes;
    void activeLazySearchVersion;
    const sources = new Set(rawSharedTasks.map((task) => task.noteId));
    const taskPool = scopedNotes.filter((n) => n.type === 'task' || sources.has(n.id));
    if (!search.trim()) return taskPool;
    const taskMatchIds = new Set(sharedTasks.map((task) => task.noteId));
    const noteMatchIds = new Set(filterSharedNotes(taskPool, { view: 'home', folderId: null, tag: null, search, folders }).map((n) => n.id));
    return taskPool.filter((n) => taskMatchIds.has(n.id) || noteMatchIds.has(n.id));
  }, [sharedView, scopedNotes, rawSharedTasks, sharedTasks, search, folders, activeLazySearchVersion]);
  const filterKey = `${sharedView}\0${folderFilter ?? ''}\0${tagFilter ?? ''}\0${search}`;
  const lastVisibleRef = useRef<{ id: string | null; seq: number; filterKey: string }>({ id: null, seq: 0, filterKey });
  const activeNote = useMemo(() => {
    if (sharedView !== 'trash' && selection.id) {
      const selected = notesById.get(selection.id);
      if (selected?.type === 'template' && !selected.trashed) return selected;
    }
    if (selection.seq !== lastVisibleRef.current.seq) {
      const bySel = filteredNotes.find((n) => n.id === selection.id);
      if (bySel) return bySel;
    }
    if (sharedView === 'calendar' && !calendarInspecting) return null;
    if (filterKey === lastVisibleRef.current.filterKey && lastVisibleRef.current.id) {
      const byVisible = filteredNotes.find((n) => n.id === lastVisibleRef.current.id);
      if (byVisible) return byVisible;
    }
    const bySel = filteredNotes.find((n) => n.id === selection.id);
    if (bySel) return bySel;
    if (sharedView === 'tasks') return filteredNotes.find((n) => n.type === 'task') ?? null;
    return filteredNotes[0] ?? null;
  }, [filteredNotes, selection, sharedView, calendarInspecting, filterKey, notesById]);
  lastVisibleRef.current = { id: activeNote?.id ?? null, seq: selection.seq, filterKey };

  const willEvictActive = useCallback((id: string, patch: Partial<LocalNote>) => (
    Boolean(activeNote && activeNote.id === id && willSharedNoteLeaveScope(activeNote, patch, {
      view: sharedView, folderId: folderFilter, tag: tagFilter, search, folders,
      tasks: sharedView === 'tasks' ? extractAllTasks([{ ...activeNote, ...patch }]) : undefined,
    }))
  ), [activeNote, sharedView, folderFilter, tagFilter, search, folders]);

  const changeSearch = (next: string) => {
    if (next === search) return;
    const blocked = requestLeaveVaultEdit(() => setSearch(next), (id) => {
      if (id !== activeNote?.id) return false;
      const matches = notesForSearch(next);
      return (matches.find((n) => n.id === selectedId) ?? matches[0])?.id !== id;
    });
    // The debounced field already echoes the proposed query when the guard opens.
    if (blocked) setSearchReset((n) => n + 1);
    else setSearch(next);
  };

  const selectSharedView = useCallback((next: View) => {
    runAfterDraftLeave(() => {
      userPickedViewRef.current = true;
      const valid = next === 'trash' || next === 'starred' || allowedViews.has(next);
      setSharedView(valid ? next : fallbackView);
      if (activeNote?.type === 'template') setSelectedId(null);
      setFolderFilter(null);
      setTagFilter(null);
      setCalendarInspecting(false);
      setMobileOpen(false);
    });
  }, [allowedViews, fallbackView, activeNote?.type, setSelectedId]);

  const calendarPillar = useCalendarPillar({
    view: sharedView,
    selectedId: calendarInspecting ? selectedId : null,
    setSelectedId: (id) => { setSelectedId(id); setCalendarInspecting(id !== null); },
    selectView: selectSharedView,
  });

  const ninja = useSharedNinjaController({
    session, filteredNotes, activeNote, folders, search, folderFilter, tagFilter, sharedView, allowedViews, fallbackView,
    userPickedViewRef, setSearch, setFolderFilter, setTagFilter, setSharedView, setSelectedId,
    setCalendarInspecting, setMobileOpen,
  });
  const { recordRecent, openNinja, toggleNinja, closeNinja } = ninja;

  const guardedSelectNote = useCallback((id: string) => {
    runAfterDraftLeave(() => {
      recordRecent(id);
      setSelectedId(id);
      if (sharedView === 'calendar') setCalendarInspecting(true);
      setMobileOpen(true);
    });
  }, [recordRecent, sharedView, setSelectedId]);
  const history = useItemHistory(
    sharedView === 'trash' ? null : (activeNote?.id ?? null),
    (id, retry) => {
      const target = notesById.get(id);
      if (!target || target.trashed === 1) return false;
      if (requestLeaveVaultEdit(retry, (cid) => cid === activeNote?.id)) return 'pending';
      ninja.revealSharedNote(id);
      return true;
    },
    (id) => { const target = notesById.get(id); return Boolean(target && target.trashed !== 1); },
  );
  const closeItem = () => runAfterDraftLeave(() => {
    if (activeNote?.type === 'template') setSelectedId(null);
    setMobileOpen(false);
    setCalendarInspecting(false);
  });
  const guardedExit = useCallback(() => { runAfterDraftLeave(() => { onExit(); }); }, [onExit]);

  const defaultNewType = defaultSharedNoteTypeForView(sharedView === 'trash' || sharedView === 'starred' ? 'home' : sharedView, allowedViews);
  const sharedMedia = useSharedMedia({
    session, liveMode, readOnly: status.revoked,
    blobTransport: membersApi.blobTransport,
    onUploadBlob: membersApi.handleUploadBlob,
    onDownloadBlob: membersApi.handleDownloadBlob,
    onDeleteBlob: membersApi.handleDeleteBlob,
    onError: useCallback((msg: string) => flashToast(msg, 'danger'), [flashToast]),
  });
  const actions = useSharedItemActions({
    session, spaceName: space.name, liveMode, revokedRef, sharedView, allowedViews, userPickedViewRef, defaultNewType,
    applyDefaultTemplateFor: templates.applyDefaultTemplateFor,
    queuePendingInit: templates.queuePendingInit,
    folderFilter, selectedId, activeNote, tagFilter, willEvictActive, setSearch, notesById, t,
    setSharedView, setSelectedId, setFolderFilter, setTagFilter, setMobileOpen, setCalendarInspecting, flashToast,
    blobTransport: membersApi.blobTransport,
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

  const canEditRoom = !status.revoked && session.canEdit();
  useEffect(() => {
    if (runtime.needsOriginalDeviceUpgrade) { setActiveNav(null); return; }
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
      memberCount: groupedMemberCount,
      onlinePeers,
      syncState,
      canInvite,
      canCreate: canEditRoom,
      mobileEditorOpen: mobileOpen && Boolean(activeNote),
      onOpenPeople: openPeople,
      onOpenSettings: openSettings,
      onOpenInvite: openInvite,
      onOpenNinja: openNinja,
      onToggleNinja: toggleNinja,
      onCloseNinja: closeNinja,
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
          onCreateFolder={(name, parentId) => runAfterDraftLeave(() => { void handleCreateFolder(name, parentId ?? null); })}
          onRenameFolder={handleRenameFolder}
          onDeleteFolder={(id) => { const f = folders.find((x) => x.id === id); if (f) setFolderDeleteConfirm({ id: f.id, name: f.name }); }}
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
    runtime.needsOriginalDeviceUpgrade, setActiveNav, canEditRoom, sharedView, selectSharedView, allowedViews, fallbackView,
    viewCounts, trashedNotes.length, folders, folderCounts, folderFilter, tagCounts, tagFilter,
    status.revoked, groupedMemberCount, space.name, space.icon, syncedIcon,
    onlinePeers, syncState, canInvite, mobileOpen, activeNote, openPeople, openSettings, openInvite,
    openNinja, toggleNinja, closeNinja,
    handleCreateFolder, handleRenameFolder, handleDeleteFolder, handleRenameTag, handleDeleteTag,
  ]);
  useEffect(() => () => setActiveNav(null), [setActiveNav]);

  const handleOpenNewLogin = useCallback((id: string) => {
    setSelectedId(id);
    setMobileOpen(true);
    if (sharedView !== 'home' && sharedView !== 'vault') setSharedView('vault');
  }, [sharedView, setSelectedId]);

  const newOptions = buildSharedNewOptions(t, actions.addItem, allowedViews, canEditRoom ? templates.onOpenTemplates : undefined);
  const pillarTemplateOptions = canEditRoom && isTemplateTargetType(defaultNewType)
    ? templates.buildPillarTemplateOptions(defaultNewType, sharedView === 'calendar' ? calendarPillar.newDay() : undefined)
    : undefined;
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

  if (runtime.needsOriginalDeviceUpgrade) {
    return <OriginalDeviceUpgradeGate spaceName={space.name} onExit={onExit} />;
  }

  const pillarTitle = sharedView === 'home'
    ? tShell('tagsRail.allItems')
    : sharedView === 'trash'
      ? tShell('pillars.trash')
      : (viewRows(tShell).find((r) => r.key === sharedView)?.label ?? tShell('tagsRail.allItems'));

  const activeFolderLabel = folderFilter === '__unfiled__'
    ? t('shell:folders.unfiled')
    : folderFilter ? (folderNameMap.get(folderFilter) ?? null) : null;

  const hairlineTone = status.revoked ? 'bg-danger' : caughtUp ? 'bg-accent-fill' : 'bg-warning';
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
      commandPalette={ninja.sharedPalette}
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
            {status.pendingOfflineUpdates
              ? t('workspace.revokedDraft', { defaultValue: 'Your access to this Shared Space ended. Unsent changes are read-only on this device. Copy them to keep them.' })
              : t('workspace.revokedBanner')}
          </Banner>
        ) : status.audiencePause ? (
          <Banner
            tone="warning"
            action={
              <>
                <FeedbackButton action="cancel" onClick={() => session.discardPausedOfflineUpdates()}>{t('editor:formatBar.discard')}</FeedbackButton>
                <FeedbackButton action="confirm" onClick={() => void session.confirmAudienceAndFlush(status.audiencePause!.newMembers.map(m => m.deviceId))}>
                  {t('workspace.shareWith', { names: status.audiencePause.newMembers.map((m) => resolveSharedMemberName(memberNames, [m.deviceId], m.label, t('roles.member'))).join(', ') })}
                </FeedbackButton>
              </>
            }
          >
            <strong className="font-semibold">{t('workspace.audiencePauseTitle')}</strong>{' - '}{t('workspace.audiencePauseBody')}
          </Banner>
        ) : saveFailed ? (
          <Banner tone="danger">
            {t('workspace.saveFailed', { defaultValue: 'This device could not save changes. Keep the Space open and check your storage.' })}
          </Banner>
        ) : status.lastError === RELAY_LIMIT_ERROR ? (
          <Banner tone="warning">
            {t('workspace.syncTooLarge', { defaultValue: 'These changes are too large to sync. Keep a separate copy of your work.' })}
          </Banner>
        ) : status.lastError && status.connected ? (
          <Banner
            tone="warning"
            action={<FeedbackButton action="retry" onClick={() => void session.setOffline(true).then(() => session.setOffline(false))} />}
          >
            {t('workspace.syncFailed', { defaultValue: 'This Space could not sync. Check your connection and try again.' })}
          </Banner>
        ) : (status.offline || !status.connected) ? (
          <Banner
            tone="warning"
            action={status.offline ? <FeedbackButton icon={<WifiHigh aria-hidden="true" />} onClick={() => void session.setOffline(false)}>{t('workspace.reconnect')}</FeedbackButton> : undefined}
          >
            {status.offline ? t('settings:syncStatus.offline') : t('workspace.statusReconnecting')}
          </Banner>
        ) : waitingJoinCount > 0 ? (
          <Banner
            tone="info"
            action={<FeedbackButton icon={<UsersThree aria-hidden="true" />} onClick={openPeople}>{t('workspace.reviewJoin', { defaultValue: 'Review request' })}</FeedbackButton>}
          >
            {t('workspace.waitingToJoin', { count: waitingJoinCount, defaultValue: '{{count}} waiting to join' })}
          </Banner>
        ) : null}

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {!zenMode && (
          <SharedSpaceListPane
            key={searchReset}
            sharedTasks={sharedTasks}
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
            searchInputRef={ninja.searchInputRef}
            folderFilter={folderFilter}
            activeFolderLabel={activeFolderLabel}
            tagFilter={tagFilter}
            readOnly={status.revoked}
            syncState={syncState}
            memberCount={groupedMemberCount}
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
            pillarTemplateOptions={pillarTemplateOptions}
            canvasNewOptions={canvasNewOptions}
            isPro={isPro}
            exportsApi={exportsApi}
            onSelectView={selectSharedView}
            onSelectNote={guardedSelectNote}
            onSearchChange={changeSearch}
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
            onBackfillDate={actions.handleBackfillDate}
            onCreateEvent={(day) => actions.addItem('event', undefined, day ?? calendarPillar.newDay())}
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
            onTrashItems={(ids) => (loadLocalSettings().confirmTrash !== false ? setTrashConfirmIds(ids) : actions.handleTrashItems(ids))}
            onRestoreItems={actions.handleRestoreItems}
            onDeleteForeverItems={(ids) => setDeleteForeverConfirm({ ids })}
            onEmptyTrash={() => setDeleteForeverConfirm({ ids: trashedNotes.map((n) => n.id), emptyTrash: true })}
            onPickFiles={() => filePickerRef.current?.click()}
          />
          )}

          <main className={`${zenMode || (mobileOpen && activeNote) || showCalendarPane ? 'flex' : 'hidden md:flex'} min-h-0 min-w-0 flex-1 flex-col bg-surface-2`}>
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
                  sharedMedia={sharedMedia}
                  templates={templates.editorProps(activeNote)}
                  journalDays={journalDays}
                  onSetJournalDate={actions.handleSetJournalDate}
                  note={activeNote}
                  allNotes={allNotes}
                  notesById={notesById}
                  folders={folders}
                  tagCounts={tagCounts}
                  bookmarkKeys={bookmarkKeys}
                  isTrash={sharedView === 'trash'}
                  readOnly={status.revoked}
                  zenMode={zenMode}
                  onExitZen={onExitZen}
                  history={history}
                  showHistory={sharedView !== 'calendar'}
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
                  onTrash={() => (loadLocalSettings().confirmTrash !== false ? setTrashConfirmIds([activeNote.id]) : actions.handleTrashItems([activeNote.id]))}
                  onRestore={() => actions.handleRestoreItems([activeNote.id])}
                  onDeleteForever={() => setDeleteForeverConfirm({ ids: [activeNote.id] })}
                  blobTransport={membersApi.blobTransport}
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
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button variant="primary" icon={primary?.icon ?? <NEW_GLYPHS.note size={16} aria-hidden="true" />}
                          onClick={() => (primary ? primary.onSelect() : actions.addItem(defaultNewType))}>
                          {primary?.label ?? t('notes:newMenu.note')}
                        </Button>
                        {canInvite && (
                          <Button variant="secondary" icon={<UserPlus aria-hidden="true" />} onClick={openInvite}>
                            {t('workspace.inviteSomeone')}
                          </Button>
                        )}
                      </div>
                    );
                  })() : undefined}
                >
                  {sharedView === 'trash' ? t('notes:empty.trash', { defaultValue: 'Trash is empty.' }) : t('workspace.welcomeBody')}
                </EmptyState>
              </div>
            )}
          </main>
        </div>

        {toast && <Snackbar tone={toast.tone} actionLabel={toast.actionLabel} onAction={toast.onAction}>{toast.text}</Snackbar>}
        {canEditRoom && templatesModal && (
          <Suspense fallback={null}>
            <TemplatesModal {...templates.pickerProps} mode={templatesModal.mode}
              initialFilter={templatesModal.mode === 'create' ? templatesModal.initialFilter : undefined} />
          </Suspense>
        )}
        {canEditRoom && fillModal && (
          <Suspense fallback={null}>
            <TemplateFillModal templateName={fillModal.template.title} mode={fillModal.mode}
              prompts={fillModal.prompts} onSubmit={templates.onSubmit} onCancel={templates.onCancel} />
          </Suspense>
        )}
        {tagPickerIds && (
          <TagPicker allTags={tagCounts.tags} selectedCount={tagPickerIds.length} selectedTagCounts={tagPickerCounts}
            onSelect={(tag) => actions.handleBulkTagChange(tagPickerIds, tag, 'add', () => setTagPickerIds(null))}
            onRemove={(tag) => actions.handleBulkTagChange(tagPickerIds, tag, 'remove', () => setTagPickerIds(null))}
            onClose={() => setTagPickerIds(null)} />
        )}
        {folderPickerIds && (
          <FolderPicker folders={folders} mode="note" currentFolderId={folderPickerCurrent} counts={folderCounts.counts}
            sortField="name" sortDir="asc" onReorderFolders={() => {}}
            onPick={(folderId) => { actions.handleMoveItemsToFolder(folderPickerIds, folderId); setFolderPickerIds(null); }}
            onCreateFolder={(name, parentId) => actions.handleCreateFolder(name, parentId, false)}
            onRenameFolder={(id, name) => { actions.handleRenameFolder(id, name); }}
            onClose={() => setFolderPickerIds(null)} />
        )}
        {folderDeleteConfirm && (
          <FolderDeleteConfirm
            folders={folders}
            id={folderDeleteConfirm.id}
            name={folderDeleteConfirm.name}
            onDelete={(withSubfolders) => { handleDeleteFolder(folderDeleteConfirm.id, withSubfolders); setFolderDeleteConfirm(null); }}
            onClose={() => setFolderDeleteConfirm(null)}
          />
        )}
        {trashConfirmIds && (
          <ConfirmModal
            title={t('common:actions.delete')} confirmLabel={t('notes:bulkTrash.confirm')} variant="warning"
            extra={{ label: t('shell:contextMenu.deleteForever'), onSelect: () => { const ids = trashConfirmIds; setTrashConfirmIds(null); setDeleteForeverConfirm({ ids }); } }}
            onConfirm={() => { actions.handleTrashItems(trashConfirmIds); setTrashConfirmIds(null); }}
            onClose={() => setTrashConfirmIds(null)}
          >
            {t('notes:bulkTrash.body', { count: trashConfirmIds.length }).replace(/<\/?highlight>/g, '')}
          </ConfirmModal>
        )}
        {deleteForeverConfirm && (
          <ConfirmModal
            title={t('workspace.deleteForeverTitle')} confirmLabel={t('shell:contextMenu.deleteForever')} variant="danger"
            onConfirm={() => actions.executeDeleteForever(deleteForeverConfirm.ids, deleteForeverConfirm.emptyTrash)}
            onClose={() => setDeleteForeverConfirm(null)}
          >
            {deleteForeverConfirm.emptyTrash
              ? t('workspace.emptyTrashBody', { count: deleteForeverConfirm.ids.length })
              : deleteForeverConfirm.ids.length === 1
                ? t('workspace.deleteForeverBody_one', { title: notesById.get(deleteForeverConfirm.ids[0]!)?.title || t('common:state.untitled') })
                : t('workspace.deleteForeverBody_other', { count: deleteForeverConfirm.ids.length })}
          </ConfirmModal>
        )}

        {inviteOpen && (
          <SharedSpaceInviteModal
            spaceName={space.name} spaceId={space.spaceId} selfDeviceId={session.device.deviceId}
            memberCount={groupedMemberCount} liveMode={liveMode} activeInvite={membersApi.activeInvite}
            pendingInvites={membersApi.pendingInvites} verifiedInvites={membersApi.verifiedInvites}
            availableSeatIds={membersApi.availableSeatIds} sasWords={sasWords} partnerAdmitted={membersApi.partnerAdmitted}
            onCreateInvite={membersApi.handleCreateInvite} onAdmitServerInvite={membersApi.handleAdmitServerInvite}
            onRevokeInvite={membersApi.handleRevokeInvite} onAdmitDemoPartner={membersApi.handleAdmitDemoPartner}
            onClose={() => setInviteOpen(false)}
          />
        )}

        {roomModalTab !== null && (
          <SharedSpacePeopleModal
            key={roomModalTab} initialTab={roomModalTab} browserAutofill={browserAutofill}
            autofill={autofill && phone ? {
              enabled: optedIn, ready: caughtUp,
              set: checked => onSummaryChange({ autofillDevice: checked ? session.device.deviceId : undefined }),
            } : undefined}
            spaceName={space.name} spaceIcon={syncedIcon ?? space.icon} selfDevice={session.device} selfRole={selfRole}
            members={status.members} memberDeviceGroups={membersApi.memberDeviceGroups} memberNames={memberNames}
            pendingInvites={membersApi.pendingInvites} verifiedInvites={membersApi.verifiedInvites}
            departedMembers={membersApi.activeDeparted} hiddenSections={hiddenSections} defaultView={defaultView}
            onRenameSpace={selfRole === 'owner' && !status.revoked ? (name) => writeSharedSpaceName(session.doc, name) : undefined}
            onChangeSpaceIcon={selfRole === 'owner' && !status.revoked ? (icon) => { writeSharedSpaceIcon(session.doc, icon); onSummaryChange({ icon }); } : undefined}
            onToggleSection={selfRole === 'owner' && !status.revoked ? (sec, vis) => { toggleSharedHiddenSection(session.doc, sec, vis); } : undefined}
            onChangeDefaultView={selfRole === 'owner' && !status.revoked ? (next) => { writeSharedDefaultView(session.doc, next); } : undefined}
            onRenameMember={!status.revoked ? membersApi.handleRenameMember : undefined}
            onAdmitServerInvite={canInvite ? membersApi.handleAdmitServerInvite : undefined}
            onRevokeInvite={canInvite ? membersApi.handleRevokeInvite : undefined}
            onRemoveMember={membersApi.handleRemoveMember}
            onInvite={canInvite ? () => { setRoomModalTab(null); setInviteOpen(true); } : undefined}
            onManageBrowsers={shellCommands?.openBrowserSettings ? () => { setRoomModalTab(null); shellCommands.openBrowserSettings?.(); } : undefined}
            onExport={handleExportSpace} onLeaveSpace={membersApi.handleLeaveSpace}
            onCloseSpace={membersApi.handleCloseSpace} onClose={() => setRoomModalTab(null)}
          />
        )}

        <SharedSpaceNinja
          open={ninja.ninjaOpen} onClose={ninja.closeNinja} session={session} spaceName={space.name}
          spaceIcon={syncedIcon ?? space.icon} readOnly={status.revoked} canInvite={canInvite}
          sharedView={sharedView} allowedViews={allowedViews} fallbackView={fallbackView}
          allNotes={allNotes} shownNotes={filteredNotes} trashedCount={trashedNotes.length}
          notesById={notesById} folders={folders} tagCounts={tagCounts} selectedId={activeNote?.id ?? null}
          activeNote={activeNote} recentIds={ninja.recentIds} searchInputRef={ninja.searchInputRef}
          folderFilter={folderFilter} tagFilter={tagFilter} exportsApi={exportsApi}
          onSelectView={selectSharedView} onRevealNote={ninja.revealSharedNote}
          onSelectTag={(tg) => runAfterDraftLeave(() => {
            if (sharedView === 'trash') setSharedView(fallbackView);
            setTagFilter(tg); setFolderFilter(null); setMobileOpen(false);
          })}
          onSelectFolder={(id) => runAfterDraftLeave(() => {
            if (sharedView === 'trash') setSharedView(fallbackView);
            setFolderFilter(id); setTagFilter(null); setMobileOpen(false);
          })}
          onClearFilters={ninja.clearSharedFilters} onSearchRun={ninja.handleNinjaSearchRun}
          onOpenPeople={openPeople} onOpenSettings={openSettings} onOpenInvite={openInvite}
          onExportSpace={handleExportSpace}
          onPickFiles={() => filePickerRef.current?.click()}
          onPinActiveNote={() => { if (activeNote && selectedId !== activeNote.id) setSelectedId(activeNote.id); }}
          onRequestEmptyTrash={() => setDeleteForeverConfirm({ ids: trashedNotes.map((n) => n.id), emptyTrash: true })}
          onOpenTagPicker={setTagPickerIds} onOpenFolderPicker={setFolderPickerIds}
          onRequestDeleteForever={(ids) => setDeleteForeverConfirm({ ids })}
          onExit={guardedExit} onOpenGenerator={onOpenGenerator} actions={actions}
          flashToast={flashToast} calendarPillar={calendarPillar} shellCommands={shellCommands}
        />
      </div>
    </SharedSpaceProviders>
  );
}

export default function SharedSpaceWorkspace({
  isPendingCreate = false, onSpaceCreated, ...props
}: SharedWorkspaceProps & {
  isPendingCreate?: boolean;
  onSpaceCreated?: () => void;
}) {
  const { space, onExit, onSummaryChange } = props;
  const { t } = useTranslation('collab');
  const { runtime, setupError, saveFailed, skipPersistRef, reloadRuntime } = useSharedSpaceRuntime({
    space,
    isPendingCreate,
    onSpaceCreated,
    onUpdateSummary: onSummaryChange,
  });

  if (setupError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-surface-0 p-6">
        <div className="max-w-md space-y-4">
          <Callout tone="danger" title={t('workspace.couldNotOpenTitle')}>
            {setupError}
          </Callout>
          <Button variant="secondary" icon={<ArrowLeft aria-hidden="true" />} onClick={onExit}>
            {t('upgrade.backToMySpaces')}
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
      key={runtime.session.doc.guid}
      {...props}
      runtime={runtime}
      saveFailed={saveFailed}
      skipPersistRef={skipPersistRef}
      onReloadRuntime={reloadRuntime}
    />
  );
}
