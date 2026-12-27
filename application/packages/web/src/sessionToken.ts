import { useLayoutEffect, useMemo } from 'react';
import type { SupabaseClient } from '@notes/shared';
import { ownsLocalData } from './authStorage';
import { isDemoMode } from './demo';
import { liveAccount, signedOutSince, signInStamp, type SignInStamp } from './liveSignIn';

export type TokenSource = (() => Promise<string | null>) & { current?: () => boolean; signal?: AbortSignal };

// The SDK client outlives its account. Bind every download and its writes to
// the vault that supplied the address (accountDownloads.test.ts).
export function sessionTokenOf(supabase: SupabaseClient, pubkey: string, stamp = signInStamp()) {
  const current = (): boolean => !token.signal?.aborted && !signedOutSince(stamp)
    && (isDemoMode() || (!!pubkey && liveAccount() === pubkey && ownsLocalData(pubkey)));
  const since: SignInStamp = { ...stamp, stillCurrent: current };
  const token = Object.assign(async () => {
    if (!current() || isDemoMode()) return null;
    const { data, error } = await supabase.auth.getSession();
    return !error && current() && data.session?.user?.app_metadata?.pubkey === pubkey ? data.session.access_token : null;
  }, { current, since, signal: undefined as AbortSignal | undefined });
  return token;
}

export function useDownloadToken(supabase: SupabaseClient, pubkey: string) {
  // A phrase change keeps the client and account but ends the old downloads.
  const { count, announced } = signInStamp();
  const token = useMemo(() => sessionTokenOf(supabase, pubkey, { count, announced }), [supabase, pubkey, count, announced]);
  useLayoutEffect(() => {
    const controller = new AbortController();
    token.signal = controller.signal;
    const abort = () => controller.abort();
    window.addEventListener('pn-sign-in-ended', abort);
    return () => {
      window.removeEventListener('pn-sign-in-ended', abort);
      abort();
    };
  }, [token]);
  return token;
}
