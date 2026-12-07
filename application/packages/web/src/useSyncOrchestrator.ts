import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { AuthState } from './auth';
import { invalidateDeviceRegistration } from './authStorage';
import type { SupabaseClient } from '@notes/shared';
import { createNote, listNotes } from './notesRepo';
import { db, type LocalNote } from './db';
import { sync, pushConflictAnswer, stillOpen, writeConflictAnswer, CaptchaRequiredError, DeviceRevokedError, SessionExpiredError, type NoteConflict, type PushHalt } from './sync';
import { announceBodyMerged, editorsLetMerge, hasPendingEditorSave, onBodyMergedElsewhere } from './editorMergeGuard';
import { PhraseReplacedError } from './phraseReplaced';
import { reportIfPhraseReplaced } from './identity';
import { logAuthEvent } from './authDiag';
import { verifyExpiredSession } from './sessionCheck';
import { ensureLevel2, isMfaRefusal, MfaUnavailableError } from './mfaStep';
import {
  consumeLastSyncTick,
  deviceRegistered,
  emitCustodialTick,
  emitProTick,
  emitQuotaTick,
  fetchQuotaUsage,
  quotaFromSyncTick,
  type QuotaUsage,
} from './devices';
import { hasSettingsPulled, hasUnpushedSettings, isPinWrapWithheld, loadLocalSettings, setPendingSettingsTick, settingsKeyEpoch, syncUserSettings, updateLocalSettings, type UserSettings } from './userSettings';
import { ensureNamedFolder } from './folders';
import { appZoomSupported } from './appZoom';
import { manualLockArmed } from './appReLock';
import { hasLiveExtensionKeys } from './extensionKeys';
import { cachedPinCredential, clearDuressPin, isOwnPinUpgrade, syncPinCache } from './pin';
import { saveHeldPinRehash, syncPinWrap } from './pinRecovery';
import { hasLiveSignIn, isLivePhrase, signInStamp, signedOutSince } from './liveSignIn';
import { accountKeyEpoch, currentKeyEpoch, epochOf } from './keyRing';
import { seedOnboardingNotes } from './welcomeNote';
import { isDemoMode, proUnlocked } from './demo';
import { clearNeverSynced, isLocalOnly, isLocalTruthOnly } from './localOnly';
import { isSyncPaused } from './syncPause';
import { ninjaKeySupported, QUICK_NOTES_ADDED_EVENT } from './ninjaShortcut';
import { reconcileOrphanBlobs, sweepBlobGC, sweepLocalOnlyBlobGC } from './imageGC';
import { drainVersionQueue } from './noteVersions';
import { pullOpensTrashPurge } from './trashPurge';
import { markPulledClean, wipeGenerationNow } from './pullState';
import { publishShareLimit } from './useShareInbox';
import { perfSpan } from './perf';
import { beginSyncPass } from './syncingStore';
import { recordSyncPass } from './syncLog';
import { classifyPushFailure, recordPassPushFailures } from './pushFailures';
import { openEditorBody, reconcileFlushStash } from './flushStash';
import type { ImageStore } from './imageStore';
import type { AttachmentStore } from './attachmentStore';

// A quota-failed blob retry re-uploads the full blob then deletes it
// server-side on repeat failure - don't hammer that on every sync pass.
const PENDING_BLOB_RETRY_MS = 30 * 60_000;
// Fallback-only throttles used when sync_tick is unavailable (cooldown / pre-0192 server).
const FALLBACK_QUOTA_THROTTLE_MS = 10 * 60_000;
const FALLBACK_SUB_THROTTLE_MS = 15 * 60_000;
/**
 * The same retry for an account whose files are in its own storage: no quota
 * refusal is involved there, only a storage that did not answer, so it runs
 * much sooner (docs/contrib/own-storage.md, section 5).
 */
export const OWN_STORAGE_RETRY_MS = 2 * 60_000;
/** How long the post-sync retry of waiting files waits after the last one. */
export function pendingBlobRetryMs(inOwnStorage: boolean): number {
  return inOwnStorage ? OWN_STORAGE_RETRY_MS : PENDING_BLOB_RETRY_MS;
}

/** Hidden desktop tray pulse: runs ONE lightweight `sync_tick` every 5 min
 *  strictly on desktop builds that have a paired browser/CLI extension, so
 *  logins/edits saved in a browser reach the Vault and other browsers without
 *  opening the main window. Backs off to 30 min after 2 h of zero visibility or
 *  sync activity and pauses after 8 h idle (and whenever locked/expired). */
export const HIDDEN_TRAY_SYNC_MS = 5 * 60_000;
export const HIDDEN_TRAY_IDLE_MS = 30 * 60_000;
export const HIDDEN_TRAY_SLOW_AFTER_MS = 2 * 60 * 60_000;
export const HIDDEN_TRAY_PAUSE_AFTER_MS = 8 * 60 * 60_000;

export function shouldRunHiddenTraySync(state: {
  isDesktop: boolean;
  hidden: boolean;
  hasPairedExtension: boolean;
  sessionExpired: boolean;
  manualLocked: boolean;
  now: number;
  lastSyncAt: number;
  lastActivityAt: number;
}): boolean {
  if (!state.isDesktop || !state.hidden) return false;
  if (!state.hasPairedExtension) return false;
  if (state.sessionExpired || state.manualLocked) return false;
  const idleFor = Math.max(0, state.now - state.lastActivityAt);
  if (idleFor >= HIDDEN_TRAY_PAUSE_AFTER_MS) return false;
  const cadence = idleFor >= HIDDEN_TRAY_SLOW_AFTER_MS ? HIDDEN_TRAY_IDLE_MS : HIDDEN_TRAY_SYNC_MS;
  return state.now - state.lastSyncAt >= cadence;
}

type Authed = Extract<AuthState, { status: 'authenticated' }>;

/**
 * The "Keep both" copy of a conflicted note: the local title and body as a
 * new note, carrying the protection and the read-only flag of either side.
 * The flags are written in the same transaction as the row, so no sync pass
 * can push the copy unprotected, and its list row never shows the body a
 * protected note keeps behind the PIN. The copy holds the local version's
 * text, so it keeps that version's "last edited" date. Tested in
 * tests/lockGateWrites.test.ts and tests/editStamp.test.ts.
 */
export async function forkConflictCopy(
  conflict: NoteConflict,
  local: LocalNote,
  title: string,
  body: string,
): Promise<LocalNote> {
  return forkCopy(conflict.localNote, title, body, {
    pinProtected: local.pinProtected === 1 || conflict.serverPinProtected ? 1 : 0,
    locked: local.locked === 1 || conflict.serverLocked ? 1 : 0,
    editedAt: local.editedAt ?? local.updatedAt,
  });
}

/**
 * The copy that keeps the text of an editor whose row was rewritten under it
 * (#497): a "Keep both" copy of that row, holding the editor's text, written
 * now, so it carries this moment as its "last edited" date. It keeps the
 * row's protection but is never read-only, because the stale editor's later
 * saves go into it until its remount lands.
 */
async function forkStaleEditorCopy(row: LocalNote, title: string, body: string): Promise<LocalNote> {
  return forkCopy(row, title, body, { pinProtected: row.pinProtected === 1 ? 1 : 0, locked: 0 });
}

async function forkCopy(
  source: LocalNote,
  title: string,
  body: string,
  flags: { pinProtected: 0 | 1; locked: 0 | 1; editedAt?: string },
): Promise<LocalNote> {
  return db.transaction('rw', db.notes, async () => {
    // In the source's folder: with none, a copy of a Work note showed only
    // under Personal.
    const copy = await createNote(title, body, source.tags, source.starred === 1, source.type ?? 'note', source.folderId ?? null, { counted: false });
    await db.notes.update(copy.id, flags);
    return { ...copy, ...flags };
  });
}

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
}: {
  auth: Authed;
  supabase: SupabaseClient;
  forceSignOut: (reason?: string) => Promise<void>;
  setUserSettings: Dispatch<SetStateAction<UserSettings>>;
  setNotes: Dispatch<SetStateAction<LocalNote[]>>;
  flushEditingBodyRef: MutableRefObject<() => void>;
  imageStoreRef: MutableRefObject<ImageStore | null>;
  attachmentStoreRef: MutableRefObject<AttachmentStore | null>;
  selectedId: string | null;
  editingBodyRef: { readonly current: Map<string, string> };
  setEditorRevision: Dispatch<SetStateAction<number>>;
  /** Called right before a pass remounts the open editor for another
   *  device's version: the view notes the caret, so a focused editor gets
   *  its focus back where it was (#760). */
  keepFocusOnRemount: () => void;
  /** The view's lock predicate, for the conflict copy below. */
  isNoteLocked: (n: LocalNote) => boolean;
  /** Keep a new copy gated until the next unlock, as a duplicate is. */
  gateCopy: (id: string) => void;
  /** Optional listener receiving the raw array each `refresh()` loads from IndexedDB. */
  onNotesLoaded?: (all: LocalNote[]) => void;
}) {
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
  // Spec: docs/internal/specs/quick-note-694.md (section 5.2 steps 6 and 7)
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

      // D3: Remote PIN change drops secret.wrap immediately while keeping
      // bio.wrap and app.wrap intact; remote PIN removal drains and clears
      // Phone autofill. Strictly guarded on a verified server settings read at
      // the current key epoch, ignoring cold-cache fills and local rehashes.
      // Spec: docs/internal/plans/mobile-password-manager.md (decision D3)
      if (
        settingsPass.readServer &&
        hasSettingsPulled() &&
        !isPinWrapWithheld() &&
        epochOf(settingsKeyEpoch()) >= accountKeyEpoch() &&
        beforePin.pinHash !== null &&
        !isOwnPinUpgrade(merged)
      ) {
        const pinRemovedRemotely = !merged.pinHash;
        const pinChangedRemotely =
          Boolean(merged.pinHash) &&
          (merged.pinHash !== beforePin.pinHash || merged.pinSalt !== beforePin.pinSalt);
        if (pinRemovedRemotely) {
          clearDuressPin();
          void Promise.all([
            import('./phoneFillCopy'),
            import('./useFillOutbox'),
          ])
            .then(([fill, outbox]) =>
              fill.clearPhoneAutofill({
                mode: 'all',
                drainFirst: async () =>
                  outbox.drainPhoneFillOutbox({
                    account: auth.pubkey,
                    phrase: auth.phrase,
                    isCurrent: () => !signedOutSince(signedInAt),
                  }),
              }),
            )
            .catch(() => {});
        } else if (pinChangedRemotely) {
          void import('./phoneFillCopy')
            .then((m) => m.dropPhoneFillSecretWrap(auth.pubkey))
            .catch(() => {});
        }
      }

      // Carries the account's PIN wrap onto this device, and off it again
      // when the account no longer has one. The phrase goes with it so a
      // device the removal leaves with no door can put it back at rest.
      await syncPinWrap(merged, auth.phrase, settingsKeyEpoch());
      // A legacy PIN hash a check upgraded in memory is saved only now, once
      // this pass has read the account's row: the next pass pushes it.
      if (settingsPass.readServer && !signedOutSince(signedInAt)) merged = saveHeldPinRehash(signedInAt) ?? merged;

      // One-shot welcome-note seed. Runs exactly once per user, ever
      // - gated on the synced `welcomeNoteSeeded` flag so a second
      // device signing in with the same phrase doesn't re-seed. The
      // note itself has a deterministic ID (derived from pubkey), so
      // even if StrictMode double-mounts us in dev, Dexie .put just
      // overwrites the first insertion with the second, identical
      // one - never two notes. If the user deletes the welcome note,
      // the flag stays true forever and we respect their choice.
      let effective = merged;
      // The gate below only runs when THIS pass actually completed a
      // successful pull. A mutex-skipped sync (another pass already in
      // flight) or a failed pull leaves IndexedDB unrepresentative of
      // the server: a concurrent first pull mid-flight means zero local
      // notes and no lastSync cursor, which made this gate fire a false
      // "fresh vault" verdict (and previously, seed welcome notes) on a
      // populated account. Skipping is safe - the gate re-evaluates on
      // the next clean pass, and the phraseImport marker stays put
      // until consumed.
      if (syncResult.ran && syncResult.pullOk && !merged.welcomeNoteSeeded) {
        // One-shot marker set by Onboarding's "Sign in with existing
        // phrase" form. Consumed here so a stale marker can't leak into
        // a later signup in the same tab.
        let fromPhraseImport = false;
        try {
          fromPhraseImport = sessionStorage.getItem('privacynotes.phraseImport') === '1';
          sessionStorage.removeItem('privacynotes.phraseImport');
        } catch { /* ignore */ }
        // Guard: if the user already has notes OR has synced before,
        // they're not new - the flag just didn't survive (settings pull
        // failed, multi-browser race, account switch in same browser,
        // or corrupted server state from the pre-fix blind upsert era).
        // Set the flag and skip seeding.
        const existingCount = await db.notes.where('deleted').equals(0).count();
        if (existingCount > 0 || hadSyncedBefore) {
          effective = updateLocalSettings((prev) => ({ ...prev, welcomeNoteSeeded: true }));
          void syncUserSettings(supabase, auth.pubkey, auth.encryptionKey, undefined, signedInAt).catch(
            (err) => console.error('[welcome] push seeded flag (existing notes) failed:', err)
          );
        } else if (fromPhraseImport && auth.method === 'phrase') {
          // The user picked "Sign in with existing phrase" but the first
          // pull (sync above) returned nothing for this pubkey: either
          // the vault was deleted, or the phrase is valid-but-wrong.
          // Phrase identity is derived client-side, so signing in always
          // (re)creates an account - but fabricating onboarding content
          // here made a fresh vault look like surviving data. Skip the
          // seed and tell the user explicitly that this vault is new.
          effective = updateLocalSettings((prev) => ({ ...prev, welcomeNoteSeeded: true }));
          void syncUserSettings(supabase, auth.pubkey, auth.encryptionKey, undefined, signedInAt).catch(
            (err) => console.error('[welcome] push seeded flag (fresh vault) failed:', err)
          );
          setFreshVaultNotice(true);
        } else {
          try {
            // A real account gets one note: the joined welcome note. No
            // example medication and no starter factors (GitHub #708).
            await seedOnboardingNotes(auth.pubkey);
            // Push the seeded notes to the server BEFORE marking seeding
            // as done. Without this, the flag can land on the server while
            // the notes themselves are still local-only (dirty: 1). If the
            // user signs out before the next sync pass, re-login sees the
            // flag, skips seeding, and the app is empty.
            await sync(supabase, auth.pubkey, auth.encryptionKey, auth.deviceId, undefined, onPushError, undefined, { mayMergeBody, onBodyMerged });
            // Against the cache, like every other settings write: a whole
            // object taken before the sync above could drop what it pulled.
            effective = updateLocalSettings((prev) => ({ ...prev, welcomeNoteSeeded: true }));
            // Push the flag now that the notes are safely on the server.
            void syncUserSettings(supabase, auth.pubkey, auth.encryptionKey, undefined, signedInAt).catch(
              (err) => console.error('[welcome] push seeded flag failed:', err)
            );
          } catch (err) {
            console.error('[welcome] seed failed:', err);
          }
        }
      }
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
      for (const id of [...showLaterRef.current]) void showRowIfIdleRef.current(id);
      // Signal image components to retry any downloads that failed earlier
      // (e.g. images uploaded from another device whose blobs arrived mid-sync).
      window.dispatchEvent(new Event('privacynotes:sync-complete'));
      // Retry quota-failed blob uploads beyond just app boot, gated by a
      // cooldown so repeat quota failures don't re-upload-then-delete on
      // every sync pass. See PENDING_BLOB_RETRY_MS.
      if (syncResult.ran && syncResult.pullOk && !isDemoMode()) {
        const now = Date.now();
        // An account in its own storage (a developer build) retries sooner: its storage may only have been away.
        const retryMs = pendingBlobRetryMs(imageStoreRef.current?.inOwnStorageNow() ?? false);
        if (now - lastPendingBlobRetryRef.current > retryMs) {
          const pendingImages = await db.imageDedup.filter((r) => r.pendingUpload === 1).count();
          const pendingAttachments = await db.attachmentDedup.filter((r) => r.pendingUpload === 1).count();
          if (pendingImages > 0 || pendingAttachments > 0) {
            lastPendingBlobRetryRef.current = now;
            imageStoreRef.current?.processPendingUploads().catch((err) =>
              console.warn('[imageStore] post-sync processPendingUploads failed:', err),
            );
            attachmentStoreRef.current?.processPendingUploads().catch((err) =>
              console.warn('[attachmentStore] post-sync processPendingUploads failed:', err),
            );
          }
        }
        // History versions made while the server could not take them.
        // The key lets the drain seal again a version queued under an earlier
        // phrase (phrase-change-reviews.md 14.5, finding 8).
        void drainVersionQueue(supabase, auth.pubkey, auth.encryptionKey).catch((err) =>
          console.warn('[note_versions] drain failed:', err),
        );
        // The browser extension: adopt its inbox, keep its logins copy. Only
        // after a pull that completed, so a partial view deletes nothing.
        // Awaited so Sync now covers extension adoption and copy updates, and
        // any newly adopted items immediately queue one push pass to reach
        // other devices and settle the inbox without waiting 30 seconds.
        // Spec: docs/internal/plans/browser-extension-build.md (sections 3.3 and 3.4)
        await import('./extensionSync')
          .then(async (ext) => {
            if (!liveNow()) return;
            const orgDeps = {
              foldersUnlocked: () => proUnlocked(auth.isPro),
              folders: () => loadLocalSettings().folders,
              protectedViews: () => loadLocalSettings().protectedViews,
              usernameAlias: () => {
                const pg = loadLocalSettings().pwGen;
                return { email: pg.aliasEmail, domain: pg.aliasDomain };
              },
            };
            const extWm = tick
              ? {
                  inboxCount: tick.data.inbox_count,
                  inboxMaxAt: tick.data.inbox_max_at,
                  extKeyTag: tick.data.ext_key_tag,
                  extSig: tick.data.ext_sig,
                  copyCount: tick.data.ext_copy_count,
                  copyMaxAt: tick.data.ext_copy_max_at,
                }
              : null;
            if (
              extWm &&
              ext.canSkipExtensionTick(
                auth.pubkey,
                extWm,
                orgDeps,
                loadLocalSettings().extensionKeys,
                Date.now(),
                hiddenPulse ? { allowPeriodicSkip: true } : undefined,
              )
            ) {
              return;
            }
            const result = await ext.runExtensionSync({
              store: ext.supabaseExtensionStore(supabase, auth.pubkey),
              pubkey: auth.pubkey,
              inboxSecret: ext.inboxSecretOf(auth.pubkey, auth.phrase),
              contentKey: auth.encryptionKey,
              deviceId: auth.deviceId,
              isCurrent: () => hasLiveSignIn() && !signedOutSince(signedInAt),
              agentFolder: () => {
                const { agentFolder, folders } = loadLocalSettings();
                return agentFolder && folders.some((f) => f.id === agentFolder) ? agentFolder : null;
              },
              hasFolder: (id) => loadLocalSettings().folders.some((f) => f.id === id),
              ensureFolder: (name, parentId) => {
                if (signedOutSince(signedInAt) || !proUnlocked(auth.isPro)) return null;
                let out: { id: string; created: boolean } | null = null;
                const next = updateLocalSettings((prev) => {
                  const res = ensureNamedFolder(prev.folders, name, parentId);
                  if (!res) return prev;
                  out = { id: res.folder.id, created: res.created };
                  return res.created ? { ...prev, folders: res.folders } : prev;
                });
                if (out && (out as { id: string; created: boolean }).created) {
                  settingsGenRef.current += 1;
                  setUserSettings(next);
                }
                return out;
              },
              ...orgDeps,
              ...(extWm ? { serverCopyWatermark: { count: extWm.copyCount, maxAt: extWm.copyMaxAt } } : {}),
              // This pass read the server's settings: a sender that a stale
              // copy does not know yet is never refused (code review 2).
              settingsPulled: () => settingsPass.readServer && hasSettingsPulled(),
              pushKeys: async () => {
                await syncUserSettings(supabase, auth.pubkey, auth.encryptionKey, undefined, signedInAt);
                return !hasUnpushedSettings();
              },
              readKeys: () => loadLocalSettings().extensionKeys,
              saveKeys: (update) => {
                if (signedOutSince(signedInAt)) return;
                let changed = false;
                const next = updateLocalSettings((prev) => {
                  const keys = update(prev.extensionKeys);
                  changed = keys !== prev.extensionKeys;
                  return changed ? { ...prev, extensionKeys: keys } : prev;
                });
                if (!changed) return;
                settingsGenRef.current += 1;
                setUserSettings(next);
              },
            });
            if (!liveNow()) return;
            if (extWm) {
              if (result.adopted === 0 && result.settled === 0 && result.copied === 0 && !result.rekeyed) {
                ext.recordExtensionTick(auth.pubkey, extWm, orgDeps, loadLocalSettings().extensionKeys);
              } else {
                ext.clearExtensionTick();
                lastTrayActivityAtRef.current = Date.now();
              }
            }
            if (result.adopted > 0) {
              lastTrayActivityAtRef.current = Date.now();
              await refresh();
              if (!liveNow()) return;
              if (!refusedOnQuota && !passHalt) syncQueuedRef.current = true;
            }
          })
          .catch((err) => console.warn('[extension] pass failed:', err));
        // Sweep the deferred blob GC queue (#125). Cheap when the queue is
        // empty (one indexed Dexie query), so no cooldown needed like the
        // pending-upload retry above.
        if (imageStoreRef.current) {
          void sweepBlobGC(imageStoreRef.current, attachmentStoreRef.current, {
            supabase, pubkey: auth.pubkey, encryptionKey: auth.encryptionKey,
          }).then((mutated) => {
            if (mutated <= 0 || !liveNow()) return;
            void fetchQuotaUsage(supabase, Boolean(auth.isPro))
              .then((q) => {
                if (!liveNow()) return;
                quotaRef.current = { usedBytes: q.totalBytes + q.imageBytes, maxBytes: q.maxTotalBytes };
                emitQuotaTick({ pubkey: auth.pubkey, quota: q, at: Date.now() });
                publishShareLimit(auth.isPro ?? false, q.maxTotalBytes);
                if (q.quotaExceededSince) {
                  setQuotaExceeded(true);
                  setQuotaRefusedReason('storage');
                  setQuotaExceededSince(q.quotaExceededSince);
                } else if (!refusedOnQuota) {
                  setQuotaExceeded(false);
                  setQuotaRefusedReason('storage');
                  setQuotaExceededSince(null);
                }
              })
              .catch(() => { /* unknown is not under quota */ });
          }).catch((err) =>
            console.warn('[imageGC] sweepBlobGC failed:', err),
          );
          // Reclaim blobs nothing tracks any more - the backstop for every
          // orphan source the queue cannot cover (sign-out wipes it, only the
          // deleting device ever held it, several delete paths never enqueue).
          // Self-throttled to once a day and gated on a provably complete
          // local mirror; see reconcileOrphanBlobs.
          void reconcileOrphanBlobs(
            supabase, auth.pubkey, auth.encryptionKey, imageStoreRef.current,
          ).catch((err) => console.warn('[imageGC] reconcileOrphanBlobs failed:', err));
        }
        // After a phrase change, data written under an earlier phrase is
        // encrypted again in the background, at most once in ten minutes and
        // never again once it finished. An account that never changed its
        // phrase loads nothing and asks nothing.
        // Spec: docs/internal/plans/phrase-change.md (6.4)
        if (currentKeyEpoch() > 1) {
          void import('./reencryptPass')
            .then((pass) => pass.startReencryptPass({
              supabase,
              pubkey: auth.pubkey,
              syncKey: auth.encryptionKey,
              isCurrent: () => hasLiveSignIn() && !signedOutSince(signedInAt),
            }))
            .catch((err) => console.warn('[reencrypt] pass failed:', err));
        }
      }
      // Refresh the quota snapshot so image pre-flight checks have
      // up-to-date numbers. Non-blocking - don't hold up the sync.
      //
      // Gated on a pass that actually ran and pulled, the same gate the blob
      // work above uses. Without it, a pass the mutex skipped and a pass whose
      // pull failed would each fire another pair of account reads, so the
      // reads a sync does least usefully would be the ones it repeats most: a
      // device whose claim gate is refused would re-ask on every 30-second
      // tick, and the server would answer every one with a refusal.
      if (syncResult.ran && syncResult.pullOk) {
        const now = Date.now();
        const applyQuota = (q: QuotaUsage) => {
          quotaRef.current = { usedBytes: q.totalBytes + q.imageBytes, maxBytes: q.maxTotalBytes };
          emitQuotaTick({ pubkey: auth.pubkey, quota: q, at: Date.now() });
          publishShareLimit(auth.isPro ?? false, q.maxTotalBytes);
          if (q.quotaExceededSince) {
            setQuotaExceeded(true);
            setQuotaRefusedReason('storage');
            setQuotaExceededSince(q.quotaExceededSince);
          } else if (!refusedOnQuota) {
            setQuotaExceeded(false);
            setQuotaRefusedReason('storage');
            setQuotaExceededSince(null);
          }
        };
        const lastQuotaAt = lastFallbackQuotaRef.current?.pubkey === auth.pubkey ? lastFallbackQuotaRef.current.at : 0;
        const fallbackQuotaDue =
          !tick &&
          (
            (syncResult.pushed ?? 0) > 0 ||
            (syncResult.pulled ?? 0) > 0 ||
            quotaExceededRef.current ||
            refusedOnQuota ||
            now - lastQuotaAt >= FALLBACK_QUOTA_THROTTLE_MS
          );
        if (tick && (syncResult.pushed ?? 0) === 0 && !refusedOnQuota) {
          if (liveNow()) applyQuota(quotaFromSyncTick(tick.data.quota));
        } else if ((tick && ((syncResult.pushed ?? 0) > 0 || refusedOnQuota)) || fallbackQuotaDue) {
          if (!tick) lastFallbackQuotaRef.current = { pubkey: auth.pubkey, at: now };
          fetchQuotaUsage(supabase, auth.isPro)
            .then((q) => {
              if (!hasLiveSignIn() || signedOutSince(signedInAt) || !isLivePhrase(auth.phrase)) return;
              quotaRef.current = { usedBytes: q.totalBytes + q.imageBytes, maxBytes: q.maxTotalBytes };
              emitQuotaTick({ pubkey: auth.pubkey, quota: q, at: Date.now() });
              publishShareLimit(auth.isPro ?? false, q.maxTotalBytes);
              if (q.quotaExceededSince) {
                setQuotaExceeded(true);
                setQuotaRefusedReason('storage');
                setQuotaExceededSince(q.quotaExceededSince);
              } else if (!refusedOnQuota) {
                // Storage back under quota - clear the banner. Fixes #69. Not
                // after a pass the server refused a note on: that refusal is
                // newer news than an unset stamp.
                setQuotaExceeded(false);
                setQuotaRefusedReason('storage');
                setQuotaExceededSince(null);
              }
            })
            // A failed read leaves the banner as it stands: a refusal read as
            // zero usage and a null exceeded timestamp would look exactly like
            // an account that got back under its cap, and clear it.
            .catch(() => { /* unknown is not under quota */ });
        }
        // Check for past_due storage subs alongside quota. See gap #38.
        const lastSubAt = lastFallbackSubRef.current?.pubkey === auth.pubkey ? lastFallbackSubRef.current.at : 0;
        if (tick) {
          if (liveNow()) {
            if (tick.data.storage_past_due) {
              setStoragePastDue(true);
            } else {
              setStoragePastDue(false);
              setStoragePastDueDismissed(false);
            }
          }
        } else if (storagePastDueRef.current || now - lastSubAt >= FALLBACK_SUB_THROTTLE_MS) {
          lastFallbackSubRef.current = { pubkey: auth.pubkey, at: now };
          supabase.rpc('get_storage_sub_status')
            .then(({ data, error }) => {
              // A refused call carries an `error` and a null `data`; read
              // without the error, the null would fall through to the else below
              // and tell the user their payment problem is resolved.
              if (error) return;
              if (!hasLiveSignIn() || signedOutSince(signedInAt) || !isLivePhrase(auth.phrase)) return;
              if (data && Array.isArray(data) && data.length > 0 && data[0].has_past_due) {
                setStoragePastDue(true);
              } else if (data && !Array.isArray(data) && (data as { has_past_due?: boolean })?.has_past_due) {
                setStoragePastDue(true);
              } else {
                setStoragePastDue(false);
                setStoragePastDueDismissed(false);
              }
            }, () => { /* best-effort */ });
        }
      }
    } catch (err) {
      if (!liveNow()) return;
      // A pass that threw still gets a log entry - the activity list is
      // where "why is nothing syncing" gets answered.
      recordSyncPass({ at: Date.now(), ms: 0, ok: false, up: 0, down: 0 });
      // If the server told us this device was revoked elsewhere, blow
      // up the local session + IndexedDB copy and return the user to
      // onboarding. Any other error is just logged.
      // A phrase change revokes every session of the account, and a revoked
      // session of a managed account meets the two-factor gate, then dies
      // at its refresh. Neither refusal names the change, so the server is
      // asked about the phrase before either one is answered as itself.
      // Spec: docs/internal/plans/phrase-change.md (section 7)
      const replacedHere = async () => (await reportIfPhraseReplaced(tickPhrase, 'sign-in')) || !liveNow();
      // The server refuses the session of a removed device at the same gate
      // as a missing factor, and a pass can meet that refusal (the dead man's
      // switch question, a flush) before its heartbeat. So the removal is
      // asked about first: only the server's explicit no counts, and an
      // error reads as "still registered", as for the heartbeat.
      // Spec: docs/internal/plans/r2-migration-spec.md (section 3.5)
      const removed = isMfaRefusal(err) && !(await deviceRegistered(supabase, auth.deviceId));
      if (!liveNow()) return;
      if (isMfaRefusal(err) && !removed) {
        if (await replacedHere()) return;
        if (!liveNow()) return;
        // A missing factor pauses server access, never the local vault.
        // Dismissal preserves notes and suppresses repeated background prompts.
        void ensureLevel2(supabase, { allowLocalUse: true, background: true }).then(
          () => { if (liveNow()) void runSync(); },
          () => { /* dismissed or unreachable: the next sync retries the check */ },
        );
        return;
      }
      if (err instanceof MfaUnavailableError) return;
      // The account changed its recovery phrase and this device holds an
      // earlier one. The pass reported it before it stopped, and auth.tsx
      // takes it from there: sync stops and the screen asks for the new
      // phrase. Every unsynced edit stays for the pass after it.
      // Spec: docs/internal/plans/phrase-change.md (section 7)
      if (err instanceof PhraseReplacedError) return;
      if (removed || err instanceof DeviceRevokedError) {
        if (!liveNow()) return;
        await forceSignOut('device revoked');
        return;
      }
      if (err instanceof SessionExpiredError) {
        // A CAPTCHA demand is a definitive server "no" that only the
        // widget-bearing re-auth flow can answer - never verify it away.
        if (err instanceof CaptchaRequiredError) {
          setSessionExpired(true);
          return;
        }
        try {
          const verdict = await verifyExpiredSession(supabase, auth.pubkey);
          if (!liveNow()) return;
          if ((verdict === 'dead' || verdict === 'claim-mismatch') && !(await replacedHere())) setSessionExpired(true);
          return;
        } catch {
          // The verification itself blew up (offline mid-call): no
          // verdict, no modal, next pass re-checks.
          logAuthEvent('sync:session-expired-unverifiable', {
            name: 'exception',
          });
          return;
        }
      }
      console.error('[sync]', err);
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
  const resolveConflict = useCallback(async (conflict: NoteConflict, resolution: 'local' | 'server' | 'both') => {
    const { noteId, localNote } = conflict;
    // One decision per conflict: a double click, or a second button pressed
    // while the first answer is still in flight, must not run a second,
    // contradictory resolution over the first. The guard clears when the
    // first decision finishes, by which point the conflict has left the
    // queue and the modal is gone.
    if (resolvingConflictsRef.current.has(noteId)) return;
    resolvingConflictsRef.current.add(noteId);
    // Snapshot the key synchronously, before any await: signOut zeroes
    // auth.encryptionKey in place, and encrypting with a zeroed key pushes
    // undecryptable ciphertext the server accepts as valid. (Sync passes
    // carry their own key copy for the same reason - see sync.ts.)
    const keySnapshot = new Uint8Array(auth.encryptionKey);
    let keepQuestion = false;
    try {
      if (resolution === 'local') {
        if (keySnapshot.every((b) => b === 0)) {
          // Sign-out already began: the note stays dirty for the next
          // authenticated pass to re-detect.
          console.warn('[conflict] sign-out in progress - keep-mine deferred for', noteId);
          return;
        }
        // The chosen body over the merged rest, pushed over the version
        // the dialog showed (sync.ts pushConflictAnswer), sealed here with
        // the snapshot. The shared crypto arrives through a dynamic import:
        // it is the app's only dynamic import of the shared package, and the
        // bundler's chunk graph forms around it. A build that imports it
        // statically here folds the auth chunk into the entry and grows the
        // entry and NotesView chunks past their budgets.
        const { encryptNote, bytesToBase64 } = await import('@notes/shared');
        await pushConflictAnswer(supabase, auth.pubkey, conflict, (fields, bind) => {
          const { ciphertext, nonce } = encryptNote(fields, keySnapshot, bind);
          return { ciphertext: bytesToBase64(ciphertext), nonce: bytesToBase64(nonce) };
        });
      } else {
        // "Keep both" first captures the freshest local content (buffered
        // keystrokes, else the current row, else the conflict snapshot) so
        // the copy keeps anything typed after the conflict was detected.
        const buffered = editingBodyRef.current.get(noteId);
        const row = await db.notes.get(noteId);
        const freshBody = buffered ?? row?.body ?? localNote.body;
        const freshTitle = row?.title ?? localNote.title;
        // The "Keep both" copy is written in the transaction of the answer,
        // before the answer replaces this device's text (sync.ts
        // writeConflictAnswer): that text was never sent, so a copy written
        // later held it in memory only. The copy holds this device's body,
        // protected and read-only when either side was, and gated like a
        // duplicate of a note behind a closed gate. It is deliberately a
        // BODY fork with no tracker payload: the original already carries
        // both sides' trackers, and copying them would give a journal entry
        // a twin with the same `journalDate` - two entries for one calendar
        // day, which every statistic then has to collapse.
        const keepCopy = resolution === 'both'
          ? async (local: LocalNote) => {
            const suffix = ' (conflict)';
            const dupTitle = (freshTitle || 'Untitled') + suffix;
            const dup = await forkConflictCopy(conflict, local, dupTitle, freshBody);
            if (isNoteLocked({ ...local, pinProtected: dup.pinProtected })) gateCopy(dup.id);
          }
          : undefined;
        const outcome = await writeConflictAnswer(supabase, auth.pubkey, keySnapshot, conflict, resolution, keepCopy);
        if (outcome === 'written') {
          // The editor may still be holding a stale in-flight body for this
          // note in editingBodyRef - if we leave it, the next flush writes
          // it back into React state with dirty=1 and re-pushes it, silently
          // undoing the choice. Clear the buffer and reload from Dexie (same
          // pattern as the history-restore path) so the open editor
          // re-renders the chosen content instead.
          if (selectedId === noteId) {
            editingBodyRef.current.delete(noteId);
          }
          // Order matters: reload state BEFORE bumping the editor key. The
          // bump remounts the editor with whatever body React state holds
          // at that render - bumping first remounted it with the stale
          // local body, and the fresh server body arriving one render
          // later was ignored (Editor treats `value` as initial content).
          await refresh();
          if (selectedId === noteId) {
            setEditorRevision((r) => r + 1);
          }
        }
      }
    } catch (err) {
      console.error('[conflict] resolution failed for', noteId, err);
      // A "Keep both" that could not write its copy wrote nothing: the
      // question stays, and this device's text with the note.
      if (resolution === 'both') keepQuestion = true;
    } finally {
      keySnapshot.fill(0);
      resolvingConflictsRef.current.delete(noteId);
    }
    // Remove from queue.
    if (!keepQuestion) setConflictQueue((q) => q.filter((c) => c.noteId !== noteId));
    await refresh();
  }, [supabase, auth.pubkey, auth.encryptionKey, refresh, selectedId, isNoteLocked, gateCopy]);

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
