/**
 * A person's own WebDAV folder as a BlobBackend (docs/contrib/own-storage.md,
 * PR 5). Every object of the account sits in one folder of its own under the
 * address, `<folder>/<pubkey>/<uuid>`, the names our own store uses, so a
 * move copies every name unchanged.
 *
 * The module never holds the password. It hands each operation to the native
 * command of PR 4 (`nativeS3Transport`, which routes by the kind of the
 * storage the person confirmed), which builds the URL, writes the
 * `Authorization` header from the pinned user and the password only the
 * device holds, and sends it. WebDAV has no web dev build path: it runs only
 * through the command.
 *
 * The contract, method by method (PR 5):
 * - put: create-only (`If-None-Match: *`); a 412 is `exists`. A 409, or a 404
 *   on Nextcloud, is the account's folder missing: MKCOL (201 made it, 405 it
 *   was there), then the create once more (rule 7 of PR 4);
 * - overwrite: over the object of the same name and the same size, guarded on
 *   its ETag (`If-Match`). Apache answers a read within a second of a write
 *   with a weak tag, which `If-Match` refuses: on a weak tag the object is read
 *   again a second later, and a tag still weak is a try for later;
 * - get: a 404 is null;
 * - remove: one DELETE a name, a name already gone counts as removed;
 * - exists: a HEAD; null when the storage did not answer;
 * - list: one PROPFIND (`Depth: 1`) of the account's folder, on every server
 *   (no SEARCH). Only files directly in the folder whose name is a lowercase
 *   uuid count, never the folder itself or a folder in it, which the orphan
 *   sweep could delete; they are sorted, then paged. `list(null)` reads the
 *   folder again; a later page comes from the read this backend holds, or a
 *   new one when it holds none. An answer that is not a whole multistatus (cut
 *   on the way, too large for the command, an element left open), a 404 or
 *   any status but 207 is a failed listing (null), never a short one.
 *
 * A refusal is a BlobError: `exists` (412 on a create), `too_large` (413) and
 * `transient` for everything else, a full folder included, with the HTTP
 * status as its message, never an address or a user. A refused or unanswered
 * put, get or delete is a fault of the `bucket` step (PR 2b), as the S3
 * module records it. Every method returns before any call in demo mode, and
 * throws LocalOnlyNetworkBlockedError right after that check for a local vault
 * (one never registered, or never synced with Sync paused), as our file store
 * does.
 */
import { BlobError, type BlobBackend, type BlobEntry } from './blobStore';
import { isDemoMode } from './demo';
import { isUnsyncedLocalVault, LocalOnlyNetworkBlockedError } from './localOnly';
import type { StorageAnswer, StorageOp } from './ownStorageNative';
import { noAnswer, STRONG_ETAG } from './ownStorageAnswers';
import { recordStorageFault } from './syncFaults';
import type { S3Transport } from './s3Transport';
import { filesOf, noteFolderCount, parseMultistatus } from './webdavListing';

/** How long after a write Apache's tag is weak: a second, and a little more. */
export const WEAK_TAG_WAIT_MS = 1100;

const ok = (status: number) => status >= 200 && status < 300;

/** The refusal of an answer that was not a success; `create` for a create-only put, whose 412 is `exists`. */
function refusalOf(a: StorageAnswer, create = false): BlobError {
  const kind = create && a.status === 412 ? 'exists' : a.status === 413 ? 'too_large' : 'transient';
  return new BlobError(kind, `HTTP ${a.status}`, a.status, { status: a.status });
}

/** A refusal or no answer as a `bucket` fault: the status of an answer, the transport's code of none. */
function bucketFault(e: BlobError, uuid: string): void {
  recordStorageFault('bucket', { status: e.status, code: e.status === undefined ? e.message : undefined }, uuid);
}

export interface WebdavOptions {
  /** Waits before the second read of a weak tag (tests pass their own). */
  wait?: (ms: number) => Promise<void>;
}

export function webdavBackend(account: string, transport: S3Transport, options: WebdavOptions = {}): BlobBackend {
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  /** The last whole listing of the folder, for the pages after the first. */
  let held: BlobEntry[] | null = null;

  async function send(op: StorageOp, body?: Uint8Array): Promise<StorageAnswer> {
    try {
      return await transport.send(op, body);
    } catch (err) {
      throw noAnswer(err);
    }
  }

  async function readFolder(): Promise<BlobEntry[] | null> {
    try {
      const a = await transport.send({ kind: 'propfind', depth: 1 });
      if (a.status !== 207) return null;
      const entries = parseMultistatus(new TextDecoder().decode(a.body));
      const files = entries ? filesOf(entries, account) : null;
      // The count the tab warns by as the folder nears what one listing holds (fig 11b).
      if (files) noteFolderCount(account, files.length);
      return files;
    } catch {
      return null;
    }
  }

  /** The object as it stands, for an overwrite: its ETag, after a refusal or a size that changed has thrown. */
  async function standing(uuid: string, size: number): Promise<string | undefined> {
    const head = await send({ kind: 'head', uuid });
    if (head.status === 404) throw new BlobError('not_found', 'HTTP 404', 404, { status: 404 });
    if (!ok(head.status)) throw refusalOf(head);
    const length = Number(head.headers['content-length']);
    if (!(Number.isSafeInteger(length) && length === size)) throw new BlobError('transient', 'size changed', head.status);
    return head.headers.etag;
  }

  return {
    async put(uuid, sealed) {
      if (isDemoMode()) return;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      try {
        let a = await send({ kind: 'put', uuid, cond: 'create' }, sealed);
        if (a.status === 409 || a.status === 404) {
          // The account's folder is missing (409; Nextcloud answers 404): made, then the create once more.
          const made = await send({ kind: 'mkcol' });
          if (made.status !== 201 && made.status !== 405) throw refusalOf(made);
          a = await send({ kind: 'put', uuid, cond: 'create' }, sealed);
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
      const a = await send({ kind: 'put', uuid, cond: typeof etag === 'string' ? { match: etag } : 'none' }, sealed);
      if (!ok(a.status)) {
        // A 412 is an object that changed since the read: try again later. A 404, one that went meanwhile.
        if (a.status === 412) throw new BlobError('transient', 'HTTP 412', 412);
        if (a.status === 404) throw new BlobError('not_found', 'HTTP 404', 404, { status: 404 });
        throw refusalOf(a);
      }
    },

    async get(uuid) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      let a: StorageAnswer;
      try {
        a = await send({ kind: 'get', uuid });
      } catch (e) {
        if (e instanceof BlobError) bucketFault(e, uuid);
        throw e;
      }
      if (ok(a.status)) return new Blob([a.body as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' });
      if (a.status === 404) return null;
      const refused = refusalOf(a);
      bucketFault(refused, uuid);
      throw refused;
    },

    async remove(uuids) {
      if (uuids.length === 0 || isDemoMode()) return { removed: [], failed: [] };
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      const removed: string[] = [];
      const failed: string[] = [];
      for (const uuid of uuids) {
        try {
          const a = await transport.send({ kind: 'delete', uuid });
          if (ok(a.status) || a.status === 404) removed.push(uuid);
          else {
            failed.push(uuid);
            bucketFault(refusalOf(a), uuid);
          }
        } catch (err) {
          failed.push(uuid);
          bucketFault(noAnswer(err), uuid);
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
        if (ok(a.status)) return true;
        if (a.status === 404) return false;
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
