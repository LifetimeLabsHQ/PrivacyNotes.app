/** AWS Signature Version 4 for S3 requests, with WebCrypto only, so it runs in
 *  the files Worker, a page and Node. It signs what a client of a person's own
 *  bucket needs: the query decoded,
 *  each name and value encoded again and sorted; any path encoded. Off the barrel:
 *  the storage form and transport load it off the boot path. The desktop
 *  and Android apps sign natively, against the same published examples. */

import { hexOfBytes, sha256Hex } from './digest.js';

// The Worker takes both from here, beside the signer.
export { hexOfBytes, sha256Hex };

const utf8 = new TextEncoder();

/** HMAC-SHA-256 of `text` (UTF-8) under `key`. */
export async function hmacSha256(key: Uint8Array<ArrayBuffer>, text: string): Promise<Uint8Array<ArrayBuffer>> {
  const imported = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, utf8.encode(text)));
}

export interface S3Target {
  /** The bucket's address, path style: `https://<host>/<bucket>`. */
  endpoint: string;
  region: string;
  keyId: string;
  key: string;
}

export const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const BUCKET_PREFIXES = ['xn--', 'sthree-', 'amzn-s3-demo-'];
const BUCKET_SUFFIXES = ['-s3alias', '--ol-s3', '.mrap', '--x-s3', '--table-s3'];
const REGION = /^[A-Za-z0-9_-]{1,64}$/;
const KEY_ID = /^[\x21-\x7e]{3,128}$/;

/** The S3 bucket naming rules, as `valid_bucket` in pin.rs. */
export function validBucket(b: string): boolean {
  return BUCKET.test(b) && !b.includes('..') && !IPV4.test(b)
    && !BUCKET_PREFIXES.some((p) => b.startsWith(p)) && !BUCKET_SUFFIXES.some((s) => b.endsWith(s));
}

export function validS3Region(region: string): boolean {
  return typeof region === 'string' && REGION.test(region);
}

export function validS3KeyId(keyId: string): boolean {
  return typeof keyId === 'string' && KEY_ID.test(keyId) && !keyId.includes(',') && !keyId.includes('=');
}

const UNRESERVED = /[A-Za-z0-9\-_.~]/;

/** Every byte but the unreserved ones as `%XX`, upper case (RFC 3986, as SigV4 wants). */
function encodeBytes(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) {
    const c = String.fromCharCode(b);
    out += b < 0x80 && UNRESERVED.test(c) ? c : `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** `%XX` escapes decoded to bytes; anything else, `+` included, taken as it stands. */
function decodeBytes(text: string): Uint8Array {
  const src = utf8.encode(text);
  const out: number[] = [];
  for (let i = 0; i < src.length; i++) {
    const b = src[i]!;
    if (b === 0x25 && i + 2 < src.length) {
      const pair = String.fromCharCode(src[i + 1]!, src[i + 2]!);
      if (/^[0-9a-fA-F]{2}$/.test(pair)) {
        out.push(parseInt(pair, 16));
        i += 2;
        continue;
      }
    }
    out.push(b);
  }
  return Uint8Array.from(out);
}

/** The canonical path: every byte but the unreserved ones and `/` encoded; an escape already there kept, in upper case. */
export function canonicalUri(path: string): string {
  let out = '';
  const src = utf8.encode(path);
  for (let i = 0; i < src.length; i++) {
    const b = src[i]!;
    if (b === 0x25 && i + 2 < src.length) {
      const pair = String.fromCharCode(src[i + 1]!, src[i + 2]!);
      if (/^[0-9a-fA-F]{2}$/.test(pair)) {
        out += `%${pair.toUpperCase()}`;
        i += 2;
        continue;
      }
    }
    out += b === 0x2f ? '/' : encodeBytes(Uint8Array.of(b));
  }
  return out || '/';
}

/** The canonical query: each name and value decoded, encoded again, sorted; a name with no value keeps an empty one. */
export function canonicalQuery(query: string): string {
  const raw = query.startsWith('?') ? query.slice(1) : query;
  if (!raw) return '';
  const pairs = raw.split('&').filter((p) => p !== '').map((p) => {
    const at = p.indexOf('=');
    const name = at < 0 ? p : p.slice(0, at);
    const value = at < 0 ? '' : p.slice(at + 1);
    return [encodeBytes(decodeBytes(name)), encodeBytes(decodeBytes(value))] as const;
  });
  pairs.sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  return pairs.map(([k, v]) => `${k}=${v}`).join('&');
}

/**
 * The headers of one signed S3 request. `headers` are signed as given, with
 * the host and the two `x-amz-` headers this adds; `payloadSha256` is the
 * body's SHA-256 in hex (or `UNSIGNED-PAYLOAD` where the caller allows it).
 * The host comes from the URL, with a port other than the scheme's.
 */
export async function signS3(
  method: string,
  url: URL,
  headers: Record<string, string>,
  payloadSha256: string,
  target: Pick<S3Target, 'region' | 'keyId' | 'key'>,
  now: Date,
): Promise<Record<string, string>> {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = stamp.slice(0, 8);
  // One name, one header: a name given twice in two cases would sign twice (an
  // invalid request); the host and the two of SigV4 are always the signer's own.
  // No prototype, so a header named `constructor` is a header like any other.
  const all = Object.create(null) as Record<string, string>;
  for (const [name, value] of Object.entries(headers)) {
    const n = name.toLowerCase();
    if (n in all) throw new Error(`signS3: the header ${n} is given twice`);
    if (n === 'authorization' || n === 'x-amz-date' || n === 'x-amz-content-sha256') throw new Error(`signS3: the header ${n} is the signer's own`);
    all[n] = value;
  }
  Object.assign(all, { host: url.host, 'x-amz-content-sha256': payloadSha256, 'x-amz-date': stamp });
  const names = Object.keys(all).sort();
  const lower = new Map(Object.entries(all).map(([name, value]) => [name, value.trim().replace(/\s+/g, ' ')]));
  const canonical = [
    method, canonicalUri(url.pathname), canonicalQuery(url.search),
    ...names.map((name) => `${name}:${lower.get(name) ?? ''}`), '', names.join(';'), payloadSha256,
  ].join('\n');
  const scope = `${day}/${target.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, await sha256Hex(canonical)].join('\n');
  let key = await hmacSha256(utf8.encode(`AWS4${target.key}`), day);
  for (const part of [target.region, 's3', 'aws4_request']) key = await hmacSha256(key, part);
  const signature = hexOfBytes(await hmacSha256(key, toSign));
  return { ...all, Authorization: `AWS4-HMAC-SHA256 Credential=${target.keyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` };
}

/** The address of a bucket, or of `key` in it (T7): path style
 *  `https://<host>/<bucket>/<key>` (MinIO, most NAS) or host-name style
 *  `https://<bucket>.<host>/<key>` (AWS); `endpoint` excludes the bucket. A
 *  bucket name with a dot stays on the path style (a wildcard certificate
 *  covers one label): the caller decides, and the host style refuses it. */
export function s3Url(endpoint: string, bucket: string, style: 'path' | 'host', key = '', query = ''): URL {
  if (!/^https:\/\/[^/?#@\\\s\p{Cc}]+\/?$/u.test(endpoint)) throw new Error('s3Url: bad endpoint');
  const base = new URL(endpoint);
  if (typeof bucket !== 'string' || !validBucket(bucket)) throw new Error('s3Url: bad bucket');
  const tail = `${key}${query ? `?${query.replace(/^\?/, '')}` : ''}`;
  if (style === 'path') return new URL(`${base.protocol}//${base.host}/${bucket}/${tail}`);
  if (bucket.includes('.')) throw new Error('s3Url: a bucket name with a dot stays on the path style');
  // An address has no host name to put the bucket in front of (the command's bad-style).
  if (base.hostname.startsWith('[') || IPV4.test(base.hostname)) throw new Error('s3Url: an address stays on the path style');
  return new URL(`${base.protocol}//${bucket}.${base.host}/${tail}`);
}
