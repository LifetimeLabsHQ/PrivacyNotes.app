/** Checks a minisign signature: Ed25519 over the BLAKE2b-512 hash of the file
 *  (algorithm `ED`). Its own entry, `@notes/shared/minisign`, so the app loads
 *  it only for the update policy files. Release tools also rely on the
 *  version in the authenticated trusted comment. */

// `.js` on the subpath, none on the entry.
import { blake2b } from '@noble/hashes/blake2.js';
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import * as ed from '@noble/ed25519';
import { base64ToBytes } from './crypto.js';

// A key or signature line is base64 of: two algorithm bytes, eight key id
// bytes, then the public key (32 bytes) or the signature (64 bytes).
const HEAD = 10;
const PUBLIC_KEY_BYTES = HEAD + 32;
const SIGNATURE_BYTES = HEAD + 64;
const TRUSTED_PREFIX = 'trusted comment: ';

/**
 * True when `signature`, the text of a .minisig file, is a valid signature
 * over `message` by `publicKey`, the base64 line of a minisign .pub file.
 * False for anything else; it does not throw. The older algorithm `Ed`, which
 * signs the bytes without the hash step, is refused.
 */
export async function verifyMinisign(message: Uint8Array, signature: string, publicKey: string): Promise<boolean> {
  try {
    const [, line, trusted, global] = signature.split(/\r?\n/, 4);
    if (!line || !trusted?.startsWith(TRUSTED_PREFIX) || !global) return false;
    const key = base64ToBytes(publicKey.trim());
    const sig = base64ToBytes(line.trim());
    const globalSig = base64ToBytes(global.trim());
    if (key.length !== PUBLIC_KEY_BYTES || sig.length !== SIGNATURE_BYTES || globalSig.length !== 64) return false;
    // 'Ed' on the key, 'ED' (hashed) on the signature.
    if (key[0] !== 0x45 || key[1] !== 0x64 || sig[0] !== 0x45 || sig[1] !== 0x44) return false;
    for (let i = 2; i < HEAD; i++) if (key[i] !== sig[i]) return false;
    const raw = sig.subarray(HEAD);
    const pub = key.subarray(HEAD);
    const comment = utf8ToBytes(trusted.slice(TRUSTED_PREFIX.length));
    return await ed.verifyAsync(globalSig, concatBytes(raw, comment), pub, { zip215: false })
      && await ed.verifyAsync(raw, blake2b(message, { dkLen: 64 }), pub, { zip215: false });
  } catch {
    return false;
  }
}
