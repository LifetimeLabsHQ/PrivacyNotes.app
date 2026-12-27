import { useRef, useCallback, useMemo, useEffect, type RefObject } from 'react';
import type { HealthAutoSyncState, HealthAutoSyncMode } from '../healthSyncSchedule';
import { restoreGateNow, useRestoreGate, wipeGenerationNow, hasPulledClean } from '../pullState';
import type { HealthMetricId } from '../healthSyncTypes';
import { appLockDue, reLockGeneration } from '../appReLock';
import { canUseHealthSync } from '../healthSyncRelease';
import { hasLiveSignIn, isLivePhrase, signedOutSince, signInStamp } from '../liveSignIn';
import { activeLocale } from '../languages';
import { inSpace, type SpaceId } from '../spaces';
import type { HealthSyncActions } from '../HealthSyncSection';
import { isLocalTruthOnly } from '../localOnly';
import { toLocalIso, journalDateOf } from '../notesViewUtils';
import type { QuotaUsage } from '../devices';
import type { LocalNote } from '../db';
import type { Authed } from './shellTypes';
import type { UserSettings } from '../userSettings';
import type { useCheckIn } from './useCheckIn';

/**
 * Phone Health Sync: the manual run, the automatic catch-up, and the quick refresh when today's entry opens.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useHealthSync(args: {
  checkInBag: ReturnType<typeof useCheckIn>;
  viewQuota: QuotaUsage | null;
  refresh: () => Promise<LocalNote[]>;
  patchLocal: (id: string, patch: Partial<LocalNote>, nextUpdatedAt: string, opts?: { edit?: false; }) => void;
  scheduleSync: () => void;
  auth: Authed;
  healthMountedRef: RefObject<boolean>;
  userSettingsRef: RefObject<UserSettings>;
  selectedIdRef: RefObject<string | null>;
  storedSpacesRef: RefObject<Map<string, SpaceId>>;
  openStatistics: (trackerId?: string) => void;
  selectedId: string | null;
}) {
  const {
    checkInBag, viewQuota, refresh, patchLocal, scheduleSync, auth, healthMountedRef, userSettingsRef, selectedIdRef,
    storedSpacesRef, openStatistics, selectedId,
  } = args;
  const { checkInQueue, checkInCreated, checkInNotesRef } = checkInBag;
  const viewQuotaRef = useRef(viewQuota);
  viewQuotaRef.current = viewQuota;
  const healthCallbacksRef = useRef({ refresh, patchLocal, scheduleSync });
  healthCallbacksRef.current = { refresh, patchLocal, scheduleSync };
  const autoHealthRef = useRef<HealthAutoSyncState>({ running: false, nextRetryAt: 0, lastTodayRefreshAt: 0 });
  const healthRestoreGate = useRestoreGate();

  const executeHealthSync = useCallback(async (params: {
    metrics: HealthMetricId[];
    fromDay: string;
    toDay: string;
    isBackfill: boolean;
    updateCursor?: boolean;
    takeOverDays?: readonly string[];
    signal?: AbortSignal;
    onProgress?: (p: import('../healthSyncEngine').HealthSyncProgress) => void;
  }) => {
    if (!canUseHealthSync() || appLockDue() || restoreGateNow() !== 'open' || !auth.encryptionKey || !hasLiveSignIn() || !isLivePhrase(auth.phrase)) {
      return { status: 'disabled' as const, daysUpdated: 0, daysCreated: 0, daysKept: 0, daysRead: 0, quotaStopped: false };
    }
    const stamp = signInStamp();
    const lock = reLockGeneration();
    const gen = wipeGenerationNow(); // Before the engine loads, so a wipe during that load is seen.
    const { runHealthSync } = await import('../healthSyncEngine');
    const { healthSyncOwner } = await import('../healthSyncPrefs');
    const isStillActive = () =>
      healthMountedRef.current
      && lock === reLockGeneration() && !appLockDue()
      && !signedOutSince(stamp)
      && healthSyncOwner() === auth.pubkey
      && isLivePhrase(auth.phrase)
      && wipeGenerationNow() === gen
      && restoreGateNow() === 'open';
    if (!isStillActive()) {
      return { status: 'cancelled' as const, daysUpdated: 0, daysCreated: 0, daysKept: 0, daysRead: 0, quotaStopped: false };
    }
    const keyCopy = new Uint8Array(auth.encryptionKey);
    const enqueueWrite = <T,>(fn: () => Promise<T>): Promise<T> => {
      const next = checkInQueue.current.then(fn, fn);
      checkInQueue.current = next.catch(() => {});
      return next;
    };
    try {
      const res = await runHealthSync({
        encryptionKey: keyCopy,
        metrics: params.metrics,
        fromDay: params.fromDay,
        toDay: params.toDay,
        locale: activeLocale(),
        titleFormat: userSettingsRef.current.journalTitleFormat,
        titleSuffix: userSettingsRef.current.journalTitleSuffix,
        titlePattern: userSettingsRef.current.journalTitlePattern,
        untitled: !userSettingsRef.current.dateTitleTypes.includes('journal'),
        maxNotes: viewQuotaRef.current?.maxNotes,
        selectedId: () => selectedIdRef.current,
        isPersonal: (n) => inSpace(n, 'personal', storedSpacesRef.current),
        isStillActive,
        enqueueWrite,
        onCreated: (day, id) => { checkInCreated.current.set(`personal\u0000${day}`, { id, folderId: null }); },
        onTombstoned: (day, id) => {
          const k = `personal\u0000${day}`;
          if (checkInCreated.current.get(k)?.id === id) checkInCreated.current.delete(k);
        },
        onChunkCommitted: async (batch) => {
          if (batch.created.length > 0 || batch.tombstoned.length > 0) {
            await healthCallbacksRef.current.refresh();
          } else {
            for (const u of batch.updated) {
              healthCallbacksRef.current.patchLocal(u.id, { trackers: u.trackers }, u.updatedAt, { edit: false });
            }
          }
        },
        onProgress: params.onProgress,
        signal: params.signal,
        isBackfill: params.isBackfill,
        updateCursor: params.updateCursor,
        takeOverDays: params.takeOverDays,
      });
      if (res.daysUpdated > 0 && isStillActive()) healthCallbacksRef.current.scheduleSync();
      return res;
    } finally {
      keyCopy.fill(0);
    }
  }, [auth.encryptionKey, auth.phrase, auth.pubkey]);

  const healthSyncActions = useMemo<HealthSyncActions | undefined>(
    () => (canUseHealthSync() ? { runManualSync: executeHealthSync, onOpenStats: () => openStatistics() } : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- openStatistics reads live state on click
    [executeHealthSync],
  );

  // Automatic catch-up on app open, foreground resume (`visibilitychange` +
  // `focus`), periodic foreground ticks (15 min), and fast today-only refreshes
  // when resuming or opening today's journal entry (2-min cooldown). Transient
  // errors (locked screen, busy, IO) back off 30s instead of locking out 15 min.
  // Timing rules: healthSyncSchedule.ts. The backoff is checked before the lazy import.
  const maybeRunAutoHealthSync = useCallback(async (mode: HealthAutoSyncMode) => {
    if (!canUseHealthSync() || healthRestoreGate !== 'open') return;
    const auto = autoHealthRef.current;
    if (document.hidden || auto.running || appLockDue()) return;
    if (!hasPulledClean() && !isLocalTruthOnly()) return;
    if (!auth.encryptionKey || !hasLiveSignIn() || !isLivePhrase(auth.phrase)) return;
    const now = Date.now();
    if (now < auto.nextRetryAt) return;
    // The engine loads here, before the lock, so the run's own import of it is already cached.
    const [{ planHealthAutoSync, settleHealthAutoSync }, { readHealthSyncPrefs }] = await Promise.all([
      import('../healthSyncSchedule'),
      import('../healthSyncPrefs'),
      import('../healthSyncEngine'),
    ]);
    if (document.hidden || appLockDue() || !healthMountedRef.current) return;
    const prefs = readHealthSyncPrefs();
    const plan = planHealthAutoSync(mode, now, toLocalIso(new Date()), prefs, auto);
    if (!plan) return;

    auto.running = true;
    try {
      const res = await executeHealthSync({
        metrics: prefs.metrics,
        fromDay: plan.fromDay,
        toDay: plan.toDay,
        isBackfill: false,
        updateCursor: plan.updateCursor,
      });
      settleHealthAutoSync(auto, res.status, Date.now());
    } finally {
      auto.running = false;
    }
  }, [auth.encryptionKey, auth.phrase, executeHealthSync, healthMountedRef, healthRestoreGate]);

  useEffect(() => {
    if (!canUseHealthSync() || healthRestoreGate !== 'open') return;
    const trigger = () => { if (!document.hidden) void maybeRunAutoHealthSync('catchup').catch(() => {}); };
    const timer = window.setTimeout(trigger, 1500);
    const interval = window.setInterval(trigger, 15 * 60 * 1000);
    document.addEventListener('visibilitychange', trigger);
    window.addEventListener('focus', trigger);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', trigger);
      window.removeEventListener('focus', trigger);
    };
  }, [healthRestoreGate, maybeRunAutoHealthSync]);

  // Opening today's journal entry triggers a fast today-only health refresh
  // (2-min cooldown) so daytime step/activity totals stay current without
  // waiting for an app restart.
  useEffect(() => {
    if (!canUseHealthSync() || healthRestoreGate !== 'open' || !selectedId) return;
    const open = checkInNotesRef.current.find((n) => n.id === selectedId);
    if (!open || open.type !== 'journal') return;
    if (journalDateOf(open) !== toLocalIso(new Date())) return;
    void maybeRunAutoHealthSync('today').catch(() => {});
  }, [selectedId, healthRestoreGate, maybeRunAutoHealthSync]);
  return { viewQuotaRef, healthSyncActions };
}
