/**
 * The SHA-256 of some bytes or text as lower-case hex, through WebCrypto: the
 * one helper for a content hash (the blob stores' dedup keys, the importers,
 * the backups, the model check, the S3 signer and the files Worker). A leaf
 * with no import, so the Worker (`lib: ["ES2022", "WebWorker"]`) and the
 * signer's own subpath take it without the rest of this package.
 */

const utf8 = new TextEncoder();

/** Lower-case hex of bytes. */
export function hexOfBytes(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return Array.from(view, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** SHA-256 of `data` (text as UTF-8) as lower-case hex. */
export async function sha256Hex(data: string | Uint8Array | ArrayBuffer): Promise<string> {
  const bytes = typeof data === 'string' ? utf8.encode(data) : data;
  return hexOfBytes(await crypto.subtle.digest('SHA-256', bytes as ArrayBufferView<ArrayBuffer> | ArrayBuffer));
}
