import { useSyncExternalStore } from 'react';

/**
 * "A newer build exists" as app-wide state: the rail's Downloads dot reads it.
 * Set BEFORE the snooze check (DesktopUpdater, AndroidUpdateToast) or a dismissed
 * toast takes the dot with it. Not set on web: the remedy there is a refresh.
 */

let available: string | null = null;
const listeners = new Set<() => void>();

/** Record the newer version (or null to clear). Idempotent. */
export function setUpdateAvailable(version: string | null): void {
  if (available === version) return;
  available = version;
  for (const listener of listeners) listener();
}

/** The outstanding newer version, or null. */
export function useUpdateAvailable(): string | null {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    () => available,
    () => null,
  );
}
