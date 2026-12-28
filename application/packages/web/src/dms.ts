import { diagnosticWriter } from './syncDiagnostics';
import type { SupabaseClient } from '@notes/shared';
import { accountAuthorization } from './sessionAccount';
import { onLocalDataKeyCleared, onLocalDataKeyReplaced } from './localKey';
import { isDemoMode } from './demo';
import { db } from './db';
import { isMfaRefusal, MfaRequiredError } from './mfaStep';
import { isSessionUnboundRefusal, SessionUnboundError } from './sessionUnbound';
import { recordSyncFault } from './syncFaults';
import { setDmsHold } from './syncPause';
import { createListeners } from './listeners';

/**
 * The dead man's switch, client side. A tombstone makes a device delete its local
 * copy on the next pull, so the gate asks first whether a wipe happened (wipe_gen);
 * if so, every server write stops (setDmsHold) until the person backs up or deletes.
 */

/** The periods the server accepts. */
export const DMS_PERIODS = [1, 2, 3, 6, 9, 12, 24, 36, 48, 60] as const;
export type DmsPeriod = typeof DMS_PERIODS[number];

/** What dms_check answers. */
export type DmsStatus = {
  months: DmsPeriod | null;
  wipeGen: number;
  wipedAt: string | null;
  deletesOn: string | null;
};

/** The wipe a held device is waiting to answer, for the dialog. Bound to the
 *  account it was found for: a hold never carries over to another account. */
export type DmsWipe = { pubkey: string; wipeGen: number; wipedAt: string | null };

const STORAGE_KEY = 'privacynotes.dms';
const UNARMED_CHECK_MS = 24 * 60 * 60 * 1000;
// A wipe needs at least 1 month (the shortest period, 28 days at the least)
// without activity. A device whose last answer is younger than this cannot
// have missed one, so a failed check may let its pass run; an older or absent
// answer may not. Two weeks under the shortest month, for clock skew.
const RECENT_ANSWER_MS = 14 * 24 * 60 * 60 * 1000;

type LocalState = { pubkey: string; armed: boolean; dmsGen: number; checkedAt: number };

/** An absent or foreign key reads as never checked, so a long-dormant device
 *  asks at once and cannot accept a wipe silently. */
function readLocal(pubkey: string): LocalState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<LocalState>) : null;
    if (
      parsed && parsed.pubkey === pubkey && typeof parsed.armed === 'boolean'
      && Number.isInteger(parsed.dmsGen) && Number.isFinite(parsed.checkedAt)
    ) {
      return parsed as LocalState;
    }
  } catch { /* unreadable: treat as never checked */ }
  return { pubkey, armed: false, dmsGen: 0, checkedAt: 0 };
}

function writeLocal(state: LocalState): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* the next pass asks again */ }
}

// A clock correction can put the last check in the future, even during the RPC.
function answerAge(checkedAt: number): number {
  const elapsed = Date.now() - checkedAt;
  return checkedAt !== 0 && Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : Infinity;
}

let pendingWipe: DmsWipe | null = null;
const { subscribe, notify } = createListeners();

function hold(wipe: DmsWipe | null): void {
  pendingWipe = wipe;
  setDmsHold(wipe !== null);
  notify();
}

let generation = 0;
function resetSwitch(): void {
  generation++;
  if (pendingWipe) hold(null);
}
onLocalDataKeyCleared(resetSwitch);
onLocalDataKeyReplaced(resetSwitch);

function checkAccount(supabase: SupabaseClient, pubkey: string) {
  const start = generation;
  return async () => {
    const authorization = !isDemoMode() && await accountAuthorization(supabase, pubkey);
    if (!authorization || start !== generation) throw new Error('Switch account unavailable');
    return authorization;
  };
}

/** Drops a hold found for another account. Asked first by every sync and
 *  settings pass, before the write gate it would otherwise close for the
 *  wrong account. */
export function dropForeignDmsHold(pubkey: string): void {
  if (pendingWipe && pendingWipe.pubkey !== pubkey) hold(null);
}

export const subscribeDmsWipe = subscribe;

export function getDmsWipe(): DmsWipe | null {
  return pendingWipe;
}

function parseStatus(data: unknown): DmsStatus | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  if (typeof d.wipe_gen !== 'number' || !Number.isInteger(d.wipe_gen)) return null;
  const months = DMS_PERIODS.includes(d.months as DmsPeriod) ? (d.months as DmsPeriod) : null;
  return {
    months,
    wipeGen: d.wipe_gen,
    wipedAt: typeof d.wiped_at === 'string' ? d.wiped_at : null,
    deletesOn: typeof d.deletes_on === 'string' ? d.deletes_on : null,
  };
}

/**
 * The one place a server answer is taken in: a newer wipe than this device has
 * seen holds every write or, on a device with nothing to lose, is accepted.
 * Every dms_check caller goes through it, so no path (the settings tab, a toggle
 * while sync is paused) can store a fresh answer over an unasked wipe.
 */
async function takeAnswer(pubkey: string, answer: DmsStatus, check: () => Promise<string>): Promise<'run' | 'held' | 'skip'> {
  const local = readLocal(pubkey);
  if (answer.wipeGen > local.dmsGen) {
    const empty = await nothingToLose(local);
    await check();
    if (empty === 'again') return 'skip';
    if (!empty) {
      hold({ pubkey, wipeGen: answer.wipeGen, wipedAt: answer.wipedAt });
      return 'held';
    }
  }
  writeLocal({ pubkey, armed: answer.months !== null, dmsGen: Math.max(local.dmsGen, answer.wipeGen), checkedAt: Date.now() });
  return 'run';
}

/**
 * Whether the switch fired for this account since this device last took an answer
 * in: a held wipe, or a newer one on a fresh read (throws if it fails). Our server's
 * word alone, so the caller also asks for the flag the arming sealed. No state for
 * this account answers false: an old wipe must never empty a storage set up since.
 */
export async function dmsFiredHere(supabase: SupabaseClient, pubkey: string): Promise<boolean> {
  await checkAccount(supabase, pubkey)();
  const local = readLocal(pubkey);
  if (local.checkedAt === 0) return false;
  if (pendingWipe?.pubkey === pubkey) return true;
  const status = await fetchDmsStatus(supabase, pubkey);
  return status.wipeGen > local.dmsGen;
}

/** dms_check, for the settings tab. Throws on any failure. */
export async function fetchDmsStatus(supabase: SupabaseClient, pubkey: string): Promise<DmsStatus> {
  const check = checkAccount(supabase, pubkey);
  const authorization = await check();
  const { data, error } = await supabase.rpc('dms_check').setHeader('Authorization', authorization);
  await check();
  if (error) throw error;
  const status = parseStatus(data);
  if (!status) throw new Error('dms_check: unexpected answer');
  if (await takeAnswer(pubkey, status, check) === 'skip') throw new Error('Storage status unavailable');
  return status;
}

/** dms_set: a period turns the switch on (and restarts the timer), null
 *  turns it off. Answers the new status. */
export async function setDms(supabase: SupabaseClient, pubkey: string, months: DmsPeriod | null): Promise<DmsStatus> {
  const check = checkAccount(supabase, pubkey);
  const authorization = await check();
  const { error } = await supabase.rpc('dms_set', { p_months: months }).setHeader('Authorization', authorization);
  await check();
  if (error) throw error;
  return fetchDmsStatus(supabase, pubkey);
}

/** PostgREST's answer for a function the database does not have: before
 *  migration 0107 there is no switch, so no wipe either. */
function isMissingFunction(error: { code?: string } | null, status: number): boolean {
  return status === 404 || error?.code === 'PGRST202';
}

/**
 * The gate, awaited in a sync pass after the session claim is proven, before any
 * pull. 'run' goes on; 'skip' ends the pass quietly (the next asks again); 'held'
 * means a wipe waits for the person; 'refused' (401) ends it and sends it to the
 * session check, whose forced refresh is the only repair (a skip never gets there).
 */
export async function dmsGate(supabase: SupabaseClient, pubkey: string): Promise<'run' | 'skip' | 'held' | 'refused'> {
  const reportFault = diagnosticWriter(recordSyncFault, pubkey);
  if (isDemoMode()) return 'run';
  const check = checkAccount(supabase, pubkey);
  const authorization = await check();
  dropForeignDmsHold(pubkey);
  if (pendingWipe) return 'held';
  const local = readLocal(pubkey);
  if (!local.armed && answerAge(local.checkedAt) < UNARMED_CHECK_MS) return 'run';

  const { data, error, status } = await supabase.rpc('dms_check').setHeader('Authorization', authorization);
  // The session may have expired. Let the caller refresh it before any further lookup.
  if (status !== 401) await check();
  const answer = error || status === 401 ? null : parseStatus(data);
  if (!answer) {
    if (error && isMfaRefusal(error)) throw new MfaRequiredError();
    // Asked before the heartbeat, so a quiet skip here would hide the refusal
    // from every pass: the pass stops and its catch registers again.
    if (error && isSessionUnboundRefusal(error)) throw new SessionUnboundError();
    reportFault({ step: 'device', status, code: 'dms_check' });
    if (status === 401) return 'refused';
    if (isMissingFunction(error, status)) {
      // No switch on this server, so no wipe: an answer like any other, kept
      // for the day instead of asked again on every pass.
      writeLocal({ ...local, armed: false, checkedAt: Date.now() });
      return 'run';
    }
    // An unknown answer lets a pass pull only on a device that cannot have
    // missed a wipe: one that knows of no switch and asked recently.
    return local.armed || answerAge(local.checkedAt) > RECENT_ANSWER_MS ? 'skip' : 'run';
  }
  return takeAnswer(pubkey, answer, check);
}

/** No live note and no file that exists only here: a fresh device, or one
 *  that already answered. */
async function nothingToLose(local: LocalState): Promise<boolean | 'again'> {
  const live = await db.notes.filter((n) => n.deleted !== 1).count();
  if (live > 0) return false;
  // At call time: the counter's module carries UI, and sync.ts imports this one.
  const { countOnlyOnThisDevice } = await import('./neverBackedUp');
  if ((await countOnlyOnThisDevice()).files !== 0) return false;
  // A fresh install cannot tell a past wipe from a new one. Only a known storage target can hold this generation.
  if (local.checkedAt !== 0) {
    const { armedTarget } = await import('./ownStorageUse');
    const target = await armedTarget(local.pubkey);
    if (target === 'again') return 'again';
    if (target) return false;
  }
  return true;
}

/** How many notes the held device still has, for the dialog. */
export async function countLocalNotes(): Promise<number> {
  return db.notes.filter((n) => n.deleted !== 1).count();
}
