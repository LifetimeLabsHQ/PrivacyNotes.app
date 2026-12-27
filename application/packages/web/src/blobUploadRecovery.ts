/** Recovering an upload whose response was lost. Uploads are create-only: a
 * 409 means an earlier attempt of ours landed, and treating it as transient
 * would re-send the whole blob on every boot. Settle by comparing decrypted
 * plaintext (a fresh nonce makes bytes differ) and a server recount.
 */
import type { EntityTable } from 'dexie';

/** Byte-for-byte, in constant-ish time. Lengths differ far more often. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * True when Storage refused a create-only upload because the object is
 * already there. Matched on the 409 status first, because that is the part of
 * the contract that does not change with wording; the message forms are the
 * fallback for a client or gateway that drops the status.
 */
export function isAlreadyExists(error: { message?: string; statusCode?: string | number } | null): boolean {
  if (!error) return false;
  if (String(error.statusCode ?? '') === '409') return true;
  const msg = error.message ?? '';
  return /already exists|duplicate/i.test(msg);
}

/** Removing a just-uploaded object races a second instance settling the same
 * uuid: a remove landing between the settle's proof and its clear leaves a
 * row reading uploaded over a gone object. So the remover claims the row in
 * one transaction while it reads pending, and the settle skips a row claimed
 * since its attempt began (less one remove request). Older claims are history.
 */
type PendingRow = { hash: string; uuid: string; pendingUpload?: number; removingAt?: number };

/** How long one remove request can take between its claim and its landing. */
const REMOVAL_CLAIM_MS = 10 * 60 * 1000;

type PendingTable<T extends PendingRow> = EntityTable<T, 'hash'>;

/** Claim the row for the removal of this instance's own upload; false when
 *  the row no longer reads pending. A remover suspended past half the window
 *  (a frozen tab) checks again and gives up when its claim is gone, replaced
 *  or too old: an uncounted object is the server recount's to correct, a
 *  removal under a settled row loses the object. */
export async function claimRemoval<T extends PendingRow>(table: PendingTable<T>, uuid: string, stopped?: () => boolean): Promise<boolean> {
  const claim = Date.now();
  const claimed = await table.db.transaction('rw', table, async () => {
    const row = await table.where('uuid').equals(uuid).first();
    if (stopped?.() || row?.pendingUpload !== 1) return false;
    await table.where('uuid').equals(uuid).modify((obj) => {
      if (stopped?.()) return false;
      obj.removingAt = claim;
    });
    return true;
  });
  if (!claimed || stopped?.()) return false;
  const row = await table.where('uuid').equals(uuid).first();
  return row?.pendingUpload === 1 && row.removingAt === claim && Date.now() - claim < REMOVAL_CLAIM_MS / 2;
}

/** Write the settle's clear for an attempt that began at `attemptAt`, unless
 *  a removal was claimed since. */
export function settleUnlessClaimed<T extends PendingRow>(
  table: PendingTable<T>,
  uuid: string,
  attemptAt: number,
  patch: Partial<T>,
  stopped?: () => boolean,
): Promise<boolean> {
  return table.db.transaction('rw', table, async () => {
    const row = await table.where('uuid').equals(uuid).first();
    if (!row || stopped?.()) return false;
    if (row.removingAt !== undefined && row.removingAt >= attemptAt - REMOVAL_CLAIM_MS) return false;
    const { removingAt: _claim, ...rest } = row;
    await table.put({ ...rest, ...patch } as T);
    return true;
  });
}

/** A field change that applies only while the row still reads pending: the
 *  refusal and quota branches after an upload must not mark a row another
 *  instance settled meanwhile. */
export async function markIfPending<T extends PendingRow>(table: PendingTable<T>, uuid: string, patch: Partial<T>, stopped?: () => boolean): Promise<void> {
  await table.where('uuid').equals(uuid).and((r) => r.pendingUpload === 1).modify((obj) => {
    if (stopped?.()) return false;
    Object.assign(obj, patch);
  });
}
