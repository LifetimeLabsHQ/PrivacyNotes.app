/**
 * Web-side IPC wrapper for the desktop local bridge commands (`bridge.rs`).
 * Needs no `NotesView`: `stopBridge()` can be called from sign-out, lock,
 * device wipe, and duress wipe paths directly.
 *
 * Spec: docs/internal/specs/cli-local-access.md (sections 4.4 and 5.2)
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
type TauriListen = (event: string, cb: () => void) => Promise<TauriUnlisten>;

async function loadInvoke(): Promise<TauriInvoke | null> {
  if (!DESKTOP_APP || isDemoMode()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

async function loadListen(): Promise<TauriListen | null> {
  if (!DESKTOP_APP || isDemoMode()) return null;
  const { listen } = await import('@tauri-apps/api/event');
  return (event, cb) => listen(event, () => cb());
}

/** Listeners notified whenever `stopBridge()` is called so any mounted host
 *  immediately marks itself `closed` (5.2). */
const stopHooks = new Set<() => void>();

export function onBridgeStopping(cb: () => void): () => void {
  stopHooks.add(cb);
  return () => stopHooks.delete(cb);
}

/** Start the Rust bridge listener. Resolves to `{ ok: true }` or `{ ok: false, error }`. */
export async function startBridge(): Promise<{ ok: true } | { ok: false; error: string }> {
  if (isDemoMode() || !DESKTOP_APP) return { ok: false, error: 'unavailable' };
  const invoke = await loadInvoke();
  if (!invoke) return { ok: false, error: 'unavailable' };
  try {
    await invoke<void>('bridge_start');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: typeof err === 'string' ? err : err instanceof Error ? err.message : 'failed' };
  }
}

/** Stop the Rust bridge listener and mark any live host closed. Never throws. */
export async function stopBridge(): Promise<void> {
  for (const cb of stopHooks) {
    try {
      cb();
    } catch {
      /* continue stopping */
    }
  }
  if (isDemoMode() || !DESKTOP_APP) return;
  try {
    const invoke = await loadInvoke();
    if (invoke) await invoke<void>('bridge_stop');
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

/** Subscribe to `pn-bridge-stopped` (no payload, 3 consecutive timeouts) from Rust. */
export async function listenBridgeStopped(cb: () => void): Promise<TauriUnlisten> {
  const listen = await loadListen();
  if (!listen) return () => {};
  return listen('pn-bridge-stopped', cb);
}
