import type { SupabaseClient } from '@notes/shared';
import { db } from '../db';
import { isDemoMode } from '../demo';
import { isUnsyncedLocalVault } from '../localOnly';
import { FREE_BASE_STORAGE_BYTES, FREE_MAX_NOTES, PRO_BASE_STORAGE_BYTES, PRO_MAX_NOTES } from '../pricing';
import { readWithRetry } from './edgeTransport';

/** Quota usage + dynamic limits for the current pubkey. */
export type QuotaUsage = {
  noteCount: number;
  totalBytes: number;
  imageBytes: number;
  /** Dynamic limits from the server (Pro + add-ons). */
  maxNotes: number;
  maxTotalBytes: number;
  maxImageBytes: number;
  /** Set when user exceeds their storage cap (e.g. after storage sub cancels).
   *  NULL/undefined = within quota. ISO timestamp string when over quota. */
  quotaExceededSince: string | null;
};

/**
 * The usage read did not answer. Distinct from an account that owns nothing,
 * which is a successful read of zero, and from a limits read that fell back
 * to the client-side ceiling, which still carries real usage numbers.
 */
export class QuotaUnavailableError extends Error {
  constructor(detail?: string) {
    super(detail ? `quota unavailable: ${detail}` : 'quota unavailable');
    this.name = 'QuotaUnavailableError';
  }
}

const FALLBACK_FREE = { maxNotes: FREE_MAX_NOTES, maxTotalBytes: FREE_BASE_STORAGE_BYTES, maxImageBytes: FREE_BASE_STORAGE_BYTES };
const FALLBACK_PRO = { maxNotes: PRO_MAX_NOTES, maxTotalBytes: PRO_BASE_STORAGE_BYTES, maxImageBytes: PRO_BASE_STORAGE_BYTES };

/**
 * Fetch quota usage + dynamic limits from the server.
 *
 * A row that does not exist yet reads as a real zero: a new account owns
 * nothing, and `maybeSingle` returns no row rather than an error. A read that
 * FAILED is a different thing and throws, because the consequences of the two
 * diverge badly. `reconcileOrphanBlobs` compares this count against the local
 * note count as its proof that the local mirror is complete, so a refused read
 * that answered `noteCount: 0` would match the zero of a device whose vault is
 * also empty and clear the pass to delete every aged blob in the account's
 * bucket. Callers that only paint a number keep their previous figure; the
 * one caller that deletes stops.
 *
 * `get_my_quota_status` is the current RPC. `get_my_quota_limits` is the
 * pre-migration one, and it is called ONLY when PostgREST says the modern
 * name does not exist (PGRST202). Every other error - an MFA refusal, an
 * unlinked pubkey, an outage - means the second call is refused for the same
 * reason as the first, and asking twice only doubles the refusals in the
 * server log without ever repairing the authorization state behind them.
 *
 * @param isPro - client-side Pro flag used as fallback when neither RPC exists.
 * @throws when the usage read fails. Never to report an empty account.
 */
export async function fetchQuotaUsage(
  supabase: SupabaseClient,
  isPro?: boolean,
): Promise<QuotaUsage> {
  // Demo mode and unsynced local vaults never query the server - return inert defaults.
  if (isDemoMode() || isUnsyncedLocalVault()) {
    return {
      noteCount: 0,
      totalBytes: 0,
      imageBytes: 0,
      ...(isPro ? FALLBACK_PRO : FALLBACK_FREE),
      quotaExceededSince: null,
    };
  }
  // Migration 0192 returns both usage counters and dynamic limits from
  // get_my_quota_status in a single RPC. A refusal is not a missing function,
  // so only PGRST202 / 42883 opens the legacy get_my_quota_limits path; a
  // pre-0192 server returning 4 columns falls back to pubkey_quotas for usage.
  const statusRes = await readWithRetry(() => supabase.rpc('get_my_quota_status'));
  const statusMissing = statusRes.error?.code === 'PGRST202' || statusRes.error?.code === '42883';
  if (statusRes.error && !statusMissing) {
    console.warn('[devices] get_my_quota_status refused', statusRes.error.message);
    throw new QuotaUnavailableError(statusRes.error.message);
  }

  if (!statusMissing) {
    if (!statusRes.data) {
      throw new QuotaUnavailableError('empty status response');
    }
    const row = Array.isArray(statusRes.data) ? statusRes.data[0] : statusRes.data;
    const r = row as Record<string, unknown> | null | undefined;
    if (!r || typeof r !== 'object') {
      throw new QuotaUnavailableError('malformed status response');
    }
    const limits = {
      maxNotes: (r.max_notes as number) ?? (isPro ? FALLBACK_PRO : FALLBACK_FREE).maxNotes,
      maxTotalBytes: (r.max_total_bytes as number) ?? (isPro ? FALLBACK_PRO : FALLBACK_FREE).maxTotalBytes,
      maxImageBytes: (r.max_image_bytes as number) ?? (isPro ? FALLBACK_PRO : FALLBACK_FREE).maxImageBytes,
    };
    const quotaExceededSince = (r.quota_exceeded_since as string) ?? null;
    if (
      typeof r.note_count === 'number' &&
      typeof r.total_bytes === 'number' &&
      typeof r.image_bytes === 'number'
    ) {
      return {
        noteCount: r.note_count,
        totalBytes: r.total_bytes,
        imageBytes: r.image_bytes,
        ...limits,
        quotaExceededSince,
      };
    }
    const usageRes = await readWithRetry(() => supabase
      .from('pubkey_quotas')
      .select('note_count, total_bytes, image_bytes')
      .maybeSingle());
    if (usageRes.error) {
      console.error('[devices] quota fetch failed', usageRes.error);
      throw new QuotaUnavailableError(usageRes.error.message);
    }
    const usage = usageRes.data as Record<string, number> | null;
    return {
      noteCount: usage?.note_count ?? 0,
      totalBytes: usage?.total_bytes ?? 0,
      imageBytes: usage?.image_bytes ?? 0,
      ...limits,
      quotaExceededSince,
    };
  }

  // Legacy server without get_my_quota_status: fetch pubkey_quotas + old RPC.
  const [usageRes, fallbackRes] = await Promise.all([
    readWithRetry(() => supabase
      .from('pubkey_quotas')
      .select('note_count, total_bytes, image_bytes')
      .maybeSingle()),
    supabase.rpc('get_my_quota_limits'),
  ]);
  if (usageRes.error) {
    console.error('[devices] quota fetch failed', usageRes.error);
    throw new QuotaUnavailableError(usageRes.error.message);
  }
  const usage = usageRes.data as Record<string, number> | null;
  let limits: { maxNotes: number; maxTotalBytes: number; maxImageBytes: number };
  if (fallbackRes.error || !fallbackRes.data) {
    limits = isPro ? FALLBACK_PRO : FALLBACK_FREE;
  } else {
    const row = Array.isArray(fallbackRes.data) ? fallbackRes.data[0] : fallbackRes.data;
    limits = {
      maxNotes: (row as Record<string, number>)?.max_notes ?? (isPro ? FALLBACK_PRO : FALLBACK_FREE).maxNotes,
      maxTotalBytes: (row as Record<string, number>)?.max_total_bytes ?? (isPro ? FALLBACK_PRO : FALLBACK_FREE).maxTotalBytes,
      maxImageBytes: (row as Record<string, number>)?.max_image_bytes ?? (isPro ? FALLBACK_PRO : FALLBACK_FREE).maxImageBytes,
    };
  }
  return {
    noteCount: usage?.note_count ?? 0,
    totalBytes: usage?.total_bytes ?? 0,
    imageBytes: usage?.image_bytes ?? 0,
    ...limits,
    quotaExceededSince: null,
  };
}

/** Ceiling on how many pending-GC uuids we hand the recalc RPC in one
 * request. The queue is drained by sweepBlobGC, so it only grows this far if
 * the sweep is failing; past the cap the excess blobs simply keep counting
 * until they are swept, which is the pre-0066 behaviour rather than a new
 * failure. */
const PENDING_GC_RPC_MAX = 5000;

/**
 * Recalculate quota counters from actual data on the server.
 *
 * Delta-based tracking in enforce_notes_quota can drift over time
 * (e.g. pre-0040 tombstones, silent image GC failures). This RPC
 * recomputes note_count and total_bytes from the notes table, and
 * image_bytes from Supabase Storage ground truth.
 *
 * Blobs sitting in the local deferred-GC queue are excluded from that
 * recompute (migration 0066). Their Storage objects are deliberately still
 * present during the 72h grace period, so a plain ground-truth recount would
 * re-add exactly the bytes deferDelete just subtracted and the storage bar
 * would never move on a delete. The queue is read here rather than at each
 * call site so no caller can forget it.
 *
 * Call after empty-trash or any bulk-delete sync completes.
 *
 * Returns whether the server actually recounted. A caller that paints a
 * number may ignore it; a caller that DELETES may not, because the recount is
 * half of its proof that the local reference set is complete. Demo mode
 * returns false: it makes no server call, so nothing was recounted.
 */
export async function recalculateQuota(supabase: SupabaseClient): Promise<boolean> {
  if (isDemoMode() || isUnsyncedLocalVault()) return false;
  const pending = (await db.blobGC.limit(PENDING_GC_RPC_MAX).toArray()).map((e) => e.uuid);
  const { error } = await readWithRetry(() => supabase.rpc('recalculate_my_quota', { p_pending_gc: pending }));
  if (error) {
    // Best-effort - the RPC may not be deployed yet. Log and move on.
    console.warn('[devices] recalculate_my_quota failed:', error.message);
    return false;
  }
  return true;
}
