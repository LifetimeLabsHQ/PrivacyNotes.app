/** Cryptographic wire formats for Phone Autofill & Passkeys (iOS & Android),
 *  shared by the web app and the KAT generator (`tools/crypto-kat.mjs` ->
 *  `tests/fixtures/phone-fill-kat.json`). Native Swift (`ios-autofill/Core`) and
 *  Kotlin (`plugins/phone-autofill/android`) pin their code byte for byte to it. */

import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { pbkdf2, pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { base64ToBytes, base64urlToBytesStrict, bytesToBase64, bytesToBase64url, HEX32_KEY } from './crypto.js';
import { isAndroidAppUrl, type CardCopyEntry, type IdentityCopyEntry, type LoginCopyEntry } from './extension.js';
export { isAndroidAppUrl };

const utf8 = new TextEncoder();
const utf8Decoder = new TextDecoder();

export const PHONE_FILL_MAGIC = new Uint8Array([0x50, 0x4e, 0x46, 0x43]); // "PNFC"
export const PHONE_FILL_VERSION = 1;
export const PHONE_FILL_PAD = 4096;
export const PHONE_FILL_MAX_ITEMS = 5000;
export const PHONE_FILL_MAX_BYTES = 8 * 1024 * 1024;
export const PHONE_FILL_PBKDF2_ITERATIONS = 600_000;
export const PHONE_FILL_PIN_SALT_BYTES = 16;
export const PHONE_FILL_PASSCODE_SALT_BYTES = 24;

export const PHONE_FILL_APP_KEY_INFO = 'privacynotes-phone-fill-app-key-v1';
export const PHONE_FILL_APP_WRAP_INFO = 'privacynotes-phone-fill-app-v1';
export const PHONE_FILL_SECRET_WRAP_INFO = 'privacynotes-phone-fill-secret-v1';
export const PHONE_FILL_PROOF_INFO = 'privacynotes-phone-loginedit-proof-v1';

export type PhoneFillSecretKind = 'pin' | 'passcode';

export interface PhoneFillAliasConfig {
  style: 'plus' | 'catchall';
  email: string;
  domain: string;
  useSite: boolean;
  random: boolean;
}

export interface PhoneFillCopyPayload {
  v: 1;
  account: string;
  updatedAt: number;
  spaces?: import('./extension.js').AutofillSpace[];
  items: LoginCopyEntry[];
  cards?: CardCopyEntry[];
  identities?: IdentityCopyEntry[];
  aliasConfig?: PhoneFillAliasConfig;
}

export interface AppWrapEnvelope {
  v: 1;
  account: string;
  keyEpoch: number;
  hkdfSalt: string;
  peerPub?: string;
  nonce: string;
  ct: string;
}

export interface SecretWrapEnvelope {
  v: 1;
  account: string;
  secretKind: PhoneFillSecretKind;
  iterations: number;
  pbkdf2Salt: string;
  hkdfSalt: string;
  peerPub?: string;
  nonce: string;
  ct: string;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function normAccount(account: string): string {
  const lower = account.toLowerCase();
  if (!HEX32_KEY.test(lower)) throw new Error('phone fill account id malformed');
  return lower;
}

/** AAD for `fill-copy.bin` or `pending.bin`. */
export function fillCopyAad(account: string, kind: 'copy' | 'pending' = 'copy'): Uint8Array {
  const acct = normAccount(account);
  const prefix = kind === 'pending' ? 'privacynotes-phone-fill-pending' : 'privacynotes-phone-fill';
  return utf8.encode(`${prefix}:v1:${acct}`);
}

/** AAD for `app.wrap` (binds both account and keyEpoch). */
export function fillAppWrapAad(account: string, keyEpoch: number): Uint8Array {
  if (!Number.isSafeInteger(keyEpoch) || keyEpoch < 1) throw new Error('invalid keyEpoch');
  return utf8.encode(`privacynotes-phone-fill-app:v1:${normAccount(account)}:${keyEpoch}`);
}

/** AAD for `secret.wrap`. */
export function fillSecretWrapAad(account: string): Uint8Array {
  return utf8.encode(`privacynotes-phone-fill-secret:v1:${normAccount(account)}`);
}

/**
 * Derive the JS-only subkey for `app.wrap` from `localDataKey`.
 * Raw `localDataKey` never crosses Tauri IPC into native code.
 */
export function deriveFillAppSubkey(localDataKey: Uint8Array): Uint8Array {
  if (localDataKey.length !== 32) throw new Error('localDataKey must be 32 bytes');
  return hkdf(sha256, localDataKey, undefined, utf8.encode(PHONE_FILL_APP_KEY_INFO), 32);
}

/** Derive the 32-byte AES-256-GCM wrapping key for `app.wrap`. */
export function deriveFillAppWrapKey(
  fillAppSubkey: Uint8Array,
  deviceDApp: Uint8Array,
  hkdfSalt: Uint8Array,
): Uint8Array {
  if (fillAppSubkey.length !== 32 || deviceDApp.length !== 32 || hkdfSalt.length !== 32) {
    throw new Error('app wrap key inputs must be 32 bytes');
  }
  return hkdf(sha256, concatBytes(fillAppSubkey, deviceDApp), hkdfSalt, utf8.encode(PHONE_FILL_APP_WRAP_INFO), 32);
}

/**
 * Derive the 32-byte AES-256-GCM wrapping key for `secret.wrap` synchronously.
 * Uses Unicode NFC with NO trim to match `secretKind.ts:45-47`.
 */
export function deriveFillSecretWrapKey(
  secret: string,
  pbkdf2Salt: Uint8Array,
  iterations: number,
  deviceDSec: Uint8Array,
  hkdfSalt: Uint8Array,
): Uint8Array {
  if (deviceDSec.length !== 32 || hkdfSalt.length !== 32) {
    throw new Error('secret wrap key inputs must be 32 bytes');
  }
  if (!Number.isSafeInteger(iterations) || iterations < 100_000) {
    throw new Error('invalid pbkdf2 iterations');
  }
  const secretKey = pbkdf2(sha256, utf8.encode(secret.normalize('NFC')), pbkdf2Salt, { c: iterations, dkLen: 32 });
  try {
    return hkdf(sha256, concatBytes(secretKey, deviceDSec), hkdfSalt, utf8.encode(PHONE_FILL_SECRET_WRAP_INFO), 32);
  } finally {
    secretKey.fill(0);
  }
}

/** Async variant of `deriveFillSecretWrapKey` (uses WebCrypto PBKDF2 when available). */
export async function deriveFillSecretWrapKeyAsync(
  secret: string,
  pbkdf2Salt: Uint8Array,
  iterations: number,
  deviceDSec: Uint8Array,
  hkdfSalt: Uint8Array,
): Promise<Uint8Array> {
  if (deviceDSec.length !== 32 || hkdfSalt.length !== 32) {
    throw new Error('secret wrap key inputs must be 32 bytes');
  }
  if (!Number.isSafeInteger(iterations) || iterations < 100_000) {
    throw new Error('invalid pbkdf2 iterations');
  }
  const passBytes = utf8.encode(secret.normalize('NFC'));
  let secretKey: Uint8Array;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const key = await crypto.subtle.importKey('raw', passBytes, 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: pbkdf2Salt as BufferSource, iterations, hash: 'SHA-256' },
      key,
      256,
    );
    secretKey = new Uint8Array(bits);
  } else {
    secretKey = await pbkdf2Async(sha256, passBytes, pbkdf2Salt, { c: iterations, dkLen: 32 });
  }
  try {
    return hkdf(sha256, concatBytes(secretKey, deviceDSec), hkdfSalt, utf8.encode(PHONE_FILL_SECRET_WRAP_INFO), 32);
  } finally {
    secretKey.fill(0);
  }
}

/** Pad UTF-8 JSON with ASCII spaces (0x20) to the next 4 KiB multiple. */
export function padFillCopyJson(value: unknown): Uint8Array {
  const body = utf8.encode(JSON.stringify(value));
  const paddedLen = Math.max(PHONE_FILL_PAD, Math.ceil(body.length / PHONE_FILL_PAD) * PHONE_FILL_PAD);
  if (paddedLen > PHONE_FILL_MAX_BYTES) {
    throw new Error(`phone fill copy exceeds ${PHONE_FILL_MAX_BYTES} byte cap`);
  }
  const out = new Uint8Array(paddedLen).fill(0x20);
  out.set(body);
  return out;
}

/**
 * Seal a `fill-copy.bin` or `pending.bin` payload under Fill Key `F`.
 * Binary layout: magic "PNFC" (4B) || version 0x01 (1B) || nonce (12B) || AES-256-GCM(ct || tag).
 */
export function sealFillCopy(
  payload: PhoneFillCopyPayload,
  fillKey: Uint8Array,
  account: string,
  kind: 'copy' | 'pending' = 'copy',
  nonce?: Uint8Array,
): Uint8Array {
  if (fillKey.length !== 32) throw new Error('fillKey must be 32 bytes');
  const totalItems = payload.items.length + (payload.cards?.length ?? 0) + (payload.identities?.length ?? 0);
  if (totalItems > PHONE_FILL_MAX_ITEMS) {
    throw new Error(`phone fill copy exceeds ${PHONE_FILL_MAX_ITEMS} items`);
  }
  const acct = normAccount(account);
  const iv = nonce ?? randomBytes(12);
  if (iv.length !== 12) throw new Error('AES-GCM nonce must be 12 bytes');
  const plain = padFillCopyJson({ ...payload, account: acct });
  const aad = fillCopyAad(acct, kind);
  const ct = gcm(fillKey, iv, aad).encrypt(plain);
  plain.fill(0);
  const out = new Uint8Array(4 + 1 + 12 + ct.length);
  out.set(PHONE_FILL_MAGIC, 0);
  out[4] = PHONE_FILL_VERSION;
  out.set(iv, 5);
  out.set(ct, 17);
  return out;
}

/** Open and authenticate a `fill-copy.bin` or `pending.bin` envelope. */
export function openFillCopy(
  bytes: Uint8Array,
  fillKey: Uint8Array,
  account: string,
  kind: 'copy' | 'pending' = 'copy',
): PhoneFillCopyPayload {
  if (fillKey.length !== 32) throw new Error('fillKey must be 32 bytes');
  if (bytes.length < 4 + 1 + 12 + 16) throw new Error('phone fill copy too short');
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== PHONE_FILL_MAGIC[i]) throw new Error('phone fill copy magic mismatch');
  }
  if (bytes[4] !== PHONE_FILL_VERSION) throw new Error('phone fill copy version unknown');
  const acct = normAccount(account);
  const iv = bytes.subarray(5, 17);
  const ct = bytes.subarray(17);
  const plain = gcm(fillKey, iv, fillCopyAad(acct, kind)).decrypt(ct);
  try {
    const parsed = JSON.parse(utf8Decoder.decode(plain)) as PhoneFillCopyPayload;
    if (!parsed || typeof parsed !== 'object' || parsed.v !== 1 || parsed.account !== acct || !Array.isArray(parsed.items)) {
      throw new Error('phone fill copy shape invalid');
    }
    return parsed;
  } finally {
    plain.fill(0);
  }
}

/** Seal Fill Key `F` into `app.wrap` (JS only; `fillAppSubkey` never leaves JS). */
export function sealAppWrap(
  fillKey: Uint8Array,
  opts: {
    account: string;
    keyEpoch: number;
    fillAppSubkey: Uint8Array;
    deviceDApp: Uint8Array;
    peerPub?: string;
    hkdfSalt?: Uint8Array;
    nonce?: Uint8Array;
  },
): AppWrapEnvelope {
  if (fillKey.length !== 32) throw new Error('fillKey must be 32 bytes');
  if (!Number.isSafeInteger(opts.keyEpoch) || opts.keyEpoch < 1) throw new Error('invalid keyEpoch');
  const acct = normAccount(opts.account);
  const hkdfSalt = opts.hkdfSalt ?? randomBytes(32);
  const iv = opts.nonce ?? randomBytes(12);
  const wrapKey = deriveFillAppWrapKey(opts.fillAppSubkey, opts.deviceDApp, hkdfSalt);
  try {
    const ct = gcm(wrapKey, iv, fillAppWrapAad(acct, opts.keyEpoch)).encrypt(fillKey);
    return {
      v: 1,
      account: acct,
      keyEpoch: opts.keyEpoch,
      hkdfSalt: bytesToBase64(hkdfSalt),
      ...(opts.peerPub ? { peerPub: opts.peerPub } : {}),
      nonce: bytesToBase64(iv),
      ct: bytesToBase64(ct),
    };
  } finally {
    wrapKey.fill(0);
  }
}

/** Open `app.wrap` in JS to recover Fill Key `F`. */
export function openAppWrap(
  wrap: AppWrapEnvelope,
  opts: { account: string; fillAppSubkey: Uint8Array; deviceDApp: Uint8Array },
): Uint8Array {
  const acct = normAccount(opts.account);
  if (!wrap || wrap.v !== 1 || wrap.account !== acct) throw new Error('app.wrap account mismatch');
  if (!Number.isSafeInteger(wrap.keyEpoch) || wrap.keyEpoch < 1) throw new Error('app.wrap keyEpoch invalid');
  const hkdfSalt = base64ToBytes(wrap.hkdfSalt);
  const iv = base64ToBytes(wrap.nonce);
  const ct = base64ToBytes(wrap.ct);
  if (hkdfSalt.length !== 32 || iv.length !== 12 || ct.length !== 32 + 16) {
    throw new Error('app.wrap field length invalid');
  }
  const wrapKey = deriveFillAppWrapKey(opts.fillAppSubkey, opts.deviceDApp, hkdfSalt);
  try {
    const f = gcm(wrapKey, iv, fillAppWrapAad(acct, wrap.keyEpoch)).decrypt(ct);
    if (f.length !== 32) {
      f.fill(0);
      throw new Error('app.wrap payload length invalid');
    }
    return f;
  } finally {
    wrapKey.fill(0);
  }
}

/** Seal Fill Key `F` into `secret.wrap` (used by KATs & cross-platform tests; native builds this in Swift/Kotlin). */
export function sealSecretWrap(
  fillKey: Uint8Array,
  opts: {
    account: string;
    secret: string;
    secretKind: PhoneFillSecretKind;
    iterations?: number;
    deviceDSec: Uint8Array;
    peerPub?: string;
    pbkdf2Salt?: Uint8Array;
    hkdfSalt?: Uint8Array;
    nonce?: Uint8Array;
  },
): SecretWrapEnvelope {
  if (fillKey.length !== 32) throw new Error('fillKey must be 32 bytes');
  const acct = normAccount(opts.account);
  const iterations = opts.iterations ?? PHONE_FILL_PBKDF2_ITERATIONS;
  const saltLen = opts.secretKind === 'passcode' ? PHONE_FILL_PASSCODE_SALT_BYTES : PHONE_FILL_PIN_SALT_BYTES;
  const pbkdf2Salt = opts.pbkdf2Salt ?? randomBytes(saltLen);
  const hkdfSalt = opts.hkdfSalt ?? randomBytes(32);
  const iv = opts.nonce ?? randomBytes(12);
  const wrapKey = deriveFillSecretWrapKey(opts.secret, pbkdf2Salt, iterations, opts.deviceDSec, hkdfSalt);
  try {
    const ct = gcm(wrapKey, iv, fillSecretWrapAad(acct)).encrypt(fillKey);
    return {
      v: 1,
      account: acct,
      secretKind: opts.secretKind,
      iterations,
      pbkdf2Salt: bytesToBase64(pbkdf2Salt),
      hkdfSalt: bytesToBase64(hkdfSalt),
      ...(opts.peerPub ? { peerPub: opts.peerPub } : {}),
      nonce: bytesToBase64(iv),
      ct: bytesToBase64(ct),
    };
  } finally {
    wrapKey.fill(0);
  }
}

/** Open `secret.wrap` to recover Fill Key `F`. */
export function openSecretWrap(
  wrap: SecretWrapEnvelope,
  opts: { account: string; secret: string; deviceDSec: Uint8Array },
): Uint8Array {
  const acct = normAccount(opts.account);
  if (!wrap || wrap.v !== 1 || wrap.account !== acct) throw new Error('secret.wrap account mismatch');
  const pbkdf2Salt = base64ToBytes(wrap.pbkdf2Salt);
  const hkdfSalt = base64ToBytes(wrap.hkdfSalt);
  const iv = base64ToBytes(wrap.nonce);
  const ct = base64ToBytes(wrap.ct);
  if (hkdfSalt.length !== 32 || iv.length !== 12 || ct.length !== 32 + 16) {
    throw new Error('secret.wrap field length invalid');
  }
  const wrapKey = deriveFillSecretWrapKey(opts.secret, pbkdf2Salt, wrap.iterations, opts.deviceDSec, hkdfSalt);
  try {
    const f = gcm(wrapKey, iv, fillSecretWrapAad(acct)).decrypt(ct);
    if (f.length !== 32) {
      f.fill(0);
      throw new Error('secret.wrap payload length invalid');
    }
    return f;
  } finally {
    wrapKey.fill(0);
  }
}

/**
 * Deterministic canonical JSON (sorted object keys by code-unit order, no whitespace,
 * no `/` escaping, omits `undefined`). Identical across TypeScript, Swift, and Kotlin
 * for binding the `phoneProof` payload digest.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') return JSON.stringify(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  throw new Error(`unsupported canonical JSON value type: ${typeof value}`);
}

function editProofKey(fillKey: Uint8Array) {
  if (fillKey.length !== 32) throw new Error('fillKey must be 32 bytes');
  return hkdf(sha256, fillKey, undefined, utf8.encode(PHONE_FILL_PROOF_INFO), 32);
}

function editProofMessage(account: string, rowId: string, itemId: string, payload: Record<string, unknown>) {
  const acct = normAccount(account);
  const withoutProof: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (k !== 'phoneProof' && v !== undefined) withoutProof[k] = v;
  }
  const digest = sha256(utf8.encode(canonicalJson(withoutProof)));
  return concatBytes(utf8.encode(`${acct}|${rowId}|${itemId}|`), digest);
}

/** Only verification survives voluntary disable. This handle cannot sign edits or open the offline copy. */
export async function phoneEditVerifier(fillKey: Uint8Array): Promise<CryptoKey> {
  const key = editProofKey(fillKey);
  try {
    return await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  } finally {
    key.fill(0);
  }
}

export async function verifyPendingPhoneEdit(
  verifier: CryptoKey, proof: string, account: string, rowId: string, itemId: string, payload: Record<string, unknown>,
): Promise<boolean> {
  const mac = base64urlToBytesStrict(proof, 43);
  if (mac?.length !== 32) return false;
  const message = editProofMessage(account, rowId, itemId, payload);
  return crypto.subtle.verify('HMAC', verifier, new Uint8Array(mac), new Uint8Array(message));
}

/**
 * Compute the `F`-keyed `phoneProof` authenticating a local `loginedit` outbox row.
 * Prevents a compromised sibling extension sharing `group.app.privacynotes` (such as
 * `ShareExtension`) from forging or modifying edits against existing Vault logins.
 */
export function phoneLoginEditProof(
  fillKey: Uint8Array,
  account: string,
  rowId: string,
  itemId: string,
  payload: Record<string, unknown>,
): string {
  const macKey = editProofKey(fillKey);
  try {
    const msg = editProofMessage(account, rowId, itemId, payload);
    return bytesToBase64url(hmac(sha256, macKey, msg));
  } finally {
    macKey.fill(0);
  }
}

/** Verify a `loginedit` row's `phoneProof` in constant time. */
export function phoneLoginEditProofOk(
  mac: string,
  fillKey: Uint8Array,
  account: string,
  rowId: string,
  itemId: string,
  payload: Record<string, unknown>,
): boolean {
  if (typeof mac !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(mac)) return false;
  const expected = phoneLoginEditProof(fillKey, account, rowId, itemId, payload);
  if (mac.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= mac.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}
