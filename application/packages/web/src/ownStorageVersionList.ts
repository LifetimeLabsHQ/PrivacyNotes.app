/**
 * Step 3 per-device current version lists.
 * The pure `db.kv` state is in
 * ownStorageVersionListState.ts.
 */
import {
  base64ToBytes,
  bytesToBase64,
  decryptJsonAad,
  encryptJsonAad,
  type SupabaseClient,
} from '@notes/shared';
import { db } from './db';
import { currentKeyEpoch, epochOf, openWithRingAt, ringKeyCopies, type EpochKeys } from './keyRing';
import { isNonceHex } from './ownStorageNames';
import type { ObjectStore } from './ownStorageObjects';
import {
  clearVersionListState,
  commitVersionListPublished,
  compareIso,
  hasPendingVersionList,
  isPositiveInt,
  isValidIso,
  markVersionListBackfilled,
  nextIsoAfter,
  readVersionListState,
  recordVersionListNotes,
  recordVersionListSettings,
  VERSION_LIST_MIN_INTERVAL_MS,
  VERSION_LIST_STATE_KEY,
  VERSION_LIST_TOMBSTONE_CAP,
  type CompactVersionListEntry,
  type VersionListNoteEntry,
} from './ownStorageVersionListState';

export {
  clearVersionListState,
  compareIso,
  hasPendingVersionList,
  nextIsoAfter,
  recordVersionListNotes,
  recordVersionListSettings,
  VERSION_LIST_MIN_INTERVAL_MS,
  VERSION_LIST_STATE_KEY,
  VERSION_LIST_TOMBSTONE_CAP,
};

const INDEX_AAD_PREFIX = 'privacynotes:own-storage-index:v1';
const BACKFILL_CHUNK = 200;

export interface VersionListPayload {
  kind: 'index';
  v: 1;
  deviceId: string;
  writtenAt: string;
  notes: VersionListNoteEntry[];
  settings: { nonce: string; epoch: number } | null;
  keyRing: Array<{ epoch: number; syncKeyB64: string }>;
}

export type MergedVersionList = {
  notes: Map<string, VersionListNoteEntry>;
  settings: { nonce: string; epoch: number } | null;
  keyRing: Map<number, string>;
};

const indexAad = (pubkey: string): string => `${INDEX_AAD_PREFIX}:${pubkey}`;

function hexToBytes24(nonceHex: string): Uint8Array | null {
  if (!isNonceHex(nonceHex)) return null;
  const out = new Uint8Array(24);
  for (let i = 0; i < 24; i++) {
    out[i] = parseInt(nonceHex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function isB64OfLength(value: unknown, bytesLen: number): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    return base64ToBytes(value).length === bytesLen;
  } catch {
    return false;
  }
}

export function sealVersionList(
  payload: VersionListPayload,
  encryptionKey: Uint8Array,
  pubkey: string,
): { ciphertext: Uint8Array; nonce: string } {
  const { ciphertext, nonce } = encryptJsonAad(payload, encryptionKey, indexAad(pubkey));
  return { ciphertext, nonce: bytesToBase64(nonce) };
}

function validatePayload(raw: unknown): VersionListPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('invalid version list payload');
  }
  const obj = raw as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(obj, 'bind') || Object.prototype.hasOwnProperty.call(obj, '#settingsObject')) {
    throw new Error('swapped payload rejected as version list');
  }
  if (obj.kind !== 'index' || obj.v !== 1) {
    throw new Error('unsupported version list schema');
  }
  if (typeof obj.deviceId !== 'string' || obj.deviceId.length === 0 || obj.deviceId.length > 256) {
    throw new Error('invalid version list deviceId');
  }
  if (!isValidIso(obj.writtenAt)) {
    throw new Error('invalid version list writtenAt');
  }
  if (!Array.isArray(obj.notes)) {
    throw new Error('invalid version list notes');
  }
  const notes: VersionListNoteEntry[] = [];
  for (const item of obj.notes) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('invalid version list note entry');
    }
    const e = item as Record<string, unknown>;
    if (typeof e.id !== 'string' || e.id.length === 0 || e.id.length > 128 || !isValidIso(e.changedAt)) {
      throw new Error('invalid version list note entry');
    }
    if (e.deleted === true) {
      notes.push({ id: e.id, changedAt: e.changedAt, deleted: true });
    } else if (e.deleted === undefined || e.deleted === false) {
      if (!isB64OfLength(e.nonce, 24) || !isPositiveInt(e.keyEpoch)) {
        throw new Error('invalid version list live entry');
      }
      notes.push({ id: e.id, nonce: e.nonce, keyEpoch: e.keyEpoch, changedAt: e.changedAt });
    } else {
      throw new Error('invalid version list deleted flag');
    }
  }

  let settings: { nonce: string; epoch: number } | null = null;
  if (obj.settings !== null) {
    if (!obj.settings || typeof obj.settings !== 'object' || Array.isArray(obj.settings)) {
      throw new Error('invalid version list settings');
    }
    const s = obj.settings as Record<string, unknown>;
    if (!isB64OfLength(s.nonce, 24) || !isPositiveInt(s.epoch)) {
      throw new Error('invalid version list settings ref');
    }
    settings = { nonce: s.nonce, epoch: s.epoch };
  }

  if (!Array.isArray(obj.keyRing)) {
    throw new Error('invalid version list keyRing');
  }
  const keyRing: Array<{ epoch: number; syncKeyB64: string }> = [];
  for (const item of obj.keyRing) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('invalid version list keyRing entry');
    }
    const k = item as Record<string, unknown>;
    if (!isPositiveInt(k.epoch) || !isB64OfLength(k.syncKeyB64, 32)) {
      throw new Error('invalid version list keyRing entry');
    }
    keyRing.push({ epoch: k.epoch, syncKeyB64: k.syncKeyB64 });
  }

  return {
    kind: 'index',
    v: 1,
    deviceId: obj.deviceId,
    writtenAt: obj.writtenAt,
    notes,
    settings,
    keyRing,
  };
}

export function openVersionList(
  bytes: Uint8Array,
  nonceHex: string,
  pubkey: string,
  encryptionKey: Uint8Array,
): { payload: VersionListPayload; epoch: number } {
  const nonceBytes = hexToBytes24(nonceHex);
  if (!nonceBytes) throw new Error('invalid version list nonce');
  const opened = openWithRingAt('sync', encryptionKey, (k) =>
    decryptJsonAad<unknown>(bytes, nonceBytes, k, indexAad(pubkey)),
  );
  return { payload: validatePayload(opened.value), epoch: opened.epoch };
}

/**
 * A list opened with one given key and no ring: the restore (S6) tries the
 * phrase's key, then each key a list that opened handed on. It opens only
 * under the name of the folder it was written for (`pubkey`), as
 * `openVersionList` does. Throws when it does not open or is no list.
 */
export function openVersionListWithKey(bytes: Uint8Array, nonceHex: string, pubkey: string, key: Uint8Array): VersionListPayload {
  const nonceBytes = hexToBytes24(nonceHex);
  if (!nonceBytes) throw new Error('invalid version list nonce');
  return validatePayload(decryptJsonAad<unknown>(bytes, nonceBytes, key, indexAad(pubkey)));
}

async function backfillMissingVersionListNotes(
  supabase: SupabaseClient,
  pubkey: string,
  existingEntries: Record<string, CompactVersionListEntry>,
  targetDb: typeof db,
  stillCurrent: () => boolean,
): Promise<boolean> {
  if (!stillCurrent()) return false;
  const allLocal = await targetDb.notes.toArray();
  if (!stillCurrent()) return false;
  const missingById = new Map<string, string>();
  for (const n of allLocal) {
    if (n.deleted === 0 && n.dirty === 0 && typeof n.syncedNonce === 'string' && n.syncedNonce.length > 0 && !(n.id in existingEntries)) {
      missingById.set(n.id, n.syncedNonce);
    }
  }
  if (missingById.size === 0) return true;
  const ids = [...missingById.keys()];
  const updates: VersionListNoteEntry[] = [];
  let complete = true;
  for (let i = 0; i < ids.length; i += BACKFILL_CHUNK) {
    const chunk = ids.slice(i, i + BACKFILL_CHUNK);
    const { data, error } = await supabase
      .from('notes')
      .select('id, nonce, key_epoch, changed_at')
      .eq('user_pubkey', pubkey)
      .is('deleted_at', null)
      .in('id', chunk);
    if (!stillCurrent()) return false;
    if (error || !Array.isArray(data)) {
      complete = false;
      break;
    }
    for (const row of data as Array<{ id?: unknown; nonce?: unknown; key_epoch?: unknown; changed_at?: unknown }>) {
      if (typeof row.id !== 'string' || typeof row.nonce !== 'string' || !isValidIso(row.changed_at)) continue;
      if (missingById.get(row.id) !== row.nonce) continue;
      updates.push({
        id: row.id,
        nonce: row.nonce,
        keyEpoch: epochOf(row.key_epoch),
        changedAt: row.changed_at,
      });
    }
  }
  if (!stillCurrent()) return false;
  if (updates.length > 0) await recordVersionListNotes(updates, { database: targetDb, stillCurrent });
  return complete && stillCurrent();
}

type PublishOptions = {
  supabase: SupabaseClient;
  pubkey: string;
  deviceId: string;
  encryptionKey: Uint8Array;
  objects: ObjectStore;
  now?: number;
  force?: boolean;
  database?: typeof db;
  epoch?: number;
  ringCopies?: (account: string) => Map<number, EpochKeys> | null;
  /** If the pass ends during upload, the folder sweep takes the object. */
  stillCurrent?: () => boolean;
  deletingAccount?: () => boolean;
};
type PublishResult = { published: boolean; nonce?: string };

export async function publishVersionListIfDue(opts: PublishOptions): Promise<PublishResult> {
  const stillCurrent = opts.stillCurrent ?? (() => true);
  if (!stillCurrent() || opts.encryptionKey.every((b) => b === 0)) return { published: false };
  const encryptionKey = new Uint8Array(opts.encryptionKey);
  try {
    return await publishCurrentVersionList({ ...opts, encryptionKey }, stillCurrent);
  } finally {
    encryptionKey.fill(0);
  }
}

async function publishCurrentVersionList(opts: PublishOptions, stillCurrent: () => boolean): Promise<PublishResult> {
  const targetDb = opts.database ?? db;
  const now = opts.now ?? Date.now();
  const curEpoch = opts.epoch ?? currentKeyEpoch();
  if (!stillCurrent()) return { published: false };
  const initial = await readVersionListState(targetDb);
  if (!stillCurrent()) return { published: false };
  const initialEpochChanged =
    (initial.lastEpoch !== undefined && initial.lastEpoch !== curEpoch) ||
    (initial.lastEpoch === undefined && (Object.keys(initial.entries).length > 0 || initial.settings != null));

  if (
    !opts.force &&
    !initialEpochChanged &&
    typeof initial.lastWrittenAt === 'number' &&
    now - initial.lastWrittenAt < VERSION_LIST_MIN_INTERVAL_MS
  ) {
    return { published: false };
  }

  if (initial.backfilled === true && !initial.pending && !initialEpochChanged && !opts.force) {
    return { published: false };
  }

  if (initial.backfilled !== true) {
    const ok = await backfillMissingVersionListNotes(opts.supabase, opts.pubkey, initial.entries, targetDb, stillCurrent);
    if (!stillCurrent()) return { published: false };
    if (ok) await markVersionListBackfilled(targetDb, stillCurrent);
  }

  if (!stillCurrent()) return { published: false };
  const snap = await readVersionListState(targetDb);
  if (!stillCurrent()) return { published: false };
  const epochChanged =
    (snap.lastEpoch !== undefined && snap.lastEpoch !== curEpoch) ||
    (snap.lastEpoch === undefined && (Object.keys(snap.entries).length > 0 || snap.settings != null));
  if (!snap.pending && !epochChanged && !opts.force) {
    return { published: false };
  }
  if (
    !opts.force &&
    !epochChanged &&
    typeof snap.lastWrittenAt === 'number' &&
    now - snap.lastWrittenAt < VERSION_LIST_MIN_INTERVAL_MS
  ) {
    return { published: false };
  }

  const snapRev = snap.rev;
  const prevNonce = snap.lastNonce;
  const notes: VersionListNoteEntry[] = Object.keys(snap.entries)
    .sort()
    .map((id) => {
      const e = snap.entries[id]!;
      return e.d === 1
        ? { id, changedAt: e.c, deleted: true as const }
        : { id, nonce: e.n, keyEpoch: e.e, changedAt: e.c };
    });

  if (!stillCurrent()) return { published: false };
  const ring = (opts.ringCopies ?? ringKeyCopies)(opts.pubkey);
  if (!ring) return { published: false };
  const keyRing: Array<{ epoch: number; syncKeyB64: string }> = [];
  try {
    for (const ep of [...ring.keys()].sort((a, b) => a - b)) {
      const k = ring.get(ep);
      if (k) keyRing.push({ epoch: ep, syncKeyB64: bytesToBase64(k.sync) });
    }
  } finally {
    for (const keys of ring.values()) for (const key of Object.values(keys)) key.fill(0);
  }

  const payload: VersionListPayload = {
    kind: 'index',
    v: 1,
    deviceId: opts.deviceId,
    writtenAt: new Date(now).toISOString(),
    notes,
    settings: snap.settings ?? null,
    keyRing,
  };

  if (!stillCurrent()) return { published: false };
  const { ciphertext, nonce } = sealVersionList(payload, opts.encryptionKey, opts.pubkey);
  const { listName, listObject, queueNames } = await import('./ownStorageNotes');
  const target = listObject(nonce);
  if (!target || !stillCurrent()) return { published: false };

  const put = await opts.objects.put(target, ciphertext);
  if (put !== 'created') return { published: false };
  const committed = stillCurrent() &&
    await commitVersionListPublished({ nonce, writtenAt: now, epoch: curEpoch, snapRev }, targetDb, stillCurrent);
  if (!committed) {
    // Only this fresh, uncommitted list missed the account's storage cleanup.
    if (opts.deletingAccount?.()) await opts.objects.remove(target).catch(() => {});
    return { published: false };
  }
  if (!stillCurrent()) return { published: false };

  if (prevNonce && prevNonce !== nonce) {
    const prevName = listName(opts.pubkey, prevNonce);
    if (prevName) await queueNames(opts.supabase, opts.pubkey, [prevName], 'push', opts.objects, stillCurrent).catch(() => {});
    if (!stillCurrent()) return { published: false };
  }

  return { published: true, nonce };
}

export function mergeVersionLists(lists: readonly VersionListPayload[]): MergedVersionList {
  const notes = new Map<string, VersionListNoteEntry>();
  let settings: { nonce: string; epoch: number } | null = null;
  let bestSettingsAt = '';
  const keyRing = new Map<number, string>();

  const ordered = [...lists].sort((a, b) => compareIso(a.writtenAt, b.writtenAt));
  for (const list of ordered) {
    for (const entry of list.notes) {
      const existing = notes.get(entry.id);
      if (!existing) {
        notes.set(entry.id, entry);
        continue;
      }
      const cmp = compareIso(entry.changedAt, existing.changedAt);
      if (cmp > 0) {
        notes.set(entry.id, entry);
      } else if (cmp === 0 && 'deleted' in entry && entry.deleted && !('deleted' in existing)) {
        notes.set(entry.id, entry);
      }
    }
    if (list.settings && (!bestSettingsAt || compareIso(list.writtenAt, bestSettingsAt) >= 0)) {
      settings = { nonce: list.settings.nonce, epoch: list.settings.epoch };
      bestSettingsAt = list.writtenAt;
    }
    for (const entry of list.keyRing) {
      keyRing.set(entry.epoch, entry.syncKeyB64);
    }
  }

  return { notes, settings, keyRing };
}
