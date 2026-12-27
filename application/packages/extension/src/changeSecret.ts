/**
 * A new PIN or passcode, while the vault is open: the server checks the current
 * proof (same 10 tries as an unlock) and stores the new checker. The new salt
 * is saved as pending first, for a lost answer: unlock (logins.ts) tries it once.
 */
import { browser } from 'wxt/browser';
import { base64ToBytes, bytesToBase64, bytesToHex } from '@notes/shared';
import { unlockChecker, UNLOCK_SALT_BYTES } from '@notes/shared/extension';
import { call } from './api';
import { forgetBiometric } from './biometric';
import { forgetLocal, readConnection, updateSecret, settlePending, type Connection, type SecretKind } from './connection';
import { lockLogins, SESSION_KEY } from './logins';
import { deriveProof } from './proof';

export type ChangeResult =
  /** `proof` of the new secret, for a fingerprint set up again. */
  | { kind: 'ok'; connection: Connection; proof: Uint8Array }
  | { kind: 'wrong'; left: number }
  | { kind: 'locked' }
  | { kind: 'disconnected' }
  | { kind: 'offline' }
  | { kind: 'failed' };

export async function changeSecret(current: string, next: { value: string; kind: SecretKind }): Promise<ChangeResult> {
  const connection = await readConnection();
  const open = (await browser.storage.session.get(SESSION_KEY))[SESSION_KEY] as { ticket?: string } | undefined;
  if (!connection?.logins || !connection.salt) return { kind: 'failed' };
  if (!open?.ticket) return { kind: 'locked' };
  const salt = crypto.getRandomValues(new Uint8Array(UNLOCK_SALT_BYTES));
  const proof = await deriveProof(current, base64ToBytes(connection.salt));
  const newProof = await deriveProof(next.value, salt);
  const pending = await updateSecret(connection, { pendingSalt: bytesToBase64(salt), pendingKind: next.kind });
  if (!pending) return { kind: 'disconnected' };
  const answer = await call('extension-logins', {
    action: 'change_secret', token: connection.token, ticket: open.ticket,
    proof: bytesToHex(proof), checker: unlockChecker(newProof),
  });
  if (!answer.ok) {
    if (answer.status === 0) return { kind: 'offline' };
    // The server checked nothing new in: back to what this browser held
    // before the call, so an earlier change whose answer was lost keeps
    // its pending salt.
    if (answer.error === 'wrong' || answer.error === 'locked') {
      const { pendingSalt, pendingKind } = connection;
      await updateSecret(pending, pendingSalt ? { pendingSalt, pendingKind } : {});
    }
    if (answer.error === 'wrong') return { kind: 'wrong', left: Number(answer.body.left) || 0 };
    if (answer.error === 'locked') {
      await lockLogins(open.ticket);
      return { kind: 'locked' };
    }
    if (answer.error === 'disconnected' || answer.error === 'not_connected') {
      await forgetLocal(connection);
      return { kind: 'disconnected' };
    }
    return { kind: 'failed' };
  }
  if (answer.body.ok !== true) return { kind: 'failed' };
  const changed = await settlePending(pending, true, forgetBiometric);
  if (!changed) return { kind: 'disconnected' };
  return { kind: 'ok', connection: changed, proof: newProof };
}
