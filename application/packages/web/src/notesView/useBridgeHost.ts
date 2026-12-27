import type { BridgeRuntimeStatus, BridgeController } from '../bridge/bridgeHost';
import { useState, useRef, useEffect, type RefObject, type MutableRefObject } from 'react';
import { proUnlocked, isDemoMode } from '../demo';
import { localAccessShown } from '../cliRelease';
import { searchIndexReady } from '../search';
import { filterNotesByListSearch } from '../notesViewUtils';
import type { Authed } from './shellTypes';
import type { LocalNote } from '../db';
import type { UserSettings } from '../userSettings';
import type { SpaceId } from '../spaces';
import type { ImageStore } from '../imageStore';
import type { useShellState } from './useShellState';

/**
 * The desktop bridge host for the local command line and MCP access: mounted while the notes view is live,
 * stopped on every unmount, never in the demo.
 * Moved out of NotesView.tsx as one unbroken run of statements; NotesView calls it where the run was, so hook and effect order hold.
 */
export function useBridgeHost(args: {
  taskPort: import('./useStandalone').TaskPort;
  shell: ReturnType<typeof useShellState>;
  sideNoteId: string | null;
  auth: Authed;
  localReadDone: boolean;
  scheduleSync: () => void;
  recordEdit: (id: string, before: LocalNote | undefined, bodyAfter?: string) => void;
  mutateFolders: (updater: (prev: UserSettings) => UserSettings, space?: SpaceId) => void;
  lastRefreshedNotesRef: RefObject<LocalNote[]>;
  refresh: () => Promise<LocalNote[]>;
  editingBodyRef: MutableRefObject<Map<string, string>>;
  flushEditingBodyRef: RefObject<() => void>;
  imageStoreRef: RefObject<ImageStore | null>;
  userSettings: UserSettings;
}) {
  const {
    taskPort, shell, sideNoteId, auth, localReadDone, scheduleSync, recordEdit, mutateFolders, lastRefreshedNotesRef, refresh,
    editingBodyRef, flushEditingBodyRef, imageStoreRef, userSettings,
  } = args;
  const { allNotes, latestSelectedIdRef, setSelectedFolder } = shell;
  // Desktop local CLI/MCP bridge host. Mounted only while
  // NotesView is live; any unmount stops the listener (L15).
  const [bridgeStatus, setBridgeStatus] = useState<BridgeRuntimeStatus>('off');
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [bridgeActivityTick, setBridgeActivityTick] = useState(0);
  const bridgeControllerRef = useRef<BridgeController | null>(null);
  const sideNoteIdRef = useRef<string | null>(null);
  sideNoteIdRef.current = sideNoteId;
  const taskPortRef = useRef(taskPort);
  taskPortRef.current = taskPort;
  const bridgeIsProRef = useRef(proUnlocked(auth.isPro));
  bridgeIsProRef.current = proUnlocked(auth.isPro);
  const bridgeLocalReadDoneRef = useRef(localReadDone);
  bridgeLocalReadDoneRef.current = localReadDone;
  const bridgeScheduleSyncRef = useRef(scheduleSync);
  bridgeScheduleSyncRef.current = scheduleSync;
  const bridgeRecordEditRef = useRef(recordEdit);
  bridgeRecordEditRef.current = recordEdit;
  const bridgeMutateFoldersRef = useRef(mutateFolders);
  bridgeMutateFoldersRef.current = mutateFolders;
  const bridgeAllNotesRef = useRef(allNotes);
  bridgeAllNotesRef.current = allNotes;
  useEffect(() => {
    if (!localAccessShown() || isDemoMode()) return;
    let cancelled = false;
    let ctrl: BridgeController | null = null;
    void import('../bridge/bridgeHost').then(({ mountBridgeHost }) => {
      if (cancelled) return;
      ctrl = mountBridgeHost(
        {
          account: auth.pubkey,
          taskScope: () => taskPortRef.current.scope,
          isPro: () => bridgeIsProRef.current,
          isReady: () => bridgeLocalReadDoneRef.current && (searchIndexReady() || bridgeAllNotesRef.current.length === 0),
          candidateNotes: () => (bridgeAllNotesRef.current.length > 0 ? bridgeAllNotesRef.current : lastRefreshedNotesRef.current),
          searchCandidates: (q, list) => filterNotesByListSearch(q, list).map((n) => n.id),
          refresh,
          scheduleSync: () => bridgeScheduleSyncRef.current(),
          openNoteIds: () => {
            const ids = new Set(taskPortRef.current.openTasks);
            if (latestSelectedIdRef.current) ids.add(latestSelectedIdRef.current);
            if (sideNoteIdRef.current) ids.add(sideNoteIdRef.current);
            return ids;
          },
          hasBufferedTyping: (id) => editingBodyRef.current.has(id),
          flushEditingBody: () => flushEditingBodyRef.current(),
          recordEdit: (id, before, bodyAfter) => bridgeRecordEditRef.current(id, before, bodyAfter),
          mutateFolders: (updater) => bridgeMutateFoldersRef.current(updater),
          onFolderDeleted: (deletedId) => setSelectedFolder((cur) => (cur === deletedId ? null : cur)),
          readImage: async (imageId) => (imageStoreRef.current ? imageStoreRef.current.getImage(imageId) : null),
          attachImage: async (bytes, mimeType, filename) => {
            if (!imageStoreRef.current) return { failure: 'failed' as const, message: 'Image store unavailable' };
            const { storePictureQuietly } = await import('../EncryptedImage');
            const ext = mimeType.split('/')[1] || 'png';
            const safeName = filename && filename.trim() ? filename.trim() : `image.${ext}`;
            const copy = new Uint8Array(bytes.byteLength);
            copy.set(bytes);
            const file = new File([copy.buffer], safeName, { type: mimeType });
            const res = await storePictureQuietly(file, 0);
            if ('failure' in res) return res;
            return { uuid: res.uuid, bytes: res.bytes ?? res.stored, mimeType: res.mimeType || mimeType };
          },
          onActivity: () => setBridgeActivityTick((n) => n + 1),
        },
        (nextStatus, nextError) => {
          setBridgeStatus(nextStatus);
          setBridgeError(nextError);
        },
      );
      bridgeControllerRef.current = ctrl;
      void ctrl.syncListener();
    });
    return () => {
      cancelled = true;
      ctrl?.dispose();
      if (bridgeControllerRef.current === ctrl) bridgeControllerRef.current = null;
      setBridgeStatus('off');
      setBridgeError(null);
    };
  }, [auth.pubkey, refresh, editingBodyRef]);
  // Keep listener state aligned whenever Pro status or the folder list changes (5.1, 5.2).
  useEffect(() => {
    void bridgeControllerRef.current?.syncListener();
  }, [auth.isPro, userSettings.folders]);
  return { bridgeStatus, bridgeError, bridgeActivityTick, bridgeControllerRef };
}
