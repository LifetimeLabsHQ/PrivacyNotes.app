declare global {
  interface Window {
    /** Installed by MainActivity.kt in the Android app; absent everywhere else. */
    __pnInstaller?: { get: () => string };
  }
}

/**
 * Whether an app store installed this build and so keeps it updated; a raw
 * sideload has no updater, hence AndroidUpdateToast. KNOWN_STORES is an
 * allowlist: an unlisted installer costs one redundant toast, where a
 * denylist would leave a store's users on an old build with no prompt.
 */
const KNOWN_STORES = new Set([
  // https://zapstore.dev
  'dev.zapstore.app',
  // github.com/ImranR98/Obtainium, plus the id its F-Droid build ships under.
  'dev.imranr.obtainium',
  'dev.imranr.obtainium.fdroid',
]);

/**
 * The installing package, or null off Android and on a raw sideload.
 *
 * Read once: Android cannot change it while the app runs, and the bridge hop
 * is a synchronous JNI call.
 */
function readInstaller(): string | null {
  try {
    const value = window.__pnInstaller?.get();
    return value ? value : null;
  } catch {
    // No bridge (web, desktop, iOS) or a binder failure: treat as unknown,
    // which the allowlist below reads as a sideload.
    return null;
  }
}

const INSTALLER = readInstaller();

/** The allowlist decision on its own, so a test can state it without a webview. */
export function isStoreInstaller(pkg: string | null): boolean {
  return pkg !== null && KNOWN_STORES.has(pkg);
}

export function installedByStore(): boolean {
  return isStoreInstaller(INSTALLER);
}
