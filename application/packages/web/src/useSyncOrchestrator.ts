import { wipeGeneration } from './lockWipe';
import { diagnosticWriter } from './syncDiagnostics';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { invalidateDeviceRegistration } from './authStorage';
import { listNotes } from './notesRepo';
import { db, type LocalNote } from './db';
import { sync, stillOpen, type NoteConflict, type PushHalt } from './sync';
import { announceBodyMerged, editorsLetMerge, hasPendingEditorSave, onBodyMergedElsewhere } from './editorMergeGuard';
import { consumeLastSyncTick, emitCustodialTick, emitProTick } from './devices';
import { hasSettingsPulled, loadLocalSettings, setPendingSettingsTick, settingsKeyEpoch, syncUserSettings, updateLocalSettings } from './userSettings';
import { appZoomSupported } from './appZoom';
import { manualLockArmed } from './appReLock';
import { hasLiveExtensionKeys } from './extensionKeys';
import { cachedPinCredential, syncPinCache } from './pin';
import { saveHeldPinRehash, syncPinWrap } from './pinRecovery';
import { hasLiveSignIn, isLivePhrase, signInStamp, signedOutSince, type SignInStamp } from './liveSignIn';
import { mfaChangeChallengeId } from './mfaStep';
import { isDemoMode } from './demo';
import { clearNeverSynced, isLocalOnly, isLocalTruthOnly } from './localOnly';
import { isServerWriteBlocked } from './syncPause';
import { ninjaKeySupported, QUICK_NOTES_ADDED_EVENT } from './ninjaShortcut';
import { sweepLocalOnlyBlobGC } from './imageGC';
import { pullOpensTrashPurge } from './trashPurge';
import { markPulledClean, wipeGenerationNow } from './pullState';
import { perfSpan } from './perf';
import { beginSyncPass } from './syncingStore';
import { recordSyncPass } from './syncLog';
import { classifyPushFailure, recordPassPushFailures } from './pushFailures';
import { openEditorBody, reconcileFlushStash } from './flushStash';
import { shouldRunHiddenTraySync } from './syncOrchestrator/cadence';
import { forkStaleEditorCopy, resolveQueuedConflict } from './syncOrchestrator/conflicts';
import { seedWelcomeNoteIfNeeded, syncRemotePinAutofill } from './syncOrchestrator/postSettingsPass';
import { runPostPullMaintenance } from './syncOrchestrator/postPullMaintenance';
import { refreshPostSyncAccountState } from './syncOrchestrator/accountReads';
import { handleSyncPassError, syncMfaSession } from './syncOrchestrator/syncErrorHandler';
import type { SyncOrchestratorProps } from './syncOrchestrator/types';
import { registerDevSync } from './devInspect';

export { HIDDEN_TRAY_IDLE_MS, HIDDEN_TRAY_PAUSE_AFTER_MS, HIDDEN_TRAY_SLOW_AFTER_MS, HIDDEN_TRAY_SYNC_MS, OWN_STORAGE_RETRY_MS, pendingBlobRetryMs, shouldRunHiddenTraySync } from './syncOrchestrator/cadence';
export { forkConflictCopy } from './syncOrchestrator/conflicts';

export function useSyncOrchestrator({
  auth,
  supabase,
  forceSignOut,
  setUserSettings,
  setNotes,
  flushEditingBodyRef,
  imageStoreRef,
  attachmentStoreRef,
  selectedId,
  editingBodyRef,
  setEditorRevision,
  keepFocusOnRemount,
  isNoteLocked,
  gateCopy,
  onNotesLoaded,
}: SyncOrchestratorProps) {
  const [quotaExceeded, setQuotaExceededState] = useState(false);
  /** Which quota triggered the banner: byte storage (default) or live item count. */
  const [quotaRefusedReason, setQuotaRefusedReason] = useState<'storage' | 'noteCount'>('storage');
  const setQuotaExceeded = useCallback<Dispatch<SetStateAction<boolean>>>((value) => {
    setQuotaExceededState(value);
    if (value === true) setQuotaRefusedReason('storage');
  }, []);
  /** ISO timestamp of when the user first exceeded quota (from server). */
  const [quotaExceededSince, setQuotaExceededSince] = useState<string | null>(null);
  const quotaExceededRef = useRef(false);
  quotaExceededRef.current = quotaExceeded;
  const [sessionExpired, setSessionExpired] = useState(false);
  const sessionExpiredRef = useRef(false);
  sessionExpiredRef.current = sessionExpired;
  /** Per-sync-pass push-error tracking for the dismissable banner. Cleared
   * at the start of each `runSync` and populated by the `onPushError`
   * callback. Size rejections stay out of it: the banner's "retries
   * automatically" is false for them, so they surface through
   * pushFailures.ts (pill, ID & Sync list, editor bar) instead. See gap #4. */
  const [pushErrors, setPushErrors] = useState<{ count: number; lastMessage: string } | null>(null);
  /** Fingerprint of dismissed push errors. When the user dismisses,
   *  we store `count:lastMessage`. Banner stays hidden until the
   *  error signature changes (different note fails, or count changes).
   *  See gap #42. */
  const pushErrorsDismissedKey = useRef<string | null>(null);
  /** Queue of note conflicts that couldn't be auto-merged. Shown one
   *  at a time via ConflictModal. */
  const [conflictQueue, setConflictQueue] = useState<NoteConflict[]>([]);
  /** Shared enqueue behavior for any sync pass that surfaces a conflict -
   *  runSync's own pass and MoveBanner's pre-move sync both feed the
   *  same queue so ConflictModal is the one place conflicts get resolved. */
  const enqueueConflict = useCallback((conflict: NoteConflict) => {
    setConflictQueue((q) => {
      // Dedupe by noteId - don't queue the same note twice.
      if (q.some((c) => c.noteId === conflict.noteId)) return q;
      return [...q, conflict];
    });
  }, []);
  /** The queue as the last render held it, for the pruning after a pass. */
  const conflictQueueRef = useRef(conflictQueue);
  conflictQueueRef.current = conflictQueue;
  /** Whether a pass may merge a note's body line by line: never while an
   *  editor may still change it (typing buffered here or still in its
   *  debounce, or the note open in another tab), so a merge never lands
   *  under text about to be saved over it. */
  const mayMergeBody = useCallback(
    (noteId: string) => !editingBodyRef.current.has(noteId) && editorsLetMerge(noteId),
    [editingBodyRef],
  );
  /** Set when any storage subscription is past_due (card failed).
   *  Surfaces a "your card needs updating" banner. See gap #38. */
  const [storagePastDue, setStoragePastDue] = useState(false);
  const storagePastDueRef = useRef(false);
  storagePastDueRef.current = storagePastDue;
  const [storagePastDueDismissed, setStoragePastDueDismissed] = useState(false);
  const lastFallbackQuotaRef = useRef<{ pubkey: string; at: number } | null>(null);
  const lastFallbackSubRef = useRef<{ pubkey: string; at: number } | null>(null);
  // "New vault created" notice for the sign-in-with-existing-phrase
  // path when the server has no data for the derived pubkey.
  const [freshVaultNotice, setFreshVaultNotice] = useState(false);
  /** True once a pass in this app session ran, finished its notes pull, and
   *  read the settings from the server. The trash auto-purge waits for it. */
  const [trashPurgeReady, setTrashPurgeReady] = useState(false);
  // Monotonic counter bumped on every local settings mutation.
  // runSync snapshots it before calling syncUserSettings and skips
  // the setUserSettings write if it changed mid-flight (GitHub #71).
  const settingsGenRef = useRef(0);
  const quotaRef = useRef<{ usedBytes: number; maxBytes: number } | null>(null);
  // Cooldown gate for the post-sync pending-blob retry - see PENDING_BLOB_RETRY_MS.
  const lastPendingBlobRetryRef = useRef(0);
  /** Trailing-edge queue so an edit, focus, or extension adoption that lands
   *  mid-pass runs one follow-up pass right away instead of waiting 30s. */
  const syncInFlightRef = useRef(false);
  const syncQueuedRef = useRef(false);
  const lastSyncAtRef = useRef(0);
  const hasPairedExtensionRef = useRef<{ pubkey: string; paired: boolean } | null>(null);
  const lastTrayActivityAtRef = useRef(Date.now());
  const pulseRef = useRef<'visible' | 'hidden' | null>(null);
  const dismissedMfaRef = useRef<{ identity: string; pubkey: string; deviceId: string; stamp: SignInStamp; deferTimer: boolean } | null>(null);
  const retriedChallengeRef = useRef(0);
  const runSyncRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  /** Note ids whose conflict decision is in flight - see resolveConflict. */
  const resolvingConflictsRef = useRef<Set<string>>(new Set());
  // Mirror of the selectedId prop for runSync, whose deps deliberately
  // exclude it: adding it would re-create runSync (and re-register the
  // poller) on every note switch. resolveConflict keeps using the prop
  // directly - it lists selectedId in its deps and stays fresh that way.
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const onNotesLoadedRef = useRef(onNotesLoaded);
  onNotesLoadedRef.current = onNotesLoaded;

  const refresh = useCallback(async () => {
    const end = perfSpan('refresh');
    const all = await listNotes();
    onNotesLoadedRef.current?.(all);
    // The search index follows the notes STATE (useSearchIndexSync in
    // NotesView), not this refresh: local mutations (create, rename,
    // per-keystroke saves) update state without any refresh, and an
    // index rebuilt only here missed them until the next tab focus.
    setNotes(all);
    end();
    return all;
  }, []);

  /**
   * Incremental post-sync state update for small passes (<= 500 touched ids):
   * reads and unseals only those rows via `bulkGet` instead of re-reading and
   * unsealing all 200k rows from IndexedDB after a 1-note edit or pull.
   */
  const patchNotes = useCallback(async (ids: readonly string[]): Promise<LocalNote[]> => {
    const uniqueIds = Array.from(new Set(ids));
    const freshRows = await db.notes.bulkGet(uniqueIds);
    const byId = new Map<string, LocalNote | null>();
    const liveFresh: LocalNote[] = [];
    for (let i = 0; i < uniqueIds.length; i++) {
      const row = freshRows[i];
      if (row && row.deleted === 0) {
        byId.set(uniqueIds[i]!, row);
        liveFresh.push(row);
      } else {
        byId.set(uniqueIds[i]!, null);
      }
    }
    setNotes((prev) => {
      const seen = new Set<string>();
      const next: LocalNote[] = [];
      let orderDirty = false;
      for (let i = 0; i < prev.length; i++) {
        const cur = prev[i]!;
        if (byId.has(cur.id)) {
          seen.add(cur.id);
          const updated = byId.get(cur.id);
          if (updated) {
            if (updated.updatedAt !== cur.updatedAt) orderDirty = true;
            next.push(updated);
          }
        } else {
          next.push(cur);
        }
      }
      for (const [id, row] of byId) {
        if (row && !seen.has(id)) {
          next.push(row);
          orderDirty = true;
        }
      }
      if (orderDirty) {
        next.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
      }
      onNotesLoadedRef.current?.(next);
      return next;
    });
    return liveFresh;
  }, [setNotes]);

  // The Ninja box's quick notes (#694 request 2): at every unlock keep the
  // inbox public key for the next lock, then add the notes the box sealed
  // while the app was locked. Desktop only, where the box exists.
  useEffect(() => {
    if (!ninjaKeySupported() || isDemoMode()) return;
    const signedInAt = signInStamp();
    const current = () => hasLiveSignIn() && !signedOutSince(signedInAt);
    void import('./quickNoteQueue')
      .then(async (q) => {
        await q.rememberInboxKey(auth.pubkey, auth.phrase);
        const made = await q.adoptQuickNotes(auth.pubkey, auth.phrase, current);
        if (!made.length || !current()) return;
        await refresh();
        window.dispatchEvent(new CustomEvent(QUICK_NOTES_ADDED_EVENT, { detail: made }));
      })
      .catch((err) => console.warn('[quickNote] unlock pass failed:', err instanceof Error ? err.message : 'unknown'));
  }, [auth.pubkey, auth.phrase, refresh]);

  /**
   * An open editor's save was refused: its row holds a version that arrived
   * after the editor loaded (#497). Keep the editor's text as a copy, the
   * same copy "Keep both" makes, then remount the editor on the row, so it
   * shows the version the row holds. Resolves with the copy, or null when
   * the editor held nothing the row does not supersede, and says whether the
   * open editor was remounted.
   */
  const keepStaleEditorText = useCallback(async (row: LocalNote, body: string | null): Promise<{ copy: LocalNote | null; remounted: boolean }> => {
    let copy: LocalNote | null = null;
    if (body !== null) {
      copy = await forkStaleEditorCopy(row, (row.title || 'Untitled') + ' (conflict)', body);
      // Gated by the source's identity, like the Keep both copy: a note
      // protected in this unlock window is gated by its id, which the copy
      // does not carry.
      if (isNoteLocked({ ...row, pinProtected: copy.pinProtected })) gateCopy(copy.id);
    }
    // Reload state before the remount, so the new editor mounts on the row.
    // The copy exists by now, so a failed reload must not lose its id.
    try {
      await refresh();
    } catch (err) {
      console.error('[edit] reload after a stale save failed', err);
    }
    if (selectedIdRef.current !== row.id) return { copy, remounted: false };
    editingBodyRef.current.delete(row.id);
    setEditorRevision((r) => r + 1);
    return { copy, remounted: true };
  }, [refresh, isNoteLocked, gateCopy, editingBodyRef, setEditorRevision]);

  // Typing defers a remount to the next pass. Concurrent refreshes of the same
  // note must not remount it twice.
  const showLaterRef = useRef(new Set<string>());
  const showingRef = useRef(new Set<string>());
  // A line merge needs a list refresh. A completed pass already has the row.
  const showRowIfIdle = useCallback(async (noteId: string, refreshed?: LocalNote) => {
    const busy = () => editingBodyRef.current.has(noteId) || hasPendingEditorSave(noteId);
    if (busy()) {
      // A merge notification still needs to update other panes. A pass
      // that already published this editor's own save needs no retry.
      if (!refreshed || refreshed.body !== openEditorBody(noteId)) showLaterRef.current.add(noteId);
      return;
    }
    if (showingRef.current.has(noteId)) return;
    showingRef.current.add(noteId);
    showLaterRef.current.delete(noteId);
    try {
      let after = refreshed;
      if (!after) {
        const signedInAt = signInStamp();
        const rows = await refresh();
        if (signedOutSince(signedInAt)) return;
        after = rows.find((n) => n.id === noteId);
      }
      if (busy()) {
        showLaterRef.current.add(noteId);
        return;
      }
      if (noteId !== selectedIdRef.current) return;
      // A drawing can save while unfocused. Remounting on its own save
      // would interrupt the next stroke.
      const shown = openEditorBody(noteId);
      if (!after || shown === undefined || after.body === shown) return;
      keepFocusOnRemount();
      setEditorRevision((r) => r + 1);
    } finally {
      showingRef.current.delete(noteId);
    }
  }, [refresh, editingBodyRef, keepFocusOnRemount, setEditorRevision]);
  /** A line merge this tab landed: other tabs, and this tab's own open editor
   *  at once rather than at the end of the pass. */
  // Through a ref: runSync and the poller keep their dependency lists short
  // on purpose (see selectedIdRef), and the props this reads may not be stable.
  const showRowIfIdleRef = useRef(showRowIfIdle);
  showRowIfIdleRef.current = showRowIfIdle;
  const onBodyMerged = useCallback((noteId: string) => {
    announceBodyMerged(noteId);
    void showRowIfIdleRef.current(noteId);
  }, []);
  useEffect(() => onBodyMergedElsewhere((noteId) => void showRowIfIdleRef.current(noteId)), []);

  const runSync = useCallback(async () => {
    const pulse = pulseRef.current;
    pulseRef.current = null;
    const hiddenPulse = pulse === 'hidden';
    if (isDemoMode() || isLocalOnly()) return;
    if (!navigator.onLine) return;
    // A pass belongs to the live sign-in. One that would start after a
    // sign-out began, while this view stays mounted for the sign-out's
    // flush, does not start, and `signedInAt` lets one already running stop
    // before it writes a PIN or the phrase back (liveSignIn.ts).
    if (!hasLiveSignIn()) return;
    if (syncInFlightRef.current) {
      syncQueuedRef.current = true;
      return;
    }
    syncInFlightRef.current = true;
    syncQueuedRef.current = false;
    const signedInAt = signInStamp();
    const tickPhrase = auth.phrase;
    const locks = wipeGeneration();
    const reportFailures = diagnosticWriter(recordPassPushFailures, auth.pubkey);
    const reportPass = diagnosticWriter(recordSyncPass, auth.pubkey);
    const liveNow = () => hasLiveSignIn() && !signedOutSince(signedInAt) && isLivePhrase(tickPhrase);
    // Defense-in-depth: if a registered never-synced vault (e.g. Pro without
    // Sync) reaches an active sync pass, flush any 24h-queued local-only blob
    // deletions and clear neverSynced before pushing anything to our servers.
    if (!isServerWriteBlocked() && isLocalTruthOnly()) {
      await sweepLocalOnlyBlobGC(Date.now(), 0).catch(() => {});
      await clearNeverSynced();
    }
    // Flush any in-flight body edits into React state so the sync
    // picks up the latest content and dirty flags are correct.
    flushEditingBodyRef.current();
    const endPass = perfSpan('syncPass');
    const endSyncing = beginSyncPass();
    // Per-pass error accumulator for the banner. The callback below feeds
    // it from sync.ts.
    let passErrors: { count: number; lastMessage: string } | null = null;
    // Every failure of this pass by note id, for pushFailures.ts. Recorded
    // only after a pass that ran: a skipped pass attempted nothing, so its
    // empty list says nothing about the notes that failed last time. A pass
    // whose push halted hands its halt along, for the same reason.
    const passFailures: Array<{ id: string; message: string }> = [];
    let passRan = false;
    let passHalt: PushHalt | null = null;
    const onPushError = (id: string, message: string) => {
      passFailures.push({ id, message });
      // An RLS rejection means this session's pubkey link is broken
      // server-side; retrying the push can never succeed. Invalidate
      // the registration throttle so the next boot re-runs the full
      // link + register handshake instead of fast-booting back into
      // the same broken session for up to 24 h.
      if (message.includes('row-level security')) {
        invalidateDeviceRegistration();
      }
      // A size rejection has its own surfaces and no retry that can
      // succeed, so it never reaches the banner's "retries automatically".
      if (classifyPushFailure(message) === 'too_large') return;
      passErrors = {
        count: (passErrors?.count ?? 0) + 1,
        lastMessage: message,
      };
    };
    // Capture BEFORE sync writes lastSync - the welcome-note seed
    // guard uses this to distinguish genuinely-new users from existing
    // ones. Without this, the first sync's own lastSync write fools
    // the guard into thinking the user has synced before.
    const hadSyncedBefore = (localStorage.getItem('privacynotes.lastSync') ?? '1970') > '1970';
    try {
      // Show batches while the list is empty. Otherwise a mid-pull index
      // rebuild competes with decryption and the final refresh covers the changes.
      const localCount = await db.notes.count();
      const onBatch = localCount === 0 ? refresh : undefined;
      const passStartedAt = Date.now();
      // Captured before the pass: a wipe that lands while it runs makes its
      // pull stale, and the mark below is then refused (pullState.ts).
      const wipeGen = wipeGenerationNow();
      const syncResult = await sync(supabase, auth.pubkey, auth.encryptionKey, auth.deviceId, onBatch, onPushError, enqueueConflict, { wantCustodial: auth.isCustodial === true, mayMergeBody, onBodyMerged });
      const tick = syncResult.ran ? consumeLastSyncTick(auth.pubkey) : null;
      if (!liveNow()) return;
      passRan = syncResult.ran;
      passHalt = syncResult.halted ?? null;
      // A note the server refused on the storage limit shows the banner and
      // the pass goes on: the sweep below is what removes deleted files from
      // Storage, and the quota read is what lifts the banner (beta #204 item 1).
      const refusedOnQuota = syncResult.quotaRefused === true;
      if (refusedOnQuota) {
        setQuotaExceededState(true);
        setQuotaRefusedReason(syncResult.quotaRefusedReason ?? 'storage');
      }
      if (tick) {
        hasPairedExtensionRef.current = {
          pubkey: auth.pubkey,
          paired: tick.data.ext_sig.length > 0 || tick.data.inbox_count > 0,
        };
        if (tick.data.inbox_count > 0) lastTrayActivityAtRef.current = Date.now();
        emitProTick({
          pubkey: auth.pubkey,
          isPro: tick.data.is_pro,
          early: tick.data.pro_early,
        });
        if (tick.wantCustodial) {
          emitCustodialTick({
            pubkey: auth.pubkey,
            id: tick.data.custodial_release_id,
            until: tick.data.custodial_release_wait_until,
          });
        }
      }
      // Feed the sync activity log (syncLog.ts). Skipped passes (demo,
      // floor, pause, mutex) report ran: false and are non-events.
      if (syncResult.ran) {
        // `pushed` counts the rows the server accepted. A note that failed
        // with a reason of its own reads as failed; the rows a halted push
        // left behind travel in `halted`, so neither ever reads as "up".
        reportPass({
          at: passStartedAt,
          ms: Date.now() - passStartedAt,
          ok: syncResult.pullOk,
          up: syncResult.pushed ?? 0,
          down: syncResult.pulled ?? 0,
          failed: new Set(passFailures.map((f) => f.id)).size,
          ...(syncResult.halted ? { halted: syncResult.halted } : {}),
        });
      }
      // A pass that actually ran proves the session carries this vault's
      // claim again (the gate is the first thing sync() checks), so the
      // re-auth modal must come back down. Without this the flag was
      // write-once: a transient claim gap during a background re-mint
      // latched the modal for the life of the mount, and its only button
      // signs the user out. Mirrors how auth.tsx clears revalidationExpired
      // on any successful re-auth. A mutex-skipped pass proves nothing.
      if (syncResult.ran) setSessionExpired(false);
      // Sync the user_settings blob right after notes. Order matters:
      // notes first so the user's newest edits land fastest, settings
      // second so a favorites toggle doesn't block a note upload.
      const settingsGen = settingsGenRef.current;
      const settingsPass = { readServer: false, serverRow: false };
      // A sign-out during the notes pull ends the pass here, before the
      // settings sync could write the cache back; one during the settings
      // sync is caught by the stamp it is handed.
      if (signedOutSince(signedInAt)) return;
      if (!liveNow()) return;
      const beforePin = cachedPinCredential();
      setPendingSettingsTick(
        tick
          ? { pubkey: auth.pubkey, nonce: tick.data.settings_nonce, keyEpoch: tick.data.settings_key_epoch }
          : null,
      );
      let merged = await syncUserSettings(supabase, auth.pubkey, auth.encryptionKey, settingsPass, signedInAt);
      // A sign-out that began during this pass, here or in another tab, has
      // wiped the PIN cache, the PIN wrap and the phrase. Everything below
      // would read the emptied device as one with no door and write those
      // credentials back, so a pass that outlives its session stops here.
      if (signedOutSince(signedInAt)) return;
      if (!liveNow()) return;
      // Clear the dismissal only after settings finish and an MFA-enforced
      // server path accepted this session (not a quiet fallback with zero rows).
      if (
        syncResult.ran &&
        syncResult.pullOk &&
        (tick !== null || (syncResult.pulled ?? 0) > 0 || (syncResult.pushed ?? 0) > 0 || settingsPass.serverRow)
      ) {
        dismissedMfaRef.current = null;
      }
      syncPinCache(merged);

      syncRemotePinAutofill({ auth, settingsPass, signedInAt, beforePin, merged });

      // Carries the account's PIN wrap onto this device, and off it again
      // when the account no longer has one. The phrase goes with it so a
      // device the removal leaves with no door can put it back at rest.
      await syncPinWrap(merged, auth.phrase, settingsKeyEpoch());
      // A legacy PIN hash a check upgraded in memory is saved only now, once
      // this pass has read the account's row: the next pass pushes it.
      if (settingsPass.readServer && !signedOutSince(signedInAt)) merged = saveHeldPinRehash(signedInAt) ?? merged;

      let effective = await seedWelcomeNoteIfNeeded({
        auth, supabase, syncResult, merged, hadSyncedBefore, signedInAt,
        onPushError, mayMergeBody, onBodyMerged, setFreshVaultNotice,
      });
      // Stamping before the first settings pull could push device defaults
      // over the account's folders. If a local edit changed the generation
      // during sync, defer the stamps until the next pass.
      if (
        (!effective.firstSeenAt || !effective.launchFirstSeenAt) &&
        settingsGenRef.current === settingsGen &&
        hasSettingsPulled()
      ) {
        const stampedAt = new Date().toISOString();
        effective = updateLocalSettings((prev) =>
          prev.firstSeenAt && prev.launchFirstSeenAt
            ? prev
            : {
                ...prev,
                firstSeenAt: prev.firstSeenAt ?? stampedAt,
                launchFirstSeenAt: prev.launchFirstSeenAt ?? stampedAt,
              },
        );
      }
      // Only apply the sync result if no local settings mutation happened
      // while the async sync was in-flight. A stale result would briefly
      // revert the optimistic UI state, causing a visible flicker
      // (e.g. auto-delete toggle snapping back, GitHub #71).
      if (settingsGenRef.current === settingsGen) {
        // syncUserSettings re-parses localStorage, so `effective` is a
        // FRESH object every pass even when nothing changed - handing it
        // to React re-rendered the whole tree on every idle 30 s tick
        // (#141). Keep the previous reference when the content is
        // identical so React bails out of the re-render.
        setUserSettings((prev) =>
          JSON.stringify(prev) === JSON.stringify(effective) ? prev : effective,
        );
      }
      // Only a pass that read the settings from the server this time opens
      // the purge: its day count must be the account's, not a cached one
      // left by an earlier pass (trashPurge.ts).
      if (pullOpensTrashPurge(syncResult, settingsPass.readServer)) setTrashPurgeReady(true);
      if (pullOpensTrashPurge(syncResult, settingsPass.readServer)) markPulledClean(wipeGen);
      // Skip the vault-sized rebuild when the pass moved nothing: at a
      // few thousand notes refresh() costs ~300 ms of main-thread work,
      // and the 30 s poller was paying it on every idle tick (#130).
      // A mutex-skipped pass (ran: false) proves nothing and skips too.
      if (syncResult.ran && syncResult.changed) {
        lastTrayActivityAtRef.current = Date.now();
        const all =
          !syncResult.touchedOverflow && syncResult.touchedIds && syncResult.touchedIds.length > 0
            ? await patchNotes(syncResult.touchedIds)
            : await refresh();
        // A queued conflict whose note moved on since (a later pass merged
        // it, it synced, it was deleted) asks about a version that is gone:
        // it leaves the queue. One being answered right now stays.
        const queued = conflictQueueRef.current;
        if (queued.length > 0) {
          const rows = await db.notes.bulkGet(queued.map((c) => c.noteId));
          const open = (c: NoteConflict, i: number): boolean => {
            const row = rows[i];
            return stillOpen(c, row) && (row.dirty === 1 || row.dirty === 2) && row.deleted === 0;
          };
          // By the queued object, so a conflict queued for the same note since
          // the read (a newer pass, the Move banner) stays.
          const gone = new Set(queued.filter((c, i) => !resolvingConflictsRef.current.has(c.noteId) && !open(c, i)));
          if (gone.size > 0 && liveNow()) {
            setConflictQueue((q) => q.filter((c) => !gone.has(c) || resolvingConflictsRef.current.has(c.noteId)));
          }
        }
        // The editor reads its initial body only on mount. A note opened during
        // the pull can still show the old body and fork a copy on the next edit.
        const openId = selectedIdRef.current;
        const openRow = openId && all.find((n) => n.id === openId);
        if (openRow && liveNow()) await showRowIfIdleRef.current(openRow.id, openRow);
      }
      // A sign-out between pages rejects the list read. Keep it inside the
      // pass so its error handler can distinguish an ended session.
      for (const id of Array.from(showLaterRef.current)) {
        if (!liveNow()) return;
        await showRowIfIdleRef.current(id);
      }
      if (!liveNow()) return;
      // Signal image components to retry any downloads that failed earlier
      // (e.g. images uploaded from another device whose blobs arrived mid-sync),
      // carrying sync_tick's own_storage_nonce so idle devices skip a separate read.
      const ownStorageDetail = tick && 'own_storage_nonce' in tick.data
        ? { pubkey: auth.pubkey, ownStorageNonce: tick.data.own_storage_nonce }
        : undefined;
      const syncCompleteEvent = typeof window.CustomEvent === 'function'
        ? new window.CustomEvent('privacynotes:sync-complete', { detail: ownStorageDetail })
        : new Event('privacynotes:sync-complete');
      window.dispatchEvent(syncCompleteEvent);
      await runPostPullMaintenance({
        auth, supabase, syncResult, tick, hiddenPulse, signedInAt, liveNow, settingsPass,
        refusedOnQuota, passHalt, imageStoreRef, attachmentStoreRef, lastPendingBlobRetryRef,
        lastTrayActivityAtRef, settingsGenRef, syncQueuedRef, quotaRef, setUserSettings,
        setQuotaExceeded, setQuotaRefusedReason, setQuotaExceededSince, refresh,
      });
      refreshPostSyncAccountState({
        auth, supabase, syncResult, tick, refusedOnQuota, signedInAt, liveNow,
        quotaRef, quotaExceededRef, lastFallbackQuotaRef, storagePastDueRef, lastFallbackSubRef,
        setQuotaExceeded, setQuotaRefusedReason, setQuotaExceededSince, setStoragePastDue, setStoragePastDueDismissed,
      });
    } catch (err) {
      const dismissed = dismissedMfaRef.current;
      const activeDismissal = dismissed && dismissed.pubkey === auth.pubkey &&
        dismissed.deviceId === auth.deviceId && !signedOutSince(dismissed.stamp) ? dismissed : null;
      if (dismissed && !activeDismissal) dismissedMfaRef.current = null;
      await handleSyncPassError({
        err, auth, supabase, reportPass, tickPhrase, liveNow, forceSignOut, setSessionExpired,
        runSync: async (challengeId?: number) => {
          // A pass can join a challenge. Its completion and the factor-change
          // event share one retry without clearing the dismissal record early.
          if (challengeId !== undefined) {
            if (challengeId <= retriedChallengeRef.current) return;
            retriedChallengeRef.current = challengeId;
          }
          await runSyncRef.current();
        },
        timerDismissal: pulse === 'visible' && activeDismissal?.deferTimer ? activeDismissal.identity : undefined,
        onMfaDismissed: (identity) => {
          if (identity === null) {
            if (dismissedMfaRef.current === activeDismissal) dismissedMfaRef.current = null;
            return;
          }
          dismissedMfaRef.current = { identity, pubkey: auth.pubkey, deviceId: auth.deviceId, stamp: signedInAt, deferTimer: true };
        },
      });
    } finally {
      lastSyncAtRef.current = Date.now();
      syncInFlightRef.current = false;
      endPass();
      endSyncing();
      // If this pass surfaced push errors, banner them. If it was clean,
      // clear the prior banner and reset the dismissed key so a future
      // error will surface fresh. See gap #42.
      const pe = passErrors as { count: number; lastMessage: string } | null;
      if (!pe || pe.count === 0) {
        pushErrorsDismissedKey.current = null;
      }
      // A failure that repeats every pass keeps the same object, or each
      // retry renders the whole view again (issue #643).
      setPushErrors((prev) =>
        prev && pe && prev.count === pe.count && prev.lastMessage === pe.lastMessage ? prev : passErrors,
      );
      if (passRan && liveNow() && locks === wipeGeneration()) reportFailures(passFailures, Date.now(), passHalt);
      if (
        syncQueuedRef.current &&
        mountedRef.current &&
        hasLiveSignIn() &&
        !signedOutSince(signedInAt) &&
        navigator.onLine &&
        !sessionExpiredRef.current
      ) {
        syncQueuedRef.current = false;
        void runSyncRef.current();
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, auth.pubkey, auth.encryptionKey, auth.deviceId, auth.isPro, auth.isCustodial, refresh, forceSignOut, enqueueConflict, mayMergeBody, onBodyMerged]);
  runSyncRef.current = runSync;

  /** Resolve a queued note conflict. Called from ConflictModal. */
  const resolveConflict = useCallback(
    (conflict: NoteConflict, resolution: 'local' | 'server' | 'both') =>
      resolveQueuedConflict(
        { supabase, pubkey: auth.pubkey, encryptionKey: auth.encryptionKey, resolvingConflictsRef, editingBodyRef, selectedId, isNoteLocked, gateCopy, refresh, setEditorRevision, setConflictQueue, retryConflict: () => void runSyncRef.current() },
        conflict,
        resolution,
      ),
    [supabase, auth.pubkey, auth.encryptionKey, refresh, selectedId, isNoteLocked, gateCopy],
  );

  // Fold back any body edit stashed by the close-flush path
  // (flushStash.ts). Runs once at mount; an applied stash marks the
  // note dirty, so the next pass pushes it like any other edit.
  useEffect(() => {
    // A stash whose note a pull rewrote keeps its text as the same copy a
    // stale editor's save makes.
    // A copy that fails resolves false, and the text waits in the kept slot.
    void reconcileFlushStash((row, text) => keepStaleEditorText(row, text).then((r) => r.copy !== null).catch(() => false)).then((applied) => {
      if (applied) void refresh();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-sync when connectivity returns so offline edits land immediately.
  // Also poll every 30s so changes from other devices appear without a
  // manual refresh (GitHub #45). Skip ticks while the tab is hidden to
  // save battery; fire immediately on visibilitychange→visible instead.
  useEffect(() => {
    const onOnline = () => {
      lastTrayActivityAtRef.current = Date.now();
      void runSync();
    };
    window.addEventListener('online', onOnline);
    // Keep the recovery record across inconclusive retries; only dedupe
    // callbacks that belong to the same completed challenge.
    const onMfaChanged = async () => {
      const challengeId = mfaChangeChallengeId();
      const dismissed = dismissedMfaRef.current;
      if (!dismissed) return;
      if (dismissed.pubkey !== auth.pubkey || dismissed.deviceId !== auth.deviceId || signedOutSince(dismissed.stamp)) {
        dismissedMfaRef.current = null;
        return;
      }
      if (challengeId !== null && challengeId <= retriedChallengeRef.current) return;
      const current = await syncMfaSession(supabase, auth.pubkey);
      if (!mountedRef.current || dismissedMfaRef.current !== dismissed || signedOutSince(dismissed.stamp)) return;
      if (!current) return;
      if (current.identity !== dismissed.identity) {
        dismissedMfaRef.current = null;
        return;
      }
      if (challengeId !== null) {
        if (challengeId <= retriedChallengeRef.current) return;
        retriedChallengeRef.current = challengeId;
      }
      dismissed.deferTimer = false;
      void runSyncRef.current();
    };
    window.addEventListener('privacynotes:mfa-changed', onMfaChanged);

    // "Files on wifi only": the moment wifi returns, drain the held
    // upload queues instead of waiting out the post-sync retry cooldown.
    const onWifiRestored = () => {
      if (isLocalOnly()) return;
      imageStoreRef.current?.processPendingUploads().catch(() => { /* retried next pass */ });
      attachmentStoreRef.current?.processPendingUploads().catch(() => { /* retried next pass */ });
    };
    window.addEventListener('privacynotes:wifi-restored', onWifiRestored);

    const SYNC_POLL_MS = 30_000;
    // Not while the session is expired: the check already forced a refresh
    // and the server said no, so a timer would only resend the refused
    // token twice a minute until the user signs out (production,
    // 2026-11-02). Coming back online or to the window still runs a pass,
    // and a pass that works clears the modal.
    // While hidden, skip polling on web/mobile; on desktop apps with a paired
    // browser/CLI extension, pulse every 5 min (with idle backoff) so extension
    // saves and edits sync even while PrivacyNotes sits in the tray.
    const tick = () => {
      if (sessionExpiredRef.current) return;
      if (!document.hidden) {
        lastTrayActivityAtRef.current = Date.now();
        pulseRef.current = 'visible';
        void runSync();
        return;
      }
      if (isServerWriteBlocked()) return;
      const pairedRecord = hasPairedExtensionRef.current;
      const hasPairedExtension =
        pairedRecord && pairedRecord.pubkey === auth.pubkey
          ? pairedRecord.paired
          : hasLiveExtensionKeys(loadLocalSettings().extensionKeys);
      if (
        shouldRunHiddenTraySync({
          isDesktop: appZoomSupported(),
          hidden: document.hidden,
          hasPairedExtension,
          sessionExpired: sessionExpiredRef.current,
          manualLocked: manualLockArmed(),
          now: Date.now(),
          lastSyncAt: lastSyncAtRef.current,
          lastActivityAt: lastTrayActivityAtRef.current,
        })
      ) {
        pulseRef.current = 'hidden';
        void runSync();
      }
    };
    const interval = setInterval(tick, SYNC_POLL_MS);

    const onVisibility = () => {
      lastTrayActivityAtRef.current = Date.now();
      if (!document.hidden) void runSync();
    };
    document.addEventListener('visibilitychange', onVisibility);

    // Desktop apps and side-by-side browser windows stay `document.hidden === false`
    // while the user works in another window (e.g. saving clips/tabs in the browser
    // extension), so `visibilitychange` never fires when switching back. A throttled
    // `focus` pass picks up inbox items right away without double-firing on quick toggles.
    const FOCUS_SYNC_MIN_GAP_MS = 5_000;
    const onFocus = () => {
      if (document.hidden || sessionExpiredRef.current) return;
      lastTrayActivityAtRef.current = Date.now();
      if (Date.now() - lastSyncAtRef.current < FOCUS_SYNC_MIN_GAP_MS) return;
      void runSync();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('privacynotes:mfa-changed', onMfaChanged);
      window.removeEventListener('privacynotes:wifi-restored', onWifiRestored);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [runSync, supabase, auth.pubkey, auth.deviceId]);

  const readDevSync = () => ({
    quotaExceeded,
    quotaRefusedReason,
    sessionExpired,
    conflictCount: conflictQueue.length,
    pushErrorCount: pushErrors?.count ?? 0,
    lastPushError: pushErrors?.lastMessage ?? null,
    storagePastDue,
  });
  const devSyncRef = useRef(readDevSync);
  devSyncRef.current = readDevSync;
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    return registerDevSync(() => devSyncRef.current());
  }, []);

  return {
    refresh,
    keepStaleEditorText,
    runSync,
    resolveConflict,
    quotaExceeded,
    setQuotaExceeded,
    quotaRefusedReason,
    setQuotaRefusedReason,
    quotaExceededSince,
    setQuotaExceededSince,
    sessionExpired,
    pushErrors,
    setPushErrors,
    pushErrorsDismissedKey,
    conflictQueue,
    enqueueConflict,
    storagePastDue,
    storagePastDueDismissed,
    setStoragePastDueDismissed,
    freshVaultNotice,
    setFreshVaultNotice,
    trashPurgeReady,
    settingsGenRef,
    quotaRef,
  };
}
