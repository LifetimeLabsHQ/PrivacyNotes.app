import { discardShortcut } from './shortcutCleanup';
import { PUBKEY_OWNER_KEY } from './localStore';
import { db } from './db';
import {
  hasBiometricCredential,
  discardPreparedBiometric,
  type PreparedBiometric,
  hasPinWrappedPhrase,
  hasStoredPhrase,
} from './biometric';
import { clearPinUnlock, hasDuressPin, hasPin } from './pin';
import { credentialKey, isDemoMode, isDemoOwnedKey } from './demo';
import { clearAutoLocation } from './autoLocation';
import { clearTabDiagnostics } from './syncDiagnostics';
import { clearVerifyStamp } from './verifyStamp';
import { forgetTabPull } from './pullState';
import { setHiddenKinds, setCalendarTrackers, setCalendarWellness } from './calendarLegend';
import { setTrackerFocus } from './trackerFocusStore';
import { clearSyncLog } from './syncLog';
import { clearSyncFaults } from './syncFaults';
import { clearPlaces } from './notesView/listPlace';
import { phraseSignsFor } from './identity';
import { tabSecrets, trustAwareStorage } from './trustStorage';
import { settingsLocalKey } from './settingsLocalKey';
import { forgetCryptoOrder } from './cryptoCheckout';
import { clearAuthLog } from './authDiag';
import { clearLocalOnlyFlagsSync } from './localOnly';
import { isLivePhrase, signedOutSince, signInStamp, signOutFinishSettled, signOutMarkLeft } from './liveSignIn';
import { clearTabVimPrefs, clearVimPrefs } from './vim/vimPrefs';
import { wipeVim } from './vim/vimWipe';

// Demo-bucketed (see credentialKey in demo.ts): a demo session must
// never read or write a real account's credential keys on the same
// origin.
export const PHRASE_STORAGE_KEY = credentialKey('privacynotes.phrase');

// The handover record of a phrase change this device sent and has not
// finished (phraseChange.ts). It holds the new phrase, so it lives where the
// phrase does (trust-aware storage) and a sign-out removes it with the other
// credentials. Here so the boot and lock screen need not load the change module.
export const PHRASE_CHANGE_KEY = credentialKey('privacynotes.phraseChange');

export function hasPendingPhraseChange(): boolean {
  return trustAwareStorage.getItem(PHRASE_CHANGE_KEY) !== null;
}

export function removePendingPhraseChange(): void {
  trustAwareStorage.removeItem(PHRASE_CHANGE_KEY);
}

// The old account's handover goes at the same commit point as its wraps. A sent
// change may also own an uncommitted hardware key (localOnlyGraduation.test.ts).
export function discardStoredChange(proved?: { account: string; signingPubkey: string }): void {
  const raw = trustAwareStorage.getItem(PHRASE_CHANGE_KEY);
  if (raw === null) return;
  let record: { v?: number; account?: string; signingPubkey?: string; phase?: string; biometric?: PreparedBiometric } | undefined;
  try { record = JSON.parse(raw); } catch { /* A switch also removes an unreadable record. */ }
  if (proved && (record?.account !== proved.account || record?.signingPubkey !== proved.signingPubkey)) return;
  removePendingPhraseChange();
  if (record?.v === 1 && record.phase === 'sent' && record.biometric?.kind === 'native'
      && typeof record.biometric.record?.handle === 'string') discardPreparedBiometric(record.biometric);
}

// Sticky flag: "this session's phrase was seeded via OAuth, not typed".
// Kept alongside the phrase in trust-aware storage so a reload still
// knows to treat the session as OAuth (and suppress the sign-out
// reminder, etc). Cleared on sign-out.
export const OAUTH_FLAG_KEY = credentialKey('privacynotes.oauth.active');

// One-shot flag: open Security > Phrase once after an OAuth signup, so the
// new user sees the words. Demo-bucketed like the credential keys: a
// `?demo=1` boot on a real install must not consume the real account's
// reveal.
export const SHOW_PHRASE_ONCE_KEY = credentialKey('privacynotes.oauth.showPhraseOnce');

// The https address both mobile builds ask providers to return to; a custom scheme is a
// first-come claim any app can make. The OS hands this link only to our app: Android by
// the assetlinks.json served on this host, iOS by the associated-domains entitlement,
// checked against the apple-app-site-association file served here. Host and path must
// match tauri.conf.json and the entitlement.
export const OAUTH_APP_LINK_REDIRECT = 'https://use.privacynotes.app/auth/callback';

// Where a desktop sign-in comes back to. No desktop OS can bind a custom
// scheme to one app, so the browser lands here, the page shows the one-time
// code, and the person carries it to the app, which holds the verifier. The
// page is static and never loads the app bundle, whose client would spend the
// code in the browser.
export const OAUTH_DESKTOP_RETURN = 'https://use.privacynotes.app/auth/desktop';


export { currentOwner, PUBKEY_OWNER_KEY } from './localStore';

// IndexedDB mirror of PUBKEY_OWNER_KEY. localStorage can be evicted while
// the notes survive, and the owner-unknown wipe would destroy the user's own
// wrapped phrase and unsynced rows. The mirror lives with the data, so the
// wipe can tell "own data, lost marker" from "foreign leftovers". Best-effort
// write; null on read means no mirror or an unreadable database.
export async function writeOwnerMirror(pubkey: string): Promise<void> {
  try {
    await db.kv.put({ key: 'ownerPubkey', value: pubkey });
  } catch { /* ignore */ }
}

/** The mirror goes only with a wipe that takes the marker too: a device that is nobody's again. */
export async function clearOwnerMirror(): Promise<void> {
  try {
    await db.kv.delete('ownerPubkey');
  } catch { /* ignore */ }
}

export async function readOwnerMirror(): Promise<string | null> {
  try {
    const value = (await db.kv.get('ownerPubkey'))?.value;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** The account this device holds, from the marker or from its mirror. */
async function claimedOwner(): Promise<string | null> {
  // The demo never writes the marker, and a real account on the same origin
  // does: read here, it refused every demo phrase on the lock screen.
  if (isDemoMode()) return null;
  await signOutFinishSettled();
  let owner: string | null = null;
  try {
    owner = localStorage.getItem(PUBKEY_OWNER_KEY);
  } catch {
    /* storage unavailable - the mirror is the fallback */
  }
  return owner ?? (await readOwnerMirror());
}

/**
 * Does this phrase sign for the account this device already holds (identity.ts)?
 * An unknown owner answers true: refusing would strand a user whose browser
 * cleared its storage, so the next check decides. A value that derives
 * nothing answers false rather than throwing.
 */
export async function phraseOwnsThisDevice(phrase: string, online = false): Promise<boolean> {
  const owner = await claimedOwner();
  if (!owner) return true;
  // The phrase's own key, then this device's record of a phrase change, and
  // the server only when `online` and both said no: a device whose record
  // went missing still takes its current phrase.
  return phraseSignsFor(phrase, owner, online);
}

/**
 * True when this tab may still write to (or wipe) the shared local storage:
 * nothing has claimed it, or this account did. A tab stale behind another
 * account would wipe that account's notes and phrase (permanent loss if never
 * written down) and push its data to this account under this key.
 */
export function ownsLocalData(pubkey: string, allowUnknown = true): boolean {
  try {
    const owner = localStorage.getItem(PUBKEY_OWNER_KEY);
    return owner === null ? allowUnknown || isDemoMode() : owner === pubkey;
  } catch {
    return allowUnknown || isDemoMode();
  }
}

// The recovery form can also open outside Settings, where only the live
// phrase and the local owner marker are available.
export function pinChangeSession(phrase: string, pubkey?: string) {
  const since = signInStamp();
  let account = pubkey;
  if (!account && !isDemoMode()) {
    try { account = localStorage.getItem(PUBKEY_OWNER_KEY) ?? undefined; } catch { /* no phone cleanup */ }
  }
  const isCurrent = () => !signedOutSince(since) && isLivePhrase(phrase)
    && (isDemoMode() || !account || ownsLocalData(account));
  return { account, isCurrent };
}

/**
 * Remove GoTrue's session keys from every store. The library can leave the
 * session on disk when a refresh fails, and a kept refresh token signs a
 * custodial account back in on the next boot with nobody typing anything.
 * Only `sb-` keys: the trust flag and owner marker have their own owners.
 */
export function clearSupabaseAuthKeys(): void {
  for (const store of [localStorage, tabSecrets, sessionStorage]) {
    try {
      for (let i = store.length - 1; i >= 0; i--) {
        const key = store.key(i);
        if (key?.startsWith('sb-')) store.removeItem(key);
      }
    } catch {
      /* storage unavailable - there is nothing to remove */
    }
  }
}

// A tab following another account's sign-in cannot touch shared storage.
export function clearAccountTabState(): void {
  clearTabDiagnostics();
  forgetTabPull();
  clearPinUnlock();
  clearPlaces();
  clearTabVimPrefs();
  try { sessionStorage.removeItem('privacynotes.openTabs'); } catch { /* storage unavailable */ }
  try {
    if (!isDemoMode()) {
      sessionStorage.removeItem('privacynotes.shortcut.pending');
      sessionStorage.removeItem('privacynotes.shortcut.lastNative');
    }
    // What a lock's reload handed this tab: the open note, its Zen and
    // scroll share, the times-only reminder plan, any undismissed reminder
    // id, and the pushes it cut off, all of this account.
    sessionStorage.removeItem(credentialKey('privacynotes.lockReopenNote')); // lockReloadKeys.ts REOPEN_NOTE_KEY
    sessionStorage.removeItem(credentialKey('privacynotes.lockReopenView')); // lockReloadKeys.ts REOPEN_VIEW_KEY
    sessionStorage.removeItem(credentialKey('privacynotes.lockReminders')); // lockReloadKeys.ts LOCKED_REMINDERS_KEY
    sessionStorage.removeItem(credentialKey('privacynotes.lockShownReminder')); // lockReloadKeys.ts SHOWN_REMINDER_KEY
    sessionStorage.removeItem(credentialKey('privacynotes.lockSentUploads')); // lockReloadKeys.ts SENT_UPLOADS_KEY
  } catch { /* ignore */ }
}

/**
 * Account-scoped UI state, neither secret nor synced, that must not follow
 * the user into the next account on this browser. Every wipe path calls
 * this, so the paths cannot drift apart.
 */
export function clearAccountScopedUiState(cutoff = Number(signOutMarkLeft()?.split('.')[1]) || Date.now()): Promise<void> {
  clearAccountTabState();
  // Mounted Calendar and Journal panes also need to see the reset before the next account opens.
  setTrackerFocus(null);
  setHiddenKinds([]);
  setCalendarTrackers([]);
  setCalendarWellness(true);
  // When this account's last sync passes ran and which of its steps failed.
  // Outside the try below: neither throws, and a key that fails to clear
  // there must not leave either log for the next account's support report.
  clearSyncLog();
  clearSyncFaults();
  clearVerifyStamp();
  try {
    localStorage.removeItem(credentialKey('privacynotes.phoneSpaces'));
    localStorage.removeItem('privacynotes.folderToggles'); // folderTreeState.ts
    // Keys no build reads go too: an older install may still hold them.
    localStorage.removeItem('privacynotes.foldersExpanded'); // retired
    localStorage.removeItem('privacynotes.milestonesSeen');
    localStorage.removeItem('privacynotes.movedFromApex');
    // Which items this account had open as tabs: ids only, but this account's.
    localStorage.removeItem('privacynotes.openTabs'); // notesView/useOpenTabs.ts
    // Device-local graph positions (opaque UUID keys only), last lens, and last saved view id.
    localStorage.removeItem('privacynotes.graph.layout'); // graph/graphModel.ts
    localStorage.removeItem('privacynotes.graph.lens'); // graph/GraphModal.tsx
    localStorage.removeItem('privacynotes.graph.activeView'); // graph/GraphModal.tsx
    // The notes this account turned spell check off for: ids only.
    localStorage.removeItem('privacynotes.fullWidthNotes');
    localStorage.removeItem('privacynotes.spellcheckOffNotes'); // theme.ts
    // Whether this account searched smart or exact.
    localStorage.removeItem('privacynotes.search.mode'); // search/meaningMerge.tsx
    // Whether this account let this device read its files' text for search.
    localStorage.removeItem('privacynotes.search.indexAttachments'); // search/attachmentSearch.ts
    // The sections this account folded, keyed by note id.
    localStorage.removeItem('privacynotes.editor.folds'); // editorPrefs.ts
    // The note and the list this account had open at its last quit, and
    // where it was in each list and note this session.
    localStorage.removeItem('privacynotes.lastOpen'); // notesView/listPlace.ts
    localStorage.removeItem('privacynotes.lastList'); // notesView/listPlace.ts
    // Which offers this account dismissed: the site announcement, and the
    // per-pillar import prompt keys an older build wrote. The import prompt
    // dismissal itself is synced in the settings blob.
    localStorage.removeItem('privacynotes.announcementsDismissed'); // announcements.ts
    for (const kind of ['notes', 'journal', 'tasks', 'vault', 'bookmarks', 'contacts']) {
      localStorage.removeItem(`privacynotes.importPrompt.hidden.${kind}`); // ImportPrompt.tsx
    }
    // This account's reminders: the ids a phone handed the OS, in the map
    // and in the handed list (cancelled before this runs, see
    // cancelDeviceReminders), its snoozes, what fired, and the bell's item
    // ids. Whether the OS was asked stays: that is the phone's answer, not
    // the account's.
    localStorage.removeItem('privacynotes.reminderScheduled'); // notesView/useReminders.tsx
    localStorage.removeItem('privacynotes.reminderHanded'); // notesView/useReminders.tsx
    localStorage.removeItem('privacynotes.reminderSnoozes'); // reminders.ts
    localStorage.removeItem('privacynotes.reminderFired'); // notesView/useReminders.tsx
    localStorage.removeItem('privacynotes.calendarUnseenAlerts'); // reminders.ts
    // The reminders this account switched on here: the check-in time and its
    // medication templates by id.
    localStorage.removeItem('privacynotes.checkInReminder'); // checkIn.ts
    localStorage.removeItem('privacynotes.medicationReminders'); // medicationReminders.ts
    // Phone Health Sync consent, enabled metrics, cursor, and per-install writer ID.
    // OS HealthKit/Health Connect grants belong to the binary, not the account, so
    // signing out must clear local consent before another account signs in.
    const hadHealthSync = localStorage.getItem('privacynotes.healthSync.prefs') !== null
      || localStorage.getItem('privacynotes.healthSync.writerId') !== null;
    localStorage.removeItem('privacynotes.healthSync.prefs'); // healthSyncPrefs.ts HEALTH_SYNC_PREFS_KEY
    localStorage.removeItem('privacynotes.healthSync.writerId'); // healthSyncPrefs.ts HEALTH_SYNC_WRITER_KEY
    localStorage.removeItem('privacynotes.healthSync.owner');
    if (hadHealthSync) {
      void import('./healthSyncPrefs').then((m) => m.resetHealthSyncPrefsCache()).catch(() => {});
    }
    // The space this account had open, and the commands it ran last in ">".
    localStorage.removeItem('privacynotes.ui.activeSpace'); // spaces.ts
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith('privacynotes.sharedListPrefs.') && isDemoOwnedKey(key) === isDemoMode()) {
        localStorage.removeItem(key);
      }
    }
    localStorage.removeItem(credentialKey('privacynotes.ninja.recentCommands'));
    localStorage.removeItem(credentialKey('privacynotes.ninja.picks'));
    // The dead man's switch record (the account id, whether it is armed,
    // when this device last asked), the logins memo (one entry per login,
    // card, SSH key and bookmark) and the stamp of the last blob reconcile.
    // Each names the account, and the next pass rebuilds it. The account id
    // itself (PUBKEY_OWNER_KEY) and the sign-in log stay, on purpose.
    localStorage.removeItem('privacynotes.dms'); // dms.ts STORAGE_KEY
    localStorage.removeItem('privacynotes.extensionLoginsCopy'); // extensionSync.ts FP_KEY
    localStorage.removeItem('privacynotes.extensionRemoval'); // extensionSync/copyPush.ts REMOVAL_KEY
    if (!isDemoMode()) localStorage.removeItem('privacynotes.blobReconcileAt');
    localStorage.removeItem('privacynotes.blobReconcileTriedAt'); // imageGC.ts RECONCILE_TRIED_KEY
    // The sync pause and the folded list groups stay: they are this device's
    // switch and layout, and name nothing of the account.
  } catch { /* ignore */ }
  // A crypto order names the account and the order, and its status answers
  // with the payment (cryptoCheckout.ts).
  forgetCryptoOrder();
  // Local-only mode flags belong to the vault leaving this device.
  clearLocalOnlyFlagsSync();
  const downloads = import('./saveFile').then((m) => m.cancelDownloads()).catch(() => {});
  return Promise.all([downloads, discardShortcut(cutoff)]).then(() => {});
}

export function clearFlushStashKeys(): void {
  const prefix = credentialKey('privacynotes.flushStash') + '.edit.';
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) localStorage.removeItem(key);
    }
  } catch { /* storage unavailable */ }
  for (const suffix of ['', '.kept', '.waiting']) {
    try { localStorage.removeItem(credentialKey(`privacynotes.flushStash${suffix}`)); } catch { /* ignore */ }
  }
}

/**
 * The device switches one person turned on that must not pass to another account
 * signing in here: the place added to new notes, and the plugins, whose model loads
 * or downloads at start. A sign-out keeps them for the same person coming back; an
 * account switch drops them (wipePriorLocalData in authHandshake.ts).
 */
export function clearPriorAccountChoices(): void {
  clearAuthLog();
  clearFlushStashKeys();
  clearAutoLocation();
  clearVimPrefs();
  wipeVim('');
  try {
    localStorage.removeItem('privacynotes.onDeviceAi.meaning'); // plugins/pluginState.ts MEANING_FLAG
    const plugins: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith('privacynotes.plugin.')) plugins.push(key); // plugins/pluginState.ts flagKey
    }
    for (const key of plugins) localStorage.removeItem(key);
  } catch { /* ignore */ }
}

/**
 * Account-scoped local state here makes a missing owner "unknown", not "none", or a
 * prior account's PIN hash and wrapped phrase would be pushed under a new pubkey. The
 * sign-in asks it only when marker and mirror are both gone (authHandshake.ts); there
 * a stored phrase is a prior account's leftover, and counting it gets it wiped.
 */
export async function hasLocalAccountState(): Promise<boolean> {
  if (!isDemoMode()) await signOutFinishSettled();
  try {
    if (localStorage.getItem(settingsLocalKey())) return true;
    if (!isDemoMode() && (localStorage.getItem('privacynotes.healthSync.prefs') !== null
      || localStorage.getItem('privacynotes.healthSync.writerId') !== null)) return true;
  } catch { /* ignore */ }
  if (hasPin() || hasDuressPin() || hasPinWrappedPhrase() || hasStoredPhrase() || hasBiometricCredential() || hasPendingPhraseChange()) return true;
  try {
    if ((await db.notes.count()) > 0) return true;
  } catch { /* ignore */ }
  return false;
}

/**
 * True when signing in with this phrase would destroy what is here: it is
 * another account's and there is something to lose. An empty device answers
 * false, since empty warnings teach people to click through. Data no marker or
 * mirror can name is wiped without this warning: nothing says whose it is.
 */
export async function switchWouldWipe(phrase: string, online = true): Promise<boolean> {
  if (!isDemoMode()) await signOutFinishSettled();
  if (await phraseOwnsThisDevice(phrase)) return false;
  // A phrase of a changed account this device has no record of yet: the
  // server says which account it signs for, so the account this device
  // holds never reads as another one.
  // Offline local-only creation passes online = false: a freshly generated
  // phrase cannot be a rotated signing key of a prior account.
  if (online) {
    const owner = await claimedOwner();
    if (owner && (await phraseSignsFor(phrase, owner, true))) return false;
  }
  return hasLocalAccountState();
}

// Cached account flags for the fast boot, so a returning trusted user sees
// their notes before any network round trip. Keyed by pubkey so a phrase
// swap never reuses another account's flags. Not secrets.
const ACCOUNT_FLAGS_KEY = 'privacynotes.accountFlags';

type CachedAccountFlags = {
  pubkey: string;
  isPro: boolean;
  isEarlySupporter: boolean;
  /**
   * Whether the server holds a copy of this user's phrase; absent reads as
   * not-custodial. A boot-speed mirror, not the truth: the custody
   * reconciliation in authCustody.ts corrects it from the JWT's
   * `app_metadata.custodial` claim after sign-in.
   */
  isCustodial?: boolean;
};

export function readCachedAccountFlags(pubkey: string): CachedAccountFlags | null {
  try {
    const raw = localStorage.getItem(ACCOUNT_FLAGS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedAccountFlags;
    if (parsed?.pubkey !== pubkey) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedAccountFlags(flags: CachedAccountFlags): void {
  // A custody refresh can pass an older cache record with extra fields.
  const { pubkey, isPro, isEarlySupporter, isCustodial } = flags;
  const value = JSON.stringify({ pubkey, isPro, isEarlySupporter, isCustodial });
  try {
    localStorage.setItem(ACCOUNT_FLAGS_KEY, value);
  } catch {
    /* quota or privacy mode - the mirror below still carries the flags */
  }
  void writeAccountFlagsMirror(value);
}

/**
 * The account whose phrase this device met as replaced, until it adopts the
 * new phrase or signs out. The adoption drops the biometric record only while
 * this names the account: the record then wraps the replaced phrase.
 */
const REPLACED_ACCOUNT_KEY = credentialKey('privacynotes.replacedAccount');

export function markReplacedAccount(account: string): void {
  try {
    localStorage.setItem(REPLACED_ACCOUNT_KEY, account);
  } catch {
    /* without it the adoption keeps the biometric record, which opens nothing the account takes */
  }
}

export function wasReplacedAccount(account: string): boolean {
  try {
    return localStorage.getItem(REPLACED_ACCOUNT_KEY) === account;
  } catch {
    return false;
  }
}

export function clearReplacedAccount(): void {
  try {
    localStorage.removeItem(REPLACED_ACCOUNT_KEY);
  } catch {
    /* ignore */
  }
}

export function clearCachedAccountFlags(): void {
  try {
    localStorage.removeItem(ACCOUNT_FLAGS_KEY);
  } catch {
    /* ignore */
  }
  void clearAccountFlagsMirror();
}

/**
 * IndexedDB mirror of ACCOUNT_FLAGS_KEY. An eviction takes every
 * localStorage key at once, so the owner marker's mirror alone buys nothing:
 * the fast boot needs both. Pubkey scoping stops one account reading another's.
 */
async function writeAccountFlagsMirror(value: string): Promise<void> {
  try {
    await db.kv.put({ key: 'accountFlags', value });
  } catch { /* ignore */ }
}

export async function readAccountFlagsMirror(pubkey: string): Promise<CachedAccountFlags | null> {
  try {
    const value = (await db.kv.get('accountFlags'))?.value;
    if (typeof value !== 'string') return null;
    const parsed = JSON.parse(value) as CachedAccountFlags;
    return parsed?.pubkey === pubkey ? parsed : null;
  } catch {
    return null;
  }
}

async function clearAccountFlagsMirror(): Promise<void> {
  try {
    await db.kv.delete('accountFlags');
  } catch { /* ignore */ }
}

/** Patch just the custody bit, leaving the Pro flags alone. No-op if
 *  the cache belongs to another pubkey or does not exist yet. */
export function patchCachedCustodial(pubkey: string, isCustodial: boolean): void {
  const cached = readCachedAccountFlags(pubkey);
  if (!cached) return;
  writeCachedAccountFlags({ ...cached, isCustodial });
}

type JwtClaims = {
  session_id?: unknown;
  aal?: unknown;
  app_metadata?: { custodial?: unknown; pubkey?: unknown } | null;
};

/**
 * A JWT's payload (base64url JSON), or null when the token is unreadable.
 * No verification: the caller either got this token from supabase-js or
 * already validated it. Every claim read from it is a hint, and every
 * action it gates is authorized again server-side.
 */
function jwtPayload(token: string): JwtClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload: unknown = JSON.parse(atob(parts[1]!.replace(/-/g, '+').replace(/_/g, '/')));
    return payload !== null && typeof payload === 'object' ? payload as JwtClaims : null;
  } catch {
    return null;
  }
}

/**
 * The `app_metadata.custodial` claim. Null when the token is unreadable or
 * carries no claim (a legacy account that has not re-hydrated since the
 * flag shipped), which is distinct from an explicit `false`.
 */
export function jwtPayloadCustodial(token: string): boolean | null {
  const flag = jwtPayload(token)?.app_metadata?.custodial;
  return typeof flag === 'boolean' ? flag : null;
}

// Throttle marker for register-device: registration is idempotent and the
// heartbeat keeps last_seen fresh, so each boot would add 1-3 s for nothing.
// Skipped for 24 h per (pubkey, deviceId). The heartbeat still catches a
// revoked device; sign-out clears the marker so a fresh sign-in re-registers.
const DEVICE_REGISTERED_KEY = 'privacynotes.deviceRegisteredAt';
const REGISTER_THROTTLE_MS = 24 * 60 * 60 * 1000;

export function hasRecentRegistration(pubkey: string, deviceId: string): boolean {
  try {
    const raw = localStorage.getItem(DEVICE_REGISTERED_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { pubkey: string; deviceId: string; at: number };
    return (
      parsed?.pubkey === pubkey &&
      parsed?.deviceId === deviceId &&
      typeof parsed?.at === 'number' &&
      Date.now() - parsed.at < REGISTER_THROTTLE_MS
    );
  } catch {
    return false;
  }
}

export function markRegistered(pubkey: string, deviceId: string): void {
  try {
    localStorage.setItem(
      DEVICE_REGISTERED_KEY,
      JSON.stringify({ pubkey, deviceId, at: Date.now() }),
    );
  } catch {
    /* ignore - worst case we register again next boot */
  }
}

export function clearRegistrationMarker(): void {
  try {
    localStorage.removeItem(DEVICE_REGISTERED_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Called by sync on a row-level security error: the session's pubkey link is
 * broken server-side. Clearing the marker makes the next boot run the full
 * link-pubkey and register-device handshake, which repairs it; otherwise the
 * vault stays unsyncable.
 */
export function invalidateDeviceRegistration(): void {
  clearRegistrationMarker();
}

/** The `session_id` claim, or null when unreadable. */
export function jwtPayloadSessionId(token: string): string | null {
  const id = jwtPayload(token)?.session_id;
  return typeof id === 'string' ? id : null;
}

/** The `aal` claim, or null when unreadable. */
export function jwtPayloadAal(token: string): string | null {
  const aal = jwtPayload(token)?.aal;
  return typeof aal === 'string' ? aal : null;
}

/**
 * The `app_metadata.pubkey` claim, or null if absent or malformed. Used to
 * detect whether link-pubkey + refreshSession can be skipped for returning
 * users.
 */
export function jwtPayloadPubkey(token: string): string | null {
  const pk = jwtPayload(token)?.app_metadata?.pubkey;
  return typeof pk === 'string' && pk.length === 64 ? pk : null;
}

/**
 * True when a stored session is another account's, so a phrase sign-in must not
 * reuse it: a pubkey claim for another vault, or a provider login (left in storage
 * when its two-factor prompt is dismissed) whose link would bind the typed vault to
 * that provider account. A claimless phrase session stays usable.
 */
export function sessionBelongsElsewhere(
  session: { access_token: string; user?: { app_metadata?: { provider?: unknown } } },
  pubkey: string,
): boolean {
  const claim = jwtPayloadPubkey(session.access_token);
  if (claim) return claim !== pubkey;
  const provider = session.user?.app_metadata?.provider;
  return provider === 'google' || provider === 'apple' || provider === 'github';
}

// Tracks a phrase linked before custodial backup failed, so retrying reuses it
// and Back on the choice screen removes it instead of leaving it resumable.
const pendingCustodyPhrases = new WeakMap<object, { phrase: string; pubkey: string }>();

export function getPendingCustodyPhrase(auth: object): { phrase: string; pubkey: string } | undefined {
  return pendingCustodyPhrases.get(auth);
}

export function setPendingCustodyPhrase(auth: object, phrase: string, pubkey: string): void {
  pendingCustodyPhrases.set(auth, { phrase, pubkey });
}

export function takePendingCustodyPhrase(auth: object): { phrase: string; pubkey: string } | undefined {
  const entry = pendingCustodyPhrases.get(auth);
  pendingCustodyPhrases.delete(auth);
  return entry;
}
