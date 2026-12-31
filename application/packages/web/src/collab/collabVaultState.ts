// Synced encrypted vault state, phrase-ring candidate resolution, and bridge_roster chaining.

import type { SupabaseClient } from '@notes/shared';
import {
  deriveVaultCollabIdentity,
  deriveVaultCollabStateKey,
  openVaultCollabState,
  sealVaultCollabState,
  verifyCollabRoster,
  type CollabDeviceIdentity,
  type CollabRosterPayload,
  type SignedCollabRoster,
  type VaultCollabAnchor,
  type VaultCollabState,
} from '@notes/shared/collab';
import { currentKeyEpoch, KeyEpochUnknown, openWithRing, ringKeyCopies } from '../keyRing';
import { reportPhraseReplaced } from '../phraseReplaced';
import { accountAuthorization } from '../sessionAccount';
import { collabServerClient, type CollabEdgeConfig, type ServerVaultStateRow } from './collabClient';
import { collabEnabled } from './collabConfig';
import { loadLegacyCollabDevice, loadMaxVaultStateVersion, saveMaxVaultStateVersion } from './collabStore';
import { CollabEdgeError } from './wsRelay';

export function emptyVaultCollabState(): VaultCollabState {
  return { v: 1, anchors: {}, pendingInvites: {} };
}

export function zeroCollabIdentity(id: CollabDeviceIdentity | null | undefined): void {
  id?.signSecret.fill(0);
  id?.boxSecret.fill(0);
}

export function adminIdsOfRoster(roster: CollabRosterPayload): string[] {
  const out = new Set<string>([roster.ownerDeviceId]);
  for (const m of roster.members) if (m.role === 'owner' || m.role === 'backup') out.add(m.deviceId);
  return [...out];
}

export function ownerIdsOfRoster(roster: CollabRosterPayload): Set<string> {
  return new Set([roster.ownerDeviceId, ...roster.members.filter((m) => m.role === 'owner').map((m) => m.deviceId)]);
}

function compareAnchorFreshness(a: VaultCollabAnchor, b: VaultCollabAnchor): number {
  if (a.minKeyVersion !== b.minKeyVersion) return a.minKeyVersion - b.minKeyVersion;
  return a.minRevision - b.minRevision;
}

export function mergeVaultAnchors(remote: VaultCollabAnchor, local: VaultCollabAnchor): VaultCollabAnchor {
  // Local/incoming anchor wins (minRevision, minKeyVersion) ties so a V1 wrapSender update is preserved.
  const localWins = compareAnchorFreshness(local, remote) >= 0;
  const primary = localWins ? local : remote;
  const fallback = localWins ? remote : local;
  return {
    pinnedApprovers: [...new Set([...remote.pinnedApprovers, ...local.pinnedApprovers].filter(Boolean))],
    ownerDeviceId: primary.ownerDeviceId ?? fallback.ownerDeviceId,
    ownerDeviceIds: primary.ownerDeviceIds ?? fallback.ownerDeviceIds,
    minRevision: Math.max(remote.minRevision, local.minRevision),
    minKeyVersion: Math.max(remote.minKeyVersion, local.minKeyVersion),
    wrapSender: primary.wrapSender ?? fallback.wrapSender,
  };
}

export function mergeVaultCollabStates(
  remote: VaultCollabState,
  local: VaultCollabState,
  opts?: {
    clearedInviteIds?: ReadonlySet<string>;
    deletedSpaceIds?: ReadonlySet<string>;
    activeSpaceIds?: ReadonlySet<string>;
    explicitDisplayName?: boolean;
  },
): VaultCollabState {
  const now = Date.now();
  const anchors: Record<string, VaultCollabAnchor> = {};
  const spaceIds = new Set([...Object.keys(remote.anchors), ...Object.keys(local.anchors)]);
  for (const id of spaceIds) {
    if (opts?.deletedSpaceIds?.has(id)) continue;
    if (opts?.activeSpaceIds && !opts.activeSpaceIds.has(id)) continue;
    const r = remote.anchors[id];
    const l = local.anchors[id];
    anchors[id] = r && l ? mergeVaultAnchors(r, l) : (l ?? r)!;
  }

  const pendingInvites: VaultCollabState['pendingInvites'] = {};
  const inviteIds = new Set([...Object.keys(remote.pendingInvites), ...Object.keys(local.pendingInvites)]);
  for (const id of inviteIds) {
    if (opts?.clearedInviteIds?.has(id)) continue;
    const entry = local.pendingInvites[id] ?? remote.pendingInvites[id];
    if (entry && entry.expiresAt > now) pendingInvites[id] = entry;
  }

  const displayName = opts?.explicitDisplayName
    ? (local.defaultDisplayName ?? remote.defaultDisplayName)
    : (remote.defaultDisplayName ?? local.defaultDisplayName);
  return {
    v: 1,
    ...(displayName ? { defaultDisplayName: displayName } : {}),
    anchors,
    pendingInvites,
  };
}

function decryptVaultStateRow(row: ServerVaultStateRow, syncKey: Uint8Array, pubkey: string): VaultCollabState {
  try {
    return openWithRing(
      'sync',
      syncKey,
      (k) => {
        const stateKey = deriveVaultCollabStateKey(k);
        try {
          return openVaultCollabState(row, stateKey, pubkey, row.key_epoch, row.version);
        } finally {
          stateKey.fill(0);
        }
      },
      row.key_epoch,
    );
  } catch (err) {
    if (err instanceof KeyEpochUnknown) {
      reportPhraseReplaced('settings');
    }
    throw err;
  }
}

export async function openSyncedVaultState(
  row: ServerVaultStateRow | null | undefined,
  syncKey: Uint8Array,
  pubkey: string,
): Promise<{ version: number; keyEpoch: number; state: VaultCollabState } | null> {
  const maxVersion = await loadMaxVaultStateVersion();
  if (!row) {
    if (maxVersion > 0) throw new Error('vault_state_rollback');
    return null;
  }
  if (row.version < maxVersion) {
    throw new Error('vault_state_rollback');
  }
  const state = decryptVaultStateRow(row, syncKey, pubkey);
  await saveMaxVaultStateVersion(row.version);
  return { version: row.version, keyEpoch: row.key_epoch, state };
}

export interface VaultStateMutationResult {
  next: VaultCollabState;
  clearedInviteIds?: ReadonlySet<string>;
  deletedSpaceIds?: ReadonlySet<string>;
  activeSpaceIds?: ReadonlySet<string>;
  explicitDisplayName?: boolean;
}

export async function mutateSyncedVaultState(params: {
  edgeCfg: CollabEdgeConfig;
  syncKey: Uint8Array;
  pubkey: string;
  initialRow?: ServerVaultStateRow | null;
  mutate: (cur: VaultCollabState) => VaultStateMutationResult;
}): Promise<{ version: number; state: VaultCollabState }> {
  const { edgeCfg, syncKey, pubkey, mutate } = params;
  let currentRow: ServerVaultStateRow | null = params.initialRow !== undefined
    ? params.initialRow
    : (await collabServerClient.list(edgeCfg)).vaultState ?? null;

  for (let attempt = 0; attempt < 3; attempt++) {
    const opened = currentRow ? await openSyncedVaultState(currentRow, syncKey, pubkey) : null;
    const baseState = opened?.state ?? emptyVaultCollabState();
    const expectedVersion = opened?.version ?? 0;
    const { next, clearedInviteIds, deletedSpaceIds, activeSpaceIds, explicitDisplayName } = mutate(baseState);
    const epoch = currentKeyEpoch();
    const stateKey = deriveVaultCollabStateKey(syncKey);
    const targetVersion = expectedVersion + 1;
    let sealed: { nonce: string; ciphertext: string };
    try {
      sealed = sealVaultCollabState(next, stateKey, pubkey, epoch, targetVersion);
    } finally {
      stateKey.fill(0);
    }
    try {
      const saved = await collabServerClient.saveVaultState(edgeCfg, {
        expectedVersion,
        keyEpoch: epoch,
        nonce: sealed.nonce,
        ciphertext: sealed.ciphertext,
      });
      if (saved.version !== targetVersion) throw new Error('vault_state_version_mismatch');
      await saveMaxVaultStateVersion(saved.version);
      return { version: saved.version, state: next };
    } catch (err) {
      if (err instanceof CollabEdgeError && err.code === 'state_conflict' && attempt < 2) {
        const conflictRow = (err.data.vaultState ?? null) as ServerVaultStateRow | null;
        if (conflictRow) {
          const remoteOpened = await openSyncedVaultState(conflictRow, syncKey, pubkey);
          const merged = mergeVaultCollabStates(remoteOpened?.state ?? emptyVaultCollabState(), next, {
            clearedInviteIds, deletedSpaceIds, activeSpaceIds, explicitDisplayName,
          });
          // Retry immediately with the merged view against the server's latest version.
          const mergedEpoch = currentKeyEpoch();
          const retryVersion = conflictRow.version + 1;
          const retryKey = deriveVaultCollabStateKey(syncKey);
          let retrySealed: { nonce: string; ciphertext: string };
          try {
            retrySealed = sealVaultCollabState(merged, retryKey, pubkey, mergedEpoch, retryVersion);
          } finally {
            retryKey.fill(0);
          }
          try {
            const retried = await collabServerClient.saveVaultState(edgeCfg, {
              expectedVersion: conflictRow.version,
              keyEpoch: mergedEpoch,
              nonce: retrySealed.nonce,
              ciphertext: retrySealed.ciphertext,
            });
            if (retried.version !== retryVersion) throw new Error('vault_state_version_mismatch');
            await saveMaxVaultStateVersion(retried.version);
            return { version: retried.version, state: merged };
          } catch (retryErr) {
            if (retryErr instanceof CollabEdgeError && retryErr.code === 'state_conflict') {
              currentRow = (retryErr.data.vaultState ?? null) as ServerVaultStateRow | null;
              continue;
            }
            throw retryErr;
          }
        }
        currentRow = null;
        continue;
      }
      throw err;
    }
  }
  throw new Error('state_conflict');
}

export async function resolveVaultCandidates(
  syncKey: Uint8Array,
  pubkey: string,
  includeLegacy = true,
): Promise<{ primary: CollabDeviceIdentity; candidates: CollabDeviceIdentity[]; legacyDeviceId: string | null }> {
  const primary = await deriveVaultCollabIdentity(syncKey);
  const candidates: CollabDeviceIdentity[] = [primary];
  const seen = new Set<string>([primary.deviceId]);

  const priorMap = ringKeyCopies(pubkey);
  if (priorMap) {
    try {
      const epochs = [...priorMap.keys()].sort((a, b) => b - a);
      for (const epoch of epochs) {
        const entry = priorMap.get(epoch);
        if (!entry) continue;
        try {
          const id = await deriveVaultCollabIdentity(entry.sync);
          if (!seen.has(id.deviceId)) {
            seen.add(id.deviceId);
            candidates.push(id);
          } else {
            zeroCollabIdentity(id);
          }
        } catch {
          /* skip invalid ring key */
        }
      }
    } finally {
      for (const entry of priorMap.values()) {
        entry.sync.fill(0);
        entry.local.fill(0);
        entry.inbox.fill(0);
      }
    }
  }

  let legacyDeviceId: string | null = null;
  if (includeLegacy) {
    const legacy = await loadLegacyCollabDevice().catch(() => null);
    if (legacy) {
      legacyDeviceId = legacy.deviceId;
      if (!seen.has(legacy.deviceId)) {
        seen.add(legacy.deviceId);
        candidates.push(legacy);
      } else {
        zeroCollabIdentity(legacy);
      }
    }
  }
  return { primary, candidates, legacyDeviceId };
}

/** Verify signedRoster, chaining through bridgeRoster only when needed and authorized. */
export async function verifyRosterWithBridge(params: {
  signedRoster: SignedCollabRoster;
  bridgeRoster?: SignedCollabRoster | null;
  expectedSpaceId: string;
  approvers: Set<string>;
  minRevision: number;
  minKeyVersion: number;
  previousRoster?: CollabRosterPayload;
  pinnedOwners?: { ownerDeviceId: string; ownerDeviceIds: readonly string[] };
}): Promise<{ verified: CollabRosterPayload; approvers: Set<string> }> {
  const approvers = new Set(params.approvers);
  let previousRoster = params.previousRoster;
  const bridge = params.bridgeRoster;
  if (
    bridge &&
    !approvers.has(params.signedRoster.signerDeviceId) &&
    approvers.has(bridge.signerDeviceId) &&
    bridge.payload.revision >= params.minRevision &&
    bridge.payload.keyVersion >= params.minKeyVersion
  ) {
    const verifiedBridge = await verifyCollabRoster({
      signed: bridge,
      expectedSpaceId: params.expectedSpaceId,
      allowedSigners: approvers,
      minRevision: params.minRevision,
      minKeyVersion: params.minKeyVersion,
      previousRoster,
      pinnedOwners: params.pinnedOwners,
    });
    for (const id of adminIdsOfRoster(verifiedBridge)) approvers.add(id);
    // Passing previousRoster: verifiedBridge lets vaultCollabId_owner sign subsequent rosters cleanly.
    previousRoster = verifiedBridge;
  }
  const verified = await verifyCollabRoster({
    signed: params.signedRoster,
    expectedSpaceId: params.expectedSpaceId,
    allowedSigners: approvers,
    minRevision: Math.max(params.minRevision, previousRoster?.revision ?? 1),
    minKeyVersion: Math.max(params.minKeyVersion, previousRoster?.keyVersion ?? 1),
    previousRoster,
    pinnedOwners: params.pinnedOwners,
  });
  return { verified, approvers };
}

export async function buildOwnerVaultBridge(params: {
  roster: CollabRosterPayload;
  spaceKey: Uint8Array;
  oldDevice: CollabDeviceIdentity;
  vaultDevice: CollabDeviceIdentity;
  ownerLabel: string;
}) {
  const { roster, spaceKey, oldDevice, vaultDevice, ownerLabel } = params;
  const filtered = roster.members.filter((m) => m.deviceId !== vaultDevice.deviceId);
  const nextRoster: CollabRosterPayload = {
    ...roster,
    revision: roster.revision + 1,
    ownerDeviceId: vaultDevice.deviceId,
    members: [...filtered, { deviceId: vaultDevice.deviceId, boxPublicHex: vaultDevice.boxPublicHex, label: ownerLabel, role: 'owner' }],
  };
  const { signCollabRoster, wrapSpaceKey } = await import('@notes/shared/collab');
  const signedRoster = await signCollabRoster(nextRoster, oldDevice);
  const wrappedKey = await wrapSpaceKey({
    spaceId: roster.spaceId, keyVersion: roster.keyVersion, spaceKey,
    sender: oldDevice, recipientDeviceId: vaultDevice.deviceId, recipientBoxHex: vaultDevice.boxPublicHex,
  });
  return { nextRoster, signedRoster, wrappedKey };
}

function supabaseEndpoint(client: object): { supabaseUrl: string; anonKey: string } | null {
  const rec = client as Record<string, unknown>;
  const supabaseUrl = typeof rec.supabaseUrl === 'string' ? rec.supabaseUrl : '';
  const anonKey = typeof rec.supabaseKey === 'string' ? rec.supabaseKey : '';
  return supabaseUrl && anonKey ? { supabaseUrl, anonKey } : null;
}

/** Re-seal an older-epoch synced vault state row during the phrase-change background pass. */
export async function rewriteCollabVaultState(opts: {
  supabase: SupabaseClient;
  pubkey: string;
  syncKey: Uint8Array;
  epoch: number;
  isCurrent: () => boolean;
}): Promise<'done' | 'left' | 'phrase_replaced'> {
  if (!collabEnabled()) return 'done';
  const endpoint = supabaseEndpoint(opts.supabase);
  if (!endpoint) return 'done';
  const { supabaseUrl, anonKey } = endpoint;
  const key = new Uint8Array(opts.syncKey);
  if (key.every((b) => b === 0)) return 'left';
  try {
    const edgeCfg: CollabEdgeConfig = {
      supabaseUrl,
      anonKey,
      getToken: async () => {
        const authHeader = opts.isCurrent() ? await accountAuthorization(opts.supabase, opts.pubkey) : null;
        if (!authHeader) throw new Error('missing session token');
        return authHeader.slice('Bearer '.length);
      },
    };
    const snap = await collabServerClient.list(edgeCfg);
    if (!opts.isCurrent()) return 'left';
    const row = snap.vaultState;
    if (!row || row.key_epoch >= opts.epoch) return 'done';
    await mutateSyncedVaultState({
      edgeCfg,
      syncKey: key,
      pubkey: opts.pubkey,
      initialRow: row,
      mutate: (cur) => ({ next: cur }),
    });
    return 'done';
  } catch (err) {
    if (err instanceof CollabEdgeError && err.code === 'phrase_replaced') {
      reportPhraseReplaced('write');
      return 'phrase_replaced';
    }
    if (err instanceof KeyEpochUnknown) return 'phrase_replaced';
    return 'left';
  } finally {
    key.fill(0);
  }
}
