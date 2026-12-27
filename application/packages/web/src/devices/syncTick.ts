import { accountAuthorization } from '../sessionAccount';
import { diagnosticWriter } from '../syncDiagnostics';
import type { SupabaseClient } from '@notes/shared';
import { isDemoMode } from '../demo';
import { isRecord } from '../isRecord';
import { signInStamp, signedOutSince } from '../liveSignIn';
import { onLocalDataKeyCleared, onLocalDataKeyReplaced } from '../localKey';
import { isMfaRefusal } from '../mfaStep';
import { reportPhraseReplaced } from '../phraseReplaced';
import { isSessionUnboundRefusal } from '../sessionUnbound';
import { recordSyncFault } from '../syncFaults';
import { VERSION } from '../version';
import { isTransportError } from './edgeTransport';
import type { QuotaUsage } from './quota';

/**
 * Heartbeat the current device. Returns true if the device is still
 * registered, false if it was revoked elsewhere (→ caller should
 * local-sign-out + wipe). Any RPC error is treated as true (network
 * flakiness shouldn't kick the user off); revocation is a deliberate
 * server-side "row missing" signal.
 *
 * `'phrase_replaced'`: the device is registered, but the account changed
 * its recovery phrase and this session did not prove the new one (migration
 * 0121). It is reported here, the one place that reads the answer, so both
 * callers detect it: auth.tsx stops sync and asks for the new phrase. It is
 * never a removal, and a caller that tests only for `false` reads it as
 * "registered", as every client before it does.
 *
 * `'mfa_required'`: the 2FA gate refused the session, which still fails
 * open. A phrase change deletes every session of the account, and the gate
 * of a managed account refuses a deleted one before the function reaches
 * its key-epoch check. A quiet tab's pull touches no row and is never
 * refused, so this is the request that meets the change: the caller asks
 * whether the account replaced its phrase.
 *
 * `'session_unbound'`: the gate refused a session with no device binding
 * past its grace (migration 0205). Never a removal: the caller registers the
 * device again (sessionUnbound.ts).
 *
 * Throttled to once per 60 seconds. The UPDATE hits a single row by
 * (pubkey, device_id) - trivial even at scale. Keeping this short
 * ensures revoked devices are detected within ~1 minute of the next
 * user interaction (the old 5-minute throttle meant revocations went
 * unnoticed for too long).
 */
const HEARTBEAT_INTERVAL_MS = 60 * 1000;
let lastHeartbeatAt = 0;

export async function heartbeat(
  supabase: SupabaseClient,
  deviceId: string,
  /** Bypass the throttle and hit the server immediately. Use on
   *  visibilitychange so revoked devices discover revocation the
   *  instant the user switches to the tab. */
  force = false,
  account?: string,
): Promise<boolean | 'phrase_replaced' | 'mfa_required' | 'session_unbound'> {
  const reportFault = diagnosticWriter(recordSyncFault);
  // Demo mode has no server-side device row - never call the server,
  // and report "still registered" so nothing triggers a sign-out.
  if (isDemoMode()) return true;
  const now = Date.now();
  if (!force && now - lastHeartbeatAt < HEARTBEAT_INTERVAL_MS) {
    return true; // skip - too soon since last heartbeat
  }
  const signedInAt = signInStamp();
  const authorization = account === undefined ? null : await accountAuthorization(supabase, account).catch(() => null);
  if (account !== undefined && (!authorization || signedOutSince(signedInAt))) return true;
  lastHeartbeatAt = now;
  const request = supabase.rpc('device_heartbeat', {
    p_device_id: deviceId,
    p_app_version: VERSION,
  });
  const { data, error, status } = await (authorization ? request.setHeader('Authorization', authorization) : request);
  if (error) {
    reportFault({ step: 'device', status, code: error.code || undefined });
    // Fail open. This covers network blips AND the "pubkey not linked"
    // RAISE (migration 0064): a caller that cannot prove who it is has
    // learned nothing about whether its device was revoked, and a
    // forced sign-out on no evidence costs the user their session for
    // what is usually a transient link problem the next boot repairs.
    console.error('[devices] heartbeat RPC failed', error);
    if (isSessionUnboundRefusal(error)) return 'session_unbound';
    return isMfaRefusal(error) ? 'mfa_required' : true;
  }
  // Only an explicit `false` from a caller the server could identify is
  // a revocation verdict: banned pubkey, or no live device row. Written
  // as `!== false` on purpose: `data === true` also read null/undefined
  // (a 2xx whose body postgrest-js could not parse into a boolean) as
  // revocation, and the consequence of a false revocation verdict is
  // forceSignOut wiping the phrase, wrapped blobs and local DB. Fail
  // open on anything that is not the server's explicit no, matching the
  // error branch above and migration 0064's contract. Session audit
  // 2026-08-25.
  if (data === 'phrase_replaced') {
    if (!signedOutSince(signedInAt)) reportPhraseReplaced('heartbeat');
    return 'phrase_replaced';
  }
  if (data === false && account !== undefined) {
    const current = await accountAuthorization(supabase, account).catch(() => null);
    if (!current || signedOutSince(signedInAt)) return true;
  }
  return data !== false;
}

// ------------------------------------------------------------------
// Unified sync_tick RPC (migration 0192)
// ------------------------------------------------------------------

type SyncTickQuota = {
  max_notes: number;
  max_total_bytes: number;
  max_image_bytes: number;
  note_count: number;
  total_bytes: number;
  image_bytes: number;
  quota_exceeded_since: string | null;
};

type SyncTickData = {
  status: 'ok';
  notes_changed: boolean;
  settings_nonce: string | null;
  settings_key_epoch: number | null;
  own_storage_nonce?: string | null;
  inbox_count: number;
  inbox_max_at: string | null;
  ext_key_tag: string | null;
  ext_sig: string;
  ext_copy_count: number;
  ext_copy_max_at: string | null;
  is_pro: boolean;
  pro_amount_cents: number | null;
  pro_early?: boolean;
  storage_past_due: boolean;
  quota: SyncTickQuota;
  custodial_release_id: string | null;
  custodial_release_wait_until: string | null;
};

export type SyncTickOutcome =
  | { kind: 'ok'; data: SyncTickData; wantCustodial: boolean }
  | { kind: 'revoked' }
  | { kind: 'phrase_replaced' }
  | { kind: 'mfa_required' }
  | { kind: 'session_unbound' }
  | { kind: 'session_expired' }
  | { kind: 'fallback' };

const SYNC_TICK_COOLDOWN_MS = 15 * 60_000;
let syncTickCooldownUntil = 0;
let tickConsecutiveFailures = 0;
let lastSyncTickRecord: { pubkey: string; data: SyncTickData; wantCustodial: boolean } | null = null;
let lastSyncTickStamp: { pubkey: string; at: number } | null = null;
let lastCustodialTickStamp: { pubkey: string; at: number } | null = null;

type ProTickEvent = { pubkey: string; isPro: boolean; early?: boolean };
type CustodialTickEvent = { pubkey: string; id: string | null; until: string | null };
type QuotaTickEvent = { pubkey: string; quota: QuotaUsage; at: number };

const proTickListeners = new Set<(ev: ProTickEvent) => void>();
const custodialTickListeners = new Set<(ev: CustodialTickEvent) => void>();
const quotaTickListeners = new Set<(ev: QuotaTickEvent) => void>();

export function onProTick(fn: (ev: ProTickEvent) => void): () => void {
  proTickListeners.add(fn);
  return () => { proTickListeners.delete(fn); };
}

export function emitProTick(ev: ProTickEvent): void {
  for (const fn of proTickListeners) fn(ev);
}

export function onCustodialTick(fn: (ev: CustodialTickEvent) => void): () => void {
  custodialTickListeners.add(fn);
  return () => { custodialTickListeners.delete(fn); };
}

export function emitCustodialTick(ev: CustodialTickEvent): void {
  for (const fn of custodialTickListeners) fn(ev);
}

export function onQuotaTick(fn: (ev: QuotaTickEvent) => void): () => void {
  quotaTickListeners.add(fn);
  return () => { quotaTickListeners.delete(fn); };
}

export function emitQuotaTick(ev: QuotaTickEvent): void {
  for (const fn of quotaTickListeners) fn(ev);
}

/** True when sync_tick is outside its 15-minute fallback cooldown. */
export function isSyncTickAvailable(): boolean {
  return Date.now() >= syncTickCooldownUntil;
}

/** Timestamp (ms) of the last validated sync_tick for `pubkey`, or 0. */
export function lastSyncTickAt(pubkey: string): number {
  return lastSyncTickStamp?.pubkey === pubkey ? lastSyncTickStamp.at : 0;
}

/** Timestamp (ms) of the last validated custodial sync_tick for `pubkey`, or 0. */
export function lastCustodialTickAt(pubkey: string): number {
  return lastCustodialTickStamp?.pubkey === pubkey ? lastCustodialTickStamp.at : 0;
}

/** Consume the latest validated sync_tick payload stored by syncInner for `pubkey`. */
export function consumeLastSyncTick(pubkey: string): { data: SyncTickData; wantCustodial: boolean } | null {
  const rec = lastSyncTickRecord;
  lastSyncTickRecord = null;
  if (!rec || rec.pubkey !== pubkey) return null;
  return { data: rec.data, wantCustodial: rec.wantCustodial };
}

/** Clear all module-memory sync_tick and heartbeat state on sign-out or account switch. */
function resetSyncTickState(): void {
  lastHeartbeatAt = 0;
  syncTickCooldownUntil = 0;
  tickConsecutiveFailures = 0;
  lastSyncTickRecord = null;
  lastSyncTickStamp = null;
  lastCustodialTickStamp = null;
}
onLocalDataKeyCleared(resetSyncTickState);
onLocalDataKeyReplaced(resetSyncTickState);

function isTickAuthError(err: { code?: string; message?: string } | null, status?: number): boolean {
  if (status === 401) return true;
  if (!err) return false;
  const msg = (err.message ?? '').toLowerCase();
  const code = err.code ?? '';
  return (
    code === '401' ||
    code === 'PGRST301' ||
    msg.includes('jwt expired') ||
    msg.includes('invalid jwt') ||
    msg.includes('jwt claim') ||
    msg.includes('token is expired') ||
    msg.includes('not authorized') ||
    msg.includes('invalid claim')
  );
}

function parseSyncTickOk(raw: unknown): SyncTickData | null {
  if (!isRecord(raw) || raw.status !== 'ok') return null;
  if (typeof raw.notes_changed !== 'boolean') return null;
  if (raw.settings_nonce !== null && typeof raw.settings_nonce !== 'string') return null;
  if (raw.settings_key_epoch !== null && typeof raw.settings_key_epoch !== 'number') return null;
  if ('own_storage_nonce' in raw && raw.own_storage_nonce !== null && typeof raw.own_storage_nonce !== 'string') {
    return null;
  }
  if (typeof raw.inbox_count !== 'number' || !Number.isFinite(raw.inbox_count)) return null;
  if (raw.inbox_max_at !== null && typeof raw.inbox_max_at !== 'string') return null;
  if (raw.ext_key_tag !== null && typeof raw.ext_key_tag !== 'string') return null;
  if (typeof raw.ext_sig !== 'string') return null;
  if (typeof raw.ext_copy_count !== 'number' || !Number.isFinite(raw.ext_copy_count)) return null;
  if (raw.ext_copy_max_at !== null && typeof raw.ext_copy_max_at !== 'string') return null;
  if (typeof raw.is_pro !== 'boolean') return null;
  if (raw.pro_amount_cents !== null && typeof raw.pro_amount_cents !== 'number') return null;
  if (typeof raw.storage_past_due !== 'boolean') return null;
  if (!isRecord(raw.quota)) return null;
  const q = raw.quota;
  if (
    typeof q.max_notes !== 'number' ||
    typeof q.max_total_bytes !== 'number' ||
    typeof q.max_image_bytes !== 'number' ||
    typeof q.note_count !== 'number' ||
    typeof q.total_bytes !== 'number' ||
    typeof q.image_bytes !== 'number' ||
    (q.quota_exceeded_since !== null && typeof q.quota_exceeded_since !== 'string')
  ) {
    return null;
  }
  if (raw.custodial_release_id !== null && typeof raw.custodial_release_id !== 'string') return null;
  if (raw.custodial_release_wait_until !== null && typeof raw.custodial_release_wait_until !== 'string') return null;
  return {
    status: 'ok',
    notes_changed: raw.notes_changed,
    settings_nonce: raw.settings_nonce,
    settings_key_epoch: raw.settings_key_epoch,
    ...('own_storage_nonce' in raw ? { own_storage_nonce: raw.own_storage_nonce as string | null } : {}),
    inbox_count: raw.inbox_count,
    inbox_max_at: raw.inbox_max_at,
    ext_key_tag: raw.ext_key_tag,
    ext_sig: raw.ext_sig,
    ext_copy_count: raw.ext_copy_count,
    ext_copy_max_at: raw.ext_copy_max_at,
    is_pro: raw.is_pro,
    pro_amount_cents: raw.pro_amount_cents,
    ...(typeof raw.pro_early === 'boolean' ? { pro_early: raw.pro_early } : {}),
    storage_past_due: raw.storage_past_due,
    quota: {
      max_notes: q.max_notes,
      max_total_bytes: q.max_total_bytes,
      max_image_bytes: q.max_image_bytes,
      note_count: q.note_count,
      total_bytes: q.total_bytes,
      image_bytes: q.image_bytes,
      quota_exceeded_since: q.quota_exceeded_since,
    },
    custodial_release_id: raw.custodial_release_id,
    custodial_release_wait_until: raw.custodial_release_wait_until,
  };
}

function recordAnsweredTickFailure(): void {
  tickConsecutiveFailures += 1;
  if (tickConsecutiveFailures >= 3) {
    syncTickCooldownUntil = Date.now() + SYNC_TICK_COOLDOWN_MS;
    tickConsecutiveFailures = 0;
  }
}

/**
 * Call the unified `sync_tick` RPC (migration 0192). Fails open to the legacy
 * heartbeat + full pull path on any unexpected error or malformed response,
 * entering a 15-minute cooldown on missing RPC (PGRST202 / 42883) or 3
 * consecutive answered server errors. Transport/offline failures never trip
 * the cooldown. Only a literal `status === 'revoked'` returns `{ kind: 'revoked' }`.
 */
export async function callSyncTick(
  supabase: SupabaseClient,
  pubkey: string,
  deviceId: string,
  opts: { notesAt: string | null; notesId: string | null; wantCustodial: boolean },
): Promise<SyncTickOutcome> {
  const reportFault = diagnosticWriter(recordSyncFault, pubkey);
  lastSyncTickRecord = null;
  if (isDemoMode()) return { kind: 'fallback' };
  const signedInAt = signInStamp();
  const authorization = await accountAuthorization(supabase, pubkey).catch(() => null);
  if (!authorization || signedOutSince(signedInAt)) return { kind: 'fallback' };
  const { data, error, status } = await supabase.rpc('sync_tick', {
    p_device_id: deviceId,
    p_notes_at: opts.notesAt,
    p_notes_id: opts.notesId,
    p_app_version: VERSION,
    p_want_custodial: opts.wantCustodial,
  }).setHeader('Authorization', authorization);
  if (error) {
    reportFault({ step: 'device', status, code: error.code || undefined });
    if (isSessionUnboundRefusal(error)) return { kind: 'session_unbound' };
    if (isMfaRefusal(error)) return { kind: 'mfa_required' };
    if (isTickAuthError(error, status)) return { kind: 'session_expired' };
    if (error.code === 'PGRST202' || error.code === '42883') {
      syncTickCooldownUntil = Date.now() + SYNC_TICK_COOLDOWN_MS;
      tickConsecutiveFailures = 0;
      return { kind: 'fallback' };
    }
    const transport =
      isTransportError(error) ||
      status === 0 ||
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      /timeout|aborted/i.test(error.message ?? '');
    if (!transport) recordAnsweredTickFailure();
    console.warn('[devices] sync_tick RPC failed, falling back:', error);
    return { kind: 'fallback' };
  }
  if (isRecord(data)) {
    if (data.status === 'revoked') {
      const current = await accountAuthorization(supabase, pubkey).catch(() => null);
      return current && !signedOutSince(signedInAt) ? { kind: 'revoked' } : { kind: 'fallback' };
    }
    if (data.status === 'phrase_replaced') return { kind: 'phrase_replaced' };
  }
  const parsed = parseSyncTickOk(data);
  if (!parsed) {
    recordAnsweredTickFailure();
    console.warn('[devices] sync_tick returned unexpected payload, falling back');
    return { kind: 'fallback' };
  }
  tickConsecutiveFailures = 0;
  const now = Date.now();
  lastHeartbeatAt = now;
  lastSyncTickStamp = { pubkey, at: now };
  if (opts.wantCustodial) lastCustodialTickStamp = { pubkey, at: now };
  lastSyncTickRecord = { pubkey, data: parsed, wantCustodial: opts.wantCustodial };
  return { kind: 'ok', data: parsed, wantCustodial: opts.wantCustodial };
}

/** Convert a validated sync_tick quota payload to QuotaUsage. */
export function quotaFromSyncTick(q: SyncTickQuota): QuotaUsage {
  return {
    noteCount: q.note_count,
    totalBytes: q.total_bytes,
    imageBytes: q.image_bytes,
    maxNotes: q.max_notes,
    maxTotalBytes: q.max_total_bytes,
    maxImageBytes: q.max_image_bytes,
    quotaExceededSince: q.quota_exceeded_since,
  };
}
