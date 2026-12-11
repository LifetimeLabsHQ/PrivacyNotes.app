import { base64urlToBytesStrict, bytesToBase64url, type SitePasskey } from '@notes/shared';
import { asBase64url, type CoseKeyParts, type FilePasskeys, type PasskeyParts } from './passkeyImport';

/**
 * A Proton Pass passkey: `content` is base64 of a MessagePack map `{ c, v: 1 }`, `c` the
 * stored credential. Only an EC2 key on P-256 comes in. A passkey that counts its
 * signatures is left out: this app signs at counter zero, a lower number a site takes for a clone.
 */

/** The largest `content` read, decoded and at either level. */
const MAX_CONTENT_BYTES = 65_536;
/** How deep maps and lists may nest. */
const MAX_DEPTH = 16;
/** The most entries of a map, or of a list that is not a byte string. */
const MAX_CONTAINER_LEN = 1_024;

class MsgPackError extends Error {}

/**
 * One MessagePack value; a byte string (also a non-empty list of integers 0 to 255) is a
 * `Uint8Array`, a map with text keys a `Map`. Throws for anything else, leftover bytes, and
 * input past the bounds above. No length read from the input is trusted before it is checked
 * against the bytes left, so a few bytes cannot ask for a large allocation.
 */
export function readMsgPack(bytes: Uint8Array): unknown {
  if (bytes.length > MAX_CONTENT_BYTES) throw new MsgPackError('size');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  let at = 0;

  const need = (count: number): number => {
    if (count > bytes.length - at) throw new MsgPackError('truncated');
    at += count;
    return at - count;
  };
  /** A length field of `width` bytes; an unsigned read, so it is never negative. */
  const length = (width: 1 | 2 | 4): number => {
    const from = need(width);
    return width === 1 ? view.getUint8(from) : width === 2 ? view.getUint16(from) : view.getUint32(from);
  };
  const take = (count: number): Uint8Array => {
    const from = need(count);
    return bytes.subarray(from, from + count);
  };
  /** The next `count` values when each is an integer 0 to 255, else null with the position unchanged. */
  const byteList = (count: number): Uint8Array | null => {
    const start = at;
    const out = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const b = at < bytes.length ? bytes[at]! : 0xff;
      if (b <= 0x7f) {
        out[i] = b;
        at += 1;
      } else if (b === 0xcc && at + 1 < bytes.length) {
        out[i] = bytes[at + 1]!;
        at += 2;
      } else {
        at = start;
        return null;
      }
    }
    return out;
  };
  const list = (count: number, depth: number): unknown => {
    // Every element is at least one byte.
    if (count > bytes.length - at) throw new MsgPackError('truncated');
    const asBytes = count > 0 ? byteList(count) : null;
    if (asBytes) return asBytes;
    if (count > MAX_CONTAINER_LEN) throw new MsgPackError('length');
    const out: unknown[] = [];
    for (let i = 0; i < count; i++) out.push(value(depth + 1));
    return out;
  };
  const map = (count: number, depth: number): Map<string, unknown> => {
    if (count > MAX_CONTAINER_LEN || count * 2 > bytes.length - at) throw new MsgPackError('length');
    const out = new Map<string, unknown>();
    for (let i = 0; i < count; i++) {
      const key = value(depth + 1);
      if (typeof key !== 'string') throw new MsgPackError('key');
      out.set(key, value(depth + 1));
    }
    return out;
  };
  const value = (depth: number): unknown => {
    if (depth > MAX_DEPTH) throw new MsgPackError('depth');
    const b = bytes[need(1)]!;
    if (b <= 0x7f) return b;
    if (b >= 0xe0) return b - 0x100;
    if (b >= 0xa0 && b <= 0xbf) return utf8.decode(take(b & 0x1f));
    if (b >= 0x90 && b <= 0x9f) return list(b & 0x0f, depth);
    if (b >= 0x80 && b <= 0x8f) return map(b & 0x0f, depth);
    switch (b) {
      case 0xc0: return null;
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xc4: return take(length(1)).slice();
      case 0xc5: return take(length(2)).slice();
      case 0xc6: return take(length(4)).slice();
      case 0xca: return view.getFloat32(need(4));
      case 0xcb: return view.getFloat64(need(8));
      case 0xcc: return view.getUint8(need(1));
      case 0xcd: return view.getUint16(need(2));
      case 0xce: return view.getUint32(need(4));
      case 0xcf: return Number(view.getBigUint64(need(8)));
      case 0xd0: return view.getInt8(need(1));
      case 0xd1: return view.getInt16(need(2));
      case 0xd2: return view.getInt32(need(4));
      case 0xd3: return Number(view.getBigInt64(need(8)));
      case 0xd9: return utf8.decode(take(length(1)));
      case 0xda: return utf8.decode(take(length(2)));
      case 0xdb: return utf8.decode(take(length(4)));
      case 0xdc: return list(length(2), depth);
      case 0xdd: return list(length(4), depth);
      case 0xde: return map(length(2), depth);
      case 0xdf: return map(length(4), depth);
      default: throw new MsgPackError('type');
    }
  };

  const out = value(0);
  if (at !== bytes.length) throw new MsgPackError('trailing');
  return out;
}

type Fields = Map<string, unknown>;
const isMap = (v: unknown): v is Fields => v instanceof Map;
/** A byte string; an empty list is the empty one. */
const bytesOf = (v: unknown): Uint8Array | null => (v instanceof Uint8Array ? v : Array.isArray(v) && v.length === 0 ? new Uint8Array(0) : null);
/** The content of a tagged value `{ t: <tag>, c: <content> }`, or undefined for another tag. */
const tagged = (v: unknown, tag: string): unknown => (isMap(v) && v.get('t') === tag ? v.get('c') : undefined);

// COSE key parameters of an EC2 key (RFC 9053, section 7.1.1).
const COSE_CRV = -1;
const COSE_X = -2;
const COSE_Y = -3;
const COSE_D = -4;
// The algorithms an EC2 key on P-256 signs with. `Reserved` is what an older
// Proton Pass stored for ES256, and its own reader repairs it the same way.
const P256_ALGORITHMS = new Set(['ES256', 'ESP256', 'Reserved']);

/** The parts of the credential's key when it is EC2 on P-256, else null.
 *  `FilePasskeys.add` checks them, the one P-256 point multiplication. */
function p256KeyOf(key: unknown): CoseKeyParts | null {
  if (!isMap(key) || tagged(key.get('kty'), 'assign') !== 'EC2') return null;
  const alg = key.get('alg');
  if (alg !== null && alg !== undefined && !P256_ALGORITHMS.has(String(tagged(alg, 'assign')))) return null;
  const params = new Map<number, unknown>();
  for (const pair of Array.isArray(key.get('par')) ? (key.get('par') as unknown[]) : []) {
    const label = Array.isArray(pair) ? tagged(pair[0], 'int') : undefined;
    if (typeof label === 'number' && !params.has(label)) params.set(label, (pair as unknown[])[1]);
  }
  // The curve is a 128-bit integer, lowest byte first: P-256 is 1.
  const crv = tagged(params.get(COSE_CRV), 'int');
  const curve = isMap(crv) ? bytesOf(crv.get('inner')) : null;
  if (!curve || curve.length !== 16 || curve[0] !== 1 || curve.subarray(1).some((b) => b !== 0)) return null;
  const part = (label: number) => bytesOf(tagged(params.get(label), 'bytes'));
  const d = part(COSE_D);
  return d ? { d, x: part(COSE_X), y: part(COSE_Y) } : null;
}

const decodeAny = (v: unknown, maxChars: number): Uint8Array | null => base64urlToBytesStrict(asBase64url(v), maxChars);

/**
 * The parts of one entry of a Proton Pass login's `passkeys`, for `FilePasskeys.add`, or null
 * for one this app cannot hold: `content` that does not read, a key that is not EC2 on P-256.
 * `add` checks the key and the counter. The stored credential wins over the export's own copy.
 */
export function protonPasskeyParts(raw: unknown): PasskeyParts | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const entry = raw as Record<string, unknown>;
  const content = decodeAny(entry.content, Math.ceil((MAX_CONTENT_BYTES * 4) / 3));
  if (!content) return null;
  let stored: unknown;
  try {
    const envelope = readMsgPack(content);
    const inner = isMap(envelope) && envelope.get('v') === 1 ? bytesOf(envelope.get('c')) : null;
    stored = inner ? readMsgPack(inner) : null;
  } catch {
    return null;
  }
  if (!isMap(stored)) return null;
  const key = p256KeyOf(stored.get('key'));
  if (!key) return null;

  const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  const some = (v: Uint8Array | null): Uint8Array | null => (v && v.length > 0 ? v : null);
  const credentialId = some(bytesOf(stored.get('cid'))) ?? decodeAny(entry.credentialId, 1366);
  const userHandle = some(bytesOf(stored.get('uhd'))) ?? some(decodeAny(entry.userHandle, 88)) ?? decodeAny(entry.userId, 88);
  const hmac = isMap(stored.get('ext')) ? (stored.get('ext') as Fields).get('hmac_secret') : null;
  const secret = (name: string): Uint8Array | null => (isMap(hmac) ? bytesOf(hmac.get(name)) : null);
  // The secret for user verification, else the one without, as the CXF importer reads them.
  const withUv = secret('cred_with_uv');
  const prf = withUv?.length === 32 ? withUv : secret('cred_without_uv');
  const created = Number(entry.createTime);
  return {
    credentialId: credentialId ? bytesToBase64url(credentialId) : null,
    rpId: text(stored.get('rid')) ?? text(entry.rpId) ?? text(entry.domain),
    userHandle: userHandle ? bytesToBase64url(userHandle) : null,
    userName: text(stored.get('un')) ?? entry.userName,
    displayName: text(stored.get('udn')) ?? entry.userDisplayName,
    key,
    counters: [stored.get('cnt')],
    prfSecret: prf ? bytesToBase64url(prf) : null,
    created: Number.isFinite(created) && created > 0 ? created * 1000 : null,
  };
}

/**
 * A Proton Pass login's `passkeys` as site passkeys. Each entry takes its
 * place under the file's cap before its `content` is decoded, so a file of
 * many entries costs no more than the cap allows.
 */
export function protonPasskeysOf(list: readonly unknown[], file: FilePasskeys): SitePasskey[] {
  return list.flatMap((raw) => {
    const passkey = file.add(() => protonPasskeyParts(raw));
    return passkey ? [passkey] : [];
  });
}
