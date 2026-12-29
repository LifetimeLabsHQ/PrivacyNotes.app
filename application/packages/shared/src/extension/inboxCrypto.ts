import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { base64ToBytes, bytesToBase64, bytesToHex } from '../crypto.js';

const utf8 = new TextEncoder();

// ------------------------------------------------------------------
// The inbox
// ------------------------------------------------------------------

export interface InboxKeyPair {
  secretKey: Uint8Array;
  publicKey: Uint8Array;
}

/** The account's inbox pair, the same on every app of the account. */
export function deriveInboxKeyPair(seed: Uint8Array): InboxKeyPair {
  const secretKey = hkdf(sha256, seed, undefined, utf8.encode('privacynotes-clip-inbox-v1'), 32);
  return { secretKey, publicKey: x25519.getPublicKey(secretKey) };
}

/** The row kinds the inbox carries; a reader leaves any other kind alone. The `*edit` kinds change an existing
 *  vault item. `loginplus` and `logineditplus` carry the extended login fields (`extraUrls`/`setExtraUrls`,
 *  `fields`/`addFields`, `pinned`, `pinProtected`), so older apps leave them waiting instead of dropping fields. */
export type InboxKind =
  | 'clip'
  | 'picture'
  | 'tabs'
  | 'spacefill'
  | 'login'
  | 'loginplus'
  | 'note'
  | 'loginedit'
  | 'logineditplus'
  | 'card'
  | 'cardedit'
  | 'ssh'
  | 'sshedit'
  | 'identity'
  | 'identityedit'
  | 'custom'
  | 'customedit'
  | 'keyhalf';
export type VaultEditKind = 'loginedit' | 'logineditplus' | 'cardedit' | 'sshedit' | 'identityedit' | 'customedit';
const EDIT_INBOX_KINDS: ReadonlySet<string> = new Set<VaultEditKind>(['loginedit', 'logineditplus', 'cardedit', 'sshedit', 'identityedit', 'customedit']);

export const INBOX_VERSION = 1;
/**
 * A vault edit row is sealed as version 2. An app that reads only version 1 leaves it for a newer app, so it never
 * applies an edit, and `clip-inbox` refuses a version 1 edit row, so a stolen token cannot post one an old app would
 * apply. A newer app still opens a version 1 `loginedit` row (from a development build) and checks its proof.
 */
export const LOGINEDIT_INBOX_VERSION = 2;

/** The version a row of `kind` is sealed as. */
function sealVersion(kind: InboxKind): number {
  return kind === 'spacefill' || EDIT_INBOX_KINDS.has(kind) ? LOGINEDIT_INBOX_VERSION : INBOX_VERSION;
}

/**
 * The signed row (inboxSigned.ts): the hybrid X25519 and ML-KEM-768 seal with
 * the sender's signature inside, for every kind. Byte 3, because byte 2 is the
 * legacy `loginedit` row. An app before the reader leaves it for a newer app.
 */
export const SIGNED_INBOX_VERSION = 3;

/** True when this app opens a row of `kind` sealed as `version`; any other row
 *  waits for a newer app. A signed row opens only through inboxSigned.ts. */
export function inboxVersionKnown(kind: string, version: number | null): boolean {
  if (kind === 'spacefill') return version === LOGINEDIT_INBOX_VERSION || version === SIGNED_INBOX_VERSION;
  return version === INBOX_VERSION || version === SIGNED_INBOX_VERSION || (EDIT_INBOX_KINDS.has(kind) && version === LOGINEDIT_INBOX_VERSION);
}

/** What a sealed row is bound to: a ciphertext moved to another account, id
 *  or kind fails to open. */
export interface InboxContext {
  /**
   * The account id, hex: the public key of the account's FIRST phrase. Never
   * the signing key of the phrase in use, which a phrase change replaces;
   * bound to it, every inbox row would fail to open after the change.
   */
  account: string;
  /** The row id, a uuid the sealer chose. */
  id: string;
  kind: InboxKind;
}

export const INBOX_PAD = 4096;

function inboxAad(version: number, ctx: InboxContext, epk: Uint8Array): Uint8Array {
  const head = utf8.encode(`privacynotes-inbox:v${version}:${ctx.account}:${ctx.kind}:${ctx.id}:`);
  const out = new Uint8Array(head.length + epk.length);
  out.set(head);
  out.set(epk, head.length);
  return out;
}

function sealKey(shared: Uint8Array, epk: Uint8Array, inboxPublic: Uint8Array): Uint8Array {
  const salt = new Uint8Array(64);
  salt.set(epk);
  salt.set(inboxPublic, 32);
  return hkdf(sha256, shared, salt, utf8.encode('privacynotes-clip-seal-v1'), 32);
}

/** JSON in, padded with spaces to the next 4 KiB, so a row's length says
 *  little about its content. JSON.parse ignores the padding. */
export function padInboxJson(value: unknown): Uint8Array {
  const body = utf8.encode(JSON.stringify(value));
  const size = Math.ceil((body.length + 1) / INBOX_PAD) * INBOX_PAD;
  const out = new Uint8Array(size).fill(0x20);
  out.set(body);
  return out;
}

/**
 * Seal bytes to the inbox public key: a fresh X25519 pair per row, HKDF over
 * the shared secret, XChaCha20-Poly1305. The row is base64 of
 * version(1) || epk(32) || nonce(24) || ciphertext; the version is 1, or 2
 * for a vault edit row.
 */
export function sealInbox(plaintext: Uint8Array, inboxPublic: Uint8Array, ctx: InboxContext): string {
  const esk = randomBytes(32);
  const epk = x25519.getPublicKey(esk);
  const key = sealKey(x25519.getSharedSecret(esk, inboxPublic), epk, inboxPublic);
  const nonce = randomBytes(24);
  const version = sealVersion(ctx.kind);
  const ct = xchacha20poly1305(key, nonce, inboxAad(version, ctx, epk)).encrypt(plaintext);
  const out = new Uint8Array(1 + 32 + 24 + ct.length);
  out[0] = version;
  out.set(epk, 1);
  out.set(nonce, 33);
  out.set(ct, 57);
  return bytesToBase64(out);
}

/** Inverse of sealInbox. Throws on another version, a wrong key, a tamper or
 *  a row that is not bound to `ctx`. */
export function openInbox(payload: string, inboxSecret: Uint8Array, ctx: InboxContext): Uint8Array {
  const raw = base64ToBytes(payload);
  if (raw.length < 1 + 32 + 24 + 16) throw new Error('inbox row too short');
  const version = raw[0] as number;
  if (version === SIGNED_INBOX_VERSION || !inboxVersionKnown(ctx.kind, version)) throw new Error('inbox row version unknown');
  const epk = raw.subarray(1, 33);
  const nonce = raw.subarray(33, 57);
  const inboxPublic = x25519.getPublicKey(inboxSecret);
  const key = sealKey(x25519.getSharedSecret(inboxSecret, epk), epk, inboxPublic);
  return xchacha20poly1305(key, nonce, inboxAad(version, ctx, epk)).decrypt(raw.subarray(57));
}

/** The version byte of a sealed row, or null when it is not one, so a reader
 *  can leave a newer row for a newer app instead of discarding it. */
export function inboxRowVersion(payload: string): number | null {
  try {
    const raw = base64ToBytes(payload.slice(0, 4));
    return raw.length ? (raw[0] as number) : null;
  } catch {
    return null;
  }
}

/** A uuid (version 8, RFC 9562) from 16 bytes of a MAC. */
export function uuidFromMac(mac: Uint8Array): string {
  const b = Uint8Array.from(mac.subarray(0, 16));
  b[6] = ((b[6] as number) & 0x0f) | 0x80;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  const h = bytesToHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * The item an inbox row becomes: two apps adopting one row create one item; only the account's apps compute the id.
 * The server can tell it apart: a version-8 uuid where an app note has version 4, and the app asks which of these ids
 * are tombstones right after listing the inbox. With the row's plain `kind` it sees which notes came through the inbox
 * and of what kind; it reads none. The version stays 8: server ids are bound to it; apps derive one id per row.
 */
export function inboxItemId(inboxSecret: Uint8Array, rowId: string): string {
  const idKey = hkdf(sha256, inboxSecret, undefined, utf8.encode('privacynotes-clip-item-id-v1'), 32);
  return uuidFromMac(hmac(sha256, idKey, utf8.encode(rowId)));
}

/** Deterministic item id for the `index`-th bookmark inside a `tabs` batch row,
 *  so two apps adopting the same batch create one bookmark per tab. */
export function inboxTabItemId(inboxSecret: Uint8Array, rowId: string, index: number): string {
  const idKey = hkdf(sha256, inboxSecret, undefined, utf8.encode('privacynotes-clip-item-id-v1'), 32);
  return uuidFromMac(hmac(sha256, idKey, utf8.encode(`${rowId}:${index}`)));
}
