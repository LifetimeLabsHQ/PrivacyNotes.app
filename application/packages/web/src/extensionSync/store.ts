import type { SupabaseClient } from '@notes/shared';
import type { FolderDef } from '../folders';
import type { View } from '../views';
import type { ExtensionKeys } from '../extensionKeys';
import { pairingActor, loadExtensionState, rehalfLogins, rekeyLogins, ExtensionCallError, type ExtensionState } from '../extensionApi';
import type { StorePicture } from '../clipPage';

// ── The server, as this module needs it ─────────────────────────────

export interface InboxRow {
  id: string;
  kind: string;
  payload: string;
  created_at: string;
  /** The client of the connection that posted the row, written by the
   *  server (migration 0141); none on a row from before it. */
  client?: string | null;
  /** The connection that posted the row, written by the server (0115). Removing
   *  the connection deletes its rows (the cascade), except a `loginedit` row,
   *  whose `token_id` goes NULL instead (0131, 0132, 0136); a phrase change sets
   *  it NULL on every row (0122); rows from before 0115 have none. A database
   *  writer sets any value, so it names no sender (inbox-signed-hybrid.md).
   *  A legacy `keyhalf` row is that browser's. */
  token_id?: string | null;
}

export interface CopyRow {
  id: string;
  key_tag: string;
  deleted: boolean;
}

export interface CopyWrite {
  id: string;
  key_tag: string;
  ciphertext: string;
  nonce: string;
  deleted: boolean;
}

/** The server calls of one pass, so the sync simulator can run the real pass. */
export interface ExtensionStore {
  /** One page of the inbox, oldest first; `after` continues past the last row of the page before. */
  listInbox(after?: Pick<InboxRow, 'id' | 'created_at'>): Promise<InboxRow[]>;
  deleteInbox(ids: string[]): Promise<void>;
  state(): Promise<ExtensionState>;
  listCopy(): Promise<CopyRow[]>;
  /** The sealed rows of these ids, for the repair of rows an older app wrote
   *  without a login's passkeys. A store without it skips the repair. */
  copyCiphertexts?(ids: string[]): Promise<CopyWrite[]>;
  writeCopy(rows: CopyWrite[], isCurrent?: () => boolean): Promise<void>;
  dropCopy(ids: string[], isCurrent?: () => boolean): Promise<void>;
  rekey(oldTag: string, newTag: string | null, ksrv: Record<string, string>): Promise<void>;
  /** One remaining browser's server half for its fresh browser half, under
   *  the account's current tag (migration 0156). A store without it leaves
   *  `keyhalf` rows for an app that has it. */
  rehalf?(tokenId: string, tag: string, ksrv: string, halfId: string): Promise<void>;
  /** Claim rows for this device; returns the ids it may adopt now. */
  claimInbox(ids: string[], deviceId: string): Promise<string[]>;
  /** The item ids among these that the server holds as tombstones. */
  tombstonedItems(ids: string[]): Promise<Set<string>>;
  /** The server's clock (ms), the one that stamps `created_at`, for the wait
   *  of a login edit; null when the server does not answer it. A store
   *  without it never counts a row as aged. */
  serverNow?(): Promise<number | null>;
}

export const INBOX_PAGE = 100;
// The inbox holds 500 rows at most (extension_inbox_post), so five pages read it all.
export const INBOX_PAGES = 5;
const COPY_PAGE = 1000;
// The copy's rows per account (extension_logins_stamp, migration 0138: it
// counts only a new id) and the longest ciphertext a row may hold
// (extension_logins_ciphertext_check). A statement with one row over either
// is refused whole, so the pass sends only what fits.
export const COPY_ROW_CAP = 5000;
export const COPY_ROW_MAX_CHARS = 65536;
// The most new folders one `tabs` row makes from browser tab groups. A row
// carries up to 200 tabs, each with its own group, and the server's day
// limits (migration 0203) still let a token post 8 such rows a day, so this
// and `IMPORT_FOLDER_LIMIT` on the whole tree keep rows from filling the
// synced folder tree. Past either, a tab lands in the row's base folder.
export const TABS_GROUP_FOLDER_LIMIT = 32;

export function supabaseExtensionStore(supabase: SupabaseClient, pubkey: string, phrase: string): ExtensionStore {
  const actor = pairingActor(pubkey, phrase);
  const fail = (code: string, error: unknown): void => {
    if (error) throw new ExtensionCallError(code);
  };
  return {
    async listInbox(after) {
      let query = supabase
        .from('extension_inbox')
        .select('id, kind, payload, created_at, client, token_id')
        .eq('user_pubkey', pubkey);
      if (after) query = query.or(`created_at.gt."${after.created_at}",and(created_at.eq."${after.created_at}",id.gt.${after.id})`);
      const { data, error } = await query
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(INBOX_PAGE);
      fail('inbox_read', error);
      return (data ?? []) as InboxRow[];
    },
    async deleteInbox(ids) {
      if (!ids.length) return;
      const { error } = await supabase.from('extension_inbox').delete().eq('user_pubkey', pubkey).in('id', ids);
      fail('inbox_delete', error);
    },
    state: () => loadExtensionState(supabase, pubkey),
    async listCopy() {
      const out: CopyRow[] = [];
      for (let from = 0; ; from += COPY_PAGE) {
        const { data, error } = await supabase
          .from('extension_logins')
          .select('id, key_tag, deleted')
          .eq('user_pubkey', pubkey)
          .order('id', { ascending: true })
          .range(from, from + COPY_PAGE - 1);
        fail('copy_read', error);
        out.push(...((data ?? []) as CopyRow[]));
        if ((data ?? []).length < COPY_PAGE) return out;
      }
    },
    async copyCiphertexts(ids) {
      const out: CopyWrite[] = [];
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase
          .from('extension_logins')
          .select('id, key_tag, ciphertext, nonce, deleted')
          .eq('user_pubkey', pubkey)
          .in('id', ids.slice(i, i + 200));
        fail('copy_read', error);
        out.push(...((data ?? []) as CopyWrite[]));
      }
      return out;
    },
    async writeCopy(rows, isCurrent) {
      for (let i = 0; i < rows.length; i += 200) {
        if (isCurrent && !isCurrent()) return;
        const batch = rows.slice(i, i + 200).map((r) => ({ ...r, user_pubkey: pubkey }));
        const { error } = await supabase.from('extension_logins').upsert(batch, { onConflict: 'id' });
        fail('copy_write', error);
      }
    },
    async dropCopy(ids, isCurrent) {
      for (let i = 0; i < ids.length; i += 200) {
        if (isCurrent && !isCurrent()) return;
        const { error } = await supabase.from('extension_logins').delete().eq('user_pubkey', pubkey).in('id', ids.slice(i, i + 200));
        fail('copy_delete', error);
      }
    },
    rekey: (oldTag, newTag, ksrv) => rekeyLogins(supabase, oldTag, newTag, ksrv, actor),
    rehalf: (tokenId, tag, ksrv, halfId) => rehalfLogins(supabase, tokenId, tag, ksrv, halfId, actor),
    async claimInbox(ids, deviceId) {
      if (!ids.length) return [];
      const { data, error } = await supabase.rpc('extension_inbox_claim', { p_ids: ids, p_device: deviceId });
      fail('inbox_claim', error);
      return Array.isArray(data) ? (data as string[]) : [];
    },
    // One page of tab rows can name thousands of ids; PostgREST refuses a URL
    // past about 25 KB (about 640 ids), so ask in slices of 200 like the copy reads.
    async tombstonedItems(ids) {
      const out = new Set<string>();
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase
          .from('notes')
          .select('id')
          .eq('user_pubkey', pubkey)
          .in('id', ids.slice(i, i + 200))
          .not('deleted_at', 'is', null);
        fail('inbox_tombstones', error);
        for (const r of (data ?? []) as { id: string }[]) out.add(r.id);
      }
      return out;
    },
    // Migration 0137. Before it, or on an error, no row counts as aged.
    async serverNow() {
      const { data, error } = await supabase.rpc('extension_inbox_now');
      const at = typeof data === 'string' ? Date.parse(data) : NaN;
      return error || !Number.isFinite(at) ? null : at;
    },
  };
}

export interface ExtensionSyncDeps {
  store: ExtensionStore;
  /** The account's signing public key, hex. */
  pubkey: string;
  inboxSecret: Uint8Array;
  contentKey: Uint8Array;
  readKeys: () => ExtensionKeys;
  saveKeys: (update: (keys: ExtensionKeys) => ExtensionKeys) => void;
  /** Push the settings now; true once the server holds them. */
  pushKeys: () => Promise<boolean>;
  /** This device's id, for the inbox claim. */
  deviceId: string;
  /** False once the sign-in this pass started under has ended: a pass that
   *  outlives a sign-out writes nothing into the next account's data. */
  isCurrent: () => boolean;
  /** How a clip's pictures are stored; the app's own store by default. */
  storePicture?: StorePicture;
  /** The folder a note from the command line goes into: the Agent folder
   *  while it exists, else null (the root). */
  agentFolder?: () => string | null;
  /** Whether a folder id is in the tree: a quick note's folder may be gone
   *  by the time the app opens it. */
  hasFolder?: (id: string) => boolean;
  /** Create (or reuse by case-insensitive name under `parentId`) a folder when
   *  an inbox item names `newFolder` or a browser tab group.
   *  Fails closed unless Pro folders are unlocked. Returns `{ id, created }` or null. */
  ensureFolder?: (name: string, parentId: string | null) => { id: string; created: boolean } | null;
  /** Whether the account has Pro folders unlocked; when false, inbox folder ids
   *  are ignored and no folder names enter the extension's encrypted copy. */
  foldersUnlocked?: () => boolean;
  loginSpaces?: () => { spaces: import('@notes/shared/extension').AutofillSpace[]; folders: Map<string, string> } | undefined;
  /** The account's live folder tree, for the single organizer copy row. */
  folders?: () => readonly FolderDef[];
  /** Sidebar sections locked behind a PIN: tags from notes inside them (and
   *  folders when Notes is protected) never enter the extension's copy. */
  protectedViews?: () => readonly View[];
  /** Synced base email and catch-all domain for the username generator. */
  usernameAlias?: () => { email: string; domain: string };
  now?: () => number;
  /** The tests' stand-in for `LOGINEDIT_QUEUED_AT_REQUIRED_FROM`. */
  queuedAtRequiredFrom?: string | null;
  /** The tests' stand-ins for `INBOX_UNSIGNED_REFUSED_FROM` and
   *  `INBOX_CLOSE_SIGNED_ACCOUNTS`. */
  unsignedRefusedFrom?: string | null;
  closeSignedAccounts?: boolean;
  /** Whether this pass read the server's synced settings: without that a
   *  signed row of a sender this device does not know waits. None: false. */
  settingsPulled?: () => boolean;
  /** Whether the account has a PIN configured (defaults to `hasPin()`).
   *  An inbox item requesting `pinProtected` is gated only when this is true. */
  hasPin?: () => boolean;
  /** Verified server copy watermark from sync_tick, allowing keepLoginsCopy to
   *  skip listCopy() when both local and server state are unchanged. */
  serverCopyWatermark?: { count: number; maxAt: string | null };
}

export interface ExtensionSyncResult {
  /** Items this pass created. */
  adopted: number;
  /** Inbox rows this pass deleted. */
  settled: number;
  /** Copy rows this pass wrote. */
  copied: number;
  /** Unsigned (legacy) rows this pass met in the inbox. */
  unsigned?: number;
  /** True when the pass rekeyed or dropped stale copy rows on the server. */
  rekeyed?: boolean;
}

/** What adoption needs; the copy's keys stay out. */
export type AdoptDeps = Pick<ExtensionSyncDeps, 'store' | 'pubkey' | 'inboxSecret' | 'contentKey' | 'readKeys' | 'deviceId' | 'isCurrent' | 'storePicture' | 'agentFolder' | 'hasFolder' | 'ensureFolder' | 'foldersUnlocked' | 'folders' | 'now' | 'queuedAtRequiredFrom' | 'unsignedRefusedFrom' | 'settingsPulled' | 'hasPin'>;

export const KNOWN_KINDS = new Set<string>(['clip', 'picture', 'tabs', 'spacefill', 'login', 'loginplus', 'note', 'loginedit', 'logineditplus', 'card', 'cardedit', 'ssh', 'sshedit', 'identity', 'identityedit', 'custom', 'customedit', 'keyhalf']);
export const EDIT_KINDS = new Set<string>(['loginedit', 'logineditplus', 'cardedit', 'sshedit', 'identityedit', 'customedit']);

export function decodeJson(plain: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}

/** A remaining browser's fresh half, from a `keyhalf` row. */
export interface FreshHalf {
  row: string;
  /** The connection that posted it, as the server wrote it. */
  tokenId: string | null;
  kext: Uint8Array;
}

/** Wrap store methods so a mid-pass floor trip or pause halts server writes at once (syncPauseTabs.test.ts). */
export function guardExtensionStore(store: ExtensionStore, isCurrent: () => boolean): ExtensionStore {
  const gate = <T>(run: () => Promise<T>, fallback: T) => (isCurrent() ? run() : Promise.resolve(fallback));
  const checkOf = (check?: () => boolean) => () => isCurrent() && (check ? check() : true);
  return {
    state: () => store.state(),
    listInbox: (after) => gate(() => store.listInbox(after), []),
    deleteInbox: (ids) => gate(() => store.deleteInbox(ids), undefined),
    listCopy: () => gate(() => store.listCopy(), []),
    ...(store.copyCiphertexts ? { copyCiphertexts: (ids) => gate(() => store.copyCiphertexts!(ids), []) } : {}),
    writeCopy: (rows, check) => gate(() => store.writeCopy(rows, checkOf(check)), undefined),
    dropCopy: (ids, check) => gate(() => store.dropCopy(ids, checkOf(check)), undefined),
    rekey: (oldTag, newTag, ksrv) => gate(() => store.rekey(oldTag, newTag, ksrv), undefined),
    ...(store.rehalf ? { rehalf: (t, tag, ksrv, h) => gate(() => store.rehalf!(t, tag, ksrv, h), undefined) } : {}),
    claimInbox: (ids, deviceId) => gate(() => store.claimInbox(ids, deviceId), []),
    tombstonedItems: (ids) => gate(() => store.tombstonedItems(ids), new Set()),
    ...(store.serverNow ? { serverNow: () => gate(() => store.serverNow!(), null) } : {}),
  };
}
