/**
 * Pure Web Crypto OpenSSH Ed25519 key pair generator and wire encoders.
 *
 * Split from SshKeyForm.tsx and sshKeyFile.ts so both the main app and the
 * browser extension can generate OpenSSH Ed25519 key pairs without pulling
 * saveFile.ts, Tauri bindings, or the full app form.
 */

// The whole DER of a PKCS#8 v1 Ed25519 key, minus the 32-byte seed at its end.
const PKCS8_ED25519_PREFIX = [
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
];

const enc = new TextEncoder();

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

/** The 32-byte seed of a PKCS#8 Ed25519 key, or null for any other key. */
export function ed25519SeedFromPkcs8(der: Uint8Array): Uint8Array | null {
  if (der.length !== PKCS8_ED25519_PREFIX.length + 32) return null;
  if (!PKCS8_ED25519_PREFIX.every((b, i) => der[i] === b)) return null;
  return der.slice(PKCS8_ED25519_PREFIX.length);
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
  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${lines.join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`;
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
    const typeStr = 'ssh-ed25519';
    const typeBytes = enc.encode(typeStr);
    const wire = concat(sshString(typeBytes), sshString(pubBytes));
    const pubB64 = toBase64(wire);
    const comment = label.trim().replace(/\s+/g, ' ');
    const publicKey = comment ? `ssh-ed25519 ${pubB64} ${comment}` : `ssh-ed25519 ${pubB64}`;

    const seed = ed25519SeedFromPkcs8(new Uint8Array(privRaw));
    if (!seed) return null;
    const privateKey = openSshEd25519PrivateKey(seed, pubBytes, comment).trimEnd();

    return { privateKey, publicKey };
  } catch {
    return null;
  }
}
