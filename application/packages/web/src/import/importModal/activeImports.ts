import { useEffect } from 'react';

/**
 * Count of Import windows past their picker (Settings pane and standalone
 * window); a Credential Exchange import waits while one runs. Its own module,
 * importing only React, so the notes view can watch it off the boot path.
 */
let activeImports = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** Counts one running import until the returned release is called (once). */
export function holdActiveImport(): () => void {
  activeImports += 1;
  notify();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    activeImports -= 1;
    notify();
  };
}

/** For `useSyncExternalStore`: how many imports run, and its subscription. */
export function activeImportCount(): number {
  return activeImports;
}
export function subscribeActiveImports(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Holds an active import while `busy` (the window's phase is not the picker). */
export function useHoldActiveImport(busy: boolean): void {
  useEffect(() => (busy ? holdActiveImport() : undefined), [busy]);
}
