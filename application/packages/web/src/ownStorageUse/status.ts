import type { SyncFault } from '../syncFaults';
import { ownStorageChoice, ownStorageNow, st, type ClosedWhy, type Size } from './state';

/**
 * Whether the account's files go anywhere but our store: its bucket, or a store
 * closed for its record. Our quota calls skip such an account (section 5): a
 * refusal at our cap would remove a file from the person's storage, and a free
 * account full in our storage would stay blocked.
 */
export async function usesOwnStorage(account: string): Promise<boolean> {
  await ownStorageChoice(account);
  // As the checks that cannot wait read it: a record that did not answer
  // counts as what was last known, and as our store when nothing was.
  return usesOwnStorageNow(account);
}

/**
 * The same without waiting, for a check or a line that cannot wait: false
 * until the choice is known, and false for a record our server did not
 * answer, which may be any account's (one offline, say): our room checks and
 * our words stand then, while its store stays closed (T4).
 */
export function usesOwnStorageNow(account: string): boolean {
  return filesInOwnStorage(account);
}

/**
 * The quota the editor's checks read, for an account in its own storage: its
 * files use none of our room, so the room checks pass, and the plan's cap
 * (maxBytes, which picks the per-file tier) stays (O2).
 */
export function quotaForFiles<Q extends { usedBytes: number; maxBytes: number }>(q: Q | null, account: string): Q | null {
  return q && usesOwnStorageNow(account) ? { ...q, usedBytes: 0 } : q;
}

/** Whether the account's files are in its own storage, as far as this device knows now: the support report's line. */
export function filesInOwnStorage(account: string): boolean {
  const c = ownStorageNow(account);
  return c !== null && (c.use === 'bucket' || (c.use === 'closed' && c.why !== 'no-answer'));
}

/**
 * Whether the account's notes are in its own storage, as far as this device
 * knows now, whether or not this device reaches it (step 3: S4's turned off
 * parts and S5's notice read it as they render). False until the choice is
 * known, and for a record that did not answer or does not open.
 */
export function notesInStorageNow(account: string): boolean {
  const c = ownStorageNow(account);
  return c !== null && c.use !== 'ours' && c.notes === 'storage';
}

/**
 * S5 (own-storage.md 8.2; PR 7a, D4): why this device shows the notice in
 * place of the vault, or null for the vault. The record says the notes are
 * in the storage, and this device's store is closed for a reason nothing
 * done here changes: a kind this build has no backend for (the web dev build
 * and a WebDAV folder), or no storage taken on a build that cannot ask for
 * one (`promptHere` false: iPhone and the Play build, D2). It keys on reach,
 * not on platform. A device that only lacks the secret, or was refused, can
 * be given it: it keeps the vault and the "enter the secret" state. Null
 * until the choice is known, and for a record nothing is known of.
 */
export function notesOutOfReach(account: string, promptHere: boolean): ClosedWhy | null {
  const c = ownStorageNow(account);
  if (!c || c.use !== 'closed' || c.notes !== 'storage') return null;
  if (c.why === 'other-kind') return c.why;
  return c.why === 'no-pin' && !promptHere ? c.why : null;
}

/** How long a counted size of the account's storage is shown before it is counted again. */
export const SIZE_FRESH_MS = 60_000;
/** Pages of 1000 one count may read: past them the storage is not counted. */
const SIZE_PAGES = 200;

/**
 * The files and bytes in the account's own storage, from one listing of it
 * (fig 8: "412 files, 310 MB"), kept a minute; null when the storage is not
 * open on this device, the listing failed, or it is too large to count.
 */
export async function ownStorageSize(account: string): Promise<Size | null> {
  const c = await ownStorageChoice(account);
  if (c.use !== 'bucket') return null;
  const kept = st().sizes.get(account);
  if (kept && Date.now() - kept.at < SIZE_FRESH_MS) return kept.size;
  const age = st().sizeAge.get(account) ?? 0;
  let files = 0;
  let bytes = 0;
  let after: string | null = null;
  for (let pages = 0; pages < SIZE_PAGES; pages++) {
    const page = await c.backend.list(after, 1000);
    if (!page) return null;
    files += page.length;
    bytes += page.reduce((n, e) => n + e.size, 0);
    if (page.length < 1000) {
      const size = { files, bytes };
      // A file stored or removed, or a reset, while it counted: this count is answered, not kept.
      if ((st().sizeAge.get(account) ?? 0) === age) st().sizes.set(account, { at: Date.now(), size });
      return size;
    }
    after = page[page.length - 1]!.uuid;
  }
  return null;
}

/**
 * Step 3: how many of the account's notes wait on its storage after a sync
 * pass (versions the pass could not save there, versions its pull could not
 * fetch yet). The footer counts them with the files that wait.
 */
export function setNotesWaiting(account: string, n: number): void {
  if (n > 0) st().notesWaiting.set(account, n);
  else st().notesWaiting.delete(account);
}

export function notesWaitingNow(account: string): number {
  return st().notesWaiting.get(account) ?? 0;
}

/**
 * Why this device's files cannot reach the account's own storage: the footer's states (fig 8, and the clock).
 * `no-reach`: a storage of a kind this build has no backend for (step 3's PR 7a, D4), which nothing done here changes.
 */
export type OwnStorageStanding = 'unreachable' | 'secret-refused' | 'keys-refused' | 'enter-secret' | 'clock' | 'no-reach';

/** How recent a `bucket` fault must be to say why files wait: an older one may be over. */
export const FAULT_FRESH_MS = 10 * 60_000;

/**
 * The footer's own storage state, or null for none. A device that has not
 * confirmed the storage or its secret says so whatever waits; otherwise the
 * newest fresh `bucket` fault (from `faults`, syncFaults.ts's ring) names why
 * files wait (or, from step 3, notes: `setNotesWaiting`), and with nothing
 * waiting there is nothing to say. A record that
 * did not answer is our server, not the storage, and one that cannot be opened
 * is for the setting to explain: no state here. A storage of a kind this
 * build cannot reach says so (`no-reach`), whatever waits.
 */
export function ownStorageStanding(account: string, waiting: number, faults: readonly SyncFault[], now = Date.now()): OwnStorageStanding | null {
  const c = ownStorageNow(account);
  if (!c || c.use === 'ours') return null;
  if (c.use === 'closed') {
    if (c.why === 'no-pin' || c.why === 'no-secret') return 'enter-secret';
    if (c.why === 'other-kind') return 'no-reach';
    return c.why === 'refused' ? 'secret-refused' : null;
  }
  if (waiting + notesWaitingNow(account) === 0) return null;
  const f = faults.filter((x) => x.step === 'bucket').at(-1);
  if (!f || now - f.at > FAULT_FRESH_MS) return null;
  if (f.code === 'no-pin' || f.code === 'no-secret') return 'enter-secret';
  if (f.code === 'SignatureDoesNotMatch' || f.code === 'secret-refused') return 'secret-refused';
  // The storage refuses this device's signatures for its clock (more than 15 minutes off): only setting the clock helps.
  if (f.code === 'RequestTimeTooSkewed') return 'clock';
  if (f.code === 'InvalidAccessKeyId' || f.code === 'InvalidArgument' || f.code === 'AccessDenied' || f.status === 401) return 'keys-refused';
  // A bucket deleted at the provider keeps the files here as one that does not answer does; the setting's test names it.
  if (f.code === 'NoSuchBucket') return 'unreachable';
  return f.status === undefined || f.status >= 500 ? 'unreachable' : null;
}

/**
 * Step 3 (fig 16): the whole sync of the account is paused because its
 * storage does not answer: its notes are there, some of them wait on this
 * device (the standing counts them: with none waiting it says nothing), and
 * the newest fresh `bucket` fault says the storage is not reachable. The
 * view shows it where the "Not saved" banner is. Files that wait are the
 * pill's to say, not this banner's.
 */
export function notesSyncPaused(account: string, faults: readonly SyncFault[], now = Date.now()): boolean {
  return notesInStorageNow(account) && ownStorageStanding(account, 0, faults, now) === 'unreachable';
}
