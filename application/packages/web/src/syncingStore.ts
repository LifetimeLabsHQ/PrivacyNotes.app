import { onDiagnosticsEnd } from './syncDiagnostics';
import { useSyncExternalStore } from 'react';

// Keeping sync progress in an external store lets status changes render
// only the subscribers instead of the entire notes view on every poll.
export type SyncProgress = {
  phase: 'push' | 'pull';
  done: number;
  total?: number;
};

let syncing = false;
let open = 0;
let progress: SyncProgress | null = null;
const listeners = new Set<() => void>();
const progressListeners = new Set<() => void>();

function notifyProgress(): void {
  for (const cb of progressListeners) cb();
}

function publish(): void {
  const next = open > 0;
  if (!next && progress !== null) {
    progress = null;
    notifyProgress();
  }
  if (next === syncing) return;
  syncing = next;
  for (const cb of listeners) cb();
}

/** Update live bulk-sync progress (only set when a pass moves >100 items). */
export function setSyncProgress(next: SyncProgress | null): void {
  if (next && !open) return;
  if (
    progress === next ||
    (progress && next && progress.phase === next.phase && progress.done === next.done && progress.total === next.total)
  ) {
    return;
  }
  progress = next;
  notifyProgress();
}

export function resetSyncProgress(): void {
  setSyncProgress(null);
}
onDiagnosticsEnd(resetSyncProgress);

/**
 * Mark a pass as running until the returned function is called. Counted,
 * not a boolean: a second call that the sync mutex skips ends at once,
 * and as a plain flag its end cleared "syncing" while the first pass was
 * still pulling, so a fresh device read "Synced" through its whole first
 * download. Only the orchestrator's sync pass should call this.
 */
export function beginSyncPass(): () => void {
  open++;
  publish();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    open--;
    publish();
  };
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function getSnapshot() {
  return syncing;
}

function subscribeProgress(cb: () => void) {
  progressListeners.add(cb);
  return () => progressListeners.delete(cb);
}

function getProgressSnapshot() {
  return progress;
}

/** The flag outside React. */
export const isSyncing = getSnapshot;

/** Reactive boolean - `true` while a sync pass is in flight. */
export function useSyncing(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot);
}

/** Reactive bulk-sync progress (non-null only while moving >100 items). */
export function useSyncProgress(): SyncProgress | null {
  return useSyncExternalStore(subscribeProgress, getProgressSnapshot);
}
