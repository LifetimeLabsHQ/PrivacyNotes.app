import { argon2id } from '@noble/hashes/argon2.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '../crypto.js';

const utf8 = new TextEncoder();

// ------------------------------------------------------------------
// The unlock checker
// ------------------------------------------------------------------

export const UNLOCK_KDF = { t: 2, m: 19456, p: 1 } as const;
export const UNLOCK_SALT_BYTES = 16;

/**
 * The proof of the extension's PIN or passcode: Argon2id over the NFC secret
 * and the extension's own salt. The extension sends it at each unlock; the
 * server keeps only `unlockChecker(proof)` and compares.
 */
export function deriveUnlockProof(secret: string, salt: Uint8Array): Uint8Array {
  return argon2id(utf8.encode(secret.normalize('NFC')), salt, { ...UNLOCK_KDF, dkLen: 32 });
}

/** What the server stores and compares against: a tagged hash of the proof. */
export function unlockChecker(proof: Uint8Array): string {
  const tagged = new Uint8Array(proof.length + 1);
  tagged[0] = 0x63;
  tagged.set(proof, 1);
  return bytesToHex(sha256(tagged));
}

/** Wraps the unlock proof under a passkey's PRF output, for the extension's
 *  fingerprint or face unlock: the proof, never Ksrv or P, so the server still
 *  checks every unlock and a removed extension cannot open anything. */
export function deriveProofWrapKey(prfOutput: Uint8Array): Uint8Array {
  return hkdf(sha256, prfOutput, undefined, utf8.encode('privacynotes-ext-prf-wrap-v1'), 32);
}
