/**
 * Pure Web Crypto OpenSSH Ed25519 key pair generator and wire encoders. Split
 * from SshKeyForm.tsx and sshKeyFile.ts so the browser extension can use it
 * without saveFile.ts, Tauri bindings or the app form.
 */

// The whole DER of a PKCS#8 Ed25519 key without its public key (RFC 8410,
// version 0), minus the 32-byte seed at its end.
const PKCS8_ED25519_PREFIX = [
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
];
// The two headers a version 1 key puts before the 32-byte public key that
// follows its seed: the bit string under an implicit tag, or an explicit one.
const PKCS8_ED25519_PUBLIC_HEADERS = [
  [0x81, 0x21, 0x00],
  [0xa1, 0x23, 0x03, 0x21, 0x00],
];

const enc = new TextEncoder();

// The armor of an OpenSSH private key file, and the file between its lines.
const OPENSSH_ARMOR = 'OPENSSH PRIVATE KEY';
const OPENSSH_FILE = new RegExp(`^-----BEGIN ${OPENSSH_ARMOR}-----([A-Za-z0-9+/=\\s]+)-----END ${OPENSSH_ARMOR}-----\\s*$`);

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function uint32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
}

/** The SSH wire `string`: a big-endian length, then the bytes. */
function sshString(bytes: Uint8Array): Uint8Array {
  return concat(uint32(bytes.length), bytes);
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/**
 * The 32-byte seed of a PKCS#8 Ed25519 key, or null for any other key. Reads
 * the key without its public key (48 bytes) and the two version 1 spellings
 * that carry it (83 and 85 bytes); the public key is never taken from the
 * file, the seed gives it.
 */
export function ed25519SeedFromPkcs8(der: Uint8Array): Uint8Array | null {
  const seedEnd = PKCS8_ED25519_PREFIX.length + 32;
  const tail = der.length - seedEnd;
  const header = tail === 0 ? [] : PKCS8_ED25519_PUBLIC_HEADERS.find((h) => h.length + 32 === tail);
  if (!header) return null;
  // The outer length and the version are the two bytes the spellings differ in.
  const fits = (b: number, i: number) => (i === 1 ? der[1] === der.length - 2 : i === 4 ? der[4] === (tail === 0 ? 0 : 1) : der[i] === b);
  if (!PKCS8_ED25519_PREFIX.every(fits) || !header.every((b, i) => der[seedEnd + i] === b)) return null;
  return der.slice(PKCS8_ED25519_PREFIX.length, seedEnd);
}

/** An Ed25519 seed as PKCS#8 DER without its public key (48 bytes). */
export function ed25519Pkcs8(seed: Uint8Array): Uint8Array {
  return concat(Uint8Array.from(PKCS8_ED25519_PREFIX), seed);
}

/** The "ssh-ed25519 <base64>[ comment]" line of a 32-byte public key. */
export function ed25519PublicLine(publicKey: Uint8Array, comment: string): string {
  const line = `ssh-ed25519 ${toBase64(concat(sshString(enc.encode('ssh-ed25519')), sshString(publicKey)))}`;
  return comment ? `${line} ${comment}` : line;
}

/**
 * The seed, public key and comment of an unencrypted "openssh-key-v1" Ed25519
 * private key, the file `openSshEd25519PrivateKey` writes. Null for a key
 * with a passphrase, another key type, or text that is not such a file.
 */
export function openSshEd25519Parts(text: string): { seed: Uint8Array; publicKey: Uint8Array; comment: string } | null {
  const m = OPENSSH_FILE.exec(text.trim());
  if (!m) return null;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(m[1]!.replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  const magic = enc.encode('openssh-key-v1\0');
  if (bytes.length < magic.length || !magic.every((b, i) => bytes[i] === b)) return null;
  const dec = new TextDecoder();
  let at = magic.length;
  // One SSH wire string from `from`, or null when it runs past the end.
  const read = (from: Uint8Array): Uint8Array | null => {
    if (at + 4 > from.length) return null;
    const len = new DataView(from.buffer, from.byteOffset + at, 4).getUint32(0);
    if (len > from.length - at - 4) return null;
    at += 4 + len;
    return from.subarray(at - len, at);
  };
  const cipher = read(bytes);
  const kdf = read(bytes);
  const kdfOptions = read(bytes);
  if (!cipher || !kdf || !kdfOptions || dec.decode(cipher) !== 'none' || dec.decode(kdf) !== 'none' || kdfOptions.length !== 0) return null;
  if (at + 4 > bytes.length || new DataView(bytes.buffer, bytes.byteOffset + at, 4).getUint32(0) !== 1) return null;
  at += 4;
  const priv = read(bytes) && read(bytes);
  if (!priv || priv.length < 8) return null;
  // Two equal check words open the private section of a key that decrypted.
  if (![0, 1, 2, 3].every((i) => priv[i] === priv[4 + i])) return null;
  at = 8;
  const type = read(priv);
  const publicKey = read(priv);
  const secret = read(priv);
  const comment = read(priv);
  if (!type || !publicKey || !secret || !comment || dec.decode(type) !== 'ssh-ed25519' || publicKey.length !== 32 || secret.length !== 64) return null;
  return { seed: secret.slice(0, 32), publicKey: publicKey.slice(), comment: dec.decode(comment) };
}

/** An unencrypted "openssh-key-v1" private key, the format `ssh-keygen` writes. */
export function openSshEd25519PrivateKey(seed: Uint8Array, publicKey: Uint8Array, comment: string): string {
  const type = enc.encode('ssh-ed25519');
  const none = enc.encode('none');
  const check = crypto.getRandomValues(new Uint8Array(4));
  const priv = concat(
    check,
    check,
    sshString(type),
    sshString(publicKey),
    sshString(concat(seed, publicKey)),
    sshString(enc.encode(comment)),
  );
  // Padded to the 8-byte block of the "none" cipher with the bytes 1, 2, 3...
  const pad = Uint8Array.from({ length: (8 - (priv.length % 8)) % 8 }, (_, i) => i + 1);
  const body = concat(
    enc.encode('openssh-key-v1\0'),
    sshString(none),
    sshString(none),
    sshString(new Uint8Array(0)),
    uint32(1),
    sshString(concat(sshString(type), sshString(publicKey))),
    sshString(concat(priv, pad)),
  );
  const lines = toBase64(body).match(/.{1,70}/g) ?? [];
  return `-----BEGIN ${OPENSSH_ARMOR}-----\n${lines.join('\n')}\n-----END ${OPENSSH_ARMOR}-----\n`;
}

/**
 * Generate an OpenSSH Ed25519 key pair using Web Crypto.
 * The key comment runs to the end of the line, so the label is folded onto one
 * line. An empty label writes no comment, which is still a valid public key.
 */
export async function generateEd25519Pair(label: string): Promise<{ privateKey: string; publicKey: string } | null> {
  try {
    const kp = await crypto.subtle.generateKey(
      'Ed25519' as unknown as AlgorithmIdentifier, true, ['sign', 'verify']
    ) as CryptoKeyPair;
    const privRaw = await crypto.subtle.exportKey('pkcs8', kp.privateKey);
    const pubRaw = await crypto.subtle.exportKey('raw', kp.publicKey);

    // OpenSSH public key format: ssh-ed25519 <base64(len+type + len+pubkey)> [comment]
    const pubBytes = new Uint8Array(pubRaw);
    const comment = label.trim().replace(/\s+/g, ' ');
    const publicKey = ed25519PublicLine(pubBytes, comment);

    const seed = ed25519SeedFromPkcs8(new Uint8Array(privRaw));
    if (!seed) return null;
    const privateKey = openSshEd25519PrivateKey(seed, pubBytes, comment).trimEnd();

    return { privateKey, publicKey };
  } catch {
    return null;
  }
}
