import { useEffect, useRef } from 'react';
import type { AttachmentStore } from './attachmentStore';
import { hasLiveSignIn, signedOutSince, signInStamp } from './liveSignIn';
import { gcOnNotesDelete } from './imageGC';
import type { ImageStore } from './imageStore';
import { purgeExpiredTrash, trashPurgeMayRun } from './trashPurge';
import { onCleanPull } from './pullState';
import { loadLocalSettings } from './userSettings';

/**
 * Runs the trash auto-purge once per app open, once `ready` (a sync pass has
 * pulled notes and settings) or in demo mode; trashPurge.ts says why never
 * earlier. The days come from the settings cache, which state can lag, so
 * `dayCount` only re-runs the check.
 */
export function useTrashAutoPurge({
  ready,
  demo,
  trashedCount,
  dayCount,
  imageStoreRef,
  attachmentStoreRef,
  refresh,
  runSync,
  refreshStorage,
}: {
  ready: boolean;
  demo: boolean;
  trashedCount: number;
  dayCount: number;
  imageStoreRef: { readonly current: ImageStore | null };
  attachmentStoreRef: { readonly current: AttachmentStore | null };
  refresh: () => Promise<unknown>;
  runSync: () => Promise<void>;
  refreshStorage: () => void;
}): void {
  const ranRef = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!trashPurgeMayRun(ready, demo)) return;
    if (trashedCount === 0) return;
    const stamp = signInStamp();
    const current = () => mounted.current && (demo || (hasLiveSignIn() && !signedOutSince(stamp)));
    const check = async () => {
      if (ranRef.current || !current()) return;
      const days = loadLocalSettings().autoDeleteTrashDays;
      if (days <= 0) return;
      ranRef.current = true;
      const purged = await purgeExpiredTrash(days, demo, Date.now(), () => { ranRef.current = false; });
      if (!current() || purged.length === 0) return;
      if (!demo) {
        // The conditional push owns the file queue and the note refresh.
        await runSync();
        if (current()) refreshStorage();
        return;
      }
      await refresh();
      if (current() && imageStoreRef.current) {
        await gcOnNotesDelete(imageStoreRef.current, purged, attachmentStoreRef.current);
      }
    };
    const attempt = () => { void check().catch(() => { ranRef.current = false; }); };
    attempt();
    if (!demo) return onCleanPull(attempt);
  }, [ready, demo, trashedCount, dayCount, imageStoreRef, attachmentStoreRef, refresh, runSync, refreshStorage]);
}
