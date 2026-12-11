/**
 * TOTP (RFC 6238) generation, built on RFC 4226 HOTP with a time-derived
 * counter. Used for the vault's "authenticator key" field: we parse whatever
 * a password manager export hands us (bare base32 secret or an otpauth://
 * URI) and generate the rotating code client-side, same as the vault app.
 */

import { hmac } from '@noble/hashes/hmac.js';
import { sha1 } from '@noble/hashes/legacy.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { hexOfBytes } from './digest.js';

export interface TotpParams {
  secret: Uint8Array;
  digits: number;
  period: number;
  algorithm: 'SHA1' | 'SHA256' | 'SHA512';
}

export interface ParsedTotpUri {
  params: TotpParams;
  /** Service/site name from `?issuer=` or the `<issuer>:<account>` label prefix. */
  issuer: string;
  /** Account/email/username from the label suffix (after `:`) or bare label. */
  account: string;
  /** Clean canonical `otpauth://totp/...` URI (or normalized Base32 secret when scanned bare). */
  uri: string;
}

export type TotpScanResult =
  | { ok: true; value: ParsedTotpUri }
  | { ok: false; reason: 'hotp_unsupported' | 'migration_unsupported' | 'invalid' };

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const MAX_TOTP_SCAN_LEN = 2048;
const MAX_TOTP_URI_LEN = 1024;
// eslint-disable-next-line no-control-regex -- strip ASCII control characters from TOTP URI
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

function normalizeBase32(raw: string): string {
  const s = raw.toUpperCase().replace(/[\s-]/g, '');
  // Trailing padding by index: `/=+$/` backtracks on a long run of `=` (CodeQL js/polynomial-redos).
  let end = s.length;
  while (end > 0 && s[end - 1] === '=') end--;
  return s.slice(0, end);
}

function decodeBase32(raw: string): Uint8Array | null {
  const normalized = normalizeBase32(raw);
  if (normalized.length < 8) return null;
  for (const ch of normalized) {
    if (!BASE32_ALPHABET.includes(ch)) return null;
  }
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of normalized) {
    buffer = (buffer << 5) | BASE32_ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

/**
 * Base32 of these bytes without padding: RFC 4648's upper-case alphabet, or
 * another 32-character one (the pairing code's Crockford letters).
 */
export function encodeBase32(bytes: Uint8Array, alphabet: string = BASE32_ALPHABET): string {
  let out = '';
  let acc = 0;
  let bits = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(acc >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(acc << (5 - bits)) & 31];
  return out;
}

function safeDecodePart(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function cleanLabelText(s: string, maxLen: number): string {
  return s.replace(CONTROL_CHARS, '').trim().slice(0, maxLen);
}

/**
 * Parse a scanned 2FA QR payload (or inbound `otpauth://` deep link) into
 * validated TOTP parameters, issuer/account metadata, and a clean canonical URI.
 */
export function parseTotpScan(raw: string, opts?: { allowBareSecret?: boolean }): TotpScanResult {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_TOTP_SCAN_LEN) return { ok: false, reason: 'invalid' };

  if (/^otpauth-migration:\/\//i.test(trimmed)) {
    return { ok: false, reason: 'migration_unsupported' };
  }

  if (/^otpauth:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return { ok: false, reason: 'invalid' };
    }
    if (url.protocol !== 'otpauth:') return { ok: false, reason: 'invalid' };
    const host = url.host.toLowerCase();
    if (host === 'hotp') return { ok: false, reason: 'hotp_unsupported' };
    if (host !== 'totp') return { ok: false, reason: 'invalid' };

    const params = parseTotpInput(trimmed);
    const secretParam = url.searchParams.get('secret');
    if (!params || !secretParam) return { ok: false, reason: 'invalid' };
    const normalizedSecret = normalizeBase32(secretParam);

    const rawPath = safeDecodePart(url.pathname.replace(/^\/+/, ''));
    const colonIdx = rawPath.indexOf(':');
    const labelIssuer = colonIdx >= 0 ? cleanLabelText(rawPath.slice(0, colonIdx), 120) : '';
    const account = cleanLabelText(colonIdx >= 0 ? rawPath.slice(colonIdx + 1) : rawPath, 200);
    const queryIssuer = cleanLabelText(url.searchParams.get('issuer') ?? '', 120);
    const issuer = queryIssuer || labelIssuer;

    const buildUri = (iss: string, acc: string): string => {
      const label = iss && acc
        ? `${encodeURIComponent(iss)}:${encodeURIComponent(acc)}`
        : encodeURIComponent(acc || iss || 'Account');
      const q = new URLSearchParams();
      q.set('secret', normalizedSecret);
      if (iss) q.set('issuer', iss);
      if (params.algorithm !== 'SHA1') q.set('algorithm', params.algorithm);
      if (params.digits !== 6) q.set('digits', String(params.digits));
      if (params.period !== 30) q.set('period', String(params.period));
      return `otpauth://totp/${label}?${q.toString()}`;
    };

    let uri = buildUri(issuer, account);
    if (uri.length > MAX_TOTP_URI_LEN) {
      uri = buildUri(issuer.slice(0, 48), account.slice(0, 64));
    }
    if (uri.length > MAX_TOTP_URI_LEN) {
      uri = buildUri('', '');
    }
    if (uri.length > MAX_TOTP_URI_LEN || !parseTotpInput(uri)) {
      return { ok: false, reason: 'invalid' };
    }
    return { ok: true, value: { params, issuer, account, uri } };
  }

  if (opts?.allowBareSecret && !/^[a-z]+:\/\//i.test(trimmed)) {
    const params = parseTotpInput(trimmed);
    if (!params) return { ok: false, reason: 'invalid' };
    const uri = normalizeBase32(trimmed);
    if (uri.length > MAX_TOTP_URI_LEN) return { ok: false, reason: 'invalid' };
    return { ok: true, value: { params, issuer: '', account: '', uri } };
  }

  return { ok: false, reason: 'invalid' };
}

function algoFromName(name: string | null): TotpParams['algorithm'] | null {
  if (!name) return 'SHA1';
  const upper = name.toUpperCase();
  if (upper === 'SHA1' || upper === 'SHA256' || upper === 'SHA512') return upper;
  return null;
}

export function parseTotpInput(raw: string): TotpParams | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^otpauth:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return null;
    }
    if (url.protocol !== 'otpauth:' || url.host.toLowerCase() !== 'totp') return null;

    const secretParam = url.searchParams.get('secret');
    if (!secretParam) return null;
    const secret = decodeBase32(secretParam);
    if (!secret) return null;

    const digitsParam = url.searchParams.get('digits');
    const digits = digitsParam ? Number.parseInt(digitsParam, 10) : 6;
    if (!Number.isInteger(digits) || digits < 6 || digits > 8) return null;

    const periodParam = url.searchParams.get('period');
    const period = periodParam ? Number.parseInt(periodParam, 10) : 30;
    if (!Number.isInteger(period) || period < 5 || period > 300) return null;

    const algorithm = algoFromName(url.searchParams.get('algorithm'));
    if (!algorithm) return null;

    return { secret, digits, period, algorithm };
  }

  if (/^[a-z]+:\/\//i.test(trimmed)) return null;

  const secret = decodeBase32(trimmed);
  if (!secret) return null;
  return { secret, digits: 6, period: 30, algorithm: 'SHA1' };
}

function hmacFor(algorithm: TotpParams['algorithm'], key: Uint8Array, msg: Uint8Array): Uint8Array {
  if (algorithm === 'SHA256') return hmac(sha256, key, msg);
  if (algorithm === 'SHA512') return hmac(sha512, key, msg);
  return hmac(sha1, key, msg);
}

export function generateTotpCode(params: TotpParams, nowMs: number): string {
  const counter = Math.floor(Math.floor(nowMs / 1000) / params.period);
  const hi = Math.floor(counter / 2 ** 32);
  const lo = counter >>> 0;
  const counterBytes = new DataView(new ArrayBuffer(8));
  counterBytes.setUint32(0, hi, false);
  counterBytes.setUint32(4, lo, false);

  const digest = hmacFor(params.algorithm, params.secret, new Uint8Array(counterBytes.buffer));

  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);

  const code = binary % 10 ** params.digits;
  return code.toString().padStart(params.digits, '0');
}

export function totpSecondsRemaining(period: number, nowMs: number): number {
  const secs = Math.floor(nowMs / 1000);
  const remainder = secs % period;
  return period - remainder;
}

const utf8 = new TextEncoder();

/** Synchronous SHA-256 hex digest of an inbound `otpauth://` URL for in-memory
 *  replay deduplication without ever keeping the raw secret string around. */
export function totpLinkDigest(raw: string): string {
  return hexOfBytes(sha256(utf8.encode(raw)));
}
