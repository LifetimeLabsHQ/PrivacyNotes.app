/**
 * Bootstraps and persists an isolated Shared Space Y.Doc session (vault-bound
 * identity, synced trust anchors, silent V1->V2 upgrade, relay transport, and cleanup).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as Y from 'yjs';
import {
  collabVerificationWords,
  generateCollabDevice,
  type CollabDeviceIdentity,
  type VaultCollabAnchor,
  type VaultCollabState,
} from '@notes/shared/collab';
import { useAuth } from '../auth';
import { accountAuthorization } from '../sessionAccount';
import { isDemoMode } from '../demo';
import { onSessionWipe } from '../localKey';
import { InMemoryBlindRelay, type CollabRelayTransport } from './blindRelay';
import {
  collabServerClient,
  type CollabEdgeConfig,
  type ServerSharedSpacesSnapshot,
  type ServerVaultStateRow,
} from './collabClient';
import { collabEnabled } from './collabConfig';
import { friendlyCollabError } from './collabErrors';
import {
  clearPendingOfflineState,
  deleteCollabSas,
  discardStoredDraft,
  loadLatestCollabSasForSpace,
  loadOrCreateCollabDevice,
  loadPendingOfflineState,
  loadSpaceTrustAnchor,
  loadStoredYDocUpdate,
  savePendingOfflineState,
  saveSpaceTrustAnchor,
  saveStoredYDocUpdate,
  type SpaceTrustAnchor,
  type StoredJoinWaitSas,
} from './collabStore';
import {
  emptyVaultCollabState,
  mergeVaultAnchors,
  mutateSyncedVaultState,
  openSyncedVaultState,
  resolveVaultCandidates,
  zeroCollabIdentity,
} from './collabVaultState';
import { EncryptedYjsSession, HYDRATE_ORIGIN, WAITING_FOR_SNAPSHOT } from './encryptedYjsSession';
import {
  peerColorForDevice,
  readSharedSpaceName,
  seedDemoSharedSpace,
  writeSharedHiddenSections,
  writeSharedMemberName,
  writeSharedSpaceName,
} from './sharedSpaceModel';
import { canPersistCollab, DEMO_SHARED_SPACE_ID, type SharedSpaceSummary } from './sharedSpacesIndex';
import { WebSocketRelayTransport } from './wsRelay';

const pendingRoomWrites = new Map<string, Promise<void>>();

export interface WorkspaceRuntime {
  liveMode: boolean;
  edgeCfg: CollabEdgeConfig | null;
  selfPubkey: string | null;
  ownerPubkey: string | null;
  ownerDeviceId: string | null;
  session: EncryptedYjsSession;
  relay: CollabRelayTransport;
  partnerDevice: CollabDeviceIdentity | null;
  partnerSession: EncryptedYjsSession | null;
  sasWords: [string, string, string, string] | null;
  needsOriginalDeviceUpgrade: boolean;
  memberDeviceGroups: Array<{ space_id: string; device_ids: string[]; is_self: boolean }>;
  initialVaultState: VaultCollabState;
  initialVaultStateRow: ServerVaultStateRow | null;
  getSyncKey?: () => Uint8Array | null;
  drainSaves?: () => Promise<void>;
}

function liveSyncKeyCopy(key: Uint8Array | undefined): Uint8Array | null {
  if (!key || key.length !== 32) return null;
  const copy = new Uint8Array(key);
  if (copy.every((b) => b === 0)) return null;
  return copy;
}

function mergeLocalAndSyncedAnchor(
  local: SpaceTrustAnchor | null,
  synced: VaultCollabAnchor | undefined,
): VaultCollabAnchor | null {
  if (local && synced) {
    return mergeVaultAnchors(synced, {
      pinnedApprovers: local.pinnedApprovers,
      ownerDeviceId: local.ownerDeviceId,
      ownerDeviceIds: local.ownerDeviceIds,
      minRevision: local.minRevision,
      minKeyVersion: local.minKeyVersion,
      wrapSender: local.wrapSender,
    });
  }
  if (local) {
    return {
      pinnedApprovers: local.pinnedApprovers,
      ownerDeviceId: local.ownerDeviceId,
      ownerDeviceIds: local.ownerDeviceIds,
      minRevision: local.minRevision,
      minKeyVersion: local.minKeyVersion,
      wrapSender: local.wrapSender,
    };
  }
  return synced ?? null;
}

export function useSharedSpaceRuntime({
  space,
  isPendingCreate,
  onSpaceCreated,
  onUpdateSummary,
}: {
  space: SharedSpaceSummary;
  isPendingCreate: boolean;
  onSpaceCreated?: () => void;
  onUpdateSummary?: (patch: Partial<Pick<SharedSpaceSummary, 'autofillDevice'>>) => void;
}) {
  const { t } = useTranslation('collab');
  const { auth, supabase } = useAuth();
  const [runtime, setRuntime] = useState<WorkspaceRuntime | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [reloadSeq, setReloadSeq] = useState(0);
  const skipPersistRef = useRef(false);
  const initialSpaceNameRef = useRef(space.name);
  initialSpaceNameRef.current = space.name;
  const initialOwnerNameRef = useRef(space.initialOwnerName);
  initialOwnerNameRef.current = space.initialOwnerName;
  const initialAutofillDevRef = useRef(space.autofillDevice);
  initialAutofillDevRef.current = space.autofillDevice;
  const initialHiddenSectionsRef = useRef(space.initialHiddenSections);
  initialHiddenSectionsRef.current = space.initialHiddenSections;
  const isPendingCreateRef = useRef(isPendingCreate);
  isPendingCreateRef.current = isPendingCreate;
  const onSpaceCreatedRef = useRef(onSpaceCreated);
  onSpaceCreatedRef.current = onSpaceCreated;
  const onUpdateSummaryRef = useRef(onUpdateSummary);
  onUpdateSummaryRef.current = onUpdateSummary;
  const authPubkey = auth.status === 'authenticated' ? auth.pubkey : null;
  const authEncryptionKey = auth.status === 'authenticated' ? auth.encryptionKey : undefined;

  const reloadRuntime = useCallback(() => {
    setReloadSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let saveTimer: number | null = null;
    let wiped = false;
    type RecordKind = 'doc' | 'pending' | 'trust';
    const saves = new Map<RecordKind, Promise<void>>();
    const failed = new Set<RecordKind>();
    const trackSave = (kind: RecordKind, save: () => Promise<void>) => {
      const write = (saves.get(kind) ?? Promise.resolve()).then(async () => {
        if (wiped) return;
        try {
          await save();
          failed.delete(kind);
        } catch (error) {
          failed.add(kind);
          throw error;
        } finally {
          if (!cancelled) setSaveFailed(failed.size > 0);
        }
      });
      saves.set(kind, write.catch(() => {}));
      return write;
    };
    const drainSaves = async () => { await Promise.all(saves.values()); };
    const saveDoc = (doc: Y.Doc) => {
      const update = Y.encodeStateAsUpdate(doc);
      trackSave('doc', () => saveStoredYDocUpdate(space.spaceId, update));
    };
    let built: WorkspaceRuntime | null = null;
    let createdSession: EncryptedYjsSession | null = null;
    let activeDevice: CollabDeviceIdentity | null = null;
    let upgradeTarget: CollabDeviceIdentity | null = null;
    let upgradeStarted = false;
    skipPersistRef.current = false;
    const unsubscribe = onSessionWipe(() => {
      wiped = true;
      if (cancelled) return;
      cancelled = true;
      createdSession?.destroy();
      built?.partnerSession?.destroy();
      zeroCollabIdentity(activeDevice);
      zeroCollabIdentity(upgradeTarget);
      skipPersistRef.current = true;
      if (saveTimer !== null) window.clearTimeout(saveTimer);
    });
    setSetupError(null);
    setSaveFailed(false);

    void (async () => {
      try {
        await pendingRoomWrites.get(space.spaceId);
        if (cancelled) return;

        const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
        const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
        const liveMode =
          !isDemoMode() &&
          collabEnabled() &&
          auth.status === 'authenticated' &&
          Boolean(supabaseUrl && anonKey);
        const selfPubkey = authPubkey;

        const edgeCfg: CollabEdgeConfig | null =
          liveMode && supabaseUrl && anonKey
            ? {
                supabaseUrl,
                anonKey,
                getToken: async () => {
                  const authorization = !cancelled && !wiped && selfPubkey && await accountAuthorization(supabase, selfPubkey);
                  if (!authorization || cancelled || wiped) throw new Error('missing session token');
                  return authorization.slice('Bearer '.length);
                },
              }
            : null;

        const syncKey = liveSyncKeyCopy(authEncryptionKey);
        let primaryVault: CollabDeviceIdentity | null = null;
        let candidates: CollabDeviceIdentity[] = [];
        let legacyDeviceId: string | null = null;
        if (syncKey && selfPubkey) {
          const resolved = await resolveVaultCandidates(syncKey, selfPubkey, liveMode);
          primaryVault = resolved.primary;
          candidates = resolved.candidates;
          legacyDeviceId = resolved.legacyDeviceId;
        } else {
          const fallback = await loadOrCreateCollabDevice();
          primaryVault = fallback;
          candidates = [fallback];
        }
        if (cancelled) {
          for (const c of candidates) zeroCollabIdentity(c);
          syncKey?.fill(0);
          return;
        }

        const [saved, savedLocalAnchor, savedPending] = await Promise.all([
          loadStoredYDocUpdate(space.spaceId),
          loadSpaceTrustAnchor(space.spaceId),
          loadPendingOfflineState(space.spaceId),
        ]);
        if (cancelled) {
          for (const c of candidates) zeroCollabIdentity(c);
          syncKey?.fill(0);
          return;
        }

        let snap: ServerSharedSpacesSnapshot | null = null;
        let syncedVaultState = emptyVaultCollabState();
        let syncedVaultStateRow: ServerVaultStateRow | null = null;
        let serverSpace: ServerSharedSpacesSnapshot['spaces'][number] | undefined;
        let serverMembership: ServerSharedSpacesSnapshot['memberships'][number] | undefined;
        let serverGrants: NonNullable<ServerSharedSpacesSnapshot['deviceGrants']> = [];
        let needsOriginalDeviceUpgrade = false;
        let device: CollabDeviceIdentity = primaryVault;

        if (liveMode && edgeCfg && syncKey && selfPubkey) {
          // List FIRST, match candidate identity, then register the active identity.
          snap = await collabServerClient.list(edgeCfg);
          if (cancelled) {
            for (const c of candidates) zeroCollabIdentity(c);
            syncKey.fill(0);
            return;
          }
          syncedVaultStateRow = snap.vaultState ?? null;
          const openedVault = await openSyncedVaultState(syncedVaultStateRow, syncKey, selfPubkey);
          if (openedVault) syncedVaultState = openedVault.state;

          serverSpace = snap.spaces.find((s) => s.id === space.spaceId);
          const spaceMemberships = snap.memberships.filter((m) => m.space_id === space.spaceId);
          // Prefer current vault identity, then prior epochs, then legacy device.
          for (const candidate of candidates) {
            const match = spaceMemberships.find((m) => m.device_id === candidate.deviceId);
            if (match) {
              device = candidate;
              serverMembership = match;
              break;
            }
          }
          serverGrants = (snap.deviceGrants ?? []).filter((g) => g.space_id === space.spaceId);
          if (serverSpace && !serverMembership) {
            needsOriginalDeviceUpgrade = true;
          }
          const shouldUpgradeFromLegacy = Boolean(
            serverSpace &&
            serverMembership &&
            !needsOriginalDeviceUpgrade &&
            legacyDeviceId &&
            device.deviceId === legacyDeviceId &&
            device.deviceId !== primaryVault.deviceId &&
            !spaceMemberships.some((m) => m.device_id === primaryVault.deviceId),
          );
          if (shouldUpgradeFromLegacy) upgradeTarget = primaryVault;
          for (const c of candidates) {
            if (c !== device && c !== upgradeTarget) zeroCollabIdentity(c);
          }
          activeDevice = device;

          // An existing membership row already proves this device is registered in collab_devices.
          if (!needsOriginalDeviceUpgrade && !serverMembership) {
            await collabServerClient.registerDevice(edgeCfg, device, 'Vault');
            if (cancelled) {
              zeroCollabIdentity(activeDevice);
              zeroCollabIdentity(upgradeTarget);
              syncKey.fill(0);
              return;
            }
          }
        } else {
          activeDevice = device;
          for (const c of candidates) if (c !== device) zeroCollabIdentity(c);
        }

        const syncAnchorToVault = async (
          anchor: VaultCollabAnchor,
          extra?: { explicitDisplayName?: string; activeSpaceIds?: ReadonlySet<string> },
        ) => {
          if (!liveMode || !edgeCfg || !selfPubkey || cancelled || wiped) return;
          const k = liveSyncKeyCopy(authEncryptionKey);
          if (!k) return;
          try {
            const res = await mutateSyncedVaultState({
              edgeCfg,
              syncKey: k,
              pubkey: selfPubkey,
              initialRow: syncedVaultStateRow,
              mutate: (cur) => {
                const existing = cur.anchors[space.spaceId];
                const merged = existing ? mergeVaultAnchors(existing, anchor) : anchor;
                const next: VaultCollabState = {
                  ...cur,
                  ...(extra?.explicitDisplayName ? { defaultDisplayName: extra.explicitDisplayName } : {}),
                  anchors: { ...cur.anchors, [space.spaceId]: merged },
                };
                return {
                  next,
                  activeSpaceIds: extra?.activeSpaceIds,
                  explicitDisplayName: Boolean(extra?.explicitDisplayName),
                };
              },
            });
            syncedVaultState = res.state;
            syncedVaultStateRow = null;
          } catch {
            /* local db.trust still holds the anchor; next open retries sync */
          } finally {
            k.fill(0);
          }
        };

        let mergedAnchor = mergeLocalAndSyncedAnchor(savedLocalAnchor, syncedVaultState.anchors[space.spaceId]);

        // Recover invitee trust anchor from persisted join-wait.words if Owner already approved.
        if (liveMode && edgeCfg && serverSpace && serverMembership && !mergedAnchor) {
          const joinWait = await loadLatestCollabSasForSpace<StoredJoinWaitSas>('join-wait', space.spaceId);
          if (
            joinWait?.words &&
            serverMembership.wrapped_key.senderDeviceId === joinWait.inviterDeviceId
          ) {
            const pinned: VaultCollabAnchor = {
              pinnedApprovers: [joinWait.inviterDeviceId],
              wrapSender: { deviceId: joinWait.inviterDeviceId, keyVersion: serverMembership.key_version },
              minRevision: 1,
              minKeyVersion: 1,
            };
            await saveSpaceTrustAnchor({ spaceId: space.spaceId, ...pinned });
            await syncAnchorToVault(pinned);
            await deleteCollabSas('join-wait', joinWait.inviteId);
            mergedAnchor = pinned;
          }
        }

        const doc = new Y.Doc();
        if (saved) Y.applyUpdate(doc, saved, HYDRATE_ORIGIN);
        if (!liveMode && space.spaceId === DEMO_SHARED_SPACE_ID && !saved) {
          seedDemoSharedSpace(doc);
        }

        const relay: CollabRelayTransport = liveMode && edgeCfg
          ? new WebSocketRelayTransport({
              spaceId: space.spaceId,
              getTicket: async (reconcile) => {
                const res = await collabServerClient.fetchRoomTicket(edgeCfg, {
                  spaceId: space.spaceId,
                  deviceId: device.deviceId,
                  reconcile,
                });
                return res.ticket ?? res;
              },
            })
          : new InMemoryBlindRelay();

        const creatingLiveSpace = Boolean(
          liveMode && edgeCfg && !needsOriginalDeviceUpgrade && !serverSpace && isPendingCreateRef.current,
        );
        const ownerDisplayName = initialOwnerNameRef.current?.trim() || syncedVaultState.defaultDisplayName?.trim() || t('roles.owner');
        if (creatingLiveSpace || (!liveMode && !saved && !readSharedSpaceName(doc))) {
          writeSharedSpaceName(doc, initialSpaceNameRef.current);
          writeSharedMemberName(doc, device.deviceId, ownerDisplayName);
          if (initialHiddenSectionsRef.current?.length) {
            writeSharedHiddenSections(doc, initialHiddenSectionsRef.current);
          }
        }

        // Fail closed when vaultState is withheld unless self signed the latest roster.
        const selfSignedLatest = Boolean(
          serverSpace && serverSpace.signed_roster?.signerDeviceId === device.deviceId,
        );
        const pinnedApprovers = mergedAnchor?.pinnedApprovers ?? (
          selfSignedLatest || !liveMode ? [device.deviceId] : []
        );

        const session = new EncryptedYjsSession({
          spaceId: space.spaceId,
          docId: '__space__',
          device,
          relay,
          trustedRootDeviceId: pinnedApprovers[0] ?? device.deviceId,
          pinnedApprovers,
          ownerDeviceId: mergedAnchor?.ownerDeviceId,
          ownerDeviceIds: mergedAnchor?.ownerDeviceIds,
          wrapSender: mergedAnchor?.wrapSender,
          minRevision: mergedAnchor?.minRevision ?? 0,
          minKeyVersion: mergedAnchor?.minKeyVersion ?? 0,
          onTrustAdvance: (anchor) => {
            if (!cancelled && !skipPersistRef.current) {
              trackSave('trust', () => saveSpaceTrustAnchor({ spaceId: space.spaceId, ...anchor }));
              void syncAnchorToVault(anchor);
            }
          },
          onPendingStateChange: (pending) => {
            if (cancelled || skipPersistRef.current) return;
            return trackSave('pending', () => {
              if (!canPersistCollab()) throw new Error(WAITING_FOR_SNAPSHOT);
              return pending ? savePendingOfflineState(space.spaceId, pending) : clearPendingOfflineState(space.spaceId);
            });
          },
          onDiscardReload: async () => {
            if (cancelled) return;
            skipPersistRef.current = true;
            if (saveTimer !== null) window.clearTimeout(saveTimer);
            const discard = drainSaves().then(() => discardStoredDraft(space.spaceId));
            pendingRoomWrites.set(space.spaceId, discard);
            setRuntime(null);
            try {
              await discard;
              if (!cancelled) reloadRuntime();
            } catch {
              if (!cancelled) setSetupError(t('workspace.couldNotOpenTitle'));
            } finally {
              if (pendingRoomWrites.get(space.spaceId) === discard) pendingRoomWrites.delete(space.spaceId);
            }
          },
          user: { name: ownerDisplayName, color: peerColorForDevice(device.deviceId) },
          doc,
        });
        createdSession = session;

        if (savedPending) {
          session.hydratePendingOfflineState(savedPending);
        }

        if (liveMode && mergedAnchor && !serverMembership && (saved || savedPending) && !creatingLiveSpace) {
          needsOriginalDeviceUpgrade = false;
          session.revoke();
        } else if (!needsOriginalDeviceUpgrade) {
          if (liveMode && edgeCfg) {
            if (serverSpace && serverMembership) {
              if (pinnedApprovers.length === 0) {
                throw new Error(t('workspace.errorMissingTrustAnchor'));
              }
              await session.initFromServer({
                signedRoster: serverSpace.signed_roster,
                bridgeRoster: serverSpace.bridge_roster ?? null,
                wrappedKey: serverMembership.wrapped_key,
                deviceGrants: serverGrants.map((g) => g.device_grant),
                selfDeviceGrant: serverMembership.device_grant ?? null,
                pinnedApprovers,
                wrapSender: mergedAnchor?.wrapSender,
                minRevision: mergedAnchor?.minRevision ?? 1,
                minKeyVersion: mergedAnchor?.minKeyVersion ?? 1,
              });
            } else if (creatingLiveSpace) {
              const prepared = await session.prepareInitAsOwner(ownerDisplayName);
              await collabServerClient.createSpace(edgeCfg, {
                spaceId: space.spaceId,
                deviceId: device.deviceId,
                signedRoster: prepared.artifact.signedRoster,
                selfWrappedKey: prepared.artifact.wrappedKey!,
                isVaultIdentity: true,
              });
              if (cancelled) return session.destroy();
              const initialAnchor: VaultCollabAnchor = {
                pinnedApprovers: [device.deviceId],
                ownerDeviceId: device.deviceId,
                ownerDeviceIds: [device.deviceId],
                wrapSender: { deviceId: device.deviceId, keyVersion: 1 },
                minRevision: 1,
                minKeyVersion: 1,
              };
              await saveSpaceTrustAnchor({ spaceId: space.spaceId, ...initialAnchor });
              // Local trust anchor is already committed; sync vault state in the background so the Space opens right away.
              void syncAnchorToVault(initialAnchor, {
                explicitDisplayName: initialOwnerNameRef.current?.trim() || undefined,
              });
              onSpaceCreatedRef.current?.();
              await prepared.apply();
            } else {
              throw new Error(t('workspace.errorSpaceUnavailable'));
            }
          } else {
            await session.initAsOwner(ownerDisplayName);
            onSpaceCreatedRef.current?.();
          }
        }

        syncKey?.fill(0);

        const partnerDevice = !liveMode && isDemoMode() ? await generateCollabDevice() : null;
        const partnerSession = partnerDevice
          ? new EncryptedYjsSession({
              spaceId: space.spaceId,
              docId: '__space__',
              device: partnerDevice,
              relay,
              trustedRootDeviceId: device.deviceId,
              user: { name: 'Sara', color: peerColorForDevice(partnerDevice.deviceId) },
            })
          : null;
        const sasWords = partnerDevice ? collabVerificationWords({
          spaceId: space.spaceId,
          inviterDeviceId: device.deviceId,
          inviterBoxHex: device.boxPublicHex,
          inviteeDeviceId: partnerDevice.deviceId,
          inviteeBoxHex: partnerDevice.boxPublicHex,
          inviterNonce: '11'.repeat(32),
          inviteeNonce: '22'.repeat(32),
        }) : null;

        const persist = () => {
          if (cancelled || skipPersistRef.current || session.getStatus().revoked) return;
          if (saveTimer !== null) window.clearTimeout(saveTimer);
          saveTimer = window.setTimeout(() => {
            saveTimer = null;
            if (!cancelled && !skipPersistRef.current && canPersistCollab() && !session.getStatus().revoked) {
              saveDoc(doc);
            }
          }, 250);
        };
        doc.on('update', persist);

        const runSilentVaultUpgrade = async () => {
          if (!liveMode || !edgeCfg || !upgradeTarget || !serverMembership || upgradeStarted || cancelled || wiped) return;
          upgradeStarted = true;
          const target = upgradeTarget;
          try {
            await collabServerClient.registerDevice(edgeCfg, target, 'Vault');
            if (cancelled || wiped) return;
            const latestSnap = await collabServerClient.list(edgeCfg);
            if (cancelled || wiped) return;
            const latestSpace = latestSnap.spaces.find((s) => s.id === space.spaceId);
            if (!latestSpace) return;
            if (latestSpace.key_version > session.getStatus().keyVersion) {
              reloadRuntime();
              return;
            }
            if (latestSpace.roster_revision > session.getStatus().rosterRevision) {
              await session.syncFromServerRoster(latestSpace.signed_roster, latestSpace.bridge_roster ?? null);
            }
            if (serverMembership.role === 'owner') {
              const departed = (latestSnap.departedMembers ?? []).filter(
                (d) => d.space_id === space.spaceId && session.getStatus().members.some((m) => m.deviceId === d.device_id),
              );
              if (departed.length > 0) {
                const rot = await session.prepareRemoveMember(departed[0]!.device_id, {
                  ownDeviceIds: latestSnap.memberships.filter((m) => m.space_id === space.spaceId).map((m) => m.device_id),
                  departedDeviceIds: departed.map((d) => d.device_id),
                  deviceGrants: (latestSnap.deviceGrants ?? []).filter((g) => g.space_id === space.spaceId).map((g) => g.device_grant),
                });
                if (rot) {
                  await collabServerClient.removeMember(edgeCfg, {
                    spaceId: space.spaceId,
                    deviceId: device.deviceId,
                    targetDeviceId: departed[0]!.device_id,
                    signedRoster: rot.artifact.signedRoster,
                    wrappedKeys: rot.artifact.wrappedKeys,
                    rosterRevision: rot.artifact.rosterRevision,
                    keyVersion: rot.artifact.keyVersion,
                  });
                  await rot.apply();
                }
              }
              const prepared = await session.prepareVaultUpgradeOwner(target, ownerDisplayName);
              await collabServerClient.upgradeVaultIdentity(edgeCfg, {
                spaceId: space.spaceId,
                oldDeviceId: device.deviceId,
                newDeviceId: target.deviceId,
                boxPublicHex: target.boxPublicHex,
                signedRoster: prepared.artifact.signedRoster,
                wrappedKey: prepared.artifact.wrappedKey!,
              });
              await prepared.apply();
              const upgradedAnchor: VaultCollabAnchor = {
                pinnedApprovers: [target.deviceId, device.deviceId],
                ownerDeviceId: target.deviceId,
                ownerDeviceIds: [target.deviceId, device.deviceId],
                minRevision: prepared.artifact.rosterRevision,
                minKeyVersion: prepared.artifact.keyVersion,
                wrapSender: { deviceId: device.deviceId, keyVersion: prepared.artifact.keyVersion },
              };
              await saveSpaceTrustAnchor({ spaceId: space.spaceId, ...upgradedAnchor });
              await syncAnchorToVault(upgradedAnchor);
            } else {
              const prepared = await session.prepareApproveOwnDevice({
                deviceId: target.deviceId,
                boxPublicHex: target.boxPublicHex,
                label: syncedVaultState.defaultDisplayName || t('defaults.collaborator'),
              });
              await collabServerClient.upgradeVaultIdentity(edgeCfg, {
                spaceId: space.spaceId,
                oldDeviceId: device.deviceId,
                newDeviceId: target.deviceId,
                boxPublicHex: target.boxPublicHex,
                deviceGrant: prepared.grant,
                wrappedKey: prepared.wrappedKey,
              });
              await prepared.apply();
              const cur = session.getStatus();
              // Derive owners strictly from the signature-verified session roster, never unverified server payloads.
              const verifiedOwners = cur.members.filter((m) => m.role === 'owner' && !m.grantOnly).map((m) => m.deviceId);
              const memberAnchor: VaultCollabAnchor = {
                pinnedApprovers: [...new Set([...(mergedAnchor?.pinnedApprovers ?? []), ...verifiedOwners])],
                ownerDeviceId: mergedAnchor?.ownerDeviceId ?? verifiedOwners[0],
                ownerDeviceIds: mergedAnchor?.ownerDeviceIds ?? (verifiedOwners.length > 0 ? verifiedOwners : undefined),
                minRevision: Math.max(mergedAnchor?.minRevision ?? 1, cur.rosterRevision),
                minKeyVersion: Math.max(mergedAnchor?.minKeyVersion ?? 1, cur.keyVersion),
                wrapSender: { deviceId: device.deviceId, keyVersion: prepared.keyVersion },
              };
              await saveSpaceTrustAnchor({ spaceId: space.spaceId, ...memberAnchor });
              await syncAnchorToVault(memberAnchor);
            }
            if (!cancelled && !wiped && session.getStatus().pendingOfflineUpdates === 0) {
              if (initialAutofillDevRef.current === device.deviceId) {
                onUpdateSummaryRef.current?.({ autofillDevice: target.deviceId });
              }
              reloadRuntime();
            }
          } catch {
            upgradeStarted = false;
          }
        };

        const stop = session.subscribe(() => {
          if (cancelled || skipPersistRef.current) return;
          const st = session.getStatus();
          if (st.revoked) {
            stop();
            if (canPersistCollab() && st.pendingOfflineUpdates) saveDoc(doc);
            return;
          }
          if (st.connected && upgradeTarget && !upgradeStarted) {
            void runSilentVaultUpgrade();
          }
        });

        built = {
          liveMode,
          edgeCfg,
          selfPubkey,
          ownerPubkey: serverSpace?.owner_pubkey ?? selfPubkey,
          ownerDeviceId: serverSpace?.owner_device_id ?? device.deviceId,
          session,
          relay,
          partnerDevice,
          partnerSession,
          sasWords,
          needsOriginalDeviceUpgrade,
          memberDeviceGroups: (snap?.memberDeviceGroups ?? []).filter((g) => g.space_id === space.spaceId),
          initialVaultState: syncedVaultState,
          initialVaultStateRow: syncedVaultStateRow,
          getSyncKey: () => (wiped ? null : liveSyncKeyCopy(authEncryptionKey)),
          drainSaves,
        };
        if (cancelled) {
          doc.off('update', persist);
          session.destroy();
          partnerSession?.destroy();
          zeroCollabIdentity(activeDevice);
          zeroCollabIdentity(upgradeTarget);
          return;
        }
        setRuntime(built);
      } catch (err) {
        createdSession?.destroy();
        zeroCollabIdentity(activeDevice);
        zeroCollabIdentity(upgradeTarget);
        if (!cancelled) {
          setSetupError(friendlyCollabError(err, t));
        }
      }
    })();

    return () => {
      cancelled = true;
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      if (built) {
        if (!skipPersistRef.current && canPersistCollab() && !built.session.getStatus().revoked) {
          saveDoc(built.session.doc);
        }
        built.session.destroy();
        built.partnerSession?.destroy();
      } else {
        zeroCollabIdentity(activeDevice);
      }
      zeroCollabIdentity(upgradeTarget);
      const drain = drainSaves();
      if (!skipPersistRef.current && saves.size) pendingRoomWrites.set(space.spaceId, drain);
      void drain.then(() => {
        unsubscribe();
        if (pendingRoomWrites.get(space.spaceId) === drain) pendingRoomWrites.delete(space.spaceId);
      });
      setRuntime(null);
    };
  }, [space.spaceId, auth.status, authPubkey, authEncryptionKey, supabase, reloadSeq, reloadRuntime, t]);

  return { runtime, setupError, saveFailed, skipPersistRef, reloadRuntime };
}
