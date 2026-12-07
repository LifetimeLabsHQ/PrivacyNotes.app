import { useState, useRef, type Dispatch, type SetStateAction, type RefObject } from 'react';
import { isDemoMode } from '../demo';
import { isUnsyncedLocalVault } from '../localOnly';
import { db } from '../db';
import { countOnlyOnThisDevice, listNeverBackedUp, maySkipSignOutConfirm } from '../neverBackedUp';
import { uploadBeforeSignOut, liveSignOutUploadDeps } from '../signOutUpload';
import { SessionExpiredModal } from './SessionExpiredModal';
import { countUnsyncedNotes } from '../notesRepo';
import { TypewriterLine } from '../LoadingScreen';
import { Button } from '../ui';
import { SignOutUnsentModal } from './SignOutUnsentModal';
import { SignOutConfirmModal } from './SignOutConfirmModal';
import type { Authed } from './shellTypes';
import type { SupabaseClient } from '@notes/shared';
import type { TFunction } from 'i18next';
import type { useShellState } from './useShellState';

/**
 * The state of the sign-out flow: the confirm, the signing-out notice, the upload that runs first, and the counts of
 * what exists only on this device.
 */
export function useSignOutState() {
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  // Covers the sign-out gap with a full-screen notice: signOut() awaits a
  // final sync + device revoke + local wipe before the view flips, which
  // otherwise looks like a frozen app for a second or two.
  const [signingOut, setSigningOut] = useState(false);
  /** A chosen sign-out first waits for its upload (signOutUpload.ts):
   *  'uploading' while it runs, with Cancel; 'unsent' when it could not
   *  finish, which asks before anything is wiped. */
  const [signOutUpload, setSignOutUpload] = useState<'uploading' | 'unsent' | null>(null);
  const signOutUploadAbort = useRef<AbortController | null>(null);
  const [signOutDontRemind, setSignOutDontRemind] = useState(false);
  /** Unsynced notes (dirty 1 or 2), and pictures or files the server does
   *  not hold, counted when the sign-out confirm opens - drive its warning. */
  const [unsyncedCount, setUnsyncedCount] = useState(0);
  const [unsyncedFiles, setUnsyncedFiles] = useState(0);
  /** The unsynced rows that exist on this device only, listed in the
   *  sign-out confirm so the person sees what a chosen sign-out costs. */
  const [neverBackedUpNotes, setNeverBackedUpNotes] = useState<Array<{ id: string; title: string }>>([]);
  return {
    showSignOutConfirm, setShowSignOutConfirm, signingOut, setSigningOut, signOutUpload, setSignOutUpload, signOutUploadAbort,
    signOutDontRemind, setSignOutDontRemind, unsyncedCount, setUnsyncedCount, unsyncedFiles, setUnsyncedFiles, neverBackedUpNotes,
    setNeverBackedUpNotes,
  };
}

/**
 * The sign-out flow: the click, the confirm, the upload that runs before a chosen sign-out, and its cancel.
 * Every `signOut` call of the notes view is in this file.
 */
export function useSignOutActions(args: {
  auth: Authed;
  setUnsyncedCount: Dispatch<SetStateAction<number>>;
  setUnsyncedFiles: Dispatch<SetStateAction<number>>;
  setNeverBackedUpNotes: Dispatch<SetStateAction<{ id: string; title: string; }[]>>;
  setSignOutDontRemind: Dispatch<SetStateAction<boolean>>;
  setShowSignOutConfirm: Dispatch<SetStateAction<boolean>>;
  signOutDontRemind: boolean;
  setSigningOut: Dispatch<SetStateAction<boolean>>;
  signOut: (opts?: { keepUnsyncedNotes?: boolean }) => Promise<void>;
  sessionExpired: boolean;
  revalidationExpired: boolean;
  signOutUploadAbort: RefObject<AbortController | null>;
  supabase: SupabaseClient;
  setSignOutUpload: Dispatch<SetStateAction<"unsent" | "uploading" | null>>;
}) {
  const {
    auth, setUnsyncedCount, setUnsyncedFiles, setNeverBackedUpNotes, setSignOutDontRemind, setShowSignOutConfirm, signOutDontRemind,
    setSigningOut, signOut, sessionExpired, revalidationExpired, signOutUploadAbort, supabase, setSignOutUpload,
  } = args;
  /** Intercept sign-out to show the phrase-reminder modal, unless the
      user opted out with "never remind me again" or their phrase is
      stored server-side (custodial), and nothing exists on this device
      only. Fires for both phrase and OAuth sessions - OAuth re-signin
      alone no longer recovers the phrase (see docs/internal/specs/oauth-zk-fix.md). */
  function handleSignOutClick() {
    // Demo has no real account to sign out of; signing out drops the app into
    // the real onboarding/Turnstile flow it can never complete (and strands
    // the tab). Disable it entirely in demo. See demo.ts.
    if (isDemoMode()) return;
    void (async () => {
      // Unsynced notes, and files the server does not hold, open the
      // confirm for every account: custodial and "don't remind me again"
      // skip only the phrase reminder (maySkipSignOutConfirm). Local-only
      // vaults count every live note and cached file on this device and
      // never skip the confirm.
      const localOnlySignOut = Boolean(auth.localOnly) || isUnsyncedLocalVault();
      const atStake = localOnlySignOut
        ? await (async () => {
            const [notesCount, imgIds, attIds, gcIds] = await Promise.all([
              db.notes.where('deleted').equals(0).count(),
              db.imageCache.toCollection().primaryKeys(),
              db.attachmentCache.toCollection().primaryKeys(),
              db.blobGC.toCollection().primaryKeys(),
            ]);
            const gcSet = new Set(gcIds);
            return {
              notes: notesCount,
              files:
                imgIds.filter((id) => !gcSet.has(id)).length +
                attIds.filter((id) => !gcSet.has(id)).length,
            };
          })()
        : await countOnlyOnThisDevice();
      setUnsyncedCount(atStake.notes);
      setUnsyncedFiles(atStake.files);
      setNeverBackedUpNotes(localOnlySignOut ? [] : atStake.notes > 0 ? await listNeverBackedUp() : []);
      const dontRemind = window.localStorage.getItem('privacynotes.signOut.skipReminder') === '1';
      if (maySkipSignOutConfirm(atStake, { custodial: auth.isCustodial, dontRemind, localOnly: localOnlySignOut })) {
        void signOutAfterUpload();
        return;
      }
      setSignOutDontRemind(false);
      setShowSignOutConfirm(true);
    })();
  }

  async function confirmSignOut() {
    const localOnlySignOut = Boolean(auth.localOnly) || isUnsyncedLocalVault();
    if (signOutDontRemind && !localOnlySignOut) {
      window.localStorage.setItem('privacynotes.signOut.skipReminder', '1');
    }
    setShowSignOutConfirm(false);
    // Unsynced local vaults have nothing to upload; sign out wipes this device
    // directly without entering the upload-before-sign-out path.
    if (localOnlySignOut) {
      setSigningOut(true);
      await signOut();
      return;
    }
    // When this confirm was reached through SessionExpiredModal the
    // sign-out is forced, not chosen: the dead session means the final
    // flush cannot reach the server, so unsynced rows must survive the
    // wipe. They push after the next same-pubkey sign-in.
    if (sessionExpired || revalidationExpired) {
      setSigningOut(true);
      await signOut({ keepUnsyncedNotes: true });
      return;
    }
    await signOutAfterUpload();
  }

  /** A chosen sign-out: upload what is unsent with no time limit, then sign
   *  out. When the upload cannot finish, ask instead of wiping (11.5, 17). */
  async function signOutAfterUpload() {
    signOutUploadAbort.current?.abort();
    const ctrl = new AbortController();
    signOutUploadAbort.current = ctrl;
    // Adopt any sealed Phone autofill outbox items (new logins/passkeys saved
    // while offline) into Dexie BEFORE counting unsent notes so an offline
    // sign-out sees them as dirty rows instead of returning 'done' and wiping.
    const platform = typeof __PN_BUILD_PLATFORM__ === 'string' ? __PN_BUILD_PLATFORM__ : '';
    if (platform === 'ios' || platform === 'android') {
      await import('../useFillOutbox')
        .then((m) =>
          m.drainPhoneFillOutbox({
            account: auth.pubkey,
            phrase: auth.phrase,
            isCurrent: () => !ctrl.signal.aborted,
          }),
        )
        .catch(() => {});
      if (ctrl.signal.aborted) return;
    }
    const result = await uploadBeforeSignOut(liveSignOutUploadDeps(supabase, auth), ctrl.signal, () => setSignOutUpload('uploading'));
    if (ctrl.signal.aborted) return;
    signOutUploadAbort.current = null;
    if (result !== 'done') {
      setSignOutUpload('unsent');
      return;
    }
    setSignOutUpload(null);
    setSigningOut(true);
    await signOut();
  }

  function cancelSignOutUpload() {
    signOutUploadAbort.current?.abort();
    signOutUploadAbort.current = null;
    setSignOutUpload(null);
  }
  return { handleSignOutClick, confirmSignOut, cancelSignOutUpload };
}

/**
 * The session expired dialog. Its sign-out opens the confirm; it never signs out by itself.
 */
export function renderSessionExpired(args: {
  sessionExpired: boolean;
  revalidationExpired: boolean;
  showSignOutConfirm: boolean;
  showSecurity: { tab: 'pin' | 'phrase' | 'biometric'; reason?: 'protect'; } | null;
  setSignOutDontRemind: Dispatch<SetStateAction<boolean>>;
  setUnsyncedCount: Dispatch<SetStateAction<number>>;
  setShowSignOutConfirm: Dispatch<SetStateAction<boolean>>;
}) {
  const {
    sessionExpired, revalidationExpired, showSignOutConfirm, showSecurity, setSignOutDontRemind, setUnsyncedCount,
    setShowSignOutConfirm,
  } = args;
  return (sessionExpired || revalidationExpired) && !showSignOutConfirm && !showSecurity && (
    <SessionExpiredModal
      onSignOut={() => {
        // Never wipe blind. This sign-out is forced by the server,
        // not chosen, so the phrase-backup guard runs even for
        // users who ticked "don't remind me again" on a voluntary
        // sign-out - they consented to skipping a reminder they
        // asked for, not to losing a vault they did not. #121
        setSignOutDontRemind(false);
        // Fill in the unsynced-notes warning; the count lands a
        // beat after the modal opens, which is fine.
        void countUnsyncedNotes().then(setUnsyncedCount);
        setShowSignOutConfirm(true);
      }}
    />
  );
}

/**
 * The full-screen notice while a sign-out runs.
 */
export function renderSigningOut(args: {
  signingOut: boolean;
  t: TFunction<"notes", undefined>;
}) {
  const { signingOut, t } = args;
  return signingOut && (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-surface-0">
      <TypewriterLine text={t('footer.signingOut')} />
    </div>
  );
}

/**
 * The full-screen notice while the upload before a chosen sign-out runs, with Cancel.
 */
export function renderSignOutUploading(args: {
  signOutUpload: "unsent" | "uploading" | null;
  signingOut: boolean;
  t: TFunction<"notes", undefined>;
  cancelSignOutUpload: () => void;
}) {
  const { signOutUpload, signingOut, t, cancelSignOutUpload } = args;
  return signOutUpload === 'uploading' && !signingOut && (
    <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-6 bg-surface-0">
      <TypewriterLine text={t('notesChrome:signOutUpload.uploading')} />
      <Button action="cancel" onClick={cancelSignOutUpload} />
    </div>
  );
}

/**
 * The question shown when the upload could not finish. Only its "Sign out anyway" signs out.
 */
export function renderSignOutUnsent(args: {
  signOutUpload: "unsent" | "uploading" | null;
  setSignOutUpload: Dispatch<SetStateAction<"unsent" | "uploading" | null>>;
  setSigningOut: Dispatch<SetStateAction<boolean>>;
  signOut: (opts?: { keepUnsyncedNotes?: boolean }) => Promise<void>;
}) {
  const { signOutUpload, setSignOutUpload, setSigningOut, signOut } = args;
  return signOutUpload === 'unsent' && (
    <SignOutUnsentModal
      onStay={() => setSignOutUpload(null)}
      onSignOutAnyway={() => {
        setSignOutUpload(null);
        setSigningOut(true);
        void signOut();
      }}
    />
  );
}

/**
 * The sign-out confirm, with the counts of what exists only on this device.
 */
export function renderSignOutConfirm(args: {
  shell: ReturnType<typeof useShellState>;
  showSignOutConfirm: boolean;
  signOutDontRemind: boolean;
  setSignOutDontRemind: Dispatch<SetStateAction<boolean>>;
  unsyncedCount: number;
  unsyncedFiles: number;
  sessionExpired: boolean;
  revalidationExpired: boolean;
  neverBackedUpNotes: { id: string; title: string; }[];
  setShowSignOutConfirm: Dispatch<SetStateAction<boolean>>;
  confirmSignOut: () => Promise<void>;
}) {
  const {
    shell, showSignOutConfirm, signOutDontRemind, setSignOutDontRemind, unsyncedCount, unsyncedFiles, sessionExpired,
    revalidationExpired, neverBackedUpNotes, setShowSignOutConfirm, confirmSignOut,
  } = args;
  const { unsyncedLocal, setSettingsCategory, setSettingsRow, setShowSettings, setShowSecurity } = shell;
  return showSignOutConfirm && (
    <SignOutConfirmModal
      dontRemind={signOutDontRemind}
      onDontRemindChange={setSignOutDontRemind}
      unsyncedCount={unsyncedCount}
      unsyncedFiles={unsyncedFiles}
      unsyncedKept={sessionExpired || revalidationExpired}
      neverBackedUp={neverBackedUpNotes}
      localOnly={unsyncedLocal}
      onExportBackup={() => {
        setShowSignOutConfirm(false);
        setSettingsCategory('backup');
        setSettingsRow({ id: 'backup.manual', tab: 'manual' });
        setShowSettings(true);
      }}
      onStay={() => setShowSignOutConfirm(false)}
      onShowPhrase={() => {
        // "Don't remind me again" is intentionally NOT honoured on
        // this path - the user explicitly asked to see the phrase,
        // not to suppress the reminder.
        setShowSignOutConfirm(false);
        setShowSecurity({ tab: 'phrase' });
      }}
      onConfirmSignOut={() => void confirmSignOut()}
    />
  );
}
