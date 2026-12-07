import { useCallback, useMemo, useState, useEffect, useRef, type Dispatch, type SetStateAction, type RefObject } from 'react';
import { filesInOwnStorage, onOwnStorageChoice, notesOutOfReach, notesSyncPaused, notesInStorageNow, type OwnStorageChoice, ownStorageNow, storeOpened, OWN_STORAGE_SEND_WAITING, ownStorageSize, OWN_STORAGE_CHANGED } from '../ownStorageUse';
import { storageSecretPromptHere } from '../ownStoragePlatform';
import { readSyncFaults } from '../syncFaults';
import { setOwnRecordProbe, refreshOwnStorageOpen, resetOwnStorageOpen } from '../ownStorageRelease';
import type { Authed } from './shellTypes';
import type { ImageStore } from '../imageStore';
import type { AttachmentStore } from '../attachmentStore';
import type { SupabaseClient } from '@notes/shared';
import type { View } from '../views';
import type { FileItem } from '../FilesList';
import type { useShellState } from './useShellState';

/**
 * Own storage: the doors to Set a PIN and to its settings, where the files and the notes are now,
 * the choice counter, and the effects that send what waited.
 */
export function useOwnStorage(args: {
  shell: ReturnType<typeof useShellState>;
  auth: Authed;
  imageStoreRef: RefObject<ImageStore | null>;
  attachmentStoreRef: RefObject<AttachmentStore | null>;
  supabase: SupabaseClient;
}) {
  const { shell, auth, imageStoreRef, attachmentStoreRef, supabase } = args;
  const {
    setShowAppearance, setSettingsCategory, setSettingsRow, setSettingsSecurityReason, setSettingsSolo, setShowSettings,
  } = shell;
  // Protect with no PIN yet: Settings > Security on its own, at Set a PIN, at
  // the width of the Settings window. The small Security dialog squeezed the
  // PIN and passcode comparison into a narrow column.
  const openSetPinForProtect = useCallback(() => {
    setShowAppearance(false);
    setSettingsCategory('security');
    setSettingsRow({ id: 'security.setPin', tab: 'pin' });
    setSettingsSecurityReason('protect');
    setSettingsSolo(true);
    setShowSettings(true);
  }, []);
  // Settings > Storage > Your own storage, from the footer's own storage states (fig 8).
  const openOwnStorage = useCallback(() => {
    setSettingsCategory('storage');
    setSettingsRow({ id: 'storage.own', tab: 'own', flash: false });
    setShowSettings(true);
  }, []);
  const footerOwnStorage = useMemo(() => ({ account: auth.pubkey, onOpen: openOwnStorage }), [auth.pubkey, openOwnStorage]);
  // The Files view's line for an account whose files are in its own storage (fig 8), with their size once counted.
  const ownFilesHere = filesInOwnStorage(auth.pubkey);
  const [ownFilesBytes, setOwnFilesBytes] = useState<number | null>(null);
  // The choice settles after the view mounts and changes with the setting: the view reads it again then.
  const [ownSeen, setOwnSeen] = useState(0);
  useEffect(() => (onOwnStorageChoice(() => setOwnSeen((n) => n + 1))), []);
  // Step 3, S5: the notes are in the account's own storage and this device cannot reach it, so a notice stands in place of the vault.
  const notesNoReach = notesOutOfReach(auth.pubkey, storageSecretPromptHere()) !== null;
  // Step 3, fig 16: the storage does not answer and notes wait here, so all of this account's sync is paused.
  const notesPaused = notesSyncPaused(auth.pubkey, readSyncFaults());
  // Step 3, fig 16: the screens that say where the account's content is read it from here.
  const ownNotesHere = notesInStorageNow(auth.pubkey);
  // When this device's choice turns to the account's own storage (the secret typed again, a move that switched),
  // what waits here goes up now, rather than at the next start or the post-sync retry half an hour on
  // (PENDING_BLOB_RETRY_MS); a sweep still running takes it on once more when it ends.
  const lastUse = useRef<OwnStorageChoice['use'] | null>(null);
  useEffect(() => {
    // The tab of Settings > Storage asks whether this account has a record (ownStorageRelease.ts).
    setOwnRecordProbe(() => filesInOwnStorage(auth.pubkey));
    if (ownSeen === 0) return;
    const use = ownStorageNow(auth.pubkey)?.use ?? null;
    const opened = storeOpened(lastUse.current, use);
    lastUse.current = use;
    if (!opened) return;
    imageStoreRef.current?.processPendingUploads({ queueIfRunning: true }).catch(() => { /* retried at the next pass */ });
    attachmentStoreRef.current?.processPendingUploads({ queueIfRunning: true }).catch(() => { /* retried at the next pass */ });
  }, [ownSeen, auth.pubkey]);
  // Server launch switch (0197): lights up Settings > Storage > Own storage on all Release A clients without a second store review.
  useEffect(() => {
    void refreshOwnStorageOpen(supabase);
    const onFocus = () => { void refreshOwnStorageOpen(supabase); };
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      resetOwnStorageOpen();
    };
  }, [supabase, auth.pubkey]);
  // A new secret or key while the choice stays the bucket (the tab asks): the same.
  useEffect(() => {
    const send = () => {
      imageStoreRef.current?.processPendingUploads({ queueIfRunning: true }).catch(() => { /* retried at the next pass */ });
      attachmentStoreRef.current?.processPendingUploads({ queueIfRunning: true }).catch(() => { /* retried at the next pass */ });
    };
    window.addEventListener(OWN_STORAGE_SEND_WAITING, send);
    return () => window.removeEventListener(OWN_STORAGE_SEND_WAITING, send);
  }, []);
  return {
    openSetPinForProtect, openOwnStorage, footerOwnStorage, ownFilesHere, ownFilesBytes, setOwnFilesBytes, ownSeen, notesNoReach,
    notesPaused, ownNotesHere,
  };
}

/**
 * The size of the files in the person's own storage, counted for the Files view.
 */
export function useOwnStorageSize(args: {
  ownFilesHere: boolean;
  view: View;
  setOwnFilesBytes: Dispatch<SetStateAction<number | null>>;
  auth: Authed;
  ownSeen: number;
  scopedFileItems: FileItem[];
}) {
  const { ownFilesHere, view, setOwnFilesBytes, auth, ownSeen, scopedFileItems } = args;
  // The Files view's size of the account's own storage (fig 8), counted when
  // the view opens and again when its files change (an upload, a delete).
  const ownRecount = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!ownFilesHere || view !== 'files') { if (!ownFilesHere) setOwnFilesBytes(null); return; }
    // Counted again once a file stored or removed here has landed, once for a batch
    // (not a listing of the whole storage for each file); the count asked last is shown.
    let alive = true;
    let asked = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const count = () => { const mine = ++asked; void ownStorageSize(auth.pubkey).then((size) => { if (alive && mine === asked) setOwnFilesBytes(size?.bytes ?? null); }); };
    const soon = () => { clearTimeout(timer); timer = setTimeout(count, 1_500); };
    ownRecount.current = soon;
    count();
    window.addEventListener(OWN_STORAGE_CHANGED, soon);
    return () => { alive = false; clearTimeout(timer); ownRecount.current = null; window.removeEventListener(OWN_STORAGE_CHANGED, soon); };
    // And when the choice changes while the files stay in the storage (closed, then open).
  }, [ownFilesHere, view, auth.pubkey, ownSeen]);
  // A file another device added or removed: counted once the list settles.
  const ownListLength = useRef(scopedFileItems.length);
  useEffect(() => {
    if (ownListLength.current === scopedFileItems.length) return;
    ownListLength.current = scopedFileItems.length;
    ownRecount.current?.();
  }, [scopedFileItems.length]);
}
