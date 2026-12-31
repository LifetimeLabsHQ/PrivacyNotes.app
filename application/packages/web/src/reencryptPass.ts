/**
 * Old keys still open data until the background pass rewrites it.
 * Conditional writes protect concurrent edits. Replacing files in place
 * prevents data loss if the app crashes during upload.
 */
import { base64ToBytes, bytesToBase64, decryptBlob, decryptJson, encryptBlob, encryptJson, type SupabaseClient } from '@notes/shared';
import { db } from './db';
import { isDemoMode } from './demo';
import { currentKeyEpoch, epochOf, holdsEpoch, holdsEveryEpoch, isRingKey, noteKeyRingRotatedAt, openWithRingAt } from './keyRing';
import { runAtRestSweep } from './localSweep';
import { onSessionWipe } from './localKey';
import { BlobError, blobBackend, wholeFileRanges } from './blobStore';
import { usesOwnStorageNow } from './ownStorageUse';
import { isBlobDamaged } from './blobDamaged';
import { isPhraseReplacedRefusal, reportPhraseReplaced } from './phraseReplaced';
import { setReencryptProgress } from './reencryptProgress';
import { clientBindColumn, isClientBindMissing, isNoteTooLargeError, isQuotaError } from './sync';
import { rewrite, type ServerRow, type Table } from './reencryptRow';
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
/** Allow for in-flight uploads when listing managed storage. The ring's
 *  write-time cutoff still applies to every open. A managed overwrite
 *  requires a session bound to the current epoch. */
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

function checkPass(opts: ReencryptOptions, epoch: number) {
  if (!opts.isCurrent() || currentKeyEpoch() !== epoch || isServerWriteBlocked() || savingData()) throw new Stop();
}

/** Wait while a sync pass runs; stop when the pass may not go on. */
async function waitTurn(opts: ReencryptOptions, epoch: number): Promise<void> {
  for (;;) {
    checkPass(opts, epoch);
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

async function countBelow(opts: ReencryptOptions, table: Table, epoch: number): Promise<number> {
  let q = opts.supabase.from(table).select('id', { count: 'exact', head: true }).eq('user_pubkey', opts.pubkey).lt('key_epoch', epoch);
  if (table === 'notes') q = q.is('deleted_at', null);
  const { count, error } = await q;
  if (error || typeof count !== 'number') throw stopOn(error);
  return count;
}

type PageCursor = string | { changedAt: string; id: string } | null;

async function pageBelow(opts: ReencryptOptions, table: Table, epoch: number, after: PageCursor): Promise<ServerRow[]> {
  const columns: string = table === 'notes' ? 'id, ciphertext, nonce, key_epoch, changed_at, updated_at, in_storage' : 'id, ciphertext, nonce, key_epoch, in_storage';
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

// The server can point at the new version only after a create-only put (S12).
async function rewriteStored(
  row: ServerRow,
  key: Uint8Array,
  table: Table,
  objects: import('./ownStorageObjects').ObjectStore | null,
  step3: typeof import('./ownStorageNotes') | null,
  breaker: StorageBreaker,
): Promise<ReturnType<typeof rewrite>> {
  if (breaker.down && !row.ciphertext) return 'left';
  const objectOf = table === 'notes' ? step3?.versionObject : step3?.historyObject;
  const object = objectOf?.(row.id, row.nonce);
  const readStored = object && objects && !breaker.down
    ? await breaker.call(() => objects.get(object)).catch(() => null)
    : null;
  // During the copy week the row still holds the same version (S8).
  const bytes = readStored ?? (row.ciphertext ? base64ToBytes(row.ciphertext) : null);
  if (!bytes) return 'left';
  const next = rewrite(row, key, table, bytes);
  if (next === 'left' || next === 'damaged') return next;
  if (objectOf && objects) {
    const target = objectOf(row.id, next.nonce);
    const put = target && !breaker.down
      ? await breaker.call(() => objects.put(target, base64ToBytes(next.ciphertext))).catch(() => null)
      : null;
    if (put !== 'created') return 'left';
  }
  return next;
}

async function rewriteNotes(
  opts: ReencryptOptions,
  epoch: number,
  t: Tally,
  at: import('./ownStorageUse').NotesStore | null,
  breaker: StorageBreaker,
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
  breaker: StorageBreaker,
): Promise<void> {
  let after: { changedAt: string; id: string } | null = null;
  for (;;) {
    await waitTurn(opts, epoch);
    const rows = await pageBelow(opts, 'notes', epoch, after);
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
        const stored = step3 !== null && row.in_storage === true;
        const next = stored
          ? await rewriteStored(row, key, 'notes', objects, step3, breaker)
          : rewrite(row, key, 'notes');
        if (next === 'left' || next === 'damaged') return notWritten(t, 'notes', next);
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
  breaker: StorageBreaker,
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
      const rows = await pageBelow(opts, 'note_versions', epoch, after);
      if (rows.length === 0) return true;
      after = rows[rows.length - 1]!.id;
      let missing = false;
      await inTurns(rows, async (row) => {
        if (missing) return;
        const key = liveKey(opts.syncKey);
        if (!key) throw new Stop();
        try {
          const stored = step3 !== null && row.in_storage === true;
          const next = stored
            ? await rewriteStored(row, key, 'note_versions', objects, step3, breaker)
            : rewrite(row, key, 'note_versions');
          if (next === 'left' || next === 'damaged') return notWritten(t, 'note_versions', next);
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

type Candidate = { name: string; writtenAt: number; probe?: string };

// A failed clock check stays outstanding, never in the durable completion set.
let closedProbes = new Set<string>();
onSessionWipe(() => { closedProbes = new Set(); });

/** The files that may be under an earlier key and that this device has not
 *  found current or rewritten yet. */
async function fileCandidates(opts: ReencryptOptions, epoch: number, rotatedAt: number | null, done: Set<string>): Promise<Candidate[]> {
  const backend = blobBackend(opts.supabase, opts.pubkey);
  const out: Candidate[] = [];
  for (let after: string | null = null; ; ) {
    await waitTurn(opts, epoch);
    const page = await backend.list(after, LIST_PAGE);
    if (!page) throw new Stop();
    const own = usesOwnStorageNow(opts.pubkey);
    for (const o of page) {
      if (done.has(o.uuid)) continue;
      const created = Date.parse(o.createdAt ?? '');
      const updated = Date.parse(o.updatedAt ?? '');
      const writtenAt = Number.isFinite(updated) ? updated : created;
      // A provider's clock cannot prove a file is current. If it closes the
      // ring, a failed open must stay retryable (dmsSyncReencryptSecurity.test.ts).
      if (!own && rotatedAt !== null && writtenAt >= rotatedAt &&
          (writtenAt > created || writtenAt >= rotatedAt + FILE_MARGIN_MS)) continue;
      const probe = own && rotatedAt !== null && writtenAt > rotatedAt
        ? `${opts.pubkey}:${epoch}:${o.uuid}:${o.size}:${writtenAt}` : undefined;
      out.push({ name: o.uuid, writtenAt, probe });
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
  const probes = closedProbes;
  let savedAt = Date.now();
  const remember = async (name: string) => {
    done.add(name);
    if (Date.now() - savedAt >= FILES_SAVE_MS) {
      savedAt = Date.now();
      await saveFilesDone(opts.pubkey, epoch, done);
    }
  };
  const unreadable = async (file: Candidate) => {
    if (file.probe) probes.add(file.probe);
    if (file.probe || !holdsEveryEpoch()) t.left++;
    else await remember(file.name);
  };
  const backend = blobBackend(opts.supabase, opts.pubkey);
  try {
    for (const file of files) {
      await waitTurn(opts, epoch);
      const key = liveKey(opts.syncKey);
      if (!key) throw new Stop();
      try {
        if (file.probe && probes.has(file.probe)) {
          t.left++;
          continue;
        }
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
                  const source = tail.whole ? wholeFileRanges(backend, file.name, tail.bytes, tail.total) : backend;
                  const res = await reencryptFormat2Object(file.name, trailer, new Uint8Array(last80), key, source, {
                    beforeSend: () => checkPass(opts, epoch),
                    writtenAt: file.writtenAt,
                  });
                  if (res === 'rewritten') {
                    t.tried++;
                    t.files++;
                  }
                  await remember(file.name);
                } catch (err) {
                  if (isBlobDamaged(err)) {
                    await unreadable(file);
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
          opened = openWithRingAt('sync', key, (k) => decryptBlob(bytes, k), undefined, file.writtenAt);
        } catch {
          await unreadable(file);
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
  breaker: StorageBreaker,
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
      const bytes = oldObj && !breaker.down
        ? await breaker.call(() => at.objects.get(oldObj)).catch(() => null)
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
      const put = nextObj && !breaker.down
        ? await breaker.call(() => at.objects.put(nextObj, nextObjEnc.ciphertext)).catch(() => null)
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
      const collabState = await (await import('./collab/collabVaultState')).rewriteCollabVaultState({
        supabase: opts.supabase, pubkey: opts.pubkey, syncKey: opts.syncKey, epoch, isCurrent: opts.isCurrent,
      });
      if (collabState === 'phrase_replaced') throw new Stop();
      if (collabState === 'left') t.left++;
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
