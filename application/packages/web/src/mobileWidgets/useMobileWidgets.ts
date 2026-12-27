import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppIcon } from '../appIcon';
import { appLockDue } from '../appReLock';
import { checkInEntry, reusableCheckInForDay } from '../checkIn';
import { db, type LocalNote } from '../db';
import i18n from '../i18n';
import { toLocalIso } from '../intlFormat';
import { useToday } from '../ListGroupHeader';
import { hasLiveSignIn, liveAccount } from '../liveSignIn';
import { newJournalTitle } from '../newItem';
import { createNote, updateNoteFrom } from '../notesRepo';
import { commitShare, committedShares, recordTaskShare, type ShareSource } from '../shareReceipts';
import type { SpaceId } from '../spaceIds';
import { toggleTaskInNote } from '../tasks/noteWrites';
import { literalNotes, splitTaskShare } from '../tasks/shareTask';
import { standaloneOf } from '../tasks/standaloneProjection';
import { changeTasks, createTasks, type TaskScope } from '../tasks/taskCommands';
import { TaskError } from '../tasks/taskError';
import {
  buildWidgetSnapshot, matchesWidgetEpochs, mobileWidgetsAvailable, onWidgetActivation,
  publishWidgetSession, publishWidgetShortcuts, publishWidgetSnapshot, uniqueWidgetTask,
  useWidgetPreferences, widgetContentAvailable, widgetEligible, widgetSession, widgetTaskOwner, type WidgetAccess,
} from './index';
import type { WidgetLaunchAction, WidgetOutboxEntry } from './native';

type DrainContext = WidgetAccess & {
  scope: TaskScope;
  activeSpace: SpaceId;
  spaceScope?: (row: LocalNote) => boolean;
  spaceFolderForNew: () => string | null | false;
  refresh: () => Promise<LocalNote[]>;
  scheduleSync: () => void;
};

type WidgetProps = DrainContext & {
  notes: LocalNote[];
  taskOwners: LocalNote[];
  localReadDone: boolean;
  firstSyncDone: boolean;
  tasksOpen?: boolean;
  isNoteLocked: (n: LocalNote) => boolean;
  launch: (action: WidgetLaunchAction) => void;
};

async function applyEntry(entry: WidgetOutboxEntry, source: ShareSource, context: DrainContext, live: () => boolean) {
  const { scope, userSettings: settings, activeSpace, spaceScope, spaceFolderForNew, protectedViews } = context;
  const eligible = (n: LocalNote) => widgetEligible(n, context) && (!spaceScope || spaceScope(n));
  const current = () => live() && matchesWidgetEpochs(entry) &&
    (entry.kind === 'blindDrop' || widgetContentAvailable(settings.appLockEnabled));
  const check = () => { if (!current()) throw new Error('widget_session_changed'); };
  const receipt = async ([row]: LocalNote[]) => {
    check();
    await recordTaskShare(source, row!.id);
    check();
  };
  if (entry.kind === 'blindDrop' && entry.target === 'task') {
    // scope.access() already gates while the Tasks section is shut; do not block permanently on protectedViews.
    if (!scope.access()) throw new TaskError('access');
    const { title, text } = splitTaskShare(entry, i18n.t('shell:mobileWidgets.actionNewTask'));
    const rows = await createTasks(scope, [{
      type: 'taskItem', id: crypto.randomUUID(), spaceId: activeSpace, title, notes: literalNotes(text),
    }], receipt);
    return rows[0]!.id;
  }
  if (entry.kind === 'taskComplete') {
    if (protectedViews.includes('tasks')) return null;
    if (entry.taskKind === 'standalone') {
      const row = await db.notes.get(entry.taskId);
      if (!row || row.type !== 'taskItem' || !eligible(row) || row.locked === 1 || row.updatedAt !== entry.expectedUpdatedAt) return null;
      const parsed = standaloneOf(row);
      if (parsed.kind !== 'task' || parsed.value.checked || parsed.value.occurrence !== entry.expectedOccurrence ||
        parsed.value.steps?.some(step => !step.checked)) return null;
      const { groupId, spaceId } = parsed.value;
      check();
      await changeTasks(scope, [row], { kind: 'complete' }, new Date(), async rows => {
        // Membership can change independently of the task revision. Refuse it inside the same transaction.
        if (groupId) {
          const group = await db.notes.get(groupId);
          if (!group || group.type !== 'taskGroup' || !eligible(group) || !scope.access()?.canRead(group)) throw new TaskError('access');
          const parent = standaloneOf(group);
          if (parent.kind !== 'group' || parent.value.spaceId !== spaceId) throw new TaskError('destination');
        }
        await receipt(rows);
      });
      return row.id;
    }
    return commitShare([source], async () => {
      const owner = await db.notes.get(entry.noteId);
      if (!owner || !widgetTaskOwner(owner) || owner.locked === 1 || !eligible(owner)) return null;
      const task = uniqueWidgetTask(owner, entry.lineHash);
      if (!task) return null;
      check();
      const written = await toggleTaskInNote(task, true, n => !eligible(n), settings.sinkCheckedTasks,
        settings.groupCheckedTasks, i18n.t('editor:completedTasks.title'), settings.taskDoneStamp);
      check();
      return written ? owner.id : null;
    });
  }

  return commitShare([source], async () => {
    check();
    if (entry.kind === 'blindDrop' && entry.target === 'note') {
      const folder = spaceFolderForNew();
      if (folder === false) throw new TaskError('destination');
      const note = await createNote(entry.title ?? '', entry.text, undefined, false, 'note', folder, { counted: false });
      check();
      return note.id;
    }
    if (entry.kind === 'mood' && protectedViews.includes('journal')) return null;
    const day = entry.kind === 'mood' ? entry.day : entry.journalDay;
    const rows = await db.notes.where('deleted').equals(0).toArray();
    check();
    const journals = rows.filter(n => n.type === 'journal' && eligible(n));
    const target = entry.kind === 'mood' ? checkInEntry(journals, day)
      : reusableCheckInForDay(journals, day, context.isItemProtected) ?? checkInEntry(journals, day);
    const body = entry.kind === 'blindDrop' ? [entry.title, entry.text].filter(Boolean).join('\n\n') : '';
    if (target && target.locked !== 1) {
      const written = await updateNoteFrom(target.id, n => {
        check();
        if (!eligible(n) || n.locked === 1 || !checkInEntry([n], day)) return null;
        return entry.kind === 'mood' ? { trackers: { ...n.trackers, mood: entry.value } }
          : { body: [n.body.trimEnd(), body].filter(Boolean).join('\n\n') };
      });
      check();
      return written ? target.id : null;
    }
    if (target && entry.kind === 'mood') return null;
    const folder = spaceFolderForNew();
    if (folder === false) throw new TaskError('destination');
    const trackers = { journalDate: day, ...(day < toLocalIso(new Date()) ? { backfilled: true } : {}),
      ...(entry.kind === 'mood' ? { mood: entry.value } : {}) };
    const note = await createNote(newJournalTitle(new Date(day + 'T12:00:00'), settings), body,
      undefined, false, 'journal', folder, { counted: false, trackers });
    check();
    return note.id;
  });
}

export async function drainWidgetOutbox(context: DrainContext, mounted: () => boolean) {
  const account = context.scope.owner;
  const live = () => mounted() && mobileWidgetsAvailable() && hasLiveSignIn() && liveAccount() === account && !appLockDue();
  if (!live() || context.sharedSpaceOnly) return;
  const native = await import('./native');
  const entries = await native.listOutbox();
  if (!live() || !entries.length) return;
  entries.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const receipts = await committedShares(account, entries.map(e => e.id));
  const blocked = new Set<string>();
  let changed = false;
  for (const [index, entry] of entries.entries()) {
    if (!live()) break;
    if (!receipts[index] && matchesWidgetEpochs(entry) &&
      (entry.kind === 'blindDrop' || widgetContentAvailable(context.userSettings.appLockEnabled))) {
      if (entry.kind === 'mood' && blocked.has(entry.day)) continue;
      try {
        const id = await applyEntry(entry, { account, id: entry.id }, context, live);
        if (id) changed = true;
      } catch (error) {
        if (entry.kind !== 'taskComplete' || !(error instanceof TaskError) || error.reason === 'quota') {
          if (entry.kind === 'mood') blocked.add(entry.day);
          continue;
        }
      }
    }
    if (!live()) break;
    await native.removeEntry(entry.id).catch(() => {});
  }
  if (changed && live()) {
    await context.refresh().catch(() => {});
    if (live()) context.scheduleSync();
  }
}

let drain = Promise.resolve();
function useMobileWidgets(props: WidgetProps) {
  // Revoke stale launch handlers and content epochs in the same commit as a lock or owner change.
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; });
  const { i18n: language } = useTranslation('shell');
  const { icon } = useAppIcon();
  const { contentEnabled, pinnedNoteId } = useWidgetPreferences();
  const day = useToday();
  const { localReadDone, firstSyncDone, tasksOpen, scope: { owner }, notes, taskOwners, userSettings, sharedSpaceOnly } = props;

  useLayoutEffect(() => {
    void publishWidgetShortcuts(icon);
  }, [icon, language.language]);

  useLayoutEffect(() => {
    if (!mobileWidgetsAvailable()) return;
    let active = true;
    const publish = async () => {
      const session = widgetSession();
      const sent = publishWidgetSession(session);
      if (!session || !widgetContentAvailable(userSettings.appLockEnabled)) {
        await publishWidgetSnapshot(null);
        return;
      }
      if (!firstSyncDone || !(await sent) || !active) return;
      await publishWidgetSnapshot(buildWidgetSnapshot(latest.current, day));
    };
    const run = () => { void publish().catch(() => { if (active) void publishWidgetSnapshot(null); }); };
    run();
    const stop = onWidgetActivation(run);
    return () => { active = false; stop(); };
  }, [firstSyncDone, owner, notes, taskOwners, userSettings, sharedSpaceOnly, day, contentEnabled, pinnedNoteId, language.language]);

  useLayoutEffect(() => {
    if (!localReadDone || !mobileWidgetsAvailable()) return;
    let active = true;
    const live = () => active && liveAccount() === owner && !appLockDue();
    const consume = async () => {
      const native = await import('./native');
      if (!live()) return;
      const action = await native.takeAction();
      if (action && live()) latest.current.launch(action);
    };
    const action = () => { void consume().catch(() => {}); };
    const stop = onWidgetActivation(action);
    window.addEventListener('pn-widget-action', action);
    action();
    return () => {
      active = false;
      stop();
      window.removeEventListener('pn-widget-action', action);
    };
  }, [localReadDone, owner]);

  useLayoutEffect(() => {
    if (!firstSyncDone || sharedSpaceOnly || !mobileWidgetsAvailable()) return;
    let active = true;
    const outbox = () => {
      drain = drain.then(() => {
        const context = latest.current;
        return drainWidgetOutbox(context, () => active && latest.current.activeSpace === context.activeSpace &&
          latest.current.protectedViews === context.protectedViews);
      }).catch(() => {});
    };
    const stop = onWidgetActivation(outbox);
    window.addEventListener('pn-widget-outbox', outbox);
    outbox();
    return () => {
      active = false;
      stop();
      window.removeEventListener('pn-widget-outbox', outbox);
    };
  }, [firstSyncDone, owner, sharedSpaceOnly, tasksOpen]);
}

export default function PhoneWidgets(props: WidgetProps) {
  useMobileWidgets(props);
  return null;
}
