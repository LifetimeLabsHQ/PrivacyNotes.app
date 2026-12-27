import { useLocalTruthOnly, isUnsyncedLocalVault } from '../localOnly';
import { type QuotaUsage, recalculateQuota, fetchQuotaUsage, onQuotaTick } from '../devices';
import { useState, useRef, useCallback, useEffect, useMemo, type Dispatch, type SetStateAction, type RefObject } from 'react';
import { isDemoMode } from '../demo';
import { sweepLocalOnlyBlobGC } from '../imageGC';
import { resolvePrefs, type ListPrefsStore } from '../listPrefs';
import { extractFileItems, visibleFileItems } from '../filesListModel';
import { collectAllBlobUuids, computeVaultStorage } from '../vaultStorage';
import { inSection } from '../sectionLock';
import { deriveDisplayTitle } from '../notesViewUtils';
import { noteSpace } from '../spaces';
import type { FooterStorage } from './AppFooter';
import { db, restoredPartPrefix, type LocalNote } from '../db';
import { readImageSizes, listImageSizes } from '../imageStore';
import type { SupabaseClient } from '@notes/shared';
import type { Authed } from './shellTypes';
import type { View } from '../views';
import type { useShellState } from './useShellState';
import type { useSpacesState } from './useSpacesState';

/**
 * The quota the storage bars show, and `refreshStorage`.
 * Two of its names live in `useStorageSizes`, which is called further down: it takes the absent set as a getter
 * and the scan tick's setter as a lambda.
 */
export function useStorageQuota(args: {
  absentBlobs: { readonly current: Set<string> };
  setStorageSizeScanTick: Dispatch<SetStateAction<number>>;
  unsyncedLocal: boolean;
  supabase: SupabaseClient;
  auth: Authed;
  quotaRef: RefObject<{ usedBytes: number; maxBytes: number; } | null>;
}) {
  const { absentBlobs, setStorageSizeScanTick, unsyncedLocal, supabase, auth, quotaRef } = args;
  const localTruth = useLocalTruthOnly();

  // Quota for the storage bars (Files view + Trash view).
  const [viewQuota, setViewQuota] = useState<QuotaUsage | null>(null);
  const lastViewQuotaAtRef = useRef<{ pubkey: string; at: number } | null>(null);
  /** Recompute blob bytes from Storage ground truth, then re-read the
   *  counters into the bar. The recalc is what makes a drifted image_bytes
   *  self-heal on view; it counts every stored file (migration 0136), so a
   *  file the user just deleted shows as freed once it leaves Storage, after
   *  the deferred-GC sweep or the nightly purge. Best-effort -
   *  recalculateQuota handles its own errors. Declared up here because every
   *  destructive path below chains off it. */
  const refreshStorage = useCallback(() => {
    absentBlobs.current.clear();
    setStorageSizeScanTick((n) => n + 1);
    if (unsyncedLocal || isUnsyncedLocalVault()) return Promise.resolve();
    return recalculateQuota(supabase)
      .then(() => fetchQuotaUsage(supabase, auth.isPro ?? false))
      .then((q) => {
        // One source of truth: the upload gates read quotaRef, the pane
        // hints read viewQuota - feed both from the same server read so
        // they can never disagree (backlog #131).
        quotaRef.current = { usedBytes: q.totalBytes + q.imageBytes, maxBytes: q.maxTotalBytes };
        setViewQuota(q);
      })
      // A refused read leaves both holders at their last known figure, which
      // is what every caller here wants: they call this to repaint a bar
      // after a delete, and none of them can act on a failure. Swallowed in
      // one place because several call sites are bare and a rejection from
      // any of them is an unhandled one.
      .catch((err) => { console.warn('[storage] quota refresh failed:', err); });
  }, [supabase, auth.isPro, unsyncedLocal]);

  // Periodic local-only blob GC: purges cached local images/attachments whose
  // 24h grace period has elapsed and that are no longer referenced by any live
  // note or flushStash. Never touches Supabase Storage.
  useEffect(() => {
    if (!localTruth || isDemoMode()) return;
    const timer = window.setTimeout(() => { void sweepLocalOnlyBlobGC(); }, 10_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void sweepLocalOnlyBlobGC();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [localTruth]);
  return { localTruth, viewQuota, setViewQuota, lastViewQuotaAtRef, refreshStorage };
}

/**
 * File items, the blob size map and its scan tick, the vault's storage breakdown and the one figure every ring reads.
 */
export function useStorageSizes(args: {
  shell: ReturnType<typeof useShellState>;
  spacesBag: ReturnType<typeof useSpacesState>;
  listedNotes: LocalNote[];
  listPrefsStore: ListPrefsStore;
  ownFilesHere: boolean;
  isNoteLocked: (n: LocalNote) => boolean;
  shutViews: ReadonlySet<View>;
  viewQuota: QuotaUsage | null;
  ownSeen: number;
}) {
  const { shell, spacesBag, listedNotes, listPrefsStore, ownFilesHere, isNoteLocked, shutViews, viewQuota, ownSeen } = args;
  const { view, allNotes, setSettingsCategory, setSettingsRow, setSettingsLanding, setShowSettings } = shell;
  const { spacesOn, spaceName, spaceOfFolder } = spacesBag;
  // Files view - extract all image + attachment references from note bodies.
  const rawFileItems = useMemo(
    () => extractFileItems(listedNotes),
    [listedNotes]
  );

  // Known encrypted blob sizes across EVERY note (live, archived, trashed,
  // every Space). Hydrated from local IndexedDB first (dedup, remembered kv,
  // and local cache fallback), then resolved once against remote storage for
  // any image or unsized file-picture whose size is not yet known locally.
  const [allImageSizes, setAllImageSizes] = useState<Map<string, number>>(() => new Map());
  const [unresolvedImageSizes, setUnresolvedImageSizes] = useState(false);
  const [storageSizeScanTick, setStorageSizeScanTick] = useState(0);
  // An account whose files are in its own storage (a developer build only):
  // the listing above walks the person's whole bucket, at their provider's
  // cost, and the rings do not count those files, so it runs only in the
  // Files view or once Settings > Storage > Usage or a refresh asks, as it did
  // for every account before v0.847.
  const sizeListingNow = !(ownFilesHere) || view === 'files' || storageSizeScanTick > 0;
  const allBlobUuids = useMemo(() => collectAllBlobUuids(allNotes), [allNotes]);
  const allImageUuidsKey = allBlobUuids.imageUuids.join(',');
  const allFileUuidsKey = allBlobUuids.fileUuids.join(',');

  // Enrich Files list image items from the shared size map.
  const fileItems = useMemo(
    () => (allImageSizes.size > 0
      ? rawFileItems.map((f) => {
          if (f.kind !== 'image' || f.size > 0) return f;
          const sz = allImageSizes.get(f.uuid);
          return sz ? { ...f, size: sz } : f;
        })
      : rawFileItems),
    [rawFileItems, allImageSizes],
  );

  // PIN-gated ids across ALL notes (including Archive, Trash and other Spaces)
  // so Usage never leaks filenames or untitled body snippets for locked notes.
  // Pre-filter to candidates carrying the PIN flag or a shut section so normal
  // renders with zero protected items skip scanning the full vault.
  const allProtectedCandidates = useMemo(
    () => (shutViews.size > 0 ? allNotes.filter((n) => n.pinProtected === 1 || inSection(n, shutViews)) : allNotes.filter((n) => n.pinProtected === 1)),
    [allNotes, shutViews],
  );
  const allGatedIdsKey = allProtectedCandidates.length === 0
    ? ''
    : allProtectedCandidates.filter(isNoteLocked).map((n) => n.id).join(' ');

  const fileCount = useMemo(
    () => visibleFileItems(rawFileItems, new Set(allGatedIdsKey ? allGatedIdsKey.split(' ') : []), resolvePrefs(listPrefsStore, 'files')).length,
    [rawFileItems, allGatedIdsKey, listPrefsStore],
  );

  // Local vault storage breakdown (Files + Notes + Trash across all Spaces,
  // Archive and shut sections) - drives the user-facing storage rings and Usage tab.
  const vaultStorage = useMemo(
    () => computeVaultStorage(allNotes, allImageSizes, {
      gatedNoteIds: allGatedIdsKey ? new Set(allGatedIdsKey.split(' ')) : new Set(),
      isAbsent: (n) => shutViews.size > 0 && inSection(n, shutViews),
      titleOf: (n, gated) => deriveDisplayTitle(n, gated),
      spaceLabelOf: (n) => {
        if (!spacesOn) return null;
        return spaceName(noteSpace(n, spaceOfFolder));
      },
    }),
    [allNotes, allImageSizes, allGatedIdsKey, shutViews, spacesOn, spaceOfFolder, spaceName],
  );

  // Displayed storage bytes: the local vault sum once local notes and image
  // sizes have resolved (drops immediately on delete and matches Settings >
  // Storage > Usage). Falls back to server quota while a fresh sign-in has
  // not pulled yet or while unresolved image sizes are still fetching/offline.
  // An account whose files are in its own storage (a developer build only,
  // decision 8): they do not count here
  // , so the rings and gauges count the notes alone, the trash's included,
  // as the ring's label then says, and Settings > Storage > Usage the same.
  const displayStorageUsedBytes =
    ownFilesHere
      ? viewQuota && allNotes.length === 0 && viewQuota.noteCount > 0
        ? viewQuota.totalBytes
        : vaultStorage.notesBytes + vaultStorage.trashNotesBytes
      : viewQuota && ((allNotes.length === 0 && viewQuota.noteCount > 0) || unresolvedImageSizes)
        ? viewQuota.totalBytes + viewQuota.imageBytes
        : vaultStorage.totalBytes;

  // The footer's storage ring (#791): the same figure the Files gauge shows.
  const footerStorage = useMemo((): FooterStorage | undefined => (viewQuota && viewQuota.maxTotalBytes > 0
    ? {
        usedBytes: displayStorageUsedBytes,
        maxBytes: viewQuota.maxTotalBytes,
        // A new landing remounts Settings when it is already open, so the open
        // panel moves to Storage as the Files gauge's door does (#1220).
        onOpen: () => { setSettingsCategory('storage'); setSettingsRow(undefined); setSettingsLanding((n) => n + 1); setShowSettings(true); },
      }
    : undefined),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the setters are stable state setters
  [viewQuota, displayStorageUsedBytes]);

  /** Blob uuids a full listing did not find, held for this session only. */
  const absentBlobs = useRef<Set<string>>(new Set());
  /** The choice of store the absent set was read under (a developer build only, own-storage.md). */
  const absentUnderChoice = useRef(ownSeen);
  return {
    rawFileItems, setAllImageSizes, setUnresolvedImageSizes, storageSizeScanTick, setStorageSizeScanTick, sizeListingNow,
    allBlobUuids, allImageUuidsKey, allFileUuidsKey, fileItems, fileCount, vaultStorage, displayStorageUsedBytes, footerStorage, absentBlobs,
    absentUnderChoice,
  };
}

/**
 * The effects that read sizes and quota: the absent-set reset, the size scan, the footer quota and the Files and Trash poll.
 */
export function useStorageReads(args: {
  shell: ReturnType<typeof useShellState>;
  storageQuota: ReturnType<typeof useStorageQuota>;
  storageSizes: ReturnType<typeof useStorageSizes>;
  ownSeen: number;
  auth: Authed;
  supabase: SupabaseClient;
  quotaRef: RefObject<{ usedBytes: number; maxBytes: number; } | null>;
  viewQuotaRef: { readonly current: QuotaUsage | null };
}) {
  const { shell, storageQuota, storageSizes, ownSeen, auth, supabase, quotaRef, viewQuotaRef } = args;
  const { unsyncedLocal, view } = shell;
  const { lastViewQuotaAtRef, setViewQuota, refreshStorage } = storageQuota;
  const {
    absentUnderChoice, absentBlobs, allBlobUuids, setAllImageSizes, setUnresolvedImageSizes, sizeListingNow, allImageUuidsKey,
    allFileUuidsKey, storageSizeScanTick,
  } = storageSizes;
  // The account's store changed since the absent set was read (our storage,
  // then the person's, say): what one did not find, the other may hold. An
  // effect of its own, before the listing's, which runs after it in the same
  // commit (the listing's own effect re-runs on ownSeen too).
  useEffect(() => {
    if (absentUnderChoice.current !== ownSeen) {
      absentUnderChoice.current = ownSeen;
      absentBlobs.current.clear();
    }
  }, [ownSeen]);

  useEffect(() => {
    const { imageUuids, fileUuids, unsizedFileUuids } = allBlobUuids;
    if (imageUuids.length === 0 && fileUuids.length === 0) {
      setAllImageSizes((prev) => (prev.size === 0 ? prev : new Map()));
      setUnresolvedImageSizes(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      const sizeMap = new Map<string, number>();
      // 1. Local dedup caches (fast, no network). Keyed by content hash, so
      //    only the uploading device holds a row.
      if (imageUuids.length > 0) {
        const localImgs = await db.imageDedup.where('uuid').anyOf(imageUuids).toArray();
        for (const r of localImgs) if (r.encryptedSize) sizeMap.set(r.uuid, r.encryptedSize);
      }
      if (fileUuids.length > 0) {
        const localFiles = await db.attachmentDedup.where('uuid').anyOf(fileUuids).toArray();
        for (const r of localFiles) if (r.encryptedSize) sizeMap.set(r.uuid, r.encryptedSize);
      }
      // 2. Sizes an earlier listing already resolved (db.kv cache shared
      //    across boots on secondary devices).
      const remembered = await readImageSizes();
      for (const u of imageUuids) {
        if (sizeMap.has(u)) continue;
        const sz = remembered[u];
        if (sz) sizeMap.set(u, sz);
      }
      for (const u of fileUuids) {
        if (sizeMap.has(u)) continue;
        const sz = remembered[u];
        if (sz) sizeMap.set(u, sz);
      }
      // 3. Local decrypted blob caches (covers local-only restored backups
      //    and offline devices that have no dedup or remote listing rows).
      const missingLocalImgs = imageUuids.filter((u) => !sizeMap.has(u));
      if (missingLocalImgs.length > 0) {
        const cachedImgs = await db.imageCache.where('id').anyOf(missingLocalImgs).toArray();
        for (const r of cachedImgs) if (r.data?.byteLength) sizeMap.set(r.id, r.data.byteLength);
      }
      const missingLocalFiles = fileUuids.filter((u) => !sizeMap.has(u));
      if (missingLocalFiles.length > 0) {
        // The first restored part carries the whole file's size. A cursor
        // releases each payload before reading the next file.
        const firstParts = new Map(missingLocalFiles.map((uuid) => [restoredPartPrefix(uuid) + 0, uuid]));
        await db.attachmentCache.where('id').anyOf([...missingLocalFiles, ...firstParts.keys()]).each((row) => {
          const uuid = firstParts.get(row.id);
          if (uuid && sizeMap.has(uuid)) return;
          const size = row.meta?.size || (uuid ? 0 : row.data?.byteLength);
          if (size > 0) sizeMap.set(uuid ?? row.id, size);
        });
      }
      if (cancelled) return;

      // 4. Remote storage listing for any image or unsized file-picture
      //    (`![alt](pn:file/<uuid>)`) still missing a size. Runs once and
      //    persists into db.kv via listImageSizes; skipped in demo/local-only.
      const remoteCandidates = [...imageUuids, ...unsizedFileUuids];
      const missing = remoteCandidates.filter(
        (u) => !sizeMap.has(u) && !absentBlobs.current.has(u),
      );
      if (missing.length > 0 && sizeListingNow && !isDemoMode() && !unsyncedLocal && !isUnsyncedLocalVault() && auth.pubkey) {
        setUnresolvedImageSizes(true);
        setAllImageSizes(new Map(sizeMap));
        try {
          const { sizes, absent } = await listImageSizes(supabase, auth.pubkey, missing);
          for (const [uuid, sz] of sizes) sizeMap.set(uuid, sz);
          for (const uuid of absent) absentBlobs.current.add(uuid);
          if (cancelled) return;
          for (const uuid of missing) {
            const sz = sizeMap.get(uuid);
            if (!sz) continue;
            const rec = await db.imageDedup.where('uuid').equals(uuid).first();
            if (rec) await db.imageDedup.put({ ...rec, encryptedSize: sz });
          }
        } catch { /* offline - keep unresolved flag so server quota stands in */ }
      }
      if (cancelled) return;
      const stillMissing = !isDemoMode() && !unsyncedLocal && !isUnsyncedLocalVault() && Boolean(auth.pubkey) &&
        remoteCandidates.some((u) => !sizeMap.has(u) && !absentBlobs.current.has(u));
      setUnresolvedImageSizes(stillMissing);
      setAllImageSizes(sizeMap);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keys track allBlobUuids
  }, [allImageUuidsKey, allFileUuidsKey, supabase, auth.pubkey, unsyncedLocal, storageSizeScanTick, sizeListingNow, ownSeen]);

  // One quota read at start for the footer's storage ring (#791), which
  // every screen shows: no recount, which the Files and Trash panes run on
  // open. Demo reads its inert defaults and touches no server. Local-only
  // vaults hold no server quota and skip all backend calls.
  useEffect(() => {
    if (unsyncedLocal || isUnsyncedLocalVault()) return;
    let stale = false;
    const unsub = onQuotaTick((ev) => {
      if (stale || ev.pubkey !== auth.pubkey) return;
      lastViewQuotaAtRef.current = { pubkey: ev.pubkey, at: ev.at };
      setViewQuota((prev) => (JSON.stringify(prev) === JSON.stringify(ev.quota) ? prev : ev.quota));
    });
    void fetchQuotaUsage(supabase, auth.isPro ?? false).then((q) => {
      if (stale) return;
      quotaRef.current = { usedBytes: q.totalBytes + q.imageBytes, maxBytes: q.maxTotalBytes };
      lastViewQuotaAtRef.current = { pubkey: auth.pubkey, at: Date.now() };
      setViewQuota((prev) => prev ?? q);
    }).catch(() => { /* the ring waits for the next read */ });
    return () => {
      stale = true;
      unsub();
    };
  }, [supabase, auth.isPro, auth.pubkey, unsyncedLocal]);

  useEffect(() => {
    if (unsyncedLocal || isUnsyncedLocalVault()) return;
    if (view !== 'files' && view !== 'trash') return;
    void refreshStorage();
    let stale = false;
    let busy = false;
    const readQuota = () => {
      if (document.hidden || busy || isDemoMode() || unsyncedLocal || isUnsyncedLocalVault()) return;
      const last = lastViewQuotaAtRef.current;
      if (viewQuotaRef.current !== null && last?.pubkey === auth.pubkey && Date.now() - last.at < 60_000) return;
      busy = true;
      void fetchQuotaUsage(supabase, auth.isPro ?? false).then((q) => {
        if (stale) return;
        quotaRef.current = { usedBytes: q.totalBytes + q.imageBytes, maxBytes: q.maxTotalBytes };
        lastViewQuotaAtRef.current = { pubkey: auth.pubkey, at: Date.now() };
        // The same numbers keep the same object, or this poll renders
        // the whole view again (issue #643).
        setViewQuota((prev) => (JSON.stringify(prev) === JSON.stringify(q) ? prev : q));
      }).catch(() => { /* retain the last successful quota */ }).finally(() => { busy = false; });
    };
    window.addEventListener('focus', readQuota);
    document.addEventListener('visibilitychange', readQuota);
    const timer = window.setInterval(readQuota, 5 * 60_000);
    return () => {
      stale = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', readQuota);
      document.removeEventListener('visibilitychange', readQuota);
    };
  }, [view, refreshStorage, supabase, auth.isPro, auth.pubkey, unsyncedLocal]);
}
