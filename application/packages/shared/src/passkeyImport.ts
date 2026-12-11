/** Key checks for credentials read from another app's file: a P-256 passkey
 *  key in any DER spelling exporters write, and an Ed25519 SSH public key. Its
 *  own entry, `@notes/shared/passkey-import`, never re-exported from the barrel
 *  and off the boot path, so the curve code loads only when a Vault import runs.
 *  `sitePasskey.ts` stays the strict reader; an importer canonicalizes here first. */
import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { equalBytes } from '@noble/curves/utils.js';
import { hexToBytes } from './crypto.js';
import { p256Pkcs8 } from './sitePasskey.js';

// PKCS#8 version 0 and the id-ecPublicKey / prime256v1 AlgorithmIdentifier.
const P256_ALGORITHM = '020100301306072a8648ce3d020106082a8648ce3d030107';
// The ECPrivateKey version and the header of its 32-byte scalar (RFC 5915).
const EC_SCALAR = '0201010420';
// RFC 5915's optional `[0] parameters` (prime256v1 again) and the header of
// its optional `[1] publicKey`, a 65-byte uncompressed point.
const EC_PARAMETERS = hexToBytes('a00a06082a8648ce3d030107');
const EC_POINT = hexToBytes('a144034200');

const SCALAR_BYTES = 32;
const POINT_BYTES = 65;

interface Pkcs8Form {
  head: Uint8Array;
  parameters: boolean;
  point: boolean;
}

// The four spellings by total length: the scalar alone (67), with the curve
// parameters (79), with the public point (138), with both (150).
const P256_FORMS: ReadonlyMap<number, Pkcs8Form> = new Map<number, Pkcs8Form>([
  [67, { head: hexToBytes(`3041${P256_ALGORITHM}04273025${EC_SCALAR}`), parameters: false, point: false }],
  [79, { head: hexToBytes(`304d${P256_ALGORITHM}04333031${EC_SCALAR}`), parameters: true, point: false }],
  [138, { head: hexToBytes(`308187${P256_ALGORITHM}046d306b${EC_SCALAR}`), parameters: false, point: true }],
  [150, { head: hexToBytes(`308193${P256_ALGORITHM}04793077${EC_SCALAR}`), parameters: true, point: true }],
]);

/** The 138-byte PKCS#8 of this scalar, or null when the scalar is out of
 *  range or the file's own public point is not the scalar's. */
function canonicalP256(scalar: Uint8Array, claimedPoint: Uint8Array | null): Uint8Array | null {
  try {
    const point = p256.getPublicKey(scalar, false);
    if (claimedPoint && !equalBytes(point, claimedPoint)) return null;
    return p256Pkcs8(scalar, point);
  } catch {
    return null;
  }
}

/**
 * A P-256 PKCS#8 private key in the one 138-byte spelling `parseSitePasskey`
 * reads, the public point computed from the scalar. Reads only the four
 * spellings above: null for another curve or layout, a scalar outside
 * [1, n - 1], or an embedded public point that is not the scalar's.
 */
export function canonicalizeP256Pkcs8(der: Uint8Array): Uint8Array | null {
  const form = P256_FORMS.get(der.length);
  if (!form) return null;
  let at = form.head.length;
  if (!equalBytes(der.subarray(0, at), form.head)) return null;
  const scalar = der.slice(at, at + SCALAR_BYTES);
  at += SCALAR_BYTES;
  if (form.parameters) {
    if (!equalBytes(der.subarray(at, at + EC_PARAMETERS.length), EC_PARAMETERS)) return null;
    at += EC_PARAMETERS.length;
  }
  let claimed: Uint8Array | null = null;
  if (form.point) {
    if (!equalBytes(der.subarray(at, at + EC_POINT.length), EC_POINT)) return null;
    at += EC_POINT.length;
    claimed = der.subarray(at, at + POINT_BYTES);
    at += POINT_BYTES;
  }
  return at === der.length ? canonicalP256(scalar, claimed) : null;
}

/**
 * The same 138-byte PKCS#8 from a COSE EC2 key's raw parts: the 32-byte
 * scalar `d` and, when the key carries them, the 32-byte coordinates `x` and
 * `y`, which must be the scalar's own.
 */
export function canonicalP256Pkcs8FromCose(d: Uint8Array, x?: Uint8Array, y?: Uint8Array): Uint8Array | null {
  if (d.length !== SCALAR_BYTES) return null;
  if (!x && !y) return canonicalP256(d, null);
  if (!x || !y || x.length !== 32 || y.length !== 32) return null;
  const claimed = new Uint8Array(POINT_BYTES);
  claimed[0] = 0x04;
  claimed.set(x, 1);
  claimed.set(y, 33);
  return canonicalP256(d, claimed);
}

/** The 32-byte Ed25519 public key of a 32-byte private seed, or null for a
 *  seed of another length. */
export function ed25519PublicKeyFromSeed(seed: Uint8Array): Uint8Array | null {
  if (seed.length !== 32) return null;
  return ed25519.getPublicKey(seed);
}
