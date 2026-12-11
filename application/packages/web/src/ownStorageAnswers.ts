/**
 * What the S3 module (s3Backend.ts) and the WebDAV module (webdavBackend.ts)
 * read from a storage's answers alike
 * : a transport that did not answer, a strong ETag, the text of an XML
 * answer and a time in it.
 */
import { BlobError } from './blobStore';
import { S3TransportError, type S3Transport } from './s3Transport';

/** A strong ETag as the command takes it: quoted, printable, at most 256 bytes. */
export const STRONG_ETAG = /^"[\x21\x23-\x7e]{0,254}"$/;

/** A transport failure as a refusal: no answer is always `transient`. */
export function noAnswer(err: unknown): BlobError {
  const code = err instanceof S3TransportError ? err.code : 'failed';
  return new BlobError('transient', code, undefined, err);
}

const NAMED: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

/** XML text with its five named entities and any numeric one decoded (Go's encoding/xml, which SeaweedFS uses, writes `&#39;`). */
export function unescapeXml(s: string): string {
  return s.replace(/&(lt|gt|quot|apos|amp|#\d{1,7}|#x[0-9a-fA-F]{1,6});/g, (m, e: string) => {
    if (e[0] !== '#') return NAMED[e]!;
    const n = e[1] === 'x' ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
}

/** An ISO instant, or null for a time the storage did not give or that does not parse. */
export function instant(value: string | null): string | null {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

/** Anchors a WebDAV 404 on the account folder answering 207 so an unmounted share fails closed. */
export async function accountRootExists(transport: Pick<S3Transport, 'send'>): Promise<boolean> {
  try {
    const root = await transport.send({ kind: 'propfind', depth: 0 });
    return root.status === 207;
  } catch {
    return false;
  }
}
