import type { AttachmentMeta } from './attachmentStore';
import { isBoundBlobId } from './blobBind';

// Format 1 and format 2 readers must accept every header a writer produces.
export const MAX_ATTACHMENT_HEADER_BYTES = 10_000;

export function encodeAttachmentHeaderPrefix({ name, mime, size }: AttachmentMeta, uuid: string) {
  const header = isBoundBlobId(uuid) ? { name, mime, size, id: uuid.toLowerCase() } : { name, mime, size };
  const bytes = new TextEncoder().encode(JSON.stringify(header));
  if (bytes.length > MAX_ATTACHMENT_HEADER_BYTES) throw new Error('attachment_header_too_large');
  const prefix = new Uint8Array(4 + bytes.length);
  new DataView(prefix.buffer).setUint32(0, bytes.length, true);
  prefix.set(bytes, 4);
  return prefix;
}
