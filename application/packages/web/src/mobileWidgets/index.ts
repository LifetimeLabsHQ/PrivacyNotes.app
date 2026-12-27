import { useSyncExternalStore } from 'react';
import { totpLinkDigest as sha256HexSync } from '@notes/shared';
import { appLockDue, manualLockArmed } from '../appReLock';
import { isDiscreetAppIcon, type AppIconSelection } from '../appIcon';
import { checkInEntry, checkInStreak } from '../checkIn';
import { sortTasksDueFirst } from '../dashboard/dashboardLayout';
import type { LocalNote } from '../db';
import i18n from '../i18n';
import { resolvePrefs } from '../listPrefs';
import { createListeners } from '../listeners';
import { hasLiveSignIn } from '../liveSignIn';
import { subscribeNativeWindowFocus } from '../nativeWindowFocus';
import { deriveDisplayTitle, stripToPlainText } from '../notesViewUtils';
import { shiftDay } from '../schedule';
import { markWidgetWipePending } from '../signOutFinish';
import { extractAllTasks, type TaskItem } from '../tasks/extract';
import { standaloneOf } from '../tasks/standaloneProjection';
import { taskViews } from '../tasks/taskViews';
import { loadLocalSettings } from '../userSettings';
import { isUuid } from '../uuid';
import { mobileWidgetsAvailable, widgetEligible, widgetPinnedCandidate, type WidgetAccess } from './avail';
export { mobileWidgetsAvailable, widgetEligible, type WidgetAccess };
import { markWidgetClearPending, WIDGET_CLEAR_PENDING, WIDGET_CONTENT_EPOCH, WIDGET_OUTBOX_CLEAR_PENDING } from './keys';
import type { WidgetSession } from './native';

const ENABLED = 'privacynotes.widgetsContentEnabled';
const PINNED = 'privacynotes.widgetsPinnedNoteId';
const ACCOUNT = 'privacynotes.widgetAccountEpoch';
const preferences = createListeners();

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function enabled() {
  return mobileWidgetsAvailable() && read(ENABLED) === '1';
}

export function useWidgetPreferences() {
  const contentEnabled = useSyncExternalStore(preferences.subscribe, enabled);
  const pinnedNoteId = useSyncExternalStore(preferences.subscribe, () => mobileWidgetsAvailable() ? read(PINNED) : null);
  return { contentEnabled, pinnedNoteId };
}

export function setWidgetPreferences(contentEnabled: boolean, pinnedNoteId: string | null) {
  if (!mobileWidgetsAvailable()) return;
  if (contentEnabled) localStorage.setItem(ENABLED, '1');
  else localStorage.removeItem(ENABLED);
  if (pinnedNoteId) localStorage.setItem(PINNED, pinnedNoteId);
  else localStorage.removeItem(PINNED);
  if (!contentEnabled) void publishWidgetSnapshot(null);
  preferences.notify();
}

function epoch(key: string) {
  const existing = read(key);
  if (isUuid(existing)) return existing;
  const next = crypto.randomUUID();
  localStorage.setItem(key, next);
  return next;
}

export function widgetSession(): WidgetSession | null {
  if (!mobileWidgetsAvailable() || !hasLiveSignIn() || read(WIDGET_OUTBOX_CLEAR_PENDING)) return null;
  try { return { accountEpoch: epoch(ACCOUNT), contentEnabled: enabled() }; } catch { return null; }
}

export function widgetContentAvailable(appLockEnabled: boolean) {
  return enabled() && hasLiveSignIn() && !appLockEnabled && !manualLockArmed() && !appLockDue()
    && !read(WIDGET_OUTBOX_CLEAR_PENDING);
}

export function matchesWidgetEpochs(entry: { accountEpoch: string; contentEpoch?: string }) {
  return entry.accountEpoch === read(ACCOUNT) && !read(WIDGET_OUTBOX_CLEAR_PENDING) &&
    (entry.contentEpoch === undefined || (entry.contentEpoch === read(WIDGET_CONTENT_EPOCH) && !read(WIDGET_CLEAR_PENDING)));
}

let writes = Promise.resolve(true);
function enqueue(write: (native: typeof import('./native')) => Promise<boolean>) {
  writes = writes.then(async () => write(await import('./native'))).catch(() => false);
  return writes;
}

let generation = 0;
let lastSession: WidgetSession | null = null;
export function publishWidgetSession(session: WidgetSession | null) {
  if (!mobileWidgetsAvailable()) return Promise.resolve(true);
  if (session?.contentEnabled && read(WIDGET_CLEAR_PENDING)) void publishWidgetSnapshot(null);
  return enqueue(async native => {
    if (session && (!hasLiveSignIn() || !matchesWidgetEpochs(session) || session.contentEnabled !== enabled())) return false;
    if (session && lastSession?.accountEpoch === session.accountEpoch && lastSession.contentEnabled === session.contentEnabled) return true;
    await native.writeWidgetSession(session);
    lastSession = session;
    return true;
  });
}

export function publishWidgetSnapshot(snapshot: WidgetSnapshotPayload | null): Promise<boolean> {
  if (!mobileWidgetsAvailable()) return Promise.resolve(true);
  if (!snapshot) markWidgetClearPending();
  const current = ++generation;
  return enqueue(async native => {
    if (snapshot && (current !== generation || !matchesWidgetEpochs(snapshot) ||
      !widgetContentAvailable(loadLocalSettings().appLockEnabled))) return false;
    try {
      await native.setSnapshot(snapshot);
    } catch {
      // A failed replacement can leave a newly protected item on the launcher.
      if (snapshot && current === generation) {
        markWidgetClearPending();
        await native.setSnapshot(null);
      } else return false;
    }
    if (current === generation) localStorage.removeItem(WIDGET_CLEAR_PENDING);
    return true;
  });
}

export function clearWidgetDeviceState(): Promise<boolean> {
  if (!mobileWidgetsAvailable()) return Promise.resolve(true);
  markWidgetWipePending();
  ++generation;
  for (const key of [ACCOUNT, WIDGET_CONTENT_EPOCH, ENABLED, PINNED]) {
    try { localStorage.removeItem(key); } catch { /* check again after native cleanup */ }
  }
  preferences.notify();
  return enqueue(async native => {
    lastSession = null;
    await native.clearOutbox();
    for (const key of [ACCOUNT, WIDGET_CONTENT_EPOCH, ENABLED, PINNED, WIDGET_CLEAR_PENDING, WIDGET_OUTBOX_CLEAR_PENDING]) {
      localStorage.removeItem(key);
    }
    return true;
  });
}

export function onWidgetActivation(run: () => void) {
  const visible = () => { if (!document.hidden) run(); };
  const stop = subscribeNativeWindowFocus(run);
  window.addEventListener('pageshow', run);
  window.addEventListener('focus', run);
  document.addEventListener('visibilitychange', visible);
  return () => {
    stop?.();
    window.removeEventListener('pageshow', run);
    window.removeEventListener('focus', run);
    document.removeEventListener('visibilitychange', visible);
  };
}

/** Auth states that block vault access and must clear home-screen widgets and share catalog even with App Lock off. */
export function isBlockedWidgetAuth(status: string): boolean {
  return status === 'phrase_replaced' || status === 'device_limit_reached';
}

/** Clear widget snapshot, session, and share catalog on blocked auth transitions without wiping WidgetOutbox/. */
export function clearBlockedMobileSurfaces(): void {
  void publishWidgetSnapshot(null);
  void publishWidgetSession(null);
  void import('../shareCatalog').then((m) => m.publishShareCatalog(null)).catch(() => {});
}

export function watchWidgetClear(locked: () => boolean, clearSession?: () => boolean) {
  const retry = () => {
    if (locked() || read(WIDGET_CLEAR_PENDING)) void publishWidgetSnapshot(null);
    if (clearSession?.()) void publishWidgetSession(null);
  };
  retry();
  return onWidgetActivation(retry);
}

export function publishWidgetShortcuts(icon: AppIconSelection) {
  if (!mobileWidgetsAvailable()) return Promise.resolve(true);
  return enqueue(async native => {
    await native.setShortcuts(isDiscreetAppIcon(icon) ? [] : [
      { kind: 'note', title: i18n.t('shell:mobileWidgets.actionNewNote') },
      { kind: 'task', title: i18n.t('shell:mobileWidgets.actionNewTask') },
      { kind: 'journal', title: i18n.t('notes:newMenu.journal') },
      { kind: 'voice', title: i18n.t('shell:mobileWidgets.actionVoice') },
    ]);
    return true;
  });
}

export function widgetTaskOwner(n: LocalNote) {
  return n.type === 'task' || n.type === 'note' || n.type === 'journal' || n.type === 'event';
}

// The shared digest uses @noble/hashes/sha2.js synchronously so Dexie keeps the transaction live.
export function widgetLineHash(task: TaskItem) {
  return sha256HexSync(task.text.normalize('NFC').trim().replace(/\s+/g, ' ') + '\0' + (task.source?.spec ?? '')).slice(0, 12);
}

export function uniqueWidgetTask(owner: LocalNote, hash: string) {
  const matches = extractAllTasks([owner]).filter(task => !task.checked && widgetLineHash(task) === hash);
  return matches.length === 1 ? matches[0] : undefined;
}

function capped(text: string, maxBytes: number) {
  const bytes = new TextEncoder().encode(text.slice(0, maxBytes + 1));
  return new TextDecoder().decode(bytes.subarray(0, maxBytes), { stream: true });
}

function widgetTasks(access: WidgetAccess, owners: LocalNote[], today: string) {
  if (access.protectedViews.includes('tasks')) return null;
  const prefs = resolvePrefs(access.userSettings.listPrefs, 'tasks');
  const { rows } = taskViews(owners.filter(n => widgetTaskOwner(n) || n.type === 'taskGroup' || n.type === 'taskItem'),
    n => !widgetEligible(n, access), today, { ...prefs, showProtected: false });
  const due = rows.filter(r => !r.task.checked && !r.restricted && (r.period === 'overdue' || r.period === 'due'));
  const byTask = new Map(due.map(row => [row.task, row]));
  return sortTasksDueFirst(due.map(r => r.task)).slice(0, 8).map(task => {
    const { owner, period, title } = byTask.get(task)!;
    const overdue = period === 'overdue';
    const dueLabel = overdue ? task.reminder!.day : task.reminder?.time ?? i18n.t('shell:backfillPopover.today');
    const fields = { title: capped(title, 240), dueLabel: capped(dueLabel, 48), overdue, done: false };
    if (task.standalone) {
      const record = standaloneOf(owner);
      const canQuickComplete = owner.locked !== 1 && record.kind === 'task' && !record.value.steps?.some(step => !step.checked);
      return { ...fields, id: owner.id, kind: 'standalone' as const, occurrence: task.standalone.occurrence,
        expectedUpdatedAt: owner.updatedAt, canQuickComplete };
    }
    const lineHash = widgetLineHash(task);
    return { ...fields, kind: 'noteTask' as const, id: owner.id + ':' + lineHash, noteId: owner.id, lineHash,
      canQuickComplete: owner.locked !== 1 && !!uniqueWidgetTask(owner, lineHash) };
  });
}

export function buildWidgetSnapshot(access: WidgetAccess & {
  notes: LocalNote[]; taskOwners: LocalNote[]; isNoteLocked: (n: LocalNote) => boolean;
}, day: string) {
  if (!widgetContentAvailable(access.userSettings.appLockEnabled) || read(WIDGET_CLEAR_PENDING)) return null;
  const session = widgetSession();
  if (!session) return null;
  const pinnedId = read(PINNED);
  const pinned = access.notes.find(n => n.id === pinnedId && widgetPinnedCandidate(n, access));
  const journals = access.notes.filter(n => n.type === 'journal' && widgetEligible(n, access));
  const { run, week } = checkInStreak(journals, day, access.isNoteLocked);
  const moodFor = (d: string) => {
    const m = checkInEntry(journals, d)?.trackers?.mood;
    return typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= 10 ? m : null;
  };
  const weekMoods = Array.from({ length: 7 }, (_, i) => moodFor(shiftDay(day, i - 6)));
  const todayMood = weekMoods[6] ?? null;
  return {
    accountEpoch: session.accountEpoch, contentEpoch: epoch(WIDGET_CONTENT_EPOCH), updatedAt: Date.now(), day,
    streak: access.protectedViews.includes('journal') ? null : { days: run, week, weekMoods, todayMood },
    tasks: widgetTasks(access, access.taskOwners, day),
    pinnedNote: pinned ? { id: pinned.id, title: capped(deriveDisplayTitle(pinned), 240),
      excerpt: capped(stripToPlainText(pinned.body).trim(), 1200), updatedAt: pinned.updatedAt } : null,
  };
}

export type WidgetSnapshotPayload = NonNullable<ReturnType<typeof buildWidgetSnapshot>>;
