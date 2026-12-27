/**
 * Web-side IPC wrapper for the desktop local bridge commands (`bridge.rs`).
 * Needs no `NotesView`: `stopBridge()` can be called from sign-out, lock,
 * device wipe, and duress wipe paths directly.
 */
import { isDemoMode } from '../demo';
import { DESKTOP_APP } from '../shortcutMatch';

export interface BridgePendingRequest {
  id: string;
  method: string;
  params: Record<string, unknown>;
  client: 'cli' | 'mcp' | null;
  deadlineMs: number;
}

type TauriInvoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
type TauriUnlisten = () => void;
type TauriListen = (event: string, cb: (generation?: number) => void) => Promise<TauriUnlisten>;

async function loadInvoke(): Promise<TauriInvoke | null> {
  if (!DESKTOP_APP || isDemoMode()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

async function loadListen(): Promise<TauriListen | null> {
  if (!DESKTOP_APP || isDemoMode()) return null;
  const { listen } = await import('@tauri-apps/api/event');
  return (event, cb) => listen<number | null>(event, ({ payload }) => cb(payload ?? undefined));
}

/** Listeners notified whenever `stopBridge()` is called so any mounted host
 *  immediately marks itself `closed` (5.2). */
type StopHook = (ownRefresh: boolean) => void;
const stopHooks = new Set<StopHook>();

export function onBridgeStopping(cb: StopHook): () => void {
  stopHooks.add(cb);
  return () => stopHooks.delete(cb);
}

// Keep native transitions in invocation order across unmounts, even while
// an import or the previous listener's startup is pending.
let transition = Promise.resolve();
function ordered(run: () => Promise<void>) {
  const current = transition.then(run);
  transition = current.catch(() => {});
  return current;
}

/** Start the Rust bridge listener. Resolves to `{ ok: true }` or `{ ok: false, error }`. */
export async function startBridge(generation?: number): Promise<{ ok: true } | { ok: false; error: string }> {
  if (isDemoMode() || !DESKTOP_APP) return { ok: false, error: 'unavailable' };
  try {
    await ordered(async () => {
      const invoke = await loadInvoke();
      if (!invoke) throw new Error('unavailable');
      await invoke<void>('bridge_start', { generation });
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: typeof err === 'string' ? err : err instanceof Error ? err.message : 'failed' };
  }
}

/** Stop the Rust bridge listener and mark any live host closed. Never throws. */
export async function stopBridge(refreshing?: StopHook): Promise<void> {
  for (const cb of stopHooks) {
    try {
      cb(cb === refreshing);
    } catch {
      /* continue stopping */
    }
  }
  if (isDemoMode() || !DESKTOP_APP) return;
  try {
    await ordered(async () => {
      const invoke = await loadInvoke();
      if (invoke) await invoke<void>('bridge_stop');
    });
  } catch {
    /* best effort */
  }
}

/** Pull waiting requests from Rust. */
export async function takeBridgeRequests(): Promise<BridgePendingRequest[]> {
  const invoke = await loadInvoke();
  if (!invoke) return [];
  const raw = await invoke<BridgePendingRequest[]>('bridge_take');
  return Array.isArray(raw) ? raw : [];
}

/** Send one JSON reply string back to Rust for request `id`. */
export async function replyBridgeRequest(id: string, json: string): Promise<void> {
  const invoke = await loadInvoke();
  if (!invoke) return;
  await invoke<void>('bridge_reply', { id, json });
}

/** Subscribe to `pn-bridge-pending` (no payload) from Rust. */
export async function listenBridgePending(cb: () => void): Promise<TauriUnlisten> {
  const listen = await loadListen();
  if (!listen) return () => {};
  return listen('pn-bridge-pending', cb);
}

/** A legacy listener stops without a generation. */
export async function listenBridgeStopped(cb: (generation?: number) => void): Promise<TauriUnlisten> {
  const listen = await loadListen();
  if (!listen) return () => {};
  return listen('pn-bridge-stopped', cb);
}
