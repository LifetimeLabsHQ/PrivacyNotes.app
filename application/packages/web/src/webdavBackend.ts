/**
 * A person's own WebDAV folder as a BlobBackend.
 * The module never holds the password: each operation
 * goes to the native command (`nativeS3Transport`), which builds the URL and writes
 * `Authorization`. A BlobError's message is the HTTP status, never an address or a user.
 */
import { CHUNKED_PART_BYTES, CHUNKED_TRAILER_BYTES } from '@notes/shared/chunked-blob';
import { diagnosticWriter } from './syncDiagnostics';
import { BlobError, MAX_WHOLE_BYTES, type BlobBackend, type BlobEntry } from './blobStore';
import { isDemoMode } from './demo';
import { isUnsyncedLocalVault, LocalOnlyNetworkBlockedError } from './localOnly';
import type { StorageAnswer, StorageOp } from './ownStorageNative';
import { accountRootExists, noAnswer, STRONG_ETAG } from './ownStorageAnswers';
import { recordStorageFault } from './syncFaults';
import type { S3Transport } from './s3Transport';
import { davManifest, davRange, type DavManifest } from './webdavParts';
import { davRefusal as refusalOf, webdavMultipart } from './webdavMultipart';
import { filesOf, noteFolderCount, parseMultistatus } from './webdavListing';

/** How long after a write Apache's tag is weak: a second, and a little more. */
export const WEAK_TAG_WAIT_MS = 1100;

// Earlier Move Back clients may copy only the 80-byte marker to managed
// storage. Ship readers first and hold all writers until those clients retire.
const WEBDAV_PART_WRITES_LAUNCHED = false;

const ok = (status: number) => status === 200 || status === 201 || status === 204;

export interface WebdavOptions {
  /** Waits before the second read of a weak tag (tests pass their own). */
  wait?: (ms: number) => Promise<void>;
}

export function webdavBackend(account: string, transport: S3Transport, options: WebdavOptions = {}): BlobBackend {
  const reportFault = diagnosticWriter(recordStorageFault, account);
  function bucketFault(e: BlobError, uuid: string): void {
    reportFault('bucket', { status: e.status, code: e.status === undefined ? e.message : undefined }, uuid);
  }
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  /** The last whole listing of the folder, for the pages after the first. */
  let held: BlobEntry[] | null = null;

  async function send(op: StorageOp, body?: Uint8Array, beforeSend?: () => void): Promise<StorageAnswer> {
    const check = () => {
      if (isDemoMode() || isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      beforeSend?.();
    };
    check();
    try {
      return await transport.send(op, body, check);
    } catch (err) {
      beforeSend?.();
      throw noAnswer(err);
    }
  }

  async function ensureAccount(check?: () => void) {
    const made = await send({ kind: 'mkcol' }, undefined, check);
    if (made.status !== 201 && made.status !== 405 && !(made.status === 403 && (await accountRootExists({ send: op => send(op, undefined, check) })))) throw refusalOf(made);
  }

  const allowNew = WEBDAV_PART_WRITES_LAUNCHED || import.meta.env.DEV;
  const parts = webdavMultipart(account, send, ensureAccount, () => wait(WEAK_TAG_WAIT_MS), allowNew);

  async function root(uuid: string) {
    const a = await send({ kind: 'get', uuid });
    if (a.status === 404 && await accountRootExists({ send })) return null;
    if (a.status !== 200) throw refusalOf(a);
    return a.body;
  }

  function rangeOf(m: DavManifest, range: string) {
    return davRange(m, range, async object => {
      const a = await send({ kind: 'get', object });
      if (a.status === 404 && await accountRootExists({ send })) return null;
      if (a.status !== 200) throw refusalOf(a);
      return a.body;
    });
  }

  async function readFolder(namesOnly = false): Promise<BlobEntry[] | null> {
    try {
      const a = await send({ kind: 'propfind', depth: 1 });
      if (a.status !== 207) return null;
      const entries = parseMultistatus(new TextDecoder().decode(a.body));
      const files = entries ? filesOf(entries, account) : null;
      // The count the tab warns by as the folder nears what one listing holds (fig 11b).
      if (files) {
        noteFolderCount(account, entries!.length - 1);
        if (namesOnly) return files;
        for (const file of files) {
          if (file.size !== CHUNKED_TRAILER_BYTES) continue;
          const bytes = await root(file.uuid);
          if (!bytes || bytes.length !== file.size) return null;
          const m = davManifest(file.uuid, bytes);
          if (m) {
            if (!(await parts.intact(m))) return null;
            file.size = m.size;
          }
        }
      }
      return files;
    } catch {
      return null;
    }
  }

  /** The object as it stands, for an overwrite: its ETag, after a refusal or a size that changed has thrown. */
  async function standing(uuid: string, size: number): Promise<string | undefined> {
    const head = await send({ kind: 'head', uuid });
    if (head.status === 404) {
      if (await accountRootExists({ send })) throw new BlobError('not_found', 'HTTP 404', 404, { status: 404 });
      throw refusalOf(head);
    }
    if (!ok(head.status)) throw refusalOf(head);
    const length = Number(head.headers['content-length']);
    if (!(Number.isSafeInteger(length) && length === size)) throw new BlobError('transient', 'size changed', head.status);
    return head.headers.etag;
  }

  return {
    moveFormat1Only: !allowNew,
    multipart: parts.multipart,
    canMultipart: async () => allowNew,
    cleanupParts: parts.cleanupParts,
    listForEmpty: () => readFolder(true),
    async put(uuid, sealed, beforeSend) {
      if (isDemoMode()) return;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      try {
        let a = await send({ kind: 'put', uuid, cond: 'create' }, sealed, beforeSend);
        if (a.status === 409 || a.status === 404) {
          // The account's folder is missing (409; Nextcloud answers 404): made on
          // first upload, then the create once more. When an unmounted share's
          // parent path is missing, MKCOL fails closed with 409 (RFC 4918); if
          // the configured folder is itself an empty mount point, MKCOL creates
          // the account folder there and the 404 anchor only protects until that
          // first write.
          await ensureAccount(beforeSend);
          a = await send({ kind: 'put', uuid, cond: 'create' }, sealed, beforeSend);
        }
        if (!ok(a.status)) throw refusalOf(a, true);
      } catch (e) {
        if (e instanceof BlobError && e.kind !== 'exists') bucketFault(e, uuid);
        throw e;
      }
    },

    async overwrite(uuid, sealed) {
      if (isDemoMode()) return;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      let etag = await standing(uuid, sealed.length);
      if (typeof etag === 'string' && etag.startsWith('W/')) {
        // Apache, within a second of a write: read again a second later.
        await wait(WEAK_TAG_WAIT_MS);
        etag = await standing(uuid, sealed.length);
      }
      // A tag that is not a strong one could not guard the write; with none at all, a plain PUT.
      if (typeof etag === 'string' && !STRONG_ETAG.test(etag)) throw new BlobError('transient', 'weak ETag');
      if (sealed.length === CHUNKED_TRAILER_BYTES) {
        // The object can change from a legacy file to a marker during the wait.
        const prior = await root(uuid);
        if (prior?.length !== sealed.length || davManifest(uuid, prior)) throw new BlobError('transient', 'size changed');
      }
      const a = await send({ kind: 'put', uuid, cond: typeof etag === 'string' ? { match: etag } : 'none' }, sealed);
      if (!ok(a.status)) {
        // A 412 is an object that changed since the read: try again later. A 404, one that went meanwhile.
        if (a.status === 412) throw new BlobError('transient', 'HTTP 412', 412);
        if (a.status === 404) {
          if (await accountRootExists({ send })) throw new BlobError('not_found', 'HTTP 404', 404, { status: 404 });
          throw refusalOf(a);
        }
        throw refusalOf(a);
      }
    },

    async getRange(uuid, range, trailer) {
      if (isDemoMode()) return null;
      // A stream pins the published generation from its own probe. Readers
      // need no shared cache and cannot mix two versions across requests.
      const bytes = trailer ?? await root(uuid);
      if (!bytes) return null;
      const m = davManifest(uuid, bytes);
      if (m) return rangeOf(m, range);
      return { bytes, total: bytes.length, format: 1, whole: true };
    },

    async get(uuid) {
      if (isDemoMode()) return null;
      try {
        const bytes = await root(uuid);
        if (!bytes) return null;
        const m = davManifest(uuid, bytes);
        const chunks: BlobPart[] = [];
        if (m) {
          // Only legacy whole-body callers (such as small moves) come here.
          if (m.size > MAX_WHOLE_BYTES) throw new BlobError('too_large', 'too_large');
          for (let start = 0; start < m.size; start += CHUNKED_PART_BYTES) {
            const end = Math.min(start + CHUNKED_PART_BYTES, m.size);
            const part = await rangeOf(m, `bytes=${start}-${end - 1}`);
            chunks.push(part.bytes as Uint8Array<ArrayBuffer>);
          }
        } else {
          chunks.push(bytes as Uint8Array<ArrayBuffer>);
        }
        return new Blob(chunks, { type: 'application/octet-stream' });
      } catch (e) {
        if (e instanceof BlobError) bucketFault(e, uuid);
        throw e;
      }
    },

    async remove(uuids, beforeSend) {
      if (uuids.length === 0 || isDemoMode()) return { removed: [], failed: [] };
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      const removed: string[] = [];
      const failed: string[] = [];
      for (const uuid of uuids) {
        try {
          await parts.remove(uuid, beforeSend);
          removed.push(uuid);
        } catch (err) {
          failed.push(uuid);
          bucketFault(err instanceof BlobError ? err : noAnswer(err), uuid);
        }
      }
      if (failed.length > 0) console.warn('[webdavBackend] removal failed for', failed.length, 'of', uuids.length);
      return { removed, failed };
    },

    async exists(uuid) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      try {
        const a = await transport.send({ kind: 'head', uuid });
        if (a.status === 200) {
          const length = Number(a.headers['content-length']);
          if (!Number.isSafeInteger(length) || length <= 0) return null;
          if (length !== CHUNKED_TRAILER_BYTES) return true;
          const bytes = await root(uuid);
          if (!bytes) return null;
          const m = davManifest(uuid, bytes);
          return !m || await parts.intact(m) ? true : null;
        }
        if (a.status === 404) return (await accountRootExists({ send })) ? false : null;
        return null;
      } catch {
        return null;
      }
    },

    async list(after, limit) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      // A first page reads the folder again; a later one serves from the read held.
      let files = held;
      if (after === null || files === null) {
        files = await readFolder();
        // A failed read leaves none held, so the pages after it read again rather than go on from an older one.
        held = files;
        if (!files) return null;
      }
      const from = after === null ? 0 : files.findIndex((f) => f.uuid > after);
      return from < 0 ? [] : files.slice(from, from + limit);
    },
  };
}
