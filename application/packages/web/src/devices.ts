/**
 * Client-side device lifecycle: the per-install `deviceSecret` in localStorage,
 * `register-device` on sign-in (a limit hit returns the device list),
 * `revoke-device`, and a heartbeat on every sync (false means revoked elsewhere,
 * so the caller signs out). The token is passed explicitly to avoid an auth race.
 */

import { accountAuthorization } from './sessionAccount';
import { diagnosticWriter } from './syncDiagnostics';
import {
  bytesToHex,
  deriveDeviceId,
  generateDeviceSecret,
  signDeviceRegisterChallenge,
  type SupabaseClient,
} from '@notes/shared';
import { collectFingerprint, hashFingerprint } from './deviceFingerprint';
import { isDemoMode } from './demo';
import { recordSyncFault } from './syncFaults';
import { VERSION } from './version';
import { androidDistribution, buildDeviceName, detectPlatform } from './devices/platform';
import { fetchChallengeStamp, invokeFnWithRetry, readFnErrorBody, readWithRetry, type FnError } from './devices/edgeTransport';

export {
  androidDistribution,
  buildDeviceName,
  detectPlatform,
  isLinuxNative,
  isMac,
  isNativeStoreBuild,
  isOpenLinkModifier,
} from './devices/platform';
export type { Platform } from './devices/platform';
export {
  fetchChallengeStamp,
  invokeFnWithRetry,
  isAuthRateLimitedLinkError,
  isAuthUnreachableLinkError,
  isMissingBearerLinkError,
  isStaleTokenLinkError,
  readFnErrorBody,
  warmAuthEdgeFunctions,
} from './devices/edgeTransport';
export type { FnError } from './devices/edgeTransport';
export {
  adoptCustodyServer,
  deleteAccountServer,
  fetchMyStorageSubs,
  isStorageQuoteRefusal,
  manageStorageSub,
  previewStorageUpgrade,
  releaseCustodyServer,
  revokeDevice,
} from './devices/accountActions';
export type {
  StorageSubRow,
  StorageUpgradeQuote,
} from './devices/accountActions';
export {
  callSyncTick,
  consumeLastSyncTick,
  emitCustodialTick,
  emitProTick,
  emitQuotaTick,
  heartbeat,
  isSyncTickAvailable,
  lastCustodialTickAt,
  lastSyncTickAt,
  onCustodialTick,
  onProTick,
  onQuotaTick,
  quotaFromSyncTick,
} from './devices/syncTick';
export type { SyncTickOutcome } from './devices/syncTick';
export { fetchQuotaUsage, QuotaUnavailableError, recalculateQuota } from './devices/quota';
export type { QuotaUsage } from './devices/quota';

const DEVICE_SECRET_KEY = 'privacynotes.deviceSecret';

export type DeviceRow = {
  device_id: string;
  device_name: string;
  platform: string;
  created_at: string;
  last_seen_at: string;
  /** Non-null when the device was soft-deleted. Row is retained for 72h as a "recently removed" audit entry; it does not occupy a slot. */
  revoked_at: string | null;
  /** Groups browser installs on the same physical device. NULL for legacy rows. */
  device_group: string | null;
  /** App version the device last reported. NULL for builds that send none. */
  app_version?: string | null;
  /** Which Android build it is (migration 0184): `direct` or `play`; NULL for
   *  other platforms and apps that send none. Read by the own storage setup (O9). */
  distribution?: 'direct' | 'play' | null;
};

export type RegisterResult =
  | { status: 'ok'; isPro: boolean }
  | { status: 'limit_reached'; limit: number; devices: DeviceRow[] }
  // The owner removed this device and this was no sign-in made on it by
  // hand: the caller signs out and wipes, as for a false heartbeat.
  | { status: 'revoked' };

// ------------------------------------------------------------------
// Local install identity
// ------------------------------------------------------------------

/** Get or create the 32-byte deviceSecret for this install. Hex-encoded in localStorage. */
function getOrCreateDeviceSecret(): Uint8Array {
  const stored = window.localStorage.getItem(DEVICE_SECRET_KEY);
  if (stored && /^[0-9a-f]{64}$/i.test(stored)) {
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      out[i] = parseInt(stored.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
  const fresh = generateDeviceSecret();
  window.localStorage.setItem(DEVICE_SECRET_KEY, bytesToHex(fresh));
  return fresh;
}

export function getDeviceId(pubkey: string): string {
  return deriveDeviceId(pubkey, getOrCreateDeviceSecret());
}

export type PrefetchedStamp = {
  token: string;
  promise: Promise<string | null | undefined>;
};

/**
 * Start the `register-device` challenge stamp request early so it can overlap
 * with MFA and key-epoch checks. Resolves to `undefined` on error so
 * `registerDevice` falls back to its own logged fetch.
 */
export function prefetchRegisterStamp(
  supabase: SupabaseClient,
  accessToken: string,
): PrefetchedStamp {
  const promise = fetchChallengeStamp(supabase, 'register-device', accessToken, true)
    .catch(() => undefined);
  return { token: accessToken, promise };
}

export type RegisterDeviceArgs = {
  supabase: SupabaseClient;
  accessToken: string;
  authUid: string;
  pubkey: string;
  signingPrivateKey: Uint8Array;
  /**
   * Per-user fingerprint pepper, derived from the BIP-39 seed: the device
   * fingerprint signals are hashed with it client-side before they reach the server.
   * Four separate hashes keep server-side fuzzy matching working.
   */
  fpPepper: Uint8Array;
  /**
   * True only for a sign-in made by hand on this device (phrase, provider sign-in,
   * the device list's re-register); false for every automatic one. A removed
   * device's row comes back only for true; for false the server answers `device_revoked`.
   */
  reactivate: boolean;
  /** Optional stamp prefetched against the same access token ahead of registration. */
  prefetchedStamp?: PrefetchedStamp | null;
};

// This (pubkey, device id) registered once. Unlike the 24 hour throttle marker
// it survives a failed handshake and is cleared only by the sign-out wipe. A
// device parked at the limit never registered, so an automatic start omits
// `reactivate` and the server shows the limit, not a removed-device sign-out.
const DEVICE_EVER_REGISTERED_KEY = 'privacynotes.deviceEverRegistered';

function everRegistered(pubkey: string, deviceId: string): boolean {
  try {
    if (window.localStorage.getItem(DEVICE_EVER_REGISTERED_KEY) === `${pubkey}:${deviceId}`) return true;
  } catch {
    return false;
  }
  // A build before this mark left the throttle marker of its last success
  // (DEVICE_REGISTERED_KEY in authStorage.ts, read by name to keep this module's
  // imports light); a failed handshake deletes it, so the cached account flags
  // (ACCOUNT_FLAGS_KEY) count too: written only after a registration. Either one
  // is carried into the mark, so a removed device never reads as never registered.
  const carried = readsAsRegistered('privacynotes.deviceRegisteredAt', (v) => v.pubkey === pubkey && v.deviceId === deviceId)
    || readsAsRegistered('privacynotes.accountFlags', (v) => v.pubkey === pubkey);
  if (carried) markEverRegistered(pubkey, deviceId);
  return carried;
}

function readsAsRegistered(key: string, matches: (value: { pubkey?: unknown; deviceId?: unknown }) => boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return !!parsed && typeof parsed === 'object' && matches(parsed as { pubkey?: unknown; deviceId?: unknown });
  } catch {
    return false;
  }
}

function markEverRegistered(pubkey: string, deviceId: string): void {
  try {
    window.localStorage.setItem(DEVICE_EVER_REGISTERED_KEY, `${pubkey}:${deviceId}`);
  } catch {
    /* without storage the next automatic start omits the field: the old answer */
  }
}

/** The sign-out wipe: a later sign-in on this install starts as a new device. */
export function clearEverRegistered(): void {
  try {
    window.localStorage.removeItem(DEVICE_EVER_REGISTERED_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Register this install with the server. Idempotent for re-registrations of the
 * same (pubkey, device_id): the server bumps last_seen_at. A hit free-tier limit
 * returns { status: 'limit_reached' } with the device list; a removed device
 * that asked without `reactivate` gets { status: 'revoked' }.
 */
export async function registerDevice(args: RegisterDeviceArgs): Promise<RegisterResult> {
  const reportFault = diagnosticWriter(recordSyncFault, args.pubkey);
  const { supabase, accessToken, authUid, pubkey, signingPrivateKey, fpPepper, reactivate } = args;
  const deviceId = getDeviceId(pubkey);
  // Left out for an automatic start of a device that never registered. The
  // signature covers what is sent.
  const sentReactivate = reactivate || everRegistered(pubkey, deviceId) ? reactivate : null;

  const fingerprintHashes = hashFingerprint(collectFingerprint(), fpPepper);

  let usedPrefetch = false;
  const send = async () => {
    let stamp: string | null;
    const prefetched = !usedPrefetch && args.prefetchedStamp?.token === accessToken
      ? await args.prefetchedStamp.promise
      : undefined;
    usedPrefetch = true;
    if (prefetched !== undefined) {
      stamp = prefetched;
    } else {
      try {
        stamp = await fetchChallengeStamp(supabase, 'register-device', accessToken, true);
      } catch (err) {
        const { status, code } = err as { status?: number; code?: string };
        reportFault({ step: 'device', status, code: code ?? 'stamp' });
        throw err;
      }
    }
    // No stamp: a function before it, which takes the old text.
    const signature = await signDeviceRegisterChallenge(signingPrivateKey, authUid, deviceId, stamp === null ? undefined : { stamp, reactivate: sentReactivate });
    return invokeFnWithRetry(supabase, 'register-device', {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: {
        device_id: deviceId,
        device_name: buildDeviceName(),
        platform: detectPlatform(),
        app_version: VERSION,
        // Which Android build this is, so the own storage setup can name a Play
        // install that cannot reach the person's storage yet (migration 0184).
        ...androidDistribution(),
        signature: bytesToHex(signature),
        ...(stamp === null ? {} : { stamp }),
        fingerprint_hashes: fingerprintHashes,
        ...(sentReactivate === null ? {} : { reactivate: sentReactivate }),
      },
    });
  };
  // A stamp that aged past its two minutes on a slow link: nothing was
  // written, so one more try with a new stamp is safe.
  let { data, error } = await send();
  let refusal = error ? await readFnErrorBody(error as FnError) : null;
  if (error && (refusal as { error?: unknown } | null)?.error === 'stamp_invalid') {
    ({ data, error } = await send());
    refusal = error ? await readFnErrorBody(error as FnError) : null;
  }

  if (error) {
    const body = refusal as
      | { error?: string; limit?: number; devices?: DeviceRow[] }
      | null;
    if (body?.error === 'device_limit_reached') {
      return {
        status: 'limit_reached',
        limit: body.limit ?? 2,
        devices: body.devices ?? [],
      };
    }
    if (body?.error === 'device_revoked') return { status: 'revoked' };
    reportFault({ step: 'device', status: (error as FnError).context?.status, code: body?.error ?? error.name });
    throw new Error(
      `register-device failed: ${body?.error ?? (error as Error).message}`,
    );
  }

  markEverRegistered(pubkey, deviceId);
  const isPro = !!(data as { is_pro?: boolean } | null)?.is_pro;
  return { status: 'ok', isPro };
}

// ------------------------------------------------------------------
// Direct DB helpers
// ------------------------------------------------------------------

const DEVICE_COLUMNS = 'device_id, device_name, platform, created_at, last_seen_at, revoked_at, device_group, app_version';

/** The account's device rows with `columns`, newest first: the one read of the table. */
function readDevices(supabase: SupabaseClient, pubkey: string, columns: string) {
  // RLS already scopes the read to the caller; the explicit owner gives the
  // planner an index condition on `devices(pubkey)` instead of a table scan.
  return readWithRetry(() => supabase
    .from('devices')
    .select(columns)
    .eq('pubkey', pubkey)
    .order('last_seen_at', { ascending: false }));
}

export async function listDevices(supabase: SupabaseClient, pubkey: string): Promise<DeviceRow[]> {
  // Demo mode has no server-side device rows - never query for them.
  if (isDemoMode()) return [];
  const { data, error } = await readDevices(supabase, pubkey, DEVICE_COLUMNS);
  if (error) {
    console.error('[devices] list failed', error);
    return [];
  }
  return (data as unknown as DeviceRow[]) ?? [];
}

/**
 * listDevices with the Android distribution (migration 0184), for the own
 * storage setup alone. The list every screen
 * reads leaves the column out so it never needs that migration; until applied,
 * this answers the same list without it.
 */
export async function listDevicesWithDistribution(supabase: SupabaseClient, pubkey: string): Promise<DeviceRow[]> {
  if (isDemoMode()) return [];
  const { data, error } = await readDevices(supabase, pubkey, `${DEVICE_COLUMNS}, distribution`);
  if (error) return listDevices(supabase, pubkey);
  return (data as unknown as DeviceRow[]) ?? [];
}

/**
 * Whether the owner still keeps this device, read without visiting it (the heartbeat
 * would move `last_seen_at`, which the dead man's switch counts; lockRemovalCheck.ts).
 * Only an explicit `false` is a removal; an error reads as registered.
 */
export async function deviceRegistered(
  supabase: SupabaseClient, deviceId: string, account?: string, report?: { error?: unknown },
): Promise<boolean> {
  if (isDemoMode()) return true;
  const authorization = account === undefined ? null : await accountAuthorization(supabase, account).catch(() => null);
  if (account !== undefined && !authorization) return true;
  const request = supabase.rpc('device_registered', { p_device_id: deviceId });
  const { data, error } = await (authorization ? request.setHeader('Authorization', authorization) : request);
  // The sync timer can skip a repeated status read only on a fresh factor
  // refusal. An inconclusive result still needs that read (scenarios-mfa.test.ts).
  if (report) report.error = error;
  if (error) return true;
  if (data === false && account !== undefined && !(await accountAuthorization(supabase, account).catch(() => null))) return true;
  return data !== false;
}
