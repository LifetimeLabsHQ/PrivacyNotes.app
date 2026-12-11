import { phraseToSeed } from '@notes/shared';
import { deriveInboxKeyPair, inboxItemId, inboxRowVersion, inboxVersionKnown, openInbox, SIGNED_INBOX_VERSION, type InboxKind } from '@notes/shared/extension';
import { holdsEveryEpoch, openWithRing, ringKeyCopies } from '../keyRing';
import { hash53 } from '../noteMerge';
import type { ExtensionKeys } from '../extensionKeys';
import { hasSenderEntries, inboxClosed, inboxSenders, lookupSender, withInboxClosed, type InboxSenderEntry } from '../extensionKeyring';
import { KNOWN_KINDS, type AdoptDeps, type ExtensionSyncDeps, type InboxRow } from './store';

let inboxKey: { pubkey: string; phraseMark: string; secret: Uint8Array } | null = null;

/**
 * The account's inbox secret, derived from the phrase once per sign-in. The
 * cache is keyed by a mark of the phrase as well as the account id: a phrase
 * change keeps the account id, and a caller still holding the old phrase must
 * not leave its secret behind for a caller with the new one. The mark, not
 * the phrase, so the cache keeps no second copy of the phrase. A new epoch
 * and a sign-out forget the cache. Every phrase has its own inbox key; the
 * earlier ones live in the key ring.
 */
export function inboxSecretOf(pubkey: string, phrase: string): Uint8Array {
  const phraseMark = hash53(3, phrase);
  if (inboxKey?.pubkey !== pubkey || inboxKey.phraseMark !== phraseMark) {
    inboxKey = { pubkey, phraseMark, secret: deriveInboxKeyPair(phraseToSeed(phrase)).secretKey };
  }
  return inboxKey.secret;
}

export function clearInboxKeyCache(): void {
  inboxKey = null;
}

/**
 * Open a sealed inbox row with the current inbox secret, then the secret of
 * each earlier epoch in the key ring, and name the item it becomes from the
 * secret that OPENED it: an extension or the command line seals to the key
 * it holds, which is an earlier one until it connects again, and one row
 * must become the same item on every device. Null when no secret this
 * device holds opens the row.
 */
export function openInboxRow(
  payload: string,
  currentSecret: Uint8Array,
  ctx: { account: string; id: string; kind: InboxKind },
): { plain: Uint8Array; itemId: string } | null {
  try {
    return openWithRing('inbox', currentSecret, (secret) => ({
      plain: openInbox(payload, secret, ctx),
      itemId: inboxItemId(secret, ctx.id),
    }));
  } catch {
    return null;
  }
}

// ── Senders ─────────────────────────────────────────────────────────

/** A date (ISO) from which an unsigned inbox row is refused on every account;
 *  null keeps taking them. Set it only after the release order of section 9. */
const INBOX_UNSIGNED_REFUSED_FROM: string | null = null;
/** Close an account to unsigned rows once every connection signs. Off until
 *  no app makes a version 1 code (section 9, step 5). */
const INBOX_CLOSE_SIGNED_ACCOUNTS = false;
/** A signed row whose sender this device does not know yet (a settings push
 *  still on its way) waits this long on the server's clock, then goes. */
const UNKNOWN_SENDER_WAIT_MS = 24 * 60 * 60 * 1000;
const UNSIGNED_CLOCK_MARGIN_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * With the switch on, close the account to unsigned rows once it has a
 * sender and every connection the server lists signs, after a pass that read
 * the whole inbox and met no unsigned row. The list is read again here, after
 * the adoption, so a connection paired meanwhile counts (spec review M6).
 * Only Remove in Settings clears a sender (`forgetSenderOf`); a sender whose
 * connection left another way stays live, so its waiting rows still open.
 */
export async function closeIfSigned(deps: ExtensionSyncDeps): Promise<void> {
  if (!(deps.closeSignedAccounts ?? INBOX_CLOSE_SIGNED_ACCOUNTS)) return;
  const keys = deps.readKeys();
  if (inboxClosed(keys) || !hasSenderEntries(keys)) return;
  const state = await deps.store.state();
  const signing = new Set([...inboxSenders(keys, deps.contentKey).values()].map((s) => s.tokenId));
  if (deps.isCurrent() && state.extensions.every((e) => signing.has(e.id))) deps.saveKeys((k) => withInboxClosed(k, deps.contentKey));
}

type SignedModule = typeof import('@notes/shared/inbox-signed');
let signedModule: Promise<SignedModule> | null = null;
/** ML-KEM stays off the boot path: loaded the first time a signed row shows.
 *  A failed load is not kept, so the next pass tries again (code review 4). */
const loadSigned = (): Promise<SignedModule> => (signedModule ??= import('@notes/shared/inbox-signed').catch((err: unknown) => {
  signedModule = null;
  throw err;
}));

/** What one page's reads share: the settings' senders, and the keys of a
 *  signed row, derived once, the first time one is met. */
interface PageReader {
  keys: ExtensionKeys;
  senders: Map<string, InboxSenderEntry>;
  closed: boolean;
  settingsPulled: boolean;
  clock(): Promise<number | null>;
  signed(): Promise<{ mod: SignedModule; epochs: { inboxSecret: Uint8Array; kem: { secretKey: Uint8Array; publicKey: Uint8Array } }[] }>;
  /** Zero the ring copies this page took. */
  done(): void;
}

export function pageReader(deps: AdoptDeps): PageReader {
  const keys = deps.readKeys();
  let clock: Promise<number | null> | null = null;
  let signed: ReturnType<PageReader['signed']> | null = null;
  const copies: Uint8Array[] = [];
  return {
    keys,
    senders: inboxSenders(keys, deps.contentKey),
    closed: inboxClosed(keys),
    settingsPulled: deps.settingsPulled?.() ?? false,
    clock: () => (clock ??= (async () => (await deps.store.serverNow?.()) ?? null)()),
    signed: () => (signed ??= (async () => {
      const mod = await loadSigned();
      const epochs = [{ inboxSecret: deps.inboxSecret, kem: mod.deriveInboxKemKeyPair(deps.contentKey) }];
      // The current keys first, then each earlier epoch, newest first.
      for (const [, k] of [...ringKeyCopies()].sort((a, b) => b[0] - a[0])) {
        copies.push(k.inbox, k.local);
        epochs.push({ inboxSecret: k.inbox, kem: mod.deriveInboxKemKeyPair(k.sync) });
        k.sync.fill(0);
      }
      for (const e of epochs) copies.push(e.kem.secretKey);
      return { mod, epochs };
    })()),
    done: () => {
      for (const c of copies) c.fill(0);
    },
  };
}

export type OpenedRow = { row: InboxRow; plain: Uint8Array; itemId: string };
/** A row this app can act on, or: `skip` (a newer app's), `wait` (a key or a
 *  sender this device lacks yet), `refuse` (never anything). */
type RowOutcome = OpenedRow | 'skip' | 'wait' | 'refuse';

export async function openRow(deps: AdoptDeps, row: InboxRow, pass: PageReader): Promise<RowOutcome> {
  const version = inboxRowVersion(row.payload);
  if (!KNOWN_KINDS.has(row.kind) || !inboxVersionKnown(row.kind, version)) return 'skip';
  const ctx = { account: deps.pubkey, id: row.id, kind: row.kind as InboxKind };
  if (version === SIGNED_INBOX_VERSION) {
    // The module did not load (a deploy, offline): the row waits, and the
    // unsigned rows of the page go on (code review 4).
    try {
      return await openSignedRow(row, ctx, pass);
    } catch {
      return 'wait';
    }
  }
  if (legacyRefused(deps, row, pass)) return 'refuse';
  const got = openInboxRow(row.payload, deps.inboxSecret, ctx);
  // A row of a known version that opens under none of this account's keys
  // is damaged or not ours: it can never become anything. Unless this
  // device lacks the key of an epoch the account has had: then the row
  // can be sealed to that key, and it waits for it.
  if (!got) return holdsEveryEpoch() ? 'refuse' : 'wait';
  return { row, ...got };
}

/** An unsigned row that no app takes any more (section 5.4, rules 1 to 3). */
function legacyRefused(deps: AdoptDeps, row: InboxRow, pass: PageReader): boolean {
  if (pass.closed) return true;
  // By the server's stamp first; this app's clock only two weeks later, so a
  // clock that runs fast does not refuse a row posted before the date
  // (spec review M3; the shape of LOGINEDIT_QUEUED_AT_REQUIRED_FROM).
  const from = Date.parse((deps.unsignedRefusedFrom !== undefined ? deps.unsignedRefusedFrom : INBOX_UNSIGNED_REFUSED_FROM) ?? '');
  if (Number.isFinite(from) && (Date.parse(row.created_at) >= from || (deps.now?.() ?? Date.now()) >= from + UNSIGNED_CLOCK_MARGIN_MS)) return true;
  // Against an honest server only: a connection that signs never posts an
  // unsigned row, so one under its token id is not from it.
  return !!row.token_id && [...pass.senders.values()].some((s) => s.tokenId === row.token_id);
}

async function openSignedRow(row: InboxRow, ctx: { account: string; id: string; kind: InboxKind }, pass: PageReader): Promise<RowOutcome> {
  const { mod, epochs } = await pass.signed();
  let opened: ReturnType<SignedModule['openInboxSigned']> | null = null;
  let secret: Uint8Array | null = null;
  for (const keys of epochs) {
    try {
      opened = mod.openInboxSigned(row.payload, keys, ctx);
      secret = keys.inboxSecret;
      break;
    } catch {
      /* the next epoch */
    }
  }
  if (!opened || !secret) return holdsEveryEpoch() ? 'refuse' : 'wait';
  const who = lookupSender(pass.keys, pass.senders, opened.keyId);
  if (who === 'removed') return 'refuse';
  if (who === 'unknown') {
    // A device whose settings this pass did not read may not know it yet.
    if (!pass.settingsPulled) return 'wait';
    const at = await pass.clock();
    return at !== null && at - Date.parse(row.created_at) > UNKNOWN_SENDER_WAIT_MS ? 'refuse' : 'wait';
  }
  // A command line may post notes only, as the server holds it (0113); its
  // seed alone must not add a login, a clip or a key half (code review 1).
  if (who.live.client === 'cli' && row.kind !== 'note') return 'refuse';
  const plain = opened.bodyFrom(who.live.publicKey);
  if (!plain) return 'refuse';
  // The sealed entry, not the server's columns, says which connection this is.
  return { row: { ...row, client: who.live.client, token_id: who.live.tokenId }, plain, itemId: inboxItemId(secret, row.id) };
}
