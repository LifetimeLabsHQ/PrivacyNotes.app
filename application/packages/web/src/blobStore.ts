/**
 * The one door to the object store that holds encrypted pictures and files.
 *
 * Every module that stores, reads, lists or removes a sealed blob calls a
 * BlobBackend, and only this file reaches the store behind it. An object is
 * named by its uuid alone: the backend adds the account's prefix, so no
 * caller builds a path.
 *
 * Two backends: `workerBackend`, the files Worker, for every call of an
 * official build from Phase A1 on, and `supabaseBackend`, Storage itself, for
 * a build that syncs with another server and as the emergency path
 * (STORAGE_DIRECT). `blobBackend` picks one; it is the only place that does.
 *
 * A refusal is a BlobError. Its `kind` is what a caller decides by; it keeps
 * the store's own message, and the store's error as `cause` for the callers
 * that read its code. `tools/sinks.mjs` (`storage.from`, `filesWorkerFetch`)
 * keeps this the only caller of either store.
 */

import { diagnosticWriter } from './syncDiagnostics';
import type { SupabaseClient } from '@notes/shared';
import { accountAuthorization } from './sessionAccount';
import { isDemoMode } from './demo';
import { isUnsyncedLocalVault, LocalOnlyNetworkBlockedError } from './localOnly';
import { FILES_ORIGIN, usesOfficialServer } from './hosts';
import { isAlreadyExists } from './blobUploadRecovery';
import { isMfaRefusal } from './mfaStep';
import { isPhraseReplacedRefusal } from './phraseReplaced';
import { recordStorageFault } from './syncFaults';
import { sha256Hex } from './sha256Hex';
import { isUuid } from './uuid';
import { ownStorageBackend } from './ownStorageUse';

/** One bucket for every encrypted blob, pictures and files alike. */
const BUCKET = 'encrypted-images';

/** Errors that will never succeed on retry - mark the row refused. */
export function isPermanentUploadError(msg: string): boolean {
  return (
    msg.includes('exceeded the maximum allowed size') ||
    msg.includes('Payload too large') ||
    msg.includes('413')
  );
}

/** A blob refused for storage quota: retryable once the user frees space or
 *  upgrades. Only "Quota exceeded": the 90-day freeze ("Sync frozen", see
 *  isQuotaError in sync.ts) covers the notes table, not blobs. */
export function isBlobQuotaError(msg: string): boolean {
  return msg.includes('Quota exceeded');
}

export type BlobErrorKind = 'exists' | 'not_found' | 'quota' | 'too_large' | 'mfa' | 'phrase_replaced' | 'banned' | 'upload_limit' | 'rate_limited' | 'transient';

export class BlobError extends Error {
  constructor(
    readonly kind: BlobErrorKind,
    message: string,
    readonly status?: number,
    cause?: unknown,
  ) {
    super(message, { cause });
  }
}

// Spec: own_storage/send.rs
export const MAX_WHOLE_BYTES = 110 * 1024 * 1024;
// Spec: packages/supabase/migrations/history/0201_multipart_and_file_caps.sql
export const MAX_SEALED_BYTES = 5_001_000_000;

// A server can ignore Range and omit Content-Length. Count the actual
// body before materializing the response (ownStorageMove.test.ts).
export async function readRangeBody(response: Response, limit = MAX_WHOLE_BYTES, mode: 'whole' | 'prefix' = 'whole'): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array();
  let size = 0;
  const limited = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (mode === 'prefix' && size + chunk.byteLength >= limit) {
        controller.enqueue(chunk.subarray(0, limit - size));
        controller.terminate();
        return;
      }
      size += chunk.byteLength;
      if (size > limit) throw new BlobError('too_large', 'too_large');
      controller.enqueue(chunk);
    },
  }));
  return new Uint8Array(await new Response(limited).arrayBuffer());
}

const PART_RETRIES = 3;
const BACKOFF_MS = [500, 1500, 3500];

async function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Upload aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function isRetryableBlobError(err: unknown): boolean {
  if (!(err instanceof BlobError) || err.message.startsWith('own storage:')) return false;
  if (err.kind === 'rate_limited') return true;
  return err.kind === 'transient' && (!err.status || err.status === 408 || err.status >= 500);
}

export async function retryBlobRequest<T>(
  run: () => Promise<T>,
  opts: { retries?: number; backoffMs?: readonly number[]; signal?: AbortSignal } = {},
): Promise<T> {
  const retries = opts.retries ?? PART_RETRIES;
  const delays = opts.backoffMs ?? BACKOFF_MS;
  let lastErr: unknown;
  for (let attempt = 0; attempt < retries; attempt++) {
    if (opts.signal?.aborted) throw new DOMException('Operation aborted', 'AbortError');
    try {
      return await run();
    } catch (err) {
      lastErr = err;
      if (!isRetryableBlobError(err) || attempt === retries - 1) throw err;
      await waitMs(delays[Math.min(attempt, delays.length - 1)]!, opts.signal);
    }
  }
  throw lastErr;
}

export interface BlobEntry {
  uuid: string;
  /** The sealed size, or 0 when the store did not say. */
  size: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface BlobRangeResult {
  bytes: Uint8Array;
  /** Total sealed size in bytes from Content-Range (or body length on 200 OK). */
  total: number;
  /** Format reported by X-PN-Format when present (defaults to 1). */
  format: 1 | 2;
  /** True when the server answered 200 OK with the entire object instead of a 206 slice. */
  whole?: boolean;
}

export interface MultipartCreateResult {
  uploadId: string;
  partSize: number;
}

export interface MultipartPartResult {
  etag: string;
  /** Worker HMAC receipt (required for files-worker; absent on Own Storage S3). */
  receipt?: string;
}

export interface MultipartCompletePart {
  partNumber: number;
  etag: string;
  sha256: string;
  receipt?: string;
}

export interface MultipartBackend {
  /** The reader rollout permits rotating published markers, never creating new ones. */
  overwriteOnly?: boolean;
  /** WebDAV sends one sealed chunk at a time through the native bridge. */
  partChunks?(): Promise<number | undefined>;
  /** Confirm earlier bytes on a provider without server-side multipart receipts. */
  verifyPart?(uuid: string, uploadId: string, part: number, sha: string, beforeSend?: () => void): Promise<boolean>;
  create(uuid: string, size: number, parts: number, opts?: { overwrite?: boolean; trailer?: Uint8Array; previousTrailer?: Uint8Array; signal?: AbortSignal; beforeSend?: () => void }): Promise<MultipartCreateResult>;
  uploadPart(uuid: string, uploadId: string, partNumber: number, body: Uint8Array, sha256: string, signal?: AbortSignal, beforeSend?: () => void): Promise<MultipartPartResult>;
  complete(uuid: string, uploadId: string, parts: MultipartCompletePart[], signal?: AbortSignal, beforeSend?: () => void): Promise<void>;
  abort(uuid: string, uploadId: string, beforeSend?: () => void): Promise<void>;
}

export interface BlobBackend {
  /** Create-only: BlobError('exists') when the name is taken. */
  put(uuid: string, sealed: Uint8Array, beforeSend?: () => void): Promise<void>;
  /** Over an object of the same name and the same size, never a delete and a put. */
  overwrite(uuid: string, sealed: Uint8Array): Promise<void>;
  /** Null when the store has no such object. */
  get(uuid: string): Promise<Blob | null>;
  /** Optional byte-range read (`bytes=start-end` or suffix `bytes=-80`).
   *  Null when missing (404); undefined when the underlying store has no range support. */
  getRange?(uuid: string, range: string, trailer?: Uint8Array): Promise<BlobRangeResult | null | undefined>;
  /** Optional format 2 streaming upload (Worker, S3 or native WebDAV). */
  multipart?: MultipartBackend;
  /** Account emptying needs only the UUIDs, even when an attachment is incomplete. */
  listForEmpty?(): Promise<BlobEntry[] | null>;
  /** Remove unreferenced WebDAV generations. Null means the pass could not be verified. */
  cleanupParts?(mode: 'expired' | 'empty', beforeSend: () => void, now: number): Promise<number | null>;
  /** Older readers may only understand whole files. */
  moveFormat1Only?: boolean;
  /** Managed copies can use multipart only for the chunked format. */
  moveLimits?: { single: number; multipart: number };
  /** Optional async check for wrappers (ownStorageBackend) whose target is resolved at call time. */
  canMultipart?(): Promise<boolean>;
  /** The store answers for the batch as a whole: every uuid is in one list. */
  remove(uuids: string[], beforeSend?: () => void): Promise<{ removed: string[]; failed: string[] }>;
  /** Null when the store did not answer. */
  exists(uuid: string): Promise<boolean | null>;
  /** One page in name order after `after` (null for the first), full unless
   *  it is the last. Null when the page failed. */
  list(after: string | null, limit: number): Promise<BlobEntry[] | null>;
}

/** An older server can answer a range request with the whole file. Scope
 *  subsequent reads to that response, keeping the original overwrite guard. */
export function wholeFileRanges(backend: BlobBackend, uuid: string, source: Blob | Uint8Array, total: number): BlobBackend {
  return {
    ...backend,
    async getRange(id, range) {
      const match = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (id !== uuid || !match || total !== (source instanceof Blob ? source.size : source.length)) return null;
      const start = Number(match[1]);
      const end = Number(match[2]) + 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start || end > total) return null;
      const bytes = source instanceof Blob ? new Uint8Array(await source.slice(start, end).arrayBuffer()) : source.subarray(start, end);
      return { bytes, total, format: 2 };
    },
  };
}

/** Whether `backend` supports format 2 multipart uploads right now. */
export async function backendSupportsMultipart(backend: BlobBackend): Promise<boolean> {
  if (backend.canMultipart) return backend.canMultipart();
  return Boolean(backend.multipart);
}

type StoreError = { message?: string; status?: unknown; statusCode?: string | number; name?: string; code?: unknown };

/** The answers `get` and `remove` read as "no such object". */
const isNotFound = (msg: string): boolean => msg.includes('not found') || msg.includes('404');

function kindOf(error: StoreError): BlobErrorKind {
  const msg = error.message ?? '';
  if (isAlreadyExists(error)) return 'exists';
  if (isMfaRefusal(error)) return 'mfa';
  if (isPhraseReplacedRefusal(error)) return 'phrase_replaced';
  if (isBlobQuotaError(msg)) return 'quota';
  if (isPermanentUploadError(msg)) return 'too_large';
  // Wider than isNotFound: any spelling. `get` answers null only for the
  // spellings above and throws the others with this kind, so each caller
  // keeps its own reading of them.
  if (/not.?found|404/i.test(msg)) return 'not_found';
  return 'transient';
}

const refusal = (error: StoreError): BlobError =>
  new BlobError(kindOf(error), error.message || '', typeof error.status === 'number' ? error.status : undefined, error);

type Listed = { id?: string | null; name: string; created_at?: string | null; updated_at?: string | null; metadata?: Record<string, unknown> | null };

function supabaseBackend(supabase: SupabaseClient, pubkey: string): BlobBackend {
  const reportFault = diagnosticWriter(recordStorageFault, pubkey);
  const path = (uuid: string) => `${pubkey}/${uuid}`;
  // Storage pages by offset, not by name. A listing is read in order from its
  // first page, so the offset behind the last row of each page is what
  // `after` means here. A name this instance never returned has no page.
  const offsetAfter = new Map<string, number>();

  return {
    async put(uuid, sealed, beforeSend) {
      if (isDemoMode()) return;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      beforeSend?.();
      const name = path(uuid);
      const { error } = await supabase.storage
        .from(BUCKET)
        .upload(name, sealed, { contentType: 'application/octet-stream', upsert: false });
      if (!error) return;
      // A taken name is an earlier attempt that landed, not a fault.
      if (!isAlreadyExists(error)) reportFault('file-up', error, uuid);
      throw refusal(error);
    },

    async overwrite(uuid, sealed) {
      if (isDemoMode()) return;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      // The one upload that may overwrite;
      // reads the source for any other.
      const name = path(uuid);
      const { error } = await supabase.storage
        .from(BUCKET)
        .upload(name, sealed, { upsert: true, contentType: 'application/octet-stream' });
      if (error) throw refusal(error);
    },

    async get(uuid) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      // A phrase change replaces the bytes at the same path. Storage can serve
      // the prior ciphertext from its cache even on a no-store request.
      const download = () => supabase.storage.from(BUCKET).download(path(uuid), { cacheNonce: crypto.randomUUID() });
      const { data, error } = await download();
      if (!error) return data ?? null;

      // "Bucket not found" is what Storage answers for a private bucket when
      // the session is expired or invalid: an auth error, not a missing
      // file. Refresh the session once and ask again.
      if (error.message?.includes('Bucket not found')) {
        const { error: refreshErr } = await supabase.auth.refreshSession();
        if (refreshErr) {
          reportFault('file-down', refreshErr, uuid);
          throw new BlobError('transient', `session refresh failed: ${refreshErr.message}`, undefined, refreshErr);
        }
        const retry = await download();
        if (!retry.error) return retry.data ?? null;
        reportFault('file-down', retry.error, uuid);
        if (isNotFound(retry.error.message ?? '')) return null;
        throw refusal(retry.error);
      }

      reportFault('file-down', error, uuid);
      if (isNotFound(error.message ?? '')) return null;
      throw refusal(error);
    },

    async remove(uuids, beforeSend) {
      if (uuids.length === 0 || isDemoMode()) return { removed: [], failed: [] };
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      beforeSend?.();
      const { error } = await supabase.storage.from(BUCKET).remove(uuids.map(path));
      // Storage reports one error for the batch, not one per name. A "not
      // found" answer means the objects are gone already, which is the wanted
      // end state; any other error fails every uuid, so the caller retries
      // the batch.
      if (!error || isNotFound(error.message ?? '')) return { removed: uuids, failed: [] };
      reportFault('file-delete', error);
      console.warn('[blobStore] remote removal failed:', error.message);
      return { removed: [], failed: uuids };
    },

    async exists(uuid) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      try {
        const { data } = await supabase.storage.from(BUCKET).exists(path(uuid));
        return data === true;
      } catch {
        return null;
      }
    },

    async list(after, limit) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      let offset = after === null ? 0 : offsetAfter.get(after);
      if (offset === undefined) return null;
      const out: BlobEntry[] = [];
      for (;;) {
        const want = limit - out.length;
        const { data, error } = await supabase.storage.from(BUCKET).list(pubkey, { limit: want, offset });
        if (error) {
          console.warn('[blobStore] listing failed:', error.message);
          return null;
        }
        const rows = (data ?? []) as Listed[];
        offset += rows.length;
        for (const o of rows) {
          // A folder has no object id: an object stored one level down,
          // before the bucket's policies refused that. It is no blob.
          if (o.id === null) continue;
          const size = o.metadata?.size;
          out.push({
            uuid: o.name,
            size: typeof size === 'number' && size > 0 ? size : 0,
            createdAt: o.created_at ?? null,
            updatedAt: o.updated_at ?? null,
          });
        }
        // A page is full unless it is the last, which is how a caller knows
        // the last one: rows that a folder took are asked for again.
        if (rows.length < want || out.length === limit) break;
      }
      const last = out[out.length - 1];
      if (last) offsetAfter.set(last.uuid, offset);
      return out;
    },
  };
}

// ---- The files Worker ------------------------------------------------------

/** The Worker's answer codes and the kind each one is (spec 4.2, the answers
 *  table). Any other code, `unavailable` and `unauthorized` among them, is
 *  transient. `account_deleted` is transient too: Storage's own refusal of a
 *  deleted account was, and the sync path handles the deletion itself. */
const WORKER_KINDS: Readonly<Record<string, BlobErrorKind>> = {
  exists: 'exists',
  not_found: 'not_found',
  quota: 'quota',
  too_large: 'too_large',
  mfa_required: 'mfa',
  mfa_wrong_login: 'mfa',
  phrase_replaced: 'phrase_replaced',
  banned: 'banned',
  upload_limit: 'upload_limit',
  rate_limited: 'rate_limited',
};

/** What the adapter reads of a Worker answer: its status, its fixed code
 *  and message, and the key-epoch refusal's PostgREST code. */
type WorkerRefusal = { status: number; error: string; message: string; code?: string };

/** One request to the files Worker, the only one of the app
 *  (tools/sinks.mjs, `filesWorkerFetch`): no cookie, nothing cached. */
function filesWorkerFetch(path: string, init: RequestInit): Promise<Response> {
  if (isUnsyncedLocalVault()) return Promise.reject(new LocalOnlyNetworkBlockedError());
  // A redirect fails: the body and the token go to the files host or nowhere.
  return fetch(`${FILES_ORIGIN}${path}`, { ...init, credentials: 'omit', cache: 'no-store', redirect: 'error' });
}

/** How the Worker backend reaches the network and the clock; a test or the
 *  sync simulator passes its own. */
export interface WorkerIo {
  send(path: string, init: RequestInit): Promise<Response>;
  wait(ms: number): Promise<void>;
  now(): number;
}

const WORKER_IO: WorkerIo = {
  send: (path, init) => filesWorkerFetch(path, init),
  wait: waitMs,
  now: () => Date.now(),
};

/** `rate_limited`: the Worker counts 600 requests a minute per account. A
 *  refused call waits this long, every call of the account waits with it,
 *  and after RATE_TRIES refusals (a whole minute of the Worker's window) the
 *  call ends as `rate_limited`, which the stores take for transient: the next
 *  pass asks again. Never a loop. */
const RATE_WAIT_MS = 30_000;
const RATE_TRIES = 3;

/** Per account: until when its calls wait for the rate limit, and until when
 *  its new uploads are held for the day's upload limit. */
const ratePausedUntil = new Map<string, number>();
const uploadsHeld = new Map<string, number>();
/** Per account: the session refresh in flight, which every refused call waits for. */
const refreshing = new Map<string, Promise<{ error: { message: string } | null }>>();

/** The next 00:00 UTC after `now`, when the day's upload limit starts again. */
const nextUtcDay = (now: number): number => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};

/**
 * Until when this account's new uploads are held (Unix milliseconds), or
 * null. An `upload_limit` refusal holds every new upload until the next UTC
 * day: a put in that time ends as `upload_limit` with no request. A refusal
 * by the account's live charges ends 24 hours after them instead, and the
 * answer does not tell the two apart (spec 4.2), so a put after the hold can
 * meet one more refusal and one more hold. At most a few requests a day.
 */
export function uploadsHeldUntil(pubkey: string, now = Date.now()): number | null {
  const until = uploadsHeld.get(pubkey);
  if (until === undefined || until <= now) return null;
  return until;
}

/** The refusal in a Worker answer that is not a success. A body the Worker
 *  did not write (a proxy's page, a cut answer) reads as `unavailable`. */
async function workerRefusal(res: Response): Promise<WorkerRefusal> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* not the Worker's JSON */
  }
  const row = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  return {
    status: res.status,
    error: typeof row.error === 'string' ? row.error : 'unavailable',
    message: typeof row.message === 'string' ? row.message : `files ${res.status}`,
    ...(typeof row.code === 'string' ? { code: row.code } : {}),
  };
}

/** A refusal as the stores read it. The refusal rides as `cause`, so
 *  isPhraseReplacedRefusal finds the key-epoch answer's code on it. */
const workerError = (refusal: WorkerRefusal): BlobError =>
  new BlobError(Object.hasOwn(WORKER_KINDS, refusal.error) ? WORKER_KINDS[refusal.error]! : 'transient', refusal.message, refusal.status, refusal);

/** A request that never got an answer. */
const NO_ANSWER = (err: unknown): WorkerRefusal => ({ status: 0, error: 'unavailable', message: err instanceof Error ? err.message : 'Failed to fetch' });

/**
 * The files Worker at FILES_ORIGIN (spec 4.2): put, overwrite, get and
 * remove go to its routes with the person's own access token, and exists and
 * list ask the database (`blob_exists`, `blob_list`), which answer for both
 * stores. The Worker decides the store; the app sends the same request
 * whether the file ends up in Storage or in R2.
 */
export function workerBackend(supabase: SupabaseClient, pubkey: string, io: WorkerIo = WORKER_IO): BlobBackend {
  const reportFault = diagnosticWriter(recordStorageFault, pubkey);
  /**
   * One Worker request: the token of the session at each call, one session
   * refresh on a 401 and the request once more, and the account's rate
   * limit waited out. Answers the response of a success, or the refusal.
   */
  async function call(path: string, init: RequestInit, beforeSend?: () => void): Promise<Response | WorkerRefusal> {
    let refreshed = false;
    for (let tries = 1; ; tries++) {
      // Clamped: a device clock set back during a pause must not stretch it.
      const paused = Math.min((ratePausedUntil.get(pubkey) ?? 0) - io.now(), RATE_WAIT_MS);
      if (paused > 0) await io.wait(paused);
      let res: Response;
      let token: string | undefined;
      try {
        const { data } = await supabase.auth.getSession();
        token = data.session?.access_token;
        if (!token) return { status: 0, error: 'unauthorized', message: 'no session' };
        // The Worker names the file from the token alone. A store of another
        // account, kept past a switch, must not write or read in this one.
        if (data.session?.user?.app_metadata?.pubkey !== pubkey) return { status: 0, error: 'unauthorized', message: 'session of another account' };
        if (init.signal?.aborted) throw new DOMException('Request aborted', 'AbortError');
        beforeSend?.();
        res = await io.send(path, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` } });
      } catch (err) {
        if (init.signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) throw err;
        return NO_ANSWER(err);
      }
      if (res.ok) return res;
      const refusal = await workerRefusal(res);
      if (refusal.error === 'unauthorized' && !refreshed) {
        // An expired token, as Storage's "Bucket not found" was: refresh
        // once and ask again. Never a sign-out from here.
        refreshed = true;
        // One refresh for every call of the account that met the same
        // token, and none when the session moved on meanwhile.
        const { data } = await supabase.auth.getSession();
        if (data.session?.access_token === token) {
          let running = refreshing.get(pubkey);
          if (!running) {
            running = supabase.auth.refreshSession().then(({ error }) => ({ error }), (err: unknown) => ({ error: { message: err instanceof Error ? err.message : 'failed' } }));
            refreshing.set(pubkey, running);
            void running.finally(() => refreshing.delete(pubkey));
          }
          const { error } = await running;
          if (error) return { status: 0, error: 'unauthorized', message: `session refresh failed: ${error.message}` };
        }
        continue;
      }
      if (refusal.error === 'rate_limited') {
        ratePausedUntil.set(pubkey, io.now() + RATE_WAIT_MS);
        if (tries < RATE_TRIES) continue;
      }
      return refusal;
    }
  }

  const fault = (refusal: WorkerRefusal) => ({ status: refusal.status || undefined, code: refusal.error });

  async function write(uuid: string, sealed: Uint8Array, overwrite: boolean, beforeSend?: () => void): Promise<WorkerRefusal | null> {
    const res = await call(`/o/${uuid}${overwrite ? '?overwrite=1' : ''}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', 'X-PN-SHA256': await sha256Hex(sealed) },
      body: sealed as Uint8Array<ArrayBuffer>,
    }, beforeSend);
    if (res instanceof Response) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return res;
  }

  return {
    // Spec: packages/files-worker/src/r2.ts (MAX_SINGLE_PUT), migration 0201
    moveLimits: { single: 100_000_040, multipart: MAX_SEALED_BYTES },
    async put(uuid, sealed, beforeSend) {
      if (isDemoMode()) return;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      const held = uploadsHeldUntil(pubkey, io.now());
      if (held !== null) throw new BlobError('upload_limit', 'upload limit');
      const refusal = await write(uuid, sealed, false, beforeSend);
      if (!refusal) return;
      if (refusal.error === 'upload_limit') uploadsHeld.set(pubkey, nextUtcDay(io.now()));
      // A taken name is an earlier attempt that landed, not a fault.
      if (refusal.error !== 'exists') reportFault('file-up', fault(refusal), uuid);
      throw workerError(refusal);
    },

    async overwrite(uuid, sealed) {
      if (isDemoMode()) return;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      const refusal = await write(uuid, sealed, true);
      if (refusal) throw workerError(refusal);
    },

    async get(uuid) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      let res = await call(`/o/${uuid}`, { method: 'GET' });
      if (res instanceof Response) {
        try {
          return await res.blob();
        } catch (err) {
          // The answer broke off part way.
          res = NO_ANSWER(err);
        }
      }
      reportFault('file-down', fault(res), uuid);
      // Only the Worker's own "not found": a ledger row whose object is
      // missing answers 503, never this, so a null is a file that is gone.
      if (res.error === 'not_found') return null;
      throw workerError(res);
    },

    async getRange(uuid, range) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      let res = await call(`/o/${uuid}`, { method: 'GET', headers: { Range: range } });
      if (res instanceof Response) {
        try {
          const bytes = await readRangeBody(res);
          const fmt: 1 | 2 = res.headers.get('X-PN-Format') === '2' ? 2 : 1;
          let total = bytes.byteLength;
          if (res.status === 206) {
            const cr = res.headers.get('Content-Range');
            const m = cr ? /^bytes [0-9]+-[0-9]+\/([0-9]+)$/.exec(cr) : null;
            if (!m) throw new BlobError('transient', 'missing Content-Range on partial response', res.status);
            total = Number(m[1]);
          }
          return { bytes, total, format: fmt, whole: res.status === 200 };
        } catch (err) {
          if (err instanceof BlobError) throw err;
          res = NO_ANSWER(err);
        }
      }
      reportFault('file-down', fault(res), uuid);
      if (res.error === 'not_found') return null;
      throw workerError(res);
    },

    multipart: {
      async create(uuid, size, parts, opts) {
        if (isDemoMode()) return { uploadId: 'demo', partSize: 67_108_992 };
        if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
        const overwrite = Boolean(opts?.overwrite);
        if (!overwrite && uploadsHeldUntil(pubkey, io.now()) !== null) {
          throw new BlobError('upload_limit', 'upload limit');
        }
        const res = await call(`/mp/${uuid}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ size, parts, ...(overwrite ? { overwrite: true } : { recover: true }) }),
          ...(opts?.signal ? { signal: opts.signal } : {}),
        }, opts?.beforeSend);
        if (!(res instanceof Response)) {
          if (!overwrite && res.error === 'upload_limit') uploadsHeld.set(pubkey, nextUtcDay(io.now()));
          if (res.error !== 'exists') reportFault('file-up', fault(res), uuid);
          throw workerError(res);
        }
        const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!body || typeof body.uploadId !== 'string' || typeof body.partSize !== 'number') {
          throw new BlobError('transient', 'invalid multipart create response', res.status);
        }
        return { uploadId: body.uploadId, partSize: body.partSize };
      },

      async uploadPart(uuid, uploadId, partNumber, body, sha256, signal, beforeSend) {
        if (isDemoMode()) return { etag: 'demo', receipt: '' };
        if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
        const res = await call(`/mp/${uuid}/${encodeURIComponent(uploadId)}/${partNumber}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream', 'X-PN-SHA256': sha256 },
          body: body as Uint8Array<ArrayBuffer>,
          ...(signal ? { signal } : {}),
        }, beforeSend);
        if (!(res instanceof Response)) {
          reportFault('file-up', fault(res), uuid);
          throw workerError(res);
        }
        const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!json || typeof json.etag !== 'string' || typeof json.receipt !== 'string') {
          throw new BlobError('transient', 'invalid multipart part response', res.status);
        }
        return { etag: json.etag, receipt: json.receipt };
      },

      async complete(uuid, uploadId, parts, signal, beforeSend) {
        if (isDemoMode()) return;
        if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
        const res = await call(`/mp/${uuid}/${encodeURIComponent(uploadId)}/complete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ parts }),
          ...(signal ? { signal } : {}),
        }, beforeSend);
        if (res instanceof Response) {
          await res.body?.cancel().catch(() => {});
          return;
        }
        if (res.error !== 'exists') reportFault('file-up', fault(res), uuid);
        throw workerError(res);
      },

      async abort(uuid, uploadId, beforeSend) {
        if (isDemoMode()) return;
        if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
        const res = await call(`/mp/${uuid}/${encodeURIComponent(uploadId)}`, { method: 'DELETE' }, beforeSend);
        if (res instanceof Response) {
          await res.body?.cancel().catch(() => {});
          return;
        }
        if (res.error === 'not_found') return;
        throw workerError(res);
      },
    },

    async remove(uuids, beforeSend) {
      if (uuids.length === 0 || isDemoMode()) return { removed: [], failed: [] };
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      const removed: string[] = [];
      const failed: string[] = [];
      // One request a name, and the Worker answers each: 204 also when
      // nothing was there.
      for (const uuid of uuids) {
        const res = await call(`/o/${uuid}`, { method: 'DELETE' }, beforeSend);
        if (res instanceof Response || res.error === 'not_found') {
          removed.push(uuid);
          continue;
        }
        reportFault('file-delete', fault(res));
        failed.push(uuid);
      }
      if (failed.length > 0) console.warn('[blobStore] remote removal failed for', failed.length, 'of', uuids.length);
      return { removed, failed };
    },

    async exists(uuid) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      try {
        const authorization = await accountAuthorization(supabase, pubkey);
        if (!authorization) return null;
        const { data, error } = await supabase.rpc('blob_exists', { p_uuid: uuid }).setHeader('Authorization', authorization);
        if (error || !data || typeof data !== 'object' || !(await accountAuthorization(supabase, pubkey))) return null;
        const row = data as { in_r2?: unknown; in_supabase?: unknown };
        return row.in_r2 === true || row.in_supabase === true;
      } catch {
        return null;
      }
    },

    async list(after, limit) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      const out: BlobEntry[] = [];
      let from = after;
      // blob_list pages by uuid, at most 1000 rows a call. A page ends only
      // on an empty answer or the limit, so a server that caps rows lower
      // never cuts a listing short.
      for (;;) {
        const want = Math.min(limit - out.length, 1000);
        const authorization = await accountAuthorization(supabase, pubkey).catch(() => null);
        if (!authorization) return null;
        const { data, error } = await supabase.rpc('blob_list', { p_after: from, p_limit: want }).setHeader('Authorization', authorization);
        if (error || !Array.isArray(data)) {
          if (error) console.warn('[blobStore] listing failed:', error.message);
          return null;
        }
        if (!(await accountAuthorization(supabase, pubkey).catch(() => null))) return null;
        const rows = data as Array<{ uuid: string; size: number | null; created_at: string | null; updated_at: string | null }>;
        if (rows.length === 0) return out;
        for (const r of rows) {
          // blob_list splits a Storage name at its first slash, so an object
          // stored one level deeper (none exist) reads as its folder's name.
          if (!isUuid(r.uuid)) continue;
          out.push({ uuid: r.uuid, size: typeof r.size === 'number' && r.size > 0 ? r.size : 0, createdAt: r.created_at ?? null, updatedAt: r.updated_at ?? null });
        }
        from = rows[rows.length - 1]!.uuid;
        if (out.length >= limit) return out;
      }
    },
  };
}

/**
 * The emergency path of Phase A1 (plan section 8): true sends every file call
 * of this build straight to Supabase Storage again, as every build before A1
 * did. It is turned in a release, never at runtime: set it, build, publish.
 * It works while the database still takes uploads into Storage
 * (`blob_rollout.supabase_insert`) and Storage holds the files, so until
 * Phase C. Removed with `supabaseBackend` in Phase E.
 */
const STORAGE_DIRECT = false;

/** Our own store for this account. A build for another sync server keeps
 *  that server's Storage: the Worker serves the official project only, and a
 *  token of another server never goes to our host. The own storage setting
 *  reads it directly, to see what is left on our storage. */
export function ourBlobBackend(supabase: SupabaseClient, pubkey: string): BlobBackend {
  if (STORAGE_DIRECT || !usesOfficialServer()) return supabaseBackend(supabase, pubkey);
  return workerBackend(supabase, pubkey);
}

/** The store this account's blobs live in: ours, or with own storage (a
 *  developer build only, decision 8) the account's bucket once its key record
 *  is active, and no store while the record cannot be read. */
export function blobBackend(supabase: SupabaseClient, pubkey: string): BlobBackend {
  const ours = ourBlobBackend(supabase, pubkey);
  return ownStorageBackend(pubkey, ours);
}
