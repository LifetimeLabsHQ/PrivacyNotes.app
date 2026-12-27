/**
 * Shared sealing, queuing, sanitization, and pending-store commit helpers
 * used by `save.ts` and `saveCustom.ts`.
 */
import {
  parseInboxNewFolder,
  type InboxKind,
  type InboxNewFolder,
} from '@notes/shared/extension';
import { sameConnection, withPromotion } from './accountStore';
import { readConnection, sealRow, type Connection } from './connection';
import { loginsKey } from './logins';
import { withPendingStore, type PendingEdit, type PendingFollowUp } from './pending';
import { lookupResolvedPending, rememberResolvedPending } from './pendingFollowUp';
import { enqueue, flush, queuedIds, type Queued } from './queue';

export const PLACEHOLDER_ITEM_ID = '00000000-0000-4000-8000-000000000000';

export const ROW_MAX = 1572864;

export type SaveResult =
  /** `tooLong`: the page did not fit one row and was saved as a bookmark. */
  | { state: 'sent' | 'queued'; failedPictures: number; tooLong?: boolean }
  | { state: 'tooLong' | 'full' | 'notConnected' | 'notAllowed' | 'revoked' | 'failed' };

/** `unknown`: a row that must reach the server now got no answer in its
 *  time, so the server may have taken it (`postNow`). */
export type LoginEditResult =
  | { state: 'sent' | 'queued' }
  | { state: 'tooLong' | 'invalid' | 'full' | 'notConnected' | 'notAllowed' | 'revoked' | 'failed' | 'unknown' };

export interface Promotion {
  row: string;
  connection: Connection;
  item: string;
}

export async function savePendingRowEdit(
  pendingRow: string,
  patch: PendingFollowUp,
): Promise<{ done: LoginEditResult } | { resolved: string }> {
  const connection = await readConnection();
  if (!connection) return { done: { state: 'notConnected' } };
  if (!connection.logins) return { done: { state: 'notAllowed' } };
  return withPromotion(() => withPendingStore(async ({ updatePendingFollowUp }) => {
    const key = await loginsKey();
    if (!key || key.account !== connection.account || !sameConnection(await readConnection(), connection)) return { done: { state: 'failed' } };
    if (await updatePendingFollowUp(pendingRow, patch, key.p, key.tag, key.account)) {
      const queued = await queuedIds();
      return { done: { state: queued.has(pendingRow) ? 'queued' : 'sent' } };
    }
    const resolved = await lookupResolvedPending(pendingRow);
    return resolved ? { resolved } : { done: { state: 'failed' } };
  }));
}

export async function commitPendingEdit(
  entry: PendingEdit | null,
  promotion: Promotion | undefined,
  connection: Connection,
): Promise<void> {
  await withPendingStore(async ({ replacePendingRow, addPending }) => {
    const key = await loginsKey();
    if (!key || key.account !== connection.account || !sameConnection(await readConnection(), connection)) return;
    if (promotion) {
      if (!await replacePendingRow(promotion.row, entry, key.p, key.tag, key.account, promotion.item)) return;
      await rememberResolvedPending([{ row: promotion.row, item: promotion.item }]);
    } else if (entry) await addPending(entry, key.p, key.tag, key.account);
  });
}

export function seal(connection: Connection, kind: InboxKind, id: string, plain: Uint8Array): Queued {
  return {
    id, kind, group: id, account: connection.account, tokenId: connection.tokenId,
    payload: sealRow(connection, kind, id, plain),
  };
}

export const sanitizeTags = (tags?: string[]): string[] | undefined => {
  if (!tags?.length) return undefined;
  const clean = [...new Set(tags.map((t) => t.replace(/^#+/, '').trim().slice(0, 200)).filter(Boolean))].slice(0, 20);
  return clean.length ? clean : undefined;
};

export const sanitizeFolder = (folder?: string): string | undefined =>
  folder && folder.length <= 200 ? folder : undefined;

export const sanitizeNewFolder = (nf?: InboxNewFolder): InboxNewFolder | undefined => {
  const parsed = parseInboxNewFolder(nf);
  return parsed ?? undefined;
};

export async function sendRows(rows: Queued[], group: string, preferred?: Queued): Promise<'sent' | 'queued' | 'full' | 'revoked' | 'failed'> {
  if (!(await enqueue(rows, undefined, preferred))) {
    const current = await readConnection();
    return current && rows[0]?.tokenId === current.tokenId && rows[0]?.account === current.account ? 'full' : 'revoked';
  }
  const result = await flush().catch(() => null);
  if (!result) return 'queued';
  if (result.revoked) return 'revoked';
  if (result.dropped.includes(group)) return 'failed';
  return result.sent.includes(group) ? 'sent' : 'queued';
}
