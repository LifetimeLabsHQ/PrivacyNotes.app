/**
 * The background pass of a phrase change: data written before the change,
 * encrypted again under the current keys.
 *
 * After a change, data written under an earlier phrase stays under its keys
 * until something rewrites it, and until then it is protected by access
 * only. Any device that holds the current phrase runs this pass after a
 * clean sync pull, in pages, in the background:
 *
 * 1. Local data. The at-rest sweep re-seals every local row, stash slot and
 *    the sealed settings cache of an earlier epoch (localSweep.ts), and a
 *    read that needed a ring key starts it (lazy on read).
 * 2. Notes. Raw server rows of the account below the current epoch, read
 *    from the server and not from the local cache, live rows only: a
 *    tombstone holds no ciphertext and the server drops every write to it.
 *    Each row's plaintext bytes go under the current key with a fresh nonce,
 *    so the content and its length stay the same, and the row is written
 *    back only over the nonce and epoch this pass read (a compare-and-swap).
 *    A miss means another device wrote the row first: it is skipped, never
 *    overwritten. `updated_at` is not sent, so it stays; the server's
 *    `changed_at` trigger brings the row to every device's pull, where a
 *    clean copy takes the new generation like any other write (sync.ts,
 *    processBatch: an equal stamp under another nonce).
 *    A note in the person's own storage (step 3, S12) is written to a new
 *    object under the current key, create-only, before its row moves over
 *    the nonce it read (`in_storage`, no ciphertext); the old object is
 *    queued for removal, and a row the move did not land on queues the new
 *    one. A storage this device cannot reach leaves the notes for later.
 * 3. History. The same rewrite through `reencrypt_note_version` (migration
 *    0124), because note_versions has no UPDATE grant.
 * 4. Files. Storage objects last written before the change (its time plus a
 *    margin) and not overwritten since are downloaded and opened by trial,
 *    because a blob names no
 *    epoch. One that an earlier key opens is overwritten at the same path by
 *    an upsert of the same size, which the owner UPDATE policy of 0124
 *    allows. Never a delete and an insert: a crash between the two would
 *    lose the file. The pass deletes nothing: an upsert of a file deleted
 *    meanwhile creates it again, and the orphan reconcile (imageGC.ts), which
 *    checks every reference first, takes it; a removal here could take a
 *    file another device had just restored at that path. The files this
 *    device found current or rewrote are remembered for the epoch, so a
 *    later pass downloads none of them again.
 *
 * Inbox rows are not rewritten; the apps adopt and delete them through the
 * ring. The server holds the progress: a rewritten row leaves the query, so
 * a pass cut short anywhere resumes where it stopped. A miss (another
 * device edited the row) is skipped; the row is current already or comes
 * back in the next pass. The pass yields to every sync pass, stops when the
 * sign-in ends, the epoch moves or server writes pause, and waits on a
 * data-saver or low-battery hint. A server without migration 0124 (its
 * history function answers a probe as missing) gets the notes only, and the
 * account waits an hour before the next try. Once a recount finds nothing
 * left the pass records that for the account and epoch and asks no more.
 * Spec: docs/internal/plans/phrase-change.md (6.4)
 */
import { NOTE_BIND_REQUIRED_FROM, base64ToBytes, bindStamp, bytesToBase64, checkNoteBind, decryptBlob, decryptJson, encryptBlob, encryptJson, type SupabaseClient } from '@notes/shared';
import { db } from './db';
import { isDemoMode } from './demo';
import { currentKeyEpoch, epochOf, holdsEpoch, holdsEveryEpoch, isRingKey, noteKeyRingRotatedAt, openWithRingAt } from './keyRing';
import { runAtRestSweep } from './localSweep';
import { BlobError, blobBackend } from './blobStore';
import { isBlobDamaged } from './blobDamaged';
import { isPhraseReplacedRefusal, reportPhraseReplaced } from './phraseReplaced';
import { setReencryptProgress } from './reencryptProgress';
import { NOTE_MAX_STORED_BYTES, clientBindColumn, isClientBindMissing, isNoteTooLargeError, isQuotaError } from './sync';
import { isSyncing } from './syncingStore';
import { isServerWriteBlocked } from './syncPause';
import { uploadsHeldForWifi } from './wifiOnly';
import { buildSplitRowPlain, openSettingsObjectAt, parseSettingsObjectRef } from './userSettings';
// Step 3's device cache of history blob UUIDs: every use behind the literal.
import { renameHistoryBlobRef } from './historyBlobRefs';
import { recordVersionListNotes, recordVersionListSettings } from './ownStorageVersionListState';

const PAGE = 50;
// What one store listing returns at most (imageStore.ts LIST_PAGE).
const LIST_PAGE = 1000;
const WRITERS = 4;
/** A file first written up to this long after the change can still be
 *  under an earlier key: an upload whose transaction began before the
 *  change committed carries the earlier time. So the pass opens those too.
 *  A file overwritten at or after the change is current: an overwrite is
 *  allowed to a session bound to the current epoch only. */
const FILE_MARGIN_MS = 10 * 60_000;
/** A pass that left something starts again at most this often. */
const RETRY_MS = 10 * 60_000;
/** The account and epoch a pass finished: `{ account, epoch }`. */
const DONE_KEY = 'reencryptPassDone';
/** The files this device found current or rewrote, for an account and
 *  epoch: `{ account, epoch, names }`. */
const FILES_KEY = 'reencryptFilesDone';
/** The remembered files are saved at most this often while a pass runs,
 *  and once at its end. */
const FILES_SAVE_MS = 30_000;
/** A server without 0124 is asked again after this long. */
const DOORS_RETRY_MS = 60 * 60_000;

export type ReencryptOptions = {
  supabase: SupabaseClient;
  /** The account id. */
  pubkey: string;
  /** The current sync key as the auth state holds it. Sign-out zeroes it in
   *  place, and the pass stops then. */
  syncKey: Uint8Array;
  /** False once the sign-in this pass started under has ended. */
  isCurrent: () => boolean;
};

export type ReencryptOutcome = {
  /** Why the pass ended: `done` when nothing of an earlier epoch is left
   *  that this device can rewrite. */
  state: 'done' | 'left' | 'stopped' | 'skipped';
  notes: number;
  versions: number;
  files: number;
  /** Rows and files left for a later pass: another write came first, a key
   *  of their epoch has not arrived, or a part of the server is missing. */
  left: number;
};

class Stop extends Error {}

type Tally = {
  /** Overwrites sent, and how many Storage refused. */
  tried: number;
  refused: number;
  notes: number;
  versions: number;
  files: number;
  left: number;
  seen: number;
  total: number;
  /** The server refused a note write for quota (an account over its quota,
   *  or frozen after 90 days over): the notes wait, history and files go on. */
  quota: boolean;
  /** Rows no key opens while this device holds every epoch's: nothing can
   *  rewrite them, so the recount does not wait on them. */
  damaged: { notes: number; note_versions: number };
};

/** A server without 0124, for an account and epoch: no new pass until `until`. */
let doorsMissing: { account: string; epoch: number; until: number } | null = null;

/** A copy of the key for one step, or null once sign-out zeroed it. */
function liveKey(key: Uint8Array): Uint8Array | null {
  const copy = new Uint8Array(key);
  if (copy.every((b) => b === 0)) return null;
  return copy;
}

function report(t: Tally): void {
  if (t.total > 0) setReencryptProgress((t.seen / t.total) * 100);
}

/** A server answer that ends the pass. A key-epoch refusal is the account
 *  changing its phrase again, which the app hears like any refused write. */
function stopOn(error: unknown): Stop {
  if (isPhraseReplacedRefusal(error)) reportPhraseReplaced('write');
  return new Stop();
}

/** The function of migration 0124 is not on the server yet. */
function missingFunction(error: { code?: string } | null, status?: number): boolean {
  return status === 404 || error?.code === 'PGRST202';
}

/**
 * Whether the server has migration 0124, asked once per pass: the history
 * function answers a row that does not exist with false, and a server
 * without it answers 404. Nothing is written.
 */
async function has0124(opts: ReencryptOptions, epoch: number): Promise<boolean> {
  const { error, status } = await opts.supabase.rpc('reencrypt_note_version', {
    p_id: '00000000-0000-4000-8000-000000000000',
    p_expected_nonce: 'probe',
    p_expected_epoch: epoch - 1,
    p_ciphertext: 'probe',
    p_nonce: 'probe-new',
    p_key_epoch: epoch,
  });
  if (error && missingFunction(error, status)) return false;
  if (error) throw stopOn(error);
  return true;
}

type Hints = Navigator & { connection?: { saveData?: boolean }; getBattery?: () => Promise<{ level: number; charging: boolean }> };

function savingData(): boolean {
  return typeof navigator !== 'undefined' && (navigator as Hints).connection?.saveData === true;
}

async function lowBattery(): Promise<boolean> {
  const nav = typeof navigator === 'undefined' ? undefined : (navigator as Hints);
  if (typeof nav?.getBattery !== 'function') return false;
  try {
    const battery = await nav.getBattery();
    return !battery.charging && battery.level < 0.2;
  } catch {
    return false;
  }
}

/** Wait while a sync pass runs; stop when the pass may not go on. */
async function waitTurn(opts: ReencryptOptions, epoch: number): Promise<void> {
  for (;;) {
    if (!opts.isCurrent() || currentKeyEpoch() !== epoch || isServerWriteBlocked() || savingData()) throw new Stop();
    if (!isSyncing()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** Run `work` over the items, a few at once, and stop all on the first Stop. */
async function inTurns<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  let stop: unknown = null;
  const worker = async () => {
    while (stop === null && next < items.length) {
      const item = items[next++]!;
      try {
        await work(item);
      } catch (err) {
        stop = err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(WRITERS, items.length) }, worker));
  if (stop !== null) throw stop;
}

/** The plaintext bytes of a server ciphertext (no associated data, as
 *  encryptNote and encryptJson write it), and the epoch whose key opened
 *  them. The same bytes under the current key have the same length. */
function reopenRow(ciphertext: string | Uint8Array, nonce: string, key: Uint8Array, declared: number, writtenAt?: number): { value: Uint8Array; epoch: number } {
  const n = base64ToBytes(nonce);
  const ct = typeof ciphertext === 'string' ? base64ToBytes(ciphertext) : ciphertext;
  const combined = new Uint8Array(n.length + ct.length);
  combined.set(n, 0);
  combined.set(ct, n.length);
  return openWithRingAt('sync', key, (k) => decryptBlob(combined, k), declared, writtenAt);
}

function sealRow(plain: Uint8Array, key: Uint8Array): { ciphertext: string; nonce: string } {
  const combined = encryptBlob(plain, key);
  return { nonce: bytesToBase64(combined.slice(0, 24)), ciphertext: bytesToBase64(combined.slice(24)) };
}

type Table = 'notes' | 'note_versions';
/** `changed_at`: a note's server change time. A replaced key's note changed
 *  after the phrase change is never written again under the current key,
 *  which would make it every device's (beta #205 item 2). */
type ServerRow = {
  id: string;
  /** Null for a note in the person's own storage (0187), whose version is the object its nonce names. */
  ciphertext: string | null;
  nonce: string;
  key_epoch?: number;
  changed_at?: string;
  updated_at?: string;
  in_storage?: boolean;
};

const utf8In = new TextDecoder();
const utf8Out = new TextEncoder();

/**
 * A live note's payload with no row binding gets one as it is written again:
 * the write moves the row's server change time, and past the switch a row
 * changed with no binding is refused (`NOTE_BIND_REQUIRED_FROM`). The stamp is
 * the row's own `updated_at`, which the write keeps (the update is guarded on
 * it). A payload that has one, or a row already past the switch, is left as
 * it is. Spec: docs/internal/plans/payload-row-binding.md (section 3, item 5)
 */
/** A legacy note the binding would take over the ceiling, past the switch. */
class TooLargeToBind extends Error {}

function withNoteBind(plain: Uint8Array, row: ServerRow): Uint8Array {
  if (row.updated_at === undefined) return plain;
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8In.decode(plain));
  } catch {
    return plain;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || 'bind' in parsed) return plain;
  if (checkNoteBind(undefined, { id: row.id, kind: 'note' }, row.changed_at) !== 'legacy') return plain;
  const bind = { id: row.id.toLowerCase(), kind: 'note', at: bindStamp(row.updated_at) };
  const bound = utf8Out.encode(JSON.stringify({ ...(parsed as Record<string, unknown>), bind }));
  // A note the binding would take over the server's 1 MB ceiling stays as it
  // is (a residual: payload-row-binding.md, section 13), and past the switch
  // it is not written at all: written unbound, its new change time would
  // have every device refuse it.
  if (4 * Math.ceil((bound.length + 16) / 3) <= NOTE_MAX_STORED_BYTES) return bound;
  if (NOTE_BIND_REQUIRED_FROM !== null) throw new TooLargeToBind();
  return plain;
}

/**
 * One row, encrypted again, or why not: 'left' (its epoch's key has not
 * arrived, or no key opens it while one may still arrive) or 'damaged' (no
 * key opens it and this device holds every epoch's, so nothing can).
 */
function rewrite(row: ServerRow, key: Uint8Array, table: Table, stored?: Uint8Array): { ciphertext: string; nonce: string } | 'left' | 'damaged' {
  const declared = epochOf(row.key_epoch);
  if (!holdsEpoch(declared)) return 'left';
  try {
    const writtenAt = row.changed_at ? Date.parse(row.changed_at) : undefined;
    const plain = reopenRow(stored ?? row.ciphertext ?? '', row.nonce, key, declared, writtenAt).value;
    return sealRow(table === 'notes' ? withNoteBind(plain, row) : plain, key);
  } catch (err) {
    if (err instanceof TooLargeToBind) return 'left';
    return holdsEveryEpoch() ? 'damaged' : 'left';
  }
}

async function countBelow(opts: ReencryptOptions, table: Table, epoch: number): Promise<number> {
  let q = opts.supabase.from(table).select('id', { count: 'exact', head: true }).eq('user_pubkey', opts.pubkey).lt('key_epoch', epoch);
  if (table === 'notes') q = q.is('deleted_at', null);
  const { count, error } = await q;
  if (error || typeof count !== 'number') throw stopOn(error);
  return count;
}

type PageCursor = string | { changedAt: string; id: string } | null;

async function pageBelow(opts: ReencryptOptions, table: Table, epoch: number, after: PageCursor, more = ''): Promise<ServerRow[]> {
  const columns: string = table === 'notes' ? `id, ciphertext, nonce, key_epoch, changed_at, updated_at${more}` : `id, ciphertext, nonce, key_epoch${more}`;
  let q = opts.supabase.from(table).select(columns).eq('user_pubkey', opts.pubkey).lt('key_epoch', epoch);
  if (table === 'notes') {
    q = q.is('deleted_at', null);
    if (after && typeof after === 'object') {
      q = q.or(`changed_at.gt.${after.changedAt},and(changed_at.eq.${after.changedAt},id.gt.${after.id})`);
    }
    const { data, error } = await q.order('changed_at', { ascending: true }).order('id', { ascending: true }).limit(PAGE);
    if (error) throw stopOn(error);
    return (data ?? []) as unknown as ServerRow[];
  }
  if (typeof after === 'string') q = q.gt('id', after);
  const { data, error } = await q.order('id', { ascending: true }).limit(PAGE);
  if (error) throw stopOn(error);
  return (data ?? []) as unknown as ServerRow[];
}

/** Per-pass own-storage transport circuit breaker shared across notes, history, and settings.
 *  Trips after 3 consecutive thrown storage errors (reset on any non-throwing call) and caps
 *  in-flight attempts so a silent/hanging store stops receiving requests for the rest of the pass. */
type StorageBreaker = {
  readonly down: boolean;
  call<T>(fn: () => Promise<T>): Promise<T>;
};

const STORAGE_FAIL_LIMIT = 3;

function createStorageBreaker(): StorageBreaker {
  let fails = 0;
  let down = false;
  let inFlight = 0;
  const waiters: Array<() => void> = [];
  const wake = () => {
    while (waiters.length > 0 && (down || fails + inFlight < STORAGE_FAIL_LIMIT)) {
      waiters.shift()!();
    }
  };
  return {
    get down() {
      return down;
    },
    async call<T>(fn: () => Promise<T>): Promise<T> {
      while (!down && fails + inFlight >= STORAGE_FAIL_LIMIT) {
        await new Promise<void>((resolve) => waiters.push(resolve));
      }
      if (down) throw new Error('own storage: down this pass');
      inFlight += 1;
      try {
        const value = await fn();
        fails = 0;
        return value;
      } catch (err) {
        fails += 1;
        if (fails >= STORAGE_FAIL_LIMIT) down = true;
        throw err;
      } finally {
        inFlight -= 1;
        wake();
      }
    },
  };
}

/** Count a row that needs no write: damaged, or left for a later pass. */
function notWritten(t: Tally, table: Table, why: 'left' | 'damaged'): void {
  if (why === 'left') t.left++;
  else t.damaged[table]++;
}

async function rewriteNotes(
  opts: ReencryptOptions,
  epoch: number,
  t: Tally,
  at: import('./ownStorageUse').NotesStore | null,
  breaker: StorageBreaker | null,
): Promise<void> {
  if (at?.where === 'unreachable') {
    t.left++;
    return;
  }
  const objects = at?.where === 'storage' ? at.objects : null;
  const step3 = objects ? await import('./ownStorageNotes') : null;
  /** Objects no row names after this pass: the old versions, and new ones a write did not land. */
  const unnamed: string[] = [];
  try {
    await rewritePages(opts, epoch, t, objects, step3, unnamed, breaker);
  } finally {
    if (step3 && unnamed.length > 0) await step3.queueNames(opts.supabase, opts.pubkey, unnamed);
  }
}

async function rewritePages(
  opts: ReencryptOptions,
  epoch: number,
  t: Tally,
  objects: import('./ownStorageObjects').ObjectStore | null,
  step3: typeof import('./ownStorageNotes') | null,
  unnamed: string[],
  breaker: StorageBreaker | null,
): Promise<void> {
  let after: { changedAt: string; id: string } | null = null;
  for (;;) {
    await waitTurn(opts, epoch);
    // Step 3: in the storage the page says which rows are there, behind the literal.
    const rows = await pageBelow(opts, 'notes', epoch, after, step3 ? ', in_storage' : '');
    if (rows.length === 0) return;
    const last = rows[rows.length - 1]!;
    if (!last.changed_at) throw new Stop();
    after = { changedAt: last.changed_at, id: last.id };
    const pageVersionListUpdates: Array<{ id: string; nonce: string; keyEpoch: number; changedAt: string }> = [];
    await inTurns(rows, async (row) => {
      if (t.quota) return;
      const key = liveKey(opts.syncKey);
      if (!key) throw new Stop();
      try {
        // Step 3: a stored version is read from the storage, and its next one
        // put there first under its own name (S12); one the storage does not
        // hold or take waits for a later pass.
        let stored: Uint8Array | undefined;
        if (row.in_storage === true) {
          if (breaker?.down && !row.ciphertext) {
            t.left++;
            return;
          }
          const object = step3?.versionObject(row.id, row.nonce) ?? null;
          // In our copy's week, our ciphertext of the same version stands in.
          const readStored = object && objects && !breaker?.down
            ? await (breaker ? breaker.call(() => objects.get(object)) : objects.get(object)).catch(() => null)
            : null;
          const bytes = readStored ?? (row.ciphertext ? base64ToBytes(row.ciphertext) : null);
          if (!bytes) {
            t.left++;
            return;
          }
          stored = bytes;
        }
        const next = rewrite(row, key, 'notes', stored);
        if (next === 'left' || next === 'damaged') return notWritten(t, 'notes', next);
        if (stored && step3 && objects) {
          const object = step3.versionObject(row.id, next.nonce);
          const put = object && !breaker?.down
            ? await (breaker ? breaker.call(() => objects.put(object, base64ToBytes(next.ciphertext))) : objects.put(object, base64ToBytes(next.ciphertext))).catch(() => null)
            : null;
          if (put !== 'created') {
            t.left++;
            return;
          }
        }
        let write = opts.supabase
          .from('notes')
          .update({ ...(stored ? { nonce: next.nonce, in_storage: true } : next), key_epoch: epoch, ...clientBindColumn() })
          .eq('id', row.id)
          .eq('user_pubkey', opts.pubkey)
          .eq('nonce', row.nonce)
          .eq('key_epoch', epochOf(row.key_epoch));
        // The binding sealed the row's stamp: the write lands only while the
        // row still carries it.
        if (row.updated_at !== undefined) write = write.eq('updated_at', row.updated_at);
        const { data, error } = await write
          .is('deleted_at', null)
          .select(stored ? 'id, changed_at' : 'id');
        if (stored && step3) {
          // Landed, the old version is no row's; refused for sure or matched
          // by no row, the new one is not. A lost answer queues nothing.
          const landed = !error && Array.isArray(data) && data.length > 0;
          const name = landed ? step3.versionName(opts.pubkey, row.id, row.nonce) : !error || step3.refusedForSure(error) ? step3.versionName(opts.pubkey, row.id, next.nonce) : null;
          if (name) unnamed.push(name);
        }
        if (error && isQuotaError(error)) {
          t.quota = true;
          t.left++;
          return;
        }
        // A server without the flag's column, or a row the binding would
        // take over the 1 MB ceiling: left for a later pass, never a stop.
        if (error && (isClientBindMissing(error) || isNoteTooLargeError(error))) {
          t.left++;
          return;
        }
        if (error) throw stopOn(error);
        if (Array.isArray(data) && data.length > 0) {
          t.notes++;
          if (stored) {
            const rowChanged = (data[0] as { changed_at?: unknown }).changed_at;
            if (typeof rowChanged === 'string' && rowChanged.length > 0) {
              pageVersionListUpdates.push({ id: row.id, nonce: next.nonce, keyEpoch: epoch, changedAt: rowChanged });
            }
          }
        } else {
          t.left++;
        }
      } finally {
        key.fill(0);
        t.seen++;
        report(t);
      }
    });
    if (pageVersionListUpdates.length > 0) {
      await recordVersionListNotes(pageVersionListUpdates).catch(() => {});
    }
    if (t.quota) return;
  }
}

/** False when the server has no `reencrypt_note_version` yet. */
async function rewriteVersions(
  opts: ReencryptOptions,
  epoch: number,
  t: Tally,
  at: import('./ownStorageUse').NotesStore | null,
  breaker: StorageBreaker | null,
): Promise<boolean> {
  // Step 3: unreachable storage leaves stored history for a later pass without
  // returning false (which would trigger the 1-hour doorsMissing backoff).
  if (at?.where === 'unreachable') {
    t.left++;
    return true;
  }
  const objects = at?.where === 'storage' ? at.objects : null;
  const step3 = objects ? await import('./ownStorageNotes') : null;
  const unnamed: string[] = [];
  let after: string | null = null;
  try {
    for (;;) {
      await waitTurn(opts, epoch);
      const rows = await pageBelow(opts, 'note_versions', epoch, after, step3 ? ', in_storage' : '');
      if (rows.length === 0) return true;
      after = rows[rows.length - 1]!.id;
      let missing = false;
      await inTurns(rows, async (row) => {
        if (missing) return;
        const key = liveKey(opts.syncKey);
        if (!key) throw new Stop();
        try {
          let stored: Uint8Array | undefined;
          if (row.in_storage === true) {
            if (breaker?.down && !row.ciphertext) {
              t.left++;
              return;
            }
            const object = step3?.historyObject(row.id, row.nonce) ?? null;
            // S8 copy-week fallback: read row.ciphertext when h/ object is missing.
            const readStored = object && objects && !breaker?.down
              ? await (breaker ? breaker.call(() => objects.get(object)) : objects.get(object)).catch(() => null)
              : null;
            const bytes = readStored ?? (row.ciphertext ? base64ToBytes(row.ciphertext) : null);
            if (!bytes) {
              t.left++;
              return;
            }
            stored = bytes;
          }
          const next = rewrite(row, key, 'note_versions', stored);
          if (next === 'left' || next === 'damaged') return notWritten(t, 'note_versions', next);
          if (stored && step3 && objects) {
            const object = step3.historyObject(row.id, next.nonce);
            const put = object && !breaker?.down
              ? await (breaker ? breaker.call(() => objects.put(object, base64ToBytes(next.ciphertext))) : objects.put(object, base64ToBytes(next.ciphertext))).catch(() => null)
              : null;
            if (put !== 'created') {
              t.left++;
              return;
            }
          }
          const { data, error, status } = await opts.supabase.rpc('reencrypt_note_version', {
            p_id: row.id,
            p_expected_nonce: row.nonce,
            p_expected_epoch: epochOf(row.key_epoch),
            p_ciphertext: stored ? null : next.ciphertext,
            p_nonce: next.nonce,
            p_key_epoch: epoch,
          });
          if (stored && step3) {
            const landed = !error && data === true;
            const name = landed
              ? step3.historyName(opts.pubkey, row.id, row.nonce)
              : !error || missingFunction(error, status) || step3.refusedForSure(error)
                ? step3.historyName(opts.pubkey, row.id, next.nonce)
                : null;
            if (name) unnamed.push(name);
            if (landed) await renameHistoryBlobRef(row.id, row.nonce, next.nonce).catch(() => {});
          }
          if (error && missingFunction(error, status)) {
            missing = true;
            return;
          }
          if (error) throw stopOn(error);
          if (data === true) t.versions++;
          else t.left++;
        } finally {
          key.fill(0);
          t.seen++;
          report(t);
        }
      });
      if (missing) return false;
    }
  } finally {
    if (step3 && unnamed.length > 0) {
      await step3.queueNames(opts.supabase, opts.pubkey, unnamed);
    }
  }
}

type Candidate = { name: string };

/** The files that may be under an earlier key and that this device has not
 *  found current or rewritten yet. */
async function fileCandidates(opts: ReencryptOptions, epoch: number, rotatedAt: number | null, done: Set<string>): Promise<Candidate[]> {
  const backend = blobBackend(opts.supabase, opts.pubkey);
  const out: Candidate[] = [];
  for (let after: string | null = null; ; ) {
    await waitTurn(opts, epoch);
    const page = await backend.list(after, LIST_PAGE);
    if (!page) throw new Stop();
    for (const o of page) {
      if (done.has(o.uuid)) continue;
      const created = Date.parse(o.createdAt ?? '');
      const at = Date.parse(o.updatedAt ?? o.createdAt ?? '');
      if (rotatedAt !== null && Number.isFinite(at) && Number.isFinite(created) && at > created && at >= rotatedAt) continue;
      if (rotatedAt === null || !Number.isFinite(at) || at < rotatedAt + FILE_MARGIN_MS) out.push({ name: o.uuid });
    }
    if (page.length < LIST_PAGE) return out;
    after = page[page.length - 1]!.uuid;
  }
}

async function readFilesDone(account: string, epoch: number): Promise<Set<string>> {
  try {
    const raw = (await db.kv.get(FILES_KEY))?.value;
    if (typeof raw !== 'string') return new Set();
    const rec = JSON.parse(raw) as { account?: unknown; epoch?: unknown; names?: unknown };
    if (rec.account !== account || rec.epoch !== epoch || !Array.isArray(rec.names)) return new Set();
    return new Set(rec.names.filter((n): n is string => typeof n === 'string'));
  } catch {
    return new Set();
  }
}

async function saveFilesDone(account: string, epoch: number, names: Set<string>): Promise<void> {
  try {
    await db.kv.put({ key: FILES_KEY, value: JSON.stringify({ account, epoch, names: [...names] }) });
  } catch {
    /* Best effort: a later pass opens those files once more. */
  }
}

async function rewriteFiles(opts: ReencryptOptions, epoch: number, files: Candidate[], done: Set<string>, t: Tally): Promise<void> {
  let savedAt = Date.now();
  const remember = async (name: string) => {
    done.add(name);
    if (Date.now() - savedAt >= FILES_SAVE_MS) {
      savedAt = Date.now();
      await saveFilesDone(opts.pubkey, epoch, done);
    }
  };
  const backend = blobBackend(opts.supabase, opts.pubkey);
  try {
    for (const file of files) {
      await waitTurn(opts, epoch);
      const key = liveKey(opts.syncKey);
      if (!key) throw new Stop();
      try {
        let bytes: Uint8Array | null = null;
        if (backend.getRange) {
          let tail: Awaited<ReturnType<NonNullable<typeof backend.getRange>>>;
          try {
            tail = await backend.getRange(file.name, 'bytes=-80');
          } catch (err) {
            if (!(err instanceof BlobError)) throw err;
            if (err.kind === 'not_found') await remember(file.name);
            else t.left++;
            continue;
          }
          if (tail === null) {
            await remember(file.name);
            continue;
          }
          if (tail !== undefined) {
            const last80 = tail.bytes.length >= 80 ? tail.bytes.subarray(tail.bytes.length - 80) : tail.bytes;
            const looksF2 =
              tail.format === 2 ||
              (last80.length === 80 &&
                last80[0] === 0x50 &&
                last80[1] === 0x4e &&
                last80[2] === 0x43 &&
                last80[3] === 0x32);
            if (looksF2) {
              const [{ tryParseChunkedTrailer }, { reencryptFormat2Object }] = await Promise.all([
                import('@notes/shared/chunked-blob'),
                import('./chunkedUpload'),
              ]);
              const trailer = tryParseChunkedTrailer(last80, tail.total);
              if (trailer) {
                try {
                  const res = await reencryptFormat2Object(file.name, trailer, new Uint8Array(last80), key, backend);
                  if (res === 'rewritten') {
                    t.tried++;
                    t.files++;
                  }
                  await remember(file.name);
                } catch (err) {
                  if (isBlobDamaged(err)) {
                    if (holdsEveryEpoch()) await remember(file.name);
                    else t.left++;
                  } else if (err instanceof BlobError) {
                    if (err.kind === 'phrase_replaced') throw stopOn(err.cause);
                    t.tried++;
                    t.left++;
                    t.refused++;
                  } else {
                    throw err;
                  }
                }
                continue;
              }
            }
            if (tail.whole) bytes = tail.bytes;
          }
        }
        if (!bytes) {
          let data: Blob | null;
          try {
            data = await backend.get(file.name);
          } catch (err) {
            if (!(err instanceof BlobError)) throw err;
            // A file deleted since the listing needs nothing.
            if (err.kind === 'not_found') await remember(file.name);
            else t.left++;
            continue;
          }
          if (!data) {
            // The store has no such object.
            await remember(file.name);
            continue;
          }
          bytes = new Uint8Array(await data.arrayBuffer());
        }
        let opened: { value: Uint8Array; epoch: number };
        try {
          opened = openWithRingAt('sync', key, (k) => decryptBlob(bytes, k));
        } catch {
          if (holdsEveryEpoch()) await remember(file.name);
          else t.left++;
          continue;
        }
        if (opened.epoch === epoch) {
          await remember(file.name);
          continue;
        }
        const next = encryptBlob(opened.value, key);
        opened.value.fill(0);
        t.tried++;
        try {
          await backend.overwrite(file.name, next);
        } catch (upErr) {
          if (!(upErr instanceof BlobError)) throw upErr;
          if (upErr.kind === 'phrase_replaced') throw stopOn(upErr.cause);
          // This file is left for a later pass; the next one may go through.
          t.left++;
          t.refused++;
          continue;
        }
        t.files++;
        await remember(file.name);
      } finally {
        key.fill(0);
        t.seen++;
        report(t);
      }
    }
  } finally {
    await saveFilesDone(opts.pubkey, epoch, done);
  }
}

/**
 * Step 3 (S12, own-storage.md 8.8): after an S5 phrase change preserved an
 * older-epoch `#settingsObject` pointer on `user_settings`, a storage-capable
 * device re-seals `s/<oldHex>` under the current epoch, CAS-updates the row
 * pointer, and queues the superseded `s/<oldHex>` (or `s/<newHex>` on miss /
 * definite refusal; nothing on lost reply).
 */
async function rewriteSettings(
  opts: ReencryptOptions,
  epoch: number,
  t: Tally,
  at: import('./ownStorageUse').NotesStore | null,
  breaker: StorageBreaker | null,
): Promise<void> {
  if (at?.where === 'storage') {
    await waitTurn(opts, epoch);
    const { data: rowData, error: readErr } = await opts.supabase
      .from('user_settings')
      .select('*')
      .eq('user_pubkey', opts.pubkey)
      .maybeSingle();
    if (readErr) throw stopOn(readErr);
    if (!rowData) return;
    const row = rowData as { ciphertext: string; nonce: string; updated_at: string; key_epoch?: number };
    const declared = epochOf(row.key_epoch);
    if (!holdsEpoch(declared)) {
      t.left++;
      return;
    }
    const key = liveKey(opts.syncKey);
    if (!key) throw new Stop();
    try {
      let rowRaw: Record<string, unknown>;
      try {
        const openedRow = openWithRingAt(
          'sync',
          key,
          (k) => decryptJson(base64ToBytes(row.ciphertext), base64ToBytes(row.nonce), k),
          declared,
        );
        if (openedRow.epoch !== declared) {
          t.left++;
          return;
        }
        const v = openedRow.value;
        if (!v || typeof v !== 'object' || Array.isArray(v) || Object.prototype.hasOwnProperty.call(v, 'bind')) {
          t.left++;
          return;
        }
        rowRaw = v as Record<string, unknown>;
      } catch {
        t.left++;
        return;
      }
      const ptr = parseSettingsObjectRef(rowRaw);
      if (!ptr || ptr.epoch >= epoch) return;
      if (!holdsEpoch(ptr.epoch)) {
        t.left++;
        return;
      }
      const step3 = await import('./ownStorageNotes');
      const oldObj = step3.settingsObject(ptr.nonce);
      const bytes = oldObj && !breaker?.down
        ? await (breaker ? breaker.call(() => at.objects.get(oldObj)) : at.objects.get(oldObj)).catch(() => null)
        : null;
      if (!bytes) {
        t.left++;
        return;
      }
      let objPlain: Record<string, unknown>;
      try {
        objPlain = openSettingsObjectAt(bytes, ptr, key).value;
      } catch {
        t.left++;
        return;
      }
      const nextObjEnc = encryptJson(objPlain, key);
      const nextObjNonce = bytesToBase64(nextObjEnc.nonce);
      const nextObj = step3.settingsObject(nextObjNonce);
      const put = nextObj && !breaker?.down
        ? await (breaker ? breaker.call(() => at.objects.put(nextObj, nextObjEnc.ciphertext)) : at.objects.put(nextObj, nextObjEnc.ciphertext)).catch(() => null)
        : null;
      if (put !== 'created') {
        t.left++;
        return;
      }
      const rowRev = typeof rowRaw.settingsRev === 'number' && Number.isFinite(rowRaw.settingsRev) && rowRaw.settingsRev >= 0
        ? Math.floor(rowRaw.settingsRev)
        : 0;
      const nextRowPlain = buildSplitRowPlain(rowRaw, { nonce: nextObjNonce, epoch }, rowRev + 1);
      const nextRowEnc = encryptJson(nextRowPlain, key);
      const nextUpdatedAt = new Date(Math.max(Date.now(), Date.parse(row.updated_at) || 0)).toISOString();
      const { data: updated, error: updErr } = await opts.supabase
        .from('user_settings')
        .update({
          ciphertext: bytesToBase64(nextRowEnc.ciphertext),
          nonce: bytesToBase64(nextRowEnc.nonce),
          updated_at: nextUpdatedAt,
          key_epoch: epoch,
        })
        .eq('user_pubkey', opts.pubkey)
        .eq('nonce', row.nonce)
        .eq('key_epoch', declared)
        .select('user_pubkey');
      const landed = !updErr && Array.isArray(updated) && updated.length > 0;
      const name = landed
        ? step3.settingsName(opts.pubkey, ptr.nonce)
        : !updErr || (!isPhraseReplacedRefusal(updErr) && step3.refusedForSure(updErr))
          ? step3.settingsName(opts.pubkey, nextObjNonce)
          : null;
      if (name) await step3.queueNames(opts.supabase, opts.pubkey, [name], 'settings').catch(() => {});
      if (updErr) throw stopOn(updErr);
      if (landed) {
        await recordVersionListSettings({ nonce: nextObjNonce, epoch }).catch(() => {});
      } else {
        t.left++;
      }
    } finally {
      key.fill(0);
    }
  }
}

async function readDone(account: string, epoch: number): Promise<boolean> {
  try {
    const raw = (await db.kv.get(DONE_KEY))?.value;
    if (typeof raw !== 'string') return false;
    const rec = JSON.parse(raw) as { account?: unknown; epoch?: unknown };
    return rec.account === account && rec.epoch === epoch;
  } catch {
    return false;
  }
}

/**
 * One pass, now. Tests and the scheduler below call it; it does nothing for
 * an account that never changed its phrase, in demo mode, or while another
 * tab of this device runs it.
 */
export async function runReencryptPass(opts: ReencryptOptions): Promise<ReencryptOutcome> {
  const t: Tally = { tried: 0, refused: 0, notes: 0, versions: 0, files: 0, left: 0, seen: 0, total: 0, quota: false, damaged: { notes: 0, note_versions: 0 } };
  const outcome = (state: ReencryptOutcome['state']): ReencryptOutcome => ({ state, notes: t.notes, versions: t.versions, files: t.files, left: t.left });
  const epoch = currentKeyEpoch();
  if (isDemoMode() || epoch < 2) return outcome('skipped');
  if (await readDone(opts.pubkey, epoch)) return outcome('skipped');
  // The key the pass writes under must be the current epoch's. A key of an
  // earlier epoch would open old data as "current" and label it so.
  const probe = liveKey(opts.syncKey);
  if (!probe) return outcome('skipped');
  const stale = isRingKey('sync', probe);
  probe.fill(0);
  if (stale) return outcome('skipped');

  const run = async (): Promise<ReencryptOutcome> => {
    try {
      await runAtRestSweep();
      await waitTurn(opts, epoch);
      if (await lowBattery()) return outcome('stopped');
      // The server's epoch, and the time of its last change, which tells the
      // files written since (under the current key) from older ones.
      const { data, error } = await opts.supabase.rpc('account_key_ring');
      if (error) throw stopOn(error);
      const answer = data as { epoch?: unknown; rotated_at?: unknown } | null;
      if (answer?.epoch !== epoch) return outcome('skipped');
      const parsed = typeof answer.rotated_at === 'string' ? Date.parse(answer.rotated_at) : NaN;
      const rotatedAt = Number.isFinite(parsed) ? parsed : null;
      // The key ring takes it too: no ring key opens a record changed after it.
      noteKeyRingRotatedAt(rotatedAt);

      // Without 0124 only the notes have a door: history and files wait.
      const doors = await has0124(opts, epoch);
      const notes = await countBelow(opts, 'notes', epoch);
      const versions = doors ? await countBelow(opts, 'note_versions', epoch) : 0;
      const heldForWifi = uploadsHeldForWifi();
      const done = await readFilesDone(opts.pubkey, epoch);
      const files = !doors || heldForWifi ? [] : await fileCandidates(opts, epoch, rotatedAt, done);
      t.total = notes + versions + files.length;
      report(t);

      const at = await (await import('./ownStorageUse')).notesStore(opts.pubkey, { supabase: opts.supabase, key: () => opts.syncKey });
      const breaker = createStorageBreaker();
      await rewriteNotes(opts, epoch, t, at, breaker);
      if (!doors) {
        doorsMissing = { account: opts.pubkey, epoch, until: Date.now() + DOORS_RETRY_MS };
        return outcome('left');
      }
      if (!(await rewriteVersions(opts, epoch, t, at, breaker))) {
        doorsMissing = { account: opts.pubkey, epoch, until: Date.now() + DOORS_RETRY_MS };
        return outcome('left');
      }
      await rewriteSettings(opts, epoch, t, at, breaker);
      await rewriteFiles(opts, epoch, files, done, t);
      // Every overwrite refused, several times over: something refuses them
      // all, and downloading every file again in ten minutes would not help.
      // A quota refusal does not clear in ten minutes either.
      if (t.quota || (t.tried >= 3 && t.refused === t.tried)) {
        doorsMissing = { account: opts.pubkey, epoch, until: Date.now() + DOORS_RETRY_MS };
      }
      if (t.left > 0 || heldForWifi) return outcome('left');
      // A recount before "done": a history row a queue sent under an earlier
      // epoch meanwhile, or a file a listing passed over, keeps the pass going.
      if ((await countBelow(opts, 'notes', epoch)) > t.damaged.notes) return outcome('left');
      if ((await countBelow(opts, 'note_versions', epoch)) > t.damaged.note_versions) return outcome('left');
      if ((await fileCandidates(opts, epoch, rotatedAt, done)).length > 0) return outcome('left');
      await db.kv.put({ key: DONE_KEY, value: JSON.stringify({ account: opts.pubkey, epoch }) });
      await db.kv.delete(FILES_KEY);
      return outcome('done');
    } catch (err) {
      if (err instanceof Stop) return outcome('stopped');
      throw err;
    } finally {
      setReencryptProgress(null);
    }
  };

  if (typeof navigator !== 'undefined' && 'locks' in navigator) {
    let result: ReencryptOutcome = outcome('skipped');
    await navigator.locks.request('pn-reencrypt-pass', { ifAvailable: true }, async (lock) => {
      if (lock) result = await run();
    });
    return result;
  }
  return run();
}

let running = false;
let lastStart = 0;

/**
 * Start a pass in the background, at most once in RETRY_MS, never two at
 * once, and for an account whose server lacked 0124 not again for an hour.
 * The sync orchestrator calls it after each clean pull of an account past
 * epoch 1; the first call of a session starts at once.
 */
export function startReencryptPass(opts: ReencryptOptions): void {
  if (running || currentKeyEpoch() < 2) return;
  const now = Date.now();
  if (doorsMissing && doorsMissing.account === opts.pubkey && doorsMissing.epoch === currentKeyEpoch() && now < doorsMissing.until) return;
  if (now - lastStart < RETRY_MS) return;
  lastStart = now;
  running = true;
  void runReencryptPass(opts)
    .catch((err) => console.warn('[reencrypt] pass failed:', err))
    .finally(() => {
      running = false;
    });
}
