/**
 * Release A server switch for Own Storage (`0197_own_storage_launch_switch.sql`).
 *
 * All native and web own-storage code ships in Release A so every platform can
 * take part in an account's own storage once enabled, while the way to start a
 * new setup stays hidden until `public.blob_rollout.own_storage_open` is flipped
 * to true on the server (no second App Store / Play review needed).
 *
 * - Developer builds (`import.meta.env.DEV`) start open so local dev works.
 * - Production builds start closed (`false`) and flip open reactively when
 *   `refreshOwnStorageOpen(supabase)` reads `true` from `rpc('own_storage_open')`.
 * - Demo mode and unsynced local vaults never call the server and keep their
 *   default value.
 * Spec: docs/contrib/own-storage.md (section 9, Release A server switch)
 */
import { useSyncExternalStore } from 'react';
import type { SupabaseClient } from '@notes/shared';
import { isDemoMode } from './demo';
import { isUnsyncedLocalVault } from './localOnly';

const defaultOpen = (): boolean => import.meta.env.DEV;
let openNow: boolean = defaultOpen();
const listeners = new Set<() => void>();

function setOpen(next: boolean): void {
  if (openNow === next) return;
  openNow = next;
  for (const listener of listeners) listener();
}

/** Whether starting a new own-storage setup is currently open on this client. */
export function ownStorageOpen(): boolean {
  return openNow;
}

/** Reactive subscription to `ownStorageOpen()` for settings tabs and onboarding. */
export function useOwnStorageOpen(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    ownStorageOpen,
    ownStorageOpen,
  );
}

/** Query the server switch (`0197`). Fails closed on error or missing RPC. */
export async function refreshOwnStorageOpen(supabase: SupabaseClient): Promise<boolean> {
  if (import.meta.env.DEV) {
    setOpen(true);
    return true;
  }
  if (isDemoMode() || isUnsyncedLocalVault()) return openNow;
  try {
    const { data, error } = await supabase.rpc('own_storage_open');
    if (!error && typeof data === 'boolean') setOpen(data);
  } catch {
    // Offline or migration not applied yet: keep current value (false in prod).
  }
  return openNow;
}

/** Reset the switch to its build default on sign-out or account change. */
export function resetOwnStorageOpen(): void {
  setOpen(defaultOpen());
}

/**
 * Whether the signed-in account has a record of its own storage, for the tab
 * of Settings > Storage (StoragePane.tsx): while `ownStorageOpen()` is false
 * (Release A before the server switch flips), the tab still shows for an
 * account that already has a record so this device can take part in it.
 */
let recordProbe: () => boolean = () => false;
export function setOwnRecordProbe(probe: () => boolean): void {
  recordProbe = probe;
}
export function ownRecordHere(): boolean {
  return recordProbe();
}
