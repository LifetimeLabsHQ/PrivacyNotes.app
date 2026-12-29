/**
 * The app's side of the browser extension's server: the connected
 * extensions, the logins key tag, a new pairing code, a key change, and
 * Remove. The demo makes none of these calls.
 */
import { bytesToHex, deriveSigningKey, phraseToSeed, signAccountActionChallenge, type SupabaseClient } from '@notes/shared';
import { hashHex } from '@notes/shared/extension';
import { mfaSessionIdentity } from './sessionWriteGuard';
import { isDemoMode } from './demo';
import { getDmsWipe } from './dms';
import { readFnErrorBody, type FnError } from './devices';
import { isDmsHeld, isServerWriteBlocked } from './syncPause';
import { isBelowVersionFloor } from './versionFloor';

/** One connected extension, as the device list shows it. */
export interface ExtensionRow {
  id: string;
  /** A browser extension, or the command line `privacynotes` (Settings > Command line). */
  client: 'browser' | 'cli';
  label: string;
  version: string | null;
  clips: boolean;
  logins: boolean;
  /** The logins key this extension holds; null without logins. */
  key_tag: string | null;
  created_at: string;
  last_used_at: string | null;
  last_clip_at: string | null;
}

export interface ExtensionState {
  extensions: ExtensionRow[];
  /** The account's current logins key tag, or null. */
  keyTag: string | null;
}

/** A refusal the server answered with a code the caller can act on. */
export class ExtensionCallError extends Error {
  constructor(readonly code: string) {
    super(`extension: ${code}`);
  }
}

function demoRefusal(): never {
  throw new ExtensionCallError('demo');
}

/** True when a release floor or DMS wipe hold blocks even extension removal
 *  writes (unlike manual sync pause, which still permits removing legacy
 *  unsigned connections - syncPauseTabs.test.ts, extensionPairing.test.ts). */
export function isExtensionWriteHardBlocked(): boolean {
  return isBelowVersionFloor() || getDmsWipe() !== null || isDmsHeld();
}

export async function loadExtensionState(supabase: SupabaseClient, pubkey: string): Promise<ExtensionState> {
  if (isDemoMode()) return { extensions: [], keyTag: null };
  const [tokens, account] = await Promise.all([
    supabase
      .from('extension_tokens')
      .select('id, client, label, version, clips, logins, key_tag, created_at, last_used_at, last_clip_at')
      .eq('user_pubkey', pubkey)
      .order('created_at', { ascending: true }),
    supabase.from('extension_accounts').select('key_tag').eq('user_pubkey', pubkey).maybeSingle(),
  ]);
  if (tokens.error) throw new ExtensionCallError('list_failed');
  if (account.error) throw new ExtensionCallError('list_failed');
  return {
    extensions: (tokens.data ?? []) as ExtensionRow[],
    keyTag: (account.data as { key_tag: string | null } | null)?.key_tag ?? null,
  };
}

/** Remove deletes the row: the token, its checker and Ksrv go together, and
 *  the inbox rows it posted, except its `loginedit` rows. With `dropEdits`
 *  (Remove anyway) those go too, so the warning that what this app could not
 *  take in is lost stays true, in one transaction that locks the token first,
 *  so a login edit posted meanwhile cannot outlive the remove. */
export async function removeExtension(supabase: SupabaseClient, pubkey: string, id: string, opts: { dropEdits?: boolean } = {}): Promise<void> {
  if (isDemoMode()) demoRefusal();
  if (isExtensionWriteHardBlocked()) throw new ExtensionCallError('remove_failed');
  if (opts.dropEdits) {
    const { error } = await supabase.rpc('extension_remove_anyway', { p_id: id });
    if (error) throw new ExtensionCallError('remove_failed');
    return;
  }
  const { error } = await supabase.from('extension_tokens').delete().eq('user_pubkey', pubkey).eq('id', id);
  if (error) throw new ExtensionCallError('remove_failed');
}

type PairActor = { pubkey: string; phrase: string } | null;

// The pairing request and the inbox code format roll out independently.
const SIGN_PAIRING_REQUESTS = true;

export function pairingActor(pubkey: string, phrase: string): PairActor {
  if (!SIGN_PAIRING_REQUESTS) return null;
  if (!phrase) throw new ExtensionCallError('invalid_session');
  return { pubkey, phrase };
}

async function invokePair(supabase: SupabaseClient, body: Record<string, unknown>, actor: PairActor): Promise<void> {
  if (isDemoMode()) demoRefusal();
  if (isServerWriteBlocked()) throw new ExtensionCallError('blocked');
  const invoke = async (payload: Record<string, unknown>) => {
    if (isServerWriteBlocked()) throw new ExtensionCallError('blocked');
    const { data, error } = await supabase.functions.invoke('extension-pair', { body: payload });
    if (!error) return data;
    const answer = (await readFnErrorBody(error as FnError)) as { error?: unknown } | null;
    throw new ExtensionCallError(typeof answer?.error === 'string' ? answer.error : 'unreachable');
  };
  if (actor === null) {
    await invoke(body);
    return;
  }
  if (!actor.phrase) throw new ExtensionCallError('invalid_session');
  const session = (await supabase.auth.getSession()).data.session;
  const identity = mfaSessionIdentity(session);
  if (!session || !identity || session.user.app_metadata.pubkey !== actor.pubkey) throw new ExtensionCallError('invalid_session');
  if (body.action === 'create') {
    const { ensureLevel2 } = await import('./mfaStep');
    await ensureLevel2(supabase, { force: true, allowLocalUse: true });
    const current = (await supabase.auth.getSession()).data.session;
    if (mfaSessionIdentity(current) !== identity || current?.user.app_metadata.pubkey !== actor.pubkey) {
      throw new ExtensionCallError('invalid_session');
    }
  }
  const operation = body.action === 'create' ? 'extension-create' : 'extension-maintain';
  const bodyDigest = hashHex(new TextEncoder().encode(JSON.stringify(body)));
  const issued = await invoke({ action: 'nonce', operation, bodyDigest });
  if (typeof issued?.nonceId !== 'string') throw new ExtensionCallError('unreachable');
  const authUid = session.user.id;
  const { privateKey } = await deriveSigningKey(phraseToSeed(actor.phrase));
  try {
    const signature = bytesToHex(await signAccountActionChallenge(privateKey, {
      action: operation, authUid, sessionId: identity.slice(authUid.length + 1), account: actor.pubkey,
      nonceId: issued.nonceId, bodyDigest,
    }));
    await invoke({ ...body, nonceId: issued.nonceId, signature });
  } finally { privateKey.fill(0); }
}

export function createPairingRow(
  supabase: SupabaseClient,
  row: { secretHash: string; tokenId: string; clips: boolean; logins: boolean; ksrv?: string; keyTag?: string; client?: 'cli'; kem?: string },
  actor: PairActor,
): Promise<void> {
  return invokePair(supabase, { action: 'create', ...row }, actor);
}

/** Replace the logins key, or turn logins off with `newTag` null. */
export function rekeyLogins(
  supabase: SupabaseClient,
  oldTag: string,
  newTag: string | null,
  ksrv: Record<string, string>,
  actor: PairActor,
): Promise<void> {
  return invokePair(supabase, { action: 'rekey', oldTag, newTag, ksrv }, actor);
}

/** One remaining browser's server half for the fresh browser half it sent
 *  (inbox kind `keyhalf`), under the account's current tag, named by
 *  `halfId` (migration 0156). */
export function rehalfLogins(supabase: SupabaseClient, tokenId: string, tag: string, ksrv: string, halfId: string, actor: PairActor): Promise<void> {
  return invokePair(supabase, { action: 'rehalf', tokenId, tag, ksrv, halfId }, actor);
}
