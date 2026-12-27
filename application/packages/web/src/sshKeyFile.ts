/**
 * The text of an SSH key as a file `ssh` accepts, plus the type and
 * fingerprint of a public key line. The LibreSSL build macOS ships refuses a
 * PKCS#8 Ed25519 file ("invalid format"), so a stored one is converted on
 * download. Other keys keep their text, with LF ends and the final newline.
 */

import { saveBlob, type SaveResult } from './saveFile';
import { ed25519Pkcs8, ed25519SeedFromPkcs8, openSshEd25519Parts, openSshEd25519PrivateKey } from './sshKeyGen';
import { loadPasskeyKeys } from './import/passkeyImport';

import { PKCS8_BEGIN, PKCS8_END } from './sshKeyFormat';
export { pkcs8Pem } from './sshKeyFormat';

function fromBase64(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/**
 * A stored private key as unencrypted PKCS#8 DER, the one form a Credential
 * Exchange file carries. Null for every key with no PKCS#8 form this app can
 * write (a passphrase, OpenSSH RSA or ECDSA, PKCS#1, SEC1).
 */
export function pkcs8DerOf(privateKey: string): Uint8Array | null {
  const text = privateKey.replace(/\r\n?/g, '\n').trim();
  if (text.startsWith(PKCS8_BEGIN) && text.endsWith(PKCS8_END)) {
    try {
      const der = fromBase64(text.slice(PKCS8_BEGIN.length, -PKCS8_END.length).replace(/\s+/g, ''));
      if (der[0] === 0x30) return der;
      der.fill(0);
      return null;
    } catch {
      return null;
    }
  }
  const openSsh = openSshEd25519Parts(text);
  if (!openSsh) return null;
  try {
    return ed25519Pkcs8(openSsh.seed);
  } finally {
    openSsh.seed.fill(0);
  }
}

async function pkcs8ToOpenSsh(pem: string, comment: string): Promise<string | null> {
  const der = fromBase64(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
  let seed: Uint8Array | null = null;
  try {
    seed = ed25519SeedFromPkcs8(der);
    if (!seed) return null;
    // A separately edited display line may belong to another item. See sshFileFormatting.test.ts.
    const pub = (await loadPasskeyKeys()).ed25519PublicKeyFromSeed(seed);
    return pub ? openSshEd25519PrivateKey(seed, pub, comment) : null;
  } finally {
    seed?.fill(0);
    der.fill(0);
  }
}

export async function privateKeyFileText(privateKey: string, comment: string, _publicLine = ''): Promise<string> {
  const text = privateKey.replace(/\r\n?/g, '\n').trim();
  if (text.startsWith(PKCS8_BEGIN)) {
    try {
      const converted = await pkcs8ToOpenSsh(text, comment);
      if (converted) return converted;
    } catch {
      // A key that is not Ed25519 PKCS#8 is written as stored.
    }
  }
  return `${text}\n`;
}

export function publicKeyFileText(publicKey: string): string {
  return `${publicKey.replace(/\s+/g, ' ').trim()}\n`;
}

/** Saves one half of a key pair as `id_<type>` or `id_<type>.pub`. */
export async function downloadSshKey(
  which: 'private' | 'public',
  key: { privateKey: string; publicKey: string },
): Promise<SaveResult> {
  const name = keyFileName(key.publicKey);
  const comment = key.publicKey.trim().split(/\s+/).slice(2).join(' ');
  const text = which === 'private' ? await privateKeyFileText(key.privateKey, comment) : publicKeyFileText(key.publicKey);
  return saveBlob(new Blob([text], { type: 'application/octet-stream' }), which === 'private' ? name : `${name}.pub`);
}

/** The file name `ssh-keygen` gives a key of this type. */
export function keyFileName(publicKey: string): string {
  const type = publicKey.trim().split(/\s+/)[0] ?? '';
  if (type === 'ssh-ed25519') return 'id_ed25519';
  if (type === 'ssh-rsa') return 'id_rsa';
  if (type.startsWith('ecdsa-sha2-')) return 'id_ecdsa';
  if (type === 'sk-ssh-ed25519@openssh.com') return 'id_ed25519_sk';
  if (type === 'sk-ecdsa-sha2-nistp256@openssh.com') return 'id_ecdsa_sk';
  return 'ssh_key';
}
