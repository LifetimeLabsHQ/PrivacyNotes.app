/**
 * Finishes a sign-out or wipe a closed tab or reload cut short: otherwise the
 * session and database stay, and a provider login whose phrase the server
 * keeps signs itself back in. Both write a mark first and drop it last
 * (liveSignIn.ts); a sign-in that goes live meanwhile removes it.
 */
import { credentialKey, isDemoMode, isDemoOwnedKey } from './demo';
import { settingsLocalKey } from './settingsLocalKey';
import { logAuthEvent } from './authDiag';
import {
  OAUTH_FLAG_KEY,
  PHRASE_STORAGE_KEY,
  clearAccountScopedUiState,
  clearCachedAccountFlags,
  clearRegistrationMarker,
  clearReplacedAccount,
  clearSupabaseAuthKeys,
  removePendingPhraseChange,
} from './authStorage';
import { tabSecrets, trustAwareStorage } from './trustStorage';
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
  trackSignOutFinish,
} from './liveSignIn';
import {
  clearLocalOnlyFlagsSync,
  isUnsyncedLocalVault,
  LOCAL_ONLY_OWNER_KEY,
  NEVER_SYNCED_OWNER_KEY,
} from './localOnly';
import { readFlag } from './localStore';
import { removeDownloadTemps } from './saveFile';
import { isSyncPaused } from './syncPause';

export { signOutFinishSettled };

/** Key of OS reminder ids still awaiting cancellation (notesView/useReminders.tsx). */
const REMINDER_TO_CANCEL_KEY = 'privacynotes.reminderToCancel';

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
  try {
    const { forgetFolder } = cleaners ?? (await import('./markdownFolder/folderMemory'));
    await forgetFolder();
  } catch { /* ignore */ }
  try {
    const { clearDestination } = cleaners ?? (await import('./autoBackup/destination'));
    await clearDestination();
  } catch { /* ignore */ }
  // The storage this device holds and its secret (own-storage.md, PR 4, rule 10): a wipe signs out too.
  await import('./ownStorageNative').then((m) => m.forgetStorage()).catch(() => {});
  // The tracker range under its name from before the app's prefix
  // (stats/wellnessRange.ts); the sweep takes the new one.
  try { localStorage.removeItem('pn-wellness-range'); } catch { /* ignore */ }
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
  await temps;
  return shareInboxCleared && phoneFillCleared;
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
      // Keep unconfirmed OS reminder cancellation ids until the next start
      // cancels them, any pending phone share-inbox clear flag, plus an
      // optional in-progress wipe mark until DB deletion settles.
      if (
        owned &&
        !isKeptDisplayPref(k, store) &&
        k !== REMINDER_TO_CANCEL_KEY &&
        k !== shareInboxPendingKey() &&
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

function clearFlushStashKeys(): void {
  for (const suffix of ['', '.kept', '.waiting']) {
    try { localStorage.removeItem(credentialKey(`privacynotes.flushStash${suffix}`)); } catch { /* ignore */ }
  }
}

/** The credentials and caches of the account that left, every one of them
 *  synchronous. Exported for `duressWipe.ts` so settings (including any plain
 *  PIN wrap on trusted web), flush stash, and credentials clear before the first await. */
export function removeAccountKeys(keepUnsentSettings: boolean): void {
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
  clearAccountScopedUiState();
  clearLocalOnlyFlagsSync();
  if (!keepUnsentSettings) {
    clearMassDeleteState();
    clearFlushStashKeys();
  }
  clearPinCache();
  clearLocalSettings(keepUnsentSettings);
  // The own storage of the account that left, in the app (own-storage.md, PR 4, rule 10).
  { const asked = performance.now(); void import('./ownStorageNative').then((m) => m.forgetStorage(asked)).catch(() => {}); }
}

/** Marks the phone share inbox as needing a clear before any vault opens. */
export function markPhoneShareInboxPending(): void {
  const platform = detectPlatform();
  if (platform === 'ios' || platform === 'android') {
    markShareInboxClearPending();
  }
}

/** Empty the phone share inbox and reset its cached upload limit. Loaded on
 *  demand so desktop and web starts load nothing extra. Answers whether the
 *  native inbox is clean (true off mobile). */
export async function clearPhoneShareInbox(): Promise<boolean> {
  const platform = detectPlatform();
  if (platform !== 'ios' && platform !== 'android') {
    clearShareInboxPendingMark();
    return true;
  }
  markShareInboxClearPending();
  try {
    const { clearShareInbox } = await import('./useShareInbox');
    return await clearShareInbox();
  } catch {
    markShareInboxClearPending();
    return false;
  }
}

/** Flushes a pending native share-inbox clear left by a locked sign-out or wipe. */
export async function flushPendingShareInbox(): Promise<boolean> {
  if (!hasShareInboxClearPending()) return true;
  return clearPhoneShareInbox();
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
export function finishInterruptedSignOut(): boolean {
  if (isDemoMode()) return false;
  const mark = signOutMarkLeft();
  if (mark === null) {
    if (hasShareInboxClearPending() || hasPhoneFillClearPendingFlag()) {
      trackSignOutFinish(
        Promise.all([
          flushPendingShareInbox().catch(() => {}),
          flushPendingPhoneFillSafe().catch(() => {}),
        ]).then(() => {}),
      );
    }
    return false;
  }
  markPhoneShareInboxPending();
  const isWipe = mark.startsWith('wipe.');
  const localOnlySync = !isWipe && isUnsyncedLocalVault();
  logAuthEvent('auth:boot-finish-signout');
  removeAccountKeys(!isWipe && !localOnlySync);
  if (isWipe) {
    clearAllStorageKeys(credentialKey('privacynotes.signOutBegun'));
    announceSignOut();
    trackSignOutFinish(
      (async () => {
        const shareInboxCleared = await forgetDeviceLeftovers();
        if (!holdsSignOutMark(mark)) return;
        await deleteEntireLocalDatabase({ keepAutoOpen: true });
        // Only once the leftovers and database are gone: a start that ends
        // mid-wipe keeps the mark and finishes again on the next launch.
        if (!holdsSignOutMark(mark)) return;
        clearSupabaseAuthKeys();
        if (!shareInboxCleared) markPhoneShareInboxPending();
        endSignOutMark(mark);
      })().catch((err: unknown) => {
        logAuthEvent('auth:boot-finish-signout-failed', { name: (err as Error | null)?.name });
      }),
    );
    return true;
  }
  trackSignOutFinish(
    (async () => {
      const syncPaused = isSyncPaused() || readFlag('privacynotes.syncPaused');
      const localOnlyMirror =
        !localOnlySync &&
        ((await db.kv.get(LOCAL_ONLY_OWNER_KEY)) !== undefined ||
          (syncPaused && (await db.kv.get(NEVER_SYNCED_OWNER_KEY)) !== undefined));
      if (!holdsSignOutMark(mark)) return;
      const fullLocalOnlyWipe = localOnlySync || localOnlyMirror;
      if (localOnlyMirror) {
        clearMassDeleteState();
        clearFlushStashKeys();
        clearLocalSettings(false);
      }
      const [, shareInboxCleared] = await Promise.all([
        clearLocalDatabase({ keepUnsyncedNotes: !fullLocalOnlyWipe, chosen: signOutMarkChosen(mark) }),
        clearPhoneShareInbox(),
        clearPhoneAutofillSafe(fullLocalOnlyWipe ? 'all' : 'keep-outbox'),
        clearCxpPendingImport(),
      ]);
      if (!shareInboxCleared) markPhoneShareInboxPending();
      // Only now: a start that ends during the wipe finishes it again.
      endSignOutMark(mark);
    })().catch((err: unknown) => {
      logAuthEvent('auth:boot-finish-signout-failed', { name: (err as Error | null)?.name });
    }),
  );
  return true;
}
