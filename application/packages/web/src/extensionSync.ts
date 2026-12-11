/**
 * After a clean sync pull: adopt the sealed inbox (hostile until opened) and keep
 * the vault copy. An unsigned row is refused if the server says a signed connection
 * posted it.
 */
import { onKeyEpochChange } from './keyRing';
import { onLocalDataKeyCleared, onLocalDataKeyReplaced } from './localKey';
import type { ExtensionState } from './extensionApi';
import { isDemoMode } from './demo';
import { adoptInbox, rowsNotTakenIn } from './extensionSync/adoptInbox';
import { clearExtensionTick, keepLoginsCopy, resetCopyState, takeFreshHalves } from './extensionSync/copyPush';
import { clearInboxKeyCache, closeIfSigned } from './extensionSync/inboxOpen';
import type { AdoptDeps, ExtensionSyncDeps, ExtensionSyncResult } from './extensionSync/store';

export { decodeJson, supabaseExtensionStore } from './extensionSync/store';
export type { AdoptDeps, CopyRow, CopyWrite, ExtensionStore, ExtensionSyncDeps, ExtensionSyncResult, InboxRow } from './extensionSync/store';
export { inboxSecretOf, openInboxRow } from './extensionSync/inboxOpen';
export { createInboxNote, parseClip, parsePicture } from './extensionSync/clipAndPictures';
export { carriesLoginEdit, editableLogin, editedLoginBody, editedLoginTrackers, parseLogin } from './extensionSync/vaultEdits';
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
  if (isDemoMode() || running) return { adopted: 0, settled: 0, copied: 0 };
  const pass = extensionPass(deps);
  running = pass;
  try {
    return await pass;
  } finally {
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
  if (isDemoMode()) return { waiting: 0 };
  while (running) await running.catch(() => undefined);
  const pass = (async () => {
    await adoptInbox(deps);
    return { waiting: await rowsNotTakenIn(deps) };
  })();
  running = pass;
  try {
    return await pass;
  } finally {
    running = null;
  }
}

async function extensionPass(deps: ExtensionSyncDeps): Promise<ExtensionSyncResult> {
  const now = deps.now?.() ?? Date.now();
  const active = (st: ExtensionState) => st.extensions.length > 0 || st.keyTag !== null;
  let checked = false;
  if (!known || known.pubkey !== deps.pubkey || active(known.state) || now - known.at > IDLE_CHECK_MS) {
    known = { pubkey: deps.pubkey, at: now, state: await deps.store.state() };
    checked = true;
  }
  // The inbox is read on the 10-minute check even with no extension left:
  // clips posted before the last one was removed still become notes.
  if (!active(known.state) && !checked) return { adopted: 0, settled: 0, copied: 0 };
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
  if (halves.length) inbox.settled += await takeFreshHalves(deps, known.state, halves);
  if (checked && complete && unsigned === 0 && deps.isCurrent()) await closeIfSigned(deps);
  const copyRes = active(known.state) ? await keepLoginsCopy(deps, known.state) : { copied: 0, rekeyed: false };
  return { ...inbox, copied: copyRes.copied, unsigned, ...(copyRes.rekeyed ? { rekeyed: true } : {}) };
}

/** Forget what the last pass learnt, so the next one asks at once (after a
 *  pairing, a Remove, or a sign-out). */
export function resetExtensionSync(): void {
  known = null;
  clearInboxKeyCache();
  resetCopyState();
}
