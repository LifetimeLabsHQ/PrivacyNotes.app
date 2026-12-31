/**
 * Shared Spaces use a separate database so private sync and backups never
 * include shared edits.
 */

import Dexie, { type Table, type Transaction } from 'dexie';
import { base64ToBytes, bytesToBase64, decryptBytesAad, deriveLocalDataKey, encryptBytesAad } from '@notes/shared';
import type { CollabDeviceIdentity } from '@notes/shared/collab';
import { credentialKey, DEMO_PHRASE, isDemoMode } from '../demo';
import { openWithRing } from '../keyRing';
import { localDataKeyCopy, onSessionWipe } from '../localKey';
import { canPersistCollab, COLLAB_DB_NAME, COLLAB_DB_VERSION } from './sharedSpacesIndex';

type Seal = ReturnType<typeof encryptBytesAad>;

interface StoredCollabDevice {
  id: 'self';
  deviceId: string;
  signPublic: Uint8Array;
  boxPublic: Uint8Array;
  boxPublicHex: string;
  sealedSecrets: Seal;
}

interface StoredYDocState {
  spaceId: string;
  sealedUpdate: Seal;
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
  ownerDeviceId?: string;
  ownerDeviceIds?: string[];
  minRevision: number;
  minKeyVersion: number;
  /** Device that wrapped the current keyVersion (stays valid if a Backup Admin is later demoted). */
  wrapSender?: { deviceId: string; keyVersion: number };
  updatedAt: number;
}

interface SealedSpaceRow {
  spaceId: string;
  sealed: Seal;
}

export interface StoredPendingOfflineState {
  snapshot?: { baseSnapshotId: string | null; throughSeq: number; keyVersion: number };
  clean?: boolean;
  delta: Uint8Array;
  pendingCount: number;
  lastKnownRevision: number;
  lastKnownMemberIds: string[];
}

export interface StoredInviteSas {
  kind: 'invite';
  inviteId: string;
  spaceId: string;
  inviterDeviceId: string;
  inviterBoxHex: string;
  inviterNonce: string;
  inviterCommit: string;
  lockedInvitee?: {
    inviteeDeviceId: string;
    inviteeBoxHex: string;
    inviteeNonce: string;
  };
  expiresAt: number;
}

export interface StoredApprovalRequesterSas {
  kind: 'approval-req';
  confirmedByUser?: boolean;
  approvalId: string;
  spaceId: string;
  requesterDeviceId: string;
  requesterBoxHex: string;
  requesterNonce: string;
  requesterCommit: string;
  lockedApprover?: {
    approverDeviceId: string;
    approverBoxHex: string;
    approverNonce: string;
  };
  expiresAt: number;
}

export interface StoredApprovalApproverSas {
  kind: 'approval-app';
  approvalId: string;
  spaceId: string;
  requesterDeviceId: string;
  requesterBoxHex: string;
  requesterCommit: string;
  approverDeviceId: string;
  approverBoxHex: string;
  approverNonce: string;
  expiresAt: number;
}

export interface StoredJoinWaitSas {
  kind: 'join-wait';
  inviteId: string;
  spaceId: string;
  inviterDeviceId: string;
  inviterBoxHex: string;
  inviterCommit: string;
  inviteeNonce: string;
  words?: [string, string, string, string];
  includesSeat: boolean;
  expiresAt: number;
}

export type StoredCollabSasRecord =
  | StoredInviteSas
  | StoredJoinWaitSas
  | StoredApprovalRequesterSas
  | StoredApprovalApproverSas;

interface StoredSasRow {
  id: string;
  spaceId: string;
  sealed: Seal;
  expiresAt: number;
}

class CollabDatabase extends Dexie {
  device!: Table<StoredCollabDevice, 'self'>;
  docs!: Table<StoredYDocState, string>;
  blobs!: Table<StoredSharedBlob, string>;
  trust!: Table<SealedSpaceRow, string>;
  pending!: Table<SealedSpaceRow, string>;
  sas!: Table<StoredSasRow, string>;

  constructor(name: string, gen: number) {
    super(name, { autoOpen: false });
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
    this.version(3).stores({
      keys: 'id',
      device: 'id',
      docs: 'spaceId, updatedAt',
      blobs: 'blobId, spaceId',
      trust: 'spaceId',
      pending: 'spaceId',
      sas: 'id, spaceId, expiresAt',
    });
    this.version(COLLAB_DB_VERSION).stores({}).upgrade((tx) => upgradeCollabStore(tx, gen));
  }
}

let dbInstance: CollabDatabase | null = null;
let deviceLoadPromise: Promise<CollabDeviceIdentity> | null = null;
let collabWriteGen = 0;
const enc = new TextEncoder();
const dec = new TextDecoder();
const domain = enc.encode('privacynotes-collab-store:v1');

function collabDbName(): string {
  return isDemoMode() ? 'privacynotes-collab-demo-v1' : COLLAB_DB_NAME;
}

function beginCollabWipe(): void {
  collabWriteGen++;
  deviceLoadPromise = null;
  dbInstance?.close();
  dbInstance = null;
}
onSessionWipe(beginCollabWipe);

function current(gen: number): boolean {
  return gen === collabWriteGen && canPersistCollab();
}

function requireSession(gen: number): void {
  if (!current(gen)) throw new Error('Shared Spaces session ended');
}

export async function openCollabStore(existingOnly = false): Promise<boolean> {
  const gen = collabWriteGen;
  if (!canPersistCollab()) return false;
  if (existingOnly && (!await Dexie.exists(collabDbName()) || !current(gen))) return false;
  const db = dbInstance ??= new CollabDatabase(collabDbName(), gen);
  await db.open();
  return dbInstance === db && current(gen);
}

// Opening may wait on another tab or a database upgrade. Check again before
// handing the caller a handle with auto-open disabled (collabStoreIsolation.test.ts).
async function withStore<T>(run: (db: CollabDatabase, gen: number) => Promise<T>): Promise<T | null> {
  const gen = collabWriteGen;
  try {
    if (!await openCollabStore() || !current(gen) || !dbInstance) return null;
    const result = await run(dbInstance, gen);
    return current(gen) ? result : null;
  } catch (err) {
    if (!current(gen)) return null;
    throw err;
  }
}

// Reuse the local HKDF-SHA256 branch with a distinct input. Neither the
// copy nor the derived key needs to survive an await or enter a cache.
function withStoreKey<T>(apply: (key: Uint8Array) => T, reading = false): T {
  const local = isDemoMode() ? enc.encode(DEMO_PHRASE) : localDataKeyCopy();
  if (!local) throw new Error('Shared Spaces locked');
  function derive(key: Uint8Array): T {
    const input = new Uint8Array(domain.length + key.length);
    input.set(domain);
    input.set(key, domain.length);
    let derived: Uint8Array | undefined;
    try {
      derived = deriveLocalDataKey(input);
      return apply(derived);
    } finally {
      input.fill(0);
      derived?.fill(0);
    }
  }
  try {
    return reading && !isDemoMode() ? openWithRing('local', local, derive) : derive(local);
  } finally {
    local.fill(0);
  }
}

function sealAtRest(aad: string, plain: Uint8Array): Seal {
  return withStoreKey((key) => encryptBytesAad(plain, key, aad));
}

function openAtRest(aad: string, seal: Seal): Uint8Array {
  return withStoreKey((key) => decryptBytesAad(seal.ciphertext, seal.nonce, key, aad), true);
}

function sealSpaceRow(spaceId: string, kind: 'trust' | 'pending', value: unknown): SealedSpaceRow {
  return { spaceId, sealed: sealAtRest(`${kind}:${spaceId}`, enc.encode(JSON.stringify(value))) };
}

function pendingRow(spaceId: string, state: StoredPendingOfflineState): SealedSpaceRow {
  return sealSpaceRow(spaceId, 'pending', { ...state, delta: bytesToBase64(state.delta) });
}

function deviceRow(device: Omit<CollabDeviceIdentity, 'signSecret' | 'boxSecret'>, pair: Uint8Array): StoredCollabDevice {
  const { deviceId, signPublic, boxPublic, boxPublicHex } = device;
  try {
    if (pair.length !== 64) throw new Error('Invalid Shared Spaces identity');
    return { id: 'self', deviceId, signPublic, boxPublic, boxPublicHex, sealedSecrets: sealAtRest(`device:${deviceId}`, pair) };
  } finally {
    pair.fill(0);
  }
}

// A version change reserves every table. A lock, failed write or interrupted
// decrypt must roll back both the rewrites and key removal together.
async function upgradeCollabStore(tx: Transaction, gen: number): Promise<void> {
  requireSession(gen);
  const wrap = await tx.table<{ key: CryptoKey }>('keys').get('wrap');
  requireSession(gen);
  async function unpack(aad: string, packed: Uint8Array): Promise<Uint8Array> {
    requireSession(gen);
    if (!wrap) throw new Error('Missing Shared Spaces upgrade key');
    const bytes = await Dexie.waitFor(crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: packed.slice(0, 12), additionalData: enc.encode(aad) },
      wrap.key, packed.slice(12),
    ));
    requireSession(gen);
    return new Uint8Array(bytes);
  }

  type LegacyDevice = Omit<StoredCollabDevice, 'sealedSecrets'> & {
    sealedSecrets?: Uint8Array; signSecret?: Uint8Array; boxSecret?: Uint8Array;
  };
  const device = await tx.table<LegacyDevice>('device').get('self');
  requireSession(gen);
  if (device) {
    const pair = device.sealedSecrets
      ? await unpack(`device:${device.deviceId}`, device.sealedSecrets)
      : new Uint8Array([...(device.signSecret ?? []), ...(device.boxSecret ?? [])]);
    requireSession(gen);
    await tx.table('device').put(deviceRow(device, pair));
  }
  type LegacyDoc = Omit<StoredYDocState, 'sealedUpdate'> & { update?: Uint8Array; sealedUpdate?: Uint8Array };
  const docs = tx.table<LegacyDoc, string>('docs');
  for (const spaceId of await docs.toCollection().primaryKeys()) {
    requireSession(gen);
    const row = await docs.get(spaceId);
    requireSession(gen);
    if (!row) continue;
    const aad = `doc:${spaceId}`;
    const update = row.sealedUpdate ? await unpack(aad, row.sealedUpdate) : row.update;
    requireSession(gen);
    if (update) await tx.table('docs').put({ spaceId, updatedAt: row.updatedAt, sealedUpdate: sealAtRest(aad, update) });
  }
  for (const anchor of await tx.table<SpaceTrustAnchor>('trust').toArray()) {
    requireSession(gen);
    await tx.table('trust').put(sealSpaceRow(anchor.spaceId, 'trust', anchor));
  }
  type LegacyPending = Omit<StoredPendingOfflineState, 'delta'> & { spaceId: string; sealedDelta: Uint8Array };
  for (const row of await tx.table<LegacyPending>('pending').toArray()) {
    const { spaceId, sealedDelta, pendingCount, lastKnownRevision, lastKnownMemberIds } = row;
    const delta = await unpack(`pending:${spaceId}`, sealedDelta);
    requireSession(gen);
    await tx.table('pending').put(pendingRow(spaceId, { delta, pendingCount, lastKnownRevision, lastKnownMemberIds }));
  }
  type LegacySas = Omit<StoredSasRow, 'sealed'> & { sealed: Uint8Array };
  for (const row of await tx.table<LegacySas>('sas').toArray()) {
    const aad = `sas:${row.id}`;
    const plain = await unpack(aad, row.sealed);
    requireSession(gen);
    await tx.table('sas').put({ ...row, sealed: sealAtRest(aad, plain) });
  }
  requireSession(gen);
  await tx.table('keys').delete('wrap');
}

export async function storedCollabDeviceId(): Promise<string | undefined> {
  return (await withStore(async db => (await db.device.get('self'))?.deviceId)) ?? undefined;
}

/** Read-only loader for a legacy V1 per-installation keypair; never generates a new key. */
export async function loadLegacyCollabDevice(): Promise<CollabDeviceIdentity | null> {
  return withStore(async (db, gen) => {
    const existing = await db.device.get('self');
    requireSession(gen);
    if (!existing) return null;
    const { deviceId, signPublic, boxPublic, boxPublicHex, sealedSecrets } = existing;
    const pair = openAtRest(`device:${deviceId}`, sealedSecrets);
    try {
      if (pair.length !== 64) return null;
      return { deviceId, signPublic, boxPublic, boxPublicHex, signSecret: pair.slice(0, 32), boxSecret: pair.slice(32) };
    } finally {
      pair.fill(0);
    }
  });
}

const VAULT_STATE_META_ID = '__vault_state_meta_v2__';

/** Monotonic version pin stored in sealed db.trust without bumping Dexie schema version. */
export async function loadMaxVaultStateVersion(): Promise<number> {
  const row = await withStore((db) => db.trust.get(VAULT_STATE_META_ID));
  if (!row) return 0;
  try {
    const parsed = JSON.parse(dec.decode(openAtRest(`trust:${VAULT_STATE_META_ID}`, row.sealed))) as { maxVersion?: unknown };
    return typeof parsed?.maxVersion === 'number' && Number.isSafeInteger(parsed.maxVersion) && parsed.maxVersion > 0
      ? parsed.maxVersion
      : 0;
  } catch {
    return 0;
  }
}

export async function saveMaxVaultStateVersion(version: number): Promise<void> {
  if (!Number.isSafeInteger(version) || version < 1) return;
  const prior = await loadMaxVaultStateVersion();
  if (version <= prior) return;
  await withStore((db) => db.trust.put(sealSpaceRow(VAULT_STATE_META_ID, 'trust', { maxVersion: version, updatedAt: Date.now() })));
}

export async function loadOrCreateCollabDevice(): Promise<CollabDeviceIdentity> {
  requireSession(collabWriteGen);
  if (deviceLoadPromise) return deviceLoadPromise;
  const loading = loadOrCreateCollabDeviceImpl();
  deviceLoadPromise = loading;
  try {
    return await loading;
  } finally {
    if (deviceLoadPromise === loading) deviceLoadPromise = null;
  }
}

async function loadOrCreateCollabDeviceImpl(): Promise<CollabDeviceIdentity> {
  const device = await withStore(async (db, gen) => {
    const existing = await db.device.get('self');
    requireSession(gen);
    if (existing) {
      const { deviceId, signPublic, boxPublic, boxPublicHex, sealedSecrets } = existing;
      const pair = openAtRest(`device:${deviceId}`, sealedSecrets);
      try {
        if (pair.length !== 64) throw new Error('Invalid Shared Spaces identity');
        return { deviceId, signPublic, boxPublic, boxPublicHex, signSecret: pair.slice(0, 32), boxSecret: pair.slice(32) };
      } finally {
        pair.fill(0);
      }
    }
    const { generateCollabDevice } = await import('@notes/shared/collab');
    requireSession(gen);
    const fresh = await generateCollabDevice();
    requireSession(gen);
    const pair = new Uint8Array([...fresh.signSecret, ...fresh.boxSecret]);
    await db.device.put(deviceRow(fresh, pair));
    return fresh;
  });
  if (!device) throw new Error('Shared Spaces locked');
  return device;
}

export function sharedListPrefsKey(spaceId: string): string {
  return credentialKey(`privacynotes.sharedListPrefs.${spaceId}`);
}

export async function deleteStoredSharedSpace(spaceId: string): Promise<void> {
  try { localStorage.removeItem(sharedListPrefsKey(spaceId)); } catch { /* Storage unavailable. */ }
  await withStore((db, gen) => db.transaction('rw', [db.docs, db.blobs, db.trust, db.pending, db.sas], async () => {
    requireSession(gen);
    await Promise.all([
      db.docs.delete(spaceId),
      db.blobs.where('spaceId').equals(spaceId).delete(),
      db.trust.delete(spaceId),
      db.pending.delete(spaceId),
      db.sas.where('spaceId').equals(spaceId).delete(),
    ]);
  }));
}

export async function loadStoredYDocUpdate(spaceId: string): Promise<Uint8Array | null> {
  const row = await withStore((db) => db.docs.get(spaceId));
  if (!row) return null;
  try {
    return openAtRest(`doc:${spaceId}`, row.sealedUpdate);
  } catch {
    return null;
  }
}

export async function saveStoredYDocUpdate(spaceId: string, update: Uint8Array): Promise<void> {
  await withStore((db) => db.docs.put({
    spaceId, sealedUpdate: sealAtRest(`doc:${spaceId}`, update), updatedAt: Date.now(),
  }));
}

export async function discardStoredDraft(spaceId: string): Promise<void> {
  await withStore((db, gen) => db.transaction('rw', db.docs, db.pending, async () => {
    requireSession(gen);
    await Promise.all([db.docs.delete(spaceId), db.pending.delete(spaceId)]);
  }));
}

export async function loadSpaceTrustAnchor(spaceId: string): Promise<SpaceTrustAnchor | null> {
  const row = await withStore((db) => db.trust.get(spaceId));
  if (!row) return null;
  try {
    return JSON.parse(dec.decode(openAtRest(`trust:${spaceId}`, row.sealed)));
  } catch {
    return null;
  }
}

export async function saveSpaceTrustAnchor(anchor: Omit<SpaceTrustAnchor, 'updatedAt'>): Promise<void> {
  await withStore((db) => db.trust.put(sealSpaceRow(anchor.spaceId, 'trust', {
    spaceId: anchor.spaceId,
    pinnedApprovers: [...new Set(anchor.pinnedApprovers.filter(Boolean))],
    ownerDeviceId: anchor.ownerDeviceId,
    ownerDeviceIds: anchor.ownerDeviceIds,
    minRevision: Math.max(1, Math.trunc(anchor.minRevision)),
    minKeyVersion: Math.max(1, Math.trunc(anchor.minKeyVersion)),
    wrapSender: anchor.wrapSender,
    updatedAt: Date.now(),
  })));
}

export async function loadPendingOfflineState(spaceId: string): Promise<StoredPendingOfflineState | null> {
  const row = await withStore((db) => db.pending.get(spaceId));
  if (!row) return null;
  try {
    const state = JSON.parse(dec.decode(openAtRest(`pending:${spaceId}`, row.sealed)));
    return { ...state, delta: base64ToBytes(state.delta) };
  } catch {
    return null;
  }
}

export async function savePendingOfflineState(spaceId: string, state: StoredPendingOfflineState): Promise<void> {
  await withStore((db) => db.pending.put(pendingRow(spaceId, state)));
}

export async function clearPendingOfflineState(spaceId: string): Promise<void> {
  await withStore((db) => db.pending.delete(spaceId));
}

export async function putSharedBlob(spaceId: string, blobId: string, ciphertext: Uint8Array): Promise<void> {
  await withStore((db) => db.blobs.put({ blobId, spaceId, ciphertext, createdAt: Date.now() }));
}

export async function getSharedBlob(blobId: string): Promise<Uint8Array | null> {
  const row = await withStore((db) => db.blobs.get(blobId));
  return row?.ciphertext ?? null;
}

export async function deleteSharedBlob(blobId: string): Promise<void> {
  await withStore((db) => db.blobs.delete(blobId));
}

function collabSasKey(kind: StoredCollabSasRecord['kind'], id: string): string {
  return `${kind}:${id}`;
}

export async function saveCollabSas(record: StoredCollabSasRecord): Promise<void> {
  const entityId = record.kind === 'invite' || record.kind === 'join-wait' ? record.inviteId : record.approvalId;
  const id = collabSasKey(record.kind, entityId);
  const saved = await withStore((db) => db.sas.put({
    id, spaceId: record.spaceId, expiresAt: record.expiresAt,
    sealed: sealAtRest(`sas:${id}`, enc.encode(JSON.stringify(record))),
  }));
  if (!saved) throw new Error('Shared Spaces locked');
}

function readSas<T extends StoredCollabSasRecord>(row: StoredSasRow, kind: T['kind']): T | null {
  try {
    const parsed = JSON.parse(dec.decode(openAtRest(`sas:${row.id}`, row.sealed))) as T;
    return parsed?.kind === kind ? parsed : null;
  } catch {
    return null;
  }
}

export async function loadCollabSas<T extends StoredCollabSasRecord>(
  kind: T['kind'],
  entityId: string,
): Promise<T | null> {
  return withStore(async (db, gen) => {
    const id = collabSasKey(kind, entityId);
    const row = await db.sas.get(id);
    if (!row || !current(gen)) return null;
    if (row.expiresAt > Date.now()) return readSas<T>(row, kind);
    await db.sas.delete(id);
    return null;
  });
}

export async function loadLatestCollabSasForSpace<T extends StoredCollabSasRecord>(
  kind: T['kind'],
  spaceId: string,
): Promise<T | null> {
  return withStore(async (db, gen) => {
    const rows = await db.sas.where('spaceId').equals(spaceId).toArray();
    const now = Date.now();
    let best: T | null = null;
    for (const row of rows) {
      if (!current(gen)) return null;
      if (!row.id.startsWith(`${kind}:`)) continue;
      if (row.expiresAt <= now) {
        await db.sas.delete(row.id);
        continue;
      }
      const parsed = readSas<T>(row, kind);
      if (parsed && (!best || parsed.expiresAt > best.expiresAt)) best = parsed;
    }
    return best;
  });
}

export async function deleteCollabSas(kind: StoredCollabSasRecord['kind'], entityId: string): Promise<void> {
  await withStore((db) => db.sas.delete(collabSasKey(kind, entityId)));
}

export async function clearCollabStore(): Promise<void> {
  beginCollabWipe();
  await Dexie.delete(collabDbName());
}
