/**
 * Dedicated IndexedDB store for Shared Spaces (`privacynotes-collab`), sealed
 * at rest with a non-extractable WebCrypto AES-GCM-256 key and isolated from
 * private `db.notes` and personal backups.
 */

import Dexie, { type Table } from 'dexie';
import {
  generateCollabDevice,
  type CollabDeviceIdentity,
} from '@notes/shared/collab';
import { isDemoMode } from '../demo';

interface StoredWrapKey {
  id: 'wrap';
  key: CryptoKey;
}

interface StoredCollabDevice {
  id: 'self';
  deviceId: string;
  signPublic: Uint8Array;
  boxPublic: Uint8Array;
  boxPublicHex: string;
  sealedSecrets?: Uint8Array;
  /** Legacy v1 unsealed fields, upgraded on first read. */
  signSecret?: Uint8Array;
  boxSecret?: Uint8Array;
}

interface StoredYDocState {
  spaceId: string;
  sealedUpdate?: Uint8Array;
  /** Legacy v1 unsealed field, overwritten on next save. */
  update?: Uint8Array;
  updatedAt: number;
}

interface StoredSharedBlob {
  blobId: string;
  spaceId: string;
  ciphertext: Uint8Array;
  createdAt: number;
}

export interface SpaceTrustAnchor {
  spaceId: string;
  pinnedApprovers: string[];
  minRevision: number;
  minKeyVersion: number;
  /** Device that wrapped the current keyVersion (stays valid if a Backup Admin is later demoted). */
  wrapSender?: { deviceId: string; keyVersion: number };
  updatedAt: number;
}

interface StoredPendingRow {
  spaceId: string;
  sealedDelta: Uint8Array;
  pendingCount: number;
  lastKnownRevision: number;
  lastKnownMemberIds: string[];
  updatedAt: number;
}

export interface StoredPendingOfflineState {
  delta: Uint8Array;
  pendingCount: number;
  lastKnownRevision: number;
  lastKnownMemberIds: string[];
}

class CollabDatabase extends Dexie {
  keys!: Table<StoredWrapKey, 'wrap'>;
  device!: Table<StoredCollabDevice, 'self'>;
  docs!: Table<StoredYDocState, string>;
  blobs!: Table<StoredSharedBlob, string>;
  trust!: Table<SpaceTrustAnchor, string>;
  pending!: Table<StoredPendingRow, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      device: 'id',
      docs: 'spaceId, updatedAt',
      blobs: 'blobId, spaceId',
    });
    this.version(2).stores({
      keys: 'id',
      device: 'id',
      docs: 'spaceId, updatedAt',
      blobs: 'blobId, spaceId',
      trust: 'spaceId',
      pending: 'spaceId',
    });
  }
}

let dbInstance: CollabDatabase | null = null;
let cachedWrapKey: CryptoKey | null = null;
let wrapKeyPromise: Promise<CryptoKey> | null = null;
let deviceLoadPromise: Promise<CollabDeviceIdentity> | null = null;
const enc = new TextEncoder();

function collabDbName(): string {
  return isDemoMode() ? 'privacynotes-collab-demo-v1' : 'privacynotes-collab-v1';
}

function collabDb(): CollabDatabase {
  if (!dbInstance) {
    dbInstance = new CollabDatabase(collabDbName());
  }
  return dbInstance;
}

async function getOrCreateWrapKey(): Promise<CryptoKey> {
  if (cachedWrapKey) return cachedWrapKey;
  if (!wrapKeyPromise) {
    wrapKeyPromise = (async () => {
      const row = await collabDb().keys.get('wrap');
      if (row?.key) {
        cachedWrapKey = row.key;
        return row.key;
      }
      const key = await crypto.subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      );
      await collabDb().keys.put({ id: 'wrap', key });
      cachedWrapKey = key;
      return key;
    })().finally(() => {
      wrapKeyPromise = null;
    });
  }
  return wrapKeyPromise;
}

async function sealAtRest(aad: string, plain: Uint8Array): Promise<Uint8Array> {
  const key = await getOrCreateWrapKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(plain);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: enc.encode(aad) },
      key,
      data,
    ),
  );
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(ct, 12);
  return out;
}

async function openAtRest(aad: string, packed: Uint8Array): Promise<Uint8Array> {
  if (packed.byteLength < 28) throw new Error('corrupt sealed collab payload');
  const key = await getOrCreateWrapKey();
  const iv = packed.slice(0, 12);
  const ct = packed.slice(12);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(aad) },
    key,
    ct,
  );
  return new Uint8Array(plain);
}

/** Load or generate this installation's independent Ed25519 + X25519 collab keys. */
export async function loadOrCreateCollabDevice(): Promise<CollabDeviceIdentity> {
  if (!deviceLoadPromise) {
    deviceLoadPromise = loadOrCreateCollabDeviceImpl().finally(() => {
      deviceLoadPromise = null;
    });
  }
  return deviceLoadPromise;
}

async function loadOrCreateCollabDeviceImpl(): Promise<CollabDeviceIdentity> {
  const existing = await collabDb().device.get('self');
  if (existing) {
    if (existing.sealedSecrets) {
      try {
        const plain = await openAtRest(`device:${existing.deviceId}`, existing.sealedSecrets);
        if (plain.byteLength === 64) {
          return {
            deviceId: existing.deviceId,
            signSecret: plain.slice(0, 32),
            signPublic: existing.signPublic,
            boxSecret: plain.slice(32, 64),
            boxPublic: existing.boxPublic,
            boxPublicHex: existing.boxPublicHex,
          };
        }
      } catch {
        /* fall through to fresh identity if wrap key was wiped */
      }
    } else if (existing.signSecret && existing.boxSecret) {
      const pair = new Uint8Array(64);
      pair.set(existing.signSecret, 0);
      pair.set(existing.boxSecret, 32);
      const sealedSecrets = await sealAtRest(`device:${existing.deviceId}`, pair);
      await collabDb().device.put({
        id: 'self',
        deviceId: existing.deviceId,
        signPublic: existing.signPublic,
        boxPublic: existing.boxPublic,
        boxPublicHex: existing.boxPublicHex,
        sealedSecrets,
      });
      return {
        deviceId: existing.deviceId,
        signSecret: existing.signSecret,
        signPublic: existing.signPublic,
        boxSecret: existing.boxSecret,
        boxPublic: existing.boxPublic,
        boxPublicHex: existing.boxPublicHex,
      };
    }
  }
  const fresh = await generateCollabDevice();
  const pair = new Uint8Array(64);
  pair.set(fresh.signSecret, 0);
  pair.set(fresh.boxSecret, 32);
  const sealedSecrets = await sealAtRest(`device:${fresh.deviceId}`, pair);
  await collabDb().device.put({
    id: 'self',
    deviceId: fresh.deviceId,
    signPublic: fresh.signPublic,
    boxPublic: fresh.boxPublic,
    boxPublicHex: fresh.boxPublicHex,
    sealedSecrets,
  });
  return fresh;
}

export async function deleteStoredSharedSpace(spaceId: string): Promise<void> {
  await collabDb().transaction(
    'rw',
    [collabDb().docs, collabDb().blobs, collabDb().trust, collabDb().pending],
    async () => {
      await collabDb().docs.delete(spaceId);
      await collabDb().blobs.where('spaceId').equals(spaceId).delete();
      await collabDb().trust.delete(spaceId);
      await collabDb().pending.delete(spaceId);
    },
  );
}

export async function loadStoredYDocUpdate(spaceId: string): Promise<Uint8Array | null> {
  const row = await collabDb().docs.get(spaceId);
  if (!row) return null;
  if (row.sealedUpdate) {
    try {
      return await openAtRest(`doc:${spaceId}`, row.sealedUpdate);
    } catch {
      return null;
    }
  }
  return row.update ?? null;
}

export async function saveStoredYDocUpdate(spaceId: string, update: Uint8Array): Promise<void> {
  const sealedUpdate = await sealAtRest(`doc:${spaceId}`, update);
  await collabDb().docs.put({ spaceId, sealedUpdate, updatedAt: Date.now() });
}

export async function discardStoredDraft(spaceId: string): Promise<void> {
  const db = collabDb();
  await db.transaction('rw', db.docs, db.pending, async () => {
    await db.docs.delete(spaceId);
    await db.pending.delete(spaceId);
  });
}

export async function loadSpaceTrustAnchor(spaceId: string): Promise<SpaceTrustAnchor | null> {
  return (await collabDb().trust.get(spaceId)) ?? null;
}

export async function saveSpaceTrustAnchor(anchor: Omit<SpaceTrustAnchor, 'updatedAt'>): Promise<void> {
  const uniqueApprovers = [...new Set(anchor.pinnedApprovers.filter(Boolean))];
  await collabDb().trust.put({
    spaceId: anchor.spaceId,
    pinnedApprovers: uniqueApprovers,
    minRevision: Math.max(1, Math.trunc(anchor.minRevision)),
    minKeyVersion: Math.max(1, Math.trunc(anchor.minKeyVersion)),
    wrapSender: anchor.wrapSender,
    updatedAt: Date.now(),
  });
}

export async function loadPendingOfflineState(spaceId: string): Promise<StoredPendingOfflineState | null> {
  const row = await collabDb().pending.get(spaceId);
  if (!row) return null;
  try {
    const delta = await openAtRest(`pending:${spaceId}`, row.sealedDelta);
    return {
      delta,
      pendingCount: row.pendingCount,
      lastKnownRevision: row.lastKnownRevision,
      lastKnownMemberIds: row.lastKnownMemberIds,
    };
  } catch {
    return null;
  }
}

export async function savePendingOfflineState(
  spaceId: string,
  state: StoredPendingOfflineState,
): Promise<void> {
  const sealedDelta = await sealAtRest(`pending:${spaceId}`, state.delta);
  await collabDb().pending.put({
    spaceId,
    sealedDelta,
    pendingCount: state.pendingCount,
    lastKnownRevision: state.lastKnownRevision,
    lastKnownMemberIds: state.lastKnownMemberIds,
    updatedAt: Date.now(),
  });
}

export async function clearPendingOfflineState(spaceId: string): Promise<void> {
  await collabDb().pending.delete(spaceId);
}

export async function putSharedBlob(spaceId: string, blobId: string, ciphertext: Uint8Array): Promise<void> {
  await collabDb().blobs.put({ blobId, spaceId, ciphertext, createdAt: Date.now() });
}

export async function getSharedBlob(blobId: string): Promise<Uint8Array | null> {
  const row = await collabDb().blobs.get(blobId);
  return row?.ciphertext ?? null;
}

export async function deleteSharedBlob(blobId: string): Promise<void> {
  await collabDb().blobs.delete(blobId);
}

/** Wipe all local sharing keys, cached Y.Docs, trust anchors, pending edits, and shared blobs. */
export async function clearCollabStore(): Promise<void> {
  cachedWrapKey = null;
  wrapKeyPromise = null;
  deviceLoadPromise = null;
  const db = collabDb();
  await db.transaction(
    'rw',
    [db.keys, db.device, db.docs, db.blobs, db.trust, db.pending],
    async () => {
      await db.keys.clear();
      await db.device.clear();
      await db.docs.clear();
      await db.blobs.clear();
      await db.trust.clear();
      await db.pending.clear();
    },
  );
  db.close();
  if (dbInstance === db) dbInstance = null;
}
