import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { SupabaseClient } from '@notes/shared';
import type { AttachmentStore } from '../attachmentStore';
import { db, type LocalNote } from '../db';
import { isDemoMode, proUnlocked } from '../demo';
import { emitQuotaTick, fetchQuotaUsage } from '../devices';
import { ensureNamedFolder } from '../folders';
import { reconcileOrphanBlobs, sweepBlobGC } from '../imageGC';
import type { ImageStore } from '../imageStore';
import { currentKeyEpoch } from '../keyRing';
import { hasLiveSignIn, signedOutSince, type SignInStamp } from '../liveSignIn';
import { drainVersionQueue } from '../noteVersions';
import type { PushHalt, SyncResult } from '../sync';
import { publishShareLimit } from '../useShareInbox';
import {
  hasSettingsPulled,
  hasUnpushedSettings,
  loadLocalSettings,
  syncUserSettings,
  updateLocalSettings,
  type UserSettings,
} from '../userSettings';
import { pendingBlobRetryMs } from './cadence';
import type { Authed, SyncTickRecord } from './types';

export async function runPostPullMaintenance({
  auth,
  supabase,
  syncResult,
  tick,
  hiddenPulse,
  signedInAt,
  liveNow,
  settingsPass,
  refusedOnQuota,
  passHalt,
  imageStoreRef,
  attachmentStoreRef,
  lastPendingBlobRetryRef,
  lastTrayActivityAtRef,
  settingsGenRef,
  syncQueuedRef,
  quotaRef,
  setUserSettings,
  setQuotaExceeded,
  setQuotaRefusedReason,
  setQuotaExceededSince,
  refresh,
}: {
  auth: Authed;
  supabase: SupabaseClient;
  syncResult: SyncResult;
  tick: SyncTickRecord | null;
  hiddenPulse: boolean;
  signedInAt: SignInStamp;
  liveNow: () => boolean;
  settingsPass: { readServer: boolean };
  refusedOnQuota: boolean;
  passHalt: PushHalt | null;
  imageStoreRef: MutableRefObject<ImageStore | null>;
  attachmentStoreRef: MutableRefObject<AttachmentStore | null>;
  lastPendingBlobRetryRef: MutableRefObject<number>;
  lastTrayActivityAtRef: MutableRefObject<number>;
  settingsGenRef: MutableRefObject<number>;
  syncQueuedRef: MutableRefObject<boolean>;
  quotaRef: MutableRefObject<{ usedBytes: number; maxBytes: number } | null>;
  setUserSettings: Dispatch<SetStateAction<UserSettings>>;
  setQuotaExceeded: Dispatch<SetStateAction<boolean>>;
  setQuotaRefusedReason: Dispatch<SetStateAction<'storage' | 'noteCount'>>;
  setQuotaExceededSince: Dispatch<SetStateAction<string | null>>;
  refresh: () => Promise<LocalNote[]>;
}): Promise<void> {
  // Retry quota-failed blob uploads beyond just app boot, gated by a
  // cooldown so repeat quota failures don't re-upload-then-delete on
  // every sync pass. See PENDING_BLOB_RETRY_MS.
  if (syncResult.ran && syncResult.pullOk && !isDemoMode()) {
    const now = Date.now();
    // An account in its own storage (a developer build) retries sooner: its storage may only have been away.
    const retryMs = pendingBlobRetryMs(imageStoreRef.current?.inOwnStorageNow() ?? false);
    if (now - lastPendingBlobRetryRef.current > retryMs) {
      const pendingImages = await db.imageDedup.filter((r) => r.pendingUpload === 1).count();
      const pendingAttachments = await db.attachmentDedup.filter((r) => r.pendingUpload === 1).count();
      if (pendingImages > 0 || pendingAttachments > 0) {
        lastPendingBlobRetryRef.current = now;
        imageStoreRef.current?.processPendingUploads().catch((err) =>
          console.warn('[imageStore] post-sync processPendingUploads failed:', err),
        );
        attachmentStoreRef.current?.processPendingUploads().catch((err) =>
          console.warn('[attachmentStore] post-sync processPendingUploads failed:', err),
        );
      }
    }
    // History versions made while the server could not take them.
    // The key lets the drain seal again a version queued under an earlier
    // phrase (phrase-change-reviews.md 14.5, finding 8).
    void drainVersionQueue(supabase, auth.pubkey, auth.encryptionKey).catch((err) =>
      console.warn('[note_versions] drain failed:', err),
    );
    // The browser extension: adopt its inbox, keep its logins copy. Only
    // after a pull that completed, so a partial view deletes nothing.
    // Awaited so Sync now covers extension adoption and copy updates, and
    // any newly adopted items immediately queue one push pass to reach
    // other devices and settle the inbox without waiting 30 seconds.
    await import('../extensionSync')
      .then(async (ext) => {
        if (!liveNow()) return;
        const orgDeps = {
          foldersUnlocked: () => proUnlocked(auth.isPro),
          folders: () => loadLocalSettings().folders,
          protectedViews: () => loadLocalSettings().protectedViews,
          usernameAlias: () => {
            const pg = loadLocalSettings().pwGen;
            return { email: pg.aliasEmail, domain: pg.aliasDomain };
          },
        };
        const extWm = tick
          ? {
              inboxCount: tick.data.inbox_count,
              inboxMaxAt: tick.data.inbox_max_at,
              extKeyTag: tick.data.ext_key_tag,
              extSig: tick.data.ext_sig,
              copyCount: tick.data.ext_copy_count,
              copyMaxAt: tick.data.ext_copy_max_at,
            }
          : null;
        if (
          extWm &&
          ext.canSkipExtensionTick(
            auth.pubkey,
            extWm,
            orgDeps,
            loadLocalSettings().extensionKeys,
            Date.now(),
            hiddenPulse ? { allowPeriodicSkip: true } : undefined,
          )
        ) {
          return;
        }
        const result = await ext.runExtensionSync({
          store: ext.supabaseExtensionStore(supabase, auth.pubkey),
          pubkey: auth.pubkey,
          inboxSecret: ext.inboxSecretOf(auth.pubkey, auth.phrase),
          contentKey: auth.encryptionKey,
          deviceId: auth.deviceId,
          isCurrent: () => hasLiveSignIn() && !signedOutSince(signedInAt),
          agentFolder: () => {
            const { agentFolder, folders } = loadLocalSettings();
            return agentFolder && folders.some((f) => f.id === agentFolder) ? agentFolder : null;
          },
          hasFolder: (id) => loadLocalSettings().folders.some((f) => f.id === id),
          ensureFolder: (name, parentId) => {
            if (signedOutSince(signedInAt) || !proUnlocked(auth.isPro)) return null;
            let out: { id: string; created: boolean } | null = null;
            const next = updateLocalSettings((prev) => {
              const res = ensureNamedFolder(prev.folders, name, parentId);
              if (!res) return prev;
              out = { id: res.folder.id, created: res.created };
              return res.created ? { ...prev, folders: res.folders } : prev;
            });
            if (out && (out as { id: string; created: boolean }).created) {
              settingsGenRef.current += 1;
              setUserSettings(next);
            }
            return out;
          },
          ...orgDeps,
          ...(extWm ? { serverCopyWatermark: { count: extWm.copyCount, maxAt: extWm.copyMaxAt } } : {}),
          // This pass read the server's settings: a sender that a stale
          // copy does not know yet is never refused (code review 2).
          settingsPulled: () => settingsPass.readServer && hasSettingsPulled(),
          pushKeys: async () => {
            await syncUserSettings(supabase, auth.pubkey, auth.encryptionKey, undefined, signedInAt);
            return !hasUnpushedSettings();
          },
          readKeys: () => loadLocalSettings().extensionKeys,
          saveKeys: (update) => {
            if (signedOutSince(signedInAt)) return;
            let changed = false;
            const next = updateLocalSettings((prev) => {
              const keys = update(prev.extensionKeys);
              changed = keys !== prev.extensionKeys;
              return changed ? { ...prev, extensionKeys: keys } : prev;
            });
            if (!changed) return;
            settingsGenRef.current += 1;
            setUserSettings(next);
          },
        });
        if (!liveNow()) return;
        if (extWm) {
          if (result.adopted === 0 && result.settled === 0 && result.copied === 0 && !result.rekeyed) {
            ext.recordExtensionTick(auth.pubkey, extWm, orgDeps, loadLocalSettings().extensionKeys);
          } else {
            ext.clearExtensionTick();
            lastTrayActivityAtRef.current = Date.now();
          }
        }
        if (result.adopted > 0) {
          lastTrayActivityAtRef.current = Date.now();
          await refresh();
          if (!liveNow()) return;
          if (!refusedOnQuota && !passHalt) syncQueuedRef.current = true;
        }
      })
      .catch((err) => console.warn('[extension] pass failed:', err));
    // Sweep the deferred blob GC queue. Cheap when the queue is
    // empty (one indexed Dexie query), so no cooldown needed like the
    // pending-upload retry above.
    if (imageStoreRef.current) {
      void sweepBlobGC(imageStoreRef.current, attachmentStoreRef.current, {
        supabase, pubkey: auth.pubkey, encryptionKey: auth.encryptionKey,
      }).then((mutated) => {
        if (mutated <= 0 || !liveNow()) return;
        void fetchQuotaUsage(supabase, Boolean(auth.isPro))
          .then((q) => {
            if (!liveNow()) return;
            quotaRef.current = { usedBytes: q.totalBytes + q.imageBytes, maxBytes: q.maxTotalBytes };
            emitQuotaTick({ pubkey: auth.pubkey, quota: q, at: Date.now() });
            publishShareLimit(auth.isPro ?? false, q.maxTotalBytes);
            if (q.quotaExceededSince) {
              setQuotaExceeded(true);
              setQuotaRefusedReason('storage');
              setQuotaExceededSince(q.quotaExceededSince);
            } else if (!refusedOnQuota) {
              setQuotaExceeded(false);
              setQuotaRefusedReason('storage');
              setQuotaExceededSince(null);
            }
          })
          .catch(() => { /* unknown is not under quota */ });
      }).catch((err) =>
        console.warn('[imageGC] sweepBlobGC failed:', err),
      );
      // Reclaim blobs nothing tracks any more - the backstop for every
      // orphan source the queue cannot cover (sign-out wipes it, only the
      // deleting device ever held it, several delete paths never enqueue).
      // Self-throttled to once a day and gated on a provably complete
      // local mirror; see reconcileOrphanBlobs.
      void reconcileOrphanBlobs(
        supabase, auth.pubkey, auth.encryptionKey, imageStoreRef.current,
      ).catch((err) => console.warn('[imageGC] reconcileOrphanBlobs failed:', err));
    }
    // After a phrase change, data written under an earlier phrase is
    // encrypted again in the background, at most once in ten minutes and
    // never again once it finished. An account that never changed its
    // phrase loads nothing and asks nothing.
    if (currentKeyEpoch() > 1) {
      void import('../reencryptPass')
        .then((pass) => pass.startReencryptPass({
          supabase,
          pubkey: auth.pubkey,
          syncKey: auth.encryptionKey,
          isCurrent: () => hasLiveSignIn() && !signedOutSince(signedInAt),
        }))
        .catch((err) => console.warn('[reencrypt] pass failed:', err));
    }
  }
}
