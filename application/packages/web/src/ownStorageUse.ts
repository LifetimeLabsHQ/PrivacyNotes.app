/**
 * Which store an account's files use, with own storage (docs/contrib/own-storage.md,
 * PR 2b; T3, T4). Only a developer build gets here (decision 8): blobBackend and
 * every other file that imports this module read the literal
 * `import.meta.env.DEV`, so a release build drops the module, and each lazy
 * import below sits behind the same literal, so a release build emits none of
 * the chunks it would load either.
 *
 * The app hands in, for the account that is signed in, a way to read and open
 * its key record (NotesView, which holds the keys). From that the account gets
 * one of three choices:
 * - ours: no record, or a record still `moving` (T3: new files go to our
 *   storage until the move has copied everything), or no table for records on
 *   this server (0185 not applied, so no account has one);
 * - the bucket: an `active` S3 record, or one `leaving` (a move back that has
 *   not switched yet: the files stay in the bucket until it does, T3), in the
 *   apps only when the storage this
 *   device holds is the record's own, field for field (a pin left from an
 *   earlier record never gets the files), in the web dev build only with the
 *   secret typed on this page (4.4: held in memory, never stored);
 * - closed: a record that did not answer or cannot be opened, a kind this
 *   version has no backend for, or a device that has not confirmed the
 *   storage or its secret. A closed store answers no file call and never
 *   falls back to ours, or the files would split across two stores (T4). A
 *   record that did not answer is read again after a pause.
 *
 * From step 3 the choice also says where the account's notes are
 * (`notesStore`, own-storage.md 8.2 S2): a bucket choice carries the
 * storage's object store beside its files, over the same transport, and a
 * record that says the notes are in the storage marks its choice, bucket or
 * closed, with `notes: 'storage'`.
 *
 * The choice is kept until something says it changed: the setting after each
 * change, after a sync pass the record's version on our server (another
 * device saved a new key, turned the record active or removed it), and in the
 * apps a secret the storage refused; it is then looked up again at once, and a
 * call that waited through such a change looks again. While it is looked up,
 * the screens and the editor's checks keep the last answer, and a window
 * event tells the screens when what they show changed. An account the app
 * handed nothing in for keeps our store, as every test does; one whose view
 * went away while a store still runs is closed, not ours.
 */
import type { SupabaseClient } from '@notes/shared';
import type { BlobBackend, BlobEntry } from './blobStore';
import type { StorageAnswer } from './ownStorageNative';
import type { ObjectStore } from './ownStorageObjects';
import type { StorageRecord } from './ownStorageRecord';
import type { S3Transport } from './s3Transport';
import type { SyncFault } from './syncFaults';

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
type Found = OwnStorageChoice | { choice: OwnStorageChoice; version: string | null } | { choice: OwnStorageChoice; barred: true };
/** How the app reads the record; `version` reads only whether it changed since. */
type Loader = (() => Promise<Found>) & { version?: () => Promise<string | null> };
type Held = { at: number; choice: Promise<OwnStorageChoice>; settled: OwnStorageChoice | null; version?: string | null; checkedAt: number; barred?: boolean };
/** Whether the record module's guard bars record calls now; false before it was handed in. */
const barredNow = (): boolean => barred?.() ?? false;

const OURS: OwnStorageChoice = { use: 'ours' };
const closed = (why: ClosedWhy): OwnStorageChoice => ({ use: 'closed', why });
/** How long a record that did not answer keeps the store closed before it is read again. */
export const RETRY_MS = 15_000;
/** How often, at most, a sync pass reads the record's version again. */
export const RECHECK_MS = 60_000;

// Made on first use: the module does nothing when it loads (decision 8).
type Size = { files: number; bytes: number };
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
 * (notesView/DmsReturnModal.tsx): `running` while the first pass, or one the
 * person asked for, is out; `left` after a pass that could not empty
 * everything (`left`: how many names stayed, null when not known), which is
 * tried again by itself and at once on Try again; `done` once nothing of the
 * account is left in the storage.
 */
export type StorageEmptying = { phase: 'running' | 'left' | 'done'; left: number | null };
type EmptyJob = { state: StorageEmptying; stopped: boolean; say: (next: StorageEmptying) => void; wake: (() => void) | null };
let state: State | undefined;
const st = (): State => (state ??= {
  loaders: new Map(), held: new Map(), webSecrets: new Map(), sizes: new Map(), words: null, loaderAt: new Map(), shown: new Map(), sizeAge: new Map(), gen: new Map(),
  notesWaiting: new Map(), leftBackInFlight: new Set(), leftBackDone: new Set(), emptying: new Map(), emptyingHeard: new Set(),
});
const nextGen = (account: string) => st().gen.set(account, (st().gen.get(account) ?? 0) + 1);

/** A view went away, or its account signed out, while its stores may still run: closed, never ours (T4), until a view hands a loader in again. */
const gone: Loader = async () => closed('no-answer');

/** Hand in how to read this account's record: the store it uses is looked up again on the next file call. */
/** True when a chooser loader has been registered for `account` (live or closed after view unmount). */
export function hasOwnStorageLoader(account: string): boolean {
  return st().loaders.has(account);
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
  for (const key of [...s.leftBackDone]) {
    if (key.startsWith(prefix)) s.leftBackDone.delete(key);
  }
  resetOwnStorage(account);
}

/**
 * A pin or secret of the account is about to change on this device (the
 * setting commits or adopts one): a lookup that began before it must not take
 * the new one for stale and drop it (rule 10). Starts no lookup of its own;
 * the reset after the change does, so no closed store shows in between.
 */
export function pinChanging(account: string): void {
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
 * Sign-out or an account switch (ownStorageNative.forgetStorage): nothing of
 * any account stays in this page. `askedAt` is when the sign-out asked for
 * it (performance.now()): the forget runs after a lazy import, so a view of
 * the arriving account may have handed its loader in since, and that one
 * stays, or its files would go to our store (T4).
 */
export function forgetOwnStorageMemory(askedAt?: number): void {
  const s = st();
  const kept = new Set<string>();
  for (const account of [...s.loaders.keys()]) {
    // Handed in since the sign-out asked, the same moment included: the arriving account's.
    const late = askedAt !== undefined && s.loaders.get(account) !== gone && (s.loaderAt.get(account) ?? -Infinity) >= askedAt;
    if (late) {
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
  for (const key of [...s.leftBackInFlight]) {
    const account = key.split(':')[0]!;
    if (!kept.has(account) && !s.loaders.has(account)) nextGen(account);
  }
  // Everything of the accounts that left (a held bucket backend of the web
  // dev build carries the secret in its transport); the arriving account
  // keeps its lookup, its answer and its secret.
  for (const m of [s.webSecrets, s.held, s.shown, s.sizes] as Array<Map<string, unknown>>) {
    for (const account of [...m.keys()]) if (!kept.has(account)) m.delete(account);
  }
  // S10: an emptying of an account that left stops; what its storage still holds stays there.
  for (const account of [...s.emptying.keys()]) if (!kept.has(account)) stopEmptying(account);
  for (const set of [s.leftBackInFlight, s.leftBackDone]) {
    for (const key of [...set]) {
      const acct = key.split(':')[0]!;
      if (!kept.has(acct)) set.delete(key);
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
 * store (its refusals would read as fresh faults), nor at another backend of
 * the same storage (a reset of the tab, a move back that begins).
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

const noAnswer = (c: OwnStorageChoice): boolean => c.use === 'closed' && c.why === 'no-answer';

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

/**
 * Where the account's notes are, for a sync pass (once a pass, after the key
 * epoch gate). A closed store whose record says the notes are in the
 * storage, or a record that did not answer or does not open, is
 * `unreachable`: what it holds is not known here, so nothing goes to our
 * server for it. A closed store of a record without the field holds files
 * only: the notes stay on our server, as in step 2.
 */
export async function notesStore(account: string, lookup?: { supabase: SupabaseClient; key: () => Uint8Array }): Promise<NotesStore> {
  // A pass with no view behind it (the device-cap screen's flush, the move
  // screen) has no chooser of this account: it reads the record itself, so a
  // stored account's notes never go to our server for want of a loader.
  const c = lookup && !st().loaders.has(account) ? await choiceWithoutView(account, lookup) : await ownStorageChoice(account);
  if (c.use === 'ours') return { where: 'server' };
  if (c.use === 'bucket') return c.notes === 'storage' ? { where: 'storage', objects: c.objects } : { where: 'server' };
  return c.notes === 'storage' || c.why === 'no-answer' || c.why === 'unreadable' ? { where: 'unreachable', why: c.why } : { where: 'server' };
}

/** One lookup of the record for a pass that has no loader handed in, kept nowhere. */
async function choiceWithoutView(account: string, lookup: { supabase: SupabaseClient; key: () => Uint8Array }): Promise<OwnStorageChoice> {
  const found = await inTime(ownStorageLoader(lookup.supabase, account, lookup.key)(), () => {}).catch((): Found => closed('no-answer'));
  return 'choice' in found ? found.choice : found;
}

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

/** The words the rest of the app shows for own storage live in the setting's late catalog: loaded before any of them can show. */
function loadWords(): Promise<void> {
  return (st().words ??= import('./i18n').then((m) => m.ensureOwnStorageLoaded()).catch(() => {
    // Tried again by the next choice that needs them.
    st().words = null;
  }));
}

/** How long a lookup may take: past it the record counts as not answering (the store closed, read again after RETRY_MS), or every file call would wait on it. */
export const LOOKUP_MS = 20_000;

function inTime(found: Promise<Found>, ranOut: () => void): Promise<Found> {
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
export async function recheckOwnStorage(account: string, now = Date.now()): Promise<boolean> {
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
  if (!loader?.version || !h?.settled || h.version === undefined || now - h.checkedAt < RECHECK_MS) return false;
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

/**
 * The backend for an account: each call waits for the account's choice, then
 * goes to our store, the bucket, or nowhere. `ours` is the store blobBackend
 * picked without own storage. A call whose lookup was replaced while it waited
 * (a reset, a new loader) looks again rather than use the old answer.
 */
export function ownStorageBackend(account: string, ours: BlobBackend): BlobBackend {
  const pick = async (): Promise<BlobBackend> => {
    for (let tries = 0; tries < 3; tries++) {
      const p = ownStorageChoice(account);
      const c = await p;
      if (!st().loaders.has(account) || st().held.get(account)?.choice === p) {
        return c.use === 'ours' ? ours : c.use === 'bucket' ? c.backend : closedBackend(c.why);
      }
    }
    return closedBackend('no-answer');
  };
  const changed = () => filesChanged(account);
  return {
    put: async (uuid, sealed) => {
      await (await pick()).put(uuid, sealed);
      changed();
    },
    overwrite: async (uuid, sealed) => (await pick()).overwrite(uuid, sealed),
    get: async (uuid) => (await pick()).get(uuid),
    getRange: async (uuid, range) => {
      const b = await pick();
      return b.getRange ? b.getRange(uuid, range) : undefined;
    },
    canMultipart: async () => {
      const b = await pick();
      return b.canMultipart ? b.canMultipart() : Boolean(b.multipart);
    },
    multipart: {
      create: async (uuid, size, parts, opts) => {
        const b = await pick();
        if (!b.multipart) {
          const { BlobError } = await import('./blobStore');
          throw new BlobError('too_large', 'Multipart uploads are not supported on this storage target');
        }
        return b.multipart.create(uuid, size, parts, opts);
      },
      uploadPart: async (uuid, uploadId, partNumber, body, sha256, signal) => {
        const b = await pick();
        if (!b.multipart) {
          const { BlobError } = await import('./blobStore');
          throw new BlobError('too_large', 'Multipart uploads are not supported on this storage target');
        }
        return b.multipart.uploadPart(uuid, uploadId, partNumber, body, sha256, signal);
      },
      complete: async (uuid, uploadId, parts, signal) => {
        const b = await pick();
        if (!b.multipart) {
          const { BlobError } = await import('./blobStore');
          throw new BlobError('too_large', 'Multipart uploads are not supported on this storage target');
        }
        await b.multipart.complete(uuid, uploadId, parts, signal);
        changed();
      },
      abort: async (uuid, uploadId) => {
        const b = await pick();
        if (!b.multipart) return;
        await b.multipart.abort(uuid, uploadId);
      },
    },
    remove: async (uuids) => {
      const result = await (await pick()).remove(uuids);
      if (result.removed.length > 0) changed();
      return result;
    },
    exists: async (uuid) => (await pick()).exists(uuid),
    list: async (after, limit) => (await pick()).list(after, limit),
  };
}

/** The window event a stored or removed file sends, so the Files view counts the storage again. */
export const OWN_STORAGE_CHANGED = 'privacynotes:own-storage-changed';

/** A file stored in or removed from the account's storage makes a counted size old, and says so to the Files view. */
function filesChanged(account: string): void {
  sizeOld(account);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OWN_STORAGE_CHANGED));
}

/**
 * The store the account's files use now, fixed, for a pass that lists a store
 * and removes from it later (the reconcile, imageGC.ts): its listing never
 * follows a choice that changed midway, and `same` says whether the choice is
 * still this store, asked right before a removal. `ours` is our own backend.
 * Null while the store is closed: such a pass removes nothing.
 */
export async function storeNow(
  account: string,
  ours: BlobBackend,
): Promise<{ own: boolean; backend: BlobBackend; objects?: ObjectStore; notes?: 'storage'; same: () => Promise<boolean> } | null> {
  const c = await ownStorageChoice(account);
  if (c.use === 'closed') return null;
  const same = async (): Promise<boolean> => {
    // As the chooser's own calls: an answer whose lookup a reset replaced while it was awaited does not count.
    for (let tries = 0; tries < 3; tries++) {
      const p = ownStorageChoice(account);
      const now = await p;
      if (st().loaders.has(account) && st().held.get(account)?.choice !== p) continue;
      return c.use === 'bucket' ? now.use === 'bucket' && now.backend === c.backend && now.notes === c.notes : now.use === 'ours';
    }
    return false;
  };
  if (c.use === 'ours') return { own: false, backend: ours, same };
  const b = c.backend;
  // Says so when a file is stored or removed, as the chooser's own backend does.
  const backend: BlobBackend = {
    put: async (uuid, sealed) => {
      await b.put(uuid, sealed);
      filesChanged(account);
    },
    overwrite: (uuid, sealed) => b.overwrite(uuid, sealed),
    get: (uuid) => b.get(uuid),
    remove: async (uuids) => {
      const result = await b.remove(uuids);
      if (result.removed.length > 0) filesChanged(account);
      return result;
    },
    exists: (uuid) => b.exists(uuid),
    list: (after, limit) => b.list(after, limit),
  };
  return { own: true, backend, objects: c.objects, ...(c.notes === 'storage' ? { notes: 'storage' as const } : {}), same };
}

/** The `bucket` fault of a closed store: why, in a short code of its own, never the address. */
const FAULT_CODE: Record<ClosedWhy, string> = {
  'no-answer': 'record-no-answer', unreadable: 'record-unreadable', 'other-kind': 'record-kind',
  'no-pin': 'no-pin', 'no-secret': 'no-secret', refused: 'secret-refused',
};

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

/** No store: every write and read refuses as a passing fault (put and get as the other backends record theirs), so the stores keep their rows and try again later. */
function closedBackend(why: ClosedWhy): BlobBackend {
  const refusal = async (): Promise<never> => {
    const { BlobError } = await import('./blobStore');
    // A record that did not answer may be any account's: no word of own storage in what a screen may show of it.
    throw new BlobError('transient', why === 'no-answer' ? 'the server did not answer' : `own storage: ${why}`);
  };
  const refuse = async (uuid: string): Promise<never> => {
    const { recordStorageFault } = await import('./syncFaults');
    recordStorageFault('bucket', { code: FAULT_CODE[why] }, uuid);
    return refusal();
  };
  return {
    put: refuse,
    overwrite: refusal,
    get: refuse,
    getRange: (uuid) => refuse(uuid),
    // Stay false while closed so 51-100 MB uploads keep taking the local-first path
    // instead of failing through uploadChunkedAttachment with nothing kept on disk.
    canMultipart: async () => false,
    multipart: {
      create: (uuid, _size, _parts, opts) => (opts?.overwrite ? refusal() : refuse(uuid)),
      uploadPart: (uuid) => refuse(uuid),
      complete: (uuid) => refuse(uuid),
      abort: refusal,
    },
    remove: async (uuids) => ({ removed: [], failed: [...uuids] }),
    exists: async () => null,
    list: async (): Promise<BlobEntry[] | null> => null,
  };
}

/**
 * The apps: a secret the storage refused (403 `SignatureDoesNotMatch`) is
 * stopped on this device (PR 4, rule 15) and the next request answers
 * `no-secret`, as one does when the device cannot open its sealed secret; a
 * storage taken off the device answers `no-pin`. The device's status changed,
 * so the choice is looked up again (closed, with why) rather than kept as the
 * bucket, whichever request saw it (a listing or a delete too, which the S3
 * module answers without throwing), and the footer says so whether files
 * wait or not.
 */
const STATUS_CHANGED = new Set(['no-secret', 'no-pin']);
function lookAgainOnRefusal(account: string, transport: S3Transport, choice: OwnStorageChoice, refused: (a: StorageAnswer) => boolean): S3Transport {
  const again = () => {
    if (st().held.get(account)?.settled === choice) resetOwnStorage(account);
  };
  return {
    send: async (op, body) => {
      let answer: StorageAnswer;
      try {
        answer = await transport.send(op, body);
      } catch (err) {
        if (STATUS_CHANGED.has((err as { code?: unknown } | null)?.code as string)) again();
        throw err;
      }
      if (refused(answer)) again();
      return answer;
    },
  };
}

/** The record module's guard: no record call in demo mode or for a local vault (never registered, or never synced with Sync paused). One function, handed in once. */
let barred: (() => boolean) | undefined;
async function guarded() {
  const [record, { isDemoMode }, { isUnsyncedLocalVault }] = await Promise.all([import('./ownStorageRecord'), import('./demo'), import('./localOnly')]);
  barred ??= () => isDemoMode() || isUnsyncedLocalVault();
  record.guardRecordCalls(barred);
  return record;
}

/**
 * How NotesView reads this account's record: with the key of its epoch (the
 * current key read when the lookup runs, so a phrase change is followed, or a
 * copy from the ring, zeroed after use), and, for the check after a sync pass,
 * the record's version alone.
 */
export function ownStorageLoader(supabase: SupabaseClient, account: string, currentKey: () => Uint8Array): Loader {
  const loader: Loader = async () => {
    const gen = st().gen.get(account) ?? 0;
    const [{ loadRecord, RecordReadError }, { currentKeyEpoch, ringKeyCopies }, { zeroKeyRing }] = await Promise.all([
      guarded(), import('./keyRing'), import('./keyRingStore'),
    ]);
    // Barred (the demo, a local vault): nothing is read, so nothing is known of the record (T4 holds: our store refuses such a vault too).
    if (barredNow()) return { choice: OURS, barred: true };
    const ring = ringKeyCopies();
    let loaded: Awaited<ReturnType<typeof loadRecord>>;
    try {
      loaded = await loadRecord(supabase, account, (epoch) => (epoch === currentKeyEpoch() ? currentKey() : ring.get(epoch)?.sync ?? null));
    } catch (err) {
      return err instanceof RecordReadError && err.code === 'no-table' ? { choice: OURS, version: null } : closed('no-answer');
    } finally {
      zeroKeyRing(ring);
    }
    if (loaded === null) {
      // Read, not barred (that returned above): no record, so no pin or secret of it either (rule 10).
      // Step 3, S10: when the dead man's switch took the record, the storage is emptied first, by a job this lookup
      // only begins. A switch that could not be asked keeps the pin, and the record counts as not answering, so it
      // is read again soon.
      if ((await dropStalePin(account, () => (st().gen.get(account) ?? 0) === gen, supabase)) === 'again') return closed('no-answer');
      return { choice: OURS, version: null };
    }
    if (loaded === 'unreadable') {
      // A version that did not read is no version: '' matches none, so the next check looks again rather than take it for no record.
      const row = await (await guarded()).readRecordRow(supabase, account).then((r) => r, () => undefined);
      return { choice: closed('unreadable'), version: row === undefined ? '' : row?.nonce ?? null };
    }
    if ((loaded.record.state === 'left') && loaded.record.notes === 'storage') {
      const seenKey = `${account}:${loaded.nonce}`;
      if (!st().leftBackDone.has(seenKey) && !st().leftBackInFlight.has(seenKey)) {
        const keyCopy = new Uint8Array(currentKey());
        if (!keyCopy.every((b) => b === 0)) {
          st().leftBackInFlight.add(seenKey);
          const recSnap = loaded.record;
          void (async () => {
            try {
              const choice = await bucketFor(account, recSnap);
              if ((choice.use === 'bucket') && choice.objects) {
                const { moveNotesBackRun } = await import('./ownStorageNotesMove');
                const end = await moveNotesBackRun({
                  supabase,
                  pubkey: account,
                  encryptionKey: keyCopy,
                  objects: choice.objects,
                  stopped: () => (st().gen.get(account) ?? 0) !== gen,
                });
                if (end.done === true) st().leftBackDone.add(seenKey);
              }
            } catch {
              /* best-effort straggler copy-back; imageGC retries */
            } finally {
              st().leftBackInFlight.delete(seenKey);
              keyCopy.fill(0);
            }
          })();
        } else {
          keyCopy.fill(0);
        }
      }
    }
    return { choice: await choiceOf(account, loaded.record), version: loaded.nonce };
  };
  loader.version = async () => {
    return (await (await guarded()).readRecordRow(supabase, account))?.nonce ?? null;
  };
  return loader;
}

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
async function dropStalePin(account: string, current: () => boolean, supabase: SupabaseClient): Promise<'again' | void> {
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
  const { inNativeShell } = await import('./appShell');
  if (!inNativeShell()) return;
  const { storageStatus, removeStorage } = await import('./ownStorageNative');
  const status = await storageStatus().catch(() => null);
  if (status?.pinned?.account === account && still()) await removeStorage().catch(() => undefined);
}

/**
 * The storage this device still holds for an account whose record is gone:
 * in the apps the pinned one, with its secret; in the web dev build, which
 * holds no pin, the one this page last had open. Null when it holds none it
 * could use.
 */
async function pinnedTarget(account: string): Promise<{ files: BlobBackend; objects: ObjectStore } | null> {
  const { inNativeShell } = await import('./appShell');
  if (!inNativeShell()) {
    const last = st().shown.get(account);
    return last?.use === 'bucket' && st().webSecrets.has(account) ? { files: last.backend, objects: last.objects } : null;
  }
  const { storageStatus } = await import('./ownStorageNative');
  const status = await storageStatus().catch(() => null);
  if (!status || status.pinned?.account !== account || status.secret === 'none' || status.secret === 'refused') return null;
  const [{ openStores }, { nativeS3Transport }] = await Promise.all([import('./ownStorageKind'), import('./s3Transport')]);
  return openStores(status.pinned.kind, account, nativeS3Transport(account, 'pinned'));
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
  const { readLastNotesSyncMode } = await import('./ownStorageVersionListState');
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
  if (!target) return false;
  const { dmsFiredHere } = await import('./dms');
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
async function armedTarget(account: string): Promise<{ files: BlobBackend; objects: ObjectStore } | null> {
  const target = await pinnedTarget(account);
  if (!target) return null;
  const { loadLocalSettings } = await import('./userSettings');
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
      for (const fn of [...st().emptyingHeard]) fn();
    },
  };
  st().emptying.set(account, job);
  job.say(job.state);
  // The dialog's words of it are in the setting's late catalog.
  void loadWords();
  void keepPinWhile(async () => {
    for (let wait = EMPTY_RETRY_MS; !job.stopped; wait = Math.min(wait * 2, EMPTY_RETRY_MAX_MS)) {
      // A pass that threw, or whose module did not load, is one that left everything: tried again like any other.
      const end = await import('./ownStorageEmpty').then((m) => m.emptyAccountStorage(target, () => job.stopped)).catch(() => null);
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

/** S10's emptying of the account ends here, whatever it left: the pass that is out is told to stop, nothing is tried again, and the pin stays as it is. */
function stopEmptying(account: string): void {
  const job = st().emptying.get(account);
  if (!job) return;
  job.stopped = true;
  st().emptying.delete(account);
  job.wake?.();
  for (const fn of [...st().emptyingHeard]) fn();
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
  if (!(await armedTarget(account))) return null;
  await loadWords();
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

/** The choice for an opened record (T3), and in the apps only for the storage this device confirmed. */
async function choiceOf(account: string, record: StorageRecord): Promise<OwnStorageChoice> {
  if (record.state !== 'active' && record.state !== 'leaving') return OURS;
  return bucketFor(account, record);
}

/**
 * The record's own storage, whatever its state: the bucket, or why it is
 * closed on this device (no pin, no secret, refused, another kind). The move
 * reads it while the record is still `moving` (PR 3); the files keep our
 * store until the switch (T3). A bucket carries the storage's object store
 * over the transport of its files, and a record whose notes are in the
 * storage marks the choice it gives (step 3).
 */
export async function bucketFor(account: string, record: StorageRecord): Promise<OwnStorageChoice> {
  const c = await storeOf(account, record);
  // Marked in place: the refusal hook of the apps knows its choice by identity.
  if (record.notes === 'storage' && c.use !== 'ours') c.notes = 'storage';
  return c;
}

async function storeOf(account: string, record: StorageRecord): Promise<OwnStorageChoice> {
  const { inNativeShell } = await import('./appShell');
  if (inNativeShell()) {
    const [{ storageStatus }, { pinIsRecord }] = await Promise.all([import('./ownStorageNative'), import('./ownStorageForm')]);
    const status = await storageStatus().catch(() => null);
    if (!status || !pinIsRecord(status.pinned, record, account)) return closed('no-pin');
    if (status.secret === 'refused') return closed('refused');
    if (status.secret === 'none') return closed('no-secret');
    const choice: Extract<OwnStorageChoice, { use: 'bucket' }> = { use: 'bucket', backend: null as unknown as BlobBackend, objects: null as unknown as ObjectStore };
    const [{ openStores, secretRefused }, { nativeS3Transport }] = await Promise.all([import('./ownStorageKind'), import('./s3Transport')]);
    const transport = lookAgainOnRefusal(account, nativeS3Transport(account, 'pinned'), choice, (a) => secretRefused(record.kind, a));
    const stores = await openStores(record.kind, account, transport);
    choice.backend = stores.files;
    choice.objects = stores.objects;
    return choice;
  }
  // The web dev build reaches S3 only: WebDAV runs only through the command (PR 5). The hosted web app reaches no
  // bucket at all (D2: its security policy refuses one), so any record is a kind it has no store for, and S5 shows.
  if (record.kind !== 's3' || /* web developer build: stays at release B */ !import.meta.env.DEV) return closed('other-kind');
  const secret = st().webSecrets.get(account);
  if (!secret) return closed('no-secret');
  const [{ openStores, s3Target }, { signedS3Transport }] = await Promise.all([import('./ownStorageKind'), import('./s3SignedTransport')]);
  const stores = await openStores('s3', account, signedS3Transport(s3Target(record), secret, account));
  return { use: 'bucket', backend: stores.files, objects: stores.objects };
}
