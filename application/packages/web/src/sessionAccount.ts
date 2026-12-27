import type { SupabaseClient } from '@notes/shared';

// A lazy query can run after another tab changes the SDK session. Bind the
// request itself to the account we checked (syncPauseTabs.test.ts).
export async function accountAuthorization(supabase: SupabaseClient, account: string): Promise<string | null> {
  const { data, error } = await supabase.auth.getSession();
  const session = data?.session;
  return !error && account && session?.user?.app_metadata?.pubkey === account && session.access_token
    ? `Bearer ${session.access_token}` : null;
}
