import type { SupabaseClient } from '@notes/shared';
import { credentialKey, isDemoMode } from './demo';
import { clearDuressPin, clearPinCache } from './pin';
import { clearSupabaseAuthKeys, ownsLocalData } from './authStorage';
import { isLocalOnly, isLocalTruthOnly, isNeverSyncedPausedVault } from './localOnly';
import { clearLocalDataKey } from './localKey';
import { stopBridge } from './bridge/bridgeNative';
import {
  announceSignOut,
  beginSignOutMark,
  endLiveSignIn,
  endSignOutMark,
  holdsSignOutMark,
} from './liveSignIn';
import { dropSessionSeal } from './sessionSeal';
import { suspendSync } from './sync';
import { detectPlatform } from './devices';
import { isTrustedDevice, tabSecrets, trustAwareStorage } from './trustStorage';
import {
  clearAllStorageKeys,
  forgetDeviceLeftovers,
  markPhoneShareInboxPending,
  removeAccountKeys,
} from './signOutFinish';
import { deleteEntireLocalDatabase } from './notesRepo';

/** Bounded teardown budgets so offline, hanging chunks, or blocked IDB tabs never stall the wipe. */
const LOCAL_SIGN_OUT_MS = 1_500;
const LEFTOVERS_TIMEOUT_MS = 2_500;
const DB_DELETE_TIMEOUT_MS = 2_500;
const REMINDERS_TIMEOUT_MS = 1_500;
const EXTRA_CLEANUP_TIMEOUT_MS = 800;

/** Boot-resident IndexedDB names deleted as a fallback if dynamic leftover chunks fail offline. */
const EXTRA_IDB_NAMES = ['privacynotes-markdown', 'privacynotes-backup'] as const;

type DuressAuthed = {
  pubkey?: string | null;
  encryptionKey?: Uint8Array | null;
  signingPrivateKey?: Uint8Array | null;
  fpPepper?: Uint8Array | null;
};

type DuressSessionHandle = {
  authed: DuressAuthed | null;
  supabase: SupabaseClient | null;
  /** Synchronously drops auth state and unmounts the live vault UI. */
  onWiped?: () => void;
};

type StoredSessionToken = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
};

let liveHandle: DuressSessionHandle = { authed: null, supabase: null };
let inFlight: Promise<boolean> | null = null;
let offlineReloadBound = false;

/**
 * Registers the live session's keys, Supabase client, and vault unmount hook so
 * any gate that triggers `executeDuressWipe()` zeroes keys, unmounts editors,
 * and revokes this device's session without importing `auth.tsx`.
 */
export function setLiveDuressHandle(handle: DuressSessionHandle): void {
  liveHandle = handle;
}

function raceBounded<T>(promise: Promise<T>, ms: number, onTimeout: T): Promise<{ timedOut: boolean; value: T }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.then((value) => {
      clearTimeout(timer);
      return { timedOut: false, value };
    }),
    new Promise<{ timedOut: boolean; value: T }>((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true, value: onTimeout }), ms);
    }),
  ]);
}

/**
 * Reads the current Supabase session tokens synchronously before the session
 * seal and `sb-*` keys are cleared, handling both plain `sb-*-auth-token` and
 * `sessionSeal.ts`'s `sb-*-auth-token-sealed` suffix.
 */
function readCurrentSessionToken(): StoredSessionToken | null {
  const seen = new Set<string>();
  for (const store of [localStorage, tabSecrets, sessionStorage]) {
    try {
      for (let i = 0; i < store.length; i++) {
        const rawKey = store.key(i);
        if (!rawKey || !rawKey.startsWith('sb-')) continue;
        const plainKey = rawKey.endsWith('-sealed')
          ? rawKey.slice(0, -'-sealed'.length)
          : rawKey.endsWith('.sealed')
            ? rawKey.slice(0, -'.sealed'.length)
            : rawKey;
        if (!plainKey.endsWith('-auth-token') || seen.has(plainKey)) continue;
        seen.add(plainKey);
        const raw = trustAwareStorage.getItem(plainKey) ?? store.getItem(plainKey);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as {
            access_token?: unknown;
            refresh_token?: unknown;
            expires_at?: unknown;
          } | null;
          if (typeof parsed?.access_token === 'string' && parsed.access_token.length > 0) {
            return {
              accessToken: parsed.access_token,
              refreshToken: typeof parsed.refresh_token === 'string' && parsed.refresh_token.length > 0
                ? parsed.refresh_token
                : null,
              expiresAt: typeof parsed.expires_at === 'number' && Number.isFinite(parsed.expires_at)
                ? parsed.expires_at
                : null,
            };
          }
        } catch { /* ignore malformed entry */ }
      }
    } catch { /* storage unavailable */ }
  }
  return null;
}

/**
 * Revokes only this device's server session (`scope=local`) purely in memory so
 * no tokens return to disk. If the JWT is already expired or within 10s of
 * expiry and a refresh token is present, exchanges it in memory first (burning
 * the old refresh token immediately on rotation) and then logs out with
 * `keepalive: true` so the request survives page reload.
 */
async function revokeLocalServerSession(token: StoredSessionToken | null): Promise<void> {
  if (!token || typeof fetch !== 'function') return;
  const baseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, '');
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!baseUrl || !anonKey) return;

  let accessToken = token.accessToken;
  const nowSec = Math.floor(Date.now() / 1000);
  if (token.expiresAt !== null && token.expiresAt <= nowSec + 10 && token.refreshToken) {
    try {
      const refreshed = await fetch(`${baseUrl}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: {
          apikey: anonKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refresh_token: token.refreshToken }),
      });
      if (refreshed.ok) {
        const body = (await refreshed.json()) as { access_token?: unknown } | null;
        if (typeof body?.access_token === 'string' && body.access_token.length > 0) {
          accessToken = body.access_token;
        }
      }
    } catch { /* offline or refresh rejected: attempt logout with existing token below */ }
  }

  try {
    await fetch(`${baseUrl}/auth/v1/logout?scope=local`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: anonKey,
      },
      keepalive: true,
    });
  } catch { /* offline or unreachable: local keys are already gone */ }
}

function deleteIndexedDbByName(name: string): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(true);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
      req.onblocked = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function isOfflineWebNow(hasInPlaceFallback: boolean): boolean {
  return (
    !isDemoMode() &&
    hasInPlaceFallback &&
    detectPlatform() === 'web' &&
    typeof navigator !== 'undefined' &&
    navigator.onLine === false
  );
}

function defaultReload(hasInPlaceFallback: boolean): void {
  if (typeof window === 'undefined') return;
  // The web build registers no Service Worker (lockReload.ts). In airplane mode,
  // a hard reload lands on the browser offline error page; stay cleanly on the
  // preloaded signed-out view, scrub the URL, and reload once connectivity returns.
  if (isOfflineWebNow(hasInPlaceFallback)) {
    try { window.history.replaceState(null, '', '/'); } catch { /* ignore */ }
    if (!offlineReloadBound) {
      offlineReloadBound = true;
      window.addEventListener(
        'online',
        () => {
          offlineReloadBound = false;
          window.location.replace('/');
        },
        { once: true },
      );
    }
    return;
  }
  if (
    !isDemoMode() &&
    (window.location.pathname !== '/' || window.location.search !== '' || window.location.hash !== '')
  ) {
    window.location.replace('/');
    return;
  }
  window.location.reload();
}

/**
 * Silent local sign-out and cleanup triggered by the device-local duress PIN.
 *
 * Returns `true` when the wipe executed, or `false` if runtime guards refused
 * (untrusted tab or unsynced local-only/paused vault) so callers can fall back
 * to wrong-PIN handling instead of stalling on a spinner.
 *
 * Leaves all server-side account data untouched so synced notes remain
 * recoverable on a trusted device, while removing local PrivacyNotes data,
 * caches, keys, and the duress hash itself from this device before landing
 * straight on the signed-out screen with no confirmation or notice.
 *
 * Imports only boot-resident modules statically (optional desktop/mobile hooks
 * are best-effort bounded imports) so entering the duress PIN offline, in
 * airplane mode, or after a server deploy never fails on a missing JS chunk.
 * Spec: docs/public/THREAT_MODEL.md (Duress PIN)
 */
export function executeDuressWipe(opts?: {
  authed?: DuressAuthed | null;
  supabase?: SupabaseClient | null;
  reload?: () => void;
}): Promise<boolean> {
  if (inFlight) return inFlight;
  const run = runDuressWipe(opts).finally(() => {
    inFlight = null;
  });
  inFlight = run;
  return run;
}

async function runDuressWipe(opts?: {
  authed?: DuressAuthed | null;
  supabase?: SupabaseClient | null;
  reload?: () => void;
}): Promise<boolean> {
  // Stop the desktop local bridge listener before wiping keys or reloading (5.2).
  void stopBridge();
  const onWiped = liveHandle.onWiped;
  const offlineWeb = isOfflineWebNow(Boolean(onWiped));
  const doReload = opts?.reload ?? (() => defaultReload(Boolean(onWiped)));

  if (isDemoMode()) {
    try {
      clearPinCache();
      clearAllStorageKeys();
      try { onWiped?.(); } catch { /* best effort */ }
      try {
        await raceBounded(deleteEntireLocalDatabase(), DB_DELETE_TIMEOUT_MS, undefined);
      } catch { /* best effort */ }
    } finally {
      doReload();
    }
    return true;
  }

  // Runtime enforcement:
  // - Untrusted tab: return false without deleting localStorage keys belonging to a trusted tab.
  // - Unsynced local-truth-only vault: clear stale duress hash and refuse wipe.
  // - Never-synced paused vault: refuse without erasing (cursor resets can transiently clear lastSync).
  if (!isTrustedDevice()) {
    return false;
  }
  if (isLocalTruthOnly()) {
    clearDuressPin();
    return false;
  }
  if (isNeverSyncedPausedVault()) {
    return false;
  }

  const localOnlyVault = isLocalOnly();
  const authed = opts?.authed ?? liveHandle.authed;
  const supabase = opts?.supabase ?? liveHandle.supabase;
  const platform = detectPlatform();

  // Stale-tab guard: if another account took ownership of this device's local
  // storage in another tab, only tear down this tab's in-memory state and reload.
  if (authed?.pubkey && !ownsLocalData(authed.pubkey)) {
    try {
      suspendSync();
      endLiveSignIn();
      liveHandle = { authed: null, supabase: null };
      try { authed.encryptionKey?.fill(0); } catch { /* best effort */ }
      try { authed.signingPrivateKey?.fill(0); } catch { /* best effort */ }
      try { authed.fpPepper?.fill(0); } catch { /* best effort */ }
      try { dropSessionSeal(); } catch { /* best effort */ }
      try { onWiped?.(); } catch { /* best effort */ }
    } finally {
      doReload();
    }
    return true;
  }

  const keepSignOutMarkKey = credentialKey('privacynotes.signOutBegun');

  try {
    // 1. Synchronous teardown BEFORE the first await and BEFORE onWiped unmounts editors:
    //    - suspend sync so in-flight passes cannot persist cursors or push under zeroed keys
    //    - end live sign-in, announce to other tabs, and plant the interrupted-wipe mark
    //      (which also blocks stashPendingEdit and unmount editor flushes)
    //    - plant mobile survivor marks (ShareInbox + PhoneAutofill) synchronously
    //    - capture current session tokens BEFORE dropping the session seal and sb-* keys
    //    - zero all in-memory keys (encryption, signing, fpPepper, sessionSeal, localDataKey)
    //    - removeAccountKeys(false) synchronously sweeps phrase, wraps, settings cache
    //      (which holds the plain PIN-wrapped phrase on web), flush stash, mass-delete state,
    //      duress/PIN cache, and sb-* tokens before any async wait
    //    - unmount NotesView & clear AuthProvider state via onWiped
    suspendSync();
    endLiveSignIn();
    const mark = beginSignOutMark('wipe');
    announceSignOut('wipe');
    markPhoneShareInboxPending();
    if (platform === 'ios' || platform === 'android') {
      try { localStorage.setItem(credentialKey('privacynotes.phoneFillClearPending'), 'all'); } catch { /* ignore */ }
    }
    const sessionToken = localOnlyVault ? null : readCurrentSessionToken();
    liveHandle = { authed: null, supabase: null };
    try { authed?.encryptionKey?.fill(0); } catch { /* best effort */ }
    try { authed?.signingPrivateKey?.fill(0); } catch { /* best effort */ }
    try { authed?.fpPepper?.fill(0); } catch { /* best effort */ }
    try { dropSessionSeal(); } catch { /* best effort */ }
    clearLocalDataKey();
    removeAccountKeys(false);
    try { onWiped?.(); } catch { /* best effort */ }

    // 2. Best-effort bounded teardown of server session and optional/native surfaces.
    const auxTasks: Promise<unknown>[] = [];

    if (!localOnlyVault) {
      auxTasks.push(raceBounded(revokeLocalServerSession(sessionToken), LOCAL_SIGN_OUT_MS, undefined));
      if (supabase) {
        auxTasks.push(
          raceBounded(
            supabase.auth
              .signOut({ scope: 'local' })
              .catch(() => {})
              .finally(() => clearSupabaseAuthKeys()),
            LOCAL_SIGN_OUT_MS,
            undefined,
          ),
        );
      }
    }

    // Abort any running local auto-backup immediately.
    auxTasks.push(
      raceBounded(
        import('./autoBackup/runner').then((m) => m.forgetAutoBackup()).catch(() => {}),
        EXTRA_CLEANUP_TIMEOUT_MS,
        undefined,
      ),
    );

    // Native mobile reminders cancellation (skipped on web/desktop).
    const remindersWait: { fn: (() => Promise<void>) | null } = { fn: null };
    if (platform === 'ios' || platform === 'android') {
      auxTasks.push(
        raceBounded(
          import('./notesView/useReminders')
            .then(async (reminders) => {
              await reminders.cancelDeviceReminders();
              remindersWait.fn = () => reminders.remindersTeardownSettled(REMINDERS_TIMEOUT_MS);
            })
            .catch(() => {}),
          REMINDERS_TIMEOUT_MS,
          undefined,
        ),
      );
    }

    // Desktop NinjaWindow mirror + quick-note draft wipe + dismiss.
    if (platform !== 'web' && platform !== 'ios' && platform !== 'android') {
      auxTasks.push(
        raceBounded(
          Promise.all([
            import('@tauri-apps/api/event')
              .then(({ emitTo }) => emitTo('ninja', 'pn-ninja-frame', { locked: true, queue: false, wipe: true }))
              .catch(() => {}),
            import('@tauri-apps/api/core')
              .then(({ invoke }) => invoke('ninja_dismiss', { reveal: false }))
              .catch(() => {}),
          ]),
          EXTRA_CLEANUP_TIMEOUT_MS,
          undefined,
        ),
      );
    }

    await Promise.all(auxTasks);

    // 3. Device leftovers (ShareInbox, PhoneAutofill, folders, backups, ownStorage, Cache Storage)
    //    + boot-resident IndexedDB fallback for markdown/backup stores.
    let leftoversOk = true;
    try {
      const res = await raceBounded(forgetDeviceLeftovers(), LEFTOVERS_TIMEOUT_MS, false);
      if (res.timedOut || !res.value) leftoversOk = false;
    } catch {
      leftoversOk = false;
    }

    for (const dbName of EXTRA_IDB_NAMES) {
      const res = await raceBounded(deleteIndexedDbByName(dbName), EXTRA_CLEANUP_TIMEOUT_MS, false);
      if (res.timedOut || !res.value) leftoversOk = false;
    }

    // 4. Delete the main IndexedDB + favicon cache under a bounded deadline.
    //    Keep auto-open enabled when staying in-place offline on web so a later
    //    sign-in does not hit a permanently closed Dexie handle. If deletion fails
    //    or blocks on another tab, keep `signOutBegun` intact so boot retries it.
    let dbDeleted = false;
    try {
      const res = await raceBounded(
        deleteEntireLocalDatabase({ keepAutoOpen: offlineWeb }).then(() => true, () => false),
        DB_DELETE_TIMEOUT_MS,
        false,
      );
      dbDeleted = !res.timedOut && res.value;
    } catch {
      dbDeleted = false;
    }

    // Keep the interrupted-wipe mark during the storage sweep; drop it ONLY once
    // both leftovers and IndexedDB deletion succeeded cleanly.
    clearAllStorageKeys(keepSignOutMarkKey);
    if (leftoversOk && dbDeleted && mark !== null && holdsSignOutMark(mark)) {
      endSignOutMark(mark);
    }
    if (!leftoversOk) markPhoneShareInboxPending();
    // The closing notice: the open tabs heard the wipe from the first one,
    // and this one carries its token with no `.wipe`, so the notice left in
    // storage reads as a normal sign-out's.
    announceSignOut('wipeEnd');
    if (remindersWait.fn) {
      try { await raceBounded(remindersWait.fn(), REMINDERS_TIMEOUT_MS, undefined); } catch { /* best effort */ }
    }
  } finally {
    doReload();
  }
  return true;
}
