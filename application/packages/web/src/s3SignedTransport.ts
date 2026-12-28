/**
 * The S3 module's transport where there is no native command: the web dev build (secret in
 * memory only, own-storage.md 4.4) and the module's tests. Signs with `@notes/shared/sigv4`,
 * imported dynamically to stay off the boot path; builds requests as the native command does
 * (rule 7, 8.10) and returns only the headers rule 8 keeps and an S3 error's code (rule 9).
 */
import { HEX32_KEY, UUID_SHAPE } from '@notes/shared';
import type { DavPart, RestoreOp, StorageAnswer, StorageObject, StorageOp } from './ownStorageNative';
import { STRONG_ETAG } from './ownStorageAnswers';
import { BlobError, MAX_SEALED_BYTES, readRangeBody } from './blobStore';
import { folderKey, objectKey } from './ownStorageNames';
import { S3TransportError, type S3Transport } from './s3Transport';

export type SignedTarget = { endpoint: string; bucket: string; region: string; style: 'path' | 'host'; keyId: string };

/** Rule 8's headers. */
const KEPT = ['etag', 'last-modified', 'content-length', 'content-type', 'content-range', 'x-amz-version-id', 'x-amz-bucket-region'];

const BYTE_RANGE = /^bytes=(?:[0-9]{1,16}-[0-9]{0,16}|-[0-9]{1,16})$/;
const PART_ETAG = /^[\x21-\x7e]{1,256}$/;
const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Every byte but the unreserved ones encoded, as SigV4 signs a query. */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * The method, the object key (under the bucket) and the query of one
 * operation. A name the native command would refuse is refused here with the
 * command's code, as `nativeS3Transport` throws it.
 */
export function requestOf(op: StorageOp, account: string): { method: string; key: string; query: string; headers: Record<string, string>; body?: Uint8Array } {
  if (typeof account !== 'string' || !HEX32_KEY.test(account)) throw new S3TransportError('bad-account');
  const file = (uuid: string) => {
    if (typeof uuid !== 'string' || !UUID_SHAPE.test(uuid)) throw new S3TransportError('bad-name');
    return `${account}/${uuid}`;
  };
  const named = (build: () => string) => {
    try {
      return build();
    } catch {
      throw new S3TransportError('bad-name');
    }
  };
  // A file's uuid or a step 3 object, never both and never neither: the command refuses either reading.
  const keyOf = (o: { uuid: string } | { object: StorageObject | DavPart }) => {
    if ('uuid' in o === 'object' in o) throw new S3TransportError('bad-request');
    if ('uuid' in o) return file(o.uuid);
    const object = o.object;
    if (object?.kind === 'davPart') throw new S3TransportError('wrong-kind');
    return named(() => objectKey(account, object));
  };
  switch (op.kind) {
    case 'get': {
      // A version ID or byte range reads a file; a step 3 object has neither.
      if ('object' in op && ('versionId' in op || 'range' in op)) throw new S3TransportError('bad-query');
      if ('uuid' in op && op.versionId !== undefined && (typeof op.versionId !== 'string' || !TOKEN.test(op.versionId))) throw new S3TransportError('bad-query');
      if ('uuid' in op && op.range !== undefined) {
        if (op.versionId) throw new S3TransportError('bad-query');
        if (!BYTE_RANGE.test(op.range)) throw new S3TransportError('bad-header');
        return { method: 'GET', key: keyOf(op), query: '', headers: { range: op.range } };
      }
      return { method: 'GET', key: keyOf(op), query: 'uuid' in op && op.versionId ? `versionId=${enc(op.versionId)}` : '', headers: {} };
    }
    case 'head':
      return { method: 'HEAD', key: keyOf(op), query: '', headers: {} };
    case 'delete':
      if ('match' in op) throw new S3TransportError('wrong-kind');
      return { method: 'DELETE', key: keyOf(op), query: '', headers: {} };
    case 'mpCreate':
      return { method: 'POST', key: file(op.uuid), query: 'uploads=', headers: { 'content-type': 'application/octet-stream' } };
    case 'mpPart':
      if (!TOKEN.test(op.uploadId) || !Number.isInteger(op.partNumber) || op.partNumber < 1 || op.partNumber > 10_000) {
        throw new S3TransportError('bad-query');
      }
      return {
        method: 'PUT',
        key: file(op.uuid),
        query: `partNumber=${op.partNumber}&uploadId=${enc(op.uploadId)}`,
        headers: { 'content-type': 'application/octet-stream' },
      };
    case 'mpComplete': {
      if (!TOKEN.test(op.uploadId) || op.parts.length === 0 || op.parts.length > 10_000) {
        throw new S3TransportError('bad-query');
      }
      let xml = '<CompleteMultipartUpload>';
      for (let i = 0; i < op.parts.length; i++) {
        const p = op.parts[i]!;
        if (p.partNumber !== i + 1 || !PART_ETAG.test(p.etag) || /[<>&]/.test(p.etag)) {
          throw new S3TransportError('bad-query');
        }
        xml += `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${escapeXml(p.etag)}</ETag></Part>`;
      }
      xml += '</CompleteMultipartUpload>';
      return {
        method: 'POST',
        key: file(op.uuid),
        query: `uploadId=${enc(op.uploadId)}`,
        headers: { 'content-type': 'application/xml' },
        body: new TextEncoder().encode(xml),
      };
    }
    case 'mpAbort':
      if (!TOKEN.test(op.uploadId)) throw new S3TransportError('bad-query');
      return { method: 'DELETE', key: file(op.uuid), query: `uploadId=${enc(op.uploadId)}`, headers: {} };
    case 'mpList': {
      const { keyMarker, uploadIdMarker, maxUploads } = op;
      const prefix = `${account}/`;
      if (!Number.isInteger(maxUploads) || maxUploads < 1 || maxUploads > 1000 ||
        (keyMarker !== undefined && (typeof keyMarker !== 'string' || !keyMarker.startsWith(prefix) || !TOKEN.test(keyMarker))) ||
        (uploadIdMarker !== undefined && (!keyMarker || typeof uploadIdMarker !== 'string' || !TOKEN.test(uploadIdMarker)))) {
        throw new S3TransportError('bad-query');
      }
      const parts = ['uploads=', `prefix=${enc(prefix)}`, `max-uploads=${maxUploads}`];
      if (keyMarker) parts.push(`key-marker=${enc(keyMarker)}`);
      if (uploadIdMarker) parts.push(`upload-id-marker=${enc(uploadIdMarker)}`);
      return { method: 'GET', key: '', query: parts.join('&'), headers: {} };
    }
    case 'put': {
      // A step 3 object is only ever created (own-storage.md, S12).
      if ('object' in op && op.cond !== 'create') throw new S3TransportError('bad-header');
      const headers: Record<string, string> = { 'content-type': 'application/octet-stream' };
      if (op.cond === 'create') headers['if-none-match'] = '*';
      else if (typeof op.cond === 'object') {
        if (!op.cond || typeof op.cond.match !== 'string' || !STRONG_ETAG.test(op.cond.match)) throw new S3TransportError('bad-header');
        headers['if-match'] = op.cond.match;
      }
      return { method: 'PUT', key: keyOf(op), query: '', headers };
    }
    case 'list': {
      // As the command reads a call: a folder or everything, never both, `everything` only true; `startAfter`
      // names a file, so it pages the files alone.
      if (('folder' in op && 'everything' in op) || ('everything' in op && op.everything !== true)) throw new S3TransportError('bad-request');
      if (('folder' in op || 'everything' in op) && 'startAfter' in op) throw new S3TransportError('bad-query');
      if (!Number.isInteger(op.maxKeys) || op.maxKeys < 1 || op.maxKeys > 1000) throw new S3TransportError('bad-query');
      if (op.continuation !== undefined && (typeof op.continuation !== 'string' || !TOKEN.test(op.continuation) ||
        ('startAfter' in op && op.startAfter !== undefined))) throw new S3TransportError('bad-query');
      if ('folder' in op) {
        const prefix = named(() => folderKey(account, op.folder));
        const parts = ['list-type=2', `prefix=${enc(prefix)}`, 'delimiter=%2F', `max-keys=${op.maxKeys}`];
        if (op.continuation) parts.push(`continuation-token=${enc(op.continuation)}`);
        return { method: 'GET', key: '', query: parts.join('&'), headers: {} };
      }
      if ('everything' in op) {
        // Every level under the account, for an emptying: no delimiter.
        const parts = ['list-type=2', `prefix=${enc(`${account}/`)}`, `max-keys=${op.maxKeys}`];
        if (op.continuation) parts.push(`continuation-token=${enc(op.continuation)}`);
        return { method: 'GET', key: '', query: parts.join('&'), headers: {} };
      }
      const parts = ['list-type=2', `prefix=${enc(`${account}/`)}`, 'delimiter=%2F', `max-keys=${op.maxKeys}`];
      if (op.startAfter !== undefined) parts.push(`start-after=${enc(file(op.startAfter))}`);
      if (op.continuation) parts.push(`continuation-token=${enc(op.continuation)}`);
      return { method: 'GET', key: '', query: parts.join('&'), headers: {} };
    }
    case 'bucketHead':
      return { method: 'HEAD', key: '', query: '', headers: {} };
    default:
      throw new S3TransportError('wrong-kind');
  }
}

/** The one request to a person's own storage from a page: the web dev build's (tools/sinks.mjs, `bucketFetch`). */
function bucketFetch(url: URL, init: RequestInit): Promise<Response> {
  return fetch(url, init);
}

const REQUEST_MS = 15 * 60_000;
const LIST_BYTES = 80 * 1024 * 1024;
const ERROR_BYTES = 64 * 1024;

type SignedOpts = { fetch?: typeof fetch; now?: () => Date };

/** One signed request to the storage, and its answer as the command frames one (rules 8 and 9). */
async function signedSend(
  target: SignedTarget,
  secret: string,
  built: { method: string; key: string; query: string; headers: Record<string, string>; body?: Uint8Array; restoreFile?: boolean },
  body: Uint8Array | undefined,
  opts: SignedOpts,
  beforeSend?: () => void,
): Promise<StorageAnswer> {
      const { s3Url, sha256Hex, signS3, validS3Region, validS3KeyId } = await import('@notes/shared/sigv4');
      if (!validS3Region(target.region)) throw new S3TransportError('bad-region');
      if (!validS3KeyId(target.keyId)) throw new S3TransportError('bad-key-id');
      const { method, key, query, headers } = built;
      const payload = built.body ?? body ?? new Uint8Array();
      const url = s3Url(target.endpoint, target.bucket, target.style, key, query);
      const signed = await signS3(method, url, headers, await sha256Hex(payload), { region: target.region, keyId: target.keyId, key: secret }, opts.now?.() ?? new Date());
      // The runtime sets the host itself, from the URL that was signed.
      delete signed.host;
      beforeSend?.();
      let res: Response;
      let bytes: Uint8Array;
      try {
        const sendBody = method === 'PUT' || (method === 'POST' && payload.byteLength > 0);
        const init: RequestInit = {
          method, headers: signed, body: sendBody ? (payload as Uint8Array<ArrayBuffer>) : undefined,
          redirect: 'manual', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(REQUEST_MS),
        };
        res = opts.fetch ? await opts.fetch(url, init) : await bucketFetch(url, init);
        // A redirect is answered, never followed (rule 8). A browser hides it
        // behind an opaque answer with no status and no header: say redirect.
        if (res.type === 'opaqueredirect') return { status: 301, headers: {}, s3Code: null, body: new Uint8Array() };
        // A body cut off on the way is no answer either.
        // A restore can read a multipart file. Count every streamed chunk even without a length.
        if (built.restoreFile && res.ok && Number(res.headers.get('content-length')) > MAX_SEALED_BYTES) {
          await res.body?.cancel().catch(() => {});
          throw new BlobError('too_large', 'too_large');
        }
        bytes = method === 'HEAD' ? new Uint8Array()
          : !res.ok ? await readRangeBody(res, ERROR_BYTES, 'prefix')
          : await readRangeBody(res, query.startsWith('list-type=') || query.startsWith('uploads=&') ? LIST_BYTES : built.restoreFile ? MAX_SEALED_BYTES : undefined);
      } catch (err) {
        if (err instanceof BlobError && err.kind === 'too_large') throw new S3TransportError('too-large');
        // A browser reports a missing CORS rule the same way (T9).
        throw new S3TransportError('network');
      }
      const kept: Record<string, string> = {};
      for (const name of KEPT) {
        const value = res.headers.get(name);
        if (value !== null) kept[name] = value;
      }
      const success = res.status >= 200 && res.status < 300;
      const s3Code = success ? null : (/<Code>([A-Za-z0-9._-]{1,64})<\/Code>/.exec(new TextDecoder().decode(bytes))?.[1] ?? null);
      return { status: res.status, headers: kept, s3Code, body: success ? bytes : new Uint8Array() };
}

export function signedS3Transport(
  target: SignedTarget,
  secret: string,
  account: string,
  opts: SignedOpts = {},
): S3Transport {
  return {
    send: (op, body, beforeSend) => signedSend(target, secret, requestOf(op, account), body, opts, beforeSend),
  };
}

/** An account's folder name: its public key, 64 lowercase hex. */
const ACCOUNT = HEX32_KEY;
const TOKEN = /^[\x21-\x7e]{1,1024}$/;

/**
 * The object key and query of one read of a restore (own-storage.md, S6 and 8.10), as the
 * app's command builds it (`request::build_restore`): the top level, one account's `i/`, or
 * one object by a name of 8.3. Every read is a GET; anything else is refused with the command's code.
 */
function restoreRequestOf(op: RestoreOp): { key: string; query: string } {
  const accountOf = (account: unknown): string => {
    if (typeof account !== 'string' || !ACCOUNT.test(account)) throw new S3TransportError('bad-account');
    return account;
  };
  const page = (token: unknown): string[] => {
    if (token === undefined) return [];
    if (typeof token !== 'string' || !TOKEN.test(token)) throw new S3TransportError('bad-query');
    return [`continuation-token=${enc(token)}`];
  };
  switch (op.kind) {
    case 'top':
      return { key: '', query: ['list-type=2', 'delimiter=%2F', ...page(op.continuation), 'max-keys=1000'].join('&') };
    case 'lists':
      return { key: '', query: ['list-type=2', `prefix=${enc(`${accountOf(op.account)}/i/`)}`, 'delimiter=%2F', ...page(op.continuation), 'max-keys=1000'].join('&') };
    case 'get': {
      const account = accountOf(op.account);
      // A file's uuid or a step 3 object, never both and never neither.
      if ('uuid' in op === 'object' in op) throw new S3TransportError('bad-request');
      if ('uuid' in op) {
        if (typeof op.uuid !== 'string' || !UUID_SHAPE.test(op.uuid)) throw new S3TransportError('bad-name');
        return { key: `${account}/${op.uuid}`, query: '' };
      }
      // History stays in the storage, unread.
      const kind = (op.object as { kind?: unknown } | null)?.kind;
      if (op.object?.kind === 'davPart' || (kind !== 'note' && kind !== 'settings' && kind !== 'list')) throw new S3TransportError('wrong-kind');
      try {
        return { key: objectKey(account, op.object), query: '' };
      } catch {
        throw new S3TransportError('bad-name');
      }
    }
    default:
      throw new S3TransportError('wrong-kind');
  }
}

/**
 * The restore's reads in the web dev build (S3 only), signed on this page with the secret
 * typed on it, held for one restore. The top level is handed on as the command hands it on:
 * only the names that can be an account's folder, and the next page.
 */
export function signedRestoreTransport(target: SignedTarget, secret: string, opts: SignedOpts = {}): { send(op: RestoreOp): Promise<StorageAnswer> } {
  return {
    async send(op) {
      const { key, query } = restoreRequestOf(op);
      const restoreFile = op.kind === 'get' && 'uuid' in op;
      const answer = await signedSend(target, secret, { method: 'GET', key, query, headers: {}, restoreFile }, undefined, opts);
      if (op.kind !== 'top' || answer.status < 200 || answer.status >= 300) return answer;
      const { parseCommonPrefixes, parseListing } = await import('./s3Backend');
      const xml = new TextDecoder().decode(answer.body);
      const listed = parseListing(xml);
      // More to come with no page named is no listing to go on with.
      if (!listed || (listed.truncated && !listed.token)) throw new S3TransportError('bad-answer');
      const accounts = new Set<string>();
      for (const prefix of parseCommonPrefixes(xml)) {
        const name = prefix.endsWith('/') ? prefix.slice(0, -1) : '';
        if (ACCOUNT.test(name)) accounts.add(name);
      }
      const body = JSON.stringify({ accounts: [...accounts].sort(), next: listed.truncated ? listed.token : null });
      return { status: answer.status, headers: {}, s3Code: null, body: new TextEncoder().encode(body) };
    },
  };
}
