// The sign-out of the auth provider, chosen or forced: what leaves this device, in which order,
// and what a forced sign-out keeps. The functions are the provider's own. AuthProvider (auth.tsx)
// calls buildSignOut on every render and hands in its state, refs, setters and the one auth
// client, so each function closes over that render. No state, no hook and no client is created here.
// Imported only by auth.tsx and the modules split out of it (tests/authModules.test.ts).
// Seams and traps: docs/internal/refactor-auth.md
import type { Dispatch, SetStateAction } from 'react';
import type { SupabaseClient } from '@notes/shared';
import { clearLocalDataKey } from './localKey';
import { stopBridge } from './bridge/bridgeNative';
import { clearMassDeleteState } from './massDelete';
import { abortOpenUploads, clearLocalDatabase, countUnsyncedNotes, dropReferencesToBlobsOnlyHere } from './notesRepo';
import { sync, suspendSync, resumeSync } from './sync';
import { clearLocalSettings, clearTabPinWrapCopy, hasUnpushedSettings, syncUserSettings } from './userSettings';
import { dismissMfaPrompt } from './mfaStep';
import { trustAwareStorage } from './trustStorage';
import { dropSessionSeal, openSessionWith, sealedName, sessionSealKeyFor } from './sessionSeal';
import { clearEverRegistered, revokeDevice } from './devices';
import { clearPanelCache } from './accountPanelCache';
import { removeBiometricCredential, removePinWrappedPhrase } from './biometric';
import { isWrappedEnvelope, unwrapStoredEnvelope } from './phraseAtRest';
import { removeMatchingCopies, storedAccessToken } from './credentialCopies';
import { clearPhoneShareInbox, markPhoneShareInboxPending } from './signOutFinish';
import {
  announceSignOut,
  beginSignOutMark,
  endSignOutMark,
  holdsSignOutMark,
  endLiveSignIn,
  signInStamp,
} from './liveSignIn';
import { clearPinCache } from './pin';
import {
  PHRASE_STORAGE_KEY,
  OAUTH_FLAG_KEY,
  ownsLocalData,
  clearAccountScopedUiState,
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
    const curAuth = authStateRef?.current ?? auth;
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
    // Stale tab: another tab signed a DIFFERENT account into this
    // browser after we authenticated, so the shared Dexie database and
    // localStorage now belong to that account. Everything below would
    // act on their data with our identity - the final sync would push
    // THEIR rows to OUR account, and the wipe would delete their notes,
    // settings and stored phrase. This path is reached without any user
    // intent: a revoked device (our row was revoked when they signed
    // out) makes the heartbeat force a sign-out here. Drop this tab's
    // own state and leave the shared storage alone.
    //
    // Keys are deliberately not zeroed: a sync may still be in flight in
    // this tab, and zeroing mid-write would push garbage ciphertext.
    // Dropping the state releases them for GC.
    //
    // The test reads the pubkey off whichever status carries one rather
    // than off `authenticated` alone, because the wipe below is what
    // needs protecting and every status reaches it. A device-cap sign-out
    // carries a pubkey and was skipping the check entirely; the custody
    // screen's Back button carries none and ran the full wipe on data it
    // never owned.
    const tabPubkey =
      auth.status === 'authenticated' || auth.status === 'device_limit_reached' || auth.status === 'phrase_replaced'
        ? auth.pubkey
        : null;
    if (tabPubkey === null || !ownsLocalData(tabPubkey)) {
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
      if (auth.status === 'oauth_custody_choice') {
        const { data } = await supabase.auth.getSession();
        if (data.session?.user.id === auth.authUid) {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          clearSupabaseAuthKeys();
        }
      }
      // This tab's own switch into another account met the device limit, so
      // the marker still names the prior account and the test above sends us
      // here. The phrase this sign-in stored and the session it minted are
      // the arriving account's, and the sign-out has to take them, or the next
      // start signs that account back in. Each copy goes only while it is
      // still this account's, store by store, so a newer sign-in and the
      // prior account keep theirs. The session is found by its stored token,
      // not through getSession, which answers null for an expired session it
      // cannot refresh while that session stays on disk. The prior account's
      // data, wraps and tabs are not this status's to touch.
      // The screen of a replaced phrase whose notes are not here (or not any
      // more): its stored copy would only bring the screen back at the next
      // start. Only while that copy is still this phrase.
      if (auth.status === 'phrase_replaced') {
        const { phrase } = auth;
        await removeMatchingCopies(PHRASE_STORAGE_KEY, async (value) =>
          (isWrappedEnvelope(value) ? await unwrapStoredEnvelope(value).catch(() => null) : value) === phrase);
      }
      if (auth.status === 'device_limit_reached' && pendingSwitchWipe.current?.pubkey === auth.pubkey) {
        pendingSwitchWipe.current = null;
        const { phrase, pubkey } = auth;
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
      clearTabPinWrapCopy();
      sessionRef.current = null;
      // This return shows the sign-in screen WITHOUT clearing the phrase, so
      // it is one of the two ways an install ends up holding a phrase it is
      // not using. Name it, or the next report is another evening of
      // inference: the reason says which half of the test sent us here.
      // Spec: docs/internal/plans/oauth-redirect-binding-handoff.md (section 8.8)
      logAuthEvent('auth:signout-early-return', {
        reason: tabPubkey === null ? 'no-pubkey' : 'not-owner',
        status: auth.status,
      });
      setAuth({ status: 'onboarding' });
      return;
    }

    // This tab owns the shared storage, so it tells the others, before its
    // first await: the notice refuses their older work, so none of them
    // writes the phrase back after the wipe below, and each leaves the
    // vault. The stale-tab exit above must not say it, because the storage
    // belongs to the account another tab signed in.
    announceSignOut();
    // The mark that this sign-out began, with its first removal: a page that
    // ends before the last step below leaves it, and the next start finishes
    // the job (signOutFinish.ts, beta.privacynotes.app #211). A sign-in that
    // goes live meanwhile removes it, which the checks below read.
    const signOutMark = beginSignOutMark('signout', { chosen: !opts?.keepUnsyncedNotes });
    markPhoneShareInboxPending();
    // The credentials go now, not after the flush, which can run for ten
    // seconds: a tab that loads in that span must find no phrase to boot
    // from. The flush below reads the keys in memory, never these. Leaving
    // them behind on a shared computer would also let the previous user
    // unlock with a fingerprint or a PIN after signing out (gap #17).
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
    // The flush below can outlive this function when it times out. Its
    // settings sync takes this stamp, which the notice at the end of the
    // sign-out makes stale, so a late answer writes nothing back.
    const flushStamp = signInStamp();

    // Best-effort final flush - push any dirty notes to the server
    // before wiping local data. Without this, notes created between the
    // last sync pass and sign-out are silently lost. flushOnly skips the
    // heartbeat gate on purpose: a revoked device fails that gate
    // (DeviceRevokedError) before the push phase ever runs. A device whose
    // row is gone while its session is not marked (it removed itself)
    // still writes, so its unsynced rows are saved. The server refuses the
    // session of a device that was removed from elsewhere, so that flush
    // fails and the forced sign-out keeps the unsynced rows on the device.
    // Also runs from the device-cap state - a blocked device can
    // carry dirty rows from an earlier authenticated life on this
    // browser, and link-pubkey has already stamped its session.
    const localOnlySession =
      (curAuth.status === 'authenticated' && curAuth.localOnly) || isLocalOnly() || isUnsyncedLocalVault();
    let flushSettled = true;
    let revokeSettled = true;
    let keepFillOutbox = Boolean(opts?.keepUnsyncedNotes);
    if (!keepFillOutbox && curAuth.status !== 'authenticated') {
      keepFillOutbox = true;
    }
    if (!localOnlySession && (auth.status === 'authenticated' || auth.status === 'device_limit_reached')) {
      // Time-boxed so a cold or slow server cannot stall the sign-out UI
      // forever. Dirty rows get a 10s flush budget, and device revocation
      // gets its own 6s budget afterward: `revoke-device` takes two sequential
      // edge-function round trips (nonce + signed revoke), and timing out
      // mid-revoke lets `/logout` below delete the session row out from under
      // the second call (403) and leave the device unrevoked (#119).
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
                const r = await sync(supabase, auth.pubkey, auth.encryptionKey, auth.deviceId, undefined, undefined, undefined, { flushOnly: true });
                if (r.ran) break;
                await timeout(250);
              }
            }
            if (settingsDirty) await syncUserSettings(supabase, auth.pubkey, auth.encryptionKey, undefined, flushStamp);
            if (versionListPending) await flushVersionListHere(supabase, auth, () => ownsLocalData(tabPubkey));
          } catch {
            // Dead session or offline - nothing more this side can do;
            // the wipe below decides what survives.
          }
          flushSettled = true;
        })();
        await raceWithDeadline(flushWork, 10000);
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
                account: auth.pubkey,
                signingPrivateKey: auth.signingPrivateKey,
                targetDeviceId: auth.deviceId,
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

    // The flush can take ten seconds, and the storage this tab owned at the
    // start may have changed hands in that span: another tab signed in, this
    // account or another one. Everything below would remove that sign-in's
    // phrase, session and settings, and for another account wipe the notes
    // it just pulled (beta.privacynotes.app #213 item 4). So the question is
    // asked again: the owner marker for another account, the mark for any
    // sign-in that went live. The storage is theirs now; this tab only leaves.
    // The keys stay as they are for the same reason as the stale-tab exit.
    if (!ownsLocalData(tabPubkey) || !holdsSignOutMark(signOutMark)) {
      endSignOutMark(signOutMark);
      clearTabPinWrapCopy();
      sessionRef.current = null;
      logAuthEvent('auth:signout-early-return', { reason: 'taken-during-flush', status: auth.status });
      setAuth({ status: 'onboarding' });
      return;
    }

    // A large upload this device began and did not finish keeps its parts
    // in the storage until it is aborted, and the wipe below forgets its
    // resume row: abort each first, while this account's storage is still
    // known and its record still opens (before the keys go and the storage
    // is forgotten below). A local-only vault reaches no storage. Best
    // effort, at most 3 s.
    if (!localOnlySession) await abortOpenUploads(supabase, tabPubkey, 3000);

    // Best-effort zeroing of key material in memory before dropping refs.
    // JS can't guarantee the GC hasn't copied the buffers, but this
    // reduces the window of exposure to heap dumps. Skipped when the
    // flush above timed out and is still running: encryptNote with a
    // zeroed key would push undecryptable ciphertext over a good server
    // copy. Dropping the state releases the buffers for GC instead
    // (same trade as the stale-tab path at the top of this function).
    // A sign-out that keeps the unsynced notes keeps a settings change the
    // server has not seen too (folders, trackers, lists): it exists nowhere
    // else. Read before the local data key goes.
    const keepSettings = !!opts?.keepUnsyncedNotes && hasUnpushedSettings();
    if (flushSettled && (auth.status === 'authenticated' || auth.status === 'device_limit_reached')) {
      auth.encryptionKey.fill(0);
      if (revokeSettled) auth.signingPrivateKey.fill(0);
      // Same guard: a still-running flush updates note rows, and under
      // sealed writes those updates need the local data key.
      clearLocalDataKey();
    }
    // A replaced phrase flushes nothing: the server takes no write from it.
    if (auth.status === 'phrase_replaced') {
      auth.encryptionKey?.fill(0);
      clearLocalDataKey();
    }

    // From here on the wipe is in progress: block new sync passes and
    // strip the in-flight one (if the flush above lost its mutex race
    // against it) of the right to persist cursor or heal state. Without
    // this, a pass outliving sign-out re-created privacynotes.lastSync
    // AFTER the removal below, and rows wiped locally but behind the
    // resurrected cursor were never re-pulled on the next same-user
    // sign-in. The finally guarantees resumeSync even when the wipe
    // throws (Dexie storage pressure, a blocked delete) - otherwise a
    // failed sign-out left a still-authenticated-looking tab whose
    // every sync pass silently no-oped. _authenticateWithPhrase also
    // calls resumeSync defensively.
    suspendSync();
    try {
      // Wipe secrets from both backing stores. The trust flag stays -
      // it's not a secret, just a UX preference, so the next sign-in
      // defaults to whatever the user last chose. Clearing it would
      // mean a user who bio-unlocked once, signed out, and re-signed-in
      // would default to untrusted (sessionStorage) and lose their
      // trusted-device convenience. See gap #28.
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
      clearAccountScopedUiState();
      // The own storage of the account that leaves, and its secret, on every
      // sign-out, a forced one too (own-storage.md, PR 4, rule 10).
      { const asked = performance.now(); void import('./ownStorageNative').then((m) => m.forgetStorage(asked)).catch(() => {}); }
      // The mass delete guard's hold names notes a forced sign-out keeps
      // (clearLocalDatabase below), so it stays with them; any other
      // sign-out wipes the notes and the hold together.
      if (!opts?.keepUnsyncedNotes) clearMassDeleteState();
      // The PIN hash/salt cache, lockout counters, and unlock marker are
      // account-scoped: the next account signing in on this browser must
      // not inherit them (the removed legacy-PIN migration once
      // resurrected exactly this cache into a new account's settings).
      clearPinCache();
      // Wipe notes + blob caches. Rows written under the seal are
      // ciphertext at rest and rows predating it are still plaintext,
      // and either way they are the prior account's data: leaving them
      // would also feed processPendingUploads on the next
      // sign-in. PUBKEY_OWNER_KEY survives so a same-user re-sign-in
      // skips the mismatch wipe; a different-user sign-in still gets
      // wiped via the check at the top of _authenticateWithPhrase.
      // Forced sign-outs pass keepUnsyncedNotes so dirty rows the flush
      // could not save survive until that same-user re-sign-in pushes
      // them (or the owner-mismatch wipe claims them).
      // A database that refuses the clear must not stop the rest: the tab
      // would stay on a vault whose sign-in has already ended, and whose
      // sync never runs again (liveSignIn.ts). What it leaves is sealed
      // under a key nobody holds any more.
      await clearLocalDatabase({ keepUnsyncedNotes: opts?.keepUnsyncedNotes }).catch((err: unknown) => {
        logAuthEvent('auth:signout-wipe-failed', { name: (err as Error | null)?.name });
      });
      await clearPhoneShareInbox();
      if (!localOnlySession && !flushSettled) {
        keepFillOutbox = true;
      }
      await import('./phoneFillCopy')
        .then((m) => m.clearPhoneAutofill({ mode: keepFillOutbox ? 'keep-outbox' : 'all' }))
        .catch(() => {});
      // The Smart connections index is memory of this tab, one vector per
      // note of the account that leaves; the next account's notes view
      // builds its own (beta.privacynotes.app #214 item 4).
      dropMeaningIndex();
      // Also clear the cached user-settings blob. Without this, signing
      // in as a different user in the same browser inherits the previous
      // user's `welcomeNoteSeeded: true` flag from localStorage, and the
      // welcome note never seeds for the new account. Another account's
      // sign-in still takes a kept cache with the owner-mismatch wipe. A kept
      // cache loses its PIN fields, and the tab's copy of them goes either way.
      clearLocalSettings(keepSettings);
      sessionRef.current = null;
      // scope MUST be 'local'. The supabase-js default is 'global',
      // which revokes the user's sessions on EVERY device server-side.
      // With this call wired into the SessionExpiredModal's only
      // button, the default turned each recovery into a fresh kill:
      // sign in again on one device, every other device's next token
      // refresh 400s (refresh_token_not_found), its modal pops, and
      // the loop repeats - fleet-wide, confirmed in the auth logs on
      // 2026-08-25 for multiple users. A voluntary single-device
      // sign-out seeded the same cascade. "Sign out everywhere" is a
      // deliberate feature if we ever want it, never a default.
      // A deadline, so a request that never answers (a token past its expiry
      // whose refresh hangs) cannot hold the sweep below for as long as the
      // browser keeps it (beta.privacynotes.app #211). The mark stays until
      // the request settles, and its late end sweeps again: the library can
      // write a refreshed session back before it gives up.
      if (localOnlySession) {
        // Local-only vaults hold no server session: skip the remote /logout
        // call and 4s deadline wait so sign-out stays instant and offline.
        clearSupabaseAuthKeys();
        announceSignOut();
        trustAwareStorage.removeItem(PHRASE_STORAGE_KEY);
        removeBiometricCredential('signout');
        removePinWrappedPhrase();
        removePendingPhraseChange();
        clearLocalSettings(keepSettings);
        endSignOutMark(signOutMark);
        dropSessionSeal();
        setAuth({ status: 'onboarding' });
        return;
      }
      const remote = supabase.auth.signOut({ scope: 'local' });
      let remoteDeadline: ReturnType<typeof setTimeout> | undefined;
      const remoteAnswer = await Promise.race([
        remote.then((answer) => answer, () => ({ error: { name: 'AuthUnknownError' } })),
        new Promise<null>((resolve) => { remoteDeadline = setTimeout(() => resolve(null), 4000); }),
      ]);
      clearTimeout(remoteDeadline);
      const signOutError = remoteAnswer === null ? { name: 'deadline' } : remoteAnswer.error;
      // The call can decline and still report a clean sign-out: an access
      // token past its expiry whose refresh cannot reach the network returns
      // that error before auth-js reaches its own removal, leaving the
      // session on disk. The phrase is already gone by this point, so the
      // next boot cannot take the stored-phrase path and self-heal - it
      // hydrates whatever session it finds instead. The sweep is what makes
      // the removal independent of the network; the account-deletion path
      // has always done the same.
      if (signOutError) logAuthEvent('auth:signout-remote-failed', { name: signOutError.name });
      // The same question as after the flush, for the wait on the auth
      // server: a sign-in that went live meanwhile keeps its session,
      // phrase and settings, and no notice signs its tabs out.
      if (!ownsLocalData(tabPubkey) || !holdsSignOutMark(signOutMark)) {
        endSignOutMark(signOutMark);
        logAuthEvent('auth:signout-early-return', { reason: 'taken-during-remote', status: auth.status });
        setAuth({ status: 'onboarding' });
        return;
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
      if (remoteAnswer !== null) {
        endSignOutMark(signOutMark);
        // Only now: auth-js read the session through the seal for /logout.
        dropSessionSeal();
      } else {
        void remote.then(() => {
          if (!holdsSignOutMark(signOutMark)) return;
          clearSupabaseAuthKeys();
          endSignOutMark(signOutMark);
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
