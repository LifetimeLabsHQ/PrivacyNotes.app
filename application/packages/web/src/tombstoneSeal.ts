/**
 * A tombstone needs only a session, so the deleting device seals it with the
 * sync key (tag bound to account and note id). The server never checks it;
 * every device does before deleting its own copy (settleTombstones, sync.ts).
 */
import { base64ToBytes, bytesToBase64, decryptBytesAad, encryptBytesAad } from '@notes/shared';
import { openWithRing } from './keyRing';

/** What a pulled tombstone's seal says. `none` is a delete from an app
 *  before 0130 or from a session without the key; the guard decides it. */
export type SealVerdict = 'valid' | 'bad' | 'none';

const EMPTY = new Uint8Array(0);
const SHAPE = /^[A-Za-z0-9+/]{32}\.[A-Za-z0-9+/]{22}==$/;

function aad(pubkey: string, id: string): string {
  return `privacynotes:tombstone:v1:${pubkey}:${id.toLowerCase()}`;
}

/** The seal this device puts on its delete of note `id`. */
export function sealTombstone(pubkey: string, id: string, key: Uint8Array): string {
  const { ciphertext, nonce } = encryptBytesAad(EMPTY, key, aad(pubkey, id));
  return `${bytesToBase64(nonce)}.${bytesToBase64(ciphertext)}`;
}

/**
 * Check a pulled seal with every key this device holds (the current one, then
 * the ring of an earlier phrase). A seal no key opens is bad: a device whose
 * session predates a phrase change writes nothing. `changedAt` (ms, the server
 * `changed_at`): a seal under a replaced phrase's key after it is bad too.
 */
export function checkTombstoneSeal(seal: unknown, pubkey: string, id: string, key: Uint8Array, changedAt?: number): SealVerdict {
  if (seal === null || seal === undefined || seal === '') return 'none';
  if (typeof seal !== 'string' || !SHAPE.test(seal)) return 'bad';
  const [nonce, tag] = seal.split('.') as [string, string];
  try {
    openWithRing('sync', key, (k) => decryptBytesAad(base64ToBytes(tag), base64ToBytes(nonce), k, aad(pubkey, id)), undefined, changedAt);
    return 'valid';
  } catch {
    return 'bad';
  }
}
