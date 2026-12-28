/**
 * One server row of the phrase-change pass (reencryptPass.ts), opened with
 * the key ring and sealed again under the current key: same plaintext bytes,
 * a fresh nonce. Pure: no state, and no key kept past the call.
 */
import { NOTE_BIND_REQUIRED_FROM, base64ToBytes, bindStamp, bytesToBase64, checkNoteBind, decryptBlob, encryptBlob } from '@notes/shared';
import { epochOf, holdsEpoch, holdsEveryEpoch, openWithRingAt } from './keyRing';
import { NOTE_MAX_STORED_BYTES } from './sync';

/** The plaintext bytes of a server ciphertext (no associated data, as
 *  encryptNote and encryptJson write it), and the epoch whose key opened
 *  them. The same bytes under the current key have the same length. */
function reopenRow(ciphertext: string | Uint8Array, nonce: string, key: Uint8Array, declared: number, writtenAt?: number): { value: Uint8Array; epoch: number } {
  const n = base64ToBytes(nonce);
  const ct = typeof ciphertext === 'string' ? base64ToBytes(ciphertext) : ciphertext;
  const combined = new Uint8Array(n.length + ct.length);
  combined.set(n, 0);
  combined.set(ct, n.length);
  return openWithRingAt('sync', key, (k) => decryptBlob(combined, k), declared, writtenAt);
}

function sealRow(plain: Uint8Array, key: Uint8Array): { ciphertext: string; nonce: string } {
  const combined = encryptBlob(plain, key);
  return { nonce: bytesToBase64(combined.slice(0, 24)), ciphertext: bytesToBase64(combined.slice(24)) };
}

export type Table = 'notes' | 'note_versions';
/** `changed_at`: a note's server change time. A replaced key's note changed
 *  after the phrase change is never written again under the current key,
 *  which would make it every device's (beta #205 item 2). */
export type ServerRow = {
  id: string;
  /** Null for a note in the person's own storage (0187), whose version is the object its nonce names. */
  ciphertext: string | null;
  nonce: string;
  key_epoch?: number;
  changed_at?: string;
  updated_at?: string;
  in_storage?: boolean;
};

const utf8In = new TextDecoder();
const utf8Out = new TextEncoder();

/**
 * A live note's payload with no row binding gets one as it is written again:
 * the write moves the row's server change time, and past the switch a row
 * changed with no binding is refused (`NOTE_BIND_REQUIRED_FROM`). The stamp is
 * the row's own `updated_at`, which the write keeps (the update is guarded on
 * it). A payload that has one, or a row already past the switch, is left as
 * it is.
 */
/** A legacy note the binding would take over the ceiling, past the switch. */
class TooLargeToBind extends Error {}

function withNoteBind(plain: Uint8Array, row: ServerRow): Uint8Array {
  if (row.updated_at === undefined) return plain;
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8In.decode(plain));
  } catch {
    return plain;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || 'bind' in parsed) return plain;
  if (checkNoteBind(undefined, { id: row.id, kind: 'note' }, row.changed_at) !== 'legacy') return plain;
  const bind = { id: row.id.toLowerCase(), kind: 'note', at: bindStamp(row.updated_at) };
  const bound = utf8Out.encode(JSON.stringify({ ...(parsed as Record<string, unknown>), bind }));
  // A note the binding would take over the server's 1 MB ceiling stays as it
  // is (a residual: payload-row-binding.md, section 13), and past the switch
  // it is not written at all: written unbound, its new change time would
  // have every device refuse it.
  if (4 * Math.ceil((bound.length + 16) / 3) <= NOTE_MAX_STORED_BYTES) return bound;
  if (NOTE_BIND_REQUIRED_FROM !== null) throw new TooLargeToBind();
  return plain;
}

/**
 * One row, encrypted again, or why not: 'left' (its epoch's key has not
 * arrived, or no key opens it while one may still arrive) or 'damaged' (no
 * key opens it and this device holds every epoch's, so nothing can).
 */
export function rewrite(row: ServerRow, key: Uint8Array, table: Table, stored?: Uint8Array): { ciphertext: string; nonce: string } | 'left' | 'damaged' {
  // Move Back can still restore this version. There are no bytes here to authenticate.
  if (row.in_storage && row.ciphertext === null && !stored) return 'left';
  const declared = epochOf(row.key_epoch);
  if (!holdsEpoch(declared)) return 'left';
  try {
    const writtenAt = row.changed_at ? Date.parse(row.changed_at) : undefined;
    const plain = reopenRow(stored ?? row.ciphertext ?? '', row.nonce, key, declared, writtenAt).value;
    return sealRow(table === 'notes' ? withNoteBind(plain, row) : plain, key);
  } catch (err) {
    if (err instanceof TooLargeToBind) return 'left';
    return holdsEveryEpoch() ? 'damaged' : 'left';
  }
}
