import { subscribeNativeWindowFocus } from './nativeWindowFocus';
import { detectPlatform } from './devices';
import { perFileLimit } from './attachmentValidation';
import { PRO_BASE_STORAGE_BYTES } from './pricing';
import { isDemoMode, proUnlocked } from './demo';
import { hasLiveSignIn, signInStamp, signedOutSince } from './liveSignIn';
import type { ShareCatalogPayload } from './useShareInbox';

let publishedLimit: number | null = null;
let limitGen = 0;
let publishedCatalogJson: string | null = null;
let catalogGen = 0;
let catalogWrite = Promise.resolve(true);
export const CATALOG_CLEAR_PENDING = 'privacynotes.shareCatalogClearPending';

export function watchShareCatalogClear(locked: () => boolean): () => void {
  let active = true;
  let watching: Promise<boolean> | undefined;
  function retry() {
    if (!active) return;
    // An activation can beat the previous IPC failure. Coalesce the burst
    // and retry only if no new publication has taken its place.
    if (publishedCatalogJson === 'null') {
      if (watching === catalogWrite) return;
      watching = catalogWrite;
      const gen = catalogGen;
      void catalogWrite.then((ok) => {
        if (!ok && active && gen === catalogGen) retryShareCatalogClear(locked());
      });
    } else retryShareCatalogClear(locked());
  }
  const unsubscribe = subscribeNativeWindowFocus(retry);
  const visible = () => { if (!document.hidden) retry(); };
  retry();
  window.addEventListener('focus', retry);
  window.addEventListener('pageshow', retry);
  window.addEventListener('pn-share-inbox', retry);
  document.addEventListener('visibilitychange', visible);
  return () => {
    active = false;
    unsubscribe?.();
    window.removeEventListener('pn-share-inbox', retry);
    window.removeEventListener('pageshow', retry);
    window.removeEventListener('focus', retry);
    document.removeEventListener('visibilitychange', visible);
  };
}

export function retryShareCatalogClear(locked: boolean): void {
  if (detectPlatform() !== 'ios' || isDemoMode()) return;
  try {
    // Publication already queued any pending clear. A late boot or focus
    // callback must not append a second deletion behind the fresh catalog.
    if (!locked && (publishedCatalogJson !== null || !localStorage.getItem(CATALOG_CLEAR_PENDING))) return;
  } catch {
    if (!locked) return;
  }
  void publishShareCatalog(null);
}

/**
 * Tells the iOS share extension this account's per-file limit, so a file the
 * upload would refuse is refused in the share sheet, with the reason, instead
 * of after a "Saved".
 */
export function publishShareLimit(isPro: boolean, maxTotalBytes: number) {
  if (detectPlatform() !== 'ios' || isDemoMode() || !hasLiveSignIn()) return;
  const limit = perFileLimit(proUnlocked(isPro), maxTotalBytes > PRO_BASE_STORAGE_BYTES);
  if (limit === publishedLimit) return;
  const gen = ++limitGen;
  const stamp = signInStamp();
  publishedLimit = limit;
  void import('@tauri-apps/api/core')
    .then(({ invoke }) => {
      if (gen !== limitGen || !hasLiveSignIn() || signedOutSince(stamp)) {
        if (gen === limitGen) publishedLimit = null;
        return;
      }
      return invoke('share_limit_set', { bytes: limit });
    })
    .catch((err) => {
      if (gen === limitGen) publishedLimit = null;
      console.warn('[shareInbox] limit not written:', err);
    });
}

/**
 * Mirrors non-PIN-protected task list names, Pro folder names, and tags to the
 * iOS share extension while App Lock is off. Passing `null` (when App Lock is
 * enabled, or on the Lock app button: `lockAppNow`) clears the catalog file and last-picked task list immediately so no
 * vault metadata sits readable while the app is locked.
 */
export function publishShareCatalog(catalog: ShareCatalogPayload | null): Promise<boolean> {
  if (detectPlatform() !== 'ios' || isDemoMode()) return Promise.resolve(true);
  if (catalog && !hasLiveSignIn()) return Promise.resolve(false);
  if (catalog) retryShareCatalogClear(false);
  const signature = JSON.stringify(catalog);
  if (signature === publishedCatalogJson) return catalogWrite;
  const gen = ++catalogGen;
  const stamp = signInStamp();
  publishedCatalogJson = signature;
  if (!catalog) {
    try { localStorage.setItem(CATALOG_CLEAR_PENDING, '1'); } catch { /* retry on locked boot */ }
  }
  // Finish an in-flight native write before deleting the file it creates.
  catalogWrite = catalogWrite.then(async () => {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      if (catalog && (gen !== catalogGen || !hasLiveSignIn() || signedOutSince(stamp))) {
        if (gen === catalogGen) publishedCatalogJson = null;
        return false;
      }
      await invoke('share_catalog_set', { catalog });
      if (gen === catalogGen) {
        try { localStorage.removeItem(CATALOG_CLEAR_PENDING); } catch { /* retry on boot */ }
      }
      return true;
    } catch {
      if (gen === catalogGen) publishedCatalogJson = null;
      return false;
    }
  });
  return catalogWrite;
}

export function resetShareCatalog() {
  ++limitGen;
  publishedLimit = null;
  ++catalogGen;
  publishedCatalogJson = null;
  return catalogWrite;
}
