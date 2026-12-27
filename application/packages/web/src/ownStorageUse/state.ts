import type { BlobBackend } from '../blobStore';
import type { S3Transport } from '../s3Transport';
import type { ObjectStore } from '../ownStorageObjects';

/** Why an account's store is closed. */
export type ClosedWhy = 'no-answer' | 'unreadable' | 'other-kind' | 'no-pin' | 'no-secret' | 'refused';
export type OwnStorageChoice =
  | { use: 'ours' }
  | { use: 'bucket'; backend: BlobBackend; objects: ObjectStore; notes?: 'storage' }
  | { use: 'closed'; why: ClosedWhy; notes?: 'storage' };

/**
 * Where the account's notes are (step 3, sync-protocol.md section 9): on our
 * server; in the storage, with the object store the pass saves and reads
 * through; or unreachable from this device, so a save waits (dirty) and is
 * never sent to our server instead (T4).
 */
export type NotesStore = { where: 'server' } | { where: 'storage'; objects: ObjectStore } | { where: 'unreachable'; why: ClosedWhy };

/**
 * What a lookup found: the choice, with the record's version when it was
 * read, or `barred` when the record module may not ask (the demo, a local
 * vault): then nothing was read, and the choice holds only while it stays so.
 */
export type Found = OwnStorageChoice | { choice: OwnStorageChoice; version: string | null } | { choice: OwnStorageChoice; barred: true };
/** How the app reads the record; `version` reads only whether it changed since. */
export type Loader = (() => Promise<Found>) & { version?: () => Promise<string | null> };
type Held = { at: number; choice: Promise<OwnStorageChoice>; settled: OwnStorageChoice | null; version?: string | null; checkedAt: number; barred?: boolean };
/** Whether the record module's guard bars record calls now; false before it was handed in. */
export const barredNow = (): boolean => barred?.() ?? false;

export const OURS: OwnStorageChoice = { use: 'ours' };
export const closed = (why: ClosedWhy): OwnStorageChoice => ({ use: 'closed', why });
/** How long a record that did not answer keeps the store closed before it is read again. */
export const RETRY_MS = 15_000;
/** How often, at most, a sync pass reads the record's version again. */
export const RECHECK_MS = 60_000;

// Made on first use: the module does nothing when it loads (decision 8).
export type Size = { files: number; bytes: number };
type State = {
  loaders: Map<string, Loader>; held: Map<string, Held>; webSecrets: Map<string, string>;
  sizes: Map<string, { at: number; size: Size }>; words: Promise<void> | null;
  /** When each loader was handed in (performance.now()), for a forget that runs late. */
  loaderAt: Map<string, number>;
  /** The last choice that settled for each account: what the screens show while it is looked up again. */
  shown: Map<string, OwnStorageChoice>;
  /** Moved on each time a counted size goes old, so a count that ran across it is not kept. */
  sizeAge: Map<string, number>;
  /** Moved on by each reset and each loader handed in: a lookup that began before one does not drop what came since (rule 10). */
  gen: Map<string, number>;
  pins: Map<string, symbol>;
  deleting: Set<Promise<unknown>>;
  /** Step 3: notes of each account that wait on its storage after the last pass (`setNotesWaiting`). */
  notesWaiting: Map<string, number>;
  /** Step 3: deduplicated background straggler copy-back in-flight and completed sets per `(account, recordNonce)` on `left`. */
  leftBackInFlight: Set<string>;
  leftBackDone: Set<string>;
  /** Step 3, S10: the emptying of each account's storage after the dead man's switch fired (`startEmptying`), and who hears of it. */
  emptying: Map<string, EmptyJob>;
  emptyingHeard: Set<() => void>;
};
/**
 * S10's emptying as the dead man's switch's return dialog shows it
 * (notesView/DmsReturnModal.tsx): `running` while a pass is out, `left` after
 * one that could not empty everything (`left`: names that stayed, null when
 * unknown; retried by itself, and at once on Try again), `done` once none is left.
 */
export type StorageEmptying = { phase: 'running' | 'left' | 'done'; left: number | null };
export type EmptyJob = { state: StorageEmptying; stopped: boolean; say: (next: StorageEmptying) => void; wake: (() => void) | null };
let state: State | undefined;
export const st = (): State => (state ??= {
  loaders: new Map(), held: new Map(), webSecrets: new Map(), sizes: new Map(), words: null, loaderAt: new Map(), shown: new Map(), sizeAge: new Map(), gen: new Map(),
  pins: new Map(), deleting: new Set(),
  notesWaiting: new Map(), leftBackInFlight: new Set(), leftBackDone: new Set(), emptying: new Map(), emptyingHeard: new Set(),
});
const nextGen = (account: string) => st().gen.set(account, (st().gen.get(account) ?? 0) + 1);

/** A view went away, or its account signed out, while its stores may still run: closed, never ours (T4), until a view hands a loader in again. */
const gone: Loader = async () => closed('no-answer');

/** True when a chooser loader has been registered for `account` (live or closed after view unmount). */
export function hasOwnStorageLoader(account: string): boolean {
  return st().loaders.has(account);
}

export function loaderArrivedSince(askedAt: number): boolean {
  const s = st();
  return Array.from(s.loaderAt).some(([account, at]) => at >= askedAt && s.loaders.get(account) !== gone);
}

export function setOwnStorageLoader(account: string, loader: Loader): void {
  nextGen(account);
  st().loaders.set(account, loader);
  st().loaderAt.set(account, performance.now());
  st().held.delete(account);
}

/** The account's view went away: its stores, if one still runs, get no store at all, not ours. The web secret stays for this page. */
export function dropOwnStorageLoader(account: string, loader?: Loader): void {
  if (loader && st().loaders.get(account) !== loader) return;
  st().loaders.set(account, gone);
  st().held.delete(account);
}

/**
 * The setting changed the record or this device's storage, or the record
 * changed on our server: the store is looked up again now, not at the next
 * file call, so the screens and the editor's checks follow; until it settles
 * they keep the last answer.
 */
export function resetOwnStorage(account: string): void {
  // A save, a secret or a pin of the setting comes with a reset: a lookup that began before it is not the one to drop them.
  nextGen(account);
  st().held.delete(account);
  sizeOld(account);
  // It starts as this turn of the page ends, so resets in a row (the setting
  // saves, then resets again) make one lookup, and none when a call started
  // one first, the account signed out or its view went away.
  const live = () => {
    const l = st().loaders.get(account);
    return l !== undefined && l !== gone;
  };
  if (!live()) return;
  queueMicrotask(() => {
    if (live() && !st().held.has(account)) void ownStorageChoice(account);
  });
}

/**
 * Step 3: clear completed `left` straggler copy-back markers for `account` and
 * trigger a fresh lookup so any newly arrived straggler gets copied back.
 */
export function retryLeftNotesBack(account: string): void {
  const s = st();
  const prefix = `${account}:`;
  for (const key of s.leftBackDone) {
    if (key.startsWith(prefix)) s.leftBackDone.delete(key);
  }
  resetOwnStorage(account);
}

// A lookup reset keeps the pin. A replacement must retire even stores held outside the chooser.
export function bindPinnedStore(account: string, transport: S3Transport): S3Transport {
  const { pins, deleting } = st();
  const pin = pins.get(account) ?? Symbol();
  pins.set(account, pin);
  return {
    async send(op, body, beforeSend) {
      const current = () => {
        if (pins.get(account) !== pin) throw new Error('no-pin');
      };
      current();
      const request = transport.send(op, body, () => { current(); beforeSend?.(); });
      if (op.kind !== 'delete' && op.kind !== 'deleteFolder') return request;
      deleting.add(request);
      try {
        return await request;
      } finally {
        deleting.delete(request);
      }
    },
  };
}

// The native request resolves its pin after IPC. Let already dispatched deletes finish on
// their original pin before replacing it (ownStorageEmpty.test.ts).
export async function drainPinnedDeletes(): Promise<void> {
  await Promise.allSettled(st().deleting);
}

/**
 * A pin or secret of the account is about to change on this device (the
 * setting commits or adopts one): a lookup that began before it must not take
 * the new one for stale and drop it (rule 10). Starts no lookup of its own;
 * the reset after the change does, so no closed store shows in between.
 */
export function pinChanging(account: string): void {
  st().pins.delete(account);
  nextGen(account);
  // S10: the storage that comes next is another storage's beginning, and nothing of it is emptied (`startEmptying`).
  stopEmptying(account);
}

/** A counted size of the account's storage is old: dropped, and a count that runs now is not kept. */
function sizeOld(account: string): void {
  st().sizes.delete(account);
  st().sizeAge.set(account, (st().sizeAge.get(account) ?? 0) + 1);
}

/**
 * Sign-out or an account switch: nothing of any account stays in this page.
 * `askedAt` (performance.now()) is when the sign-out asked: the forget runs
 * after a lazy import, so a view of the arriving account may have handed its
 * loader in since, and that one stays, or its files would go to our store.
 */
export function forgetOwnStorageMemory(askedAt?: number, expectedAccount?: string | null): void {
  const s = st();
  const kept = new Set<string>();
  const keep = (account: string) => (!!expectedAccount && account !== expectedAccount) || kept.has(account);
  for (const account of Array.from(s.loaders.keys())) {
    // Handed in since the sign-out asked, the same moment included: the arriving account's.
    const late = askedAt !== undefined && s.loaders.get(account) !== gone && (s.loaderAt.get(account) ?? -Infinity) >= askedAt;
    if (late || keep(account)) {
      kept.add(account);
      continue;
    }
    // The account that leaves: a store of its view may still run while the
    // session holds (an upload, a picture loading), and gets no store at
    // all, never ours (T4), until a view hands its loader in again. A count
    // that runs is not kept.
    s.loaders.set(account, gone);
    s.loaderAt.delete(account);
    sizeOld(account);
    // A lookup or a copy-back of `left` that began before the sign-out stops (its key copy with it).
    nextGen(account);
  }
  // A copy-back a pass with no view began (no loader handed in) stops too.
  for (const key of Array.from(s.leftBackInFlight)) {
    const account = key.split(':')[0]!;
    if (!keep(account) && !s.loaders.has(account)) nextGen(account);
  }
  // Everything of the accounts that left (a held bucket backend of the web
  // dev build carries the secret in its transport); the arriving account
  // keeps its lookup, its answer and its secret.
  for (const m of [s.webSecrets, s.held, s.shown, s.sizes] as Array<Map<string, unknown>>) {
    for (const account of m.keys()) if (!keep(account)) m.delete(account);
  }
  for (const account of s.pins.keys()) if (!keep(account)) s.pins.delete(account);
  // S10: an emptying of an account that left stops; what its storage still holds stays there.
  for (const account of Array.from(s.emptying.keys())) if (!keep(account)) stopEmptying(account);
  for (const set of [s.leftBackInFlight, s.leftBackDone]) {
    for (const key of set) {
      const acct = key.split(':')[0]!;
      if (!keep(acct)) set.delete(key);
    }
  }
  // The next account may speak another language: its words are loaded for it.
  s.words = null;
}

/** The web dev build: the secret the person typed, for this page only (4.4). */
export function setWebStorageSecret(account: string, secret: string): void {
  if (secret) st().webSecrets.set(account, secret);
  else st().webSecrets.delete(account);
  resetOwnStorage(account);
}
export function hasWebStorageSecret(account: string): boolean {
  return st().webSecrets.has(account);
}

/**
 * Whether this device's choice turned to the account's own storage from our
 * store or a closed one: the moment what waits on this device can go up. Not
 * from no choice yet (the stores' own start sweeps then), never at a closed
 * store (its refusals would read as fresh faults), nor at another backend of the same storage.
 */
export function storeOpened(was: OwnStorageChoice['use'] | null, now: OwnStorageChoice['use'] | null): boolean {
  return now === 'bucket' && (was === 'ours' || was === 'closed');
}

/** Asked for when a new secret or key goes in while the choice stays the bucket (OwnStorageTab.tsx): what waits on this device goes up. */
export const OWN_STORAGE_SEND_WAITING = 'privacynotes:own-storage-send-waiting';
export function askToSendWaiting(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OWN_STORAGE_SEND_WAITING));
}

/** The account's choice as it stands, without waiting: while it is looked up again the last one, null before the first. */
export function ownStorageNow(account: string): OwnStorageChoice | null {
  if (!st().loaders.has(account)) return OURS;
  const settled = st().held.get(account)?.settled;
  const last = st().shown.get(account);
  // A re-read our server did not answer says nothing new of where the files
  // are: what was last known stands for the screens and the checks (the
  // store itself stays closed, T4).
  if (settled && !(noAnswer(settled) && last)) return settled;
  return last ?? null;
}

export const noAnswer = (c: OwnStorageChoice): boolean => c.use === 'closed' && c.why === 'no-answer';

/** The window event a choice sends when it changes what the screens show (they read it as they render). */
export const OWN_STORAGE_CHOICE = 'privacynotes:own-storage-choice';

/** Calls `fn` each time what the screens show of the choice changes; returns the way to stop. */
export function onOwnStorageChoice(fn: () => void): () => void {
  window.addEventListener(OWN_STORAGE_CHOICE, fn);
  return () => window.removeEventListener(OWN_STORAGE_CHOICE, fn);
}

/** A lookup settled while it was the account's own: the screens show it, and hear when it differs from what they showed. */
function show(account: string, c: OwnStorageChoice): void {
  const was = st().shown.get(account);
  // A re-read that did not answer keeps what was known.
  if (was !== undefined && noAnswer(c)) return;
  st().shown.set(account, c);
  // Another bucket (a new key, another storage) is news too: the Files size and the card count it again.
  const same = was !== undefined && was.use === c.use
    && (c.use === 'ours' || (c.use === 'closed' ? was.use === 'closed' && was.why === c.why : was.use === 'bucket' && was.backend === c.backend));
  if (!same && typeof window !== 'undefined') window.dispatchEvent(new Event(OWN_STORAGE_CHOICE));
}

/** The words the rest of the app shows for own storage live in the setting's late catalog: loaded before any of them can show. */
export function loadWords(): Promise<void> {
  return (st().words ??= import('../i18n').then((m) => m.ensureOwnStorageLoaded()).catch(() => {
    // Tried again by the next choice that needs them.
    st().words = null;
  }));
}

/** How long a lookup may take: past it the record counts as not answering (the store closed, read again after RETRY_MS), or every file call would wait on it. */
export const LOOKUP_MS = 20_000;

export function inTime(found: Promise<Found>, ranOut: () => void): Promise<Found> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Found>((resolve) => {
    timer = setTimeout(() => {
      ranOut();
      resolve(closed('no-answer'));
    }, LOOKUP_MS);
    (timer as { unref?: () => void }).unref?.();
  });
  return Promise.race([found, late]).finally(() => clearTimeout(timer));
}

/** The store this account's files use, looked up once and kept (T3, T4). */
export function ownStorageChoice(account: string): Promise<OwnStorageChoice> {
  const loader = st().loaders.get(account);
  if (!loader) return Promise.resolve(OURS);
  const h = st().held.get(account);
  const stale = h?.settled?.use === 'closed' && h.settled.why === 'no-answer' && Date.now() - h.at >= RETRY_MS;
  // A choice made while barred read no record: once the vault is not barred (Sync on), a file call looks first.
  const unbarred = h?.barred === true && !barredNow();
  if (h && !stale && !unbarred) return h.choice;
  const next: Held = { at: Date.now(), choice: Promise.resolve(OURS), settled: null, checkedAt: Date.now() };
  // The rest of the app reads a settled choice to say something about it:
  // its words first, inside the time limit too.
  const lookup = loader().then(async (found) => {
    const c = 'choice' in found ? found.choice : found;
    // None for a record that did not answer: no screen says a word of own storage for it.
    if (c.use !== 'ours' && !noAnswer(c)) await loadWords();
    return found;
  });
  let ranOut = false;
  // An answer that comes past the time limit (a slow phone) still counts, unless something replaced this lookup since.
  void lookup.then((found) => {
    if (!ranOut || st().held.get(account) !== next) return;
    const c = 'choice' in found ? found.choice : found;
    st().held.set(account, { at: Date.now(), choice: Promise.resolve(c), settled: c, checkedAt: Date.now(), ...('version' in found ? { version: found.version } : {}), ...('barred' in found ? { barred: true } : {}) });
    show(account, c);
  }, () => undefined);
  next.choice = inTime(lookup, () => { ranOut = true; })
    .catch((): Found => closed('no-answer'))
    .then((found) => {
      const c = 'choice' in found ? found.choice : found;
      // A reset or another loader while this one ran took it out of `held`, so its answer is kept nowhere.
      next.settled = c;
      next.at = Date.now();
      if ('version' in found) next.version = found.version;
      if ('barred' in found) next.barred = true;
      if (st().held.get(account) === next) show(account, c);
      return c;
    });
  st().held.set(account, next);
  return next.choice;
}

/**
 * After a sync pass: another device may have changed the record (a new key,
 * the record turned active, the record removed). When its version on our
 * server is not the one the choice was made from, the store is looked up again.
 * At most once a minute, and never while a lookup runs.
 */
export async function recheckOwnStorage(
  account: string,
  now = Date.now(),
  knownVersion?: string | null,
): Promise<boolean> {
  const loader = st().loaders.get(account);
  const h = st().held.get(account);
  // A choice made while barred, and the vault is not barred any more (Sync on): read now.
  if (loader && loader !== gone && h?.barred && !barredNow()) {
    resetOwnStorage(account);
    return true;
  }
  // A record that did not answer (offline at the lookup, say): a sync pass went through, so our server answers again; it is read now, not at a file call.
  if (loader && loader !== gone && h?.settled && noAnswer(h.settled)) {
    resetOwnStorage(account);
    return true;
  }
  if (!loader?.version || !h?.settled || h.version === undefined) return false;
  if (knownVersion !== undefined) {
    h.checkedAt = now;
    if (knownVersion === h.version) return false;
    resetOwnStorage(account);
    return true;
  }
  if (now - h.checkedAt < RECHECK_MS) return false;
  h.checkedAt = now;
  let version: string | null;
  try {
    version = await loader.version();
  } catch {
    return false;
  }
  if (st().held.get(account) !== h || version === h.version) return false;
  resetOwnStorage(account);
  return true;
}

/** The window event a stored or removed file sends, so the Files view counts the storage again. */
export const OWN_STORAGE_CHANGED = 'privacynotes:own-storage-changed';

/** A file stored in or removed from the account's storage makes a counted size old, and says so to the Files view. */
export function filesChanged(account: string): void {
  sizeOld(account);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OWN_STORAGE_CHANGED));
}

/** The record module's guard: no record call in demo mode or for a local vault (never registered, or never synced with Sync paused). One function, handed in once. */
let barred: (() => boolean) | undefined;
export async function guarded() {
  const [record, { isDemoMode }, { isUnsyncedLocalVault }] = await Promise.all([import('../ownStorageRecord'), import('../demo'), import('../localOnly')]);
  barred ??= () => isDemoMode() || isUnsyncedLocalVault();
  record.guardRecordCalls(barred);
  return record;
}

/** S10's emptying of the account ends here, whatever it left: the pass that is out is told to stop, nothing is tried again, and the pin stays as it is. */
function stopEmptying(account: string): void {
  const job = st().emptying.get(account);
  if (!job) return;
  job.stopped = true;
  st().emptying.delete(account);
  job.wake?.();
  for (const fn of Array.from(st().emptyingHeard)) fn();
}
