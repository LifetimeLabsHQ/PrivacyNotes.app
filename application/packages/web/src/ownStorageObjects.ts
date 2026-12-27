/**
 * Step 3's object store
 * : a sealed version put create-only
 * under its name and read back by it, on S3 and on WebDAV, through the same
 * transport the file modules use (s3Transport.ts).
 *
 * - put: create-only. 200 or 201 is `created`, 412 is `exists` (the name is
 *   taken, and a name is only ever written with one version's bytes). On
 *   WebDAV a 409, or a 404 on Nextcloud, is a folder missing: the account's
 *   folder, the kind's folder and the shard are made (201 made it, 405 it was
 *   there), then the create once more.
 * - get: 200 is the body, 404 is null (not there yet, or removed; on WebDAV,
 *   anchored on the account folder answering 207 so an unmounted share fails closed).
 * - Every other answer, and a transport that did not answer, is `transient`,
 *   with the S3 code or the HTTP status, and a `bucket` fault that names the
 *   note's id or the kind, never the endpoint.
 *
 * Demo mode sends nothing; an unsynced local vault is refused before any call,
 * as the file modules do.
 */
import { HEX32_KEY, UUID_SHAPE } from '@notes/shared';
import { diagnosticWriter } from './syncDiagnostics';
import { BlobError } from './blobStore';
import { isDemoMode } from './demo';
import { isUnsyncedLocalVault, LocalOnlyNetworkBlockedError } from './localOnly';
import type { Kind } from './ownStorageForm';
import type { StorageAnswer, StorageFolder, StorageObject, StorageOp } from './ownStorageNative';
import { accountRootExists, instant, noAnswer } from './ownStorageAnswers';
import { isGone } from './ownStorageKind';
import { folderKey, parseObjectName, shardOf } from './ownStorageNames';
import { parseCommonPrefixes, parseListing } from './s3Backend';
import { recordStorageFault } from './syncFaults';
import type { S3Transport } from './s3Transport';
import { parseMultistatus, withoutTrailingSlashes } from './webdavListing';

export interface ObjectEntry {
  name: string;
  object: StorageObject;
  size: number;
  modified: string | null;
}

export interface ObjectStore {
  put(object: StorageObject, bytes: Uint8Array, beforeSend?: () => void): Promise<'created' | 'exists'>;
  get(object: StorageObject): Promise<Uint8Array | null>;
  head(object: StorageObject): Promise<{ size: number; modified?: string | null } | null>;
  remove(object: StorageObject, beforeSend?: () => void): Promise<void>;
  list(folder: StorageFolder, options?: { requireFolder?: boolean }): Promise<ObjectEntry[] | null>;
  listShards(kind: 'notes' | 'history', options?: { requireFolder?: boolean; unavailable?: string[] }): Promise<string[] | null>;
  /**
   * Only this account's notes, history, settings and lists are in scope.
   * A null result means the number of remaining objects is unknown.
   */
  removeAll?(stopped?: () => boolean): Promise<{ left: number } | null>;
}

const MAX_KEYS = 1000;
const MAX_PAGES = 100;
const SHARD_RE = /^[0-9a-f]{2}$/;
const ok = (status: number) => status >= 200 && status < 300;
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** Whether a parsed object belongs directly in `folder`. */
function matchesFolder(object: StorageObject, folder: StorageFolder): boolean {
  switch (folder.kind) {
    case 'notes':
      return object.kind === 'note' && folder.shard !== undefined && shardOf(object.id) === folder.shard;
    case 'history':
      return object.kind === 'history' && folder.shard !== undefined && shardOf(object.id) === folder.shard;
    case 'settings':
      return object.kind === 'settings';
    case 'lists':
      return object.kind === 'list';
  }
}

/** The refusal of an answer that was not a success, as the file modules give it. */
function refusalOf(a: StorageAnswer): BlobError {
  const code = a.s3Code ?? `HTTP ${a.status}`;
  const kind = a.status === 413 || a.s3Code === 'EntityTooLarge' ? 'too_large' : 'transient';
  return new BlobError(kind, code, a.status, { status: a.status, s3Code: a.s3Code });
}

/** What a fault names: the note's id, or the kind for settings and lists. */
function refOf(object: StorageObject): string {
  return 'id' in object ? object.id : object.kind;
}

/** The folders a WebDAV put needs, outermost first. */
function foldersOf(object: StorageObject): StorageFolder[] {
  switch (object.kind) {
    case 'note':
      return [{ kind: 'notes' }, { kind: 'notes', shard: shardOf(object.id) }];
    case 'history':
      return [{ kind: 'history' }, { kind: 'history', shard: shardOf(object.id) }];
    case 'settings':
      return [{ kind: 'settings' }];
    case 'list':
      return [{ kind: 'lists' }];
  }
}

export function objectStore(transport: S3Transport, account: string, kind: Kind): ObjectStore {
  if (typeof account !== 'string' || !HEX32_KEY.test(account)) throw new Error('bad-account');
  const reportFault = diagnosticWriter(recordStorageFault, account);
  const accountPrefix = `${account}/`;

  async function send(op: StorageOp, body?: Uint8Array, beforeSend?: () => void): Promise<StorageAnswer> {
    try {
      return await transport.send(op, body, beforeSend);
    } catch (err) {
      throw noAnswer(err);
    }
  }

  function fault(e: unknown, object: StorageObject): void {
    if (!(e instanceof BlobError)) return;
    const s3Code = (e.cause as { s3Code?: string | null } | undefined)?.s3Code;
    reportFault('bucket', { status: e.status, code: e.status === undefined ? e.message : s3Code ?? undefined }, refOf(object));
  }

  async function makeFolders(object: StorageObject, beforeSend?: () => void): Promise<void> {
    for (const folder of [undefined, ...foldersOf(object)]) {
      const made = await send(folder ? { kind: 'mkcol', folder } : { kind: 'mkcol' }, undefined, beforeSend);
      if (made.status === 201 || made.status === 405) continue;
      // Two puts of one move make the same folder at once, and a server may refuse the slower MKCOL with
      // another answer than 405 (Apache: 403, "File exists"; the phone run of PR 7a). A folder that is
      // there is made, whoever made it.
      const there = await send(folder ? { kind: 'propfind', depth: 0, folder } : { kind: 'propfind', depth: 0 });
      if (there.status !== 207) throw refusalOf(made);
    }
  }

  const rootExists = () => accountRootExists(transport);

  const store: ObjectStore = {
    async put(object, bytes, beforeSend) {
      if (isDemoMode()) return 'created';
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      try {
        let a = await send({ kind: 'put', object, cond: 'create' }, bytes, beforeSend);
        if (kind === 'webdav' && (a.status === 409 || a.status === 404)) {
          // Creates the account/object folders on first write. If the configured
          // folder is itself an empty unmounted mount point, MKCOL creates the
          // account folder there and the 404 anchor only protects until that write.
          await makeFolders(object, beforeSend);
          a = await send({ kind: 'put', object, cond: 'create' }, bytes, beforeSend);
        }
        if (a.status === 412) return 'exists';
        if (!ok(a.status)) throw refusalOf(a);
        return 'created';
      } catch (e) {
        fault(e, object);
        throw e;
      }
    },

    async get(object) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      try {
        const a = await send({ kind: 'get', object });
        if (kind === 'webdav' ? a.status === 404 && (await rootExists()) : isGone(kind, a)) return null;
        if (a.status !== 200) throw refusalOf(a);
        return a.body;
      } catch (e) {
        fault(e, object);
        throw e;
      }
    },

    async head(object) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      try {
        const a = await send({ kind: 'head', object });
        if (a.status === 404) {
          if (kind !== 'webdav' || (await rootExists())) return null;
          throw refusalOf(a);
        }
        if (!ok(a.status)) throw refusalOf(a);
        const raw = a.headers['content-length'];
        const size = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
        if (!Number.isSafeInteger(size) || size < 0) {
          throw new BlobError('transient', 'missing content-length', a.status);
        }
        const modified = instant(a.headers['last-modified'] ?? null);
        return modified ? { size, modified } : { size };
      } catch (e) {
        fault(e, object);
        throw e;
      }
    },

    async remove(object, beforeSend) {
      if (isDemoMode()) return;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      try {
        const a = await send({ kind: 'delete', object }, undefined, beforeSend);
        if (ok(a.status) && !(kind === 'webdav' && a.status === 207)) return;
        if (kind === 'webdav' ? a.status === 404 && (await rootExists()) : isGone(kind, a)) return;
        throw refusalOf(a);
      } catch (e) {
        fault(e, object);
        throw e;
      }
    },

    async list(folder, options) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      if ((folder.kind === 'notes' || folder.kind === 'history') && !folder.shard) return null;
      let prefix: string;
      try {
        prefix = folderKey(account, folder);
      } catch {
        return null;
      }
      if (kind === 's3') {
        const out: ObjectEntry[] = [];
        let token: string | null = null;
        try {
          for (let pages = 0; ; pages++) {
            if (pages >= MAX_PAGES) return null;
            const op: StorageOp = token
              ? { kind: 'list', folder, continuation: token, maxKeys: MAX_KEYS }
              : { kind: 'list', folder, maxKeys: MAX_KEYS };
            const a = await transport.send(op);
            if (!ok(a.status)) return null;
            const page = parseListing(text(a.body));
            if (!page) return null;
            for (const k of page.keys) {
              if (!k.key.startsWith(prefix)) continue;
              const name = k.key.slice(accountPrefix.length);
              const object = parseObjectName(name);
              if (!object || !matchesFolder(object, folder)) continue;
              out.push({ name, object, size: k.size, modified: instant(k.lastModified) });
            }
            if (!page.truncated) {
              out.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
              return out;
            }
            if (!page.token || page.token === token) return null;
            token = page.token;
          }
        } catch {
          return null;
        }
      }
      try {
        const a = await transport.send({ kind: 'propfind', depth: 1, folder });
        if (a.status === 404) {
          if (!options?.requireFolder) return (await rootExists()) ? [] : null;
          // A whole history shard may have been cleaned up. Only a fresh h/
          // listing can distinguish it from an unavailable folder (ownStorageObjects.test.ts).
          if (folder.kind !== 'history' || !folder.shard) return null;
          const shards = await store.listShards('history', { requireFolder: true });
          return shards && !shards.includes(folder.shard) ? [] : null;
        }
        if (a.status !== 207) return null;
        const entries = parseMultistatus(text(a.body));
        if (!entries) return null;
        const suffix = `/${prefix.replace(/\/+$/, '')}`;
        const self = entries.find((e) => e.folder && withoutTrailingSlashes(e.path).endsWith(suffix));
        if (!self) return null;
        const base = `${withoutTrailingSlashes(self.path)}/`;
        const folderRel = prefix.slice(accountPrefix.length);
        const out: ObjectEntry[] = [];
        for (const e of entries) {
          if (e.folder || !e.path.startsWith(base)) continue;
          const file = e.path.slice(base.length);
          if (!file || file.includes('/')) continue;
          const name = `${folderRel}${file}`;
          const object = parseObjectName(name);
          if (!object || !matchesFolder(object, folder)) continue;
          out.push({ name, object, size: e.size, modified: e.modified });
        }
        out.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
        return out;
      } catch {
        return null;
      }
    },

    async listShards(folderKind, options) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      const folder: StorageFolder = { kind: folderKind };
      const prefix = folderKey(account, folder);
      if (kind === 's3') {
        const shards = new Set<string>();
        let token: string | null = null;
        try {
          for (let pages = 0; ; pages++) {
            if (pages >= MAX_PAGES) return null;
            const op: StorageOp = token
              ? { kind: 'list', folder, continuation: token, maxKeys: MAX_KEYS }
              : { kind: 'list', folder, maxKeys: MAX_KEYS };
            const a = await transport.send(op);
            if (!ok(a.status)) return null;
            const xmlBody = text(a.body);
            const page = parseListing(xmlBody);
            if (!page) return null;
            for (const cp of parseCommonPrefixes(xmlBody)) {
              if (!cp.startsWith(prefix)) continue;
              const seg = cp.slice(prefix.length).replace(/\/$/, '');
              if (SHARD_RE.test(seg)) shards.add(seg);
            }
            if (!page.truncated) return [...shards].sort();
            if (!page.token || page.token === token) return null;
            token = page.token;
          }
        } catch {
          return null;
        }
      }
      try {
        const a = await transport.send({ kind: 'propfind', depth: 1, folder });
        if (a.status === 404) return !options?.requireFolder && (await rootExists()) ? [] : null;
        if (a.status !== 207) return null;
        const unknownTypes = options?.unavailable ? new Set<string>() : undefined;
        const entries = parseMultistatus(text(a.body), unknownTypes);
        if (!entries) return null;
        const suffix = `/${prefix.replace(/\/+$/, '')}`;
        const self = entries.find((e) => e.folder && withoutTrailingSlashes(e.path).endsWith(suffix));
        if (!self) return null;
        const base = `${withoutTrailingSlashes(self.path)}/`;
        const shards = new Set<string>();
        for (const e of entries) {
          // A failed propstat still names the shard. It cannot prove absence
          // during Move Back (ownStorageObjects.test.ts).
          if (!e.path.startsWith(base)) continue;
          const seg = withoutTrailingSlashes(e.path.slice(base.length));
          if (!SHARD_RE.test(seg)) continue;
          if (e.folder || options?.requireFolder) shards.add(seg);
          else if (unknownTypes?.has(e.path)) options?.unavailable?.push(seg);
        }
        return [...shards].sort();
      } catch {
        return null;
      }
    },

    async removeAll(stopped = () => false) {
      const beforeSend = () => { if (stopped()) throw new Error('Emptying stopped'); };
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      if (kind === 'webdav') {
        // Every folder is tried, whatever another answered; one that was refused leaves a count nobody listed.
        let unknown = false;
        for (const folderKind of ['notes', 'history', 'settings', 'lists'] as const) {
          if (stopped()) return null;
          const a = await transport.send({ kind: 'deleteFolder', folder: { kind: folderKind } }, undefined, beforeSend).catch(() => null);
          // 207 is a folder some of whose members stayed: not done.
          if (a && ok(a.status) && a.status !== 207) continue;
          // A folder that was never made is done, but only on a storage that answers for the account's own
          // folder: a share that is not mounted answers 404 for everything.
          if (a && a.status === 404 && (await rootExists())) continue;
          unknown = true;
        }
        return unknown ? null : { left: 0 };
      }
      /** One page's names, four deletes at a time: how many stayed (refused, or not tried once the caller said stop). */
      const removeEach = async (found: StorageObject[]): Promise<number> => {
        let stayed = 0;
        let next = 0;
        const worker = async () => {
          while (next < found.length) {
            const object = found[next++]!;
            if (stopped()) {
              stayed++;
              continue;
            }
            try {
              await store.remove(object, beforeSend);
            } catch {
              stayed++;
            }
          }
        };
        await Promise.all(Array.from({ length: 4 }, worker));
        return stayed;
      };
      let left = 0;
      const seenTokens = new Set<string>();
      let lastFile = '';
      let token: string | null = null;
      // Pages in a row that named nothing while saying there is more: a storage that goes on so is not asked for ever.
      let empty = 0;
      try {
        for (;;) {
          // Between pages: what the pages not read hold is then not known.
          if (stopped()) return null;
          const op: StorageOp = token
            ? { kind: 'list', everything: true, continuation: token, maxKeys: MAX_KEYS }
            : { kind: 'list', everything: true, maxKeys: MAX_KEYS };
          const a = await transport.send(op);
          if (!ok(a.status)) return null;
          const page = parseListing(text(a.body));
          if (!page) return null;
          const found: StorageObject[] = [];
          const before = lastFile;
          for (const k of page.keys) {
            // Only under this account, whatever the listing holds.
            if (!k.key.startsWith(accountPrefix)) continue;
            const name = k.key.slice(accountPrefix.length);
            const object = parseObjectName(name);
            if (object) found.push(object);
            // Files are removed separately. Large buckets can have many pages of just those names.
            else if (name > lastFile && UUID_SHAPE.test(name)) lastFile = name;
          }
          // This page's names go before the next page is asked for (the token names a place in the listing by its
          // last key, so a delete moves nothing): no listing is held whole, and no count of pages ends the emptying.
          left += await removeEach(found);
          if (!page.truncated) break;
          // More to come, but no next page named, or the same one again: not the end of the listing.
          if (!page.token || seenTokens.has(page.token)) return null;
          seenTokens.add(page.token);
          empty = found.length === 0 && before === lastFile ? empty + 1 : 0;
          if (empty >= MAX_PAGES) return null;
          token = page.token;
        }
      } catch {
        return null;
      }
      return stopped() ? null : { left };
    },
  };
  return store;
}
