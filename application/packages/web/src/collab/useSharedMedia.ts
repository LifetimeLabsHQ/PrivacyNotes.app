import { useLayoutEffect, useMemo } from 'react';
import { base64ToBytes } from '@notes/shared';
import { CHUNKED_UPLOAD_THRESHOLD } from '../attachmentStore';
import { formatFileLimit } from '../attachmentLimits';
import type { SharedBlobTransport } from './sharedChunkedBlob';
import { BlobDamagedError } from '../blobDamaged';
import { cleanFileName, cleanMimeType } from '../fileNames';
import i18n from '../i18n';
import { currentImageOptions, isSupportedImage, processImage, type ImageOptions } from '../imageProcessing';
import { onLockWipe } from '../lockWipe';
import { isPictureMime, SHARED_FILE_REF_PREFIX, SHARED_IMAGE_REF_PREFIX } from '../mediaRefs';
import { getActiveSharedMedia, setActiveSharedMedia, type SharedMediaHost } from '../image/sharedMediaBridge';
import { isUuid } from '../uuid';
import { deleteSharedBlob, getSharedBlob, putSharedBlob } from './collabStore';
import type { EncryptedYjsSession } from './encryptedYjsSession';
import {
  countSharedBlobRefs, deleteSharedMediaEntry, listSharedItems,
  openSharedFile, readSharedFields, readSharedMediaEntry, writeSharedMediaEntry,
} from './sharedSpaceModel';
import { prepareSharedUpload, type DeleteSharedBlob, type UploadSharedBlob } from './useSharedItemActions';

onLockWipe(() => setActiveSharedMedia(null));

export function useSharedMedia({
  session, readOnly, liveMode, blobTransport, onUploadBlob, onDownloadBlob, onDeleteBlob, onError,
}: {
  session: EncryptedYjsSession;
  readOnly: boolean;
  liveMode: boolean;
  blobTransport?: SharedBlobTransport;
  onUploadBlob?: UploadSharedBlob;
  onDownloadBlob?: (blobId: string) => Promise<Uint8Array | null>;
  onDeleteBlob?: DeleteSharedBlob;
  onError: (msg: string) => void;
}): SharedMediaHost {
  const host = useMemo(() => {
    const { doc, spaceId } = session;
    const active = () => getActiveSharedMedia() === media && !doc.isDestroyed && !session.getStatus().revoked;
    const canWrite = () => active() && !readOnly && session.canEdit();
    const report = (err: unknown) => onError(err instanceof Error ? err.message : i18n.t('collab:errors.actionFailed'));

    async function rollbackUnplacedBlob(blobId: string) {
      if (countSharedBlobRefs(doc, blobId)) return;
      if (session.canEdit()) deleteSharedMediaEntry(doc, blobId);
      try {
        await (onDeleteBlob ?? deleteSharedBlob)(blobId, 'unpublished');
      } catch (err) {
        if (active()) report(err);
      }
    }

    async function upload(file: File, current?: () => boolean, image?: ImageOptions, onAccepted?: () => void) {
      const valid = () => canWrite() && current?.() !== false;
      if (!valid()) return null;
      try {
        onAccepted?.();
        let data: Uint8Array | undefined;
        let { name, type: mime } = file;
        if (image || isSupportedImage(file)) {
          const opts = image ?? currentImageOptions();
          if (liveMode && file.size > CHUNKED_UPLOAD_THRESHOLD) {
            // Never silently send an original when the user requested metadata removal.
            if (opts.stripMetadata || opts.fitBox !== null) {
              throw new Error(i18n.t('importExport:upload.imageTooLarge', { limit: formatFileLimit(CHUNKED_UPLOAD_THRESHOLD) }));
            }
          } else {
            const result = await processImage(file, opts);
            if (!valid()) return null;
            if (result.ok) ({ data, name, mime } = result.image);
            else if (image || (result.tooLarge && opts.stripMetadata)) throw new Error(result.error);
          }
        }
        const prepared = await prepareSharedUpload(data ?? file, valid, liveMode ? onUploadBlob : undefined, blobTransport);
        if (!prepared) return null;
        const { blobId, ciphertext, fileKeyB64, size, format } = prepared;
        let committed = false;
        try {
          if (!valid()) return null;
          if (ciphertext) await putSharedBlob(spaceId, blobId, ciphertext);
          if (!valid()) return null;
          name = cleanFileName(name, 'Attachment');
          mime = cleanMimeType(mime, 'application/octet-stream');
          writeSharedMediaEntry(doc, blobId, { fileKeyB64, fileName: name, size, mime, ...(format === 2 && { format }) });
          committed = true;
          return { blobId, name, mime, size };
        } finally {
          if (!committed) await rollbackUnplacedBlob(blobId);
        }
      } catch (err) {
        if (valid()) report(err);
        return null;
      }
    }

    function lookup(blobId: string) {
      const entry = active() && readSharedMediaEntry(doc, blobId);
      if (!entry) return null;
      const current = () => active() && readSharedMediaEntry(doc, blobId)?.fileKeyB64 === entry.fileKeyB64;
      return { entry, current };
    }

    async function readBlob(blobId: string, maxBytes?: number) {
      const found = lookup(blobId);
      if (!found) return null;
      const { entry, current } = found;
      if (entry.format === 2) {
        if (!blobTransport) return null;
        const { readSharedFormat2Inline, readSharedFormat2Head } = await import('./sharedChunkedBlob');
        const key = base64ToBytes(entry.fileKeyB64);
        const get = blobTransport.getDownloadTicket;
        try {
          const result = maxBytes === undefined
            ? { bytes: await readSharedFormat2Inline(blobId, key, get, { current }), size: entry.size }
            : await readSharedFormat2Head(blobId, key, get, maxBytes, { current });
          return current() ? { ...result, name: entry.fileName, mime: entry.mime } : null;
        } finally {
          key.fill(0);
        }
      }
      let ciphertext = await getSharedBlob(blobId);
      if (!ciphertext && liveMode && onDownloadBlob && current()) {
        ciphertext = await onDownloadBlob(blobId);
        if (ciphertext && ciphertext.length <= CHUNKED_UPLOAD_THRESHOLD && current()) await putSharedBlob(spaceId, blobId, ciphertext);
      }
      if (!ciphertext || !current()) return null;
      try {
        const bytes = openSharedFile(ciphertext, entry.fileKeyB64);
        return { bytes: maxBytes === undefined ? bytes : bytes.slice(0, maxBytes), name: entry.fileName, mime: entry.mime, size: bytes.byteLength };
      } catch {
        throw new BlobDamagedError(blobId);
      }
    }

    const media: SharedMediaHost = {
      spaceId, canWrite, rollbackUnplacedBlob, onError,
      hasBlob: (id) => active() && !!readSharedMediaEntry(doc, id),
      readBlob, readHead: readBlob,
      async saveToDisk(blobId, filename, opts) {
        const found = lookup(blobId);
        if (!found) return null;
        const { entry, current } = found;
        if (entry.format !== 2) return undefined;
        if (!blobTransport) return null;
        const { saveSharedFormat2ToDisk } = await import('./sharedChunkedBlob');
        const key = base64ToBytes(entry.fileKeyB64);
        try {
          return await saveSharedFormat2ToDisk(blobId, key, blobTransport.getDownloadTicket,
            filename || entry.fileName, { ...opts, current });
        } finally {
          key.fill(0);
        }
      },
      async uploadImage(file, opts, onAccepted, current) {
        const stored = await upload(file, current, opts, onAccepted);
        return stored && { ...stored, src: SHARED_IMAGE_REF_PREFIX + stored.blobId, bytes: stored.size };
      },
      async uploadAttachment(file, current) {
        const stored = await upload(file, current);
        return stored && { ...stored, src: SHARED_FILE_REF_PREFIX + stored.blobId };
      },
      listPictureFiles() {
        if (!active()) return [];
        return listSharedItems(doc).flatMap(item => {
          if (item.kind !== 'file') return [];
          const { blobId, fileName, mime } = readSharedFields(doc, item.id);
          if (!isUuid(blobId) || !mime || !isPictureMime(mime)) return [];
          return [{ src: SHARED_FILE_REF_PREFIX + blobId, name: fileName || item.title, mime }];
        });
      },
    };
    return media;
  }, [session, readOnly, liveMode, blobTransport, onUploadBlob, onDownloadBlob, onDeleteBlob, onError]);

  useLayoutEffect(() => {
    const clear = () => { if (getActiveSharedMedia() === host) setActiveSharedMedia(null); };
    if (session.getStatus().revoked) return;
    setActiveSharedMedia(host);
    const unsubscribe = session.subscribe(() => { if (session.getStatus().revoked) clear(); });
    return () => { unsubscribe(); clear(); };
  }, [host, session]);
  return host;
}
