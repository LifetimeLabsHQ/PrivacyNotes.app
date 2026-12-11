import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { base64ToBytes, bytesToBase64url, bytesToHex } from '../crypto.js';
import { uuidFromMac } from './inboxCrypto.js';
import type { VaultEditKind } from './inboxCrypto.js';

const utf8 = new TextEncoder();

// ------------------------------------------------------------------
// The logins key P
// ------------------------------------------------------------------

/** Wraps P in the synced settings: an HKDF branch of the content key, so P is
 *  never a plain field of the settings or of their local cache. */
export function deriveLoginsWrapKey(contentKey: Uint8Array): Uint8Array {
  return hkdf(sha256, contentKey, undefined, utf8.encode('privacynotes-ext-logins-wrap-v1'), 32);
}

/** Keys the ids of the logins copy, so the server cannot match a copy row to
 *  the vault row it mirrors. */
export function deriveLoginsIdKey(contentKey: Uint8Array): Uint8Array {
  return hkdf(sha256, contentKey, undefined, utf8.encode('privacynotes-ext-logins-id-v1'), 32);
}

/** The copy row id of one vault item. */
export function loginsRowId(idKey: Uint8Array, itemId: string): string {
  return uuidFromMac(hmac(sha256, idKey, utf8.encode(itemId)));
}

/**
 * Proves an unlocked extension made a `loginedit` row for an existing login. The stored token
 * alone cannot make it, so a row without a valid proof never changes a login that exists; the
 * app makes a new login from it instead. The seal hides the proof from the server.
 */
export function loginEditProof(p: Uint8Array, account: string, rowId: string, item: string): string {
  const key = hkdf(sha256, p, undefined, utf8.encode('privacynotes-ext-loginedit-proof-v1'), 32);
  return bytesToBase64url(hmac(sha256, key, utf8.encode(`${account}:${rowId}:${item}`)));
}

/** Whether `mac` is the proof of this row under P, in constant time. */
export function loginEditProofOk(mac: string, p: Uint8Array, account: string, rowId: string, item: string): boolean {
  const want = loginEditProof(p, account, rowId, item);
  if (mac.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= mac.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

/**
 * Proof that an unlocked extension made a vault edit row (`loginedit`, `cardedit`,
 * or `sshedit`) for an existing item. `loginedit` keeps its frozen v1 derivation;
 * `cardedit` and `sshedit` bind the kind into both the HKDF label and MAC input so
 * a proof for one vault kind never verifies under another.
 */
export function vaultEditProof(p: Uint8Array, account: string, kind: VaultEditKind, rowId: string, item: string): string {
  if (kind === 'loginedit') return loginEditProof(p, account, rowId, item);
  const key = hkdf(sha256, p, undefined, utf8.encode('privacynotes-ext-vaultedit-proof-v1'), 32);
  return bytesToBase64url(hmac(sha256, key, utf8.encode(`${account}:${kind}:${rowId}:${item}`)));
}

/** Whether `mac` is the proof of this vault edit row under P, in constant time. */
export function vaultEditProofOk(mac: string, p: Uint8Array, account: string, kind: VaultEditKind, rowId: string, item: string): boolean {
  const want = vaultEditProof(p, account, kind, rowId, item);
  if (mac.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= mac.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

function xor32(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length !== 32 || b.length !== 32) throw new Error('logins key halves are 32 bytes');
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = (a[i] as number) ^ (b[i] as number);
  return out;
}

/** A fresh split of P for one extension: Kext goes into the pairing code,
 *  Ksrv to the server. Either half alone is uniformly random. */
export function splitLoginsKey(p: Uint8Array): { kext: Uint8Array; ksrv: Uint8Array } {
  const kext = randomBytes(32);
  return { kext, ksrv: xor32(p, kext) };
}

/** Ksrv for a known Kext: a code's half, or a fresh half a browser sent
 *  (kind `keyhalf`). Never the half a browser held before a key change: the
 *  server's old and new halves would then give P xor P'. */
export function serverHalf(p: Uint8Array, kext: Uint8Array): Uint8Array {
  return xor32(p, kext);
}

/**
 * The server's `half_id` of one browser half, so the browser knows which of
 * its halves a server half belongs to. A hash of 32 random bytes, so it tells
 * the server nothing about the half.
 */
export function browserHalfId(kext: Uint8Array): string {
  if (kext.length !== 32) throw new Error('logins key halves are 32 bytes');
  const tagged = new Uint8Array(kext.length + HALF_ID_LABEL.length);
  tagged.set(HALF_ID_LABEL);
  tagged.set(kext, HALF_ID_LABEL.length);
  return bytesToHex(sha256(tagged).subarray(0, 16));
}
const HALF_ID_LABEL = utf8.encode('privacynotes-ext-half-id-v1:');

/** A fresh browser half (kind `keyhalf`) from a browser that stays after another
 *  was removed. The apps write its server half for the current P, so a removed
 *  browser's old key and the server's halves never give the new P. Sealed to
 *  the inbox key; the token that posted it names the browser. */
export interface InboxKeyHalf {
  v: 1;
  id: string;
  /** Base64 of the 32 bytes. */
  kext: string;
}

/** The shape check of a `keyhalf` payload: the half, or null. */
export function parseInboxKeyHalf(value: unknown, rowId: string): Uint8Array | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== 'object' || v.v !== 1 || v.id !== rowId || typeof v.kext !== 'string') return null;
  if (!/^[A-Za-z0-9+/]{43}=$/.test(v.kext)) return null;
  const kext = base64ToBytes(v.kext);
  return kext.length === 32 ? kext : null;
}

/** P from the two halves. */
export function joinLoginsKey(kext: Uint8Array, ksrv: Uint8Array): Uint8Array {
  return xor32(kext, ksrv);
}

/** A fresh logins key and the random tag that names it on the server. */
export function newLoginsKey(): { p: Uint8Array; tag: string } {
  return { p: randomBytes(32), tag: bytesToHex(randomBytes(16)) };
}

/** A keyed fingerprint of what an app last wrote to one copy row, so it can
 *  skip an unchanged login without keeping a plain hash of a password. */
export function loginsFingerprint(idKey: Uint8Array, text: string): string {
  return bytesToHex(hmac(sha256, idKey, utf8.encode(`fp:${text}`)).subarray(0, 16));
}

/** What a copy row is bound to: a row moved to another account or id fails.
 *  The label keeps "login" from version 1: the rows already on the server are
 *  bound to it, and the entry's own `v` and `kind` say what the row is. */
export function loginsCopyAad(account: string, rowId: string): string {
  return `privacynotes-ext-login-v1:${account}:${rowId}`;
}
