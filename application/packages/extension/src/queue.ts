/**
 * Sealed rows waiting to be sent. A clip is sealed before it is queued, so
 * the queue holds ciphertext only. Pictures are queued before their clip and
 * sent in order; a refusal the function names as final drops the clip's
 * rows, a revoked token disconnects this browser, and every other answer
 * (offline, busy, full, or a page from something in front of the function)
 * keeps the row and stops the send until the next try. The badge shows how
 * many clips wait.
 */
import { browser } from 'wxt/browser';
import { belongs, bindQueue, groups, QUEUE_KEY, readQueue, refreshQueueBadge, sameConnection, schedule, withAccountStore } from './accountStore';
import { showMark } from './badge';
import type { InboxKind } from '@notes/shared/extension';
import { call, type Answer } from './api';
import { forgetLocal, readConnection, type Connection } from './connection';
import { withPendingStore } from './pending';

export interface Queued {
  /** Absent on older installations until their next queue write. */
  account?: string;
  tokenId?: string;
  id: string;
  kind: InboxKind;
  payload: string;
  /** The clip this row belongs to: its own id for a clip or a login. */
  group: string;
  /** When the row was queued (this browser's clock); `enqueue` sets it. A
   *  `loginedit` row brings its own, the `queuedAt` sealed inside it, which a
   *  copy of this storage cannot change (beta #140 item 1). */
  at?: number;
  /** A `loginedit` row: the server's time (ms, its `Date` header) known
   *  before the row was queued, sent with every post so clip-inbox refuses
   *  the row once that is 80 days past on its own clock (beta #129). */
  since?: number;
}

export { FLUSH_ALARM, QUEUE_KEY } from './accountStore';
const MAX_GROUPS = 50;
const MAX_BYTES = 8_000_000;
// The server answers `ok` to a repeat of a settled vault edit for 90 days
// (migration 0132 / 0183), so a repeat must never outlive that memory. A row with
// `since` is counted on the server's clock: clip-inbox refuses it 80 days
// after `since` (`too_old`), and the refusal drops it, whatever this
// browser's clock says (beta #129). A row without one (queued before the
// copy's first pull ended, with an expired clock, or by an older build) falls back to this
// browser's clock: dropped when 80 days older than its `at`, and dropped
// with no `at` at all. That fallback still trusts two readings of this
// browser's clock.
export const LOGINEDIT_MAX_AGE_MS = 80 * 24 * 60 * 60 * 1000;
const EDIT_KINDS: ReadonlySet<InboxKind> = new Set(['loginedit', 'logineditplus', 'cardedit', 'sshedit', 'identityedit', 'customedit']);
const TRACKED_KINDS: ReadonlySet<InboxKind> = new Set(['login', 'loginplus', 'card', 'ssh', 'identity', 'custom', 'loginedit', 'logineditplus', 'cardedit', 'sshedit', 'identityedit', 'customedit']);

async function activeQueue(): Promise<Queued[]> {
  const connection = await readConnection();
  return connection ? (await readQueue()).filter((r) => belongs(r, connection)) : [];
}

let generation = 0;

function update(connection: Connection, change: (items: Queued[]) => Queued[] | null, dropped?: string): Promise<boolean> {
  return withPendingStore(async ({ markPendingDropped }) => {
    if (!sameConnection(await readConnection(), connection)) return false;
    const rows = await readQueue();
    const next = change(rows.filter((r) => belongs(r, connection)));
    if (!next) return false;
    const items = bindQueue(next, connection);
    const other = rows.filter((r) => !belongs(r, connection));
    await browser.storage.local.set({ [QUEUE_KEY]: [...other, ...items] });
    if (dropped) await markPendingDropped(dropped).catch(() => undefined);
    await schedule(items).catch(() => undefined);
    return true;
  });
}

/** The ids of the rows that wait, unsent. */
export async function queuedIds(): Promise<Set<string>> {
  return new Set((await activeQueue()).map((r) => r.id));
}

/** Add the rows of one clip, or refuse when the queue is full. The byte limit
 *  holds while other clips wait: an empty queue takes one clip of any size,
 *  so a clip with 10 MB of pictures (about 14 MB sealed) is still sent. */
export async function enqueue(rows: Queued[], now = Date.now(), preferred?: Queued): Promise<boolean> {
  const connection = await readConnection();
  if (!connection || !rows.every((r) => r.kind !== 'spacefill' && belongs(r, connection))) return false;
  const added = await update(connection, (items) => {
    const next = [...items, ...rows.map((r) => ({ ...r, at: r.at ?? now }))];
    const bytes = next.reduce((n, r) => n + r.payload.length, 0);
    if (groups(next) > MAX_GROUPS || (items.length > 0 && bytes > MAX_BYTES)) return null;
    if (preferred) {
      const index = next.findIndex((r, i) => i >= items.length && r.id === preferred.id);
      const original = next[index];
      // Check both versions under the same lock so links cannot cost a save.
      if (original && (items.length === 0 || bytes - original.payload.length + preferred.payload.length <= MAX_BYTES)) {
        next[index] = { ...original, payload: preferred.payload };
      }
    }
    return next;
  });
  if (added) {
    generation++;
    await refreshBadge();
  }
  return added;
}

async function refreshBadge(): Promise<void> {
  await refreshQueueBadge(readConnection);
}

/** A short mark on the icon: a tick for saved, ! for a problem. */
export async function flashBadge(mark: 'saved' | 'problem'): Promise<void> {
  await showMark(mark, refreshBadge).catch(() => undefined);
}

/** The refusals of clip-inbox that the same row can never pass, each only
 *  as the code in the function's JSON body: an answer with none of these is
 *  not the function's word on the row and drops nothing. */
const FINAL_REFUSALS = new Set(['invalid_body', 'invalid_json', 'too_large', 'bad_kind', 'id_taken', 'not_allowed', 'too_old']);

/** Every code clip-inbox itself answers with, besides `ok`: a refusal, or
 *  its own `internal` when the database refused the post. */
const CLIP_INBOX_CODES = new Set([...FINAL_REFUSALS, 'not_connected', 'rate_limited', 'inbox_full', 'method_not_allowed', 'internal']);

export type FlushResult = { sent: string[]; dropped: string[]; left: number; revoked: boolean };

/** When the server accepted a row, on its own clock, for the rows this
 *  worker sent (the pending store compares it with `changed_at`). */
const accepted = new Map<string, number>();
export function acceptedAt(id: string): number | undefined {
  return accepted.get(id);
}

let flushing: Promise<FlushResult> | null = null;
let sendingFor: Connection | null = null;

/** Send what waits, in order. One flush at a time. */
export async function flush(now = Date.now): Promise<FlushResult> {
  const connection = await readConnection();
  if (!connection) return { sent: [], dropped: [], left: 0, revoked: false };
  while (flushing && !sameConnection(sendingFor, connection)) await flushing.catch(() => undefined);
  sendingFor = connection;
  flushing ??= (async () => {
    try {
      const result = await flushOnce(connection, now);
      while (result.generation !== generation && !result.revoked) {
        const more = await flushOnce(connection, now);
        result.sent.push(...more.sent);
        result.dropped.push(...more.dropped);
        result.left = more.left;
        result.revoked = more.revoked;
        result.generation = more.generation;
      }
      const { sent, dropped, left, revoked } = result;
      return { sent, dropped, left, revoked };
    } finally {
      flushing = null;
      sendingFor = null;
    }
  })();
  return flushing;
}

/** The row is in the inbox: clip-inbox's own `{ ok: true }`. A 2xx with any
 *  other body (a block page from a network in front of the server) is not
 *  the function's answer, so the row is not counted as sent. */
function landed(answer: Answer): answer is Extract<Answer, { ok: true }> {
  return answer.ok && answer.body.ok === true;
}

/** The same row for the group: drops the clip's rows, and an edit the
 *  pending store shows leaves it. */
async function drop(connection: Connection, group: string, dropped: string[]): Promise<void> {
  if (!(await update(connection, (items) => items.filter((r) => r.group !== group), group))) return;
  dropped.push(group);
  await flashBadge('problem');
}

async function flushOnce(connection: Connection, now: () => number): Promise<FlushResult & { generation: number }> {
  let seen = generation;
  const sent: string[] = [];
  const dropped: string[] = [];
  // A `tabs` row the day limit refused (it counts as 200 rows, migration 0203)
  // waits without holding up the rows behind it, and every other `tabs` row
  // waits unsent with it until the next flush.
  let skipTabs = false;
  for (;;) {
    seen = generation;
    const item = (await readQueue()).find((r) => belongs(r, connection) && !(skipTabs && r.kind === 'tabs'));
    if (!item || !sameConnection(await readConnection(), connection)) break;
    // A persisted row cannot prove that its Space grant and unlock are still current.
    if (item.kind === 'spacefill') {
      await update(connection, items => items.filter(r => r.kind !== 'spacefill'));
      continue;
    }
    if (EDIT_KINDS.has(item.kind) && item.since === undefined && (item.at === undefined || now() - item.at > LOGINEDIT_MAX_AGE_MS)) {
      await drop(connection, item.group, dropped);
      continue;
    }
    const answer = await call('clip-inbox', { token: connection.token, id: item.id, kind: item.kind, payload: item.payload, ...(item.since === undefined ? {} : { since: item.since }) });
    if (landed(answer)) {
      sent.push(item.id);
      if (answer.serverTime && TRACKED_KINDS.has(item.kind)) accepted.set(item.id, answer.serverTime);
      await update(connection, (items) => items.filter((r) => r.id !== item.id));
      continue;
    }
    if (!sameConnection(await readConnection(), connection)) break;
    if (!answer.ok && answer.error === 'not_connected') {
      if (!await forgetLocal(connection)) break;
      await flashBadge('problem');
      return { sent, dropped, left: 0, revoked: true, generation: seen };
    }
    // Offline, rate limited, full, down, or an answer the function did not
    // write: the row waits for the next try.
    const code = answer.body.error;
    if (code === 'rate_limited' && item.kind === 'tabs') {
      skipTabs = true;
      continue;
    }
    if (typeof code !== 'string' || !FINAL_REFUSALS.has(code)) break;
    // A refusal that can never pass.
    await drop(connection, item.group, dropped);
  }
  const left = await withAccountStore(async () => {
    const items = await activeQueue();
    await schedule(items).catch(() => undefined);
    return groups(items);
  });
  await refreshQueueBadge(readConnection, left);
  return { sent, dropped, left, revoked: false, generation: seen };
}

/** What a send that must reach the server now came to. `unknown`: no
 *  answer from the function came in its time (offline to the end, a request
 *  cancelled at the limit, or an answer without one of its codes), so the
 *  server may have taken the row (beta #125, #198 item 4); `failed`: the
 *  function answered with its own code and did not take it. */
export type PostNowResult = 'sent' | 'revoked' | 'failed' | 'unknown';

/**
 * Wait for the current flush without ever queuing this row. A site passkey
 * may reach the page only after server acceptance (P24). Retry it offline
 * until the deadline, then report uncertain delivery as `unknown` because
 * the server may already have taken it. A Space grant gets one attempt.
 */
export async function postNow(row: Queued, limitMs = 10_000, current?: () => Promise<boolean>): Promise<PostNowResult> {
  const connection = await readConnection();
  if (!connection || !belongs(row, connection)) return 'failed';
  const until = Date.now() + limitMs;
  await flushing?.catch(() => undefined);
  const gaveUp = new AbortController();
  const timeUp = new Promise<'unknown'>((resolve) => setTimeout(() => {
    gaveUp.abort();
    resolve('unknown');
  }, limitMs));
  const send = async (): Promise<PostNowResult> => {
    for (;;) {
      if (!sameConnection(await readConnection(), connection) ||
          (row.kind === 'spacefill' && !await current?.()) || gaveUp.signal.aborted) return 'failed';
      const answer = await call('clip-inbox', { token: connection.token, id: row.id, kind: row.kind, payload: row.payload }, gaveUp.signal);
      // A Space grant is for one online attempt under the same unlock (extensionSpaces.test.ts).
      if (row.kind === 'spacefill') return landed(answer) && await current?.() ? 'sent' : 'failed';
      if (landed(answer)) {
        if (answer.serverTime) accepted.set(row.id, answer.serverTime);
        return 'sent';
      }
      if (!answer.ok && answer.error === 'not_connected') {
        if (!await forgetLocal(connection)) return 'failed';
        await flashBadge('problem');
        return 'revoked';
      }
      // Only the function's own code is its word that the row was not
      // taken. A 500, 502 or 504 with none (a gateway, a time-out behind
      // it) is the same lost answer as no answer: the row may be stored
      // (beta #198 item 4). No answer at all is worth another try within
      // the time, and past it may still have landed.
      if (answer.status !== 0) return typeof answer.body.error === 'string' && CLIP_INBOX_CODES.has(answer.body.error) ? 'failed' : 'unknown';
      if (Date.now() + 1000 > until) return 'unknown';
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  };
  return Promise.race([send(), timeUp]);
}
