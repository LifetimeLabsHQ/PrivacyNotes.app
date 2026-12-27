import { bytesToHex, hexToBytes, HEX32_KEY } from '@notes/shared';
import { CHUNKED_SEALED_SIZE, CHUNKED_TRAILER_BYTES } from '@notes/shared/chunked-blob';
import { BlobError, type MultipartBackend } from './blobStore';
import { sameBytes } from './blobUploadRecovery';
import { STALE_MULTIPART_MS, withMultipartLock } from './multipartCreate';
import { STRONG_ETAG } from './ownStorageAnswers';
import type { DavPart, DavParts, StorageAnswer } from './ownStorageNative';
import { sha256Hex } from './sha256Hex';
import type { S3Transport } from './s3Transport';
import { parseMultistatus } from './webdavListing';
import { davManifest, davPart, generations, partLength, partsOf, type DavManifest } from './webdavParts';

export function davRefusal(a: StorageAnswer, create = false): BlobError {
  const kind = create && a.status === 412 ? 'exists' : a.status === 413 ? 'too_large'
    : a.status === 507 ? 'quota' : a.status === 429 ? 'rate_limited' : 'transient';
  return new BlobError(kind, `HTTP ${a.status}`, a.status, { status: a.status });
}

const incomplete = () => new BlobError('not_found', 'incomplete upload');
const conflict = () => new BlobError('transient', 'storage changed', 412);
const wrote = (a: StorageAnswer) => a.status === 201 || a.status === 204 || a.status === 200;

function upload(id: string, uploadId: string) {
  const prefix = 'dav2:' + id + ':';
  const end = prefix.length + CHUNKED_TRAILER_BYTES * 2;
  if (!uploadId.startsWith(prefix) || uploadId[end] !== ':') throw incomplete();
  const raw = uploadId.slice(prefix.length, end);
  if (!/^[a-f0-9]+$/.test(raw)) throw incomplete();
  const m = davManifest(id, hexToBytes(raw));
  const split = uploadId.indexOf(':', end + 1);
  const created = Number(uploadId.slice(end + 1, split));
  const match = uploadId.slice(split + 1);
  if (split < 0 || !Number.isSafeInteger(created) || created < 1 || !m || (match && !STRONG_ETAG.test(match))) throw incomplete();
  return { ...m, match, created };
}

function guard(signal?: AbortSignal, beforeSend?: () => void) {
  return () => {
    if (signal?.aborted) throw new DOMException('Upload canceled', 'AbortError');
    beforeSend?.();
  };
}

export function webdavMultipart(
  account: string, send: S3Transport['send'], ensureAccount: (check?: () => void) => Promise<void>,
  waitForStrongTag: () => Promise<void>, allowNew: boolean,
) {
  const locked = <T>(folder: DavParts, work: () => Promise<T>) =>
    withMultipartLock('pn-dav-generation:' + account + ':' + folder.id + ':' + folder.generation, work);

  function active(id: string, uploadId: string) {
    const m = upload(id, uploadId);
    if (!allowNew && !m.match) throw new BlobError('transient', 'multipart_unavailable');
    const age = Date.now() - m.created;
    if (age < 0 || age >= STALE_MULTIPART_MS) throw incomplete();
    return m;
  }

  async function absent(a: StorageAnswer, check?: () => void) {
    if (a.status !== 404) return false;
    if ((await send({ kind: 'propfind', depth: 0 }, undefined, check)).status !== 207) throw davRefusal(a);
    return true;
  }

  async function listing(folder?: DavParts, check?: () => void) {
    const a = await send(folder ? { kind: 'propfind', depth: 1, folder } : { kind: 'propfind', depth: 1 }, undefined, check);
    if (folder && await absent(a, check)) return null;
    if (a.status !== 207) throw davRefusal(a);
    const unknown = new Set<string>();
    const entries = parseMultistatus(new TextDecoder().decode(a.body), unknown);
    if (!entries || (folder ? unknown.size : [...unknown].some(path => /\.pn2\/?$/.test(path)))) {
      throw new BlobError('transient', 'incomplete listing');
    }
    return entries;
  }

  async function strongRead(id: string | DavPart, check?: () => void, deleting = false) {
    const op = typeof id === 'string' ? { kind: 'get' as const, uuid: id } : { kind: 'get' as const, object: id };
    let read = await send(op, undefined, check);
    if (read.headers.etag?.startsWith('W/')) {
      await waitForStrongTag();
      read = await send(op, undefined, check);
    }
    if (read.status !== 200) throw davRefusal(read);
    const tag = read.headers.etag;
    if (!tag || !STRONG_ETAG.test(tag)) {
      if (deleting && typeof id === 'string' && !davManifest(id, read.body)) return { tag: '', body: read.body };
      throw new BlobError('transient', 'strong ETag required');
    }
    return { tag, body: read.body };
  }

  // A completion reply can be lost. Never abort a generation still named at
  // the file's UUID, even if a stale upload record says it never committed.
  function discard(folder: DavParts, check?: () => void, cutoff?: number, deferAt?: number) {
    return locked(folder, () => discardWhileLocked(folder, check, cutoff, deferAt));
  }

  async function discardWhileLocked(folder: DavParts, check?: () => void, cutoff?: number, deferAt?: number) {
    const entries = await listing(folder, check);
    if (!entries) return true;
    const parts = partsOf(account, folder, entries);
    // A timed-out marker PUT can still finish at the provider. A cancel
    // leaves a complete set for the age-checked cleanup pass.
    if (deferAt !== undefined && parts.size >= deferAt) return false;
    if (cutoff !== undefined && [...parts.values()].some(e => !e.modified || !(Date.parse(e.modified) < cutoff))) return false;
    const head = await send({ kind: 'head', uuid: folder.id }, undefined, check);
    if (!(await absent(head, check))) {
      if (head.status !== 200) throw davRefusal(head);
      const size = Number(head.headers['content-length']);
      if (!Number.isSafeInteger(size) || size <= 0) throw conflict();
      if (size === CHUNKED_TRAILER_BYTES) {
        const read = await send({ kind: 'get', uuid: folder.id }, undefined, check);
        if (read.status !== 200) throw davRefusal(read);
        const current = davManifest(folder.id, read.body);
        if (!current || current.folder.generation === folder.generation) return false;
      }
    }
    const gone = await send({ kind: 'deleteFolder', folder }, undefined, check);
    if (gone.status !== 204 && gone.status !== 200 && !(await absent(gone, check))) throw davRefusal(gone);
    return true;
  }

  async function intact(m: DavManifest, check?: () => void) {
    const entries = await listing(m.folder, check);
    if (!entries) return false;
    const parts = partsOf(account, m.folder, entries);
    if (parts.size !== m.count) return false;
    for (let i = 1; i <= m.count; i++) if (parts.get(i)?.size !== partLength(m, i)) return false;
    return true;
  }

  const multipart: MultipartBackend = {
    overwriteOnly: !allowNew,
    partChunks: async () => 1,

    async create(uuid, size, count, opts) {
      const check = guard(opts?.signal, opts?.beforeSend);
      if (!allowNew && !opts?.overwrite) throw new BlobError('transient', 'multipart_unavailable');
      const m = opts?.trailer && davManifest(uuid, opts.trailer);
      if (!m || m.size !== size || count !== m.count) throw new BlobError('too_large', 'unsupported WebDAV layout');
      let match = '';
      if (opts?.overwrite) {
        const prior = await strongRead(uuid, check);
        const current = davManifest(uuid, prior.body);
        if ((!allowNew && !current) || !opts.previousTrailer || (current?.size ?? prior.body.length) !== size ||
          !sameBytes(opts.previousTrailer, prior.body.subarray(-CHUNKED_TRAILER_BYTES))) throw conflict();
        match = prior.tag;
      } else {
        const head = await send({ kind: 'head', uuid }, undefined, check);
        if (head.status === 200) throw new BlobError('exists', 'already stored', 412);
        if (head.status !== 404) throw davRefusal(head);
      }
      const created = Date.now();
      const make = () => send({ kind: 'mkcol', folder: m.folder }, undefined, check);
      let made = await make();
      if (made.status === 409 || made.status === 404) {
        await ensureAccount(check);
        made = await make();
      }
      if (made.status !== 201 && made.status !== 405) throw davRefusal(made);
      return { uploadId: 'dav2:' + uuid + ':' + bytesToHex(m.trailer) + ':' + created + ':' + match, partSize: CHUNKED_SEALED_SIZE };
    },

    async verifyPart(uuid, uploadId, part, sha, check) {
      const m = upload(uuid, uploadId);
      if (Date.now() - m.created >= STALE_MULTIPART_MS || Date.now() < m.created) return false;
      const read = await send({ kind: 'get', object: davPart(m.folder, part) }, undefined, check);
      if (read.status === 404 && await absent(read, check)) return false;
      if (read.status !== 200) throw davRefusal(read);
      return read.body.length === partLength(m, part) && await sha256Hex(read.body) === sha;
    },

    async uploadPart(uuid, uploadId, part, body, sha, signal, beforeSend) {
      const check = guard(signal, beforeSend);
      const m = active(uuid, uploadId);
      if (body.length !== partLength(m, part) || !HEX32_KEY.test(sha)) throw incomplete();
      // A source can change during a move. Its trailer may straddle two parts.
      const start = (part - 1) * CHUNKED_SEALED_SIZE;
      const tail = m.size - m.trailer.length;
      if (start + body.length > tail) {
        const piece = m.trailer.subarray(Math.max(0, start - tail), start + body.length - tail);
        if (!sameBytes(body.subarray(body.length - piece.length), piece)) throw conflict();
      }
      const object = davPart(m.folder, part);
      const a = await send({ kind: 'put', object, cond: 'create' }, body, check);
      if (part === 1 && (a.status === 412 || wrote(a))) {
        // Without strong tags, deletion and phrase changes cannot safely
        // replace the marker. Check before accepting the rest of the file.
        if (!sameBytes((await strongRead(object, check)).body, body)) throw incomplete();
      } else if (a.status === 412 || wrote(a)) {
        // WebDAV has no portable checksum receipt. Verify every part,
        // including a retry whose first response was lost.
        const prior = await send({ kind: 'get', object }, undefined, check);
        if (prior.status !== 200) throw davRefusal(prior);
        if (!sameBytes(prior.body, body)) throw incomplete();
      } else if (a.status === 404 || a.status === 409) {
        if (!(await listing(m.folder, check))) throw incomplete();
        throw davRefusal(a);
      } else if (!wrote(a)) throw davRefusal(a);
      return { etag: sha };
    },

    async complete(uuid, uploadId, receipts, signal, beforeSend) {
      const check = guard(signal, beforeSend);
      const m = active(uuid, uploadId);
      return locked(m.folder, async () => {
        if (receipts.length !== m.count || receipts.some((r, i) => r.partNumber !== i + 1 || !HEX32_KEY.test(r.sha256) || r.etag !== r.sha256)
          || !(await intact(m, check))) throw incomplete();
        const prior = m.match ? await strongRead(uuid, check) : undefined;
        if (prior && sameBytes(prior.body, m.trailer)) return;
        if (prior && prior.tag !== m.match) throw conflict();
        const previous = prior && davManifest(uuid, prior.body);
        const publish = () => { check(); active(uuid, uploadId); };
        const a = await send({ kind: 'put', uuid, cond: m.match ? { match: m.match } : 'create' }, m.trailer, publish);
        if (!wrote(a) && a.status !== 412) throw davRefusal(a);
        // A 412 can be acknowledgement of our own retried commit. A different
        // marker must never turn into an attachment to somebody else's bytes.
        if (!sameBytes((await strongRead(uuid, check)).body, m.trailer)) throw conflict();
        // The new file is committed. A failed cleanup belongs to the later
        // sweep, never to a second attempt to replace a good file.
        if (previous) await discard(previous.folder, check).catch(() => {});
      });
    },

    async abort(uuid, uploadId, check) {
      if (!uploadId.startsWith('dav2:')) return;
      const m = upload(uuid, uploadId);
      await discard(m.folder, check, undefined, m.count);
    },
  };

  async function remove(uuid: string, check?: () => void) {
    const head = await send({ kind: 'head', uuid }, undefined, check);
    if (await absent(head, check)) return;
    if (head.status !== 200) throw davRefusal(head);
    const size = Number(head.headers['content-length']);
    if (!Number.isSafeInteger(size) || size <= 0) throw conflict();
    const read = size === CHUNKED_TRAILER_BYTES ? await strongRead(uuid, check, true) : undefined;
    if (read && read.body.length !== size) throw conflict();
    const m = read && davManifest(uuid, read.body);
    const tag = head.headers.etag;
    const match = tag && STRONG_ETAG.test(tag) ? tag : read?.tag;
    if (read?.tag && read.tag !== match) throw conflict();
    const gone = await send({ kind: 'delete', uuid, ...(match && { match }) }, undefined, check);
    if (gone.status !== 204 && gone.status !== 200 && !(await absent(gone, check))) throw davRefusal(gone);
    if (m && !(await discard(m.folder, check))) throw conflict();
  }

  async function cleanupParts(mode: 'expired' | 'empty', check: () => void, now: number) {
    const entries = await listing(undefined, check);
    if (!entries) return null;
    // The generation's hard lifetime cannot be extended by an old receipt.
    // Leave an extra hour for another device's outstanding native requests.
    const cutoff = mode === 'expired' ? now - STALE_MULTIPART_MS - 3_600_000 : undefined;
    const candidates = generations(account, entries);
    // A provider clock can lag by days. As for the file sweep (T5), require
    // another week from seeing this folder in the same state on this device.
    const names = candidates.map(({ folder, modified }) => folder.id + '.' + folder.generation + ':' + modified);
    const seen = mode === 'expired' ? await (await import('./imageGC')).firstSeen(
      'davPartsSeen:' + account, names, now, () => { check(); return false; },
    ) : null;
    for (const [index, { folder, modified }] of candidates.entries()) {
      if (cutoff !== undefined && (!modified || !(Date.parse(modified) < cutoff)
        || !((seen?.get(names[index]!) ?? now) < cutoff))) continue;
      await discard(folder, check, cutoff);
    }
    const after = await listing(undefined, check);
    return after ? generations(account, after).length : null;
  }

  return { multipart, remove, cleanupParts, intact };
}
