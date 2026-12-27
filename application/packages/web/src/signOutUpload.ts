import type { SupabaseClient } from '@notes/shared';
import { ownsLocalData } from './authStorage';
import { hasLiveSignIn, signInStamp, signedOutSince } from './liveSignIn';
import { sync } from './sync';
import { syncState } from './sync/state';
import { countUnsyncedNotes } from './notesRepo';
import { hasUnpushedSettings, syncUserSettings } from './userSettings';
import { isServerWriteBlocked } from './syncPause';
import { flushVersionListHere, strandedVersionsHere } from './authOwnStorage';

/**
 * The upload a chosen sign-out waits for, before signOut() removes anything.
 *
 * signOut() itself flushes on a fixed budget (2 s, or 10 s with unsent rows)
 * and then wipes whatever the flush did not reach, after it has already
 * removed the phrase. A sign-out the person chooses runs this first instead,
 * while the session is whole: it pushes the unsent notes and the unsent
 * settings change with no time limit, and answers 'done' only when nothing
 * is left. 'failed' (offline, writes paused, a push that threw or left rows
 * behind, or, in own storage step 3, versions this device left in a storage
 * the account moved back from that a whole pass could not write back) means
 * the caller asks before it signs out; 'cancelled' means the
 * person pressed Cancel and stays signed in. Pictures and files are not
 * uploaded here: the sign-out confirm names them (neverBackedUp.tsx).
 *
 * A forced sign-out (device removed, session gone) never runs this: it
 * keeps its unsent rows through the wipe instead (keepUnsyncedNotes).
 */
export type SignOutUploadResult = 'done' | 'failed' | 'cancelled';

type Pass = { ran: boolean; busy?: boolean; pullOk?: boolean; pushSkipped?: boolean; importDeferred?: boolean };

export interface SignOutUploadDeps {
  stillCurrent?: () => boolean;
  countUnsentNotes: () => Promise<number>;
  hasUnsentSettings: () => boolean;
  /** Only contention and deferred imports warrant waiting for another pass. */
  pushNotes: (signal: AbortSignal) => Promise<Pass>;
  pushSettings: (signal: AbortSignal) => Promise<unknown>;
  /** False when offline or while server writes are paused (syncPause.ts). */
  canReachServer: () => boolean;
  wait: (ms: number) => Promise<void>;
  /** Step 3 (DEV only): publish any pending own-storage version list before wipe. */
  flushVersionList?: (signal: AbortSignal) => Promise<void>;
  /**
   * Step 3 (DEV only; authOwnStorage.ts, `strandedVersionsHere`): this device
   * may hold the only clean copy of versions it saved into the account's
   * storage before a move back it did not see. They are not "unsent" (the
   * rows are clean here), so the count above misses them.
   */
  strandedVersions?: () => Promise<boolean>;
  /** One whole pass, pull and push, which writes such versions back to our server. */
  wholePass?: (signal: AbortSignal) => Promise<Pass>;
}

export async function uploadBeforeSignOut(
  deps: SignOutUploadDeps,
  signal: AbortSignal,
  /** Called once, before the first push: there is something to upload. */
  onStart?: () => void,
): Promise<SignOutUploadResult> {
  let started = false;
  const start = () => {
    if (!started) onStart?.();
    started = true;
  };
  const stale = () => deps.stillCurrent?.() === false;
  const cancelled = () => signal.aborted || stale();
  const run = async (pass: (signal: AbortSignal) => Promise<Pass>, whole: boolean): Promise<SignOutUploadResult> => {
    while (!cancelled()) {
      if (!deps.canReachServer()) return 'failed';
      const result = await pass(signal);
      if (cancelled()) return 'cancelled';
      if (result.ran) return result.pushSkipped || (whole && result.pullOk === false) ? 'failed' : 'done';
      // Busy imports and sync passes can finish. A refused pass cannot (signOutUpload.test.ts).
      if (!result.importDeferred && !result.busy) return 'failed';
      await deps.wait(250);
    }
    return 'cancelled';
  };
  if (stale()) return 'cancelled';
  if (deps.strandedVersions && deps.wholePass && (await deps.strandedVersions().catch(() => true))) {
    if (cancelled()) return 'cancelled';
    if (!deps.canReachServer()) return 'failed';
    start();
    try {
      const result = await run(deps.wholePass, true);
      if (result !== 'done') return result;
    } catch {
      return cancelled() ? 'cancelled' : 'failed';
    }
    if (await deps.strandedVersions().catch(() => true)) return cancelled() ? 'cancelled' : 'failed';
  }
  if (stale()) return 'cancelled';
  // A failed count is not an empty one.
  const unsent = await deps.countUnsentNotes().catch(() => 1);
  if (stale()) return 'cancelled';
  if (unsent === 0 && !deps.hasUnsentSettings()) {
    if (!signal.aborted && deps.canReachServer()) {
      await deps.flushVersionList?.(signal).catch(() => {});
    }
    return stale() ? 'cancelled' : 'done';
  }
  if (cancelled()) return 'cancelled';
  if (!deps.canReachServer()) return 'failed';
  start();
  try {
    if (unsent > 0) {
      const result = await run(deps.pushNotes, false);
      if (result !== 'done') return result;
    }
    if (cancelled()) return 'cancelled';
    if (deps.hasUnsentSettings()) await deps.pushSettings(signal);
  } catch {
    return cancelled() ? 'cancelled' : 'failed';
  }
  if (cancelled()) return 'cancelled';
  const left = await deps.countUnsentNotes().catch(() => 1);
  if (cancelled()) return 'cancelled';
  if (left !== 0 || deps.hasUnsentSettings()) return 'failed';
  if (deps.canReachServer()) {
    await deps.flushVersionList?.(signal).catch(() => {});
  }
  return cancelled() ? 'cancelled' : 'done';
}

/** The live dependencies for a signed-in vault. */
export function liveSignOutUploadDeps(
  supabase: SupabaseClient,
  auth: { pubkey: string; encryptionKey: Uint8Array; deviceId: string },
): SignOutUploadDeps {
  const since = signInStamp();
  const stillCurrent = () => !syncState.syncSuspended && hasLiveSignIn() && !signedOutSince(since) && ownsLocalData(auth.pubkey);
  const current = (signal: AbortSignal) => () => !signal.aborted && stillCurrent();
  const pass = (signal: AbortSignal, flushOnly: boolean) =>
    signal.aborted || !stillCurrent() ? Promise.resolve({ ran: false }) : sync(supabase, auth.pubkey, auth.encryptionKey, auth.deviceId, undefined, undefined, undefined,
      { flushOnly, stillCurrent: current(signal) });
  return {
    stillCurrent,
    countUnsentNotes: countUnsyncedNotes,
    hasUnsentSettings: hasUnpushedSettings,
    pushNotes: (signal) => pass(signal, true),
    pushSettings: (signal) => syncUserSettings(supabase, auth.pubkey, auth.encryptionKey, undefined, since, current(signal)),
    canReachServer: () => navigator.onLine && !isServerWriteBlocked(),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    flushVersionList: (signal) => flushVersionListHere(supabase, auth, current(signal)),
    strandedVersions: () => strandedVersionsHere(supabase, auth),
    wholePass: (signal) => pass(signal, false),
  };
}
