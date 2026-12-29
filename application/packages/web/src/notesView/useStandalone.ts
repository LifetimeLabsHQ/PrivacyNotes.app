import { taskFailure } from '../tasks/taskError';
import { prefetchWhenOnline } from '../chunkLoad';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { AttachmentStore } from '../attachmentStore';
import type { TaskFilters, TaskView } from '../tasks/taskViews';
import type { LocalNote } from '../db';
import type { QuotaUsage } from '../devices/quota';
import type { TaskScope, TaskRequest } from '../tasks/taskCommands';
import type { CaptureContext, CaptureRequest } from '../tasks/taskCapture';
import type { TaskAction } from '../tasks/taskChanges';
import i18n from '../i18n';
import type { SelectionChange } from '../tasks/taskBatch';
import { isStandaloneType } from '../tasks/standaloneType';
import { isDemoMode, proUnlocked } from '../demo';
import type { Authed } from './shellTypes';
import type { useShellState, useSettingsState } from './useShellState';
import type { useSpacesState } from './useSpacesState';
import { askForRemindersOnce } from './useReminders';

type Inputs = {
  shell: ReturnType<typeof useShellState>;
  settingsBag: ReturnType<typeof useSettingsState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  viewQuota: QuotaUsage | null;
  auth: Authed;
  isNoteLocked: (row: LocalNote) => boolean;
  inheritedTags: () => string[];
  refresh: () => Promise<LocalNote[]>;
  scheduleSync: () => void;
  recordEdit: (id: string, before: LocalNote, nextBody: string) => void;
  revealNote: (n: LocalNote) => void;
  openHistory: (n: LocalNote) => void;
  requestPinGate: (run: () => Promise<void>, purpose: 'unlock' | 'protect' | 'unprotect') => void;
  gatedIdsKey: string;
  isItemProtected: (n: LocalNote) => boolean;
  attachmentStoreRef: RefObject<AttachmentStore | null>;
};

type Feedback = {
  moves?: import('../tasks/taskReschedule').BatchMove[]; skipped?: number;
  session: string; id: string; rows: LocalNote[]; operation?: string; kind?: TaskAction['kind']; list?: string;
};
type Pending = { owner: string; intent: 'add' | 'inbox' | 'list' | 'steps' } | null;
type Place = { view: TaskView; filters: TaskFilters; focus?: string; top: number; count: number };
export type TaskPort = ReturnType<typeof useStandalone>['taskPort'];

// One owner-bound entry point for the shell, including Ninja and Home.
// Callbacks re-read gates after loading a chunk or awaiting the service.
export function useStandalone(args: Inputs) {
  const {
    shell, settingsBag, spacesBag, viewQuota, auth, isNoteLocked, inheritedTags, refresh, scheduleSync, recordEdit,
    revealNote, requestPinGate, openHistory, gatedIdsKey, isItemProtected, attachmentStoreRef,
  } = args;
  const { unlockNote, setSelectedId, setDrawerOpen, setView, setShowUpgrade, flashToast,
    selectedTag, selectedFolder, setSelectedTag, setSelectedFolder } = shell;
  const { userSettings, protectedViews, shutViews, notes, listPrefs, showDoneTasks, handleListPrefsChange } = settingsBag;
  const { filterSpace, liveIds, storedSpaces, activeSpace, spacesOn, liveSpaces, spaceFolderList, spaceName } = spacesBag;
  const current = { auth, viewQuota, protectedViews, liveIds, spacesOn, isNoteLocked, shutViews, userSettings, storedSpaces, refresh, scheduleSync, recordEdit, revealNote };
  const openTasks = useRef(new Set<string>());
  const latest = useRef<typeof current | null>(null);
  const [feedback, setFeedback] = useState<Feedback>();
  const dismiss = useCallback(() => setFeedback(current => current?.id === feedback?.id ? undefined : current), [feedback?.id]);
  const [intent, setIntent] = useState<Pending>(null);
  useLayoutEffect(() => {
    latest.current = current;
    return () => { latest.current = null; };
  });
  const owner = auth.pubkey;
  const open = !shutViews.has('tasks');
  const writable = open;
  const active = shell.view === 'tasks';
  useEffect(() => {
    if (open) return prefetchWhenOnline(() => import('../tasks/offlineParts').then(m => m.loadTaskParts()), active ? 0 : 6000);
  }, [open, active]);
  // Keep navigation in the unlocked session. Return from a source to the
  // search, position and focus that opened it, independently in each space.
  const location = useRef<{ session: string; map: Map<string, Place> } | null>(null);
  const session = owner + '/' + open + '/' + gatedIdsKey;
  if (location.current?.session !== session) location.current = { session, map: new Map() };
  const memory = location.current.map;
  const key = filterSpace ?? '';
  const initialView = (): TaskView => memory.get(key)?.view ?? (isDemoMode() ? 'today' : 'all');
  const [activeView, setActiveView] = useState<TaskView>(initialView);
  const contextKey = owner + '/' + open + '/' + key;
  const [viewKey, setViewKey] = useState(contextKey);
  if (viewKey !== contextKey) {
    setViewKey(contextKey);
    setActiveView(initialView());
  }
  const reading: TaskScope = {
    owner,
    access() {
      const live = latest.current;
      if (!live || live.auth.pubkey !== owner ||
        live.auth.encryptionKey !== auth.encryptionKey) return;
      return {
        paid: proUnlocked(live.auth.isPro),
        stamp: live.userSettings.taskDoneStamp,
        quota: live.viewQuota, canRead: n => !live.isNoteLocked(n),
        folderSpace: id => live.storedSpaces.get(id),
      };
    },
  };
  const documentScope: TaskScope = reading;
  const scope: TaskScope = {
    ...documentScope,
    access: () => writable && !latest.current?.shutViews.has('tasks') ? documentScope.access() : undefined,
  };
  function context(): CaptureContext {
    return { current: activeSpace, tags: inheritedTags(),
      spaces: spacesOn ? liveSpaces : undefined,
      folders: spaceFolderList };
  }
  async function committed(rows: LocalNote[], before: LocalNote[] = []) {
    if (!scope.access()) return;
    for (const [i, row] of rows.entries()) {
      const old = before[i];
      if (old) latest.current?.recordEdit(row.id, old, row.body);
    }
    latest.current?.scheduleSync();
    await latest.current?.refresh();
  }
  function openView(next: TaskView, pending: Pending = null) {
    if (!scope.access()) return;
    setActiveView(next);
    shell.setTaskPage('rows');
    setIntent(pending);
    setSelectedId(null);
    setDrawerOpen(false);
    setView('tasks');
  }
  function begin(which: 'add' | 'inbox' | 'list') {
    openView(activeView, { owner, intent: which });
  }
  function inspect(row: LocalNote, steps = false) {
    if (!open || latest.current?.auth.pubkey !== owner) return;
    setIntent(steps ? { owner, intent: 'steps' } : null);
    setSelectedId(row.id);
    setDrawerOpen(false);
  }
  async function capture(request: CaptureRequest, reveal = false, receipt?: () => Promise<void>) {
    const { saveCapture } = await import('../tasks/taskCapture');
    const captured = await saveCapture(scope, context(), request, receipt);
    if (scope.access()?.paid && captured.some(row => row.taskAlertId)) askForRemindersOnce();
    await committed(captured);
    const row = captured.at(-1)!;
    if (scope.access()) setFeedback({ session, id: crypto.randomUUID(), rows: captured,
      list: request.target.kind === 'list' ? request.target.group.title : request.target.kind === 'new' ? request.target.title : undefined });
    if (reveal && scope.access()) latest.current?.revealNote(row);
    return captured;
  }
  async function text(input: string) {
    const { draftCapture } = await import('../tasks/taskCapture');
    const request = draftCapture(input, context(), !!scope.access()?.paid);
    return (await capture(request))[0]!;
  }
  async function change(rows: LocalNote[], action: TaskRequest, receipt?: () => Promise<void>) {
    const { changeTasks } = await import('../tasks/taskCommands');
    const result = await changeTasks(scope, rows, action, undefined, receipt);
    await committed(result.rows, result.before);
    if (scope.access()) setFeedback(action.kind === 'protect' ? undefined :
      { session, id: result.operation, operation: result.operation, rows: result.rows, kind: action.kind });
    if (action.kind === 'edit' && !('actions' in action) && action.reminder?.time &&
        scope.access()?.paid && result.rows.some(row => row.taskAlertId)) askForRemindersOnce();
    return result;
  }
  async function selection(ids: string[], action: SelectionChange, documents: (ids: string[]) => Promise<number>) {
    if (!notes.some(n => isStandaloneType(n.type) && ids.includes(n.id))) return documents(ids);
    try {
      const { changeSelection } = await import('../tasks/taskBatch');
      return await changeSelection({ scope, notes, change }, ids, action, documents);
    } catch (error) {
      flashToast(taskFailure(error, i18n.t));
      return undefined;
    }
  }
  async function duplicate(ids: string[], documents: (ids: string[]) => Promise<LocalNote | null | void>) {
    const selected = new Set(ids);
    const tasks = notes.filter(n => isStandaloneType(n.type) && selected.delete(n.id));
    if (!tasks.length) return documents(ids);
    try {
      const { duplicateTasks } = await import('../tasks/taskCommands');
      const copies = await duplicateTasks(scope, tasks, selected.size ? async () => { await documents([...selected]); } : undefined,
        name => i18n.t('settings:appearance.custom.copyName', { name }));
      await committed(copies);
      return copies[0];
    } catch (error) {
      flashToast(taskFailure(error, i18n.t));
      return null;
    }
  }
  function showMoves(moves: import('../tasks/taskReschedule').BatchMove[], skipped: number) {
    if (!scope.access()) return;
    if (!moves.length) return flashToast(i18n.t('shell:standalone.dueSkipped', { count: skipped }));
    setFeedback({ session, id: crypto.randomUUID(), rows: moves.map(m => m.after), moves, skipped });
  }
  async function undo(operation: string) {
    const result = await (await import('../tasks/taskCommands')).undoTasks(scope, operation);
    await committed(result.rows, result.before);
    return result;
  }
  function unlock(row: LocalNote, run?: () => Promise<void>, purpose: 'unlock' | 'protect' | 'unprotect' = 'unlock') {
    requestPinGate(async () => { unlockNote(row.id); await run?.(); }, purpose);
  }
  function canShare(spaceId: typeof activeSpace, folderId?: string) {
    const live = latest.current;
    return !!(live && scope.access() && !live.protectedViews.includes('tasks') &&
      (live.spacesOn ? live.liveIds.has(spaceId) : spaceId === 'personal') &&
      (!folderId || (proUnlocked(live.auth.isPro) && !live.protectedViews.includes('all') &&
        live.storedSpaces.get(folderId) === spaceId)));
  }
  const taskPort = { scope, documentScope, accessKey: gatedIdsKey, selection, duplicate, showMoves, canShare, openTasks: openTasks.current,
    setVisibleTasks: shell.setVisibleTasks,
    activeView, setActiveView, openView,
    page: shell.taskPage, setPage: shell.setTaskPage,
    browse: () => { shell.setTaskPage('sources'); setSelectedId(null); },
    controls: { selectedTag, selectedFolder, setSelectedTag, setSelectedFolder, setDrawerOpen },
    settings: { userSettings, listPrefs, showDoneTasks, handleListPrefsChange }, context, begin, inspect, capture, text, change, undo, committed, dismiss,
    feedback: writable && feedback?.session === session && !feedback.rows.some(isNoteLocked) ? feedback : null,
    place: memory.get(key), remember: (place: Place) => memory.set(key, place),
    close: () => { setIntent(null); setSelectedId(null); },
    protected: isItemProtected, pinTimeout: userSettings.pinTimeoutMinutes,
    notes, unlock, lock: shell.lockNote, gated: isNoteLocked, attachments: attachmentStoreRef,
    history: openHistory,
    backup: () => {
      shell.setSettingsCategory('backup');
      shell.setSettingsRow({ id: 'backup.manual', tab: 'manual' });
      shell.setShowSettings(true);
    },
    reveal: revealNote, spaceName: spaceName, showPro: !auth.isPro,
    upgrade: () => setShowUpgrade({ trigger: 'alerts' }), toast: flashToast,
    open, writable, intent: open && intent?.owner === owner ? intent.intent : null, clear: () => setIntent(null) };
  return { taskPort };
}
