import { useEffect, type RefObject, type Dispatch, type SetStateAction } from 'react';
import { ownStorageLoader, recheckOwnStorage, setOwnStorageLoader, ownStorageChoice, quotaForFiles, dropOwnStorageLoader } from '../ownStorageUse';
import { ImageStore } from '../imageStore';
import { setImageStore, setImageUploadContext } from '../EncryptedImage';
import { proUnlocked } from '../demo';
import { AttachmentStore } from '../attachmentStore';
import { formatInstant } from '../intlFormat';
import { setAttachmentStore, setAttachmentUploadContext } from '../EncryptedAttachment';
import { setImagePolicy } from '../imageProcessing';
import type { SupabaseClient } from '@notes/shared';
import type { Authed } from './shellTypes';
import type { TFunction } from 'i18next';
import type { UserSettings } from '../userSettings';
import type { useShellState } from './useShellState';

/**
 * The image and attachment stores of the session, the own-storage loader in front of them, the upload contexts the
 * editor reads, and the mirror of the image switches.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useBlobStores(args: {
  shell: ReturnType<typeof useShellState>;
  supabase: SupabaseClient;
  auth: Authed;
  quotaRef: RefObject<{ usedBytes: number; maxBytes: number; } | null>;
  t: TFunction<"notes", undefined>;
  imageStoreRef: RefObject<ImageStore | null>;
  setQuotaExceeded: Dispatch<SetStateAction<boolean>>;
  attachmentStoreRef: RefObject<AttachmentStore | null>;
  userSettings: UserSettings;
}) {
  const { shell, supabase, auth, quotaRef, t, imageStoreRef, setQuotaExceeded, attachmentStoreRef, userSettings } = args;
  const { setImportToast, setShowSyncOptions } = shell;
  // Initialize the image store + upload context for the encrypted image
  // editor extension. Runs once on mount (auth is stable for the session).
  useEffect(() => {
    // Own storage (a developer build only, decision 8): how this account's
    // files find their store, handed in before any store makes a call
    // (ownStorageUse.ts; docs/contrib/own-storage.md, PR 2b).
    const ownLoader = ownStorageLoader(supabase, auth.pubkey, () => auth.encryptionKey);
    // After each sync pass the record is checked again: another device may have changed it (T3, T4).
    const recheck = () => { void recheckOwnStorage(auth.pubkey); };
    if (ownLoader) {
      setOwnStorageLoader(auth.pubkey, ownLoader);
      // Looked up now, so the editor's checks below know it before the first file.
      void ownStorageChoice(auth.pubkey);
      window.addEventListener('privacynotes:sync-complete', recheck);
    }
    // Files of an account in its own storage use none of our room: the
    // editor's room checks pass, the per-file tier stays (O2;
    // docs/contrib/own-storage.md, section 5).
    const getQuota = () => (quotaForFiles(quotaRef.current, auth.pubkey));
    const store = new ImageStore(supabase, auth.encryptionKey, auth.pubkey);
    // A refusal of the person's own storage comes as its code (EntityTooLarge, say): the toast says it in words (fig 9).
    const uploadWords = (inOwn: boolean, error: string) => (inOwn ? t('ownStorage:app.uploadRefused') : error);
    store.onBackgroundError = (error) => {
      setImportToast(t('toast.imageUploadFailed', { error: uploadWords(store.inOwnStorageNow(), error) }));
      window.setTimeout(() => setImportToast(null), 8000);
    };
    imageStoreRef.current = store;
    setImageStore(store);
    // Retry any blobs that were cached locally but never made it to the server.
    store.processPendingUploads().catch((err) =>
      console.warn('[imageStore] processPendingUploads failed:', err),
    );

    // isPro picks the 5/50/100 MB per-file cap, which applies to an image
    // only when the space saver is off and the bytes are stored as they
    // arrived; a shrunk image is guarded by the module's own ceiling.
    setImageUploadContext({
      imageStore: store,
      isPro: proUnlocked(auth.isPro),
      onQuotaExceeded: () => {
        setQuotaExceeded(true);
        setShowSyncOptions(true);
      },
      getQuota,
      onError: (msg) => {
        setImportToast(t('toast.imageError', { error: msg }));
        window.setTimeout(() => setImportToast(null), 6000);
      },
      onNotice: (msg) => {
        setImportToast(msg);
        window.setTimeout(() => setImportToast(null), 6000);
      },
    });

    // Attachment store - same pattern, same bucket, same quota.
    const attachStore = new AttachmentStore(supabase, auth.encryptionKey, auth.pubkey);
    attachStore.onBackgroundError = (filename, error) => {
      setImportToast(t('toast.uploadFailedFor', { filename, error: uploadWords(attachStore.inOwnStorageNow(), error) }));
      window.setTimeout(() => setImportToast(null), 8000);
    };
    // The day's upload limit holds new uploads of both stores (blobStore.ts).
    const uploadsHeld = (until: number) => {
      setImportToast(t('toast.uploadsHeld', { time: formatInstant(new Date(until), 'row') }));
      window.setTimeout(() => setImportToast(null), 8000);
    };
    store.onUploadsHeld = uploadsHeld;
    attachStore.onUploadsHeld = uploadsHeld;
    attachmentStoreRef.current = attachStore;
    setAttachmentStore(attachStore);
    attachStore.processPendingUploads().catch((err) =>
      console.warn('[attachmentStore] processPendingUploads failed:', err),
    );
    setAttachmentUploadContext({
      // Drives the per-file size cap only (5 MB free / 50 MB Pro), so the
      // demo gets the Pro cap like every other client-side gate.
      isPro: proUnlocked(auth.isPro),
      attachmentStore: attachStore,
      onQuotaExceeded: () => {
        setQuotaExceeded(true);
        setShowSyncOptions(true);
      },
      getQuota,
    });

    return () => {
      if (ownLoader) {
        window.removeEventListener('privacynotes:sync-complete', recheck);
        dropOwnStorageLoader(auth.pubkey, ownLoader);
      }
      setImageStore(null);
      setImageUploadContext(null);
      imageStoreRef.current = null;
      attachmentStoreRef.current = null;
      setAttachmentStore(null);
      setAttachmentUploadContext(null);
    };
  }, [supabase, auth.encryptionKey, auth.pubkey, auth.isPro]);

  // Mirror the two image switches into the module every image door reads.
  // Spec: docs/internal/specs/image-quality-handoff.md (section 3)
  useEffect(() => {
    setImagePolicy({
      spaceSaver: userSettings.imageSpaceSaver !== 'off',
      spaceSaverLevel: userSettings.imageSpaceSaverLevel,
      stripMetadata: userSettings.imageStripMetadata !== 'off',
      suggestPhotoLocation: userSettings.imagePhotoLocation !== 'off',
      contactCeiling: userSettings.imageContactCeiling !== 'off',
    });
  }, [userSettings.imageSpaceSaver, userSettings.imageSpaceSaverLevel, userSettings.imageStripMetadata, userSettings.imagePhotoLocation, userSettings.imageContactCeiling]);
}
