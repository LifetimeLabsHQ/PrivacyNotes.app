// The sign-out of the auth provider, chosen or forced: what leaves this device, in which order,
// and what a forced sign-out keeps. The functions are the provider's own. AuthProvider (auth.tsx)
// calls buildSignOut on every render and hands in its state, refs, setters and the one auth
// client, so each function closes over that render. No state, no hook and no client is created here.
// Imported only by auth.tsx and the modules split out of it.
import { setSyncPaused } from './syncPause';
import { wipeMedia } from './mediaWipe';
import type { Dispatch, SetStateAction } from 'react';
import type { SupabaseClient } from '@notes/shared';
import { clearLocalDataKey } from './localKey';
import { stopBridge } from './bridge/bridgeNative';
import { clearMassDeleteState } from './massDelete';
import { abortOpenUploads, clearLocalDatabase, countUnsyncedNotes, dropReferencesToBlobsOnlyHere } from './notesRepo';
import { sync, suspendSync, resumeSync } from './sync';
import { clearLocalSettings, clearTabPinWrapCopy, hasUnpushedSettings, syncUserSettings } from './userSettings';
import { dismissMfaPrompt } from './mfaStep';
import { isTrustedDevice, trustAwareStorage } from './trustStorage';
import { dropSessionSeal, openSessionWith, sealedName, sessionSealKeyFor } from './sessionSeal';
import { clearEverRegistered, revokeDevice } from './devices';
import { clearPanelCache } from './accountPanelCache';
import { removeBiometricCredential, removePinWrappedPhrase } from './biometric';
import { isWrappedEnvelope, unwrapStoredEnvelope } from './phraseAtRest';
import { removeMatchingCopies, storedAccessToken } from './credentialCopies';
import { clearCxpPendingImport, clearPhoneShareInbox, forgetAccountStorage, markPhoneShareInboxPending } from './signOutFinish';
import {
  announceSignOut,
  beginSignOutMark,
  endSignOutMark,
  holdsSignOutMark,
  endLiveSignIn,
  signInStamp,
} from './liveSignIn';
import { clearPinCache } from './pin';
import { wipeVim } from './vim/vimWipe';
import {
  PHRASE_STORAGE_KEY,
  OAUTH_FLAG_KEY,
  SHOW_PHRASE_ONCE_KEY,
  ownsLocalData,
  readOwnerMirror,
  takePendingCustodyPhrase,
  clearFlushStashKeys,
  clearAccountScopedUiState,
  clearAccountTabState,
  clearCachedAccountFlags,
  clearRegistrationMarker,
  jwtPayloadPubkey,
  clearSupabaseAuthKeys,
  clearReplacedAccount,
  removePendingPhraseChange,
} from './authStorage';
import { logAuthEvent } from './authDiag';
import { flushVersionListHere, versionListPendingHere } from './authOwnStorage';
import { clearLocalOnlyFlagsSync, isLocalOnly, isUnsyncedLocalVault } from './localOnly';
import { cancelPhoneReminders, dropMeaningIndex } from './authLoaders';
import type { buildLocalVault } from './authLocalVault';
import type { AuthState } from './auth';

/** `signOut` and `forceSignOut` for this render of the provider. */
export function buildSignOut(deps: {
  auth: AuthState;
  authStateRef: { current: AuthState };
  pendingSwitchWipe: { current: { pubkey: string; priorOwner: string | null; wipe: () => Promise<void> } | null };
  sessionRef: { current: { accessToken: string; authUid: string } | null };
  setAuth: Dispatch<SetStateAction<AuthState>>;
  setRevalidationExpired: Dispatch<SetStateAction<boolean>>;
  cancelLocalOnlyGraduation: ReturnType<typeof buildLocalVault>['cancelLocalOnlyGraduation'];
  cancelRemintRetry: () => void;
  releaseChangeHold: () => void;
  supabase: SupabaseClient;
  AUTH_STORAGE_KEY: string;
}) {
  const {
    auth,
    authStateRef,
    pendingSwitchWipe,
    sessionRef,
    setAuth,
    setRevalidationExpired,
    cancelLocalOnlyGraduation,
    cancelRemintRetry,
    releaseChangeHold,
    supabase,
    AUTH_STORAGE_KEY,
  } = deps;

  async function signOut(opts?: { keepUnsyncedNotes?: boolean }) {
    // Stop the desktop local bridge listener as the very first step:
    // NotesView stays mounted briefly while a sign-out flushes (5.2).
    void stopBridge();
    const shortcutCutoff = Date.now();
    const curAuth = authStateRef?.current ?? auth;
    const tabPubkey =
      curAuth.status === 'authenticated' || curAuth.status === 'device_limit_reached' || curAuth.status === 'phrase_replaced'
        ? curAuth.pubkey
        : null;
    const parkedSwitch = curAuth.status === 'device_limit_reached' && pendingSwitchWipe.current?.pubkey === curAuth.pubkey;
    // Vim's memory first, on every path below (spec 6.5, "Wiping"). Pass ''
    // on untrusted or stale-tab exits so tab vimrc mappings do not linger in RAM.
    const wipeVimrc = !isTrustedDevice() || tabPubkey === null || parkedSwitch || !ownsLocalData(tabPubkey);
    wipeVim(wipeVimrc ? '' : undefined);
    if (curAuth.status === 'device_limit_reached' && curAuth.localOnly) {
      cancelLocalOnlyGraduation();
      return;
    }
    dismissMfaPrompt();
    setRevalidationExpired(false);
    // Before anything else: a pending re-mint would authenticate this
    // phrase again minutes after the user signed out.
    cancelRemintRetry();
    // Also before the first await. Work that started while signed in can
    // end after the wipe below: a sync pass, a sign-in's own phrase write,
    // a revalidation. From here none of it may write the phrase back or
    // put the vault back on screen (liveSignIn.ts). The stale-tab exit
    // needs it too, so this tab's old account never writes over the new one.
    endLiveSignIn();
    wipeMedia();
    // A stale tab must neither flush nor wipe another account's rows. Always
    // read the database mirror so a stale localStorage marker cannot override
    // a foreign owner, then recheck the marker after the await (signOutOwnership.test.ts).
    const lostOwner = async (key: string) => {
      if (!ownsLocalData(key)) return true;
      const mirror = await readOwnerMirror();
      if (!ownsLocalData(key)) return true;
      return mirror !== null ? mirror !== key : !ownsLocalData(key, false);
    };
    if (tabPubkey === null || parkedSwitch || await lostOwner(tabPubkey)) {
      // A pass from OUR account may still be in flight in this tab; the
      // shared cursor now belongs to the other account, so that pass
      // must not persist into it. resumeSync() runs on the next
      // authentication.
      suspendSync();
      // A status with no pubkey owns no vault here, but the custody
      // choice does own the OAuth session that put it on screen: its
      // Back button has to end that session or the next boot lands on
      // the same screen. Ask the authority whether the live session is
      // still the one this status hydrated, so a tab whose account
      // another tab replaced cannot sign that account out.
      if (curAuth.status === 'oauth_custody_choice') {
        const pending = takePendingCustodyPhrase(curAuth);
        const { data } = await supabase.auth.getSession();
        const sameSession = data.session?.user.id === curAuth.authUid;
        if (sameSession) {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          clearSupabaseAuthKeys();
        }
        if (pending) {
          await removeMatchingCopies(PHRASE_STORAGE_KEY, async (value) =>
            (isWrappedEnvelope(value) ? await unwrapStoredEnvelope(value).catch(() => null) : value) === pending.phrase);
          await removeMatchingCopies(SHOW_PHRASE_ONCE_KEY, (value) => value === pending.pubkey);
          if (sameSession || (!data.session && ownsLocalData(pending.pubkey))) {
            clearLocalDataKey();
            dropSessionSeal();
            trustAwareStorage.removeItem(OAUTH_FLAG_KEY);
          }
        }
      }
      // A replaced phrase whose notes are not here: its stored copy would bring
      // the screen back at the next start. Only while that copy is still this phrase.
      if (curAuth.status === 'phrase_replaced') {
        const { phrase } = curAuth;
        await removeMatchingCopies(PHRASE_STORAGE_KEY, async (value) =>
          (isWrappedEnvelope(value) ? await unwrapStoredEnvelope(value).catch(() => null) : value) === phrase);
      }
      // This tab's own switch into another account met the device limit: the
      // phrase and session it minted are the arriving account's and must go, or
      // the next start signs it back in. Each copy goes only while it is still
      // that account's. The session is found by its stored token: getSession
      // answers null for an expired session it cannot refresh but leaves on disk.
      if (parkedSwitch) {
        pendingSwitchWipe.current = null;
        // This switch never opened the incoming vault, so it has no flush (authInvariants.test.ts).
        curAuth.encryptionKey.fill(0);
        curAuth.signingPrivateKey.fill(0);
        curAuth.fpPepper.fill(0);
        clearLocalDataKey();
        dropSessionSeal();
        const { phrase, pubkey } = curAuth;
        await removeMatchingCopies(PHRASE_STORAGE_KEY, async (value) =>
          (isWrappedEnvelope(value) ? await unwrapStoredEnvelope(value).catch(() => null) : value) === phrase);
        const sessions = await removeMatchingCopies(AUTH_STORAGE_KEY, (value) => {
          const token = storedAccessToken(value);
          return token !== null && jwtPayloadPubkey(token) === pubkey;
        });
        // And its copy sealed under the arriving phrase's key (sessionSeal.ts).
        const arrivingKey = sessionSealKeyFor(phrase);
        const sealed = arrivingKey
          ? await removeMatchingCopies(sealedName(AUTH_STORAGE_KEY), (value) => {
            const opened = openSessionWith(AUTH_STORAGE_KEY, value, arrivingKey);
            const token = opened !== null ? storedAccessToken(opened) : null;
            return token !== null && jwtPayloadPubkey(token) === pubkey;
          })
          : [];
        const opened = sealed.map((v) => (arrivingKey ? openSessionWith(AUTH_STORAGE_KEY, v, arrivingKey) : null)).filter((v): v is string => v !== null);
        for (const value of [...sessions, ...opened]) {
          await supabase.auth.admin.signOut(storedAccessToken(value)!, 'local').catch(() => {});
        }
      }
      // The PIN wrap an untrusted tab keeps in its own sessionStorage is this
      // tab's account's, whoever owns the shared storage now.
      clearAccountTabState();
      clearTabPinWrapCopy();
      sessionRef.current = null;
      // This return shows the sign-in screen without clearing the phrase, one of
      // the two ways an install holds a phrase it is not using. The logged
      // reason says which half of the test sent us here.
      logAuthEvent('auth:signout-early-return', {
        reason: tabPubkey === null ? 'no-pubkey' : 'not-owner',
        status: curAuth.status,
      });
      setAuth({ status: 'onboarding' });
      return;
    }

    // This tab owns the shared storage, so it tells the others, before its
    // first credential removal: the notice refuses their older work, so none of them
    // writes the phrase back after the wipe below, and each leaves the
    // vault. The stale-tab exit above must not say it, because the storage
    // belongs to the account another tab signed in.
    announceSignOut();
    // The mark that this sign-out began: a page that ends before the last step
    // leaves it, and the next start finishes the job (signOutFinish.ts). A
    // sign-in that goes live meanwhile removes it, which the checks below read.
    const signOutMark = beginSignOutMark('signout', { chosen: !opts?.keepUnsyncedNotes, owner: tabPubkey });
    const forgetMarkdown = !!opts?.keepUnsyncedNotes || !isTrustedDevice();
    markPhoneShareInboxPending('device');
    // The credentials go now, not after the flush, which can run for ten
    // seconds: a tab that loads in that span must find no phrase to boot
    // from. The flush below reads the keys in memory, never these. Leaving
    // them behind on a shared computer would also let the previous user
    // unlock with a fingerprint or a PIN after signing out.
    trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
    removeBiometricCredential('signout');
    removePinWrappedPhrase();
    // A phrase change this device did not finish holds the new phrase.
    removePendingPhraseChange();
    releaseChangeHold();
    // Again, now that the credentials are gone: it reaches a tab that read
    // the phrase between the two lines, and it lands where a full store
    // refused the first one, because the removals freed the room.
    announceSignOut();
    // A phone's scheduled reminders carry this account's titles, and the OS
    // rings them whoever is signed in. They go now, while the map that names
    // them exists (the wipe below removes it), and no plan schedules behind
    // them, because the live sign-in ended above.
    await cancelPhoneReminders();
    const takenOver = async () =>
      !holdsSignOutMark(signOutMark) || await lostOwner(tabPubkey) || !holdsSignOutMark(signOutMark);
    const leaveTab = () => {
      endSignOutMark(signOutMark);
      clearAccountTabState();
      clearTabPinWrapCopy();
      wipeVim('');
      sessionRef.current = null;
      logAuthEvent('auth:signout-early-return', { reason: 'taken-during-flush', status: curAuth.status });
      setAuth({ status: 'onboarding' });
      return;
    };
    if (await takenOver()) return leaveTab();
    // The flush below can outlive this function when it times out. Its
    // settings sync takes this stamp, which the notice at the end of the
    // sign-out makes stale, so a late answer writes nothing back.
    const flushStamp = signInStamp();
    let flushing = true;
    const mayFlush = () => flushing && ownsLocalData(tabPubkey) && holdsSignOutMark(signOutMark);

    // Best-effort final flush, so notes since the last sync survive the wipe.
    // flushOnly skips the heartbeat gate, which a revoked device fails before
    // the push. A device that removed itself still writes; one removed from
    // elsewhere has its session refused, so the forced sign-out keeps its rows.
    // Also runs from the device-cap state: a blocked device can carry dirty rows
    // from an earlier signed-in life here, and link-pubkey has stamped its session.
    const localOnlySession =
      (curAuth.status === 'authenticated' && curAuth.localOnly) || isLocalOnly() || isUnsyncedLocalVault();
    let flushSettled = true;
    let importDeferred = false;
    let revokeSettled = true;
    let keepFillOutbox = Boolean(opts?.keepUnsyncedNotes);
    if (!keepFillOutbox && curAuth.status !== 'authenticated') {
      keepFillOutbox = true;
    }
    if (!localOnlySession && (curAuth.status === 'authenticated' || curAuth.status === 'device_limit_reached')) {
      // Time-boxed so a slow server cannot stall the sign-out: 10 s for the
      // flush, then 6 s of its own for the revoke. Its two round trips (nonce,
      // signed revoke) must both land before `/logout` deletes the session row,
      // or the second call fails and the device stays unrevoked.
      const timeout = (ms: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, ms));
      const raceWithDeadline = async (task: Promise<void>, ms: number) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          task,
          new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); }),
        ]);
        clearTimeout(timer);
      };
      // The confirm named the files this wipe destroys. Their entries go
      // with them, or the next sign-in pulls back entries that cannot open.
      if (!opts?.keepUnsyncedNotes) {
        await dropReferencesToBlobsOnlyHere().catch(() => {
          // A failed edit leaves the entries as they were; the wipe still runs.
        });
      }
      // Voluntary sign-out: adopt any sealed phone autofill outbox items
      // (new passkeys / logins saved while offline) BEFORE counting & flushing
      // dirty notes to the server so nothing saved in VaultInbox/ is lost.
      if (!opts?.keepUnsyncedNotes && curAuth.status === 'authenticated') {
        try {
          const outboxMod = await import('./useFillOutbox');
          const drained = await outboxMod.drainPhoneFillOutbox({
            account: curAuth.pubkey,
            phrase: curAuth.phrase,
            isCurrent: () => ownsLocalData(tabPubkey) && holdsSignOutMark(signOutMark),
          });
          if (drained.kept > 0) keepFillOutbox = true;
        } catch {
          keepFillOutbox = true;
        }
      }
      // A failed count is not an empty one: flush as if rows were waiting,
      // and never let a database hiccup stop the sign-out halfway.
      const dirtyCount = await countUnsyncedNotes().catch(() => 1);
      // A settings change waits for the next pass, up to 30 seconds, and the
      // wipe below removes the cache that holds it.
      const settingsDirty = hasUnpushedSettings();
      // Step 3: a list of current versions this device has not published (a developer build only).
      const versionListPending = await versionListPendingHere();
      if (dirtyCount > 0 || settingsDirty || versionListPending) {
        flushSettled = false;
        const flushWork = (async () => {
          try {
            if (dirtyCount > 0) {
              // Retry while a regular sync pass holds the mutex - its own
              // push phase flushes the same rows, but don't rely on its
              // timing; wait for a slot and flush deterministically.
              for (let attempt = 0; attempt < 20; attempt++) {
                if (!mayFlush()) return;
                const r = await sync(supabase, curAuth.pubkey, curAuth.encryptionKey, curAuth.deviceId, undefined, undefined, undefined, { flushOnly: true, stillCurrent: mayFlush });
                if (r.ran) { importDeferred = false; break; }
                if (r.importDeferred) importDeferred = true;
                await timeout(250);
              }
            }
            if (settingsDirty && mayFlush()) await syncUserSettings(supabase, curAuth.pubkey, curAuth.encryptionKey, undefined, flushStamp, mayFlush);
            if (versionListPending) await flushVersionListHere(supabase, curAuth, mayFlush);
          } catch {
            // Dead session or offline - nothing more this side can do;
            // the wipe below decides what survives.
          }
          // The retries can finish without saving the notes. Only a running flush still needs its keys.
          flushSettled = true;
        })();
        await raceWithDeadline(flushWork, 10000);
        flushing = false;
        // A deferred flush never got a chance to rescue the edits.
        if (importDeferred) {
          opts = { ...opts, keepUnsyncedNotes: true };
          keepFillOutbox = true;
        }
      }
      if (flushSettled && curAuth.status === 'authenticated') {
        revokeSettled = false;
        const revokeWork = (async () => {
          try {
            const session = await supabase.auth.getSession();
            const token = session.data.session?.access_token;
            const uid = session.data.session?.user.id;
            if (token && uid) {
              await revokeDevice({
                supabase,
                accessToken: token,
                authUid: uid,
                account: curAuth.pubkey,
                signingPrivateKey: curAuth.signingPrivateKey,
                targetDeviceId: curAuth.deviceId,
              });
            }
          } catch {
            // Don't block sign-out if revoke fails (offline, already
            // revoked via forceSignOut, etc.).
          }
          revokeSettled = true;
        })();
        await raceWithDeadline(revokeWork, 6000);
      }
    }

    // The flush can take ten seconds, and another tab may have signed in
    // meanwhile: everything below would remove that sign-in's phrase, session
    // and settings, or wipe notes it just pulled. Ask again before any shared
    // wipe runs (signOutFinish.test.ts).
    if (await takenOver()) return leaveTab();

    // A large upload this device began and did not finish keeps its parts
    // in the storage until it is aborted, and the wipe below forgets its
    // resume row: abort each first, while this account's storage is still
    // known and its record still opens (before the keys go and the storage
    // is forgotten below). A local-only vault reaches no storage. Best
    // effort, at most 3 s.
    if (!localOnlySession) {
      await abortOpenUploads(supabase, tabPubkey, 3000);
      if (await takenOver()) return leaveTab();
    }

    // Invariant: no key is zeroed while a timed-out flush runs; it would push undecryptable ciphertext over a
    // good server copy. Zeroing at all narrows the window for heap dumps.
    // A sign-out that keeps unsynced notes keeps an unpushed settings change
    // too: it exists nowhere else. Read before the local data key goes.
    const keepSettings = !!opts?.keepUnsyncedNotes && hasUnpushedSettings();
    if (flushSettled && (curAuth.status === 'authenticated' || curAuth.status === 'device_limit_reached')) {
      curAuth.encryptionKey.fill(0);
      if (revokeSettled) curAuth.signingPrivateKey.fill(0);
      // Same guard: a still-running flush updates note rows, and under
      // sealed writes those updates need the local data key.
      clearLocalDataKey();
    }
    // A replaced phrase flushes nothing: the server takes no write from it.
    if (curAuth.status === 'phrase_replaced') {
      curAuth.encryptionKey?.fill(0);
      clearLocalDataKey();
    }
    // Run the lock wipes before deleting Shared Spaces, even if a timed-out
    // sync still needs the local key.
    dropMeaningIndex();

    // From here the wipe is in progress: block new sync passes and strip an
    // in-flight one of the right to persist its cursor or heal state, or it
    // re-creates privacynotes.lastSync after the removal and wiped rows are
    // never pulled again. The finally resumes sync even when the wipe throws,
    // or the tab looks signed in while every sync pass is a silent no-op.
    // _authenticateWithPhrase resumes it too.
    suspendSync();
    try {
      // Wipe secrets from both stores. The trust flag stays: it is a
      // preference, not a secret, and the next sign-in defaults to what the
      // user last chose.
      logAuthEvent('auth:signout-wipe', { keepUnsynced: !!opts?.keepUnsyncedNotes });
      trustAwareStorage.removeItem(OAUTH_FLAG_KEY);
      trustAwareStorage.removeItem('privacynotes.lastSync');
      // Drop the fast-boot cache - a signed-out device must never boot
      // straight into the authenticated state. The registration marker
      // goes too so the next sign-in re-registers properly.
      clearCachedAccountFlags();
      clearRegistrationMarker();
      clearEverRegistered();
      clearReplacedAccount();
      clearLocalOnlyFlagsSync();
      // Drop the settings-panel figures (device list, quota, storage
      // subs) alongside the other account-scoped caches. Keyed by pubkey
      // so a stale entry could not be read by another account anyway,
      // but leaving it would keep a signed-out account's numbers on
      // disk for no reason. See accountPanelCache.ts.
      clearPanelCache();
      const downloads = clearAccountScopedUiState(shortcutCutoff);
      // The own storage of the account that leaves, and its secret, on every
      // sign-out, a forced one too (own-storage.md, PR 4, rule 10).
      const forgotten = forgetAccountStorage(tabPubkey, forgetMarkdown);
      // The mass delete guard's hold names notes a forced sign-out keeps
      // (clearLocalDatabase below), so it stays with them; any other
      // sign-out wipes the notes and the hold together.
      if (!opts?.keepUnsyncedNotes) {
        clearMassDeleteState();
        clearFlushStashKeys();
      }
      // The PIN hash and salt cache, lockout counters and unlock marker are
      // account-scoped: the next account signing in on this browser must not
      // inherit them.
      clearPinCache();
      const [, storageCleared] = await Promise.all([downloads, forgotten]);
      if (await takenOver()) return leaveTab();
      // Wipe notes and blob caches: they are the prior account's data and would
      // feed processPendingUploads on the next sign-in. PUBKEY_OWNER_KEY survives
      // so a same-user sign-in skips the mismatch wipe; forced sign-outs keep the
      // dirty rows the flush could not save until then. A refused clear must not
      // stop the rest, or the tab stays on a vault whose sign-in ended
      // (liveSignIn.ts); what it leaves is sealed under a key nobody holds.
      let cleared = true;
      await clearLocalDatabase({ keepUnsyncedNotes: opts?.keepUnsyncedNotes, owner: tabPubkey }).catch((err: unknown) => {
        cleared = false;
        logAuthEvent('auth:signout-wipe-failed', { name: (err as Error | null)?.name });
      });
      if (await takenOver()) return leaveTab();
      await clearPhoneShareInbox('device');
      const store = await import('./collab/collabStore').catch(() => null);
      if (await takenOver()) return leaveTab();
      await store?.clearCollabStore().catch(() => {});
      const spaces = await import('./collab/sharedSpacesIndex').catch(() => null);
      if (await takenOver()) return leaveTab();
      spaces?.clearSharedSpaceList();
      if (!localOnlySession && !flushSettled) {
        keepFillOutbox = true;
      }
      const fill = await import('./phoneFillCopy').catch(() => null);
      if (await takenOver()) return leaveTab();
      await fill?.clearPhoneAutofill({ mode: keepFillOutbox ? 'keep-outbox' : 'all' }).catch(() => {});
      if (await takenOver()) return leaveTab();
      await clearCxpPendingImport();
      if (await takenOver()) return leaveTab();
      // Also clear the cached user-settings blob. Without this, signing
      // in as a different user in the same browser inherits the previous
      // user's `welcomeNoteSeeded: true` flag from localStorage, and the
      // welcome note never seeds for the new account. Another account's
      // sign-in still takes a kept cache with the owner-mismatch wipe. A kept
      // cache loses its PIN fields, and the tab's copy of them goes either way.
      clearLocalSettings(keepSettings);
      sessionRef.current = null;
      // Local-only vaults hold no server session and sign out offline.
      let pendingRemote: Promise<unknown> | undefined;
      if (!localOnlySession) {
        // scope must be 'local': the supabase-js default 'global' revokes the
        // sessions on every device, so each SessionExpiredModal recovery would
        // sign every other device out in a loop. A deadline, so a request that
        // never answers cannot hold the sweep below. The mark stays until the
        // request settles, and its late end sweeps again: the library can write
        // a refreshed session back before it gives up.
        const remote = supabase.auth.signOut({ scope: 'local' });
        let remoteDeadline: ReturnType<typeof setTimeout> | undefined;
        const remoteAnswer = await Promise.race([
          remote.then((answer) => answer, () => ({ error: { name: 'AuthUnknownError' } })),
          new Promise<null>((resolve) => { remoteDeadline = setTimeout(() => resolve(null), 4000); }),
        ]);
        clearTimeout(remoteDeadline);
        if (remoteAnswer === null) pendingRemote = remote;
        const signOutError = remoteAnswer === null ? { name: 'deadline' } : remoteAnswer.error;
        // The call can fail and leave the session on disk: an expired token whose
        // refresh cannot reach the network errors before auth-js removes it. With
        // the phrase gone the next boot would hydrate that session, so the sweep
        // below removes it whatever the network says.
        if (signOutError) logAuthEvent('auth:signout-remote-failed', { name: signOutError.name });
        // The same question as after the flush, for the wait on the auth
        // server: a sign-in that went live meanwhile keeps its session,
        // phrase and settings, and no notice signs its tabs out.
        if (await takenOver()) {
          endSignOutMark(signOutMark);
          clearAccountTabState();
          wipeVim('');
          logAuthEvent('auth:signout-early-return', { reason: 'taken-during-remote', status: curAuth.status });
          setAuth({ status: 'onboarding' });
          return;
        }
      }
      clearSupabaseAuthKeys();
      // The end, told and cleaned again. Work that began after the first
      // notice, such as a tab opened during the flush, could write a
      // credential meanwhile: this notice makes every stamp taken during the
      // sign-out stale, and the removals take what was written before it.
      // Notice first, so a write in between is refused or undone by its own
      // second check (liveSignIn.ts).
      announceSignOut();
      trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
      removeBiometricCredential('signout');
      removePinWrappedPhrase();
      removePendingPhraseChange();
      clearLocalSettings(keepSettings);
      if (localOnlySession && cleared && !opts?.keepUnsyncedNotes && holdsSignOutMark(signOutMark) && ownsLocalData(tabPubkey)) setSyncPaused(false);
      if (!pendingRemote) {
        if (storageCleared && cleared) endSignOutMark(signOutMark);
        // Only now: auth-js read the session through the seal for /logout.
        dropSessionSeal();
      } else {
        void pendingRemote.then(async () => {
          if (await takenOver()) return;
          clearSupabaseAuthKeys();
          if (storageCleared && cleared) endSignOutMark(signOutMark);
          dropSessionSeal();
        }, () => {});
      }
      setAuth({ status: 'onboarding' });
    } finally {
      resumeSync();
    }
  }

  /**
   * Hard sign-out triggered by a server-side signal (e.g. device was
   * revoked from another device, caught via the heartbeat RPC). Same
   * cleanup as `signOut` plus a console log so the cause is traceable.
   */
  async function forceSignOut(reason?: string) {
    if (reason) console.info('[auth] forced sign-out:', reason);
    // Server-triggered - the user never chose data destruction, so
    // unsynced rows survive the wipe when the final flush cannot reach
    // the server. They push after the next same-pubkey sign-in.
    await signOut({ keepUnsyncedNotes: true });
  }

  return { signOut, forceSignOut };
}
