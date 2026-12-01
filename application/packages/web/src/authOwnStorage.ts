/**
 * Step 3 of own storage (docs/contrib/own-storage.md section 8), the steps of
 * auth.tsx's sign-out and phrase change that touch the storage. Each holds the
 * literal `import.meta.env.DEV` itself, so a release build drops their bodies,
 * and auth.tsx's functions that tests lift as plain functions hold none.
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
  return false;
}

/** Step 3, a developer build only: publish that list now, when the account's notes are in its storage. */
export async function flushVersionListHere(
  supabase: SupabaseClient,
  auth: { pubkey: string; encryptionKey: Uint8Array; deviceId: string },
  /** False once the wipe has begun: a publish that answers later records nothing on this device. */
  stillCurrent?: () => boolean,
): Promise<void> {
  const vl = await import('./ownStorageVersionList');
  if (!(await vl.hasPendingVersionList())) return;
  const { notesStore } = await import('./ownStorageUse');
  const at = await notesStore(auth.pubkey, { supabase, key: () => auth.encryptionKey });
  if (at.where !== 'storage') return;
  await vl.publishVersionListIfDue({
    supabase,
    pubkey: auth.pubkey,
    deviceId: auth.deviceId,
    encryptionKey: auth.encryptionKey,
    objects: at.objects,
    force: true,
    ...(stillCurrent ? { stillCurrent } : {}),
  });
}

/**
 * Step 3, a developer build only (PR 7a, review focus 6): this device last
 * synced its notes into the account's own storage, and the notes are on our
 * server again, or it is not known where they are (a move back this device
 * did not see, a record removed since). A version it saved into the storage
 * meanwhile is named by a row no device reads any more, and this device's
 * clean copy may be the only one: only a whole pass, with its pull, finds
 * such a row and writes it back from that copy (sync.ts, the straggler
 * scan). A sign-out's push-only pass does not, and its wipe would take the
 * copy. True until a whole pass has accounted for every such row.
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
  return false;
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

/** A developer build only: the account a restore filled this device for, when `createLocalVault` was told of one. */
export function restoredVaultOf(opts: { restored?: RestoredVault } | undefined): RestoredVault | null {
  const accountId = opts?.restored?.accountId;
  return typeof accountId === 'string' && HEX32_KEY.test(accountId) ? { accountId } : null;
  return null;
}

const restoredAad = (signingPubkey: string) => localAad('restored-vault', signingPubkey);

/**
 * A restore opened the folder of `accountId` with a phrase whose own key is
 * another one: the account changed its phrase, and a list sealed with this
 * phrase's key under that folder's name says the phrase is the account's.
 * The device keeps that, sealed under the phrase's local key, so only this
 * phrase opens the local vault again at the next start (`restoredIdentityHere`).
 *
 * It sits in the slot of the identity record (identity.ts) under another
 * AAD: the record's reader does not open it, so a sign-in still asks our
 * server which account the phrase signs for; the record a sign-in then
 * writes replaces it, and every wipe takes the slot. Throws when the device
 * cannot keep it: a vault that would not open again is not called open.
 */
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
  return null;
}

/**
 * A sign-in for which the resolver fell back to "the phrase is its own
 * account", on a device that holds a restored local vault of another account
 * id for this phrase: it must end, or it would take the restored notes for
 * another account's and wipe them (auth.tsx). `gone`: our server answered,
 * and clearly knows no account for this phrase, so the account no longer
 * exists with us and the sign-in says so. `unanswered`: it gave no answer,
 * or none that says so. Null when no restore built this vault.
 *
 * The answer is the one the resolver just got where identity.ts remembers it
 * (an answer to the signed question); a "no such key" to the first question
 * is not remembered there, so it is asked once more, with the same answer.
 */
export async function restoredSignInEnds(
  supabase: SupabaseClient,
  seed: Uint8Array,
  signingPubkey: string,
  signingPrivateKey: Uint8Array,
): Promise<'gone' | 'unanswered' | null> {
  if ((await restoredIdentityHere(seed, signingPubkey)) === null) return null;
  // identity.ts imports this module, so it is loaded here, when asked.
  const { resolveSigningKey } = await import('./identity');
  const answer = await resolveSigningKey(supabase, signingPubkey, signingPrivateKey);
  return answer?.status === 'unknown' ? 'gone' : 'unanswered';
  return null;
}
