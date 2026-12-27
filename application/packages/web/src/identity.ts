import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  decryptJsonAad,
  deriveLocalDataKey,
  deriveSigningKey,
  encryptJsonAad,
  HEX32_KEY,
  phraseToSeed,
  signBindSessionChallenge,
  signResolveChallenge,
  type SupabaseClient,
} from '@notes/shared';
import { restoredIdentityHere } from './authOwnStorage';
import { db, IDENTITY_BINDING_KEY } from './db';
import { isDemoMode } from './demo';
import { readFnErrorBody, type FnError } from './devices';
import { localAad } from './localSeal';
import { hash53 } from './noteMerge';
import { PhraseReplacedError, reportPhraseReplaced, type PhraseReplacedSource } from './phraseReplaced';

/** The identity a phrase signs in as (a phrase change keeps the account id, not
 * the signing key). Sources in order: the local binding record (sealed under this
 * phrase's key, so only its holder writes one), the server's `resolve`, asked with
 * this phrase's signature over a server nonce, else the phrase's own account at epoch 1.
 */
export type Identity = { accountId: string; signingPubkey: string; epoch: number };

/** What the server says about a signing key (link-pubkey `resolve`). */
export type ResolveAnswer =
  | { status: 'current'; accountId: string; epoch: number }
  | { status: 'retired' }
  | { status: 'deleted' }
  | { status: 'unknown' };

// One class for "this phrase was replaced", whichever answer said so.
export { PhraseReplacedError } from './phraseReplaced';

/** The identity of a phrase that is its own account. */
export function ownIdentity(signingPubkey: string): Identity {
  return { accountId: signingPubkey, signingPubkey, epoch: 1 };
}

// ── The local binding record ─────────────────────────────────────────

// db.kv `IDENTITY_BINDING_KEY` holds the record. One slot: the phrase this
// device holds. clearLocalDatabase takes it with every wipe.
const aad = (signingPubkey: string) => localAad('identity', signingPubkey);

/**
 * The record for this phrase, or null: none, another phrase's (it does not
 * open under this phrase's key), or not a binding to another account.
 * The demo keeps none.
 */
export async function readIdentityBinding(seed: Uint8Array, signingPubkey: string): Promise<Identity | null> {
  if (isDemoMode()) return null;
  let raw: unknown;
  try {
    raw = (await db.kv.get(IDENTITY_BINDING_KEY))?.value;
  } catch {
    return null;
  }
  if (typeof raw !== 'string') return null;
  const key = deriveLocalDataKey(seed);
  try {
    const { n, ct } = JSON.parse(raw) as { n?: unknown; ct?: unknown };
    if (typeof n !== 'string' || typeof ct !== 'string') return null;
    const rec = decryptJsonAad<Partial<Identity>>(base64ToBytes(ct), base64ToBytes(n), key, aad(signingPubkey));
    if (rec.signingPubkey !== signingPubkey || typeof rec.accountId !== 'string' || !HEX32_KEY.test(rec.accountId)
      || rec.accountId === signingPubkey || !Number.isInteger(rec.epoch) || (rec.epoch as number) < 2) return null;
    return { accountId: rec.accountId, signingPubkey, epoch: rec.epoch as number };
  } catch {
    return null;
  } finally {
    key.fill(0);
  }
}

/** Keep the record for a phrase that signs for another account; an own identity keeps none. */
export async function writeIdentityBinding(seed: Uint8Array, identity: Identity): Promise<void> {
  if (isDemoMode()) return;
  if (identity.accountId === identity.signingPubkey) {
    await clearIdentityBinding();
    return;
  }
  const key = deriveLocalDataKey(seed);
  try {
    const { ciphertext, nonce } = encryptJsonAad(identity, key, aad(identity.signingPubkey));
    await db.kv.put({ key: IDENTITY_BINDING_KEY, value: JSON.stringify({ n: bytesToBase64(nonce), ct: bytesToBase64(ciphertext) }) });
  } catch {
    /* Best effort: without it the next sign-in asks the server again. */
  } finally {
    key.fill(0);
  }
}

export async function clearIdentityBinding(): Promise<void> {
  try {
    await db.kv.delete(IDENTITY_BINDING_KEY);
  } catch {
    /* ignore */
  }
}

// ── The server: link-pubkey resolve ──────────────────────────────────

// One answer per key for a minute, so the account-switch question and the
// sign-in right after it ask once.
const MEMO_MS = 60_000;
let memo = new Map<string, { at: number; answer: ResolveAnswer }>();

/** Forget every remembered answer (sign-out, tests). */
export function forgetResolveAnswers(): void {
  memo = new Map();
  replacedChecks.clear();
}

/**
 * Ask the server which account `signingPubkey` belongs to; null on no answer.
 * A 400 (a function older than the op) is `unknown`: no phrase changed before it.
 * Sent with the anon key, never this device's session, which would tell the
 * server which account asked about which phrase. No anon key, no question.
 */
export async function resolveSigningKey(
  supabase: SupabaseClient,
  signingPubkey: string,
  signingPrivateKey: Uint8Array,
  options?: { fresh?: boolean },
): Promise<ResolveAnswer | null> {
  const answers = memo;
  const kept = options?.fresh ? undefined : answers.get(signingPubkey);
  if (kept && Date.now() - kept.at < MEMO_MS) return kept.answer;
  if (!anonBearer) return null;
  const headers = { Authorization: `Bearer ${anonBearer}` };
  try {
    const first = await supabase.functions.invoke('link-pubkey', { body: { op: 'resolve-nonce', pubkey: signingPubkey }, headers });
    if (first.error && (first.error as FnError).context?.status === 400) return { status: 'unknown' };
    const nonce = (first.data as { nonce?: unknown } | null)?.nonce;
    if (first.error || typeof nonce !== 'string') return null;
    const signature = bytesToHex(await signResolveChallenge(signingPrivateKey, signingPubkey, nonce));
    const second = await supabase.functions.invoke('link-pubkey', { body: { op: 'resolve', pubkey: signingPubkey, nonce, signature }, headers });
    if (second.error) return null;
    const answer = readAnswer(second.data, signingPubkey);
    if (answer) answers.set(signingPubkey, { at: Date.now(), answer });
    return answer;
  } catch {
    return null;
  }
}

function readAnswer(data: unknown, signingPubkey: string): ResolveAnswer | null {
  const d = data as { status?: unknown; account?: unknown; epoch?: unknown } | null;
  if (d?.status === 'retired' || d?.status === 'deleted' || d?.status === 'unknown') return { status: d.status };
  if (d?.status !== 'current') return null;
  // A key that is current is never its own account id after a change.
  if (typeof d.account !== 'string' || !HEX32_KEY.test(d.account) || d.account === signingPubkey) return null;
  if (typeof d.epoch !== 'number' || !Number.isInteger(d.epoch) || d.epoch < 2) return null;
  return { status: 'current', accountId: d.account, epoch: d.epoch };
}

// The app's client, for callers that hold none (the account-switch
// question). auth.tsx registers it once, beside the client it builds.
let registered: SupabaseClient | null = null;
// The anon key every resolve goes out with (resolveSigningKey says why).
let anonBearer: string | null = null;
export function registerIdentityClient(client: SupabaseClient | null, anonKey: string | null): void {
  registered = client;
  anonBearer = anonKey || null;
}

/** `resolveSigningKey` through the registered client; null without one or in the demo. */
export async function resolveRegistered(signingPubkey: string, signingPrivateKey: Uint8Array, options?: { fresh?: boolean }): Promise<ResolveAnswer | null> {
  if (!registered || isDemoMode()) return null;
  return resolveSigningKey(registered, signingPubkey, signingPrivateKey, options);
}

/**
 * Whether the account replaced this phrase (`resolve` says `retired`), for a
 * device meeting a refusal that says nothing about the phrase. Throttle only answered
 * checks for ten minutes, keyed by a mark of the phrase, never a copy.
 */
const REPLACED_CHECK_MS = 10 * 60_000;
const replacedChecks = new Map<string, number | symbol>();
export async function phraseWasReplaced(phrase: string): Promise<boolean> {
  const mark = hash53(53, phrase);
  const at = replacedChecks.get(mark);
  if (typeof at === 'symbol' || (at !== undefined && Date.now() - at < REPLACED_CHECK_MS)) return false;
  const pending = Symbol();
  replacedChecks.set(mark, pending);
  try {
    const { privateKey, publicKey } = await deriveSigningKey(phraseToSeed(phrase));
    if (replacedChecks.get(mark) !== pending) return false;
    const answer = await resolveRegistered(bytesToHex(publicKey), privateKey, { fresh: true });
    if (!answer || replacedChecks.get(mark) !== pending) return false;
    replacedChecks.set(mark, Date.now());
    return answer.status === 'retired';
  } catch {
    return false;
  } finally {
    if (replacedChecks.get(mark) === pending) replacedChecks.delete(mark);
  }
}

/** A refusal that says nothing about the phrase, met by a session of
 *  `phrase` (phraseWasReplaced): when the account replaced the phrase, the
 *  refusal is the change, and it is reported. Answers whether it was. */
export async function reportIfPhraseReplaced(phrase: string, source: PhraseReplacedSource): Promise<boolean> {
  if (!(await phraseWasReplaced(phrase))) return false;
  reportPhraseReplaced(source);
  return true;
}

// ── The resolver ─────────────────────────────────────────────────────

/**
 * Does `phrase` sign for the account `accountId`? The phrase's own key, then
 * the local record, then (only when `online`) the server. Anything that
 * derives nothing answers false.
 */
export async function phraseSignsFor(phrase: string, accountId: string, online = false): Promise<boolean> {
  try {
    const seed = phraseToSeed(phrase);
    const { privateKey, publicKey } = await deriveSigningKey(seed);
    const signingPubkey = bytesToHex(publicKey);
    if (signingPubkey === accountId) return true;
    if ((await readIdentityBinding(seed, signingPubkey))?.accountId === accountId) return true;
    // Own storage step 3 (a developer build): the local vault a restore built for this account with this phrase.
    if ((await restoredIdentityHere(seed, signingPubkey))?.accountId === accountId) return true;
    if (!online) return false;
    const answer = await resolveRegistered(signingPubkey, privateKey);
    return answer?.status === 'current' && answer.accountId === accountId;
  } catch {
    return false;
  }
}

export type SignInIdentity = Identity & { source: 'record' | 'own' | 'server' };

/**
 * The identity a sign-in goes on with: this phrase's record wins; a fresh
 * phrase or the account this device holds is its own account, with nothing
 * asked; else the server is asked once. `retired` and `deleted` throw so no
 * account is made for a replaced phrase; no answer means its own account.
 */
export async function identityForSignIn(opts: {
  supabase: SupabaseClient;
  seed: Uint8Array;
  signingPubkey: string;
  signingPrivateKey: Uint8Array;
  /** The account the device holds (the owner marker), when known. */
  owner: string | null;
  freshVault: boolean;
}): Promise<SignInIdentity> {
  const { supabase, seed, signingPubkey, signingPrivateKey, owner, freshVault } = opts;
  const record = await readIdentityBinding(seed, signingPubkey);
  if (record) return { ...record, source: 'record' };
  if (freshVault || owner === signingPubkey || isDemoMode()) return { ...ownIdentity(signingPubkey), source: 'own' };
  const answer = await resolveSigningKey(supabase, signingPubkey, signingPrivateKey);
  if (answer?.status === 'retired' || answer?.status === 'deleted') throw new PhraseReplacedError(answer.status);
  if (answer?.status === 'current') return { accountId: answer.accountId, signingPubkey, epoch: answer.epoch, source: 'server' };
  return { ...ownIdentity(signingPubkey), source: 'own' };
}

// ── bind-session ─────────────────────────────────────────────────────

/** The server said no to the binding, as opposed to giving no answer. */
export class BindRefusedError extends Error {
  constructor(readonly code: string) {
    super(`bind-session failed: ${code}`);
    this.name = 'BindRefusedError';
  }
}

async function refusalCode(error: unknown): Promise<string | null> {
  const code = ((await readFnErrorBody(error as FnError)) as { error?: unknown } | null)?.error;
  return code === 'phrase_replaced' || code === 'phrase_refused' || code === 'signature_invalid' || code === 'bind_refused' ? code : null;
}

/**
 * Prove the account's current signing key for the session behind
 * `accessToken`, so the key-epoch write gate lets it write. Answers the epoch
 * the session is bound to, or throws.
 */
export async function bindSessionEpoch(
  supabase: SupabaseClient,
  session: { accessToken: string; authUid: string; sessionId: string; accountId: string },
  signingPrivateKey: Uint8Array,
  /** The epoch this device holds the keys of; any other answer is refused. */
  expectedEpoch: number,
): Promise<number> {
  const headers = { Authorization: `Bearer ${session.accessToken}` };
  // skipBound: a session this account already bound at its current epoch (a
  // reload signs in again on the same session) answers `bound` and no nonce.
  const first = await supabase.functions.invoke('link-pubkey', { body: { op: 'bind-nonce', skipBound: true }, headers });
  if (first.error) {
    const code = await refusalCode(first.error);
    throw code ? new BindRefusedError(code) : new Error('bind-session failed: no nonce');
  }
  const issued = first.data as { epoch?: unknown; nonceId?: unknown; bound?: unknown } | null;
  if (typeof issued?.epoch !== 'number') throw new Error('bind-session failed: no nonce');
  // The account is at another epoch than this device knows: a change it has
  // not seen, or a record that no longer holds. Never go on unbound.
  if (issued.epoch !== expectedEpoch) throw new BindRefusedError('epoch_mismatch');
  if (expectedEpoch === 1 || issued.bound === true) return expectedEpoch;
  if (typeof issued.nonceId !== 'string') throw new Error('bind-session failed: no nonce');
  const signature = bytesToHex(await signBindSessionChallenge(signingPrivateKey, {
    nonceId: issued.nonceId, authUid: session.authUid, sessionId: session.sessionId, account: session.accountId,
  }));
  const second = await supabase.functions.invoke('link-pubkey', { body: { op: 'bind-session', nonceId: issued.nonceId, signature }, headers });
  if (second.error) {
    const code = await refusalCode(second.error);
    throw code ? new BindRefusedError(code) : new Error('bind-session failed');
  }
  const bound = (second.data as { epoch?: unknown } | null)?.epoch;
  if (bound !== expectedEpoch) throw new BindRefusedError('epoch_mismatch');
  return bound;
}
