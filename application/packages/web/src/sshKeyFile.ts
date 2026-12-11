/**
 * The text of an SSH key as a file `ssh` accepts, plus the type and
 * fingerprint of a public key line. The LibreSSL build macOS ships refuses a
 * PKCS#8 Ed25519 file ("invalid format"), so a stored one is converted on
 * download. Other keys keep their text, with LF ends and the final newline.
 */

import { saveBlob, type SaveResult } from './saveFile';
import { ed25519Pkcs8, ed25519SeedFromPkcs8, openSshEd25519Parts, openSshEd25519PrivateKey } from './sshKeyGen';

const enc = new TextEncoder();

function fromBase64(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function fromBase64Url(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  return fromBase64(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
}

/** The 32 public bytes of an "ssh-ed25519 <base64>" line, or null. */
function ed25519PublicFromLine(line: string): Uint8Array | null {
  const [type, b64] = line.trim().split(/\s+/);
  if (type !== 'ssh-ed25519' || !b64) return null;
  try {
    const wire = fromBase64(b64);
    const name = enc.encode('ssh-ed25519');
    const view = new DataView(wire.buffer, wire.byteOffset, wire.byteLength);
    if (wire.length !== 4 + name.length + 4 + 32 || view.getUint32(0) !== name.length) return null;
    if (view.getUint32(4 + name.length) !== 32) return null;
    return wire.slice(wire.length - 32);
  } catch {
    return null;
  }
}

const PKCS8_BEGIN = '-----BEGIN PRIVATE KEY-----';
const PKCS8_END = '-----END PRIVATE KEY-----';

/** PKCS#8 DER as the text of an unencrypted "BEGIN PRIVATE KEY" file. */
export function pkcs8Pem(der: Uint8Array): string {
  let binary = '';
  for (const b of der) binary += String.fromCharCode(b);
  return `${PKCS8_BEGIN}\n${(btoa(binary).match(/.{1,64}/g) ?? []).join('\n')}\n${PKCS8_END}\n`;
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
      return der.length > 0 && der[0] === 0x30 ? der : null;
    } catch {
      return null;
    }
  }
  const openSsh = openSshEd25519Parts(text);
  return openSsh ? ed25519Pkcs8(openSsh.seed) : null;
}

async function pkcs8ToOpenSsh(pem: string, comment: string, publicLine: string): Promise<string | null> {
  const der = fromBase64(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
  const seed = ed25519SeedFromPkcs8(der);
  if (!seed) return null;
  let pub: Uint8Array | null = null;
  try {
    const key = await crypto.subtle.importKey('pkcs8', der as Uint8Array<ArrayBuffer>, 'Ed25519' as unknown as AlgorithmIdentifier, true, ['sign']);
    const jwk = await crypto.subtle.exportKey('jwk', key);
    if (jwk.x) pub = fromBase64Url(jwk.x);
  } catch {
    // A WebView without Ed25519 in Web Crypto (Firefox before 130, older
    // WebKitGTK): the item's own public key line holds the same 32 bytes.
  }
  pub = pub ?? ed25519PublicFromLine(publicLine);
  return pub ? openSshEd25519PrivateKey(seed, pub, comment) : null;
}

export async function privateKeyFileText(privateKey: string, comment: string, publicLine = ''): Promise<string> {
  const text = privateKey.replace(/\r\n?/g, '\n').trim();
  if (text.startsWith(PKCS8_BEGIN)) {
    try {
      const converted = await pkcs8ToOpenSsh(text, comment, publicLine);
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
  const text = which === 'private' ? await privateKeyFileText(key.privateKey, comment, key.publicKey) : publicKeyFileText(key.publicKey);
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
