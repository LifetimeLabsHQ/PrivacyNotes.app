import {
  useEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { type SupabaseClient } from '@notes/shared';
import { isNativeStoreBuild, restoreNativePurchases } from './billing';
import { isDemoMode } from './demo';
import { isLocalOnly, withBackendNetworkAllowed } from './localOnly';
import { PRO_PRICE_CENTS } from './pricing';
import { writeCachedAccountFlags } from './authStorage';
import type { AuthState } from './auth';
import { lastSyncTickAt, onProTick } from './devices';
import { isServerWriteBlocked } from './syncPause';
import { dropProThemes } from './theme';

const PRO_RECHECK_THROTTLE_MS = 60 * 1000;
const SYNC_TICK_FRESH_MS = 90 * 1000;
const FRESH_PRO_VERDICT_MS = 15 * 1000;

let freshProVerdict: { pubkey: string; at: number } | null = null;

/** Record that a server call (such as register-device) just delivered an authoritative Pro verdict. */
export function markFreshProVerdict(pubkey: string): void {
  freshProVerdict = { pubkey, at: Date.now() };
}

/**
 * True when a recorded Pro purchase amount qualifies for early-supporter
 * pricing (below the current Pro list price).
 */
export function isEarlySupporterAmount(cents: unknown): boolean {
  return typeof cents === 'number' && cents < PRO_PRICE_CENTS;
}

/**
 * Check if the current user bought Pro at the early-supporter price
 * by reading their pro_pubkeys row (RLS allows owner SELECT).
 */
export async function checkEarlySupporter(sb: SupabaseClient, pubkey: string): Promise<boolean> {
  try {
    const { data } = await sb.from('pro_pubkeys').select('amount_cents').eq('pubkey', pubkey).maybeSingle();
    return isEarlySupporterAmount(data?.amount_cents);
  } catch {
    return false;
  }
}

export function useProStatus({
  supabase,
  auth,
  setAuth,
  retryRegistrationFromLimit,
}: {
  supabase: SupabaseClient;
  auth: AuthState;
  setAuth: Dispatch<SetStateAction<AuthState>>;
  retryRegistrationFromLimit: () => Promise<
    { ok: true } | { ok: false; error: string }
  >;
}) {
  const authRef = useRef(auth);
  authRef.current = auth;
  const account = auth.status === 'authenticated' || auth.status === 'device_limit_reached'
    ? auth.pubkey : null;
  const localOnly = auth.status === 'authenticated' && auth.localOnly;

  async function refreshProStatus(opts?: { silent?: boolean; attempts?: number }) {
    if (auth.status === 'authenticated' && auth.localOnly) return;
    const limitBlocked = auth.status === 'device_limit_reached';
    if (auth.status !== 'authenticated' && !limitBlocked) return;
    const run = async () => {
      const stillCurrent = () => {
        const current = authRef.current;
        return current.status === auth.status && current.pubkey === auth.pubkey;
      };
      // A successful checkout may precede its webhook. Background checks do one read.
      const attempts = opts?.attempts ?? 6;
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 3000));
        if (!stillCurrent()) return;
        try {
          const { data, error } = await supabase.rpc('is_pro');
          if (!stillCurrent()) return;
          // An unavailable or malformed response cannot revoke a paid entitlement.
          if (error || typeof data !== 'boolean') return;
          if (data && limitBlocked) {
            const retried = await retryRegistrationFromLimit();
            if (retried.ok) return;
            continue;
          }
          if (auth.status !== 'authenticated') continue;
          if (data || auth.isPro) {
            const early = data ? await checkEarlySupporter(supabase, auth.pubkey) : false;
            if (!stillCurrent()) return;
            const current = authRef.current;
            if (current.status !== 'authenticated') return;
            writeCachedAccountFlags({
              pubkey: current.pubkey,
              isPro: data,
              isEarlySupporter: early,
              isCustodial: current.isCustodial,
            });
            if (!data && current.isPro) dropProThemes();
            // The same answer keeps the same state: this check runs every
            // minute, and a new auth object would render the whole app again
            // and re-read the vault.
            setAuth((prev) =>
              prev.status === 'authenticated' && prev.pubkey === auth.pubkey &&
              (prev.isPro !== data || prev.isEarlySupporter !== early)
                ? { ...prev, isPro: data, isEarlySupporter: early }
                : prev,
            );
            return;
          }
        } catch (err) {
          console.error('[auth] refreshProStatus error:', err);
          return;
        }
      }
      if (opts?.silent || !stillCurrent()) return;
      window.dispatchEvent(new CustomEvent('privacynotes:pro-activation-pending'));
    };
    if (limitBlocked && (auth.localOnly || isLocalOnly())) {
      await withBackendNetworkAllowed(run);
      return;
    }
    await run();
  }

  const refreshRef = useRef(refreshProStatus);
  refreshRef.current = refreshProStatus;
  useEffect(() => {
    if (!account || localOnly || isDemoMode()) return;
    let stale = false;
    let busy = false;
    let lastCheck = -Infinity;
    const recheck = (fromTimer = false) => {
      if (document.hidden || busy || Date.now() - lastCheck < PRO_RECHECK_THROTTLE_MS) return;
      const currentNow = authRef.current;
      // Background timer ticks skip when sync_tick already delivered a fresh
      // Pro verdict within 90s; focus/visibilitychange, device_limit_reached,
      // and paused/blocked states keep running the 60s recheck unchanged.
      if (
        fromTimer &&
        currentNow.status === 'authenticated' &&
        !isServerWriteBlocked() &&
        Date.now() - lastSyncTickAt(account) < SYNC_TICK_FRESH_MS
      ) {
        return;
      }
      lastCheck = Date.now();
      busy = true;
      void (async () => {
        try {
          const current = authRef.current;
          // Restore unvalidated store ownership for free accounts. Paid accounts
          // only need the server verdict, including refunds on another device.
          if ((current.status === 'device_limit_reached' ||
            (current.status === 'authenticated' && !current.isPro)) && isNativeStoreBuild()) {
            const restore = () => restoreNativePurchases(account);
            await (current.status === 'device_limit_reached' && (current.localOnly || isLocalOnly())
              ? withBackendNetworkAllowed(restore)
              : restore());
          }
          if (!stale) await refreshRef.current({ silent: true, attempts: 1 });
        } finally {
          busy = false;
        }
      })();
    };
    const unsubscribeProTick = onProTick((ev) => {
      if (stale || ev.pubkey !== account) return;
      const current = authRef.current;
      if (current.status !== 'authenticated' || current.pubkey !== account) return;
      if (ev.isPro) {
        const early = isEarlySupporterAmount(ev.amountCents);
        if (current.isPro !== true || current.isEarlySupporter !== early) {
          writeCachedAccountFlags({
            pubkey: current.pubkey,
            isPro: true,
            isEarlySupporter: early,
            isCustodial: current.isCustodial,
          });
          setAuth((prev) =>
            prev.status === 'authenticated' && prev.pubkey === account &&
            (prev.isPro !== true || prev.isEarlySupporter !== early)
              ? { ...prev, isPro: true, isEarlySupporter: early }
              : prev,
          );
        }
      } else if (current.isPro) {
        // Confirm a Pro downgrade via the dedicated is_pro RPC rather than
        // dropping Pro themes directly from a sync_tick answer.
        void refreshRef.current({ silent: true, attempts: 1 });
      }
    });
    const onForeground = () => recheck(false);
    // Skip the immediate mount RPC when register-device just returned a fresh
    // server Pro verdict; keep running it for free native-store builds so
    // background IAP restore still fires on first sign-in.
    const justChecked =
      authRef.current.status === 'authenticated' &&
      freshProVerdict?.pubkey === account &&
      Date.now() - freshProVerdict.at < FRESH_PRO_VERDICT_MS &&
      !(isNativeStoreBuild() && !authRef.current.isPro);
    if (justChecked) {
      lastCheck = freshProVerdict!.at;
    } else {
      recheck(false);
    }
    window.addEventListener('focus', onForeground);
    document.addEventListener('visibilitychange', onForeground);
    const timer = window.setInterval(() => recheck(true), PRO_RECHECK_THROTTLE_MS);
    return () => {
      stale = true;
      unsubscribeProTick();
      window.clearInterval(timer);
      window.removeEventListener('focus', onForeground);
      document.removeEventListener('visibilitychange', onForeground);
    };
  }, [account, localOnly]);

  return { refreshProStatus };
}
