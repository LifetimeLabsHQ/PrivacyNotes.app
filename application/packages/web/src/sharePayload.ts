import i18n from './i18n';

const READ_BYTES = 1024 * 1024;
const MAX_BYTES = 100 * 1000 * 1000;

/** The native inbox can disappear at sign-out between any two reads. Keep only
 *  one reply in JS at a time and never hand the upload a partial file. */
export async function readSharePayload(
  file: { id: string; name: string; mime: string; size: number },
  revision: string | undefined,
  stillLive: () => boolean,
): Promise<File> {
  const { invoke } = await import('@tauri-apps/api/core');
  const { id, size } = file;
  const failed = () => new Error(i18n.t('shell:shareInbox.readRetry'));
  if (!revision || !Number.isSafeInteger(size) || size <= 0 || size > MAX_BYTES) throw failed();
  const parts: Blob[] = [];
  for (let offset = 0; offset < size; offset += READ_BYTES) {
    if (!stillLive()) throw failed();
    const bytes = await invoke<ArrayBuffer>('share_inbox_read', { id, offset, revision })
      .catch(() => { throw failed(); });
    if (!stillLive() || bytes.byteLength !== Math.min(READ_BYTES, size - offset)) throw failed();
    parts.push(new Blob([bytes]));
  }
  return new File(parts, file.name, { type: file.mime });
}
