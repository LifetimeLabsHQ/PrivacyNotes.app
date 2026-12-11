/**
 * The local database an untrusted device leaves behind (secrets in memory, see
 * trustStorage.ts). The next start with no session removes it as a forced
 * sign-out does, unless a sign-in holds the Web Lock (localDataLock.ts).
 */
import { isDemoMode } from './demo';
import { LOCAL_DATA_LOCK, localDataLocks, markLeftoverWiped } from './localDataLock';
import { logAuthEvent } from './authDiag';
import { PHRASE_STORAGE_KEY, hasPendingPhraseChange } from './authStorage';
import { isTrustedDevice, tabSecrets, UNTRUSTED_IN_MEMORY } from './trustStorage';
import { hasLockWrap, dropBrowserKeyIfUnused } from './phraseAtRest';
import { hasOAuthPending } from './oauthPending';
import { beginSignOutMark, signOutMarkLeft } from './liveSignIn';
import { finishInterruptedSignOut, signOutFinishSettled } from './signOutFinish';

const TRUST_FLAG = 'privacynotes.trusted';

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Whether this start may remove what an untrusted sign-in left: every
 *  condition but the lock. */
function leftoverOnly(authKey: string): boolean {
  if (isDemoMode()) return false;
  // Exactly this version's untrusted value: the last sign-in by hand in this
  // browser kept its secrets in memory. An unset flag (never set, or an
  // evicted localStorage) and an older version's '0' never wipe.
  if (readLocal(TRUST_FLAG) !== UNTRUSTED_IN_MEMORY) return false;
  if (isTrustedDevice()) return false;
  // `-sealed`: the session the app lock sealed (sessionSeal.ts).
  for (const key of [PHRASE_STORAGE_KEY, authKey, `${authKey}-user`, `${authKey}-sealed`]) {
    if (readLocal(key) !== null || tabSecrets.getItem(key) !== null) return false;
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
      beginSignOutMark('signout');
      finishInterruptedSignOut();
      await signOutFinishSettled();
      // The finish removes its mark only once the database is clear; a mark
      // left means it failed, and the next start finishes it.
      if (signOutMarkLeft() !== null) {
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
        if (!waiting && localStorage.getItem(TRUST_FLAG) === UNTRUSTED_IN_MEMORY) localStorage.removeItem(TRUST_FLAG);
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

