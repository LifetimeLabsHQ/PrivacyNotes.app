// Shared context, mutable pass state, and per-device lock-setting preservation
// for the settings sync pass. Part of settings/; userSettings.ts is the entry.
import type { SupabaseClient } from '@notes/shared';
import type { UserSettings } from '../userSettingsShape';
import type { LocalCache } from './cacheShape';
import { type MergedList, type NewerScalar, withDeviceSettings } from './hydrate';
import type { SplitPassCtx } from './splitSyncPass';

export type SyncPassCtx = {
  supabase: SupabaseClient;
  pubkey: string;
  passKey: Uint8Array;
  passEpoch: number;
  epochColumn: { key_epoch?: number };
  markClock: number;
  notesAt: SplitPassCtx['notesAt'];
  step3: SplitPassCtx['step3'];
  splitCtx: SplitPassCtx;
  report: { readServer: boolean } | undefined;
  adopting: (c: LocalCache) => boolean;
  asRead: (c: LocalCache) => LocalCache;
  commit: (cache: LocalCache) => void;
  advanceBase: (
    pushed: UserSettings,
    unheld: readonly NewerScalar[],
    unbased: readonly MergedList[],
    splitMeta?: { rowRev: number; objRev: number; objNonce: string },
  ) => void;
};

export type SyncPassState = {
  finalServerNonce: string | null;
  effective: LocalCache;
  decryptFailed: boolean;
  pushIsRepair: boolean;
};

export type SyncPassEarlyExit = {
  earlyReturn: UserSettings;
};

/**
 * Keep this device's own lock settings (DEVICE_SETTINGS) whenever it already
 * pulled or explicitly owns them. On a brand-new device's first pull, still
 * copy the server row's values, except never regress an already-armed local
 * `appLockEnabled: true` to `false`.
 */
export function keepDeviceSettings(
  local: LocalCache,
  candidate: UserSettings,
  source: UserSettings = local.settings,
): UserSettings {
  if (local.everPulled || local.deviceSettingsOwned) {
    return withDeviceSettings(candidate, source);
  }
  if (source.appLockEnabled && !candidate.appLockEnabled) {
    return { ...candidate, appLockEnabled: true };
  }
  return candidate;
}
