/**
 * The local database an untrusted device leaves behind (secrets in memory, see
 * trustStorage.ts). The next start with no session removes it as a forced
 * sign-out does, unless a sign-in holds the Web Lock (localDataLock.ts).
 */
import { isDemoMode } from './demo';
import { LOCAL_DATA_LOCK, localDataLocks, markLeftoverWiped } from './localDataLock';
import { clearSyncLog } from './syncLog';
import { logAuthEvent } from './authDiag';
import { currentOwner, PHRASE_STORAGE_KEY, hasPendingPhraseChange, readOwnerMirror } from './authStorage';
import { isTrustedDevice, readShared, tabSecrets, TRUST_KEY, UNTRUSTED_IN_MEMORY } from './trustStorage';
import { hasLockWrap, dropBrowserKeyIfUnused } from './phraseAtRest';
import { hasOAuthPending } from './oauthPending';
import { beginSignOutMark, signOutMarkLeft } from './liveSignIn';
import { finishInterruptedSignOut, signOutFinishSettled } from './signOutFinish';

/** Whether this start may remove what an untrusted sign-in left: every
 *  condition but the lock. */
function leftoverOnly(authKey: string): boolean {
  if (isDemoMode()) return false;
  // Exactly this version's untrusted value: the last sign-in by hand in this
  // browser kept its secrets in memory. An unset flag (never set, or an
  // evicted localStorage) and an older version's '0' never wipe.
  if (readShared(TRUST_KEY) !== UNTRUSTED_IN_MEMORY) return false;
  if (isTrustedDevice()) return false;
  // `-sealed`: the session the app lock sealed (sessionSeal.ts).
  for (const key of [PHRASE_STORAGE_KEY, authKey, `${authKey}-user`, `${authKey}-sealed`]) {
    if (readShared(key) !== null || tabSecrets.getItem(key) !== null) return false;
  }
  if (hasLockWrap() || hasPendingPhraseChange()) return false;
  try {
    if (new URLSearchParams(window.location.search).has('code')) return false;
  } catch {
    return false;
  }
  return !hasOAuthPending();
}

/**
 * At start, after a sign-out that did not end was finished: remove the
 * database a tab that was not trusted left, when nothing could sign in from
 * it and no tab holds a sign-in. Answers whether it wiped.
 */
export async function wipeUntrustedLeftover(authKey: string): Promise<boolean> {
  if (!leftoverOnly(authKey)) return false;
  const manager = localDataLocks();
  if (!manager) return false;
  await signOutFinishSettled();
  let wiped = false;
  try {
    await manager.request(LOCAL_DATA_LOCK, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
      if (!lock || !leftoverOnly(authKey)) return;
      if (signOutMarkLeft() !== null) return;
      const owner = currentOwner() ?? (await readOwnerMirror());
      if (!leftoverOnly(authKey) || signOutMarkLeft() !== null) return;
      let mark = beginSignOutMark('signout', owner ? { owner } : undefined);
      if (!mark) {
        // Make room using only history this cleanup already discards.
        clearSyncLog();
        if (!leftoverOnly(authKey) || signOutMarkLeft() !== null) return;
        mark = beginSignOutMark('signout', owner ? { owner } : undefined);
      }
      let cleared = false;
      if (!mark || signOutMarkLeft() !== mark || !finishInterruptedSignOut(() => { cleared = true; })) {
        logAuthEvent('auth:untrusted-leftover-wipe-failed');
        return;
      }
      await signOutFinishSettled();
      // A change of owner can retire the mark without clearing the database.
      if (!cleared || signOutMarkLeft() !== null) {
        logAuthEvent('auth:untrusted-leftover-wipe-failed');
        return;
      }
      await dropBrowserKeyIfUnused();
      markLeftoverWiped();
      // A sign-in waiting for this wipe already wrote the flag for itself:
      // its own leftover is the next start's to remove.
      const waiting = typeof manager.query !== 'function'
        || (await manager.query().then((s) => (s.pending ?? []).some((l) => l.name === LOCAL_DATA_LOCK), () => true));
      try {
        if (!waiting && localStorage.getItem(TRUST_KEY) === UNTRUSTED_IN_MEMORY) localStorage.removeItem(TRUST_KEY);
      } catch {
        /* the next start asks again */
      }
      logAuthEvent('auth:untrusted-leftover-wiped');
      wiped = true;
    });
  } catch (err) {
    logAuthEvent('auth:untrusted-leftover-wipe-failed', { name: (err as Error | null)?.name });
  }
  return wiped;
}

