import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { SupabaseClient } from '@notes/shared';
import { emitQuotaTick, fetchQuotaUsage, quotaFromSyncTick, type QuotaUsage } from '../devices';
import { hasLiveSignIn, isLivePhrase, signedOutSince, type SignInStamp } from '../liveSignIn';
import type { SyncResult } from '../sync';
import { publishShareLimit } from '../useShareInbox';
import { FALLBACK_QUOTA_THROTTLE_MS, FALLBACK_SUB_THROTTLE_MS } from './cadence';
import type { Authed, SyncTickRecord } from './types';

export function refreshPostSyncAccountState({
  auth,
  supabase,
  syncResult,
  tick,
  refusedOnQuota,
  signedInAt,
  liveNow,
  quotaRef,
  quotaExceededRef,
  lastFallbackQuotaRef,
  storagePastDueRef,
  lastFallbackSubRef,
  setQuotaExceeded,
  setQuotaRefusedReason,
  setQuotaExceededSince,
  setStoragePastDue,
  setStoragePastDueDismissed,
}: {
  auth: Authed;
  supabase: SupabaseClient;
  syncResult: SyncResult;
  tick: SyncTickRecord | null;
  refusedOnQuota: boolean;
  signedInAt: SignInStamp;
  liveNow: () => boolean;
  quotaRef: MutableRefObject<{ usedBytes: number; maxBytes: number } | null>;
  quotaExceededRef: MutableRefObject<boolean>;
  lastFallbackQuotaRef: MutableRefObject<{ pubkey: string; at: number } | null>;
  storagePastDueRef: MutableRefObject<boolean>;
  lastFallbackSubRef: MutableRefObject<{ pubkey: string; at: number } | null>;
  setQuotaExceeded: Dispatch<SetStateAction<boolean>>;
  setQuotaRefusedReason: Dispatch<SetStateAction<'storage' | 'noteCount'>>;
  setQuotaExceededSince: Dispatch<SetStateAction<string | null>>;
  setStoragePastDue: Dispatch<SetStateAction<boolean>>;
  setStoragePastDueDismissed: Dispatch<SetStateAction<boolean>>;
}): void {
  // Refresh the quota snapshot so image pre-flight checks have up-to-date
  // numbers. Non-blocking. Gated on a pass that ran and pulled, like the blob
  // work above: otherwise a device whose claim gate is refused would re-ask on
  // every 30-second tick and be refused every time.
  if (syncResult.ran && syncResult.pullOk) {
    const now = Date.now();
    const applyQuota = (q: QuotaUsage) => {
      quotaRef.current = { usedBytes: q.totalBytes + q.imageBytes, maxBytes: q.maxTotalBytes };
      emitQuotaTick({ pubkey: auth.pubkey, quota: q, at: Date.now() });
      publishShareLimit(auth.isPro ?? false, q.maxTotalBytes);
      if (q.quotaExceededSince) {
        setQuotaExceeded(true);
        setQuotaRefusedReason('storage');
        setQuotaExceededSince(q.quotaExceededSince);
      } else if (!refusedOnQuota) {
        setQuotaExceeded(false);
        setQuotaRefusedReason('storage');
        setQuotaExceededSince(null);
      }
    };
    const lastQuotaAt = lastFallbackQuotaRef.current?.pubkey === auth.pubkey ? lastFallbackQuotaRef.current.at : 0;
    const fallbackQuotaDue =
      !tick &&
      (
        (syncResult.pushed ?? 0) > 0 ||
        (syncResult.pulled ?? 0) > 0 ||
        quotaExceededRef.current ||
        refusedOnQuota ||
        now - lastQuotaAt >= FALLBACK_QUOTA_THROTTLE_MS
      );
    if (tick && (syncResult.pushed ?? 0) === 0 && !refusedOnQuota) {
      if (liveNow()) applyQuota(quotaFromSyncTick(tick.data.quota));
    } else if ((tick && ((syncResult.pushed ?? 0) > 0 || refusedOnQuota)) || fallbackQuotaDue) {
      if (!tick) lastFallbackQuotaRef.current = { pubkey: auth.pubkey, at: now };
      fetchQuotaUsage(supabase, auth.isPro)
        .then((q) => {
          if (!hasLiveSignIn() || signedOutSince(signedInAt) || !isLivePhrase(auth.phrase)) return;
          quotaRef.current = { usedBytes: q.totalBytes + q.imageBytes, maxBytes: q.maxTotalBytes };
          emitQuotaTick({ pubkey: auth.pubkey, quota: q, at: Date.now() });
          publishShareLimit(auth.isPro ?? false, q.maxTotalBytes);
          if (q.quotaExceededSince) {
            setQuotaExceeded(true);
            setQuotaRefusedReason('storage');
            setQuotaExceededSince(q.quotaExceededSince);
          } else if (!refusedOnQuota) {
            // Storage back under quota - clear the banner. Not
            // after a pass the server refused a note on: that refusal is
            // newer news than an unset stamp.
            setQuotaExceeded(false);
            setQuotaRefusedReason('storage');
            setQuotaExceededSince(null);
          }
        })
        // A failed read leaves the banner as it stands: a refusal read as
        // zero usage and a null exceeded timestamp would look exactly like
        // an account that got back under its cap, and clear it.
        .catch(() => { /* unknown is not under quota */ });
    }
    // Check for past_due storage subs alongside quota.
    const lastSubAt = lastFallbackSubRef.current?.pubkey === auth.pubkey ? lastFallbackSubRef.current.at : 0;
    if (tick) {
      if (liveNow()) {
        if (tick.data.storage_past_due) {
          setStoragePastDue(true);
        } else {
          setStoragePastDue(false);
          setStoragePastDueDismissed(false);
        }
      }
    } else if (storagePastDueRef.current || now - lastSubAt >= FALLBACK_SUB_THROTTLE_MS) {
      lastFallbackSubRef.current = { pubkey: auth.pubkey, at: now };
      supabase.rpc('get_storage_sub_status')
        .then(({ data, error }) => {
          // A refused call carries an `error` and a null `data`; read
          // without the error, the null would fall through to the else below
          // and tell the user their payment problem is resolved.
          if (error) return;
          if (!hasLiveSignIn() || signedOutSince(signedInAt) || !isLivePhrase(auth.phrase)) return;
          if (data && Array.isArray(data) && data.length > 0 && data[0].has_past_due) {
            setStoragePastDue(true);
          } else if (data && !Array.isArray(data) && (data as { has_past_due?: boolean })?.has_past_due) {
            setStoragePastDue(true);
          } else {
            setStoragePastDue(false);
            setStoragePastDueDismissed(false);
          }
        }, () => { /* best-effort */ });
    }
  }
}
