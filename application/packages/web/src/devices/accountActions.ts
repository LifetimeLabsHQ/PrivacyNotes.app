import {
  accountActionDigest,
  bytesToHex,
  custodyBodyDigest,
  signAccountActionChallenge,
  signCustodyChallenge,
  signStorageManageChallenge,
  type AccountAction,
  type SupabaseClient,
} from '@notes/shared';
import { isDemoMode } from '../demo';
import { mfaSessionIdentity } from '../sessionWriteGuard';
import { fetchChallengeStamp, invokeFnWithRetry, readFnErrorBody, readWithRetry, type FnError } from './edgeTransport';

type RevokeDeviceArgs = {
  supabase: SupabaseClient;
  accessToken: string;
  authUid: string;
  /** The account id (the session's pubkey claim), which the signed text names. */
  account: string;
  signingPrivateKey: Uint8Array;
  targetDeviceId: string;
};

/**
 * Call revoke-device: a one-use nonce bound to the target device, then the
 * removal signed over it and this session (signedAccountAction).
 */
export async function revokeDevice(args: RevokeDeviceArgs): Promise<void> {
  const { supabase, accessToken, targetDeviceId } = args;
  const invoke = (body: Record<string, unknown>) => invokeFnWithRetry(supabase, 'revoke-device', {
    headers: { Authorization: `Bearer ${accessToken}` },
    body,
  });
  const signed = await signedAccountAction('revoke-device', 'device-revoke', targetDeviceId, invoke, args);
  const { error } = await invoke({ action: 'revoke', ...signed, target_device_id: targetDeviceId });
  if (error) {
    const body = (await readFnErrorBody(error as FnError)) as
      | { error?: string }
      | null;
    throw new Error(
      `revoke-device failed: ${body?.error ?? (error as Error).message}`,
    );
  }
}

// ------------------------------------------------------------------
// Account deletion
// ------------------------------------------------------------------

type DeleteAccountArgs = {
  supabase: SupabaseClient;
  accessToken: string;
  authUid: string;
  /** The account id (the session's pubkey claim), which the signed text names. */
  account: string;
  signingPrivateKey: Uint8Array;
};

/**
 * Call the delete-account edge function to permanently remove all server-side
 * data: a one-use nonce, then the deletion signed over it and this session
 * (signedAccountAction). The caller wipes local data afterward.
 */
export async function deleteAccountServer(args: DeleteAccountArgs): Promise<void> {
  const { supabase, accessToken } = args;
  const invoke = (body: Record<string, unknown>) => supabase.functions.invoke('delete-account', {
    headers: { Authorization: `Bearer ${accessToken}` },
    body,
  });
  const signed = await signedAccountAction('delete-account', 'account-delete', null, invoke, args);
  const { error } = await invoke({ action: 'delete', ...signed });
  if (error) {
    const body = (await readFnErrorBody(error as FnError)) as
      | { error?: string }
      | null;
    throw new Error(
      `delete-account failed: ${body?.error ?? (error as Error).message}`,
    );
  }
}

// ------------------------------------------------------------------
// Custodial release (custodial -> self-custody)
// ------------------------------------------------------------------

type ReleaseCustodyArgs = {
  supabase: SupabaseClient;
  accessToken: string;
  authUid: string;
  /** The account id (the session's pubkey claim), which the signed text names. */
  account: string;
  signingPrivateKey: Uint8Array;
};

type ReleaseCustodyResult = {
  /** False when the server held no phrase, i.e. the call was a no-op. */
  wasCustodial: boolean;
  /** False when the row was deleted but app_metadata could not be updated. */
  flagCleared: boolean;
};

/**
 * Call delete-custodial-phrase: deletes the server's copy of the recovery
 * phrase and clears app_metadata.custodial. One-way, by design: the caller must
 * have shown the user their phrase and confirmed they saved it BEFORE calling.
 * A second call is safe and returns wasCustodial: false.
 */
export async function releaseCustodyServer(
  args: ReleaseCustodyArgs,
): Promise<ReleaseCustodyResult> {
  const { supabase, accessToken } = args;
  const body = await signedCustodyBody('delete-custodial-phrase', 'custody-delete', null, args);
  const { data, error } = await supabase.functions.invoke('delete-custodial-phrase', {
    headers: { Authorization: `Bearer ${accessToken}` },
    body,
  });
  if (error) {
    const body = (await readFnErrorBody(error as FnError)) as
      | { error?: string }
      | null;
    throw new Error(
      `delete-custodial-phrase failed: ${body?.error ?? (error as Error).message}`,
    );
  }
  const res = (data ?? {}) as { wasCustodial?: boolean; flagCleared?: boolean };
  return {
    wasCustodial: res.wasCustodial === true,
    flagCleared: res.flagCleared === true,
  };
}

/**
 * The signed body of a custody change: a one-use nonce bound to the digest of
 * this body, signed with this session, so a saved request cannot be sent again.
 * Throws `<fn> failed: <code>`.
 */
async function signedCustodyBody(
  fn: 'store-custodial-phrase' | 'delete-custodial-phrase',
  action: 'custody-store' | 'custody-delete',
  phrase: string | null,
  args: ReleaseCustodyArgs,
): Promise<Record<string, unknown>> {
  const { supabase, accessToken, authUid, account, signingPrivateKey } = args;
  const bodyDigest = await custodyBodyDigest(action, phrase);
  const { nonceId, sessionId } = await fnNonce(fn, (body) => supabase.functions.invoke(fn, {
    headers: { Authorization: `Bearer ${accessToken}` },
    body,
  }), accessToken, authUid, bodyDigest);
  const signature = bytesToHex(await signCustodyChallenge(signingPrivateKey, { action, nonceId, authUid, sessionId, account, bodyDigest }));
  return action === 'custody-store'
    ? { action: 'store', nonceId, phrase, signature }
    : { action: 'delete', nonceId, signature };
}

/**
 * The nonce and signature of an account deletion or a device removal: a one-use
 * nonce bound to the digest of the action and target device, signed with this
 * session, so a captured request cannot be sent again. Throws `<fn> failed: <code>`.
 */
async function signedAccountAction(
  fn: 'delete-account' | 'revoke-device',
  action: AccountAction,
  targetDeviceId: string | null,
  invoke: (body: Record<string, unknown>) => ReturnType<SupabaseClient['functions']['invoke']>,
  args: { accessToken: string; authUid: string; account: string; signingPrivateKey: Uint8Array },
): Promise<{ nonceId: string; signature: string }> {
  const { accessToken, authUid, account, signingPrivateKey } = args;
  const bodyDigest = accountActionDigest(action, targetDeviceId);
  const { nonceId, sessionId } = await fnNonce(fn, invoke, accessToken, authUid, bodyDigest);
  const signature = bytesToHex(await signAccountActionChallenge(signingPrivateKey, { action, nonceId, authUid, sessionId, account, bodyDigest }));
  return { nonceId, signature };
}

/** The `nonce` action of a function that takes the one-use nonce, for this
 *  session and bound to `bodyDigest`, and the session id the text signs. */
async function fnNonce(
  fn: string,
  invoke: (body: Record<string, unknown>) => ReturnType<SupabaseClient['functions']['invoke']>,
  accessToken: string,
  authUid: string,
  bodyDigest: string,
): Promise<{ nonceId: string; sessionId: string }> {
  const identity = mfaSessionIdentity({ access_token: accessToken, user: { id: authUid } });
  const sessionId = identity?.slice(authUid.length + 1);
  if (!sessionId) throw new Error(`${fn} failed: account_auth_required`);
  const issued = await invoke({ action: 'nonce', bodyDigest });
  if (issued.error) {
    const body = (await readFnErrorBody(issued.error as FnError)) as { error?: string } | null;
    throw new Error(`${fn} failed: ${body?.error ?? (issued.error as Error).message}`);
  }
  const nonceId = (issued.data as { nonceId?: unknown } | null)?.nonceId;
  if (typeof nonceId !== 'string') throw new Error(`${fn} failed: service_unavailable`);
  return { nonceId, sessionId };
}

type AdoptCustodyArgs = ReleaseCustodyArgs & {
  /** The 12-word phrase to hand to the server. */
  phrase: string;
};

/**
 * Call store-custodial-phrase. This GIVES the server the ability to decrypt this
 * user's notes: only from an explicit, informed user action, never silently or
 * as a fallback. Signed (signCustodyChallenge) so a stolen session token cannot
 * plant a phrase. already_stored means "already custodial", not an error.
 */
export async function adoptCustodyServer(args: AdoptCustodyArgs): Promise<void> {
  const { supabase, accessToken, phrase } = args;
  const body = await signedCustodyBody('store-custodial-phrase', 'custody-store', phrase, args);
  const { error } = await supabase.functions.invoke('store-custodial-phrase', {
    headers: { Authorization: `Bearer ${accessToken}` },
    body,
  });
  if (error) {
    const body = (await readFnErrorBody(error as FnError)) as
      | { error?: string }
      | null;
    throw new Error(
      `store-custodial-phrase failed: ${body?.error ?? (error as Error).message}`,
    );
  }
}

// ------------------------------------------------------------------
// Storage add-on management
// ------------------------------------------------------------------

export type StorageSubRow = {
  subscription_id: string;
  price_id: string;
  gb_count: number;
  status: string;
  started_at: string;
  /** End of the current paid period (renewal date), if known. */
  current_period_ends_at: string | null;
  /** Set when a cancellation is scheduled (effective at period end). */
  scheduled_cancel_at: string | null;
  /** Store the sub came from: 'paddle' | 'play' | 'apple'. Drives how manage
   *  actions route (Paddle edge function vs native store flows). Optional so
   *  the client tolerates a not-yet-migrated get_my_storage_subs (0060). */
  source?: string;
  /** Bought without Pro: billed, but it adds no space until Pro is bought.
   *  Optional, since get_my_storage_subs returns it only from migration 0142
   *  on, and a row without it is not gated. */
  gated?: boolean;
};

/** The caller's live storage subscriptions (active / past_due), the ones
 *  that wait for Pro (`gated`) included, live ones first. */
export async function fetchMyStorageSubs(
  supabase: SupabaseClient,
): Promise<StorageSubRow[]> {
  // Demo mode never queries the server - the sandbox has no billing.
  if (isDemoMode()) return [];
  const { data, error } = await readWithRetry(() => supabase.rpc('get_my_storage_subs'));
  if (error) {
    console.error('get_my_storage_subs failed', error);
    return [];
  }
  return (data ?? []) as StorageSubRow[];
}

type ManageStorageArgs = {
  supabase: SupabaseClient;
  accessToken: string;
  authUid: string;
  signingPrivateKey: Uint8Array;
  subscriptionId: string;
  action: 'cancel' | 'switch';
  /** Required for 'switch' - the target package's Paddle price ID. */
  priceId?: string;
  /**
   * For 'switch': the `quote` of the preview the confirm showed. The server
   * then charges only while a fresh preview still gives that figure.
   */
  quote?: string;
};

/**
 * Cancel (at period end) or upgrade a storage subscription via the
 * manage-storage-sub edge function. The DB row is updated by the
 * resulting Paddle webhook, so callers should refetch after a moment.
 */
export async function manageStorageSub(args: ManageStorageArgs): Promise<void> {
  const { supabase, accessToken, authUid, signingPrivateKey, subscriptionId, action, priceId, quote } = args;
  const sentQuote = action === 'switch' && quote ? quote : null;
  const send = async () => {
    const stamp = await fetchChallengeStamp(supabase, 'manage-storage-sub', accessToken, false);
    const signature = await signStorageManageChallenge(
      signingPrivateKey,
      authUid,
      subscriptionId,
      action,
      action === 'switch' ? (priceId ?? '') : '',
      // No stamp: a function before it, which takes the old text.
      stamp === null ? undefined : { stamp, quote: sentQuote },
    );
    return supabase.functions.invoke('manage-storage-sub', {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: {
        subscription_id: subscriptionId,
        action,
        ...(action === 'switch' ? { price_id: priceId } : {}),
        ...(sentQuote ? { quote: sentQuote } : {}),
        signature: bytesToHex(signature),
        ...(stamp === null ? {} : { stamp }),
      },
    });
  };
  // A refused stamp is refused before anything is charged, so one more try
  // with a new stamp is safe; any other refusal is final, as before.
  let { error } = await send();
  let refusal = error ? await readFnErrorBody(error as FnError) : null;
  if (error && (refusal as { error?: unknown } | null)?.error === 'stamp_invalid') {
    ({ error } = await send());
    refusal = error ? await readFnErrorBody(error as FnError) : null;
  }
  if (error) {
    const body = refusal as
      | { error?: string }
      | null;
    throw Object.assign(
      new Error(`manage-storage-sub failed: ${body?.error ?? (error as Error).message}`),
      { code: body?.error },
    );
  }
}

/**
 * True when manage-storage-sub refused a switch because the amount the
 * confirm showed no longer matched, or could not be checked. Nothing was
 * charged, and choosing the package again shows the current figure.
 */
export function isStorageQuoteRefusal(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 'quote_mismatch' || code === 'preview_unavailable';
}

/** What an upgrade preview returns: the amount due today, and its quote. */
export type StorageUpgradeQuote = {
  /** Formatted for display, e.g. "$11.40". */
  dueToday: string;
  /**
   * The same figure as the server compares it. Handed back with the switch;
   * absent when the server sent none, and the switch then goes without it.
   */
  quote?: string;
};

/**
 * Preview an upgrade: the real prorated amount due today for switching to
 * priceId, without applying it. Returns null if unavailable; the confirm then
 * offers a retry and never charges without a figure.
 */
export async function previewStorageUpgrade(args: {
  supabase: SupabaseClient;
  accessToken: string;
  subscriptionId: string;
  priceId: string;
}): Promise<StorageUpgradeQuote | null> {
  const { supabase, accessToken, subscriptionId, priceId } = args;
  try {
    const { data, error } = await supabase.functions.invoke('manage-storage-sub', {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { action: 'preview', subscription_id: subscriptionId, price_id: priceId },
    });
    if (error) return null;
    const d = data as { ok?: boolean; due_today?: string; quote?: string } | null;
    if (!d?.ok || !d.due_today) return null;
    return typeof d.quote === 'string' ? { dueToday: d.due_today, quote: d.quote } : { dueToday: d.due_today };
  } catch {
    return null;
  }
}
