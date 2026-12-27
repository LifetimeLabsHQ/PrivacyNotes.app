/**
 * After a clean sync pull: adopt the sealed inbox (hostile until opened) and keep
 * the vault copy. An unsigned row is refused if the server says a signed connection
 * posted it.
 */
import { onKeyEpochChange } from './keyRing';
import { onLocalDataKeyCleared, onLocalDataKeyReplaced } from './localKey';
import type { ExtensionState } from './extensionApi';
import { isDemoMode } from './demo';
import { isServerWriteBlocked } from './syncPause';
import { adoptInbox, rowsNotTakenIn } from './extensionSync/adoptInbox';
import { clearExtensionTick, keepLoginsCopy, pendingRemoval, prepareCopyKey, rememberRemoval, resetCopyState, takeFreshHalves, type RotationDeps } from './extensionSync/copyPush';
import { clearInboxKeyCache, closeIfSigned } from './extensionSync/inboxOpen';
import { guardExtensionStore, type AdoptDeps, type ExtensionSyncDeps, type ExtensionSyncResult } from './extensionSync/store';

export { decodeJson, supabaseExtensionStore } from './extensionSync/store';
export type { AdoptDeps, CopyRow, CopyWrite, ExtensionStore, ExtensionSyncDeps, ExtensionSyncResult, InboxRow } from './extensionSync/store';
export { inboxSecretOf, openInboxRow } from './extensionSync/inboxOpen';
export { createInboxNote, parseClip, parsePicture } from './extensionSync/clipAndPictures';
export { buildInboxLoginTrackers, carriesLoginEdit, editableLogin, editedLoginBody, editedLoginTrackers, parseLogin } from './extensionSync/vaultEdits';
export { canSkipExtensionTick, clearExtensionTick, copyPersonaOf, loginsCopyFull, openCopyRow, openOrganizerRow, recordExtensionTick, vaultCopy } from './extensionSync/copyPush';
export type { ExtensionTickWatermark } from './extensionSync/copyPush';

// Most accounts never connect an extension, so the pass asks the server
// whether any is connected at most every 10 minutes, and every pass only
// while one is (or a logins key is still to clean up).
const IDLE_CHECK_MS = 10 * 60 * 1000;
let known: { pubkey: string; at: number; state: ExtensionState } | null = null;
/** The pass running now, so a second never starts beside it and Remove can
 *  wait for it (`adoptInboxNow`). */
let running: Promise<unknown> | null = null;

const forgetInboxKey = () => {
  clearInboxKeyCache();
  clearExtensionTick();
};
onKeyEpochChange(forgetInboxKey);
onLocalDataKeyCleared(resetExtensionSync);
onLocalDataKeyReplaced(resetExtensionSync);

/** One pass, never two at once. The demo has no extension and never adopts. */
export async function runExtensionSync(deps: ExtensionSyncDeps): Promise<ExtensionSyncResult> {
  if (isDemoMode() || isServerWriteBlocked() || running) return { adopted: 0, settled: 0, copied: 0 };
  const isCurrent = () => deps.isCurrent() && !isServerWriteBlocked();
  if (!isCurrent() || !deps.contentKey.some(Boolean)) return { adopted: 0, settled: 0, copied: 0 };
  const contentKey = new Uint8Array(deps.contentKey);
  const pass = extensionPass({ ...deps, contentKey, isCurrent, store: guardExtensionStore(deps.store, isCurrent) });
  running = pass;
  try {
    return await pass;
  } finally {
    contentKey.fill(0);
    running = null;
  }
}

/**
 * Adopt the inbox now, for Remove in Settings > Extension: its `loginedit` rows
 * outlive the connection, so they are adopted first. Waits for a running pass;
 * returns the rows not taken in: a row for a newer app, a row another app
 * claimed, an edit that waits for the PIN.
 */
export async function adoptInboxNow(deps: AdoptDeps): Promise<{ waiting: number }> {
  if (isDemoMode() || isServerWriteBlocked()) return { waiting: 0 };
  while (running) await running.catch(() => undefined);
  const isCurrent = () => deps.isCurrent() && !isServerWriteBlocked();
  if (!isCurrent()) return { waiting: 0 };
  const scoped = { ...deps, isCurrent, store: guardExtensionStore(deps.store, isCurrent) };
  const pass = (async () => {
    await adoptInbox(scoped);
    if (!isCurrent()) return { waiting: 0 };
    return { waiting: await rowsNotTakenIn(scoped) };
  })();
  running = pass;
  try {
    return await pass;
  } finally {
    running = null;
  }
}

/** A confirmed removal never waits for the grace period for unredeemed codes. */
export async function rekeyAfterRemoval(deps: RotationDeps, id: string): Promise<void> {
  if (isDemoMode() || isServerWriteBlocked()) return;
  while (running) await running.catch(() => undefined);
  const isCurrent = () => deps.isCurrent() && !isServerWriteBlocked();
  if (!isCurrent() || isDemoMode()) return;
  resetExtensionSync();
  rememberRemoval(deps, id);
  const scoped: RotationDeps = {
    ...deps,
    isCurrent,
    store: {
      state: () => deps.store.state(),
      rekey: (oldTag, newTag, ksrv) => (isCurrent() ? deps.store.rekey(oldTag, newTag, ksrv) : Promise.resolve()),
    },
  };
  const pass = scoped.store.state().then((state) => (isCurrent() ? prepareCopyKey(scoped, state) : undefined));
  running = pass;
  try {
    await pass;
  } finally {
    running = null;
    resetExtensionSync();
  }
}

async function extensionPass(deps: ExtensionSyncDeps): Promise<ExtensionSyncResult> {
  const now = deps.now?.() ?? Date.now();
  const active = (st: ExtensionState) => st.extensions.length > 0 || st.keyTag !== null;
  let checked = false;
  if (!known || known.pubkey !== deps.pubkey || active(known.state) || pendingRemoval(deps.pubkey) || now - known.at > IDLE_CHECK_MS) {
    const state = await deps.store.state();
    if (!deps.isCurrent()) return { adopted: 0, settled: 0, copied: 0 };
    known = { pubkey: deps.pubkey, at: now, state };
    checked = true;
  }
  // The inbox is read on the 10-minute check even with no extension left:
  // clips posted before the last one was removed still become notes.
  if (!active(known.state) && !checked) return { adopted: 0, settled: 0, copied: 0 };
  const { state } = known;
  let createdFolder = false;
  const adoptDeps: ExtensionSyncDeps = deps.ensureFolder
    ? {
        ...deps,
        ensureFolder: (name, parentId) => {
          const res = deps.ensureFolder!(name, parentId);
          if (res?.created) createdFolder = true;
          return res;
        },
      }
    : deps;
  const { halves, unsigned, complete, ...inbox } = await adoptInbox(adoptDeps);
  if (createdFolder && deps.isCurrent()) await deps.pushKeys().catch(() => false);
  if (halves.length && deps.isCurrent()) inbox.settled += await takeFreshHalves(deps, state, halves);
  if (checked && complete && unsigned === 0 && deps.isCurrent()) await closeIfSigned(deps);
  if (!deps.isCurrent()) return { ...inbox, copied: 0, unsigned };
  const copyRes = await keepLoginsCopy(deps, state);
  return { ...inbox, copied: copyRes.copied, unsigned, ...(copyRes.rekeyed ? { rekeyed: true } : {}) };
}

/** Forget what the last pass learnt, so the next one asks at once (after a
 *  pairing, a Remove, or a sign-out). */
export function resetExtensionSync(): void {
  known = null;
  clearInboxKeyCache();
  resetCopyState();
}
