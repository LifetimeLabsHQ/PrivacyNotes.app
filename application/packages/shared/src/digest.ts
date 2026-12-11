/**
 * SHA-256 as lower-case hex through WebCrypto, the one helper for a content hash. A leaf with no import, so the
 * files Worker (`lib: ["ES2022", "WebWorker"]`) and the S3 signer's subpath take it without the rest of this package.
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
