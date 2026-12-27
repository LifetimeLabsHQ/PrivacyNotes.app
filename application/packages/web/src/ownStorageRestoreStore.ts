/**
 * The store a restore reads through
 * : one storage that may hold several accounts' folders, only read,
 * each by a name built here. No write, no path: a malformed account, id or
 * nonce is refused before anything is sent.
 */
import { HEX32_KEY, UUID_SHAPE } from '@notes/shared';
import { CHUNKED_SEALED_SIZE } from '@notes/shared/chunked-blob';
import { MAX_SEALED_BYTES } from './blobStore';
import { instant } from './ownStorageAnswers';
import type { Kind } from './ownStorageForm';
import { isGone, pageReaches, s3Target } from './ownStorageKind';
import { isNonceHex, parseObjectName } from './ownStorageNames';
import type { DavPart, RestoreOp, RestoreStorageRequest, StorageAnswer } from './ownStorageNative';
import { parseListing } from './s3Backend';
import { parseMultistatus, withoutTrailingSlashes } from './webdavListing';

/** One read of the storage, sent by whoever holds its secret. */
export interface RestoreTransport {
  send(op: RestoreOp): Promise<StorageAnswer>;
}

/** A list of current versions as the storage names it: its nonce in hex, and when it was written. */
interface RestoreListEntry {
  nonce: string;
  modified: string | null;
}

export interface RestoreStore {
  /** The folders of the storage's top level that can be an account's: 64 lowercase hex, sorted. */
  listAccounts(stopped?: () => boolean): Promise<string[]>;
  /**
   * One account's lists, the newest first. A WebDAV folder that answers 404
   * for the account's lists holds no such account folder (or is not there at
   * all): `RestoreReadError` with the code `no-folder`, never an empty list.
   */
  listLists(account: string, stopped?: () => boolean): Promise<RestoreListEntry[]>;
  getList(account: string, nonce: string): Promise<Uint8Array | null>;
  getNote(account: string, id: string, nonce: string): Promise<Uint8Array | null>;
  getSettings(account: string, nonce: string): Promise<Uint8Array | null>;
  getFile(account: string, uuid: string): Promise<Uint8Array | null>;
  getFilePart?(account: string, object: DavPart): Promise<Uint8Array | null>;
}

/**
 * A read that gave no object and no "not there": the storage refused it (its
 * S3 code, or `HTTP <status>`), did not answer, or the app refused the call
 * (its short code). Never a host, a bucket or a folder.
 */
export class RestoreReadError extends Error {
  constructor(readonly code: string, readonly status?: number) {
    super(code);
    this.name = 'RestoreReadError';
  }
}

/** An account's folder name: its public key, 64 lowercase hex. */
const ACCOUNT = HEX32_KEY;
/** A listing that names a next page this many times over is not read for ever. */
const MAX_PAGES = 100;
const ok = (status: number) => status >= 200 && status < 300;
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** The top level as the command hands it on: `{ accounts, next }`. Null for anything else. */
function topPage(body: Uint8Array): { accounts: unknown[]; next: string | null } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text(body));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const { accounts, next } = parsed as { accounts?: unknown; next?: unknown };
  if (!Array.isArray(accounts)) return null;
  if (next !== null && (typeof next !== 'string' || next === '')) return null;
  return { accounts, next };
}

export function restoreStore(transport: RestoreTransport, kind: Kind): RestoreStore {
  async function send(op: RestoreOp): Promise<StorageAnswer> {
    try {
      return await transport.send(op);
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      throw new RestoreReadError(typeof code === 'string' && code.length > 0 && code.length <= 40 ? code : 'failed');
    }
  }
  const refusal = (a: StorageAnswer) => new RestoreReadError(a.s3Code ?? `HTTP ${a.status}`, a.status);
  const accountOf = (account: string): string => {
    if (typeof account !== 'string' || !ACCOUNT.test(account)) throw new RestoreReadError('bad-account');
    return account;
  };
  const nonceOf = (nonce: string): string => {
    if (typeof nonce !== 'string' || !isNonceHex(nonce)) throw new RestoreReadError('bad-name');
    return nonce;
  };
  const uuidOf = (id: string): string => {
    if (typeof id !== 'string' || !UUID_SHAPE.test(id)) throw new RestoreReadError('bad-name');
    return id;
  };

  /** 200 is the object, "not there" is null; anything else is no answer about the object. */
  async function get(op: Extract<RestoreOp, { kind: 'get' }>): Promise<Uint8Array | null> {
    const a = await send(op);
    if (kind === 'webdav' && a.status === 404) {
      // Anchor a missing WebDAV object on the account's lists folder answering 207
      // so a share that unmounts mid-restore fails closed instead of committing a partial vault.
      const probe = await send({ kind: 'lists', account: op.account });
      if (probe.status === 207) return null;
      throw refusal(a);
    }
    // A bucket that is gone answers 404 with a code of its own on S3 (isGone); a restore also
    // takes an S3 404 with no code as not there.
    if (kind !== 'webdav' && (isGone(kind, a) || (a.status === 404 && a.s3Code === null))) return null;
    if (a.status !== 200) throw refusal(a);
    return a.body;
  }

  const newestFirst = (found: Map<string, string | null>): RestoreListEntry[] =>
    [...found].map(([nonce, modified]) => ({ nonce, modified })).sort((x, y) => {
      if (x.modified !== y.modified) {
        if (x.modified === null) return 1;
        if (y.modified === null) return -1;
        return x.modified < y.modified ? 1 : -1;
      }
      return x.nonce < y.nonce ? -1 : x.nonce > y.nonce ? 1 : 0;
    });

  return {
    async listAccounts(stopped) {
      const found = new Set<string>();
      let token: string | undefined;
      for (let pages = 0; ; pages++) {
        if (stopped?.()) throw new RestoreReadError('stopped');
        if (pages >= MAX_PAGES) throw new RestoreReadError('bad-answer');
        const a = await send(token === undefined ? { kind: 'top' } : { kind: 'top', continuation: token });
        if (!ok(a.status)) throw refusal(a);
        const page = topPage(a.body);
        if (!page) throw new RestoreReadError('bad-answer');
        // The command hands on account names only; this side holds every name to the shape once more.
        for (const name of page.accounts) if (typeof name === 'string' && ACCOUNT.test(name)) found.add(name);
        if (page.next === null) return [...found].sort();
        // The same page named again is no end of the listing.
        if (page.next === token) throw new RestoreReadError('bad-answer');
        token = page.next;
      }
    },

    async listLists(account, stopped) {
      const acct = accountOf(account);
      const found = new Map<string, string | null>();
      if (kind === 'webdav') {
        const a = await send({ kind: 'lists', account: acct });
        // No lists folder: this storage holds no folder of that account, or the share itself is not there.
        if (a.status === 404) throw new RestoreReadError('no-folder', 404);
        if (!ok(a.status)) throw refusal(a);
        const entries = a.status === 207 ? parseMultistatus(text(a.body)) : null;
        const self = entries?.find((e) => e.folder && withoutTrailingSlashes(e.path).endsWith(`/${acct}/i`));
        if (!entries || !self) throw new RestoreReadError('bad-answer');
        const base = `${withoutTrailingSlashes(self.path)}/`;
        for (const e of entries) {
          if (e.folder || !e.path.startsWith(base)) continue;
          const name = e.path.slice(base.length);
          if (isNonceHex(name)) found.set(name, e.modified);
        }
        return newestFirst(found);
      }
      const prefix = `${acct}/i/`;
      let token: string | undefined;
      for (let pages = 0; ; pages++) {
        if (stopped?.()) throw new RestoreReadError('stopped');
        if (pages >= MAX_PAGES) throw new RestoreReadError('bad-answer');
        const a = await send(token === undefined ? { kind: 'lists', account: acct } : { kind: 'lists', account: acct, continuation: token });
        if (!ok(a.status)) throw refusal(a);
        const page = parseListing(text(a.body));
        if (!page) throw new RestoreReadError('bad-answer');
        for (const k of page.keys) {
          // Only this account's lists, whatever the listing holds.
          if (!k.key.startsWith(prefix)) continue;
          const object = parseObjectName(k.key.slice(acct.length + 1));
          if (object?.kind === 'list') found.set(object.nonce, instant(k.lastModified));
        }
        if (!page.truncated) return newestFirst(found);
        if (!page.token || page.token === token) throw new RestoreReadError('bad-answer');
        token = page.token;
      }
    },

    async getList(account, nonce) {
      return get({ kind: 'get', account: accountOf(account), object: { kind: 'list', nonce: nonceOf(nonce) } });
    },
    async getNote(account, id, nonce) {
      return get({ kind: 'get', account: accountOf(account), object: { kind: 'note', id: uuidOf(id), nonce: nonceOf(nonce) } });
    },
    async getSettings(account, nonce) {
      return get({ kind: 'get', account: accountOf(account), object: { kind: 'settings', nonce: nonceOf(nonce) } });
    },
    ...(kind === 'webdav' && {
      async getFilePart(account: string, { id, generation, part }: DavPart) {
        if (typeof generation !== 'string' || !HEX32_KEY.test(generation) ||
            !Number.isInteger(part) || part < 1 || part > Math.ceil(MAX_SEALED_BYTES / CHUNKED_SEALED_SIZE)) {
          throw new RestoreReadError('bad-name');
        }
        return get({ kind: 'get', account: accountOf(account), object: { kind: 'davPart', id: uuidOf(id), generation, part } });
      },
    }),
    async getFile(account, uuid) {
      return get({ kind: 'get', account: accountOf(account), uuid: uuidOf(uuid) });
    },
  };
}

/** The app's restore session, by the token its window answered (tools/sinks.mjs, `restoreRequest`). */
function nativeRestoreTransport(session: string): RestoreTransport {
  return {
    async send(op) {
      const native = await import('./ownStorageNative');
      return native.restoreRequest(session, op);
    },
  };
}

/** A storage open for one restore, or the short code of why it is not. */
export type RestoreOpened = { store: RestoreStore; end(): Promise<void> } | { closed: string };

/**
 * Open the storage a restore reads. In the apps: the app's own window names
 * it and takes its secret, and `end` drops both there. In the web dev build:
 * an S3 storage, read with the secret typed on the page; a WebDAV folder is
 * not reached from a page (`other-kind`).
 */
export async function openRestoreStore(
  request: RestoreStorageRequest,
  how: { native: true } | { native: false; secret: string },
): Promise<RestoreOpened> {
  if (!how.native) {
    if (!pageReaches(request)) return { closed: 'other-kind' };
    const { signedRestoreTransport } = await import('./s3SignedTransport');
    const transport = signedRestoreTransport(s3Target(request), how.secret);
    return { store: restoreStore(transport, 's3'), end: async () => {} };
  }
  const native = await import('./ownStorageNative');
  let session: string;
  try {
    session = await native.restoreBegin(request);
  } catch (err) {
    return { closed: err instanceof native.StorageCommandError ? err.code : 'failed' };
  }
  return {
    store: restoreStore(nativeRestoreTransport(session), request.kind),
    async end() {
      try {
        await native.restoreEnd();
      } catch {
        /* the app drops the session by itself after thirty minutes without a request */
      }
    },
  };
}
