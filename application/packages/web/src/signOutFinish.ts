/**
 * Finishes a sign-out or wipe a closed tab or reload cut short: otherwise the
 * session and database stay, and a provider login whose phrase the server
 * keeps signs itself back in. Both write a mark first and drop it last
 * (liveSignIn.ts); a sign-in that goes live meanwhile removes it.
 */
import { WIDGET_CLEAR_PENDING, WIDGET_OUTBOX_CLEAR_PENDING } from './mobileWidgets/keys';
export { WIDGET_OUTBOX_CLEAR_PENDING };
import { credentialKey, isDemoMode, isDemoOwnedKey } from './demo';
import { discardShortcut, pendingShortcutClear, SHORTCUT_CLEAR_PENDING } from './shortcutCleanup';
import { currentOwner } from './localStore';
import { settingsLocalKey } from './settingsLocalKey';
import { logAuthEvent } from './authDiag';
import {
  OAUTH_FLAG_KEY,
  PHRASE_STORAGE_KEY,
  clearAccountScopedUiState,
  clearFlushStashKeys,
  clearCachedAccountFlags,
  clearRegistrationMarker,
  clearReplacedAccount,
  clearSupabaseAuthKeys,
  removePendingPhraseChange,
} from './authStorage';
import { isTrustedDevice, readShared, tabSecrets, trustAwareStorage } from './trustStorage';
import { removeBiometricCredential, removePinWrappedPhrase } from './biometric';
import { clearEverRegistered, detectPlatform } from './devices';
import { clearPanelCache } from './accountPanelCache';
import { clearPinCache } from './pin';
import { clearLocalSettings } from './userSettings';
import { clearMassDeleteState } from './massDelete';
import { db } from './db';
import { clearLocalDatabase, deleteEntireLocalDatabase } from './notesRepo';
import {
  announceSignOut,
  clearShareInboxPendingMark,
  endSignOutMark,
  hasShareInboxClearPending,
  holdsSignOutMark,
  markShareInboxClearPending,
  shareInboxPendingKey,
  signOutFinishSettled,
  signOutMarkLeft,
  signOutMarkChosen,
  signOutMarkOwner,
  trackSignOutFinish,
} from './liveSignIn';
import {
  clearLocalOnlyFlagsSync,
  isUnsyncedLocalVault,
  LOCAL_ONLY_OWNER_KEY,
  NEVER_SYNCED_OWNER_KEY,
} from './localOnly';
import { readFlag } from './localStore';
import { forgetFolder } from './markdownFolder/folderMemory';
import { removeDownloadTemps } from './saveFile';
import { isSyncPaused, setSyncPaused } from './syncPause';

export { signOutFinishSettled };

/** Key of OS reminder ids still awaiting cancellation (notesView/useReminders.tsx). */
const REMINDER_TO_CANCEL_KEY = 'privacynotes.reminderToCancel';
const STORAGE_WIPE_PENDING = credentialKey('privacynotes.ownStorageWipePending');

/** The Cache Storage names of the on-device model and the plugins
 *  (plugins/pluginStore.ts StoreId); desktop keeps them in folders too. */
const DEVICE_CACHES = ['pn-on-device-ai', 'pn-plugins'] as const;

interface DeviceLeftoverCleaners {
  forgetFolder: () => Promise<void>;
  clearDestination: () => Promise<void>;
  clearPluginFolders: () => Promise<void>;
  clearShareInbox?: () => Promise<boolean>;
  clearPhoneFill?: () => Promise<boolean>;
}

/**
 * This device's state outside the database and the `privacynotes.` keys,
 * which a full wipe takes too, with the decrypted temp files of browser saves.
 * The demo keeps the rest (the folder and backup records have demo buckets,
 * the caches are the real install's) and takes only temps no running save holds.
 */
export async function forgetDeviceLeftovers(cleaners?: DeviceLeftoverCleaners): Promise<boolean> {
  // Runs beside the cleaners below, so a slow file store holds none of them up.
  const temps = removeDownloadTemps({ keepRunning: isDemoMode() });
  if (isDemoMode()) {
    await temps;
    return true;
  }
  // A wipe can outlive the optional chunks, including the folder UI.
  const storage = forgetOwnStorage();
  const folder = Promise.resolve().then(cleaners?.forgetFolder ?? forgetFolder).catch(() => {});
  const widgets = phoneWidgets() ? clearPhoneWidgets() : undefined;
  const shareInboxCleared = cleaners?.clearShareInbox
    ? await cleaners.clearShareInbox()
    : await clearPhoneShareInbox();
  let phoneFillCleared = true;
  try {
    if (cleaners?.clearPhoneFill) {
      phoneFillCleared = await cleaners.clearPhoneFill();
    } else {
      phoneFillCleared = await clearPhoneAutofillSafe('all');
    }
  } catch {
    phoneFillCleared = false;
  }
  // A Credential Exchange import still waiting for a sign-in (RAM only).
  await clearCxpPendingImport();
  await folder;
  try {
    const { clearDestination } = cleaners ?? (await import('./autoBackup/destination'));
    await clearDestination();
  } catch { /* ignore */ }
  // The tracker range under its name from before the app's prefix
  // (stats/wellnessRange.ts); the sweep takes the new one.
  try { localStorage.removeItem('pn-wellness-range'); } catch { /* ignore */ }
  // Drop Shared Spaces local keys/docs/blobs even on duress or offline wipes.
  await import('./collab/collabStore').then((m) => m.clearCollabStore()).catch(() => {});
  await import('./collab/sharedSpacesIndex').then((m) => m.clearSharedSpaceList()).catch(() => {});
  for (const name of DEVICE_CACHES) {
    try {
      await caches.delete(name);
    } catch {
      /* no Cache Storage here */
    }
  }
  // Desktop: the plugin folders. The caches go first, so nothing is moved into them.
  try {
    const { clearPluginFolders } = cleaners ?? (await import('./plugins/pluginStore'));
    await clearPluginFolders();
  } catch {
    /* nothing to clear */
  }
  const [storageCleared] = await Promise.all([storage, temps]);
  return (!widgets || await widgets) && shareInboxCleared && phoneFillCleared && storageCleared;
}

/**
 * The display preferences a wipe keeps because a sign-out keeps them too.
 * A color theme that names a custom theme goes, and so does every other key.
 * Spec: docs/public/THREAT_MODEL.md (Duress PIN)
 */
function isKeptDisplayPref(k: string, store: Pick<Storage, 'getItem'>): boolean {
  if (k === 'privacynotes.language' || k === 'privacynotes.langExplicit' || k === 'privacynotes.langSuggestDismissed') return true;
  if (k === 'privacynotes.theme' || k.startsWith('privacynotes.theme.') || k === 'privacynotes.themeIcons') return true;
  if (k === 'privacynotes.colorTheme' || k.startsWith('privacynotes.colorTheme.')) {
    return !(store.getItem(k) ?? '').startsWith('custom:');
  }
  return false;
}

/**
 * Wipes this session's keys from localStorage, the untrusted tab's own memory
 * (trustStorage.ts) and sessionStorage. `?demo=1` shares the origin of a real
 * install, so the demo takes only its own keys and a real account's
 * credentials stay. Display preferences stay (`isKeptDisplayPref`).
 */
export function clearAllStorageKeys(keepKey?: string): void {
  const demo = isDemoMode();
  if (!demo) setSyncPaused(false);
  const demoSettings = settingsLocalKey();
  for (const store of [localStorage, tabSecrets, sessionStorage]) {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (!k) continue;
      // Clear app keys AND Supabase auth session keys. Without the
      // sb- prefix, a stale OAuth session survives account deletion
      // and hydrateFromOAuthSession treats the deleted user as
      // existing on the next page load.
      const owned = demo
        ? isDemoOwnedKey(k) || k === demoSettings
        : k.startsWith('privacynotes.') || k.startsWith('sb-');
      // A reload must be able to finish native cleanup and database deletion.
      if (
        owned &&
        !isKeptDisplayPref(k, store) &&
        k !== REMINDER_TO_CANCEL_KEY &&
        k !== shareInboxPendingKey() &&
        k !== WIDGET_CLEAR_PENDING &&
        k !== WIDGET_OUTBOX_CLEAR_PENDING &&
        k !== SHORTCUT_CLEAR_PENDING &&
        k !== STORAGE_WIPE_PENDING &&
        k !== credentialKey('privacynotes.phoneFillClearPending') &&
        k !== keepKey
      ) {
        keys.push(k);
      }
    }
    for (const k of keys) {
      try { store.removeItem(k); } catch { /* ignore */ }
    }
  }
}

// The sign-out mark can disappear on admission. Keep account retries scoped
// so a later boot cannot remove another vault's storage (ownStorageWipeRetry.test.ts).
async function forgetOwnStorage(owner?: string | null): Promise<boolean> {
  const asked = performance.now();
  const scope = owner === undefined ? '1' : owner;
  try {
    if (scope && (scope === '1' || !readShared(STORAGE_WIPE_PENDING))) localStorage.setItem(STORAGE_WIPE_PENDING, scope);
  } catch { /* The sign-out mark also covers an interrupted wipe. */ }
  const cleared = await import('./ownStorageNative').then(m =>
    owner === undefined ? m.forgetStorage() : m.forgetStorage(asked, owner)).catch(() => false);
  if (cleared && scope && readShared(STORAGE_WIPE_PENDING) === scope) {
    try { localStorage.removeItem(STORAGE_WIPE_PENDING); } catch { /* Retry at boot. */ }
  }
  return cleared;
}

export async function forgetAccountStorage(owner: string | null, forgetMarkdown = false): Promise<boolean> {
  const folder = forgetMarkdown ? forgetFolder().catch(() => {}) : undefined;
  try {
    return await forgetOwnStorage(owner);
  } finally {
    await folder;
  }
}

/** The credentials and caches of the account that left, every one of them
 *  synchronous. Exported for `duressWipe.ts` so settings (including any plain
 *  PIN wrap on trusted web), flush stash, and credentials clear before the first await. */
export function removeAccountKeys(keepUnsentSettings: boolean, knownOwner?: string | null): Promise<boolean> {
  const owner = knownOwner ?? currentOwner();
  clearSupabaseAuthKeys();
  trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
  removeBiometricCredential('signout-finish');
  removePinWrappedPhrase();
  removePendingPhraseChange();
  trustAwareStorage.removeItem(OAUTH_FLAG_KEY);
  trustAwareStorage.removeItem('privacynotes.lastSync');
  clearCachedAccountFlags();
  clearRegistrationMarker();
  clearEverRegistered();
  clearReplacedAccount();
  clearPanelCache();
  const cleanup = clearAccountScopedUiState();
  clearLocalOnlyFlagsSync();
  if (!keepUnsentSettings) {
    clearMassDeleteState();
    clearFlushStashKeys();
  }
  clearPinCache();
  clearLocalSettings(keepUnsentSettings);
  // The own storage of the account that left, in the app (own-storage.md, PR 4, rule 10).
  return Promise.all([forgetAccountStorage(owner), cleanup]).then(([forgotten]) => forgotten);
}

function phoneWidgets() {
  const platform = detectPlatform();
  return !isDemoMode() && (platform === 'ios' || platform === 'android');
}

export function markWidgetWipePending() {
  if (!phoneWidgets()) return;
  try { localStorage.setItem(WIDGET_OUTBOX_CLEAR_PENDING, '1'); } catch { /* retry under the sign-out mark */ }
}

function widgetWipePending() {
  if (!phoneWidgets()) return false;
  try { return !!localStorage.getItem(WIDGET_OUTBOX_CLEAR_PENDING); } catch { return true; }
}

async function clearPhoneWidgets(): Promise<boolean> {
  if (!phoneWidgets()) return true;
  markWidgetWipePending();
  return import('./mobileWidgets').then(m => m.clearWidgetDeviceState()).catch(() => false);
}

/** Marks the phone share inbox as needing a clear before any vault opens. */
export function markPhoneShareInboxPending(scope: 'share' | 'device' = 'share'): void {
  if (scope === 'device') markWidgetWipePending();
  const platform = detectPlatform();
  if (platform === 'ios' || platform === 'android') {
    markShareInboxClearPending();
  }
}

/** Empty the phone share inbox and reset its cached upload limit. Loaded on
 *  demand so desktop and web starts load nothing extra. Answers whether the
 *  native inbox is clean (true off mobile). */
export async function clearPhoneShareInbox(scope: 'share' | 'device' = 'share'): Promise<boolean> {
  const platform = detectPlatform();
  if (platform !== 'ios' && platform !== 'android') {
    clearShareInboxPendingMark();
    return true;
  }
  const widgets = scope === 'device' ? clearPhoneWidgets() : undefined;
  markShareInboxClearPending();
  try {
    const { clearShareInbox } = await import('./useShareInbox');
    const cleared = await clearShareInbox();
    return (!widgets || await widgets) && cleared;
  } catch {
    markShareInboxClearPending();
    return false;
  }
}

/** Both native queues must be clean before the next vault can open. */
export async function flushPendingShareInbox(): Promise<boolean> {
  if (widgetWipePending() && !(await clearPhoneWidgets())) return false;
  return !hasShareInboxClearPending() || clearPhoneShareInbox();
}

async function clearPhoneAutofillSafe(mode: 'keep-outbox' | 'all'): Promise<boolean> {
  const platform = detectPlatform();
  if (platform !== 'ios' && platform !== 'android') return true;
  try {
    const { clearPhoneAutofill } = await import('./phoneFillCopy');
    return await clearPhoneAutofill({ mode });
  } catch {
    return false;
  }
}

/** Drops a Credential Exchange import token another app handed over: it must
 *  not open in the next account's vault. Not part of `fill_clear`, which a
 *  sign-in runs before the notes view picks the token up. */
export async function clearCxpPendingImport(): Promise<void> {
  if (detectPlatform() !== 'ios') return;
  await import('./credentialExchange').then((m) => m.clearCxpPendingImportSafe()).catch(() => {});
}

async function flushPendingPhoneFillSafe(): Promise<boolean> {
  const platform = detectPlatform();
  if (platform !== 'ios' && platform !== 'android') return true;
  try {
    const { flushPendingPhoneFillClear } = await import('./phoneFillCopy');
    return await flushPendingPhoneFillClear();
  } catch {
    return false;
  }
}

function hasPhoneFillClearPendingFlag(): boolean {
  if (isDemoMode()) return false;
  try {
    const v = localStorage.getItem(credentialKey('privacynotes.phoneFillClearPending'));
    return v === 'all' || v === 'keep-outbox';
  } catch {
    return false;
  }
}

/**
 * At start, before anything reads a session: a wipe mark finishes as
 * `wipeThisDevice` does, a sign-out mark as a forced sign-out (an unsynced
 * local vault goes whole). Answers whether there was one; the database part
 * runs on, and `signOutFinishSettled` waits for it.
 */
export function finishInterruptedSignOut(onSignOutCleared?: () => void): boolean {
  if (isDemoMode()) return false;
  const mark = signOutMarkLeft();
  if (mark === null) {
    const cutoff = pendingShortcutClear();
    const storage = readShared(STORAGE_WIPE_PENDING);
    if (storage || cutoff || widgetWipePending() || hasShareInboxClearPending() || hasPhoneFillClearPendingFlag()) {
      trackSignOutFinish(
        Promise.all([
          storage ? forgetOwnStorage(storage === '1' ? undefined : storage) : undefined,
          discardShortcut(cutoff),
          flushPendingShareInbox().catch(() => {}),
          flushPendingPhoneFillSafe().catch(() => {}),
        ]).then(() => {}),
      );
    }
    return false;
  }
  const isWipe = mark.startsWith('wipe.');
  const markOwner = isWipe ? null : signOutMarkOwner(mark);
  const marker = currentOwner();
  if (!isWipe && markOwner !== null && marker !== null && marker !== markOwner) {
    endSignOutMark(mark);
    return false;
  }
  const localOnlySync = !isWipe && isUnsyncedLocalVault();
  logAuthEvent('auth:boot-finish-signout');
  const departingOwner = isWipe ? marker : (markOwner ?? marker);
  if (isWipe) {
    markPhoneShareInboxPending('device');
    const forgotten = removeAccountKeys(false, departingOwner);
    clearAllStorageKeys(credentialKey('privacynotes.signOutBegun'));
    announceSignOut('wipe');
    trackSignOutFinish(
      (async () => {
        const [leftoversCleared, storageCleared] = await Promise.all([forgetDeviceLeftovers(), forgotten]);
        if (!holdsSignOutMark(mark)) return;
        await deleteEntireLocalDatabase({ keepAutoOpen: true });
        // Only once the leftovers and database are gone: a start that ends
        // mid-wipe keeps the mark and finishes again on the next launch.
        if (!holdsSignOutMark(mark)) return;
        clearSupabaseAuthKeys();
        if (!leftoversCleared) markPhoneShareInboxPending();
        if (leftoversCleared && storageCleared) endSignOutMark(mark);
        announceSignOut('wipeEnd');
      })().catch((err: unknown) => {
        logAuthEvent('auth:boot-finish-signout-failed', { name: (err as Error | null)?.name });
      }),
    );
    return true;
  }
  // Sweep keys synchronously only when both the mark and localStorage marker
  // agree on the departing owner; otherwise verify the DB owner mirror first
  // so a newer account's session and credentials are never cleared early.
  const syncKeysConfirmed = markOwner !== null && marker === markOwner;
  let forgotten: Promise<boolean> | null = null;
  if (syncKeysConfirmed) {
    markPhoneShareInboxPending('device');
    forgotten = removeAccountKeys(!localOnlySync, departingOwner);
  }
  trackSignOutFinish(
    (async () => {
      const readVerifiedMirror = async (): Promise<string | null> => {
        const value = (await db.kv.get('ownerPubkey'))?.value;
        return typeof value === 'string' ? value : null;
      };
      const stillDeparting = async (): Promise<boolean> => {
        if (!holdsSignOutMark(mark)) return false;
        const markerNow = currentOwner();
        if (departingOwner !== null) {
          if (markerNow !== null && markerNow !== departingOwner) return false;
          const mirror = await readVerifiedMirror();
          if (!holdsSignOutMark(mark)) return false;
          const markerAfter = currentOwner();
          if (markerAfter !== null && markerAfter !== departingOwner) return false;
          return mirror !== null ? mirror === departingOwner : markerAfter === departingOwner;
        }
        // Ownerless legacy marks with no localStorage marker must not wipe
        // a database whose mirror already names an account.
        if (markerNow !== null) return false;
        const mirror = await readVerifiedMirror();
        return holdsSignOutMark(mark) && currentOwner() === null && mirror === null;
      };
      if (!syncKeysConfirmed) {
        if (!(await stillDeparting())) {
          if (holdsSignOutMark(mark)) endSignOutMark(mark);
          return;
        }
        markPhoneShareInboxPending('device');
        forgotten = removeAccountKeys(!localOnlySync, departingOwner);
      }
      const storageCleared = await forgotten!;
      const syncPaused = isSyncPaused() || readFlag('privacynotes.syncPaused');
      const localOnlyMirror =
        !localOnlySync &&
        ((await db.kv.get(LOCAL_ONLY_OWNER_KEY)) !== undefined ||
          (syncPaused && (await db.kv.get(NEVER_SYNCED_OWNER_KEY)) !== undefined));
      if (!holdsSignOutMark(mark)) return;
      if (!(await stillDeparting())) {
        if (holdsSignOutMark(mark)) endSignOutMark(mark);
        return;
      }
      const fullLocalOnlyWipe = localOnlySync || localOnlyMirror;
      if (localOnlyMirror) {
        clearMassDeleteState();
        clearFlushStashKeys();
        clearLocalSettings(false);
      }
      const [, shareInboxCleared] = await Promise.all([
        clearLocalDatabase({
          keepUnsyncedNotes: !fullLocalOnlyWipe,
          chosen: signOutMarkChosen(mark),
          owner: departingOwner,
        }),
        clearPhoneShareInbox(),
        import('./collab/collabStore').then(async (m) => (await stillDeparting()) ? m.clearCollabStore() : undefined),
        import('./collab/sharedSpacesIndex').then(async (m) => (await stillDeparting()) && m.clearSharedSpaceList()),
        clearPhoneWidgets(),
        clearPhoneAutofillSafe(fullLocalOnlyWipe ? 'all' : 'keep-outbox'),
        clearCxpPendingImport(),
        !signOutMarkChosen(mark) || !isTrustedDevice() ? forgetFolder().catch(() => {}) : undefined,
      ]);
      if (!shareInboxCleared) markPhoneShareInboxPending();
      if (fullLocalOnlyWipe && (await stillDeparting())) setSyncPaused(false);
      // A failed native removal also needs another start.
      if (storageCleared && holdsSignOutMark(mark)) {
        const owned = await stillDeparting();
        endSignOutMark(mark);
        if (owned) onSignOutCleared?.();
      }
    })().catch((err: unknown) => {
      logAuthEvent('auth:boot-finish-signout-failed', { name: (err as Error | null)?.name });
    }),
  );
  return true;
}
