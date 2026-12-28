/**
 * A person's own S3 storage as a BlobBackend.
 * Objects sit under `<pubkey>/<uuid>`, our store's names. Never signs, never holds a secret: each operation
 * goes to a transport. A refusal is a BlobError whose message is the S3 code, never a key, signature or
 * address; a full bucket is `transient`. Demo mode returns first, then a local vault throws LocalOnlyNetworkBlockedError.
 */
import { diagnosticWriter } from './syncDiagnostics';
import { UUID_SHAPE } from '@notes/shared';
import { BlobError, type BlobBackend, type BlobEntry } from './blobStore';
import { isDemoMode } from './demo';
import { isUnsyncedLocalVault, LocalOnlyNetworkBlockedError } from './localOnly';
import type { StorageAnswer, StorageOp } from './ownStorageNative';
import { instant, noAnswer, STRONG_ETAG, unescapeXml } from './ownStorageAnswers';
import { recordStorageFault } from './syncFaults';
import type { S3Transport } from './s3Transport';

// The transport is a leaf of its own, so the setting does not load this module.
export { nativeS3Transport, S3TransportError, type S3Transport } from './s3Transport';

/** Both S3 listings answer at most this many entries per page. */
const MAX_KEYS = 1000;
/** Answers one listing may take to fill a page: past them, a storage that keeps promising more has failed. */
const MAX_PAGES = 100;

const ok = (status: number) => status >= 200 && status < 300;

/** The refusal of an answer that was not a success; `create` for a create-only put, whose 412 is `exists`. */
function refusalOf(a: StorageAnswer, create = false): BlobError {
  const code = a.s3Code ?? `HTTP ${a.status}`;
  const kind = create && a.status === 412 ? 'exists' : a.status === 413 || a.s3Code === 'EntityTooLarge' ? 'too_large' : 'transient';
  return new BlobError(kind, code, a.status, { status: a.status, s3Code: a.s3Code });
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/**
 * The raw text between each `<tag>` and the first `</tag>` after it, in
 * order, read in one pass. A lazy regex read the same, but walked to the end
 * of the body again for every `<tag>` left open, so a listing of many open
 * tags froze the page (S1-6). An opening with no close after it ends the read.
 */
function tagBodies(xml: string, tag: string, first = false): string[] {
  const open = `<${tag}>`;
  const close = `</${tag}>`;
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const at = xml.indexOf(open, from);
    if (at < 0) break;
    const start = at + open.length;
    const end = xml.indexOf(close, start);
    if (end < 0) break;
    out.push(xml.slice(start, end));
    if (first) break;
    from = end + close.length;
  }
  return out;
}

/** The text of the first `<tag>` inside `xml`, or null. */
function tagText(xml: string, tag: string): string | null {
  const body = tagBodies(xml, tag, true)[0];
  return body === undefined ? null : unescapeXml(body);
}

/**
 * One ListObjectsV2 answer: the objects, whether more follow, and the token
 * for them. Null for a 200 that is no whole listing (an error, a captive
 * portal's page, an empty body, a listing cut off on the way), which must
 * never read as an empty bucket or a last page (7.2).
 */
export function parseListing(xml: string): { keys: Array<{ key: string; size: number; lastModified: string | null }>; truncated: boolean; token: string | null } | null {
  const body = xml.trim();
  if (!/^(<\?xml[^>]*\?>\s*)?<ListBucketResult[\s>]/.test(body) || !body.endsWith('</ListBucketResult>')) return null;
  const truncated = tagText(body, 'IsTruncated');
  if (truncated !== 'true' && truncated !== 'false') return null;
  const keys: Array<{ key: string; size: number; lastModified: string | null }> = [];
  for (const entry of tagBodies(body, 'Contents')) {
    const key = tagText(entry, 'Key');
    if (key === null) continue;
    const size = Number(tagText(entry, 'Size') ?? '0');
    keys.push({ key, size: Number.isSafeInteger(size) && size > 0 ? size : 0, lastModified: tagText(entry, 'LastModified') });
  }
  return { keys, truncated: truncated === 'true', token: tagText(body, 'NextContinuationToken') };
}

/** Common prefix strings from a ListObjectsV2 answer (with delimiter=/). */
export function parseCommonPrefixes(xml: string): string[] {
  const prefixes: string[] = [];
  for (const group of tagBodies(xml, 'CommonPrefixes')) {
    for (const p of tagBodies(group, 'Prefix')) prefixes.push(unescapeXml(p));
  }
  return prefixes;
}

export function s3Backend(account: string, transport: S3Transport): BlobBackend {
  const reportFault = diagnosticWriter(recordStorageFault, account);
  function bucketFault(e: BlobError, uuid: string): void {
    const s3Code = (e.cause as { s3Code?: string | null } | undefined)?.s3Code;
    reportFault('bucket', { status: e.status, code: e.status === undefined ? e.message : s3Code ?? undefined }, uuid);
  }
  const prefix = `${account}/`;

  async function send(op: StorageOp, body?: Uint8Array, beforeSend?: () => void): Promise<StorageAnswer> {
    try {
      return await transport.send(op, body, beforeSend);
    } catch (err) {
      // A policy hold during signing is not a bucket fault.
      beforeSend?.();
      throw noAnswer(err);
    }
  }

  const backend: BlobBackend = {
    async put(uuid, sealed, beforeSend) {
      if (isDemoMode()) return;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      try {
        const a = await send({ kind: 'put', uuid, cond: 'create' }, sealed, beforeSend);
        if (!ok(a.status)) throw refusalOf(a, true);
      } catch (e) {
        if (e instanceof BlobError && e.kind !== 'exists') bucketFault(e, uuid);
        throw e;
      }
    },

    async overwrite(uuid, sealed) {
      if (isDemoMode()) return;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      // The object as it stands: the same name and the same size, or no write.
      const head = await send({ kind: 'head', uuid });
      if (head.status === 404) throw new BlobError('not_found', 'NoSuchKey', 404, { status: 404, s3Code: head.s3Code });
      if (!ok(head.status)) throw refusalOf(head);
      const size = Number(head.headers['content-length']);
      if (!(Number.isSafeInteger(size) && size === sealed.length)) throw new BlobError('transient', 'size changed', head.status);
      // Only a strong ETag can guard the write (the command refuses a weak or
      // unquoted one, rule 7); without one it is 7.2's plain PUT.
      const etag = head.headers.etag;
      const strong = typeof etag === 'string' && STRONG_ETAG.test(etag);
      const a = await send({ kind: 'put', uuid, cond: strong ? { match: etag } : 'none' }, sealed);
      // A 412 here is an object that changed since the HEAD: try again later. A 404, one that went meanwhile.
      if (!ok(a.status)) {
        if (a.status === 412) throw new BlobError('transient', 'PreconditionFailed', 412);
        // This answer has a body: only NoSuchKey is a missing object; a missing bucket, or a 404 with no code, stays a refusal.
        if (a.status === 404 && a.s3Code === 'NoSuchKey') throw new BlobError('not_found', a.s3Code ?? 'NoSuchKey', 404, { status: 404, s3Code: a.s3Code });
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
      if (a.status === 404 && a.s3Code === 'NoSuchKey') return null;
      const refused = refusalOf(a);
      bucketFault(refused, uuid);
      throw refused;
    },

    async getRange(uuid, range) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      let a: StorageAnswer;
      try {
        a = await send({ kind: 'get', uuid, range });
      } catch (e) {
        if (e instanceof BlobError) bucketFault(e, uuid);
        throw e;
      }
      if (ok(a.status)) {
        let total = a.body.byteLength;
        if (a.status === 206) {
          const cr = a.headers['content-range'];
          const m = cr ? /^bytes [0-9]+-[0-9]+\/([0-9]+)$/.exec(cr) : null;
          if (!m) throw new BlobError('transient', 'missing Content-Range on partial response', a.status);
          total = Number(m[1]);
        }
        return { bytes: a.body, total, format: 1, whole: a.status === 200 };
      }
      if (a.status === 404 && a.s3Code === 'NoSuchKey') return null;
      const refused = refusalOf(a);
      bucketFault(refused, uuid);
      throw refused;
    },

    multipart: {
      async create(uuid, size, _parts, opts) {
        if (isDemoMode()) return { uploadId: 'demo', partSize: 67_108_992 };
        if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
        // S3 CreateMultipartUpload has no If-None-Match header; check HEAD first so
        // create never silently replaces an existing object, and overwrite verifies exact size.
        let head: StorageAnswer;
        try {
          head = await send({ kind: 'head', uuid });
        } catch (e) {
          if (!opts?.overwrite && e instanceof BlobError) bucketFault(e, uuid);
          throw e;
        }
        if (opts?.overwrite) {
          if (head.status === 404) throw new BlobError('not_found', 'NoSuchKey', 404, { status: 404, s3Code: head.s3Code });
          if (!ok(head.status)) throw refusalOf(head);
          const storedSize = Number(head.headers['content-length']);
          if (!(Number.isSafeInteger(storedSize) && storedSize === size)) {
            throw new BlobError('transient', 'size changed', head.status);
          }
        } else if (ok(head.status)) {
          throw new BlobError('exists', 'PreconditionFailed', 412);
        } else if (head.status !== 404) {
          const refused = refusalOf(head);
          bucketFault(refused, uuid);
          throw refused;
        }
        let a: StorageAnswer;
        try {
          opts?.beforeSend?.();
          a = await send({ kind: 'mpCreate', uuid }, undefined, opts?.beforeSend);
        } catch (e) {
          if (e instanceof BlobError) bucketFault(e, uuid);
          throw e;
        }
        if (!ok(a.status)) {
          const refused = refusalOf(a);
          bucketFault(refused, uuid);
          throw refused;
        }
        const uploadId = tagText(text(a.body), 'UploadId');
        if (!uploadId) throw new BlobError('transient', 'missing UploadId in S3 multipart response', a.status);
        return { uploadId, partSize: 67_108_992 };
      },

      async uploadPart(uuid, uploadId, partNumber, body, _sha256, _signal, beforeSend) {
        beforeSend?.();
        if (isDemoMode()) return { etag: '"demo"' };
        if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
        let a: StorageAnswer;
        try {
          a = await send({ kind: 'mpPart', uuid, uploadId, partNumber }, body, beforeSend);
        } catch (e) {
          if (e instanceof BlobError) bucketFault(e, uuid);
          throw e;
        }
        if (!ok(a.status)) {
          if (a.status === 404 && a.s3Code === 'NoSuchUpload') {
            throw new BlobError('not_found', 'NoSuchUpload', 404, { status: 404, s3Code: a.s3Code });
          }
          const refused = refusalOf(a);
          bucketFault(refused, uuid);
          throw refused;
        }
        const etag = a.headers.etag;
        if (!etag) throw new BlobError('transient', 'missing ETag in S3 part upload response', a.status);
        return { etag };
      },

      async complete(uuid, uploadId, parts, _signal, beforeSend) {
        beforeSend?.();
        if (isDemoMode()) return;
        if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
        let a: StorageAnswer;
        try {
          a = await send({
            kind: 'mpComplete',
            uuid,
            uploadId,
            parts: parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag })),
          }, undefined, beforeSend);
        } catch (e) {
          if (e instanceof BlobError) bucketFault(e, uuid);
          throw e;
        }
        if (!ok(a.status)) {
          if (a.status === 404 && a.s3Code === 'NoSuchUpload') {
            throw new BlobError('not_found', 'NoSuchUpload', 404, { status: 404, s3Code: a.s3Code });
          }
          const refused = refusalOf(a);
          bucketFault(refused, uuid);
          throw refused;
        }
        // S3 CompleteMultipartUpload may answer HTTP 200 with an inline <Error> XML body.
        const bodyXml = text(a.body).trim();
        if (/<Error[\s>]/.test(bodyXml)) {
          const code = tagText(bodyXml, 'Code') ?? 'CompleteMultipartUploadFailed';
          const err = new BlobError(code === 'NoSuchUpload' ? 'not_found' : 'transient', code, a.status, { status: a.status, s3Code: code });
          bucketFault(err, uuid);
          throw err;
        }
        if (!/^(<\?xml[^>]*\?>\s*)?<CompleteMultipartUploadResult[\s>]/.test(bodyXml) ||
            !bodyXml.endsWith('</CompleteMultipartUploadResult>') || !tagText(bodyXml, 'ETag')?.trim()) {
          const err = new BlobError('transient', 'Incomplete S3 completion response', a.status);
          bucketFault(err, uuid);
          throw err;
        }
      },

      async abort(uuid, uploadId, beforeSend) {
        if (isDemoMode()) return;
        if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
        const a = await send({ kind: 'mpAbort', uuid, uploadId }, undefined, beforeSend);
        if (ok(a.status) || (a.status === 404 && a.s3Code === 'NoSuchUpload')) return;
        throw refusalOf(a);
      },
    },

    async cleanupParts(mode, beforeSend, now) {
      if (isDemoMode()) return null;
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      const cutoff = mode === 'expired' ? now - (await import('./multipartCreate')).STALE_MULTIPART_MS : undefined;
      let op: StorageOp = { kind: 'mpList', maxUploads: MAX_KEYS };
      let left = 0;
      try {
        for (let pages = 0; ; pages++) {
          if (pages >= MAX_PAGES) return null;
          beforeSend();
          const a = await transport.send(op, undefined, beforeSend);
          if (a.status !== 200) return null;
          const doc = new DOMParser().parseFromString(text(a.body).trim(), 'application/xml');
          const root = doc.documentElement;
          if (root.localName !== 'ListMultipartUploadsResult' || doc.getElementsByTagNameNS('*', 'parsererror').length) return null;
          const allowed = new Set([
            'Bucket', 'KeyMarker', 'UploadIdMarker', 'NextKeyMarker', 'NextUploadIdMarker',
            'Delimiter', 'Prefix', 'MaxUploads', 'EncodingType', 'IsTruncated', 'Upload',
          ]);
          for (const child of Array.from(root.children)) {
            if (!allowed.has(child.localName)) return null;
          }
          const field = (parent: Element, name: string) => {
            const nodes = parent.getElementsByTagNameNS('*', name);
            const node = nodes[0];
            return nodes.length === 1 && node?.parentElement === parent && !node.childElementCount ? node.textContent : null;
          };
          const more = field(root, 'IsTruncated')?.trim();
          if (more !== 'true' && more !== 'false') return null;
          const uploads = root.getElementsByTagNameNS('*', 'Upload');
          if (uploads.length > MAX_KEYS) return null;
          for (const entry of uploads) {
            const key = field(entry, 'Key');
            const id = field(entry, 'UploadId');
            if (entry.parentElement !== root || !key || !id) return null;
            if (!key.startsWith(prefix)) continue;
            const uuid = key.slice(prefix.length);
            if (!UUID_SHAPE.test(uuid)) continue;
            if (cutoff !== undefined && !(Date.parse(field(entry, 'Initiated') ?? '') < cutoff)) {
              left++;
              continue;
            }
            beforeSend();
            try {
              await backend.multipart!.abort(uuid, id, beforeSend);
            } catch {
              beforeSend();
              left++;
            }
          }
          if (more === 'false') return left;
          // Multiple uploads can share a key. Advancing by key alone skips the rest.
          const keyMarker = field(root, 'NextKeyMarker');
          const uploadIdMarker = field(root, 'NextUploadIdMarker');
          if (!keyMarker?.startsWith(prefix) || !uploadIdMarker || (keyMarker === op.keyMarker && uploadIdMarker === op.uploadIdMarker)) return null;
          op = { kind: 'mpList', maxUploads: MAX_KEYS, keyMarker, uploadIdMarker };
        }
      } catch {
        return null;
      }
    },

    async remove(uuids, beforeSend) {
      if (uuids.length === 0 || isDemoMode()) return { removed: [], failed: [] };
      if (isUnsyncedLocalVault()) throw new LocalOnlyNetworkBlockedError();
      const removed: string[] = [];
      const failed: string[] = [];
      for (const uuid of uuids) {
        try {
          const a = await transport.send({ kind: 'delete', uuid }, undefined, beforeSend);
          // S3 answers 204 for a name that is gone as well; some stores say NoSuchKey.
          if (ok(a.status) || (a.status === 404 && a.s3Code === 'NoSuchKey')) removed.push(uuid);
          else {
            failed.push(uuid);
            bucketFault(refusalOf(a), uuid);
          }
        } catch (err) {
          failed.push(uuid);
          bucketFault(noAnswer(err), uuid);
        }
      }
      if (failed.length > 0) console.warn('[s3Backend] removal failed for', failed.length, 'of', uuids.length);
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
      const out: BlobEntry[] = [];
      let token: string | null = null;
      try {
        // The first request starts after `after`; every later one follows the
        // answer's token, never a name the answer gave.
        for (let pages = 0; ; pages++) {
          if (pages >= MAX_PAGES) return null;
          const want = Math.min(limit - out.length, MAX_KEYS);
          if (want <= 0) return out;
          const op: StorageOp = token
            ? { kind: 'list', continuation: token, maxKeys: want }
            : { kind: 'list', ...(after ? { startAfter: after } : {}), maxKeys: want };
          const a = await transport.send(op);
          if (!ok(a.status)) return null;
          const page = parseListing(text(a.body));
          if (!page) return null;
          for (const k of page.keys) {
            if (!k.key.startsWith(prefix)) continue;
            const uuid = k.key.slice(prefix.length);
            // Lowercase uuids only: `isUuid` takes either case, and a name the
            // app never writes is not a file (7.2).
            if (!UUID_SHAPE.test(uuid)) continue;
            if (after && uuid <= after) continue;
            out.push({ uuid, size: k.size, createdAt: instant(k.lastModified), updatedAt: null });
          }
          if (out.length >= limit || !page.truncated) return out.slice(0, limit);
          // More was promised: without a new token the page cannot be filled,
          // and a short page would end the caller's listing.
          if (!page.token || page.token === token) return null;
          token = page.token;
        }
      } catch {
        return null;
      }
    },
  };
  return backend;
}
