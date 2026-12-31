/**
 * The vault's engine: the sealed copy waits in extension storage under key P = Kext xor Ksrv.
 * Ksrv comes only under an unlock's ticket (the unlock, then its pulls); the server counts the PIN or passcode proofs (10 wrong in 30 days
 * disconnect this browser); P lives in session storage (trusted pages only) until a lock or browser close.
 */
import { browser } from 'wxt/browser';
import type { AutofillSpace } from '@notes/shared/extension';
import { readLiveSpaces } from './liveSpaces';
import { sameConnection, SESSION_KEY, withAccountStore } from './accountStore';
import { base64ToBytes, bytesToBase64, bytesToHex, decryptJsonAad } from '@notes/shared';
import { browserHalfId, hashHex, isAppBoundLogin, joinLoginsKey, loginsCopyAad, padInboxJson, parseCopyEntry, parseOrganizerEntry, type CopyEntry, type InboxKeyHalf, type OrganizerFolder } from '@notes/shared/extension';
import { call, type Answer } from './api';
import { APP_URL } from './config';
import { forgetLocal, readConnection, writeConnectionInside, sealRow, settlePending, type Connection } from './connection';
import { clearBiometricAutoSkip, forgetBiometric } from './biometric';
import { copySecret } from './clipboard';
import { entryDraftHash, isVaultOnlyView, POPUP_DRAFT_KEY, POPUP_QUERY_KEY, POPUP_VIEW_KEY, readPopupView } from './draft';
import { permitsLoginTransport } from './fill/choose';
import { keyLogins, loginsOf } from './match';
import { readPrefs } from './prefs';
import { deriveProof } from './proof';
import { activeTab } from './tabs';
import { notSavedEdits, overlayPending, readPending, withPendingStore, type NotSavedEdit, type PendingSyncState, type ReadyPendingFollowUp } from './pending';
import { PENDING_RESOLVED_KEY, rememberResolvedPending } from './pendingFollowUp';
import { CLIP_STUDIO_SESSION_KEYS } from './sessionKeys';
import type { BackgroundMessage } from './messages';
import { clearNoMatchHolds, PASSKEY_COUNT_KEY } from './passkeyDoor';
import { passkeysReleased } from './passkeyRelease';
import { PASSKEY_TRACE_KEY } from './passkeyWire';
import { enqueue, flashBadge, flush, queuedIds } from './queue';

/** Session keys owned by post-submit save prompts, wiped deterministically on lock. */
export const PENDING_SAVE_KEY = 'pendingSavePrompts';
export const STAGE_USERNAME_KEY = 'pendingStageUsernames';

interface PullBody {
  ksrv: string;
  key_tag: string;
  /** The account's tag (migration 0156): another one than `key_tag` while
   *  this browser has no server half for the apps' new key yet. */
  account_tag?: string | null;
  /** The name of the browser half `ksrv` is for; null for the code's half. */
  half_id?: string | null;
  pro: boolean;
  more: boolean;
  rows: { id: string; ciphertext: string; nonce: string; deleted: boolean; changed_at: string }[];
}

/** While unlocked, a pull every 60 minutes keeps the 24-hour server ticket
 *  alive with minimal idle traffic (7-day total cap, migration 0112). */
export const KEEP_ALARM = 'keep-ticket';
const KEEP_ALARM_MINUTES = 60;
/** Point the browser's idle detection at the chosen lock time. A choice
 *  that is not a time keeps the longest interval, since only the computer's
 *  lock (or nothing) ends it. */
export async function applyLockTime(): Promise<void> {
  const { lockAfter } = await readPrefs();
  await browser.idle.setDetectionInterval(typeof lockAfter === 'number' ? lockAfter : 14400);
}

/** Whether a change of the computer's idle state ends the unlocked session. */
export async function locksOn(state: 'active' | 'idle' | 'locked'): Promise<boolean> {
  const { lockAfter } = await readPrefs();
  if (state === 'locked') return lockAfter !== 'restart';
  return state === 'idle' && typeof lockAfter === 'number';
}

/** The session storage key that says the vault is open; the popup and the
 *  menus listen for it. */
export { SESSION_KEY };
/** The session storage key for the last chosen clip folder (cleared on lock). */
export const CLIP_FOLDER_SESSION_KEY = 'clipFolder';
export const PRO_HINT_KEY = 'proHint';
/** The local storage key of the sealed rows; the list listens for it. */
export const ROWS_KEY = 'loginRows';
/** Separate timestamp of the last completed pull so 0-row delta pulls do not
 *  rewrite `ROWS_KEY` and trigger redundant vault decrypts or menu rebuilds. */
const SYNCED_AT_KEY = 'loginSyncedAt';

/** Whether the account is Pro (live session when unlocked, else last known hint). */
export async function proHint(): Promise<boolean> {
  const s = await session();
  if (s) return s.pro === true;
  return (await browser.storage.local.get(PRO_HINT_KEY))[PRO_HINT_KEY] === true;
}

/** Whether the account's Pro status is known from the live session or an earlier unlock (null before the first unlock). */
export async function knownPro(): Promise<boolean | null> {
  const s = await session();
  if (s) return s.pro === true;
  const val = (await browser.storage.local.get(PRO_HINT_KEY))[PRO_HINT_KEY];
  return typeof val === 'boolean' ? val : null;
}

interface Unlocked {
  p: string;
  tag: string;
  ticket: string;
  pro: boolean;
}

interface StoredRows {
  tag: string;
  cursor: { at: string; id: string } | null;
  /** `at`: the server's `changed_at` of the row, kept since the pending
   *  store needs it (passkeys.md section 6); a row pulled before has none. */
  rows: Record<string, { ciphertext: string; nonce: string; at?: string }>;
  /** When the last pull ended, on the server's clock (its `Date`). */
  syncedAt?: number;
}

async function session(): Promise<Unlocked | null> {
  return ((await browser.storage.session.get(SESSION_KEY))[SESSION_KEY] as Unlocked | undefined) ?? null;
}

export async function isUnlocked(): Promise<boolean> {
  return (await session()) !== null;
}

/** Bind a post-submit prompt to this account and unlock across worker sleeps. */
export async function unlockId(): Promise<string | null> {
  const [owner, state] = await Promise.all([readConnection(), session()]);
  if (!owner?.logins || !state?.ticket || !state.tag) return null;
  return hashHex(new TextEncoder().encode(JSON.stringify([owner.account, owner.tokenId, owner.token, state.ticket, state.tag])));
}

/** A new unlock of the same vault invalidates earlier actions. */
export async function unlockSnapshot() {
  const [owner, state] = await Promise.all([readConnection(), session()]);
  if (!owner?.logins || !state?.ticket || !state.tag) return null;
  const { ticket, tag } = state;
  // Short-lived Space actions can also check P without keeping it in long-lived site warnings.
  const current = async (p?: string) => {
    const [connection, active] = await Promise.all([readConnection(), session()]);
    return !!connection?.logins && sameConnection(connection, owner) && active?.ticket === ticket && active.tag === tag &&
      (p === undefined || active.p === p) &&
      connection.kext === owner.kext && connection.signSeed === owner.signSeed && connection.kemPublic === owner.kemPublic &&
      connection.inboxPublic === owner.inboxPublic;
  };
  return { connection: owner, state, current };
}

export async function watchUnlock(): Promise<(() => Promise<boolean>) | null> {
  return (await unlockSnapshot())?.current ?? null;
}

export function lockLogins(ticket?: string, expected?: Connection): Promise<void> {
  return withAccountStore(async () => {
    if (ticket && (await session())?.ticket !== ticket) return;
    if (expected && !sameConnection(await readConnection(), expected)) return;
    // A fingerprint set-up that never finished leaves nothing behind either;
    // clear session-remembered folder ids, search query, and vault-only views.
    const [got, savedView] = await Promise.all([
      browser.storage.session.get('noteDraft'),
      readPopupView(),
    ]);
    const draft = got.noteDraft as Record<string, unknown> | undefined;
    if (draft && typeof draft === 'object' && draft.folderId) {
      await browser.storage.session.set({ noteDraft: { ...draft, folderId: null } });
    }
    const drop = [SESSION_KEY, 'enrollProof', CLIP_FOLDER_SESSION_KEY, POPUP_DRAFT_KEY, POPUP_QUERY_KEY, PENDING_SAVE_KEY, STAGE_USERNAME_KEY, PASSKEY_TRACE_KEY, PENDING_RESOLVED_KEY, ...CLIP_STUDIO_SESSION_KEYS];
    if (isVaultOnlyView(savedView)) drop.push(POPUP_VIEW_KEY);
    await browser.storage.session.remove(drop);
    await browser.alarms.clear(KEEP_ALARM);
  });
}

export type UnlockResult =
  | { kind: 'ok' }
  | { kind: 'wrong'; left: number }
  | { kind: 'disconnected' }
  | { kind: 'offline' }
  | { kind: 'off' }
  | { kind: 'canceled' }
  | { kind: 'failed' };

/** Unlock with the PIN or passcode, or with a proof a fingerprint unwrapped.
 *  Returns once the key is in session storage; the pull follows on its own. */
export async function unlock(input: { secret: string } | { proof: Uint8Array }): Promise<UnlockResult> {
  const connection = await readConnection();
  if (!connection?.logins || !connection.kext || !connection.salt) return { kind: 'off' };
  const ask = async (proof: Uint8Array) => {
    const ticket = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    const answer = await call<{ ksrv: string; key_tag: string; pro: boolean; account_tag?: string | null; half_id?: string | null }>('extension-logins', {
      action: 'unlock', token: connection.token, ticket, proof: bytesToHex(proof),
    });
    return { ticket, answer };
  };
  let { ticket, answer } = await ask('proof' in input ? input.proof : await deriveProof(input.secret, base64ToBytes(connection.salt)));
  if (connection.pendingSalt) {
    if (answer.ok) {
      // The current salt still unlocks: the change never reached the server.
      await settlePending(connection, false);
    } else if (answer.error === 'wrong' && 'secret' in input) {
      // A change of PIN whose answer was lost (changeSecret.ts): the server
      // may hold the new checker. One more try with the pending salt; when
      // the PIN was simply wrong, it costs a second of the server's 10 tries.
      ({ ticket, answer } = await ask(await deriveProof(input.secret, base64ToBytes(connection.pendingSalt))));
      if (answer.ok) {
        await settlePending(connection, true);
        // A fingerprint set-up wraps the old proof.
        await forgetBiometric();
      }
    }
  }
  if (!answer.ok) {
    if (answer.status === 0) return { kind: 'offline' };
    if (answer.error === 'wrong') return { kind: 'wrong', left: Number(answer.body.left) || 0 };
    if (answer.error === 'disconnected' || answer.error === 'not_connected') {
      await forgetLocal(connection);
      return { kind: 'disconnected' };
    }
    return { kind: 'failed' };
  }
  const body = answer.body;
  const installed = await withAccountStore(async () => {
    const active = await readConnection();
    if (!active || !sameConnection(active, connection)) return false;
    const kext = await halfFor(active, body.half_id);
    const p = joinLoginsKey(kext, base64ToBytes(body.ksrv));
    const pro = body.pro === true;
    await browser.storage.session.set({ [SESSION_KEY]: { p: bytesToBase64(p), tag: body.key_tag, ticket, pro } });
    await browser.storage.local.set({ [PRO_HINT_KEY]: pro });
    return true;
  });
  if (!installed) return { kind: 'disconnected' };
  await clearBiometricAutoSkip();
  if (passkeysReleased()) void clearNoMatchHolds().catch(() => undefined);
  if (needsFreshHalf(answer.body)) await sendFreshHalf(connection).catch(() => undefined);
  await applyLockTime();
  browser.alarms.create(KEEP_ALARM, { periodInMinutes: KEEP_ALARM_MINUTES });
  void pull();
  return { kind: 'ok' };
}

/**
 * The browser half the server's half belongs to. When the server's `half_id`
 * names the half this browser sent, that half becomes the browser's own;
 * otherwise the half it holds (the code's, or a fresh one taken before).
 */
async function halfFor(connection: Connection, halfId: string | null | undefined): Promise<Uint8Array> {
  if (halfId && connection.kextNext && browserHalfId(base64ToBytes(connection.kextNext)) === halfId) {
    const { kextNext, ...rest } = connection;
    await writeConnectionInside({ ...rest, kext: kextNext });
    return base64ToBytes(kextNext);
  }
  return base64ToBytes(connection.kext!);
}

/** The apps moved to a new logins key and this browser has no half for it. */
function needsFreshHalf(body: { key_tag: string; account_tag?: string | null }): boolean {
  return typeof body.account_tag === 'string' && body.account_tag !== body.key_tag;
}

/**
 * A removed browser made the apps change the logins key; a server half under the old half
 * would give the new key to whoever kept that browser's key. So a fresh half is made once and
 * stored before anything is sent, then sent sealed (`keyhalf`) at each unlock until an app writes its half.
 */
async function sendFreshHalf(expected: Connection): Promise<void> {
  const connection = await withAccountStore(async () => {
    const current = await readConnection();
    if (!current?.logins || !sameConnection(current, expected)) return null;
    if (current.kextNext) return current;
    const next = { ...current, kextNext: bytesToBase64(crypto.getRandomValues(new Uint8Array(32))) };
    await writeConnectionInside(next);
    return next;
  });
  if (!connection?.kextNext) return;
  const id = crypto.randomUUID();
  const payload: InboxKeyHalf = { v: 1, id, kext: connection.kextNext };
  const sealed = sealRow(connection, 'keyhalf', id, padInboxJson(payload));
  if (await enqueue([{ id, kind: 'keyhalf', group: id, payload: sealed, account: connection.account, tokenId: connection.tokenId }])) await flush();
}

async function readRows(): Promise<StoredRows | null> {
  return ((await browser.storage.local.get(ROWS_KEY))[ROWS_KEY] as StoredRows | undefined) ?? null;
}

/** When the last pull of the copy ended, on the server's clock: a time the
 *  server had passed before anything queued after it (queue.ts `since`). */
export async function lastPullAt(): Promise<number | undefined> {
  const got = await browser.storage.local.get([SYNCED_AT_KEY, ROWS_KEY]);
  const stamped = got[SYNCED_AT_KEY];
  if (typeof stamped === 'number') return stamped;
  return (got[ROWS_KEY] as StoredRows | undefined)?.syncedAt;
}

/** `failed`: the server answered with an error that does not end the
 *  unlock (a fault, a refusal of the request); the vault stays open and
 *  the next pull tries again. */
export type PullResult = 'ok' | 'locked' | 'offline' | 'disconnected' | 'failed';

let pulling: { connection: Connection; ticket: string; result: Promise<PullResult> } | null = null;

/** A later unlock needs its own pull even if the previous response is still
 *  on the way. Release the storage lock before waiting for either response. */
export async function pull(): Promise<PullResult> {
  const request = await withAccountStore(async () => {
    const [connection, state] = await Promise.all([readConnection(), session()]);
    if (!connection || !state) return null;
    if (pulling && sameConnection(pulling.connection, connection) && pulling.ticket === state.ticket) return pulling;
    const result = pullNow(connection, state).finally(() => {
      if (pulling?.result === result) pulling = null;
    });
    pulling = { connection, ticket: state.ticket, result };
    return pulling;
  });
  return request?.result ?? 'locked';
}

/** Start a minute before the last cursor so a row committed late is not skipped. */
async function pullNow(connection: Connection, state: Unlocked): Promise<PullResult> {
  let stored = await readRows();
  let rowsChanged = !stored || stored.tag !== state.tag;
  let anyPasskeyDataChanged = rowsChanged;
  if (!stored || stored.tag !== state.tag) stored = { tag: state.tag, cursor: null, rows: {} };
  let after: { at: string; id: string | null } | null = stored.cursor
    ? { at: new Date(Date.parse(stored.cursor.at) - 60_000).toISOString(), id: null }
    : null;
  for (let page = 0; page < 20; page++) {
    const answer: Answer<PullBody> = await call<PullBody>(
      'extension-logins', { action: 'pull', token: connection.token, ticket: state.ticket, after },
    );
    if (!answer.ok) {
      if (answer.status === 0) return 'offline';
      if (answer.error === 'not_connected' || answer.error === 'disconnected') {
        await forgetLocal(connection, state.ticket);
        return 'disconnected';
      }
      // Only the server's "locked" ends the unlock: the ticket ran out (24
      // hours with no request, or 7 days) or another unlock replaced it. Check
      // the session ticket first so a stale pull cannot wipe a newer unlock.
      if (answer.error === 'locked') {
        await lockLogins(state.ticket, connection);
        return 'locked';
      }
      return 'failed';
    }
    const body: PullBody = answer.body;
    const before: Unlocked = state;
    const rotating = body.key_tag !== stored.tag;
    const pageRows: StoredRows = rotating ? { tag: body.key_tag, cursor: null, rows: {} } : stored;
    if (!rotating) {
      for (const row of body.rows) {
        if (row.deleted) {
          if (row.id in pageRows.rows) {
            delete pageRows.rows[row.id];
            rowsChanged = true;
          }
        } else {
          const prev = pageRows.rows[row.id];
          if (!prev || prev.ciphertext !== row.ciphertext || prev.nonce !== row.nonce || prev.at !== row.changed_at) {
            pageRows.rows[row.id] = { ciphertext: row.ciphertext, nonce: row.nonce, at: row.changed_at };
            rowsChanged = true;
            anyPasskeyDataChanged = true;
          }
        }
        if (pageRows.cursor?.at !== row.changed_at || pageRows.cursor?.id !== row.id) {
          pageRows.cursor = { at: row.changed_at, id: row.id };
          rowsChanged = true;
        }
      }
    }
    const committed: Unlocked | null = await withPendingStore(async ({ rekeyPending }) => {
      const active = await session();
      const current = await readConnection();
      if (!current || !sameConnection(current, connection) || active?.ticket !== before.ticket || active.tag !== before.tag) return null;
      let next = active;
      if (rotating) {
        const kext = await halfFor(current, body.half_id);
        const p = joinLoginsKey(kext, base64ToBytes(body.ksrv));
        await rekeyPending(base64ToBytes(active.p), active.tag, p, body.key_tag, current.account);
        next = { ...active, tag: body.key_tag, p: bytesToBase64(p) };
      }
      const pro = body.pro === true;
      if (next.pro !== pro) next = { ...next, pro };
      const changes: Record<string, unknown> = {};
      if ((await browser.storage.local.get(PRO_HINT_KEY))[PRO_HINT_KEY] !== pro) changes[PRO_HINT_KEY] = pro;
      if (rotating || rowsChanged) changes[ROWS_KEY] = pageRows;
      if (rotating) await browser.storage.local.remove(SYNCED_AT_KEY);
      else if (!body.more && answer.serverTime) changes[SYNCED_AT_KEY] = answer.serverTime;
      if (Object.keys(changes).length) await browser.storage.local.set(changes);
      if (next !== active) await browser.storage.session.set({ [SESSION_KEY]: next });
      return next;
    });
    if (!committed) return 'locked';
    state = committed;
    stored = pageRows;
    rowsChanged = false;
    if (rotating) {
      anyPasskeyDataChanged = true;
      after = null;
      continue;
    }
    if (!body.more) {
      if (passkeysReleased()) {
        await countPasskeys();
        if (anyPasskeyDataChanged) void clearNoMatchHolds().catch(() => undefined);
      }
      return 'ok';
    }
    const last = body.rows[body.rows.length - 1]!;
    after = { at: last.changed_at, id: last.id };
  }
  return 'ok';
}

export interface OrganizerData {
  folders: OrganizerFolder[];
  tags: string[];
  spaces?: AutofillSpace[];
  aliasEmail?: string;
  aliasDomain?: string;
}

let followUpPromoter: (() => void) | null = null;
/** Registered by the background service worker so follow-up promotions run in one serialized context. */
export function setFollowUpPromoter(fn: () => void): void {
  followUpPromoter = fn;
}

async function readDecryptedVault() {
  const [connection, state, stored, syncedAt] = await Promise.all([readConnection(), session(), readRows(), lastPullAt()]);
  if (!connection || !state || !stored || stored.tag !== state.tag) return { connection, state, entries: null as CopyEntry[] | null, organizer: null as OrganizerData | null, changedAt: new Map<string, number>(), syncedAt };
  const p = base64ToBytes(state.p);
  const entries: CopyEntry[] = [];
  let organizer: OrganizerData | null = null;
  const changedAt = new Map<string, number>();
  for (const [id, row] of Object.entries(stored.rows)) {
    try {
      const raw = decryptJsonAad<unknown>(base64ToBytes(row.ciphertext), base64ToBytes(row.nonce), p, loginsCopyAad(connection.account, id));
      const entry = parseCopyEntry(raw);
      if (entry) {
        if (entry.item.startsWith('shared:')) continue;
        entries.push(entry);
        if (row.at) changedAt.set(entry.item, Date.parse(row.at));
        continue;
      }
      const org = parseOrganizerEntry(raw);
      if (org) {
        organizer = {
          folders: org.folders,
          tags: org.tags,
          ...(org.spaces ? { spaces: org.spaces } : {}),
          ...(org.aliasEmail ? { aliasEmail: org.aliasEmail } : {}),
          ...(org.aliasDomain ? { aliasDomain: org.aliasDomain } : {}),
        };
      }
    } catch {
      // Not under this key: a row the next pull replaces.
    }
  }
  return { connection, state, p, entries, organizer, changedAt, syncedAt };
}

/** Pending follow-up edits whose creation row has arrived in the copy (for background promotion). */
export async function readReadyFollowUps(): Promise<ReadyPendingFollowUp[]> {
  if (!passkeysReleased()) return [];
  const { connection, state, p, entries, changedAt, syncedAt } = await readDecryptedVault();
  if (!connection || !state || !p || !entries) return [];
  const pending = await readPending(p, state.tag, connection.account);
  if (!pending.length) return [];
  return overlayPending(entries, pending, changedAt, Date.now(), syncedAt, await queuedIds()).readyFollowUps;
}

/** Every entry the copy holds, opened with P and checked for shape. A row
 *  that does not open or is not a kind this build knows is left out, never
 *  shown half. The single organizer row (folders + unlocked tags) is returned
 *  separately so Vault views never treat it as a vault item. */
export async function allEntries(scope: 'private' | 'privateAutofill' | 'autofill' = 'private'): Promise<{ entries: CopyEntry[]; organizer: OrganizerData | null; pro: boolean; notSaved?: NotSavedEdit[]; pendingStates?: Record<string, PendingSyncState> } | null> {
  // Reading a large copy must not block Lock. Recheck before reconciling it.
  const { connection, state, p, entries, organizer, changedAt, syncedAt } = await readDecryptedVault();
  if (!connection || !state) return state ? { entries: [], organizer: null, pro: state.pro } : null;
  const [live, prefs] = await Promise.all([
    scope === 'autofill' && connection.logins ? readLiveSpaces().catch(() => null) : null,
    scope === 'private' ? null : readPrefs(),
  ]);
  const copy = await withPendingStore(async ({ readPending, writePending }) => {
    const active = await session();
    if (!active || active.ticket !== state.ticket || active.tag !== state.tag || active.p !== state.p ||
        !sameConnection(await readConnection(), connection)) return null;
    if (!entries || !p || !passkeysReleased()) return { entries: entries ?? [], organizer, pro: state.pro };
    // What this browser sent and the copy does not show yet (passkeys.md section 6).
    const pending = await readPending(p, state.tag, connection.account);
    if (!pending.length) return { entries, organizer, pro: state.pro };
    const laid = overlayPending(entries, pending, changedAt, Date.now(), syncedAt, await queuedIds());
    // Exclusions only grow, even when promotion leaves every row pending.
    if (laid.kept.length !== pending.length || laid.kept.some((edit, i) => edit.notItems?.length !== pending[i]?.notItems?.length)) {
      await writePending(laid.kept, p, state.tag, connection.account);
    }
    if (laid.settledNew.length) await rememberResolvedPending(laid.settledNew);
    if (laid.readyFollowUps.length) {
      if (followUpPromoter) followUpPromoter();
      else void browser.runtime.sendMessage({ type: 'promotePendingFollowUps' } satisfies BackgroundMessage).catch(() => undefined);
    }
    return { entries: laid.entries, organizer, pro: state.pro, notSaved: notSavedEdits(laid.kept, entries), pendingStates: laid.states };
  });
  if (!copy || !prefs) return copy;
  // Live rows must never be reconciled against a private pending edit (extensionSpaces.test.ts).
  if (live?.spaces.length) {
    copy.organizer = { ...(organizer ?? { folders: [], tags: [] }), spaces: [...(organizer?.spaces ?? []), ...live.spaces] };
    copy.entries.push(...live.items);
  }
  if (prefs.excludedSpaceIds.length) {
    copy.entries = copy.entries.filter(e => e.kind !== 'login' || !prefs.excludedSpaceIds.includes(e.spaceId ?? 'personal'));
  }
  return copy;
}

export async function stillShared(entry: CopyEntry): Promise<boolean> {
  const current = (await allEntries('autofill').catch(() => null))?.entries.find(e => e.item === entry.item);
  return !!current && entryDraftHash(current) === entryDraftHash(entry);
}

/** The person read the not-saved notice: the edit leaves the pending store. */
export async function dismissNotSaved(row: string): Promise<void> {
  await withPendingStore(async ({ readPending, writePending }) => {
    const key = await loginsKey();
    if (!key) return;
    const pending = await readPending(key.p, key.tag, key.account);
    await writePending(pending.filter((e) => e.row !== row), key.p, key.tag, key.account);
  });
}

/** The logins key while unlocked, for a write to the pending store. */
export async function loginsKey(): Promise<{ p: Uint8Array; tag: string; account: string } | null> {
  const [connection, state] = await Promise.all([readConnection(), session()]);
  return connection && state ? { p: base64ToBytes(state.p), tag: state.tag, account: connection.account } : null;
}

/** How many site passkeys the copy and the pending store hold, for a locked
 *  extension's door. Written at the end of a pull and when a passkey is saved.
 *  A passkey an Android app made is that app's alone, so it does not count. */
export async function countPasskeys(): Promise<void> {
  const found = await allEntries();
  if (!found) return;
  const count = found.entries.reduce((n, e) => n + (e.kind === 'login' && !isAppBoundLogin(e.urls) ? (e.passkeys?.length ?? 0) : 0), 0);
  await browser.storage.local.set({ [PASSKEY_COUNT_KEY]: count });
}

/** The app, open on one item: the app's note shortcut. The id rides in the
 *  fragment, which the browser never sends to a server. */
export function shortcutUrl(item: string): string {
  return `${APP_URL}/note#${item}`;
}

// ── The shortcut ────────────────────────────────────────────────────

const SHORTCUT_KEY = 'shortcutStep';

/** Alt+Shift+L: the first press copies the username, the second, within 30
 *  seconds on the same page, the password. Only a login of the page's own
 *  site with matching transport counts, as for the fill (`SAME_SITE_TIER`). With none, or two or
 *  more, it opens the popup instead of guessing. */
export async function copyLoginShortcut(openFallback?: (url: string) => void): Promise<void> {
  const tab = await activeTab();
  const url = tab?.url;
  const found = url && (await isUnlocked()) ? await allEntries('privateAutofill') : null;
  const site = found && url ? keyLogins(loginsOf(found.entries), url) : [];
  const matches = url ? site.filter((login) => permitsLoginTransport(login, url)) : [];
  if (site.length && !matches.length) {
    await flashBadge('problem');
    return;
  }
  if (matches.length !== 1) {
    if (openFallback) {
      openFallback(url ?? '');
    } else {
      await browser.action.openPopup?.().catch(() => undefined);
    }
    return;
  }
  const login = matches[0]!;
  const prev = (await browser.storage.session.get(SHORTCUT_KEY))[SHORTCUT_KEY] as { item: string; at: number } | undefined;
  const second = prev && prev.item === login.item && Date.now() - prev.at < 30_000;
  await copySecret(second ? login.password : login.username);
  await browser.storage.session.set({ [SHORTCUT_KEY]: second ? null : { item: login.item, at: Date.now() } });
}
