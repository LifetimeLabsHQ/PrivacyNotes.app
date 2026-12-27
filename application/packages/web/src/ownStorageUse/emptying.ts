import type { SupabaseClient } from '@notes/shared';
import type { BlobBackend } from '../blobStore';
import type { ObjectStore } from '../ownStorageObjects';
import { bindPinnedStore, loadWords, noAnswer, ownStorageChoice, ownStorageNow, resetOwnStorage, st, type EmptyJob, type StorageEmptying } from './state';

/** Holds that keep a pin with no record: O3's emptying of the storage after the account is deleted (PR 3; rule 10), and S10's after the dead man's switch fired. */
let keepingPin = 0;
/** Keep this device's pin and secret while `run` runs, whatever a lookup finds meanwhile. */
export async function keepPinWhile<T>(run: () => Promise<T>): Promise<T> {
  keepingPin++;
  try {
    return await run();
  } finally {
    keepingPin--;
  }
}

/**
 * Rule 10 of PR 4: with no record, the device keeps no pin and no secret of
 * the account. The move back removed the record once the storage's copies
 * were gone (on this device or another), so the next lookup on each device
 * drops its own; a pin of another account is not this lookup's to drop, and
 * neither is one a setup saved while the lookup ran (`current` says the
 * account was not reset since it began, asked again after each wait).
 */
export async function dropStalePin(account: string, current: () => boolean, supabase: SupabaseClient): Promise<'again' | void> {
  if ((keepingPin > 0) || !current()) return;
  const s10 = await emptyForFiredSwitch(account, supabase, current);
  if (s10 === 'again') return 'again';
  // S10's emptying has begun: it holds the pin from here, and drops it itself once the storage is empty.
  if (s10 === 'started') return;
  // Asked again after the wait: a hold, or a reset since (a setup saved while the switch was asked), keeps the pin.
  if (keepingPin > 0 || !current()) return;
  await dropPin(account, () => keepingPin === 0 && current());
}

/** This device's pin and secret of the account go (rule 10): the web dev build's typed secret, and in the apps the pinned storage when it is this account's and `still` holds after the status was read. */
async function dropPin(account: string, still: () => boolean): Promise<void> {
  st().webSecrets.delete(account);
  const { inNativeShell } = await import('../appShell');
  if (!inNativeShell()) return;
  const { storageStatus, removeStorage } = await import('../ownStorageNative');
  const status = await storageStatus().catch(() => null);
  if (status?.pinned?.account === account && still()) await removeStorage(account).catch(() => undefined);
}

/**
 * The storage this device still holds for an account whose record is gone:
 * in the apps the pinned one, with its secret; in the web dev build, which
 * holds no pin, the one this page last had open. Null when it holds none it
 * could use.
 */
async function pinnedTarget(account: string): Promise<{ files: BlobBackend; objects: ObjectStore } | 'again' | null> {
  const { inNativeShell } = await import('../appShell');
  if (!inNativeShell()) {
    const last = st().shown.get(account);
    return last?.use === 'bucket' && st().webSecrets.has(account) ? { files: last.backend, objects: last.objects } : null;
  }
  const { storageStatus } = await import('../ownStorageNative');
  // A failed lookup says nothing about whether this device still holds the pin.
  const status = await storageStatus().catch(() => 'again' as const);
  if (status === 'again') return 'again';
  if (!status || status.pinned?.account !== account || status.secret === 'none' || status.secret === 'refused') return null;
  const [{ openStores }, { nativeS3Transport }] = await Promise.all([import('../ownStorageKind'), import('../s3Transport')]);
  return openStores(status.pinned.kind, account, bindPinnedStore(account, nativeS3Transport(account, 'pinned', status.pinGeneration)));
}

/**
 * Whether the last record this device knew of the account said its notes are
 * in the storage (S10 empties only then). What this page last saw of the
 * record decides; a page that saw none, or only a read our server did not
 * answer or that did not open, goes by this device's last sync pass (`db.kv`,
 * written by a pass that ran with the notes in the storage and cleared once
 * a pass on our server has accounted for every note).
 */
async function notesWereInStorage(account: string): Promise<boolean> {
  const last = st().shown.get(account);
  const nothingKnown = !last || (last.use === 'closed' && (last.why === 'no-answer' || last.why === 'unreadable'));
  if (!nothingKnown) return last.use !== 'ours' && last.notes === 'storage';
  // Loaded here, not with the module: this module does nothing when it loads, and the database is not its to open.
  const { readLastNotesSyncMode } = await import('../ownStorageVersionListState');
  return (await readLastNotesSyncMode().catch(() => null)) === 'storage';
}

/**
 * Step 3, S10 (own-storage.md 8.2; PR 7a, D5 and D6): the dead man's switch
 * fired, our server wiped its side (the record with it), and this device
 * still holds the account's storage. Before the pin and secret go, it empties
 * the account's folder there, every kind and the files. This is the one place
 * where our server's word empties a person's storage, so it takes two things:
 * - the flag the person's own arming wrote into the sealed settings
 *   (`dmsWipesStorage`), read from this device's local copy of them, which our
 *   server cannot write (it deleted its settings row with the wipe);
 * - the switch's status saying it fired, read now.
 * A device that holds no storage of the account reads nothing at all.
 * Without the flag the switch is not read and nothing is emptied (a move back
 * that ended, a record removed on the person's word): the pin goes as before. A
 * status that says the switch did not fire: the same. A status read that
 * fails answers `again`: the pin and secret stay, the record counts as not
 * answering, and the next lookup asks again. With all of it true the
 * emptying begins as a job of its own (`startEmptying`), which outlives this
 * lookup: `started`.
 */
async function emptyForFiredSwitch(account: string, supabase: SupabaseClient, current: () => boolean): Promise<'again' | 'started' | false> {
  const target = await armedTarget(account);
  if (target === 'again') return 'again';
  if (!target) return false;
  const { dmsFiredHere } = await import('../dms');
  let fired: boolean;
  try {
    fired = await dmsFiredHere(supabase, account);
  } catch {
    return 'again';
  }
  if (!fired) return false;
  // A setup saved meanwhile is another storage's beginning: nothing of it is emptied, and its pin stays. After a
  // plain reset the lookup that replaced this one begins the emptying.
  if (!current()) return 'again';
  startEmptying(account, target);
  return 'started';
}

/**
 * The storage S10 would empty on this device, or null: everything that is
 * known here without asking our server. The storage first: an account that
 * holds none here (every account without own storage, at each lookup that
 * finds no record) reads nothing more, neither its settings nor the switch.
 * Then the person's own arming, and that the notes were in the storage: an
 * arming older than the storage's present use (a move back since, a setup for
 * files only) empties nothing, since for files only the switch's panel says
 * the files stay.
 */
export async function armedTarget(account: string): Promise<{ files: BlobBackend; objects: ObjectStore } | 'again' | null> {
  const target = await pinnedTarget(account);
  if (!target || target === 'again') return target;
  const { loadLocalSettings } = await import('../userSettings');
  if (loadLocalSettings().dmsWipesStorage !== true) return null;
  if (!(await notesWereInStorage(account))) return null;
  return target;
}

/** How long S10's emptying waits after a pass that left something before it tries again by itself; the wait doubles, up to the cap. */
export const EMPTY_RETRY_MS = 15_000;
export const EMPTY_RETRY_MAX_MS = 5 * 60_000;

/**
 * S10's emptying, as a job of its own (the review of PR 7a, I3; own-storage.md
 * 8.2: the first device that sees the wipe "empties ... at once ... before it
 * drops that pin and secret"). Begun once for an account, by the lookup that
 * found no record, the arming and a fired switch. It holds the pin
 * (`keepPinWhile`) from its first pass to its last, so no lookup meanwhile
 * drops the pin, asks the switch again or begins a second one; a lookup, a
 * reset or a recheck does not stop it. A pass that left something, or did
 * not answer, is tried again after a wait that doubles, until one is done.
 * Then the pin and the secret go, as for any record that is gone (rule 10).
 *
 * Two things end it early, and then the pin stays as it is: the account
 * signing out (`forgetOwnStorageMemory`), and a pin or secret about to change
 * on this device (`pinChanging`: a setup saved meanwhile is another
 * storage's beginning, and nothing of it is emptied).
 */
function startEmptying(account: string, target: { files: BlobBackend; objects: ObjectStore }): void {
  // One job per account: lookups that overlap (one whose switch read outlasted the lookup limit) begin no second one.
  const running = st().emptying.get(account);
  if (running && !running.stopped && running.state.phase !== 'done') return;
  const job: EmptyJob = {
    state: { phase: 'running', left: null },
    stopped: false,
    wake: null,
    say: (next) => {
      if (st().emptying.get(account) !== job) return;
      job.state = next;
      for (const fn of Array.from(st().emptyingHeard)) fn();
    },
  };
  st().emptying.set(account, job);
  job.say(job.state);
  // The dialog's words of it are in the setting's late catalog.
  void loadWords();
  void keepPinWhile(async () => {
    for (let wait = EMPTY_RETRY_MS; !job.stopped; wait = Math.min(wait * 2, EMPTY_RETRY_MAX_MS)) {
      // A pass that threw, or whose module did not load, is one that left everything: tried again like any other.
      const end = await import('../ownStorageEmpty').then((m) => m.emptyAccountStorage(target, () => job.stopped)).catch(() => null);
      if (job.stopped) return false;
      if (end?.done) return true;
      // Said only now: a pass the app tries by itself keeps the last word of what stayed, so the dialog keeps its
      // choices; one the person asked for was said to be running when they asked (`retryStorageEmptying`).
      job.say({ phase: 'left', left: end?.left ?? null });
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, wait);
        (timer as { unref?: () => void }).unref?.();
        job.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      job.wake = null;
    }
    return false;
  }).then(async (done) => {
    if (!done || job.stopped) return;
    await dropPin(account, () => !job.stopped);
    job.say({ phase: 'done', left: 0 });
  }, () => undefined);
}

/** S10's emptying of the account's storage as it stands, or null when none runs or ran in this page. */
export function storageEmptyingNow(account: string): StorageEmptying | null {
  return st().emptying.get(account)?.state ?? null;
}

/** Calls `fn` each time what `storageEmptyingNow` answers changed; returns the way to stop. */
export function onStorageEmptying(fn: () => void): () => void {
  st().emptyingHeard.add(fn);
  return () => {
    st().emptyingHeard.delete(fn);
  };
}

/**
 * For the dead man's switch's return dialog, when it opens on a wipe of
 * `account` (S10: the storage is emptied first, "then it asks about its own
 * copy"). Null when this device has nothing to empty: it holds no storage of
 * the account, the person did not arm it, or the notes were not in the
 * storage; our server is asked nothing then, and the dialog asks as before.
 * Otherwise the record is read now (the wipe took it with our server's side),
 * which begins the emptying, and the job's state is answered. When our
 * server answered neither the record nor the switch, the storage still holds
 * what it held as far as this device knows: `left`, not known how much, and
 * Try again asks anew.
 */
export async function emptyingAfterWipe(account: string): Promise<StorageEmptying | null> {
  const running = st().emptying.get(account);
  if (running) return running.state;
  const target = await armedTarget(account);
  if (!target) return null;
  await loadWords();
  if (target === 'again') return { phase: 'left', left: null };
  resetOwnStorage(account);
  const c = await ownStorageChoice(account);
  const job = st().emptying.get(account);
  if (job) return job.state;
  return noAnswer(c) ? { phase: 'left', left: null } : null;
}

/** The dialog's Try again: a job that waits to try again runs its next pass now, and says it is running; with no job, the dialog's first question is asked anew. */
export async function retryStorageEmptying(account: string): Promise<StorageEmptying | null> {
  const job = st().emptying.get(account);
  if (!job) return emptyingAfterWipe(account);
  if (job.state.phase === 'left') {
    job.say({ phase: 'running', left: null });
    job.wake?.();
  }
  return job.state;
}

/**
 * S10's arming (`dmsWipesStorage`) as the switch's panel writes it once our
 * server took a change of the switch (DmsPanel): `true` or `false` to write
 * into the sealed settings, `null` to write nothing. Only a device whose
 * store is open writes it (the review of PR 7a, I2): with the notes in the
 * storage the settings are an object there (`s/`), so an arming written on a
 * device with a closed store would stay on that device for ever and arm no
 * other. An account whose notes are not in its storage arms nothing for it,
 * and an arming left from before goes. With nothing known of the record
 * (before the first lookup, a read our server did not answer, a record that
 * does not open) nothing is written either way.
 */
export function storageArmingNow(account: string, switchOn: boolean): boolean | null {
  const c = ownStorageNow(account);
  if (!c) return null;
  if (c.use === 'ours') return false;
  if (c.notes !== 'storage') return c.use === 'closed' && (c.why === 'no-answer' || c.why === 'unreadable') ? null : false;
  return c.use === 'bucket' ? switchOn : null;
}
