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
import { hasLiveSignIn, isLivePhrase, signInStamp, signedOutSince } from './liveSignIn';
import { isDemoMode } from './demo';
import { clearNeverSynced, isLocalOnly, isLocalTruthOnly } from './localOnly';
import { isSyncPaused } from './syncPause';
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
import { handleSyncPassError } from './syncOrchestrator/syncErrorHandler';
import type { SyncOrchestratorProps } from './syncOrchestrator/types';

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
  const hiddenPulseRef = useRef(false);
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

  /** Notes a line merge rewrote while this tab's editor held typing: shown
   *  after the next pass instead. And the notes being shown right now, so two
   *  calls for one note never remount it twice. */
  const showLaterRef = useRef(new Set<string>());
  const showingRef = useRef(new Set<string>());
  /** Show a note a line merge rewrote (in this tab or another): the list and
   *  a side pane take the row, and the open editor remounts on it when idle.
   *  Otherwise the next keystroke saves over a row the editor no longer shows
   *  and becomes a "(conflict)" copy. Never while typing is held. */
  const showRowIfIdle = useCallback(async (noteId: string) => {
    const busy = () => editingBodyRef.current.has(noteId) || hasPendingEditorSave(noteId);
    if (busy()) {
      showLaterRef.current.add(noteId);
      return;
    }
    if (showingRef.current.has(noteId)) return;
    showingRef.current.add(noteId);
    showLaterRef.current.delete(noteId);
    try {
      const all = await refresh();
      if (busy()) {
        showLaterRef.current.add(noteId);
        return;
      }
      if (noteId !== selectedIdRef.current) return;
      const after = all.find((n) => n.id === noteId);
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
    const hiddenPulse = hiddenPulseRef.current;
    hiddenPulseRef.current = false;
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
    const liveNow = () => hasLiveSignIn() && !signedOutSince(signedInAt) && isLivePhrase(tickPhrase);
    // Defense-in-depth: if a registered never-synced vault (e.g. Pro without
    // Sync) reaches an active sync pass, flush any 24h-queued local-only blob
    // deletions and clear neverSynced before pushing anything to our servers.
    if (!isSyncPaused() && isLocalTruthOnly()) {
      await sweepLocalOnlyBlobGC(Date.now(), 0).catch(() => {});
      await clearNeverSynced();
    }
    // Flush any in-flight body edits into React state so the sync
    // picks up the latest content and dirty flags are correct.
    flushEditingBodyRef.current();
    // Snapshot the OPEN note's row as of pass start (after the flush, so
    // it includes the user's latest keystrokes). Compared post-pass to
    // detect a pull that rewrote the note under the mounted editor (#142).
    const openNoteId = selectedIdRef.current;
    const openNoteBefore = openNoteId ? await db.notes.get(openNoteId) : undefined;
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
      // Progressive mid-pull rendering (sync's onBatch after phase 1) only
      // earns its keep when the screen would otherwise be EMPTY - a fresh
      // device's first full pull, or the #73 wiped-DB recovery. On a warm
      // boot the list is already painted from the mount refresh, so the
      // mid-pass refresh was a redundant full listNotes + index rebuild
      // that contended with the pull's own decrypt work (555 ms listNotes
      // spikes, #140); the post-pass refresh below covers the delta.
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
          amountCents: tick.data.pro_amount_cents,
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
        recordSyncPass({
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
      const settingsPass = { readServer: false };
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
      // First run on this account: start the rating clock (ratingPrompt.ts).
      // The stamp waits for a settings pass that has actually SEEN the
      // server (hasSettingsPulled): it used to be minted by NotesView at
      // mount, BEFORE the first pull, and that write armed the dirty flag
      // that made a fresh device push its default blob over the account's
      // real settings - the folder-wipe bug. Post-pull, a null stamp means
      // the account genuinely has none yet, so this device mints it. The
      // dirty flag it sets rides the next pass. The settingsGen check is
      // the same stale-pass rule as the setUserSettings below: `effective`
      // is a snapshot from when syncUserSettings returned, and writing it
      // over a mutation that landed mid-pass would revert that mutation's
      // scalars (saveLocalSettings merge-protects only the monotonic
      // fields). Skipping just defers the mint to the next pass.
      if (
        !effective.firstSeenAt &&
        settingsGenRef.current === settingsGen &&
        hasSettingsPulled()
      ) {
        const stampedAt = new Date().toISOString();
        effective = updateLocalSettings((prev) =>
          prev.firstSeenAt ? prev : { ...prev, firstSeenAt: stampedAt },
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
        const all = await refresh();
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
        // A pull that rewrote the OPEN note leaves the mounted editor
        // showing pre-pull content: Editor reads `value` at construction
        // only, so editing the stale view forks from the newer server
        // body and manufactures avoidable conflicts (#142). Remount it
        // via the revision key, but never while editingBodyRef holds
        // buffered keystrokes (an actively-edited note is dirty, the pull
        // leaves its row alone, and the conflict path is the one that must
        // engage - same contract as resolveConflict above). Focus alone is
        // no reason to wait: a desktop window keeps the editor's focus
        // while the person types on a phone, so the other device's text
        // never showed until another note was opened (#760). The remount
        // gives a focused editor its caret back.
        if (
          openNoteId &&
          openNoteId === selectedIdRef.current &&
          openNoteBefore &&
          !editingBodyRef.current.has(openNoteId) &&
          !hasPendingEditorSave(openNoteId)
        ) {
          // A body the editor wrote itself during the pass is no reason:
          // a drawing's canvas saves with no editor focus, and a remount
          // under it left the new canvas one save behind its row, so its
          // next save was refused and became a "(conflict)" copy.
          const after = all.find((n) => n.id === openNoteId);
          const shown = openEditorBody(openNoteId);
          if (after && after.body !== openNoteBefore.body && after.body !== shown) {
            keepFocusOnRemount();
            setEditorRevision((r) => r + 1);
          }
        }
      }
      // A line merge that met typing in this tab: the pass flushed the
      // buffer, so the note can be shown now unless typing goes on.
      for (const id of Array.from(showLaterRef.current)) void showRowIfIdleRef.current(id);
      // Signal image components to retry any downloads that failed earlier
      // (e.g. images uploaded from another device whose blobs arrived mid-sync).
      window.dispatchEvent(new Event('privacynotes:sync-complete'));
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
      await handleSyncPassError({
        err, auth, supabase, tickPhrase, liveNow, runSync: () => runSync(), forceSignOut, setSessionExpired,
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
      if (passRan) recordPassPushFailures(passFailures, Date.now(), passHalt);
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
        { supabase, pubkey: auth.pubkey, encryptionKey: auth.encryptionKey, resolvingConflictsRef, editingBodyRef, selectedId, isNoteLocked, gateCopy, refresh, setEditorRevision, setConflictQueue },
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
        void runSync();
        return;
      }
      if (isSyncPaused()) return;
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
        hiddenPulseRef.current = true;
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
      window.removeEventListener('privacynotes:wifi-restored', onWifiRestored);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [runSync, auth.pubkey]);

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
