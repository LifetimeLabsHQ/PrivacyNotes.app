import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '../crypto.js';
import { encodeBase32 } from '../totp.js';

// ------------------------------------------------------------------
// The pairing code
// ------------------------------------------------------------------

export interface PairingCode {
  /** One-time secret the server burns on redemption. */
  secret: Uint8Array;
  inboxPublic: Uint8Array;
  /** The browser's half of the logins key; null when logins are off. */
  kext: Uint8Array | null;
  /**
   * A version 2 code: the connection's own sender seed, and the hash of the
   * account's ML-KEM public key, which the redeem answer must match. Absent
   * for a version 1 code.
   */
  signed?: { kemHash: Uint8Array; seed: Uint8Array };
}

export const PAIRING_SECRET_BYTES = 16;
const PAIRING_VERSION = 1;
const PAIRING_PREFIX = 'pnx1-';
const SIGNED_PAIRING_VERSION = 2;
const SIGNED_PAIRING_PREFIX = 'pnx2-';
// Crockford base32: no I, L, O or U, so a code survives being read aloud.
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Strict: only the one spelling encodeBase32() writes decodes, so a character
 *  added to a code or a changed spare bit is refused, not ignored. */
function unbase32(text: string, bytes: number): Uint8Array | null {
  if (text.length !== Math.ceil((bytes * 8) / 5)) return null;
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of text) {
    const v = B32.indexOf(ch === 'O' ? '0' : ch === 'I' || ch === 'L' ? '1' : ch);
    if (v < 0) return null;
    acc = ((acc << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((acc >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if ((acc & ((1 << bits) - 1)) !== 0) return null;
  return Uint8Array.from(out);
}

function pairingCheck(body: Uint8Array): Uint8Array {
  const tagged = new Uint8Array(body.length + 1);
  tagged[0] = 0x70;
  tagged.set(body, 1);
  return sha256(tagged).subarray(0, 4);
}

/** The code the app shows once: the prefix, then groups of four. A code with
 *  `signed` is version 2: `pnx2-`, the hash and the seed after the inbox key. */
export function encodePairingCode(code: PairingCode): string {
  if (code.signed && (code.signed.kemHash.length !== 32 || code.signed.seed.length !== 32)) throw new Error('a version 2 code carries 32-byte values');
  const version = code.signed ? SIGNED_PAIRING_VERSION : PAIRING_VERSION;
  const parts = [
    Uint8Array.of(version), code.secret, code.inboxPublic,
    ...(code.signed ? [code.signed.kemHash, code.signed.seed] : []),
    ...(code.kext ? [code.kext] : []),
  ];
  const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    body.set(p, at);
    at += p.length;
  }
  const full = new Uint8Array(body.length + 4);
  full.set(body);
  full.set(pairingCheck(body), body.length);
  return (code.signed ? SIGNED_PAIRING_PREFIX : PAIRING_PREFIX) + (encodeBase32(full, B32).match(/.{1,4}/g) ?? []).join(' ');
}

/** The code as pasted, or null when it is not a whole, unaltered code. Case,
 *  spaces, hyphens and the look-alike letters are forgiven. Reads version 1
 *  and version 2; the version byte must match the code's length. */
export function decodePairingCode(text: string): PairingCode | null {
  let s = text.trim().toUpperCase();
  for (const prefix of [PAIRING_PREFIX, SIGNED_PAIRING_PREFIX]) {
    if (s.startsWith(prefix.toUpperCase())) s = s.slice(prefix.length);
  }
  const compact = s.replace(/[\s-]+/g, '');
  const head = 1 + PAIRING_SECRET_BYTES + 32;
  const shapes = [
    { version: PAIRING_VERSION, signed: false, kext: true },
    { version: PAIRING_VERSION, signed: false, kext: false },
    { version: SIGNED_PAIRING_VERSION, signed: true, kext: true },
    { version: SIGNED_PAIRING_VERSION, signed: true, kext: false },
  ];
  for (const shape of shapes) {
    const size = head + (shape.signed ? 64 : 0) + (shape.kext ? 32 : 0) + 4;
    const full = unbase32(compact, size);
    if (!full) continue;
    const body = full.subarray(0, full.length - 4);
    const check = pairingCheck(body);
    const given = full.subarray(full.length - 4);
    if (check.some((b, i) => b !== given[i])) return null;
    if (body[0] !== shape.version) return null;
    const secret = body.slice(1, 1 + PAIRING_SECRET_BYTES);
    const inboxPublic = body.slice(1 + PAIRING_SECRET_BYTES, head);
    const rest = head + (shape.signed ? 64 : 0);
    const kext = shape.kext ? body.slice(rest, rest + 32) : null;
    if (!shape.signed) return { secret, inboxPublic, kext };
    return { secret, inboxPublic, kext, signed: { kemHash: body.slice(head, head + 32), seed: body.slice(head + 32, head + 64) } };
  }
  return null;
}

/** sha256 as lower-case hex: how the server stores a pairing secret, an
 *  extension token and a pull ticket, none of which it keeps in the clear. */
export function hashHex(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}
