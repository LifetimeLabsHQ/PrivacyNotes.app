import { raceBounded } from './raceBounded';
import { wipeMedia } from './mediaWipe';
import type { SupabaseClient } from '@notes/shared';
import { credentialKey, isDemoMode } from './demo';
import { runLockWipes } from './lockWipe';
import { dropPendingTotpAsync } from './lockReload';
import { clearDuressPin, clearPinCache, duressCredentialStamp, pinCredentialStamp } from './pin';
import { pinWrapStamp } from './biometric';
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
import { clearTabVimPrefs, clearVimPrefs } from './vim/vimPrefs';
import { wipeVim } from './vim/vimWipe';

/** Bounded teardown budgets so offline, hanging chunks, or blocked IDB tabs never stall the wipe. */
const LOCAL_SIGN_OUT_MS = 1_500;
const LEFTOVERS_TIMEOUT_MS = 2_500;
const DB_DELETE_TIMEOUT_MS = 2_500;
const REMINDERS_TIMEOUT_MS = 1_500;
const EXTRA_CLEANUP_TIMEOUT_MS = 800;

/** Boot-resident IndexedDB names deleted as a fallback if dynamic leftover chunks fail offline. */
const EXTRA_IDB_NAMES = [
  'privacynotes-markdown',
  'privacynotes-backup',
  'privacynotes-collab-v1',
  'privacynotes-collab-demo-v1',
] as const;

type DuressAuthed = {
  pubkey?: string | null;
  encryptionKey?: Uint8Array | null;
  signingPrivateKey?: Uint8Array | null;
  fpPepper?: Uint8Array | null;
};

export type DuressWipeContext = {
  expectedOwner?: string | null;
  expectedWrapStamp?: string;
  expectedCredentialStamp?: string;
  expectedDuressStamp?: string;
};

type DuressSessionHandle = {
  authed: DuressAuthed | null;
  /** Account owner captured when the live session or cold LockScreen mounted. */
  owner?: string | null;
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
 * Revokes only this device's server session (`scope=local`) in memory so no
 * tokens return to disk. A JWT expired or within 10s of expiry is refreshed in
 * memory first (rotation burns the old refresh token), then the logout goes
 * with `keepalive` so it survives the reload.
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

/** Silent duress-PIN wipe: local data, caches, keys and the duress hash go, server
 * data stays for a trusted device, no notice shows; false when a guard refused.
 * Static imports are boot-resident and optional hooks bounded best-effort imports,
 * so the wipe never fails offline or after a deploy on a missing chunk.
 * Spec: docs/public/THREAT_MODEL.md (Duress PIN)
 */
export function executeDuressWipe(opts?: DuressWipeContext & {
  authed?: DuressAuthed | null;
  supabase?: SupabaseClient | null;
  reload?: () => void;
}): Promise<boolean> {
  // Vim's memory, before anything else (spec 6.5, "Wiping").
  wipeVim();
  runLockWipes();
  if (inFlight) return inFlight;
  const run = runDuressWipe(opts).finally(() => {
    inFlight = null;
  });
  inFlight = run;
  return run;
}

async function runDuressWipe(opts?: DuressWipeContext & {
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
      clearVimPrefs();
      wipeVim('');
      try { onWiped?.(); } catch { /* best effort */ }
      try {
        await raceBounded(Promise.allSettled([
          deleteEntireLocalDatabase(),
          import('./collab/collabStore').then(m => m.clearCollabStore()),
          import('./collab/sharedSpacesIndex').then(m => m.clearSharedSpaceList()),
        ]), DB_DELETE_TIMEOUT_MS, undefined);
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

  if (opts?.expectedWrapStamp !== undefined && pinWrapStamp() !== opts.expectedWrapStamp) {
    return false;
  }
  if (opts?.expectedCredentialStamp !== undefined && pinCredentialStamp() !== opts.expectedCredentialStamp) {
    return false;
  }
  if (opts?.expectedDuressStamp !== undefined && duressCredentialStamp() !== opts.expectedDuressStamp) {
    return false;
  }

  const localOnlyVault = isLocalOnly();
  const authed = opts?.authed ?? liveHandle.authed;
  const supabase = opts?.supabase ?? liveHandle.supabase;
  const platform = detectPlatform();
  const expectedOwner = opts?.expectedOwner ?? authed?.pubkey ?? liveHandle.owner ?? null;

  // Stale-tab guard: if another account took ownership of this device's local
  // storage in another tab (including on a cold LockScreen where authed is
  // null), only tear down this tab's in-memory state and reload.
  if (expectedOwner && !ownsLocalData(expectedOwner, authed?.pubkey != null)) {
    try {
      suspendSync();
      endLiveSignIn();
      wipeMedia();
      clearTabVimPrefs();
      wipeVim('');
      liveHandle = { authed: null, supabase: null };
      try { authed?.encryptionKey?.fill(0); } catch { /* best effort */ }
      try { authed?.signingPrivateKey?.fill(0); } catch { /* best effort */ }
      try { authed?.fpPepper?.fill(0); } catch { /* best effort */ }
      try { dropSessionSeal(); } catch { /* best effort */ }
      try { onWiped?.(); } catch { /* best effort */ }
      await dropPendingTotpAsync('signedOut');
    } finally {
      doReload();
    }
    return true;
  }

  const keepSignOutMarkKey = credentialKey('privacynotes.signOutBegun');

  try {
    // 1. Synchronous teardown before the first await and before onWiped
    //    unmounts editors: sync suspended so no pass pushes under zeroed keys,
    //    the interrupted-wipe mark (it blocks editor flushes), session tokens
    //    captured before the seal and the sb-* keys go, keys zeroed, and
    //    removeAccountKeys sweeps phrase, wraps, sb-* tokens and the settings
    //    cache (the plain PIN wrap on web).
    suspendSync();
    endLiveSignIn();
    wipeMedia();
    clearVimPrefs();
    wipeVim('');
    const mark = beginSignOutMark('wipe');
    announceSignOut('wipe');
    markPhoneShareInboxPending('device');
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
    const cleanup = raceBounded(removeAccountKeys(false).catch(() => false), EXTRA_CLEANUP_TIMEOUT_MS, false);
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
            import('@tauri-apps/api/core')
              .then(({ invoke }) => invoke('ninja_message', { event: 'pn-ninja-wipe', payload: null }))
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

    const [account] = await Promise.all([cleanup, ...auxTasks]);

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
    clearVimPrefs();
    wipeVim('');
    if (account.value && leftoversOk && dbDeleted && mark !== null && holdsSignOutMark(mark)) {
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
    await dropPendingTotpAsync('signedOut');
  } finally {
    doReload();
  }
  return true;
}
