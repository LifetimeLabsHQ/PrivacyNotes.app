/**
 * Step 3 of own storage, the steps of
 * auth.tsx's sign-out and phrase change that touch the storage. Kept out of
 * auth.tsx so functions that tests lift as plain functions hold no own-storage
 * imports directly.
 */
import {
  base64ToBytes,
  bytesToBase64,
  decryptJsonAad,
  deriveLocalDataKey,
  encryptJsonAad,
  HEX32_KEY,
  type SupabaseClient,
} from '@notes/shared';
import { currentKeyEpoch } from './keyRing';
import { db, IDENTITY_BINDING_KEY } from './db';
import { LOCAL_ONLY_OWNER_KEY } from './localOnly';
import { localAad } from './localSeal';

/** A list of current versions this device has not published yet (ownStorageVersionList.ts, 8.9): signOut() asks before its wipe. */
export async function versionListPendingHere(): Promise<boolean> {
  try {
    const vl = await import('./ownStorageVersionList');
    return await vl.hasPendingVersionList();
  } catch {
    // A module that did not load, or a read that failed, never stops a sign-out halfway.
    return false;
  }
}

/** Publish the pending list while the sign-out still owns the storage. */
export async function flushVersionListHere(
  supabase: SupabaseClient,
  auth: { pubkey: string; encryptionKey: Uint8Array; deviceId: string },
  /** False once the wipe has begun: a publish that answers later records nothing on this device. */
  stillCurrent: () => boolean,
): Promise<void> {
  if (!stillCurrent() || auth.encryptionKey.every((b) => b === 0)) return;
  const epoch = currentKeyEpoch();
  const current = () => stillCurrent() && currentKeyEpoch() === epoch;
  const key = new Uint8Array(auth.encryptionKey);
  try {
    const vl = await import('./ownStorageVersionList');
    if (!current() || !(await vl.hasPendingVersionList()) || !current()) return;
    const { notesStore } = await import('./ownStorageUse');
    if (!current()) return;
    const at = await notesStore(auth.pubkey, { supabase, key: () => key });
    if (!current() || at.where !== 'storage') return;
    await vl.publishVersionListIfDue({
      supabase,
      pubkey: auth.pubkey,
      deviceId: auth.deviceId,
      encryptionKey: key,
      objects: at.objects,
      force: true,
      stillCurrent: current,
    });
  } finally {
    key.fill(0);
  }
}

/**
 * Step 3, developer builds only. True when this device last synced into the
 * account's own storage and the notes are on our server or unplaced: a
 * version saved there since may live only in this device's copy, which only
 * a whole pass (sync.ts, straggler scan) writes back. A sign-out wipe loses it.
 */
export async function strandedVersionsHere(
  supabase: SupabaseClient,
  auth: { pubkey: string; encryptionKey: Uint8Array },
): Promise<boolean> {
  const { readLastNotesSyncMode } = await import('./ownStorageVersionListState');
  if ((await readLastNotesSyncMode()) !== 'storage') return false;
  // The record read now, not the choice this device still holds: a stale device is exactly one whose choice is old.
  const use = await import('./ownStorageUse');
  use.resetOwnStorage(auth.pubkey);
  const at = await use.notesStore(auth.pubkey, { supabase, key: () => auth.encryptionKey });
  // Still in the storage, reached or not: every version is where the record says.
  if (at.where === 'storage') return false;
  return at.where === 'server' || at.why === 'no-answer' || at.why === 'unreadable';
}

/** After a phrase change has signed in: the settings object the change replaced goes on the removal queue (8.6, S12). */
export async function queueReplacedSettingsObject(supabase: SupabaseClient, accountId: string, observedNonce: string | null | undefined): Promise<void> {
  if (!observedNonce) return;
  try {
    const mod = await import('./ownStorageNotes');
    const oldName = mod.settingsName(accountId, observedNonce);
    if (oldName) await mod.queueNames(supabase, accountId, [oldName], 'settings').catch(() => {});
  } catch {
    /* best effort; the folder sweep collects a superseded settings object no one queued */
  }
}

// ── Restore from my storage (8.2 S6) ─────────────────────────────────

/** What `createLocalVault` is told of a vault a restore filled: the account whose folder the restore opened. */
export type RestoredVault = { accountId: string };

/** The account a restore filled this device for, when `createLocalVault` was told of one. */
export function restoredVaultOf(opts: { restored?: RestoredVault } | undefined): RestoredVault | null {
  const accountId = opts?.restored?.accountId;
  return typeof accountId === 'string' && HEX32_KEY.test(accountId) ? { accountId } : null;
}

const restoredAad = (signingPubkey: string) => localAad('restored-vault', signingPubkey);

/** `accountId`'s folder vouched for this phrase, whose own key differs: seal
 * that under the phrase's local key so only it reopens the vault offline. It
 * shares the identity record's slot under another AAD: sign-in still asks our
 * server, a sign-in's record replaces it, and every wipe takes it. Throws
 * when it cannot keep it: an unreopenable vault is not open. */
export async function keepRestoredIdentity(seed: Uint8Array, signingPubkey: string, accountId: string): Promise<void> {
  if (accountId === signingPubkey) return;
  const key = deriveLocalDataKey(seed);
  try {
    const { ciphertext, nonce } = encryptJsonAad({ restoredFor: accountId, signingPubkey }, key, restoredAad(signingPubkey));
    await db.kv.put({ key: IDENTITY_BINDING_KEY, value: JSON.stringify({ n: bytesToBase64(nonce), ct: bytesToBase64(ciphertext) }) });
  } finally {
    key.fill(0);
  }
}

/**
 * The identity a restored local vault opens with, offline: the account its
 * restore opened, for the phrase that restored it. Null without such a
 * record, for another phrase, and once the vault is no local-only vault of
 * that account any more (a sign-in then holds the server's answer).
 */
export async function restoredIdentityHere(
  seed: Uint8Array,
  signingPubkey: string,
): Promise<{ accountId: string; signingPubkey: string; epoch: number } | null> {
  let raw: unknown;
  let owner: unknown;
  try {
    raw = (await db.kv.get(IDENTITY_BINDING_KEY))?.value;
    owner = (await db.kv.get(LOCAL_ONLY_OWNER_KEY))?.value;
  } catch {
    return null;
  }
  if (typeof raw !== 'string') return null;
  const key = deriveLocalDataKey(seed);
  try {
    const { n, ct } = JSON.parse(raw) as { n?: unknown; ct?: unknown };
    if (typeof n !== 'string' || typeof ct !== 'string') return null;
    const rec = decryptJsonAad<{ restoredFor?: unknown; signingPubkey?: unknown }>(base64ToBytes(ct), base64ToBytes(n), key, restoredAad(signingPubkey));
    const accountId = rec.restoredFor;
    if (rec.signingPubkey !== signingPubkey || typeof accountId !== 'string' || !HEX32_KEY.test(accountId) || accountId === signingPubkey) return null;
    return owner === accountId ? { accountId, signingPubkey, epoch: 1 } : null;
  } catch {
    return null;
  } finally {
    key.fill(0);
  }
}

/**
 * A resolver fallback to "the phrase is its own account" over a restored vault
 * of another account must end the sign-in, or it would wipe the restored notes
 * (auth.tsx). `gone`: our server clearly knows no account for this phrase;
 * `unanswered`: no clear answer; null: no restore built this vault.
 */
export async function restoredSignInEnds(
  supabase: SupabaseClient,
  seed: Uint8Array,
  signingPubkey: string,
  signingPrivateKey: Uint8Array,
): Promise<'gone' | 'unanswered' | null> {
  if ((await restoredIdentityHere(seed, signingPubkey)) === null) return null;
  // identity.ts imports this module, so it is loaded here, when asked. It
  // does not remember a "no such key" answer, so the question is asked again.
  const { resolveSigningKey } = await import('./identity');
  const answer = await resolveSigningKey(supabase, signingPubkey, signingPrivateKey);
  return answer?.status === 'unknown' ? 'gone' : 'unanswered';
}
