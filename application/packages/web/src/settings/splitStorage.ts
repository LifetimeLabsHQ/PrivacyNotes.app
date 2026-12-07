// The split settings row of own storage (step 3): the server row with the PIN
// group and a pointer, and the s/<hex> object with everything else. Part of
// the settings sync; userSettings.ts is the public entry point.
import { encryptJson, decryptJson, bytesToBase64, base64ToBytes } from '@notes/shared';
import type { UserSettings } from '../userSettingsShape';
import { currentKeyEpoch, epochOf, openWithRingAt } from '../keyRing';
import { type LocalCache } from './cacheShape';
import { hydrate, type MergedList, blobOf, DEVICE_SETTINGS, PIN_GROUP, SETTINGS_OBJECT_MARK } from './hydrate';
import { canonicalJson } from './merge';

// ------------------------------------------------------------------
// Remote sync
// ------------------------------------------------------------------

export type RemoteRow = {
  user_pubkey: string;
  ciphertext: string;
  nonce: string;
  updated_at: string;
  /** The key epoch of the ciphertext; absent before the column existed (1).
   *  Spec: packages/supabase/migrations/history/0118_key_epoch.sql */
  key_epoch?: number;
};

/**
 * A conditional update of the settings row, also conditional on the key epoch
 * of the row it was built from: a phrase change that lands between the read
 * and this write replaces the row under a new epoch, and the update must miss
 * it. Only once the column exists (the row read carried it), so an app that
 * ships before migration 0118 sends the update it always sent.
 * Spec: docs/internal/plans/phrase-change.md (6.2, the settings row)
 */
export function onSameEpoch<Q extends { eq(column: string, value: number): Q }>(update: Q, built: { key_epoch?: number } | null | undefined): Q {
  return typeof built?.key_epoch === 'number' ? update.eq('key_epoch', built.key_epoch) : update;
}

/**
 * A conditional update of the settings row, also conditional on the row it
 * was built from: its nonce, which every write of the blob replaces, as the
 * notes push guards on the generation it read (sync.ts). With no row read
 * there is nothing to match, and the update misses as it always did.
 */
export function onRowRead<Q extends { eq(column: string, value: string): Q }>(update: Q, read: { nonce?: string } | null | undefined): Q {
  return typeof read?.nonce === 'string' ? update.eq('nonce', read.nonce) : update;
}

/**
 * Open a settings row with the key of its epoch (the current one, or an
 * earlier one from the key ring). The epoch is the key's that opened it, never
 * the row's label alone: a row whose `key_epoch` names another epoch than the
 * key that opens it does not open. A row of a replaced phrase written back
 * with the current label would otherwise pass as current, and its PIN wrap
 * would give the lock screen the replaced phrase (beta #205 item 3).
 * `ring`: a key of an earlier epoch opened it.
 */
export type SettingsObjectRef = { nonce: string; epoch: number };

const PIN_FIELD_SET: ReadonlySet<string> = new Set(PIN_GROUP);
const DEVICE_FIELD_SET: ReadonlySet<string> = new Set(DEVICE_SETTINGS);

/** Whether `key` is one of the seven PIN_GROUP fields kept on the server row. */
export function isPinGroupField(key: string): boolean {
  return PIN_FIELD_SET.has(key);
}

/** True when a raw settings row carries the `#settingsObject` key at all (valid or malformed). */
export function hasSettingsObjectMark(raw: unknown): boolean {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) && Object.prototype.hasOwnProperty.call(raw, SETTINGS_OBJECT_MARK);
}

/** Parse and validate `#settingsObject: { nonce, epoch }` from an opened server row; null when absent or invalid. */
export function parseSettingsObjectRef(raw: unknown): SettingsObjectRef | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const ref = (raw as Record<string, unknown>)[SETTINGS_OBJECT_MARK];
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return null;
  const r = ref as Record<string, unknown>;
  if (typeof r.nonce !== 'string' || r.nonce.length === 0) return null;
  let decoded: Uint8Array;
  try {
    decoded = base64ToBytes(r.nonce);
  } catch {
    return null;
  }
  if (decoded.length !== 24) return null;
  if (typeof r.epoch !== 'number' || !Number.isSafeInteger(r.epoch) || r.epoch < 1) return null;
  return { nonce: r.nonce, epoch: r.epoch };
}

/** Open an `s/<hex>` settings object under `ref.epoch`, verifying epoch, object shape, no `bind`, and no nested pointer. */
export function openSettingsObjectAt(
  bytes: Uint8Array,
  ref: SettingsObjectRef,
  key: Uint8Array,
): { value: Record<string, unknown>; ring: boolean } {
  const nonce = base64ToBytes(ref.nonce);
  if (nonce.length !== 24) throw new Error('settings object: invalid nonce');
  const opened = openWithRingAt('sync', key, (k) => decryptJson(bytes, nonce, k), ref.epoch);
  if (opened.epoch !== ref.epoch) throw new Error('settings object: epoch mismatch');
  const v = opened.value;
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('settings object: not an object');
  if (Object.prototype.hasOwnProperty.call(v, 'bind')) throw new Error('settings object: a note payload');
  if (Object.prototype.hasOwnProperty.call(v, SETTINGS_OBJECT_MARK)) throw new Error('settings object: nested pointer');
  return { value: v as Record<string, unknown>, ring: opened.epoch !== currentKeyEpoch() };
}

/** Build the stripped server-row plaintext for storage mode: PIN_GROUP + empty extensionKeys + row counter + pointer. */
export function buildSplitRowPlain(
  pinSource: Partial<UserSettings> | Record<string, unknown>,
  ref: SettingsObjectRef,
  rowRev: number,
): Record<string, unknown> {
  const src = pinSource as Record<string, unknown>;
  const row: Record<string, unknown> = {};
  for (const k of PIN_GROUP) row[k] = src[k] ?? null;
  row.extensionKeys = {};
  row.settingsRev = rowRev;
  row[SETTINGS_OBJECT_MARK] = { nonce: ref.nonce, epoch: ref.epoch };
  return row;
}

/** Build and seal both the `s/<hex>` settings object and the stripped server row for storage mode. */
export function buildSplitBlobs(
  full: UserSettings,
  opts: {
    omitted: readonly string[];
    marked: readonly MergedList[];
    prevRaw: unknown;
    now: number;
    rowRev: number;
    objRev: number;
    passEpoch: number;
    key: Uint8Array;
  },
): {
  objPlain: Record<string, unknown>;
  objCiphertext: Uint8Array;
  objNonce: string;
  rowPlain: Record<string, unknown>;
  rowCiphertext: Uint8Array;
  rowNonce: string;
} {
  const objPlain = blobOf({ ...full, settingsRev: opts.objRev }, opts.omitted, opts.marked, opts.prevRaw, opts.now);
  for (const k of PIN_GROUP) delete objPlain[k];
  delete objPlain[SETTINGS_OBJECT_MARK];
  objPlain.settingsRev = opts.objRev;
  const objEnc = encryptJson(objPlain, opts.key);
  const objNonce = bytesToBase64(objEnc.nonce);
  const rowPlain = buildSplitRowPlain(full, { nonce: objNonce, epoch: opts.passEpoch }, opts.rowRev);
  const rowEnc = encryptJson(rowPlain, opts.key);
  return {
    objPlain,
    objCiphertext: objEnc.ciphertext,
    objNonce,
    rowPlain,
    rowCiphertext: rowEnc.ciphertext,
    rowNonce: bytesToBase64(rowEnc.nonce),
  };
}

export function revOfRaw(raw: unknown): number {
  if (!raw || typeof raw !== 'object') return 0;
  const r = (raw as { settingsRev?: unknown }).settingsRev;
  return typeof r === 'number' && Number.isFinite(r) && r >= 0 ? Math.floor(r) : 0;
}

export function combineSplitRaw(rowRaw: Record<string, unknown>, objRaw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...objRaw };
  delete out[SETTINGS_OBJECT_MARK];
  for (const k of PIN_GROUP) {
    out[k] = Object.prototype.hasOwnProperty.call(rowRaw, k) ? rowRaw[k] : null;
  }
  out.settingsRev = Math.max(revOfRaw(rowRaw), revOfRaw(objRaw));
  return out;
}

/**
 * Restore from my storage (own-storage.md, S6): the settings a storage's `s/`
 * object holds, as the settings of the vault a restore builds on this
 * device. The PIN group is not in that object (S3) and is never taken from
 * one: each of its fields comes out empty, whatever the object carries.
 */
export function settingsFromRestoredObject(objRaw: Record<string, unknown>): UserSettings {
  return hydrate(combineSplitRaw({}, objRaw));
}

function nonNegInt(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined;
}

export function readSplitCacheMeta(parsed: Partial<LocalCache>, absorbed: boolean): Partial<LocalCache> {
  const rowRev = nonNegInt(parsed.rowRev);
  const syncedRowRev = nonNegInt(parsed.syncedRowRev);
  const objRev = nonNegInt(parsed.objRev);
  const syncedObjRev = nonNegInt(parsed.syncedObjRev);
  const dirtyRow = typeof parsed.dirtyRow === 'boolean' ? parsed.dirtyRow : undefined;
  const dirtyObj = absorbed ? true : typeof parsed.dirtyObj === 'boolean' ? parsed.dirtyObj : undefined;
  const settingsObjNonce = typeof parsed.settingsObjNonce === 'string' && parsed.settingsObjNonce.length > 0 ? parsed.settingsObjNonce : undefined;
  return {
    ...(rowRev !== undefined ? { rowRev } : {}),
    ...(syncedRowRev !== undefined ? { syncedRowRev } : {}),
    ...(objRev !== undefined ? { objRev: absorbed ? objRev + 1 : objRev } : {}),
    ...(syncedObjRev !== undefined ? { syncedObjRev } : {}),
    ...(dirtyRow !== undefined ? { dirtyRow } : {}),
    ...(dirtyObj !== undefined ? { dirtyObj } : {}),
    ...(settingsObjNonce !== undefined ? { settingsObjNonce } : {}),
  };
}

function contentFieldsChanged(a: UserSettings, b: UserSettings): boolean {
  const recA = a as unknown as Record<string, unknown>;
  const recB = b as unknown as Record<string, unknown>;
  for (const k of new Set([...Object.keys(recA), ...Object.keys(recB)])) {
    if (k === 'settingsRev' || PIN_FIELD_SET.has(k) || DEVICE_FIELD_SET.has(k)) continue;
    if (canonicalJson(recA[k]) !== canonicalJson(recB[k])) return true;
  }
  return false;
}

export function nextSplitCacheMeta(current: LocalCache, stored: UserSettings, next: UserSettings): Partial<LocalCache> {
  const pinChanged = PIN_GROUP.some((k) => next[k] !== stored[k]);
  const contentChanged = contentFieldsChanged(stored, next);
  const legacyBoth = current.dirty && current.dirtyRow === undefined && current.dirtyObj === undefined;
  const dirtyRow = pinChanged || current.dirtyRow === true || legacyBoth;
  const dirtyObj = contentChanged || current.dirtyObj === true || legacyBoth;
  const rowRev = pinChanged
    ? Math.max(current.rowRev ?? current.syncedRowRev ?? stored.settingsRev, current.syncedRowRev ?? 0) + 1
    : current.rowRev;
  const objRev = contentChanged
    ? Math.max(current.objRev ?? current.syncedObjRev ?? stored.settingsRev, current.syncedObjRev ?? 0) + 1
    : current.objRev;
  return {
    ...(rowRev !== undefined ? { rowRev } : {}),
    ...(current.syncedRowRev !== undefined ? { syncedRowRev: current.syncedRowRev } : {}),
    ...(objRev !== undefined ? { objRev } : {}),
    ...(current.syncedObjRev !== undefined ? { syncedObjRev: current.syncedObjRev } : {}),
    dirtyRow,
    dirtyObj,
    ...(current.settingsObjNonce !== undefined ? { settingsObjNonce: current.settingsObjNonce } : {}),
  };
}

export function clearPinDirtyMeta(kept: LocalCache): Partial<LocalCache> {
  const dirtyObj = kept.dirtyObj ?? (kept.dirtyRow === undefined ? true : false);
  return { dirtyRow: false, dirtyObj };
}

export function syncedRowRevOf(c: LocalCache): number {
  return c.syncedRowRev ?? c.syncedRev;
}

export function syncedObjRevOf(c: LocalCache): number {
  return c.syncedObjRev ?? c.syncedRev;
}

export function localRowRevOf(c: LocalCache): number {
  return c.rowRev ?? c.syncedRowRev ?? c.settings.settingsRev;
}

export function localObjRevOf(c: LocalCache): number {
  return c.objRev ?? c.syncedObjRev ?? c.settings.settingsRev;
}

export function isDirtyRow(c: LocalCache): boolean {
  return c.dirty && (c.dirtyRow === true || (c.dirtyRow === undefined && c.dirtyObj === undefined));
}

export function isDirtyObj(c: LocalCache): boolean {
  return c.dirty && (c.dirtyObj === true || (c.dirtyRow === undefined && c.dirtyObj === undefined));
}

export function openSettingsRowAt(row: { ciphertext: string; nonce: string; key_epoch?: number }, key: Uint8Array): { value: unknown; ring: boolean } {
  const ct = base64ToBytes(row.ciphertext);
  const nonce = base64ToBytes(row.nonce);
  const declared = epochOf(row.key_epoch);
  const opened = openWithRingAt('sync', key, (k) => decryptJson(ct, nonce, k), declared);
  if (opened.epoch !== declared) throw new Error('settings row: its key_epoch is not the epoch of its key');
  // A note payload copied over the settings row carries a row binding, which
  // no settings blob has: it does not open as settings (RFS #226).
  // Spec: docs/internal/plans/payload-row-binding.md (decision D4)
  const v = opened.value;
  if (v !== null && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, 'bind')) throw new Error('settings row: a note payload');
  return { value: opened.value, ring: opened.epoch !== currentKeyEpoch() };
}

export function openSettingsRow(row: { ciphertext: string; nonce: string; key_epoch?: number }, key: Uint8Array): unknown {
  return openSettingsRowAt(row, key).value;
}

/**
 * A pulled blob carrying a freshness counter lower than the one this device
 * already holds. Thrown rather than returned so it lands in the same place
 * the decrypt failure does, where the local copy is what stands.
 */
export class SettingsRollbackError extends Error {
  constructor(readonly which: 'both' | 'row' | 'obj' = 'both') {
    super('settings rollback refused');
    this.name = 'SettingsRollbackError';
  }
}
