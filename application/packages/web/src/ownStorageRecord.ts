// Binding the seal to the account and purpose prevents substitution of
// another account's record or a settings blob. Storage secrets stay on
// each device and must never enter the synced record.
import { accountAuthorization } from './sessionAccount';
import { base64ToBytes, bytesToBase64, decryptJsonAad, encryptJsonAad, type SupabaseClient } from '@notes/shared';

// Inject demo and local-only guards to keep boot modules out of the lazy
// phrase change. Without guards, calls fail closed. Any guard can veto a call.
const checks: Array<() => boolean> = [];
export function guardRecordCalls(check: () => boolean): void {
  if (!checks.includes(check)) checks.push(check);
}
function isBarred(): boolean {
  if (checks.length === 0) throw new Error('own storage record: no guard handed in');
  return checks.some((c) => c());
}

/** Why the record could not be read: no answer, or no table yet (0185 not applied). */
export class RecordReadError extends Error {
  constructor(readonly code: 'no-answer' | 'no-table') {
    super(`own storage record: ${code}`);
    this.name = 'RecordReadError';
  }
}

/**
 * The row as our server holds it. `savedAt` is its `updated_at` in ms, when
 * it was last written: a move back's copies retire no sooner than a week on,
 * since each device counts its week from its own first sight of that version.
 */
export type RecordRow = { ciphertext: string; nonce: string; keyEpoch: number; savedAt?: number };

/**
 * The state of the move (T3): `moving` in (the files still ours), `active`
 * (in the person's storage), `leaving` (a move back that copies, the files
 * still in the person's storage until it switches, so no device retires our
 * copies meanwhile), `left` (moved back to ours; the storage's copies retire a
 * week on, then the record goes, PR 3).
 */
export type RecordState = 'moving' | 'active' | 'leaving' | 'left';

/** What the record holds, as this app reads it; `notes` only when the notes are in the storage (step 3). */
export type StorageRecord =
  | { kind: 's3'; endpoint: string; bucket: string; region: string; style: 'path' | 'host'; keyId: string; state: RecordState; notes?: 'storage' }
  | { kind: 'webdav'; address: string; user: string; state: RecordState; notes?: 'storage' };

/** The format of the seal; a later one would carry a new label. */
const PURPOSE = 'privacynotes:own-storage-record:v1';

const aad = (account: string) => `${PURPOSE}:${account}`;

/**
 * A name a secret would go by, compared without case or separators (secret_key,
 * aws_secret_access_key, webdavPassword, sessionToken): never sealed, whoever
 * wrote it (O11). A newer app's field of any other name rides along, so no
 * field of the record may end so (a move's place is a cursor, not a token:
 * own-storage.md 4.4). The record is flat; nothing is looked for inside a value.
 */
const SECRET_ENDINGS = ['secret', 'secretkey', 'secretaccesskey', 'password', 'token'];
function isSecretName(name: string): boolean {
  const n = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SECRET_ENDINGS.some((e) => n.endsWith(e));
}

/** Seal the record's plain object (every field, known or not) under `key`. */
export function sealRecordPlain(plain: Record<string, unknown>, key: Uint8Array, account: string): { ciphertext: string; nonce: string } {
  // Every seal, the phrase change's too: no field named as a secret goes into a record.
  plain = Object.fromEntries(Object.entries(plain).filter(([k]) => !isSecretName(k)));
  const sealed = encryptJsonAad(plain, key, aad(account));
  return { ciphertext: bytesToBase64(sealed.ciphertext), nonce: bytesToBase64(sealed.nonce) };
}

/** Open the row's plain object, or throw: a wrong key, another account, another blob, a changed byte. */
export function openRecordPlain(row: Pick<RecordRow, 'ciphertext' | 'nonce'>, key: Uint8Array, account: string): Record<string, unknown> {
  const plain = decryptJsonAad<unknown>(base64ToBytes(row.ciphertext), base64ToBytes(row.nonce), key, aad(account));
  if (plain === null || typeof plain !== 'object' || Array.isArray(plain)) throw new Error('own storage record: not an object');
  return plain as Record<string, unknown>;
}

const text = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max;

/**
 * The fields this app knows, or null when the record holds none it can use.
 * A `notes` this app does not know is no record it can use: read as absent,
 * it would send the account's notes to our server (T4: closed, never ours).
 */
export function readRecord(plain: Record<string, unknown>): StorageRecord | null {
  const state = plain.state === 'moving' || plain.state === 'active' || plain.state === 'leaving' || plain.state === 'left' ? plain.state : null;
  if (!state) return null;
  if (plain.notes !== undefined && plain.notes !== 'storage') return null;
  const notes = plain.notes === 'storage' ? { notes: 'storage' as const } : {};
  if (plain.kind === 's3') {
    const { endpoint, bucket, region, style, keyId } = plain;
    if (!text(endpoint, 2048) || !text(bucket, 63) || !text(region, 64) || (style !== 'path' && style !== 'host') || !text(keyId, 128)) return null;
    return { kind: 's3', endpoint: endpoint as string, bucket: bucket as string, region: region as string, style, keyId: keyId as string, state, ...notes };
  }
  if (plain.kind === 'webdav') {
    const { address, user } = plain;
    if (!text(address, 2048) || !text(user, 256)) return null;
    return { kind: 'webdav', address: address as string, user: user as string, state, ...notes };
  }
  return null;
}


/** The record's plain object for `record`, over what an earlier read held (unknown fields kept; the seal drops any named as a secret). */
export function recordPlain(record: StorageRecord, earlier: Record<string, unknown> | null = null): Record<string, unknown> {
  const keep = { ...earlier };
  for (const k of ['kind', 'endpoint', 'bucket', 'region', 'style', 'keyId', 'address', 'user', 'state', 'notes']) delete keep[k];
  const plain: Record<string, unknown> = { ...keep, ...record };
  return plain;
}

// Dropping the notes flag would redirect every device to the server and
// could finish Move Back with notes still in the user's storage.
export function recordOver(earlier: StorageRecord | null, next: StorageRecord): StorageRecord {
  return next.notes !== 'storage' && earlier?.notes === 'storage' ? { ...next, notes: 'storage' } : next;
}

/** The record as a device holds it after a read: what it says, the plain object to seal back, and the row's nonce. */
export type LoadedRecord = { record: StorageRecord; plain: Record<string, unknown>; nonce: string; keyEpoch: number; savedAt?: number };

/**
 * The account's record, opened with the key of its own epoch: null when the
 * account has none, `unreadable` when it does not open or holds nothing this
 * app knows (T4: no file call until it opens, never our storage instead).
 * Throws when the server did not answer.
 */
export async function loadRecord(
  supabase: SupabaseClient,
  account: string,
  keyOfEpoch: (epoch: number) => Uint8Array | null,
): Promise<LoadedRecord | null | 'unreadable'> {
  const row = await readRecordRow(supabase, account);
  return row ? openRow(row, account, keyOfEpoch) : null;
}

/** A row opened with the key of its own epoch, or `unreadable`. */
function openRow(row: RecordRow, account: string, keyOfEpoch: (epoch: number) => Uint8Array | null): LoadedRecord | 'unreadable' {
  const key = keyOfEpoch(row.keyEpoch);
  if (!key) return 'unreadable';
  try {
    const plain = openRecordPlain(row, key, account);
    const record = readRecord(plain);
    return record ? { record, plain, nonce: row.nonce, keyEpoch: row.keyEpoch, ...(row.savedAt !== undefined && { savedAt: row.savedAt }) } : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

/**
 * Remove a record this device cannot open, on the person's word: a phrase
 * change cannot seal again what no device opens, so without this the
 * account could never change its phrase. The row is read once more first: one
 * that opens now (another device saved a new one meanwhile) stays, and the
 * delete goes over the row it read only. Nothing in the storage itself is
 * touched. Throws `RecordSaveError('no-answer')` when the server did not answer.
 */
export async function removeUnreadableRecord(
  supabase: SupabaseClient,
  account: string,
  keyOfEpoch: (epoch: number) => Uint8Array | null,
): Promise<'removed' | 'opens' | 'moved'> {
  // The demo and a local-only vault have no record to remove (7.2).
  if (isBarred()) throw new RecordSaveError('no-answer');
  let row: RecordRow | null;
  try {
    row = await readRecordRow(supabase, account);
  } catch {
    throw new RecordSaveError('no-answer');
  }
  if (!row) return 'removed';
  if (openRow(row, account, keyOfEpoch) !== 'unreadable') return 'opens';
  return removeRecord(supabase, account, row.nonce);
}

/**
 * Remove the record over the row that was read, once a move back is over and
 * the storage's copies are gone (PR 3): 'moved' when another device saved
 * since, and the row stays. Throws `RecordSaveError('no-answer')` when the
 * server did not answer.
 */
export async function removeRecord(supabase: SupabaseClient, account: string, nonce: string): Promise<'removed' | 'moved'> {
  // The demo and a local-only vault have no record to remove (7.2).
  if (isBarred()) throw new RecordSaveError('no-answer');
  const { data, error } = await supabase.from('own_storage_records').delete().eq('user_pubkey', account).eq('nonce', nonce).select('nonce');
  if (error) throw new RecordSaveError('no-answer');
  return Array.isArray(data) && data.length === 1 ? 'removed' : 'moved';
}

/** Why a save did not land: the server did not answer, or the row moved since it was read (another device saved). */
export class RecordSaveError extends Error {
  constructor(readonly code: 'no-answer' | 'moved') {
    super(code);
    this.name = 'RecordSaveError';
  }
}

/**
 * Seal `record` under the account's current key and save it. A first save
 * inserts, and refuses when a row appeared meanwhile; a later one replaces
 * only the row it read (by its nonce), so two devices never overwrite each
 * other unseen. Unknown fields of the earlier read ride along.
 */
export async function saveRecord(
  supabase: SupabaseClient,
  account: string,
  record: StorageRecord,
  key: { key: Uint8Array; epoch: number },
  earlier: Pick<LoadedRecord, 'plain' | 'nonce'> | null,
): Promise<{ nonce: string; savedAt: number }> {
  // The demo and a local-only vault have no server to save to (7.2).
  if (isBarred()) throw new RecordSaveError('no-answer');
  const sealed = sealRecordPlain(recordPlain(record, earlier?.plain ?? null), key.key, account);
  const at = new Date();
  const row = { ciphertext: sealed.ciphertext, nonce: sealed.nonce, key_epoch: key.epoch, updated_at: at.toISOString() };
  if (!earlier) {
    const { error } = await supabase.from('own_storage_records').insert({ user_pubkey: account, ...row });
    if (error) throw new RecordSaveError((error as { code?: string }).code === '23505' ? 'moved' : 'no-answer');
    return { nonce: sealed.nonce, savedAt: at.getTime() };
  }
  const { data, error } = await supabase.from('own_storage_records').update(row).eq('user_pubkey', account).eq('nonce', earlier.nonce).select('nonce');
  if (error) throw new RecordSaveError('no-answer');
  if (!Array.isArray(data) || data.length !== 1) throw new RecordSaveError('moved');
  return { nonce: sealed.nonce, savedAt: at.getTime() };
}

/** PostgREST's "no such table" and PostgreSQL's own: the migration is not applied yet. */
const MISSING_TABLE = new Set(['PGRST205', '42P01']);

/**
 * A record sealed under an earlier epoch's key, sealed again under the
 * current one. A first save that raced a phrase change on another device can
 * land under the replaced key, which the phrase change could not see; the
 * next device that opens it moves it on. Answers the record as it now stands;
 * an older one when the save did not land, which the next open retries.
 */
export async function resealIfStale(
  supabase: SupabaseClient,
  account: string,
  loaded: LoadedRecord,
  current: { key: Uint8Array; epoch: number },
): Promise<LoadedRecord> {
  if (loaded.keyEpoch >= current.epoch) return loaded;
  try {
    const { nonce, savedAt } = await saveRecord(supabase, account, loaded.record, current, loaded);
    return { ...loaded, nonce, savedAt, keyEpoch: current.epoch, plain: recordPlain(loaded.record, loaded.plain) };
  } catch {
    return loaded;
  }
}

/** The account's row as the server holds it now, or null when it has none. Throws when the server did not answer. */
export async function readRecordRow(supabase: SupabaseClient, account: string): Promise<RecordRow | null> {
  // The demo and a local-only vault have no server, and so no record (7.2).
  if (isBarred()) return null;
  const authorization = await accountAuthorization(supabase, account);
  if (!authorization) throw new RecordReadError('no-answer');
  const { data, error } = await supabase.from('own_storage_records').select('ciphertext, nonce, key_epoch, updated_at')
    .eq('user_pubkey', account).maybeSingle().setHeader('Authorization', authorization);
  // Before the owner applies 0185 there is no table: `no-table`, which the
  // phrase change reads as no record
  // , and so does the file layer's
  // chooser (ownStorageUse.ts): with no table no account has a record, so its
  // files stay in our storage. The tab shows the setup with a line that it
  // cannot be saved on this server.
  if (error) throw new RecordReadError(MISSING_TABLE.has((error as { code?: string }).code ?? '') ? 'no-table' : 'no-answer');
  if (!(await accountAuthorization(supabase, account))) throw new RecordReadError('no-answer');
  if (!data) return null;
  const row = data as { ciphertext: unknown; nonce: unknown; key_epoch: unknown; updated_at?: unknown };
  if (typeof row.ciphertext !== 'string' || typeof row.nonce !== 'string' || typeof row.key_epoch !== 'number') throw new Error('own storage record: bad row');
  // The time only dates the card's line; a row without a readable one still opens.
  const savedAt = typeof row.updated_at === 'string' ? Date.parse(row.updated_at) : NaN;
  return { ciphertext: row.ciphertext, nonce: row.nonce, keyEpoch: row.key_epoch, ...(Number.isFinite(savedAt) && { savedAt }) };
}
