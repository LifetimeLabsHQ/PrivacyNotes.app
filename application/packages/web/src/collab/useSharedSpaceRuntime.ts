/**
 * Bootstraps and persists an isolated Shared Space Y.Doc session (IndexedDB,
 * trust anchors, relay transport, and cleanup) for `SharedSpaceWorkspace`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as Y from 'yjs';
import {
  collabVerificationWords,
  generateCollabDevice,
  type CollabDeviceIdentity,
} from '@notes/shared/collab';
import { useAuth } from '../auth';
import { isDemoMode } from '../demo';
import { InMemoryBlindRelay, type CollabRelayTransport } from './blindRelay';
import { collabServerClient, type CollabEdgeConfig } from './collabClient';
import { collabEnabled } from './collabConfig';
import {
  clearPendingOfflineState,
  discardStoredDraft,
  loadOrCreateCollabDevice,
  loadPendingOfflineState,
  loadSpaceTrustAnchor,
  loadStoredYDocUpdate,
  savePendingOfflineState,
  saveSpaceTrustAnchor,
  saveStoredYDocUpdate,
} from './collabStore';
import { EncryptedYjsSession, HYDRATE_ORIGIN } from './encryptedYjsSession';
import {
  peerColorForDevice,
  readSharedSpaceName,
  seedDemoSharedSpace,
  writeSharedHiddenSections,
  writeSharedSpaceName,
} from './sharedSpaceModel';
import { DEMO_SHARED_SPACE_ID, type SharedSpaceSummary } from './sharedSpacesIndex';
import { WebSocketRelayTransport } from './wsRelay';

const pendingDiscards = new Map<string, Promise<void>>();

export interface WorkspaceRuntime {
  liveMode: boolean;
  edgeCfg: CollabEdgeConfig | null;
  selfPubkey: string | null;
  ownerPubkey: string | null;
  ownerDeviceId: string | null;
  session: EncryptedYjsSession;
  relay: CollabRelayTransport;
  partnerDevice: CollabDeviceIdentity;
  partnerSession: EncryptedYjsSession | null;
  sasWords: [string, string, string, string];
  needsDeviceApproval: boolean;
}

export function useSharedSpaceRuntime({
  space,
  isPendingCreate,
  onSpaceCreated,
}: {
  space: SharedSpaceSummary;
  isPendingCreate: boolean;
  onSpaceCreated?: () => void;
}) {
  const { t } = useTranslation('collab');
  const { auth, supabase } = useAuth();
  const [runtime, setRuntime] = useState<WorkspaceRuntime | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const skipPersistRef = useRef(false);
  const initialSpaceNameRef = useRef(space.name);
  initialSpaceNameRef.current = space.name;
  const initialHiddenSectionsRef = useRef(space.initialHiddenSections);
  initialHiddenSectionsRef.current = space.initialHiddenSections;
  const isPendingCreateRef = useRef(isPendingCreate);
  isPendingCreateRef.current = isPendingCreate;
  const onSpaceCreatedRef = useRef(onSpaceCreated);
  onSpaceCreatedRef.current = onSpaceCreated;
  const authPubkey = auth.status === 'authenticated' ? auth.pubkey : null;

  const reloadRuntime = useCallback(() => {
    setReloadSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let saveTimer: number | null = null;
    const saves = new Set<Promise<void>>();
    const trackSave = (save: Promise<void>) => {
      saves.add(save);
      const done = () => saves.delete(save);
      void save.then(done, done);
    };
    let built: WorkspaceRuntime | null = null;
    let createdSession: EncryptedYjsSession | null = null;
    skipPersistRef.current = false;
    setSetupError(null);

    void (async () => {
      try {
        await pendingDiscards.get(space.spaceId);
        if (cancelled) return;
        const device = await loadOrCreateCollabDevice();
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
                  const { data } = await supabase.auth.getSession();
                  const token = data.session?.access_token;
                  if (!token) throw new Error('missing session token');
                  return token;
                },
              }
            : null;

        const [saved, savedAnchor, savedPending] = await Promise.all([
          loadStoredYDocUpdate(space.spaceId),
          loadSpaceTrustAnchor(space.spaceId),
          loadPendingOfflineState(space.spaceId),
        ]);

        const doc = new Y.Doc();
        if (saved) Y.applyUpdate(doc, saved, HYDRATE_ORIGIN);
        if (!liveMode && space.spaceId === DEMO_SHARED_SPACE_ID && !saved) {
          seedDemoSharedSpace(doc);
        }

        let relay: CollabRelayTransport;
        let needsDeviceApproval = false;
        let serverSpace: Awaited<ReturnType<typeof collabServerClient.list>>['spaces'][number] | undefined;
        let serverMembership: Awaited<ReturnType<typeof collabServerClient.list>>['memberships'][number] | undefined;
        let serverGrants: NonNullable<Awaited<ReturnType<typeof collabServerClient.list>>['deviceGrants']> = [];

        if (liveMode && edgeCfg) {
          await collabServerClient.registerDevice(edgeCfg, device, 'Web');
          const snap = await collabServerClient.list(edgeCfg);
          serverSpace = snap.spaces.find((s) => s.id === space.spaceId);
          serverMembership = snap.memberships.find((m) => m.space_id === space.spaceId && m.device_id === device.deviceId);
          serverGrants = (snap.deviceGrants ?? []).filter((g) => g.space_id === space.spaceId);
          if (serverSpace && !serverMembership) needsDeviceApproval = true;
          relay = new WebSocketRelayTransport({
            spaceId: space.spaceId,
            getTicket: async () => {
              const res = await collabServerClient.fetchRoomTicket(edgeCfg, {
                spaceId: space.spaceId,
                deviceId: device.deviceId,
              });
              return res.ticket ?? res;
            },
          });
        } else {
          relay = new InMemoryBlindRelay();
        }

        const creatingLiveSpace = Boolean(liveMode && edgeCfg && !needsDeviceApproval && !serverSpace && isPendingCreateRef.current);
        if (creatingLiveSpace || (!liveMode && !saved && !readSharedSpaceName(doc))) {
          writeSharedSpaceName(doc, initialSpaceNameRef.current);
          if (initialHiddenSectionsRef.current?.length) {
            writeSharedHiddenSections(doc, initialHiddenSectionsRef.current);
          }
        }

        const pinnedApprovers = savedAnchor?.pinnedApprovers ?? (
          serverSpace && serverSpace.owner_device_id === device.deviceId
            ? [device.deviceId]
            : !liveMode
              ? [device.deviceId]
              : []
        );

        const session = new EncryptedYjsSession({
          spaceId: space.spaceId,
          docId: '__space__',
          device,
          relay,
          trustedRootDeviceId: pinnedApprovers[0] ?? device.deviceId,
          pinnedApprovers,
          wrapSender: savedAnchor?.wrapSender,
          minRevision: savedAnchor?.minRevision ?? 0,
          minKeyVersion: savedAnchor?.minKeyVersion ?? 0,
          onTrustAdvance: (anchor) => {
            if (!skipPersistRef.current) {
              void saveSpaceTrustAnchor({ spaceId: space.spaceId, ...anchor });
            }
          },
          onPendingStateChange: (pending) => {
            if (cancelled || skipPersistRef.current) return;
            trackSave(pending ? savePendingOfflineState(space.spaceId, pending) : clearPendingOfflineState(space.spaceId));
          },
          onDiscardReload: async () => {
            if (cancelled) return;
            skipPersistRef.current = true;
            if (saveTimer !== null) window.clearTimeout(saveTimer);
            const discard = Promise.allSettled(saves).then(() => discardStoredDraft(space.spaceId));
            pendingDiscards.set(space.spaceId, discard);
            setRuntime(null);
            try {
              await discard;
              if (!cancelled) reloadRuntime();
            } catch {
              if (!cancelled) setSetupError(t('workspace.couldNotOpenTitle'));
            } finally {
              if (pendingDiscards.get(space.spaceId) === discard) pendingDiscards.delete(space.spaceId);
            }
          },
          user: { name: t('roles.owner'), color: peerColorForDevice(device.deviceId) },
          doc,
        });
        createdSession = session;

        if (savedPending) {
          session.hydratePendingOfflineState(savedPending);
        }

        if (!needsDeviceApproval) {
          if (liveMode && edgeCfg) {
            if (serverSpace && serverMembership) {
              if (pinnedApprovers.length === 0) {
                throw new Error(t('workspace.errorMissingTrustAnchor'));
              }
              await session.initFromServer({
                signedRoster: serverSpace.signed_roster,
                wrappedKey: serverMembership.wrapped_key,
                deviceGrants: serverGrants.map((g) => g.device_grant),
                selfDeviceGrant: serverMembership.device_grant ?? null,
                pinnedApprovers,
                wrapSender: savedAnchor?.wrapSender,
                minRevision: savedAnchor?.minRevision ?? 1,
                minKeyVersion: savedAnchor?.minKeyVersion ?? 1,
              });
            } else if (creatingLiveSpace) {
              const prepared = await session.prepareInitAsOwner(t('roles.owner'));
              await collabServerClient.createSpace(edgeCfg, {
                spaceId: space.spaceId,
                deviceId: device.deviceId,
                signedRoster: prepared.artifact.signedRoster,
                selfWrappedKey: prepared.artifact.wrappedKey!,
              });
              await saveSpaceTrustAnchor({
                spaceId: space.spaceId,
                pinnedApprovers: [device.deviceId],
                wrapSender: { deviceId: device.deviceId, keyVersion: 1 },
                minRevision: 1,
                minKeyVersion: 1,
              });
              onSpaceCreatedRef.current?.();
              await prepared.apply();
            } else {
              throw new Error(t('workspace.errorSpaceUnavailable'));
            }
          } else {
            await session.initAsOwner(t('roles.owner'));
            onSpaceCreatedRef.current?.();
          }
        }

        const partnerDevice = await generateCollabDevice();
        const partnerSession = liveMode
          ? null
          : new EncryptedYjsSession({
              spaceId: space.spaceId,
              docId: '__space__',
              device: partnerDevice,
              relay,
              trustedRootDeviceId: device.deviceId,
              user: { name: 'Sara', color: peerColorForDevice(partnerDevice.deviceId) },
            });
        const sasWords = collabVerificationWords({
          spaceId: space.spaceId,
          inviterDeviceId: device.deviceId,
          inviterBoxHex: device.boxPublicHex,
          inviteeDeviceId: partnerDevice.deviceId,
          inviteeBoxHex: partnerDevice.boxPublicHex,
          inviterNonce: '11'.repeat(32),
          inviteeNonce: '22'.repeat(32),
        });

        const persist = () => {
          if (skipPersistRef.current || session.getStatus().revoked) return;
          if (saveTimer !== null) window.clearTimeout(saveTimer);
          saveTimer = window.setTimeout(() => {
            saveTimer = null;
            if (!skipPersistRef.current && !session.getStatus().revoked) {
              trackSave(saveStoredYDocUpdate(space.spaceId, Y.encodeStateAsUpdate(doc)));
            }
          }, 250);
        };
        doc.on('update', persist);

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
          needsDeviceApproval,
        };
        if (cancelled) {
          doc.off('update', persist);
          session.destroy();
          partnerSession?.destroy();
          return;
        }
        setRuntime(built);
      } catch (err) {
        createdSession?.destroy();
        if (!cancelled) {
          setSetupError(err instanceof Error ? err.message : t('workspace.couldNotOpenTitle'));
        }
      }
    })();

    return () => {
      cancelled = true;
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      if (built) {
        if (!skipPersistRef.current && !built.session.getStatus().revoked) {
          void saveStoredYDocUpdate(space.spaceId, Y.encodeStateAsUpdate(built.session.doc));
        }
        built.session.destroy();
        built.partnerSession?.destroy();
      }
      setRuntime(null);
    };
  }, [space.spaceId, auth.status, authPubkey, supabase, reloadSeq, reloadRuntime, t]);

  return { runtime, setupError, skipPersistRef, reloadRuntime };
}
