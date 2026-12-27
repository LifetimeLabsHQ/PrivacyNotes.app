import { useSyncExternalStore } from 'react';

/**
 * "A newer build exists" as app-wide state: the rail's Downloads dot reads it.
 * Set BEFORE the snooze check (DesktopUpdater, AndroidUpdateToast) or a dismissed
 * toast takes the dot with it. Not set on web: the remedy there is a refresh.
 */

type Channel = 'deb' | 'scoop' | null;
let available: { version: string; channel: Channel } | null = null;
const listeners = new Set<() => void>();

/** Record the newer version (or null to clear). Idempotent. */
export function setUpdateAvailable(version: string | null, channel: Channel = null): void {
  if (version === null ? !available : available?.version === version && available.channel === channel) return;
  available = version ? { version, channel } : null;
  for (const listener of listeners) listener();
}

/** The outstanding newer version, or null. */
export function useUpdateAvailable(): string | null {
  return useAvailableUpdate()?.version ?? null;
}

export function useAvailableUpdate() {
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
