/**
 * Local at-rest seal: the Dexie middleware that encrypts note content in
 * IndexedDB. Indexes and sync bookkeeping stay plain. A write seals or throws,
 * never falls back to plaintext.
 */
import type { DBCore, DBCoreSchema, DBCoreTable, Middleware } from 'dexie';
import {
  encryptJsonAad,
  decryptJsonAad,
  encryptBytesAad,
  decryptBytesAad,
  bytesToBase64,
  base64ToBytes,
} from '@notes/shared';
import { hasLocalDataKey, localDataKeyCopy, onLocalDataKeyCleared, onLocalDataKeyReplaced } from './localKey';
import { onLockWipe } from './lockWipe';
import { currentKeyEpoch, epochMarker, epochOf, holdsEpoch, KeyEpochUnknown, onKeyEpochChange, openWithRing, openWithRingAt } from './keyRing';
import { isDemoMode } from './demo';
import { logAuthEvent } from './authDiag';

const SEAL_VERSION = 1;
const AAD_PREFIX = 'pn-local-v1';

// The key epoch `e` sits inside each envelope, never at the top of the row: the
// update path hands mutate a merged row with a stale `sv` and no blob. Each
// envelope opens with its own epoch's key, so a re-seal cut short still opens.
export type RawRow = Record<string, unknown> & {
  sv?: number;
  sealed?: { n: unknown; ct: unknown; e?: unknown };
  metaSealed?: { n: string; ct: string; e?: unknown; scoped?: true };
};

interface TableSealConfig {
  /** Primary-key field, the AAD id source. */
  pk: string;
  /** AAD table tag - pinned by the format fixtures, never rename. */
  aad: string;
  mode: 'json' | 'bytes';
  /** json mode: content fields that move into the sealed payload. */
  fields?: readonly string[];
  /** bytes mode: the Uint8Array field sealed raw. */
  bytesField?: string;
  /** bytes mode: an optional JSON side field (attachment meta). */
  jsonField?: string;
  /** notes only: map dirty 1 -> 2 on seal. A bundle without the seal reader
   *  pushes only dirty 1, so a stale tab never pushes a gutted payload. */
  fenceDirty?: boolean;
  /** json mode: a field sealed in its own envelope, `<field>Sealed`,
   *  and never unsealed by a read. It stays out of `fields` because a
   *  bundle that predates it refuses a payload carrying a key it does
   *  not know: an envelope it carries through untouched keeps a
   *  rollback or a stale tab able to open every row. */
  sideField?: string;
  /** json mode: fields that moved into the payload after the first format.
   *  Read from either place; written inside only while rowTypeSealActive(),
   *  because a bundle that predates the move refuses such a payload. */
  lateFields?: readonly string[];
}

/** The tables the middleware covers, and what it seals in each. */
const SEALED_TABLES: Record<string, TableSealConfig> = {
  notes: {
    pk: 'id',
    aad: 'notes',
    mode: 'json',
    fields: ['title', 'body', 'tags', 'trackers', 'taskAlertId'],
    fenceDirty: true,
    sideField: 'syncBase',
    lateFields: ['type'],
  },
  editorDocCache: { pk: 'noteId', aad: 'editorDocCache', mode: 'json', fields: ['body', 'json'] },
  imageCache: { pk: 'id', aad: 'img', mode: 'bytes', bytesField: 'data' },
  attachmentCache: { pk: 'id', aad: 'att', mode: 'bytes', bytesField: 'data', jsonField: 'meta' },
  // The text a sync pull replaced (replacedCopies.ts): the note's own fields.
  replacedCopies: { pk: 'id', aad: 'replaced', mode: 'json', fields: ['title', 'body', 'tags', 'trackers', 'locked'], lateFields: ['type'] },
  // The day ledger (dayLedger.ts): the counts of writing over time. Only the
  // day stays readable, as the key the queries walk.
  dayLedger: { pk: 'date', aad: 'ledger', mode: 'json', fields: ['words', 'edits', 'creates', 'hours', 'estimated'] },
  // The text read out of files for search inside them: only the blob id and
  // the time stay readable.
  attachmentTextCache: { pk: 'blobId', aad: 'attText', mode: 'json', fields: ['text', 'pages', 'source', 'filename'] },
};

/** Thrown when a sealed row is read and no usable key is registered: loud,
 *  never a silently empty list. */
export class LocalSealKeyMissing extends Error {
  constructor() {
    super('sealed row read with no local data key registered');
    this.name = 'LocalSealKeyMissing';
  }
}

/**
 * Thrown when a sealed row names a key epoch this device holds no key for
 * (keyRing.ts). A missing key, not a damaged row: every caller that waits
 * for a key waits for this one too, and no read drops the row from a list,
 * so nothing that counts or scans the rows can act on a shorter list.
 */
export class LocalSealEpochUnknown extends LocalSealKeyMissing {
  constructor(table: string, id: unknown) {
    super();
    this.name = 'LocalSealEpochUnknown';
    this.message = `sealed row of an unknown key epoch: ${table}/${String(id)}`;
  }
}

/** Open one envelope with the local key of its epoch. A missing current key
 *  throws LocalSealKeyMissing, an epoch this device does not hold throws
 *  LocalSealEpochUnknown, and anything else is the decrypt error itself.
 *  Callers holding a batch-scoped key copy may pass `sharedKey` to avoid
 *  copying and zeroing the key once per row across 200k rows. */
function openLocal<T>(
  table: string,
  id: unknown,
  marker: unknown,
  open: (key: Uint8Array) => T,
  sharedKey?: Uint8Array,
  onStale?: () => void,
): T {
  const key = sharedKey ?? requireKey();
  try {
    const opened = openWithRingAt('local', key, open, epochOf(marker));
    if (opened.epoch !== currentKeyEpoch()) {
      onStale?.();
      noteStaleRead();
    }
    return opened.value;
  } catch (err) {
    if (err instanceof KeyEpochUnknown) throw new LocalSealEpochUnknown(table, id);
    throw err;
  } finally {
    if (!sharedKey) key.fill(0);
  }
}

// A read opened an envelope with the key of an earlier epoch: the row is
// sealed under a key the background pass replaces. localSweep.ts listens and
// starts the re-seal sweep, so old rows that are read re-seal soon (lazy on
// read), not only at the next session's sweep.
let staleReadListener: (() => void) | null = null;

/** The re-seal sweep's hook for a read that needed a ring key. */
export function onStaleSealRead(cb: (() => void) | null): void {
  staleReadListener = cb;
}

function noteStaleRead(): void {
  try {
    staleReadListener?.();
  } catch {
    /* the read itself never fails over the notice */
  }
}

/** Thrown when a sealed row fails to open (wrong key, tamper, moved blob). */
export class LocalSealReadError extends Error {
  constructor(table: string, id: unknown, cause?: unknown) {
    super(`sealed row failed to open: ${table}/${String(id)}`);
    this.name = 'LocalSealReadError';
    this.cause = cause;
  }
}

/**
 * Whether the shipped app writes sealed rows. main.tsx and the sync
 * simulator's devices start from it, so the suite runs the mode users run.
 * false is the reader release: sealed rows open, writes land plaintext.
 */
export const SEALED_WRITES_IN_PRODUCTION = true;

let sealedWrites = false;

/** The mode switch main.tsx sets at boot from SEALED_WRITES_IN_PRODUCTION. */
export function setSealedWrites(on: boolean): void {
  sealedWrites = on;
}

/** True in the writer release. The writer-gen listener reads this so a
 *  sealed-writer tab never reloads itself on another writer's announce. */
export function sealedWritesOn(): boolean {
  return sealedWrites;
}

/**
 * Whether a sealed write puts the row type inside the payload. When false
 * (compatibility tests) this bundle writes the plain row-type layout older
 * bundles expect.
 */
export const ROW_TYPE_SEALED_IN_PRODUCTION = true;

let rowTypeSealed = false;

/** The switch main.tsx sets at boot from ROW_TYPE_SEALED_IN_PRODUCTION. */
export function setRowTypeSealed(on: boolean): void {
  rowTypeSealed = on;
}

// True when the open database has a `type` index on notes: only an older
// bundle adds it back on open, and it cannot see a row whose type is sealed,
// so this bundle stops sealing it. The sweep also sets it inside each write
// transaction, since its connection can reopen before the app's does.
let olderBundleIndex = false;

/** Read the gate from a connection's installed schema (Dexie rebuilds the
 *  core schema at every open, and no version change lands inside an open
 *  transaction). */
export function noteInstalledSchema(schema: DBCoreSchema, log = true): void {
  const indexed = !!schema.tables.find((t) => t.name === 'notes')?.indexes.some((i) => i.name === 'type');
  // Once a profile meets an older bundle the move stays off until a schema
  // version drops the index again; the breadcrumb says why. Only the sweep
  // logs: the middleware also runs inside an upgrade, before it drops the index.
  if (log && indexed && !olderBundleIndex && rowTypeSealed) logAuthEvent('seal:type-gate-closed', {});
  olderBundleIndex = indexed;
}

/** The switch on, and no bundle that predates the move has opened this
 *  database since its last schema change. */
export function rowTypeSealActive(): boolean {
  return rowTypeSealed && !olderBundleIndex;
}

// Bounded O(1) LRU unseal memo, JSON tables only: keeps hot/recently-edited
// notes instant without pinning ~100 MB of duplicate base64 ciphertext on a
// 200k-item vault (which matters on iOS WebKit's tight jetsam ceiling).
// The plaintext sits at the trust level of the React notes state beside it.
const MEMO_MAX_CT_CHARS = 24 * 1024 * 1024;
const MEMO_MAX_ENTRIES = 5_000;
const memo = new Map<string, { n: string; ct: string; payload: Record<string, unknown> }>();
let memoChars = 0;
let sealLifetime = 0;
export function localSealLifetime(): number { return sealLifetime; }

let memoGeneration = 0;

function memoKey(table: string, id: unknown): string {
  return `${table}:${String(id)}`;
}

function evictMemo(key: string): void {
  const prev = memo.get(key);
  if (prev) {
    memoChars -= prev.ct.length;
    memo.delete(key);
  }
}

function memoSet(table: string, id: unknown, n: string, ct: string, payload: Record<string, unknown>): void {
  const key = memoKey(table, id);
  evictMemo(key);
  if (ct.length > MEMO_MAX_CT_CHARS) return;
  while (memo.size >= MEMO_MAX_ENTRIES || memoChars + ct.length > MEMO_MAX_CT_CHARS) {
    const oldestKey = memo.keys().next().value;
    if (oldestKey === undefined) break;
    evictMemo(oldestKey);
  }
  memo.set(key, { n, ct, payload: structuredClone(payload) });
  memoChars += ct.length;
}

/** Plaintext leaves memory with the key - wired below via the key
 *  registry's cleared-callback, so no call site can forget it. */
function clearUnsealMemo(): void {
  sealLifetime++;
  memoGeneration++;
  memo.clear();
  memoChars = 0;
}
onLocalDataKeyCleared(clearUnsealMemo);
onLocalDataKeyReplaced(clearUnsealMemo);
onKeyEpochChange(clearUnsealMemo);
onLockWipe(clearUnsealMemo);

/** The AAD of one sealed record: the table tag and the record id, so a
 *  ciphertext moved onto another row or table fails to open. Also the
 *  sealed part of the settings cache (settingsSeal.ts), outside Dexie. */
export function localAad(tag: string, id: unknown): string {
  return `${AAD_PREFIX}:${tag}:${String(id)}`;
}

function aadFor(cfg: TableSealConfig, id: unknown): string {
  return localAad(cfg.aad, id);
}

function requireKey(): Uint8Array {
  const key = localDataKeyCopy();
  if (!key) throw new LocalSealKeyMissing();
  return key;
}

function sideSlot(field: string): string {
  return `${field}Sealed`;
}

/** Its own AAD tag, so neither envelope authenticates in the other's slot. */
function sideAad(cfg: TableSealConfig, id: unknown): string {
  return `${AAD_PREFIX}:${cfg.aad}.${cfg.sideField}:${String(id)}`;
}

/** Move a plain side value into its envelope; a row without one comes
 *  back as it is. An explicit undefined drops the envelope as well. */
function sealSideField(cfg: TableSealConfig, row: RawRow, sharedKey?: Uint8Array): RawRow {
  const f = cfg.sideField;
  if (!f || !(f in row)) return row;
  const out: RawRow = { ...row };
  const value = out[f];
  delete out[f];
  if (value === undefined) {
    delete out[sideSlot(f)];
    return out;
  }
  const key = sharedKey ?? requireKey();
  try {
    const { ciphertext, nonce } = encryptJsonAad(value, key, sideAad(cfg, row[cfg.pk]));
    out[sideSlot(f)] = { n: bytesToBase64(nonce), ct: bytesToBase64(ciphertext), ...epochMarker() };
  } finally {
    if (!sharedKey) key.fill(0);
  }
  return out;
}

// ------------------------------------------------------------------
// JSON mode
// ------------------------------------------------------------------

// Nonce and ciphertext as base64 strings: Dexie's liveQuery cache does not
// preserve Uint8Array fields.
function sealJsonPayload(
  table: string,
  cfg: TableSealConfig,
  row: RawRow,
  merged: Record<string, unknown>,
  sharedKey?: Uint8Array,
): RawRow {
  // A late field goes inside while the move is on, and beside the blob,
  // where every bundle reads it, while it is off.
  const inside = rowTypeSealActive();
  const payload = { ...merged };
  const beside: Record<string, unknown> = {};
  for (const f of cfg.lateFields ?? []) {
    if (payload[f] === undefined) delete payload[f];
    else if (!inside) {
      beside[f] = payload[f];
      delete payload[f];
    }
  }
  const key = sharedKey ?? requireKey();
  let ciphertext: Uint8Array;
  let nonce: Uint8Array;
  try {
    ({ ciphertext, nonce } = encryptJsonAad(payload, key, aadFor(cfg, row[cfg.pk])));
  } finally {
    if (!sharedKey) key.fill(0);
  }
  const n = bytesToBase64(nonce);
  const ct = bytesToBase64(ciphertext);
  const out: RawRow = { ...row, sv: SEAL_VERSION, sealed: { n, ct, ...epochMarker() } };
  for (const f of cfg.fields!) delete out[f];
  if (inside) for (const f of cfg.lateFields ?? []) delete out[f];
  Object.assign(out, beside);
  if (cfg.fenceDirty && out.dirty === 1) out.dirty = 2;
  if (hasLocalDataKey(sharedKey)) memoSet(table, row[cfg.pk], n, ct, payload);
  return out;
}

function openJsonPayload(
  table: string,
  cfg: TableSealConfig,
  row: RawRow,
  sharedKey?: Uint8Array,
  generation = memoGeneration,
): Record<string, unknown> {
  const n = row.sealed!.n as string;
  const ct = row.sealed!.ct as string;
  // A hit must match nonce AND ciphertext: a tampered ct under a kept
  // nonce must fail like any tamper, never be papered over by a cache.
  const key = memoKey(table, row[cfg.pk]);
  let cacheable = generation === memoGeneration && epochOf(row.sealed!.e) === currentKeyEpoch() && hasLocalDataKey(sharedKey);
  const cached = cacheable && memo.get(key);
  if (cached && cached.n === n && cached.ct === ct) {
    // Refresh LRU recency in O(1).
    memo.delete(key);
    memo.set(key, cached);
    return structuredClone(cached.payload);
  }
  try {
    const payload = openLocal(
      table,
      row[cfg.pk],
      row.sealed!.e,
      (k) => decryptJsonAad<Record<string, unknown>>(
        base64ToBytes(ct),
        base64ToBytes(n),
        k,
        aadFor(cfg, row[cfg.pk]),
      ),
      sharedKey,
      () => { cacheable = false; },
    );
    // A payload that decrypts but does not fit this table's shape is a
    // read failure, never a bag of foreign fields spread onto the row.
    if (
      payload === null ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      !Object.keys(payload).every((k) => cfg.fields!.includes(k) || !!cfg.lateFields?.includes(k))
    ) {
      throw new Error('payload shape does not match table');
    }
    if (cacheable) memoSet(table, row[cfg.pk], n, ct, payload);
    return payload;
  } catch (err) {
    if (err instanceof LocalSealKeyMissing) throw err;
    throw new LocalSealReadError(table, row[cfg.pk], err);
  }
}

// ------------------------------------------------------------------
// Bytes mode
// ------------------------------------------------------------------

// The bytes seal raw: a JSON detour would multiply a large blob several-fold.
function sealBytesRow(cfg: TableSealConfig, row: RawRow, sharedKey?: Uint8Array): RawRow {
  const key = sharedKey ?? requireKey();
  try {
    const out: RawRow = { ...row, sv: SEAL_VERSION };
    const data = row[cfg.bytesField!] as Uint8Array;
    const { ciphertext, nonce } = encryptBytesAad(data, key, aadFor(cfg, row[cfg.pk]));
    out.sealed = { n: nonce, ct: ciphertext, ...epochMarker() };
    delete out[cfg.bytesField!];
    if (cfg.jsonField && cfg.jsonField in row) {
      const meta = encryptJsonAad(row[cfg.jsonField!], key, aadFor(cfg, row[cfg.pk]));
      out.metaSealed = { n: bytesToBase64(meta.nonce), ct: bytesToBase64(meta.ciphertext), ...epochMarker() };
      delete out[cfg.jsonField!];
    }
    return out;
  } finally {
    if (!sharedKey) key.fill(0);
  }
}

function unsealBytesRow(table: string, cfg: TableSealConfig, row: RawRow, sharedKey?: Uint8Array): RawRow {
  const id = row[cfg.pk];
  try {
    const out: RawRow = { ...row };
    out[cfg.bytesField!] = openLocal(
      table,
      id,
      row.sealed!.e,
      (key) => decryptBytesAad(
        row.sealed!.ct as Uint8Array,
        row.sealed!.n as Uint8Array,
        key,
        aadFor(cfg, id),
      ),
      sharedKey,
    );
    delete out.sealed;
    const meta = row.metaSealed;
    if (cfg.jsonField && meta) {
      out[cfg.jsonField!] = openLocal(
        table,
        id,
        meta.e,
        (key) => decryptJsonAad(
          base64ToBytes(meta.ct),
          base64ToBytes(meta.n),
          key,
          meta.scoped === true ? localAad(`${cfg.aad}.${cfg.jsonField}`, id) : aadFor(cfg, id),
        ),
        sharedKey,
      );
      delete out.metaSealed;
    }
    delete out.sv;
    return out;
  } catch (err) {
    if (err instanceof LocalSealKeyMissing) throw err;
    throw new LocalSealReadError(table, id, err);
  }
}

// ------------------------------------------------------------------
// Row-level API (the middleware and the sweep share these)
// ------------------------------------------------------------------

/** True when the raw row is in the sealed format. */
export function isSealedRow(row: unknown): boolean {
  const r = row as RawRow | null | undefined;
  return !!r && r.sv === SEAL_VERSION && !!r.sealed;
}

/** Seal one row for storage into a copy: the caller's object and Dexie's
 *  frozen cache rows are never mutated. Also the sweep's conversion primitive. */
export function sealRow(table: string, row: RawRow, sharedKey?: Uint8Array): RawRow {
  const cfg = SEALED_TABLES[table];
  if (!cfg) return row;
  if (cfg.mode === 'bytes') {
    if (isSealedRow(row)) return row;
    return sealBytesRow(cfg, row, sharedKey);
  }
  const r = sealSideField(cfg, row, sharedKey);
  const present = cfg.fields!.filter((f) => f in r);
  // A late field beside the blob is either a lower layer's patch or the
  // earlier format; it has to move in only while the move is on.
  const late = (cfg.lateFields ?? []).filter((f) => r[f] !== undefined);
  if (isSealedRow(r)) {
    // A genuinely sealed raw row. Plaintext fields beside the blob mean
    // a lower layer patched the stored value: merge and re-seal.
    if (present.length === 0 && (late.length === 0 || !rowTypeSealActive())) return r;
    const payload = openJsonPayload(table, cfg, r, sharedKey);
    const merged = { ...payload };
    for (const f of [...present, ...late]) merged[f] = r[f];
    return sealJsonPayload(table, cfg, r, merged, sharedKey);
  }
  // Plaintext row - including modify/update values, which carry a stale
  // sv marker and no blob. The blob decides, never the marker.
  const payload: Record<string, unknown> = {};
  for (const f of cfg.fields!) payload[f] = r[f];
  for (const f of late) payload[f] = r[f];
  return sealJsonPayload(table, cfg, r, payload, sharedKey);
}

/**
 * True when the sweep has work on this row: not sealed, or the move is on and
 * a late field sits beside the blob. A row whose epoch key this device lacks
 * waits for its key. Reads the markers only, no crypto.
 */
export function sealPending(table: string, row: RawRow): boolean {
  const cfg = SEALED_TABLES[table];
  if (!cfg) return false;
  if (!isSealedRow(row)) return true;
  if (!rowTypeSealActive() || !(cfg.lateFields ?? []).some((f) => row[f] !== undefined)) return false;
  // Moving the field opens the main blob only; the side envelope is carried.
  return holdsEpoch(epochOf(row.sealed?.e));
}

/**
 * A row's side field in whatever form the row holds it, the plain value or
 * its envelope, for a writer that rebuilds the row from scratch and must
 * keep it (a restore replacing a note it matched by id).
 */
export function carrySideField(table: string, row: object): Record<string, unknown> {
  const f = SEALED_TABLES[table]?.sideField;
  if (!f) return {};
  const r = row as RawRow;
  const out: Record<string, unknown> = {};
  if (r[f] !== undefined) out[f] = r[f];
  if (r[sideSlot(f)] !== undefined) out[sideSlot(f)] = r[sideSlot(f)];
  return out;
}

/**
 * A row's side field, for sync.ts. A plain value is the newer one when a row
 * carries both. An envelope that does not open reads as absent: the field is
 * advisory, and a note never becomes unreadable over it.
 */
export function readSideField(table: string, row: object): unknown {
  const cfg = SEALED_TABLES[table];
  const f = cfg?.sideField;
  if (!cfg || !f) return undefined;
  const r = row as RawRow;
  if (r[f] !== undefined) return r[f];
  const env = r[sideSlot(f)] as { n?: unknown; ct?: unknown; e?: unknown } | undefined;
  if (!env || typeof env.n !== 'string' || typeof env.ct !== 'string') return undefined;
  const { n, ct } = env;
  const key = localDataKeyCopy();
  if (!key) return undefined;
  try {
    return openWithRing('local', key, (k) => decryptJsonAad(base64ToBytes(ct), base64ToBytes(n), k, sideAad(cfg, r[cfg.pk])), epochOf(env.e));
  } catch {
    // An epoch this device does not hold reads as absent too; the envelope
    // stays on the row until a write replaces the base.
    logAuthEvent('seal:side-open-failed', { ref: String(r[cfg.pk]).slice(0, 8), message: table });
    return undefined;
  } finally {
    key.fill(0);
  }
}

/** Open one raw row into the plaintext shape. Throws; never partial. */
export function unsealRow(table: string, row: RawRow, sharedKey?: Uint8Array, generation = memoGeneration): RawRow {
  const cfg = SEALED_TABLES[table];
  if (!cfg || !isSealedRow(row)) return row;
  if (cfg.mode === 'bytes') return unsealBytesRow(table, cfg, row, sharedKey);
  const payload = openJsonPayload(table, cfg, row, sharedKey, generation);
  const out: RawRow = { ...row, ...payload };
  // A late field beside the blob is newer than the one inside (3.1).
  for (const f of cfg.lateFields ?? []) if (row[f] !== undefined) out[f] = row[f];
  delete out.sealed;
  return out;
}

/**
 * A stored row sealed again under the current local key, or null when there is
 * nothing to do (see resealPending). Plain fields stay, so `updatedAt`,
 * `syncedNonce` and the dirty value do not move. Throws what unsealRow throws.
 */
export function resealRow(table: string, row: RawRow): RawRow | null {
  if (!resealPending(table, row)) return null;
  const cfg = SEALED_TABLES[table]!;
  const now = currentKeyEpoch();
  const side = cfg.sideField ? (row[sideSlot(cfg.sideField)] as { e?: unknown } | undefined) : undefined;
  const plain = unsealRow(table, row);
  if (cfg.sideField && side && epochOf(side.e) !== now) {
    const value = readSideField(table, row);
    // A side envelope that does not open stays as it is: the field is
    // advisory, and the next write of the base replaces it.
    if (value !== undefined) {
      plain[cfg.sideField] = value;
      delete plain[sideSlot(cfg.sideField)];
    }
  }
  return sealRow(table, plain);
}

/** True when resealRow would seal the row again: sealed writes on, and an
 *  envelope an earlier epoch sealed whose key this device holds, with every
 *  stale envelope's key held. Reads the markers only, no crypto. */
export function resealPending(table: string, row: RawRow): boolean {
  const cfg = SEALED_TABLES[table];
  if (!cfg || !sealedWrites || !isSealedRow(row)) return false;
  const now = currentKeyEpoch();
  const side = cfg.sideField ? (row[sideSlot(cfg.sideField)] as { e?: unknown } | undefined) : undefined;
  const envelopes = [row.sealed, row.metaSealed, side].filter((env): env is { e?: unknown } => !!env && typeof env === 'object');
  const stale = envelopes.filter((env) => epochOf(env.e) !== now);
  return stale.length > 0 && stale.every((env) => holdsEpoch(epochOf(env.e)));
}

/** The tables the seal covers, for the re-seal sweep. */
export function sealedTableNames(): string[] {
  return Object.keys(SEALED_TABLES);
}

// A skipped row still occupies a slot in the raw page. Follow its cursor
// and count failures across the whole list, separately for concurrent readers.
type NotePage = { failures: number; sealed: number; size: number; lastId: string };
const notePages = new WeakMap<object, NotePage>();
export function trackNotePage(transaction: IDBTransaction, page: NotePage): void {
  notePages.set(transaction, page);
}

/**
 * Drop an isolated bad row with a breadcrumb; throw when a dirty row fails
 * (it exists nowhere else) or failures correlate (the key or format is wrong).
 * A keyed read leaves `undefined` in a bad row's slot: a caller pairing results
 * with its keys by index would otherwise read every later row off by one.
 */
function unsealList(
  table: string,
  rows: (RawRow | undefined)[],
  keyed: boolean,
  generation: number,
  page?: NotePage,
): (RawRow | undefined)[] {
  const out: (RawRow | undefined)[] = [];
  let failures = 0;
  let sealedCount = 0;
  let sharedKey: Uint8Array | undefined;
  try {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || !isSealedRow(row)) {
        out.push(row);
        continue;
      }
      sealedCount++;
      // Acquire the local key copy once for the whole batch rather than once per row.
      if (!sharedKey) sharedKey = localDataKeyCopy() ?? undefined;
      try {
        out.push(unsealRow(table, row, sharedKey, generation));
      } catch (err) {
        if (err instanceof LocalSealKeyMissing) throw err;
        if ((row as { dirty?: number }).dirty === 1 || (row as { dirty?: number }).dirty === 2) {
          throw err;
        }
        failures++;
        if (keyed) out.push(undefined);
        // The table rides in `message`: a console read shows it, the public
        // support report does not, because one local name matches a server one.
        logAuthEvent('seal:row-open-failed', {
          ref: String(row[SEALED_TABLES[table]!.pk]).slice(0, 8),
          message: table,
        });
      }
    }
  } finally {
    if (sharedKey) sharedKey.fill(0);
  }
  if (page) {
    page.failures += failures;
    page.sealed += sealedCount;
    page.size = rows.length;
    page.lastId = String(rows[rows.length - 1]?.id ?? '');
  }
  if ((page?.failures ?? failures) > 5 || (sealedCount > 0 && failures / sealedCount > 0.1)) {
    throw new LocalSealReadError(table, `${page?.failures ?? failures} of ${page?.sealed ?? sealedCount} rows`, undefined);
  }
  return out;
}

/**
 * The DBCore middleware. Register on the Dexie instance BEFORE open.
 * Read surfaces always open sealed rows; mutate seals only when
 * sealed writes are on.
 */
export function localSealMiddleware(): Middleware<DBCore> {
  return {
    stack: 'dbcore',
    name: 'localSeal',
    create(down: DBCore): DBCore {
      // The demo phrase is a public constant and its database is throwaway.
      if (isDemoMode()) return down;
      noteInstalledSchema(down.schema, false);
      return {
        ...down,
        table(name: string): DBCoreTable {
          const t = down.table(name);
          const cfg = SEALED_TABLES[name];
          if (!cfg) return t;
          return {
            ...t,
            async get(req) {
              const generation = memoGeneration;
              const row = (await t.get(req)) as RawRow | undefined;
              if (!row || !isSealedRow(row)) return row;
              return unsealRow(name, row, undefined, generation);
            },
            async getMany(req) {
              const generation = memoGeneration;
              const rows = (await t.getMany(req)) as (RawRow | undefined)[];
              return unsealList(name, rows, true, generation);
            },
            async query(req) {
              const generation = memoGeneration;
              const res = await t.query(req);
              if (!req.values) return res;
              const page = name === 'notes' ? notePages.get(req.trans) : undefined;
              if (page) notePages.delete(req.trans);
              return { ...res, result: unsealList(name, res.result as RawRow[], false, generation, page) };
            },
            async openCursor(req) {
              const generation = memoGeneration;
              const cursor = await t.openCursor(req);
              if (!cursor) return cursor;
              // A Proxy with method binding, not Object.create: browsers
              // brand-check cursors and throw "Illegal invocation" (the test
              // IndexedDB never does). A failing row throws from the value
              // read: a silently skipped value would corrupt a scan's result.
              return new Proxy(cursor, {
                get: (target, prop) => {
                  if (prop === 'value') {
                    const row = target.value as RawRow;
                    if (!isSealedRow(row)) return row;
                    return unsealRow(name, row, undefined, generation);
                  }
                  const v = Reflect.get(target, prop, target);
                  return typeof v === 'function' ? v.bind(target) : v;
                },
              });
            },
            async mutate(req) {
              if (req.type === 'delete' || req.type === 'deleteRange') {
                // A read can finish during the delete or after it. Fence both
                // sides so neither read can refill a deleted row's cache entry.
                const evict = () => {
                  memoGeneration++;
                  if (req.type === 'delete') {
                    for (const id of req.keys) evictMemo(memoKey(name, id));
                  } else {
                    for (const key of memo.keys()) if (key.startsWith(name + ':')) evictMemo(key);
                  }
                };
                evict();
                try { return await t.mutate(req); } finally { evict(); }
              }
              if (!sealedWrites) return t.mutate(req);
              if (req.type === 'add' || req.type === 'put') {
                const rawValues = req.values as RawRow[];
                let values: RawRow[];
                if (rawValues.length > 1) {
                  const batchKey = localDataKeyCopy() ?? undefined;
                  try {
                    values = rawValues.map((v) => sealRow(name, v, batchKey));
                  } finally {
                    if (batchKey) batchKey.fill(0);
                  }
                } else {
                  values = rawValues.map((v) => sealRow(name, v));
                }
                const sealedReq = {
                  ...req,
                  values,
                } as typeof req & { criteria?: unknown; changeSpec?: unknown };
                // A lower layer would re-apply these as plaintext.
                delete sealedReq.criteria;
                delete sealedReq.changeSpec;
                return t.mutate(sealedReq);
              }
              return t.mutate(req);
            },
          };
        },
      };
    },
  };
}
